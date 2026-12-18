import type { IncomingMessage, ServerResponse } from "node:http"
import { getDescendantUnitIds } from "../../src/utils/organizations.ts"
import {
  appendAuditLog,
  deleteEvidenceFile,
  getEvidenceFile,
  saveEvidenceFile,
  verifyEvidenceFile,
} from "../db.ts"
import {
  readJsonBody,
  sendJson,
} from "../middleware/http.ts"
import { requireVerifiedSession } from "./authRoutes.ts"
import type { ApiContext } from "./types.ts"

export const MAX_EVIDENCE_FILE_BYTES = 2 * 1024 * 1024 // 2 MB

const ALLOWED_EVIDENCE_MIME: Record<string, string[]> = {
  "application/pdf": [".pdf"],
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/webp": [".webp"],
  "application/msword": [".doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
    ".docx",
  ],
  "application/vnd.ms-excel": [".xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
}

const PREVIEWABLE_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
])

const WINDOWS_RESERVED_BASENAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
])

function safeDecodeUriSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

function isValidEvidenceFileId(fileId: string): boolean {
  return /^[a-zA-Z0-9_-]{4,80}$/.test(fileId)
}

const DANGEROUS_INNER_EXTENSIONS = new Set([
  "exe",
  "php",
  "phtml",
  "js",
  "mjs",
  "cjs",
  "jsp",
  "jspx",
  "asp",
  "aspx",
  "sh",
  "bash",
  "bat",
  "cmd",
  "ps1",
  "vbs",
  "vbe",
  "svg",
  "html",
  "htm",
  "xhtml",
  "dll",
  "scr",
  "jar",
  "com",
  "pif",
  "hta",
  "cgi",
  "pl",
  "py",
])

export function hasDangerousDoubleExtension(filename: string): boolean {
  const parts = filename.toLowerCase().split(".").filter(Boolean)
  if (parts.length < 3) return false
  for (let i = 1; i < parts.length - 1; i += 1) {
    if (DANGEROUS_INNER_EXTENSIONS.has(parts[i])) return true
  }
  return false
}

export function sanitizeEvidenceFilename(rawName: string): string {
  // Decode nested URL-encoded sequences (%2e%2e%2f, %5c, %00, etc.) before sanitizing
  let decoded = String(rawName || "")
  for (let i = 0; i < 5; i += 1) {
    try {
      const next = decodeURIComponent(decoded)
      if (next === decoded) break
      decoded = next
    } catch {
      // Keep current string when encountering incomplete/invalid percent sequences
      decoded = decoded
        .replace(/%00/gi, "")
        .replace(/%2f/gi, "/")
        .replace(/%5c/gi, "\\")
        .replace(/%2e/gi, ".")
      break
    }
  }

  const normalized = decoded
    .replace(/\u0000/g, "")
    .replace(/[\u0001-\u001f\u007f]+/g, "")
    .replace(/[\u202A-\u202E\u2066-\u2069\u200E-\u200F]/g, "")
    .replace(/\uFF0E/g, ".")
    .replace(/[\\\uFF0F\uFF3C\u2215\u29F5\u2044]/g, "/")
    .replace(/^[a-zA-Z]:+/g, "")
    .trim()

  // Strip any directory segments / path traversal prefixes
  const segments = normalized
    .split("/")
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..")
  const baseSegment = segments[segments.length - 1] || ""
  let cleaned = baseSegment
    .replace(/^[a-zA-Z]:+/g, "")
    .replace(/\.\.+/g, ".")
    .replace(/[<>:"/\\|?*;\u0000-\u001f\u007f]+/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 140)

  if (!cleaned) return ""
  const firstDotIdx = cleaned.indexOf(".")
  const firstStem = (firstDotIdx > 0 ? cleaned.slice(0, firstDotIdx) : cleaned).trim()
  if (firstDotIdx === 0 || !firstStem) return ""
  if (WINDOWS_RESERVED_BASENAMES.has(firstStem.toLowerCase())) {
    cleaned = `berkas_${cleaned}`.slice(0, 140)
  }
  return cleaned
}

function startsWithBytes(buf: Buffer, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false
  for (let i = 0; i < bytes.length; i += 1) {
    if (buf[offset + i] !== bytes[i]) return false
  }
  return true
}

function isValidZipOoxml(buf: Buffer, requiredDirMarker: string): boolean {
  // PK\x03\x04 local file header + PK\x01\x02 Central Directory + PK\x05\x06 End of Central Directory
  if (buf.length < 64) return false
  if (!startsWithBytes(buf, [0x50, 0x4b, 0x03, 0x04])) return false
  const hasCd = buf.includes(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  const hasEocd = buf.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (!hasCd || !hasEocd) return false

  // Inspect local & central directory headers to reject zip-slip traversal or macro payloads
  let hasContentTypes = false
  let hasPayloadDir = false
  const lowerRequired = requiredDirMarker.toLowerCase()
  const inspectEntryName = (nameBuf: Buffer): boolean => {
    const entryName = nameBuf.toString("utf8").replace(/\\/g, "/")
    const lower = entryName.toLowerCase()
    if (
      entryName.startsWith("/") ||
      /(?:^|\/)\.\.(?:\/|$)/.test(entryName) ||
      /^[a-z]:/i.test(entryName) ||
      entryName.includes("\u0000")
    ) {
      return false
    }
    if (lower.includes("vbaproject.bin")) return false
    if (lower === "[content_types].xml") hasContentTypes = true
    if (lower.startsWith(lowerRequired)) hasPayloadDir = true
    return true
  }

  let cdOffset = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  let guard = 0
  while (cdOffset >= 0 && cdOffset + 46 <= buf.length && guard < 2000) {
    guard += 1
    if (!startsWithBytes(buf, [0x50, 0x4b, 0x01, 0x02], cdOffset)) break
    const nameLen = buf.readUInt16LE(cdOffset + 28)
    const extraLen = buf.readUInt16LE(cdOffset + 30)
    const commentLen = buf.readUInt16LE(cdOffset + 32)
    if (cdOffset + 46 + nameLen > buf.length) return false
    if (!inspectEntryName(buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen))) {
      return false
    }
    cdOffset += 46 + nameLen + extraLen + commentLen
  }

  if (buf.toString("latin1").toLowerCase().includes("vbaproject.bin")) {
    return false
  }
  return hasContentTypes && hasPayloadDir
}

export function verifyEvidenceMagicBytes(
  buf: Buffer,
  mimeType: string,
): { ok: true } | { ok: false; error: string } {
  switch (mimeType) {
    case "application/pdf": {
      // Allow ONLY optional UTF-8 BOM followed strictly by ASCII whitespace before %PDF-[12].
      let offset = 0
      if (startsWithBytes(buf, [0xef, 0xbb, 0xbf], 0)) {
        offset = 3
      }
      while (
        offset < buf.length &&
        offset < 16 &&
        (buf[offset] === 0x20 ||
          buf[offset] === 0x09 ||
          buf[offset] === 0x0a ||
          buf[offset] === 0x0d)
      ) {
        offset += 1
      }
      const hasPrefix = startsWithBytes(
        buf,
        [0x25, 0x50, 0x44, 0x46, 0x2d], // %PDF-
        offset,
      )
      const majorByte = buf[offset + 5]
      const dotByte = buf[offset + 6]
      const minorByte = buf[offset + 7]
      const afterVer = buf[offset + 8]
      const validVersion =
        (majorByte === 0x31 || majorByte === 0x32) &&
        dotByte === 0x2e &&
        minorByte >= 0x30 &&
        minorByte <= 0x39 &&
        (afterVer === 0x0a ||
          afterVer === 0x0d ||
          afterVer === 0x20 ||
          afterVer === 0x09 ||
          afterVer === 0x25)
      if (!hasPrefix || !validVersion || buf.length < offset + 9) {
        return {
          ok: false,
          error:
            "Isi berkas bukan PDF yang valid (header %PDF-1.x/%PDF-2.x tidak sesuai). Unggah berkas PDF asli.",
        }
      }
      return { ok: true }
    }
    case "image/png": {
      const hasSig = startsWithBytes(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      const hasIhdrLen = startsWithBytes(buf, [0x00, 0x00, 0x00, 0x0d], 8)
      const hasIhdr = startsWithBytes(buf, [0x49, 0x48, 0x44, 0x52], 12)
      const hasValidDims =
        buf.length >= 24 && buf.readUInt32BE(16) > 0 && buf.readUInt32BE(20) > 0
      const hasIend = buf.includes(Buffer.from([0x49, 0x45, 0x4e, 0x44]))
      if (!hasSig || !hasIhdrLen || !hasIhdr || !hasValidDims || !hasIend || buf.length < 33) {
        return {
          ok: false,
          error:
            "Isi berkas bukan gambar PNG yang valid. Unggah gambar PNG asli.",
        }
      }
      return { ok: true }
    }
    case "image/jpeg": {
      const hasEoi = buf.includes(Buffer.from([0xff, 0xd9]), 4)
      if (
        !startsWithBytes(buf, [0xff, 0xd8, 0xff]) ||
        buf.length < 6 ||
        buf[3] < 0xc0 ||
        buf[3] > 0xfe ||
        !hasEoi
      ) {
        return {
          ok: false,
          error:
            "Isi berkas bukan gambar JPG/JPEG yang valid. Unggah gambar JPG asli.",
        }
      }
      return { ok: true }
    }
    case "image/webp": {
      const hasRiff = startsWithBytes(buf, [0x52, 0x49, 0x46, 0x46], 0)
      const hasWebp = startsWithBytes(buf, [0x57, 0x45, 0x42, 0x50], 8)
      const hasVp8 =
        startsWithBytes(buf, [0x56, 0x50, 0x38, 0x20], 12) ||
        startsWithBytes(buf, [0x56, 0x50, 0x38, 0x4c], 12) ||
        startsWithBytes(buf, [0x56, 0x50, 0x38, 0x58], 12)
      if (!hasRiff || !hasWebp || !hasVp8 || buf.length < 20) {
        return {
          ok: false,
          error:
            "Isi berkas bukan gambar WEBP yang valid. Unggah gambar WEBP asli.",
        }
      }
      return { ok: true }
    }
    case "application/msword":
    case "application/vnd.ms-excel": {
      // OLE2 Compound File Binary Format: D0 CF 11 E0 A1 B1 1A E1 (standard 512-byte header)
      if (
        buf.length < 512 ||
        !startsWithBytes(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
      ) {
        return {
          ok: false,
          error:
            "Isi berkas tidak sesuai format dokumen Office (.doc/.xls) yang valid.",
        }
      }
      return { ok: true }
    }
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
      if (!isValidZipOoxml(buf, "word/")) {
        return {
          ok: false,
          error:
            "Isi berkas bukan dokumen DOCX yang valid (atau mengandung makro). Unggah berkas Word (.docx) asli.",
        }
      }
      return { ok: true }
    }
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
      if (!isValidZipOoxml(buf, "xl/")) {
        return {
          ok: false,
          error:
            "Isi berkas bukan dokumen XLSX yang valid (atau mengandung makro). Unggah berkas Excel (.xlsx) asli.",
        }
      }
      return { ok: true }
    }
    default:
      return {
        ok: false,
        error: "Tipe berkas tidak didukung untuk verifikasi isi.",
      }
  }
}

export function validateEvidenceUploadPayload(input: {
  filename: string
  mimeType: string
  dataBase64: string
}):
  | {
      ok: true
      cleanName: string
      mimeType: string
      sizeBytes: number
      cleanBase64: string
    }
  | { ok: false; error: string } {
  const cleanName = sanitizeEvidenceFilename(input.filename || "")
  if (!cleanName) {
    return { ok: false, error: "Nama berkas bukti tidak boleh kosong." }
  }
  if (hasDangerousDoubleExtension(cleanName)) {
    return {
      ok: false,
      error: "Nama berkas mengandung ekstensi ganda yang tidak diizinkan.",
    }
  }

  const lowerName = cleanName.toLowerCase()
  const dotIdx = lowerName.lastIndexOf(".")
  const ext = dotIdx >= 0 ? lowerName.slice(dotIdx) : ""
  const mimeType = (input.mimeType || "").split(";")[0].trim().toLowerCase()
  const allowedExts = ALLOWED_EVIDENCE_MIME[mimeType]
  if (!allowedExts || !allowedExts.includes(ext)) {
    return {
      ok: false,
      error:
        "Tipe berkas tidak diizinkan. Gunakan PDF, PNG, JPG, WEBP, DOC/DOCX, atau XLS/XLSX.",
    }
  }

  const rawData = input.dataBase64 || ""
  const dataUriMatch = rawData.match(/^data:([^;]+);base64,/i)
  if (dataUriMatch) {
    const uriMime = dataUriMatch[1].trim().toLowerCase()
    if (uriMime && uriMime !== mimeType) {
      return {
        ok: false,
        error: "Tipe MIME pada data berkas tidak cocok dengan ekstensi yang dipilih.",
      }
    }
  }
  const stripped = rawData
    .replace(/^data:[^;]+;base64,/i, "")
    .replace(/\s+/g, "")
  if (
    !stripped ||
    stripped.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(stripped)
  ) {
    return { ok: false, error: "Data berkas bukti (base64) tidak valid." }
  }
  const estimatedBytes = Math.floor((stripped.length * 3) / 4)
  if (estimatedBytes > MAX_EVIDENCE_FILE_BYTES + 4) {
    return {
      ok: false,
      error:
        "Ukuran berkas melebihi batas maksimum 2 MB. Kompres berkas atau gunakan tautan Cloud Storage (https://).",
    }
  }

  let buf: Buffer
  try {
    buf = Buffer.from(stripped, "base64")
  } catch {
    return { ok: false, error: "Format berkas tidak dapat dibaca." }
  }
  if (buf.length === 0) {
    return { ok: false, error: "Berkas bukti kosong." }
  }
  if (buf.length > MAX_EVIDENCE_FILE_BYTES) {
    return {
      ok: false,
      error:
        "Ukuran berkas melebihi batas maksimum 2 MB. Kompres berkas atau gunakan tautan Cloud Storage (https://).",
    }
  }

  const magicCheck = verifyEvidenceMagicBytes(buf, mimeType)
  if (!magicCheck.ok) {
    return magicCheck
  }

  return {
    ok: true,
    cleanName,
    mimeType,
    sizeBytes: buf.length,
    cleanBase64: buf.toString("base64"),
  }
}

export function isSafeEvidenceAttachment(attachment: {
  id?: unknown
  name?: unknown
  url?: unknown
  mimeType?: unknown
}): { ok: true } | { ok: false; error: string } {
  const url = typeof attachment.url === "string" ? attachment.url.trim() : ""
  if (!/^\/api\/evidence\/[a-zA-Z0-9_-]{4,80}$/.test(url)) {
    return {
      ok: false,
      error: "URL lampiran berkas harus berasal dari unggahan server (/api/evidence/<id>).",
    }
  }
  if (attachment.name !== undefined) {
    const rawName = typeof attachment.name === "string" ? attachment.name.trim() : ""
    const clean = sanitizeEvidenceFilename(rawName)
    if (
      !rawName ||
      !clean ||
      rawName !== clean ||
      hasDangerousDoubleExtension(clean) ||
      /[\\/\u0000\u202A-\u202E\u2066-\u2069]/.test(rawName)
    ) {
      return {
        ok: false,
        error: "Nama berkas lampiran tidak valid atau mengandung pola path traversal.",
      }
    }
    if (typeof attachment.mimeType === "string" && attachment.mimeType.trim()) {
      const mime = attachment.mimeType.split(";")[0].trim().toLowerCase()
      const allowedExts = ALLOWED_EVIDENCE_MIME[mime]
      const dotIdx = clean.toLowerCase().lastIndexOf(".")
      const ext = dotIdx >= 0 ? clean.toLowerCase().slice(dotIdx) : ""
      if (!allowedExts || !allowedExts.includes(ext)) {
        return {
          ok: false,
          error: "Ekstensi berkas lampiran tidak cocok dengan tipe MIME yang diizinkan.",
        }
      }
    }
  }
  return { ok: true }
}

function canSessionReadEvidence(
  session: {
    role: string
    username: string
    subUnit: string
    parentUnit: string
    monitoredSubUnits?: string[]
  },
  ownerUnitCode: string,
): boolean {
  if (session.role === "admin") return true
  const target = (ownerUnitCode || "").trim().toLowerCase()
  if (!target) return false

  const ownCandidates = new Set(
    [session.subUnit, session.username]
      .map((s) => (s || "").trim().toLowerCase())
      .filter(Boolean),
  )
  if (ownCandidates.has(target)) return true

  if (session.role === "pimpinan") {
    const allowedUnits = new Set<string>(
      [
        ...(session.monitoredSubUnits ?? []),
        ...(session.subUnit ? getDescendantUnitIds(session.subUnit) : []),
      ]
        .map((s) => (s || "").trim().toLowerCase())
        .filter(Boolean),
    )
    if (session.subUnit.trim().toLowerCase() === "rektor") return true
    if (allowedUnits.has(target)) return true
  }

  return false
}

export async function handleEvidenceRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  url: URL,
  ctx: ApiContext,
): Promise<boolean> {
  if (pathname !== "/api/evidence" && !pathname.startsWith("/api/evidence/")) {
    return false
  }

  if (method === "POST" && pathname === "/api/evidence") {
    const session = await requireVerifiedSession(req, res, ctx, {
      unauthenticatedMessage:
        "Sesi login diperlukan untuk mengunggah berkas bukti.",
    })
    if (!session) return true

    const body = (await readJsonBody(req)) as {
      filename?: unknown
      mimeType?: unknown
      dataBase64?: unknown
    }
    const validation = validateEvidenceUploadPayload({
      filename: typeof body?.filename === "string" ? body.filename : "",
      mimeType: typeof body?.mimeType === "string" ? body.mimeType : "",
      dataBase64: typeof body?.dataBase64 === "string" ? body.dataBase64 : "",
    })
    if (!validation.ok) {
      sendJson(res, 400, { ok: false, error: validation.error })
      return true
    }

    const saved = await saveEvidenceFile(ctx.pool, {
      filename: validation.cleanName,
      mimeType: validation.mimeType,
      sizeBytes: validation.sizeBytes,
      dataBase64: validation.cleanBase64,
      uploadedBy: session.displayName || session.username,
      unitCode: session.subUnit || session.parentUnit || session.username,
    })

    await appendAuditLog(ctx.pool, {
      action: "evidence_uploaded",
      entityType: "evidence",
      entityId: saved.id,
      actorUsername: session.username,
      actorName: session.displayName,
      actorRole: session.role,
      summary: `${session.displayName} mengunggah berkas eviden "${saved.name}" (${Math.max(1, Math.round(saved.size / 1024))} KB).`,
    }).catch(() => {})

    sendJson(res, 201, { ok: true, attachment: saved })
    return true
  }

  const verifyMatch = pathname.match(/^\/api\/evidence\/([^/]+)\/verify$/)
  if (verifyMatch && (method === "PATCH" || method === "POST")) {
    const session = await requireVerifiedSession(req, res, ctx, {
      requireAdmin: true,
      forbiddenMessage: "Hanya Admin yang dapat memverifikasi berkas bukti.",
    })
    if (!session) return true

    const fileId = safeDecodeUriSegment(verifyMatch[1])
    if (!fileId || !isValidEvidenceFileId(fileId)) {
      sendJson(res, 400, { ok: false, error: "ID berkas bukti tidak valid." })
      return true
    }
    const body = (await readJsonBody(req)) as { verified?: unknown }
    const verified = body?.verified !== false
    const updated = await verifyEvidenceFile(
      ctx.pool,
      fileId,
      verified,
      session.displayName || "Admin",
    )
    if (!updated) {
      sendJson(res, 404, { ok: false, error: "Berkas bukti tidak ditemukan." })
      return true
    }

    await appendAuditLog(ctx.pool, {
      action: verified ? "evidence_verified" : "evidence_unverified",
      entityType: "evidence",
      entityId: fileId,
      actorUsername: session.username,
      actorName: session.displayName,
      actorRole: session.role,
      summary: `Admin ${verified ? "memverifikasi" : "membatalkan verifikasi"} berkas eviden "${updated.name}".`,
    }).catch(() => {})

    sendJson(res, 200, { ok: true, attachment: updated })
    return true
  }

  const singleMatch = pathname.match(/^\/api\/evidence\/([^/]+)$/)
  if (!singleMatch) {
    sendJson(res, 400, { ok: false, error: "ID berkas bukti tidak valid." })
    return true
  }
  const fileId = safeDecodeUriSegment(singleMatch[1])
  if (!fileId || !isValidEvidenceFileId(fileId)) {
    sendJson(res, 400, { ok: false, error: "ID berkas bukti tidak valid." })
    return true
  }

  if (method === "GET") {
    const session = await requireVerifiedSession(req, res, ctx, {
      unauthenticatedMessage:
        "Sesi login diperlukan untuk melihat atau mengunduh berkas bukti.",
    })
    if (!session) return true

    const file = await getEvidenceFile(ctx.pool, fileId)
    if (!file) {
      sendJson(res, 404, { ok: false, error: "Berkas bukti tidak ditemukan." })
      return true
    }
    if (!canSessionReadEvidence(session, file.unitCode)) {
      sendJson(res, 403, {
        ok: false,
        error: "Anda tidak memiliki izin mengakses berkas bukti milik unit ini.",
      })
      return true
    }

    const buf = Buffer.from(file.dataBase64, "base64")
    const forceDownload =
      url.searchParams.get("download") === "1" ||
      url.searchParams.get("download") === "true"
    const isAllowedMime = Object.prototype.hasOwnProperty.call(
      ALLOWED_EVIDENCE_MIME,
      file.mimeType,
    )
    const responseMime = isAllowedMime
      ? file.mimeType
      : "application/octet-stream"
    const disposition =
      !forceDownload && isAllowedMime && PREVIEWABLE_MIME.has(file.mimeType)
        ? "inline"
        : "attachment"
    const safeFilename =
      sanitizeEvidenceFilename(file.filename) ||
      `berkas_${fileId.replace(/[^a-zA-Z0-9_-]/g, "")}.bin`
    const asciiFallback = safeFilename.replace(/[^\x20-\x7e]|["\\;\r\n]/g, "_")
    const encodedName = encodeURIComponent(safeFilename)

    res.statusCode = 200
    res.setHeader("Content-Type", responseMime)
    res.setHeader("Content-Length", String(buf.length))
    res.setHeader("X-Content-Type-Options", "nosniff")
    res.setHeader("X-Frame-Options", "SAMEORIGIN")
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'",
    )
    res.setHeader(
      "Content-Disposition",
      `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`,
    )
    res.setHeader("Cache-Control", "private, no-store")
    res.end(buf)
    return true
  }

  if (method === "DELETE") {
    const session = await requireVerifiedSession(req, res, ctx, {
      unauthenticatedMessage:
        "Sesi login diperlukan untuk menghapus berkas bukti.",
    })
    if (!session) return true

    const existing = await getEvidenceFile(ctx.pool, fileId)
    if (!existing) {
      sendJson(res, 404, { ok: false, error: "Berkas bukti tidak ditemukan." })
      return true
    }
    const ownerCode = (session.subUnit || session.parentUnit || session.username)
      .trim()
      .toLowerCase()
    if (
      session.role !== "admin" &&
      existing.unitCode.trim().toLowerCase() !== ownerCode
    ) {
      sendJson(res, 403, {
        ok: false,
        error: "Anda tidak berhak menghapus berkas bukti milik unit lain.",
      })
      return true
    }
    if (session.role !== "admin" && existing.verified) {
      sendJson(res, 403, {
        ok: false,
        error: "Berkas bukti yang sudah diverifikasi Admin tidak dapat dihapus oleh unit.",
      })
      return true
    }
    await deleteEvidenceFile(ctx.pool, fileId)
    await appendAuditLog(ctx.pool, {
      action: "evidence_deleted",
      entityType: "evidence",
      entityId: fileId,
      actorUsername: session.username,
      actorName: session.displayName,
      actorRole: session.role,
      summary: `${session.displayName} menghapus berkas eviden "${existing.filename}".`,
    }).catch(() => {})
    sendJson(res, 200, { ok: true, deleted: true })
    return true
  }

  return false
}

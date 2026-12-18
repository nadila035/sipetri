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
  "docm",
  "xlsm",
  "pptm",
  "dotm",
  "xltm",
  "xml",
  "shtml",
  "php3",
  "php4",
  "php5",
  "php7",
  "phar",
  "rb",
  "wsf",
  "wsh",
  "lnk",
  "msi",
  "reg",
  "cer",
  "asa",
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
      // Expand known percent escapes and keep looping so %252e%252e%252f%ZZ cannot leak
      const next = decoded
        .replace(/%00/gi, "")
        .replace(/%2f/gi, "/")
        .replace(/%5c/gi, "\\")
        .replace(/%2e/gi, ".")
        .replace(/%25/gi, "%")
      if (next === decoded) break
      decoded = next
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

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer, start: number, end: number): number {
  let c = 0xffffffff
  for (let i = start; i < end; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function isSafeZipEntryName(entryNameRaw: string): boolean {
  const entryName = entryNameRaw.replace(/\\/g, "/")
  const lower = entryName.toLowerCase()
  if (
    !entryName ||
    entryName.startsWith("/") ||
    /(?:^|\/)\.\.(?:\/|$)/.test(entryName) ||
    /^[a-z]:/i.test(entryName) ||
    entryName.includes("\u0000") ||
    /[\u202A-\u202E\u2066-\u2069]/.test(entryName) ||
    lower.includes("vbaproject.bin")
  ) {
    return false
  }
  return true
}

function isValidZipOoxml(
  buf: Buffer,
  requiredEntryPath: string,
): boolean {
  // PK\x03\x04 local file header + EOCD located from end + strict Central Directory bounds
  if (buf.length < 64) return false
  if (!startsWithBytes(buf, [0x50, 0x4b, 0x03, 0x04])) return false
  if (buf.toString("latin1").toLowerCase().includes("vbaproject.bin")) {
    return false
  }

  const minEocdOffset = Math.max(0, buf.length - 65557)
  let eocdOffset = -1
  for (let pos = buf.length - 22; pos >= minEocdOffset; pos -= 1) {
    if (startsWithBytes(buf, [0x50, 0x4b, 0x05, 0x06], pos)) {
      const commentLen = buf.readUInt16LE(pos + 20)
      if (pos + 22 + commentLen === buf.length) {
        eocdOffset = pos
        break
      }
    }
  }
  if (eocdOffset < 0) return false

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const cdSize = buf.readUInt32LE(eocdOffset + 12)
  const cdStart = buf.readUInt32LE(eocdOffset + 16)
  if (
    totalEntries < 2 ||
    totalEntries > 2000 ||
    cdStart >= eocdOffset ||
    cdSize === 0 ||
    cdStart + cdSize > eocdOffset
  ) {
    return false
  }

  let hasContentTypes = false
  let hasRequiredEntry = false
  const lowerRequired = requiredEntryPath.toLowerCase()
  let offset = cdStart
  for (let i = 0; i < totalEntries; i += 1) {
    if (offset + 46 > cdStart + cdSize) return false
    if (!startsWithBytes(buf, [0x50, 0x4b, 0x01, 0x02], offset)) return false
    const nameLen = buf.readUInt16LE(offset + 28)
    const extraLen = buf.readUInt16LE(offset + 30)
    const commentLen = buf.readUInt16LE(offset + 32)
    const localHeaderOffset = buf.readUInt32LE(offset + 42)
    if (offset + 46 + nameLen + extraLen + commentLen > cdStart + cdSize) {
      return false
    }
    const cdName = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8")
    if (!isSafeZipEntryName(cdName)) return false

    if (localHeaderOffset + 30 > cdStart) return false
    if (!startsWithBytes(buf, [0x50, 0x4b, 0x03, 0x04], localHeaderOffset)) {
      return false
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26)
    if (localHeaderOffset + 30 + localNameLen > cdStart) return false
    const localName = buf
      .subarray(localHeaderOffset + 30, localHeaderOffset + 30 + localNameLen)
      .toString("utf8")
    if (localName !== cdName || !isSafeZipEntryName(localName)) return false

    const lower = cdName.replace(/\\/g, "/").toLowerCase()
    if (lower === "[content_types].xml") hasContentTypes = true
    if (lower === lowerRequired) hasRequiredEntry = true
    offset += 46 + nameLen + extraLen + commentLen
  }
  if (offset !== cdStart + cdSize) return false
  return hasContentTypes && hasRequiredEntry
}

function isValidPngBuffer(buf: Buffer): boolean {
  if (buf.length < 57) return false
  if (!startsWithBytes(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return false
  }
  let offset = 8
  let sawIhdr = false
  let sawIdat = false
  let sawIend = false
  const validColorTypes = new Set([0, 2, 3, 4, 6])
  const validBitDepths = new Set([1, 2, 4, 8, 16])
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (length > 0x7fffffff || dataEnd + 4 > buf.length) return false
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii")
    const expectedCrc = buf.readUInt32BE(dataEnd)
    const actualCrc = crc32(buf, offset + 4, dataEnd)
    if (expectedCrc !== actualCrc) return false
    if (offset === 8) {
      if (type !== "IHDR" || length !== 13) return false
      const width = buf.readUInt32BE(dataStart)
      const height = buf.readUInt32BE(dataStart + 4)
      const bitDepth = buf[dataStart + 8]
      const colorType = buf[dataStart + 9]
      const compression = buf[dataStart + 10]
      const filter = buf[dataStart + 11]
      const interlace = buf[dataStart + 12]
      if (
        width === 0 ||
        height === 0 ||
        !validBitDepths.has(bitDepth) ||
        !validColorTypes.has(colorType) ||
        compression !== 0 ||
        filter !== 0 ||
        (interlace !== 0 && interlace !== 1)
      ) {
        return false
      }
      sawIhdr = true
    } else if (type === "IDAT") {
      sawIdat = true
    } else if (type === "IEND") {
      if (length !== 0 || dataEnd + 4 !== buf.length) return false
      sawIend = true
      break
    }
    offset = dataEnd + 4
  }
  return sawIhdr && sawIdat && sawIend
}

function isValidJpegBuffer(buf: Buffer): boolean {
  if (buf.length < 32 || !startsWithBytes(buf, [0xff, 0xd8, 0xff])) return false
  let offset = 2
  let sawSof = false
  let sawSos = false
  const sofMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3])
  while (offset + 2 <= buf.length) {
    if (buf[offset] !== 0xff) return false
    while (offset < buf.length && buf[offset] === 0xff) offset += 1
    if (offset >= buf.length) return false
    const marker = buf[offset]
    offset += 1
    if (marker === 0xd9) return false
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
    if (offset + 2 > buf.length) return false
    const segLen = buf.readUInt16BE(offset)
    if (segLen < 2 || offset + segLen > buf.length) return false
    if (sofMarkers.has(marker)) {
      if (segLen < 8) return false
      const height = buf.readUInt16BE(offset + 3)
      const width = buf.readUInt16BE(offset + 5)
      if (width === 0 || height === 0) return false
      sawSof = true
    } else if (marker === 0xda) {
      sawSos = true
      const scanStart = offset + segLen
      // Trailing EOI marker FF D9 (allowing optional trailing whitespace/zero padding)
      let tail = buf.length
      while (tail > scanStart + 2 && (buf[tail - 1] === 0x00 || buf[tail - 1] <= 0x20)) {
        tail -= 1
      }
      return sawSof && sawSos && tail >= scanStart + 2 && buf[tail - 2] === 0xff && buf[tail - 1] === 0xd9
    }
    offset += segLen
  }
  return false
}

function isValidWebpBuffer(buf: Buffer): boolean {
  if (buf.length < 28) return false
  if (
    !startsWithBytes(buf, [0x52, 0x49, 0x46, 0x46], 0) ||
    !startsWithBytes(buf, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return false
  }
  const riffSize = buf.readUInt32LE(4)
  if (riffSize < 20 || riffSize + 8 !== buf.length) return false
  const fourCc = buf.subarray(12, 16).toString("ascii")
  const chunkSize = buf.readUInt32LE(16)
  if (chunkSize < 4 || 20 + chunkSize > buf.length) return false
  if (fourCc === "VP8 ") {
    return chunkSize >= 10 && startsWithBytes(buf, [0x9d, 0x01, 0x2a], 23)
  }
  if (fourCc === "VP8L") {
    return chunkSize >= 5 && buf[20] === 0x2f
  }
  if (fourCc === "VP8X") {
    return chunkSize === 10
  }
  return false
}

function isValidOle2Buffer(buf: Buffer): boolean {
  if (
    buf.length < 512 ||
    !startsWithBytes(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
  ) {
    return false
  }
  const byteOrder = buf.readUInt16LE(28)
  const sectorShift = buf.readUInt16LE(30)
  const miniSectorShift = buf.readUInt16LE(32)
  if (byteOrder !== 0xfffe) return false
  if (sectorShift !== 9 && sectorShift !== 12) return false
  if (miniSectorShift !== 6) return false
  for (let i = 34; i < 40; i += 1) {
    if (buf[i] !== 0) return false
  }
  return true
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
        ((majorByte === 0x31 && minorByte >= 0x30 && minorByte <= 0x37) ||
          (majorByte === 0x32 && minorByte === 0x30)) &&
        dotByte === 0x2e &&
        (afterVer === 0x0a ||
          afterVer === 0x0d ||
          afterVer === 0x20 ||
          afterVer === 0x09 ||
          afterVer === 0x25)
      if (!hasPrefix || !validVersion || buf.length < offset + 24) {
        return {
          ok: false,
          error:
            "Isi berkas bukan PDF yang valid (header %PDF-1.0..1.7/%PDF-2.0 tidak sesuai). Unggah berkas PDF asli.",
        }
      }
      const headText = buf.subarray(offset, Math.min(buf.length, offset + 2048)).toString("latin1")
      if (/<\s*(?:!doctype|html|script|svg)\b/i.test(headText)) {
        return {
          ok: false,
          error: "Isi berkas PDF tidak valid karena mengandung markup HTML/skrip.",
        }
      }
      const hasObj =
        buf.includes(Buffer.from(" obj")) ||
        buf.includes(Buffer.from("\nobj")) ||
        buf.includes(Buffer.from("\robj"))
      const hasEndObj = buf.includes(Buffer.from("endobj"))
      const tailSlice = buf.subarray(Math.max(0, buf.length - 1024))
      const hasEof = tailSlice.includes(Buffer.from("%%EOF"))
      if (!hasObj || !hasEndObj || !hasEof) {
        return {
          ok: false,
          error:
            "Isi berkas PDF tidak lengkap atau palsu (struktur obj/endobj/%%EOF tidak ditemukan). Unggah berkas PDF asli.",
        }
      }
      return { ok: true }
    }
    case "image/png": {
      if (!isValidPngBuffer(buf)) {
        return {
          ok: false,
          error:
            "Isi berkas bukan gambar PNG yang valid. Unggah gambar PNG asli.",
        }
      }
      return { ok: true }
    }
    case "image/jpeg": {
      if (!isValidJpegBuffer(buf)) {
        return {
          ok: false,
          error:
            "Isi berkas bukan gambar JPG/JPEG yang valid. Unggah gambar JPG asli.",
        }
      }
      return { ok: true }
    }
    case "image/webp": {
      if (!isValidWebpBuffer(buf)) {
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
      if (!isValidOle2Buffer(buf)) {
        return {
          ok: false,
          error:
            "Isi berkas tidak sesuai format dokumen Office (.doc/.xls) yang valid.",
        }
      }
      return { ok: true }
    }
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
      if (!isValidZipOoxml(buf, "word/document.xml")) {
        return {
          ok: false,
          error:
            "Isi berkas bukan dokumen DOCX yang valid (atau mengandung makro). Unggah berkas Word (.docx) asli.",
        }
      }
      return { ok: true }
    }
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
      if (!isValidZipOoxml(buf, "xl/workbook.xml")) {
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
  const rawFilename = String(input.filename || "")
  if (/[\u0000\u202A-\u202E\u2066-\u2069]|%00|%c0%a[ef]|%c1%9c/i.test(rawFilename)) {
    return {
      ok: false,
      error: "Nama berkas mengandung karakter kontrol, null-byte, atau encoding tidak valid.",
    }
  }
  const cleanName = sanitizeEvidenceFilename(rawFilename)
  if (!cleanName || /%(?![0-9a-fA-F]{2})|%(?:2e|2f|5c|00|c0|c1)/i.test(cleanName)) {
    return {
      ok: false,
      error: "Nama berkas bukti tidak boleh kosong atau mengandung encoding berbahaya.",
    }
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
  const dataUriMatch = rawData.match(/^data:([^;]*);base64,/i)
  if (dataUriMatch) {
    const uriMime = dataUriMatch[1].trim().toLowerCase()
    if (uriMime && uriMime !== "application/octet-stream" && uriMime !== mimeType) {
      return {
        ok: false,
        error: "Tipe MIME pada data berkas tidak cocok dengan ekstensi yang dipilih.",
      }
    }
  }
  const stripped = rawData
    .replace(/^data:[^;]*;base64,/i, "")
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
  const urlMatch = url.match(/^\/api\/evidence\/([a-zA-Z0-9_-]{4,80})$/)
  if (!urlMatch) {
    return {
      ok: false,
      error: "URL lampiran berkas harus berasal dari unggahan server (/api/evidence/<id>).",
    }
  }
  const urlFileId = urlMatch[1]
  if (attachment.id !== undefined) {
    const idStr = typeof attachment.id === "string" ? attachment.id.trim() : ""
    if (!isValidEvidenceFileId(idStr) || idStr !== urlFileId) {
      return {
        ok: false,
        error: "ID berkas lampiran tidak cocok dengan URL unggahan server.",
      }
    }
  }
  let cleanExt = ""
  if (attachment.name !== undefined) {
    const rawName = typeof attachment.name === "string" ? attachment.name.trim() : ""
    const clean = sanitizeEvidenceFilename(rawName)
    if (
      !rawName ||
      !clean ||
      rawName !== clean ||
      hasDangerousDoubleExtension(clean) ||
      /[\\/\u0000\u202A-\u202E\u2066-\u2069]|%00|%c0%a[ef]|%c1%9c/i.test(rawName)
    ) {
      return {
        ok: false,
        error: "Nama berkas lampiran tidak valid atau mengandung pola path traversal.",
      }
    }
    const dotIdx = clean.toLowerCase().lastIndexOf(".")
    cleanExt = dotIdx >= 0 ? clean.toLowerCase().slice(dotIdx) : ""
  }
  if (attachment.mimeType !== undefined) {
    const mime =
      typeof attachment.mimeType === "string"
        ? attachment.mimeType.split(";")[0].trim().toLowerCase()
        : ""
    const allowedExts = ALLOWED_EVIDENCE_MIME[mime]
    if (!allowedExts || (cleanExt && !allowedExts.includes(cleanExt))) {
      return {
        ok: false,
        error: "Tipe MIME atau ekstensi berkas lampiran tidak diizinkan.",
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

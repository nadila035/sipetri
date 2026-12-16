import type { IncomingMessage, ServerResponse } from "node:http"
import {
  appendAuditLog,
  deleteEvidenceFile,
  getEvidenceFile,
  saveEvidenceFile,
  verifyEvidenceFile,
} from "../db.ts"
import {
  getAuthenticatedSession,
  readJsonBody,
  sendJson,
} from "../middleware/http.ts"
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
  const rawName = (input.filename || "").trim()
  const cleanName = rawName
    .replace(/[/\\<>:"|?*\u0000-\u001f]+/g, "_")
    .slice(0, 140)
  if (!cleanName) {
    return { ok: false, error: "Nama berkas bukti tidak boleh kosong." }
  }

  const lowerName = cleanName.toLowerCase()
  const dotIdx = lowerName.lastIndexOf(".")
  const ext = dotIdx >= 0 ? lowerName.slice(dotIdx) : ""
  const mimeType = (input.mimeType || "").trim().toLowerCase()
  const allowedExts = ALLOWED_EVIDENCE_MIME[mimeType]
  if (!allowedExts || !allowedExts.includes(ext)) {
    return {
      ok: false,
      error:
        "Tipe berkas tidak diizinkan. Gunakan PDF, PNG, JPG, WEBP, DOC/DOCX, atau XLS/XLSX.",
    }
  }

  const stripped = (input.dataBase64 || "")
    .replace(/^data:[^;]+;base64,/, "")
    .replace(/\s+/g, "")
  if (!stripped) {
    return { ok: false, error: "Isi berkas bukti kosong." }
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
      error: "Ukuran berkas melebihi batas maksimum 2 MB. Kompres berkas atau gunakan tautan Cloud Storage.",
    }
  }

  return {
    ok: true,
    cleanName,
    mimeType,
    sizeBytes: buf.length,
    cleanBase64: buf.toString("base64"),
  }
}

export async function handleEvidenceRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  _url: URL,
  ctx: ApiContext,
): Promise<boolean> {
  if (pathname !== "/api/evidence" && !pathname.startsWith("/api/evidence/")) {
    return false
  }

  await ctx.ensureReady()

  if (method === "POST" && pathname === "/api/evidence") {
    const session = getAuthenticatedSession(req, ctx.config)
    if (!session) {
      sendJson(res, 401, {
        ok: false,
        error: "Sesi login diperlukan untuk mengunggah berkas bukti.",
      })
      return true
    }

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
      summary: `${session.displayName} mengunggah berkas eviden "${saved.name}" (${Math.round(saved.size / 1024)} KB).`,
    }).catch(() => {})

    sendJson(res, 201, { ok: true, attachment: saved })
    return true
  }

  const verifyMatch = pathname.match(/^\/api\/evidence\/([^/]+)\/verify$/)
  if (verifyMatch && (method === "PATCH" || method === "POST")) {
    const session = getAuthenticatedSession(req, ctx.config)
    if (!session || session.role !== "admin") {
      sendJson(res, 403, {
        ok: false,
        error: "Hanya Admin yang dapat memverifikasi berkas bukti.",
      })
      return true
    }
    const fileId = decodeURIComponent(verifyMatch[1])
    const body = (await readJsonBody(req)) as { verified?: unknown }
    const verified = body?.verified !== false
    const updated = await verifyEvidenceFile(
      ctx.pool,
      fileId,
      verified,
      session.displayName || session.username,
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
  if (!singleMatch) return false
  const fileId = decodeURIComponent(singleMatch[1])

  if (method === "GET") {
    const file = await getEvidenceFile(ctx.pool, fileId)
    if (!file) {
      sendJson(res, 404, { ok: false, error: "Berkas bukti tidak ditemukan." })
      return true
    }
    const buf = Buffer.from(file.dataBase64, "base64")
    const disposition = PREVIEWABLE_MIME.has(file.mimeType)
      ? "inline"
      : "attachment"
    const encodedName = encodeURIComponent(file.filename)
    res.statusCode = 200
    res.setHeader("Content-Type", file.mimeType)
    res.setHeader("Content-Length", String(buf.length))
    res.setHeader(
      "Content-Disposition",
      `${disposition}; filename="${file.filename.replace(/"/g, "")}"; filename*=UTF-8''${encodedName}`,
    )
    res.setHeader("Cache-Control", "private, max-age=300")
    res.end(buf)
    return true
  }

  if (method === "DELETE") {
    const session = getAuthenticatedSession(req, ctx.config)
    if (!session) {
      sendJson(res, 401, {
        ok: false,
        error: "Sesi login diperlukan untuk menghapus berkas bukti.",
      })
      return true
    }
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

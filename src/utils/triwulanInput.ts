import type { EvidenceAttachment } from "../types/index.ts"

export type EvidenceLinkCheck = {
  ok: boolean
  provider: string
  message: string
  isUploadedFile?: boolean
}

const STORAGE_PROVIDERS: { pattern: RegExp; label: string }[] = [
  { pattern: /(^|\.)(drive|docs)\.google\.com$/, label: "Google Drive" },
  {
    pattern: /(^|\.)(storage\.googleapis\.com|storage\.cloud\.google\.com)$/,
    label: "Google Cloud Storage",
  },
  {
    pattern: /(^|\.)(onedrive\.live\.com|1drv\.ms|sharepoint\.com)$/,
    label: "OneDrive / SharePoint",
  },
  { pattern: /(^|\.)dropbox\.com$/, label: "Dropbox" },
  { pattern: /(^|\.)box\.com$/, label: "Box" },
  { pattern: /(^|\.)icloud\.com$/, label: "iCloud Drive" },
  { pattern: /(^|\.)mega\.nz$/, label: "MEGA" },
  { pattern: /(^|\.)amazonaws\.com$/, label: "Amazon S3" },
]

export function isUploadedEvidenceUrl(raw?: string | null): boolean {
  const value = (raw ?? "").trim()
  return /^\/api\/evidence\/[a-zA-Z0-9_-]{4,80}$/.test(value)
}

const URL_TRAVERSAL_RE =
  /(?:^|[\\/])\.\.(?:[\\/;?#]|$)|\.\.(?:%2f|%5c|%3b)|(?:%2f|%5c)\.\.|%2e%2e|%252e|%2e\.|\.%2e|[\\]|%5c|%00|\u0000|%c0%a[ef]|%c1%9c|[\uFF0E\uFF0F\uFF3C\u2044\u0001-\u001F\u007F\u202A-\u202E\u2066-\u2069]/i

function urlHasTraversalOrUnsafeChars(raw: string): boolean {
  let cur = raw
  for (let i = 0; i < 6; i += 1) {
    if (URL_TRAVERSAL_RE.test(cur)) return true
    try {
      const next = decodeURIComponent(cur)
      if (next === cur) break
      cur = next
    } catch {
      const next = cur
        .replace(/%2e/gi, ".")
        .replace(/%2f/gi, "/")
        .replace(/%5c/gi, "\\")
        .replace(/%3b/gi, ";")
        .replace(/%00/gi, "\u0000")
        .replace(/%25/gi, "%")
      if (URL_TRAVERSAL_RE.test(next)) return true
      if (next === cur) break
      cur = next
    }
  }
  return false
}

function isDisallowedEvidenceHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase()
  if (!host || host.startsWith("[") || host.endsWith("]")) return true
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true
  }
  if (!host.includes(".") || host.startsWith(".") || host.endsWith(".")) return true
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true
    }
  }
  return false
}

export function checkEvidenceLink(
  raw: string,
  attachment?: EvidenceAttachment | null,
): EvidenceLinkCheck {
  const value = (raw ?? "").trim()
  const attachmentIdValid = Boolean(
    attachment?.id && /^[a-zA-Z0-9_-]{4,80}$/.test(attachment.id.trim()),
  )
  const attachmentUrlValid = Boolean(
    attachment?.url && isUploadedEvidenceUrl(attachment.url),
  )
  const attachmentMatchesId = Boolean(
    attachmentIdValid &&
      attachmentUrlValid &&
      attachment!.url.trim() === `/api/evidence/${attachment!.id.trim()}`,
  )
  const attachmentNameValid = Boolean(
    attachment?.name &&
      attachment.name.trim() &&
      !urlHasTraversalOrUnsafeChars(attachment.name.trim()) &&
      !/[\\/]/.test(attachment.name),
  )

  if (
    attachment &&
    attachmentMatchesId &&
    attachmentNameValid &&
    (!value || value === attachment.url.trim())
  ) {
    return {
      ok: true,
      provider: "Berkas Terunggah",
      message: `Berkas "${attachment.name}" siap dilampirkan.`,
      isUploadedFile: true,
    }
  }

  if (!value) {
    return {
      ok: false,
      provider: "",
      message: "Tautan atau berkas bukti dokumen wajib dilampirkan.",
    }
  }
  if (isUploadedEvidenceUrl(value)) {
    return {
      ok: true,
      provider: "Berkas Terunggah",
      message: "Berkas bukti terunggah terdeteksi.",
      isUploadedFile: true,
    }
  }
  if (/\s/.test(value)) {
    return {
      ok: false,
      provider: "",
      message: "Tautan bukti tidak boleh mengandung spasi.",
    }
  }
  if (urlHasTraversalOrUnsafeChars(value)) {
    return {
      ok: false,
      provider: "",
      message: "Tautan bukti mengandung pola path traversal yang tidak diizinkan.",
    }
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return {
      ok: false,
      provider: "",
      message:
        "Format tautan belum valid. Salin tautan lengkap yang diawali https:// atau unggah berkas bukti.",
    }
  }
  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      provider: "",
      message:
        "Tautan bukti wajib menggunakan protokol aman https:// (bukan http://).",
    }
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      provider: "",
      message: "Tautan bukti tidak boleh menyertakan kredensial (user:pass).",
    }
  }
  const host = parsed.hostname.toLowerCase()
  if (isDisallowedEvidenceHost(host)) {
    return {
      ok: false,
      provider: "",
      message: "Alamat domain tautan tidak valid atau mengarah ke jaringan lokal/privat.",
    }
  }
  const match = STORAGE_PROVIDERS.find((p) => p.pattern.test(host))
  return {
    ok: true,
    provider: match?.label ?? host.replace(/^www\./, ""),
    message: match
      ? `Tautan ${match.label} terdeteksi.`
      : "Tautan valid. Pastikan akses dokumen dibuka untuk peninjau.",
  }
}

export function isValidEvidenceLink(
  raw: string,
  attachment?: EvidenceAttachment | null,
): boolean {
  return checkEvidenceLink(raw, attachment).ok
}

/**
 * Keeps digits, optional leading minus sign (so negative values like "-5" are
 * preserved and explicitly rejected by validation instead of silently turning
 * into "5"), and at most one decimal separator.
 */
export function sanitizePercentInput(raw: string): string {
  const trimmed = raw.replace(/%/g, "").replace(/,/g, ".").trim()
  const isNegative = trimmed.startsWith("-")
  const body = trimmed.replace(/[^\d.]/g, "")
  const firstDot = body.indexOf(".")
  const merged =
    firstDot < 0
      ? body
      : `${body.slice(0, firstDot + 1)}${body.slice(firstDot + 1).replace(/\./g, "")}`
  const [intPart, decPart] = merged.split(".")
  const trimmedInt = intPart.replace(/^0+(?=\d)/, "").slice(0, 3)
  const formatted =
    decPart !== undefined
      ? `${trimmedInt}.${decPart.slice(0, 2)}`
      : trimmedInt
  return isNegative ? `-${formatted}` : formatted
}

/** Returns the numeric realisation (0-100) or null when empty/invalid/negative. */
export function parsePercentValue(raw: string | undefined | null): number | null {
  const value = (raw ?? "").trim().replace(/%/g, "").replace(/,/g, ".")
  if (!value || value.startsWith("-") || !/^\d+(\.\d+)?$/.test(value)) {
    return null
  }
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0 || num > 100) return null
  return Math.round(num * 100) / 100
}

export function describePercentValidationError(
  raw: string | undefined | null,
): string | null {
  const value = (raw ?? "").trim().replace(/%/g, "").replace(/,/g, ".")
  if (!value) return null
  if (value.startsWith("-")) {
    return "Nilai persentase tidak boleh negatif. Masukkan angka antara 0 sampai 100."
  }
  if (!/^\d+(\.\d+)?$/.test(value)) {
    return "Realisasi Pelaksanaan (%) harus berupa angka valid 0 sampai 100."
  }
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) {
    return "Nilai persentase tidak boleh negatif. Masukkan angka antara 0 sampai 100."
  }
  if (num > 100) {
    return "Realisasi Pelaksanaan (%) tidak boleh melebihi 100."
  }
  return null
}

export function normalizePercentString(raw: string): string {
  const parsed = parsePercentValue(raw)
  return parsed === null ? raw.trim() : String(parsed)
}

export function needsObstacleFollowUp(raw: string): boolean {
  const parsed = parsePercentValue(raw)
  return parsed === null || parsed < 100
}

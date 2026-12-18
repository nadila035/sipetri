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

export function checkEvidenceLink(
  raw: string,
  attachment?: EvidenceAttachment | null,
): EvidenceLinkCheck {
  if (attachment?.id && attachment.url && isUploadedEvidenceUrl(attachment.url)) {
    return {
      ok: true,
      provider: "Berkas Terunggah",
      message: `Berkas "${attachment.name}" siap dilampirkan.`,
      isUploadedFile: true,
    }
  }

  const value = (raw ?? "").trim()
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
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)|%2e%2e|%252e|[\\]|%5c|%00|\u0000/i.test(value)) {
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
  const host = parsed.hostname.toLowerCase()
  if (!host.includes(".") || host.startsWith(".") || host.endsWith(".")) {
    return {
      ok: false,
      provider: "",
      message: "Alamat domain tautan belum lengkap.",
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

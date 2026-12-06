export type EvidenceLinkCheck = {
  ok: boolean
  provider: string
  message: string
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

export function checkEvidenceLink(raw: string): EvidenceLinkCheck {
  const value = raw.trim()
  if (!value) {
    return {
      ok: false,
      provider: "",
      message: "Tautan bukti dokumen wajib diisi.",
    }
  }
  if (/\s/.test(value)) {
    return {
      ok: false,
      provider: "",
      message: "Tautan bukti tidak boleh mengandung spasi.",
    }
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return {
      ok: false,
      provider: "",
      message: "Format tautan belum valid. Salin tautan lengkap yang diawali https://",
    }
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      provider: "",
      message: "Tautan bukti harus diawali https:// atau http://",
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

export function isValidEvidenceLink(raw: string): boolean {
  return checkEvidenceLink(raw).ok
}

/** Keeps digits and a single decimal separator while the user types. */
export function sanitizePercentInput(raw: string): string {
  const cleaned = raw.replace(/%/g, "").replace(/,/g, ".").replace(/[^\d.]/g, "")
  const firstDot = cleaned.indexOf(".")
  const merged =
    firstDot < 0
      ? cleaned
      : `${cleaned.slice(0, firstDot + 1)}${cleaned.slice(firstDot + 1).replace(/\./g, "")}`
  const [intPart, decPart] = merged.split(".")
  const trimmedInt = intPart.replace(/^0+(?=\d)/, "").slice(0, 3)
  return decPart !== undefined
    ? `${trimmedInt}.${decPart.slice(0, 2)}`
    : trimmedInt
}

/** Returns the numeric realisation (0-100) or null when empty/invalid. */
export function parsePercentValue(raw: string | undefined | null): number | null {
  const value = (raw ?? "").trim().replace(/%/g, "").replace(/,/g, ".")
  if (!value || !/^\d+(\.\d+)?$/.test(value)) return null
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0 || num > 100) return null
  return Math.round(num * 100) / 100
}

export function normalizePercentString(raw: string): string {
  const parsed = parsePercentValue(raw)
  return parsed === null ? raw.trim() : String(parsed)
}

export function needsObstacleFollowUp(raw: string): boolean {
  const parsed = parsePercentValue(raw)
  return parsed === null || parsed < 100
}

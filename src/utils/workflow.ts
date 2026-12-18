export type Period = {
  startDate?: string
  deadline: string
  originalStartDate?: string
  originalDeadline?: string
  open: boolean
  closedByAdmin?: boolean
}

export function resolveEffectiveOriginalDeadline(period?: Period): string {
  if (!period) return ""
  return (period.originalDeadline?.trim() || period.deadline?.trim() || "")
}

export function preserveOriginalPeriodDates(
  existing: Period | undefined,
  next: Period,
): Period {
  const existingOrigStart =
    existing?.originalStartDate?.trim() || existing?.startDate?.trim() || ""
  const existingOrigDeadline =
    existing?.originalDeadline?.trim() || existing?.deadline?.trim() || ""
  const nextStart = next.originalStartDate?.trim() || next.startDate?.trim() || ""
  const nextDeadline = next.deadline?.trim() || ""
  const nextOrigDeadline = next.originalDeadline?.trim() || ""

  const originalStartDate =
    existingOrigStart && next.startDate?.trim() && next.startDate.trim() < existingOrigStart
      ? next.startDate.trim()
      : existingOrigStart || nextStart || ""

  // Preserve originalDeadline when extending or blanking (Buka Susulan),
  // but allow shortening it when Admin explicitly moves the deadline earlier.
  const originalDeadline =
    existingOrigDeadline && nextDeadline && nextDeadline < existingOrigDeadline
      ? nextDeadline
      : existingOrigDeadline || nextOrigDeadline || nextDeadline || ""

  return {
    ...next,
    ...(originalStartDate ? { originalStartDate } : {}),
    ...(originalDeadline ? { originalDeadline } : {}),
  }
}

export function formatStatusLabel(status?: string): string {
  if (!status) return "-"
  const trimmed = status.trim()
  if (
    trimmed === "Disetujui" ||
    trimmed === "Disetujui (ACC)" ||
    trimmed === "Tervalidasi" ||
    trimmed === "Sudah Sesuai"
  ) {
    return "Sudah Dilaporkan"
  }
  return trimmed
}

export type PeriodStatus =
  | "open"
  | "unscheduled"
  | "upcoming"
  | "expired"
  | "closed"
  | "invalid"

export const deadlineTimezone = "Asia/Jakarta"

export const QUARTER_ORDER = ["I", "II", "III", "IV"] as const
export type QuarterCode = (typeof QUARTER_ORDER)[number]

export function quarterIndex(quarter: string): number {
  const idx = QUARTER_ORDER.indexOf(quarter.trim().toUpperCase() as QuarterCode)
  return idx >= 0 ? idx : 0
}

export function compareQuarters(a: string, b: string): number {
  return quarterIndex(a) - quarterIndex(b)
}

const MONTH_NAME_TO_NUMBER: Record<string, number> = {
  januari: 1,
  jan: 1,
  january: 1,
  februari: 2,
  feb: 2,
  february: 2,
  maret: 3,
  mar: 3,
  march: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  jun: 6,
  june: 6,
  juli: 7,
  jul: 7,
  july: 7,
  agustus: 8,
  agu: 8,
  agt: 8,
  aug: 8,
  august: 8,
  september: 9,
  sep: 9,
  sept: 9,
  oktober: 10,
  okt: 10,
  oct: 10,
  october: 10,
  november: 11,
  nov: 11,
  desember: 12,
  des: 12,
  dec: 12,
  december: 12,
}

export function quarterFromMonth(yyyyMm?: string): QuarterCode | null {
  if (!yyyyMm) return null
  const trimmed = yyyyMm.trim()
  if (!trimmed) return null
  let month: number | null = null
  const ymMatch = trimmed.match(/^(\d{4})-(\d{1,2})$/)
  if (ymMatch) {
    month = Number(ymMatch[2])
  } else if (/^\d{1,2}$/.test(trimmed)) {
    month = Number(trimmed)
  } else {
    const token = trimmed.toLowerCase().replace(/[^a-z]+/g, " ").trim().split(/\s+/)[0]
    if (token && MONTH_NAME_TO_NUMBER[token]) {
      month = MONTH_NAME_TO_NUMBER[token]
    }
  }
  if (month === null) return null
  if (month >= 1 && month <= 3) return "I"
  if (month >= 4 && month <= 6) return "II"
  if (month >= 7 && month <= 9) return "III"
  if (month >= 10 && month <= 12) return "IV"
  return null
}

function parseJakartaDateParts(value: string): {
  year: number
  month: number
  day: number
} | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00Z`)
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    return null
  }
  return {
    year: Number(value.slice(0, 4)),
    month: Number(value.slice(5, 7)),
    day: Number(value.slice(8, 10)),
  }
}

export function startCutoff(startDate: string): number {
  if (!parseJakartaDateParts(startDate)) return NaN
  return Date.parse(`${startDate}T00:00:00.000+07:00`)
}

export function deadlineCutoff(deadline: string): number {
  if (!parseJakartaDateParts(deadline)) return NaN
  return Date.parse(`${deadline}T23:59:59.999+07:00`)
}

export function getPeriodState(
  period?: Period,
  now = Date.now(),
): {
  status: PeriodStatus
  canSubmit: boolean
  startAt: number | null
  deadlineAt: number | null
} {
  if (!period) {
    return {
      status: "unscheduled",
      canSubmit: false,
      startAt: null,
      deadlineAt: null,
    }
  }

  const hasStart = Boolean(period.startDate?.trim())
  const hasDeadline = Boolean(period.deadline?.trim())

  const parsedStart = hasStart ? startCutoff(period.startDate!.trim()) : null
  const parsedDeadline = hasDeadline
    ? deadlineCutoff(period.deadline.trim())
    : null

  if (
    (parsedStart !== null && !Number.isFinite(parsedStart)) ||
    (parsedDeadline !== null && !Number.isFinite(parsedDeadline)) ||
    (parsedStart !== null &&
      parsedDeadline !== null &&
      parsedStart > parsedDeadline)
  ) {
    return {
      status: "invalid",
      canSubmit: false,
      startAt: Number.isFinite(parsedStart) ? parsedStart : null,
      deadlineAt: Number.isFinite(parsedDeadline) ? parsedDeadline : null,
    }
  }

  if (!period.open) {
    const origDeadline = period.originalDeadline?.trim() ?? ""
    const origCutoff = origDeadline ? deadlineCutoff(origDeadline) : NaN
    if (!period.closedByAdmin && Number.isFinite(origCutoff) && now > origCutoff && !hasDeadline) {
      return {
        status: "expired",
        canSubmit: false,
        startAt: parsedStart,
        deadlineAt: origCutoff,
      }
    }
    if (!period.closedByAdmin && !hasStart && !hasDeadline) {
      return {
        status: "unscheduled",
        canSubmit: false,
        startAt: null,
        deadlineAt: null,
      }
    }
    if (!period.closedByAdmin && parsedDeadline !== null && now > parsedDeadline) {
      return {
        status: "expired",
        canSubmit: false,
        startAt: parsedStart,
        deadlineAt: parsedDeadline,
      }
    }
    return {
      status: "closed",
      canSubmit: false,
      startAt: parsedStart,
      deadlineAt: parsedDeadline,
    }
  }

  if (parsedStart !== null && now < parsedStart) {
    return {
      status: "upcoming",
      canSubmit: false,
      startAt: parsedStart,
      deadlineAt: parsedDeadline,
    }
  }

  if (parsedDeadline !== null && now > parsedDeadline) {
    return {
      status: "expired",
      canSubmit: false,
      startAt: parsedStart,
      deadlineAt: parsedDeadline,
    }
  }

  if (!hasStart && !hasDeadline) {
    return {
      status: "open",
      canSubmit: true,
      startAt: null,
      deadlineAt: null,
    }
  }

  return {
    status: "open",
    canSubmit: true,
    startAt: parsedStart,
    deadlineAt: parsedDeadline,
  }
}

export function canSubmit(period?: Period, now = Date.now()): boolean {
  return getPeriodState(period, now).canSubmit
}

/**
 * Returns true when a period should be treated as closed/expired for overdue calculations.
 * Never flags a future period saved with open: false and !closedByAdmin as already closed.
 */
export function isPeriodClosedForOverdue(
  period?: Period,
  now = Date.now(),
): boolean {
  if (!period) return false
  const state = getPeriodState(period, now)
  if (state.status === "expired") return true
  if (state.status === "closed") {
    if (period.closedByAdmin) return true
    const origDeadline = resolveEffectiveOriginalDeadline(period)
    if (origDeadline) {
      const cutoff = deadlineCutoff(origDeadline)
      if (Number.isFinite(cutoff) && now > cutoff) return true
    }
    return false
  }
  if (!period.open) {
    const origDeadline = period.originalDeadline?.trim() ?? ""
    if (origDeadline) {
      const cutoff = deadlineCutoff(origDeadline)
      if (Number.isFinite(cutoff) && now > cutoff) return true
    }
  }
  return false
}

export function resolveRecordPeriodKey(record: {
  type: string
  period: string
}): string | null {
  const yearMatch = record.period.match(/\b(\d{4})\b/)
  if (!yearMatch) return null
  const year = yearMatch[1]
  if (record.type === "Sasaran Kinerja") return `${year}-annual`
  if (record.type === "Laporan Triwulan") {
    const qMatch = record.period.match(/Triwulan\s+(IV|I{1,3})\b/i)
    if (qMatch) return `${year}-${qMatch[1].toUpperCase()}`
  }
  return null
}

export function formatPeriodStatusTag(status: PeriodStatus): string {
  switch (status) {
    case "open":
      return "Dibuka"
    case "unscheduled":
    case "upcoming":
      return "Belum Dibuka"
    case "expired":
      return "Lewat Tenggat"
    case "invalid":
      return "Jadwal Invalid"
    default:
      return "Ditutup"
  }
}

export function describePeriodLockReason(
  period?: Period,
  labelPrefix = "Periode ini",
  now = Date.now(),
): string {
  const state = getPeriodState(period, now)
  if (state.status === "upcoming") {
    return `${labelPrefix} baru dibuka mulai ${formatJakartaDate(period?.startDate)}.`
  }
  if (state.status === "expired") {
    return `Batas akhir ${labelPrefix.toLowerCase()} (${formatJakartaDate(period?.deadline)}, 23:59 WIB) telah berakhir.`
  }
  if (state.status === "invalid") {
    return "Rentang tanggal periode belum valid. Hubungi Admin."
  }
  if (state.status === "unscheduled") {
    return `${labelPrefix} belum dibuka oleh Admin.`
  }
  return `${labelPrefix} sedang dikunci/ditutup oleh Admin.`
}

export function canReview(
  status: string,
  action: string,
  notes: Record<string, string>,
): boolean {
  return (
    status === "Menunggu" &&
    (action === "Disetujui" ||
      (action === "Revisi" && Object.values(notes).some((note) => note.trim())))
  )
}

export function formatJakartaDate(dateStr?: string): string {
  if (!dateStr?.trim()) return ""
  const cutoff = deadlineCutoff(dateStr.trim())
  if (!Number.isFinite(cutoff)) return dateStr
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: deadlineTimezone,
  }).format(new Date(cutoff))
}

export function formatPeriodWindow(period?: Period): string {
  if (!period) return "Belum Dijadwalkan"
  const start = period.startDate?.trim()
    ? formatJakartaDate(period.startDate)
    : ""
  const end = period.deadline?.trim() ? formatJakartaDate(period.deadline) : ""
  if (start && end) return `${start} s.d. ${end}`
  if (start) return `Mulai ${start}`
  if (end) return `s.d. ${end}, 23:59 WIB`
  return "Belum Dijadwalkan"
}

export function formatDeadlineSummary(
  period?: Period,
  now = Date.now(),
): string {
  const state = getPeriodState(period, now)
  const deadlineStr = period?.deadline?.trim() ?? ""
  const origStr = period?.originalDeadline?.trim() ?? ""
  const hasDistinctOrig = Boolean(origStr && origStr !== deadlineStr)
  if (deadlineStr && state.status !== "invalid" && state.deadlineAt !== null) {
    const origNote = hasDistinctOrig ? ` (Asli: ${formatJakartaDate(origStr)})` : ""
    return `${formatJakartaDate(deadlineStr)}${origNote}${state.canSubmit ? "" : " (Terkunci)"}`
  }
  if (!deadlineStr && origStr && state.status !== "invalid") {
    return state.canSubmit
      ? `Susulan · Tenggat asli ${formatJakartaDate(origStr)}`
      : `${formatJakartaDate(origStr)} (Terkunci)`
  }
  if (state.status === "invalid") return "Jadwal tidak valid"
  return "Belum Dijadwalkan"
}

export function formatPeriodCardStatusNote(
  period?: Period,
  now = Date.now(),
): string {
  const state = getPeriodState(period, now)
  const startStr = period?.startDate?.trim() ?? ""
  const deadlineStr = period?.deadline?.trim() ?? ""
  const origStr = period?.originalDeadline?.trim() ?? ""
  const origCutoff = origStr ? deadlineCutoff(origStr) : NaN
  const hasDistinctOrig = Boolean(origStr && origStr !== deadlineStr)
  const isSusulan = Boolean(
    origStr &&
      (!deadlineStr ||
        deadlineStr > origStr ||
        (Number.isFinite(origCutoff) && now > origCutoff)),
  )

  if (state.status === "open") {
    if (deadlineStr) {
      return hasDistinctOrig && isSusulan
        ? `Dibuka (Susulan) · s.d. ${formatJakartaDate(deadlineStr)}`
        : `Dibuka · s.d. ${formatJakartaDate(deadlineStr)}`
    }
    if (origStr) {
      return Number.isFinite(origCutoff) && now > origCutoff
        ? `Dibuka (Susulan) · Asli ${formatJakartaDate(origStr)}`
        : `Dibuka · Tenggat asli ${formatJakartaDate(origStr)}`
    }
    if (startStr) return `Dibuka · Mulai ${formatJakartaDate(startStr)}`
    return "Dibuka · Tanpa batas tanggal"
  }
  if (state.status === "upcoming") {
    return startStr
      ? `Terjadwal · Mulai ${formatJakartaDate(startStr)}`
      : "Belum Dibuka"
  }
  if (state.status === "expired") {
    const shown = deadlineStr || origStr
    if (shown && origStr && deadlineStr && origStr !== deadlineStr) {
      return `Lewat Tenggat · ${formatJakartaDate(deadlineStr)} (Asli ${formatJakartaDate(origStr)})`
    }
    return shown
      ? `Lewat Tenggat · ${formatJakartaDate(shown)}`
      : "Lewat Tenggat"
  }
  if (state.status === "invalid") {
    return "Rentang tanggal tidak valid"
  }
  if (state.status === "closed") {
    return "Dikunci Admin"
  }
  return "Belum Dibuka"
}

const QUARTER_KEYS = ["I", "II", "III", "IV"] as const

export function resolveActivePeriodAfterChange(params: {
  currentYear: string
  currentQuarter: string
  changedSlotKey: string
  periods: Record<string, Period>
  now?: number
}): { year: string; quarter: string; changed: boolean } {
  const { currentYear, currentQuarter, changedSlotKey, periods } = params
  const now = params.now ?? Date.now()
  const match = changedSlotKey.match(/^(\d{4})-(annual|I|II|III|IV)$/)
  if (!match) {
    return { year: currentYear, quarter: currentQuarter, changed: false }
  }

  const [, slotYear, slotPart] = match
  const changedState = getPeriodState(periods[changedSlotKey], now)

  if (slotPart === "annual") {
    if (changedState.canSubmit && slotYear !== currentYear) {
      const openQuarter = [...QUARTER_KEYS]
        .reverse()
        .find((q) => getPeriodState(periods[`${slotYear}-${q}`], now).canSubmit)
      if (!openQuarter) {
        // Membuka SK di tahun baru jangan memindahkan tampilan Triwulan aktif ke TW yang belum dibuka/tertutup
        return { year: currentYear, quarter: currentQuarter, changed: false }
      }
      return {
        year: slotYear,
        quarter: openQuarter,
        changed: slotYear !== currentYear || openQuarter !== currentQuarter,
      }
    }
    return { year: currentYear, quarter: currentQuarter, changed: false }
  }

  if (changedState.canSubmit) {
    return {
      year: slotYear,
      quarter: slotPart,
      changed: slotYear !== currentYear || slotPart !== currentQuarter,
    }
  }

  if (slotYear === currentYear && slotPart === currentQuarter) {
    const fallbackOpenQuarter = [...QUARTER_KEYS]
      .reverse()
      .find(
        (q) =>
          q !== slotPart &&
          getPeriodState(periods[`${currentYear}-${q}`], now).canSubmit,
      )
    if (fallbackOpenQuarter) {
      return {
        year: currentYear,
        quarter: fallbackOpenQuarter,
        changed: fallbackOpenQuarter !== currentQuarter,
      }
    }
  }

  return { year: currentYear, quarter: currentQuarter, changed: false }
}

export function todayJakartaDateString(now = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: deadlineTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(now))
  const year = parts.find((p) => p.type === "year")?.value ?? "2026"
  const month = parts.find((p) => p.type === "month")?.value ?? "01"
  const day = parts.find((p) => p.type === "day")?.value ?? "01"
  return `${year}-${month}-${day}`
}

export function addDaysToDateString(baseDate: string, days: number): string {
  const parts =
    parseJakartaDateParts(baseDate) ??
    parseJakartaDateParts(todayJakartaDateString())
  const anchor = parts
    ? Date.UTC(parts.year, parts.month - 1, parts.day)
    : Date.now()
  const target = new Date(anchor + days * 86_400_000)
  return target.toISOString().slice(0, 10)
}

export type DeadlineCardModel = {
  title: string
  headline: string
  countdownHighlight: string
  countdownSuffix: string
  progressPercent: number
  tone: "open" | "upcoming" | "expired" | "closed"
}

export function getDeadlineCardModel(
  period?: Period,
  now = Date.now(),
): DeadlineCardModel {
  const state = getPeriodState(period, now)
  const todayStr = todayJakartaDateString(now)
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`)
  const startStr = period?.startDate?.trim() ?? ""
  const deadlineStr = period?.deadline?.trim() ?? ""
  const startParts = parseJakartaDateParts(startStr)
  const deadlineParts = parseJakartaDateParts(deadlineStr)
  const startDayMs = startParts
    ? Date.UTC(startParts.year, startParts.month - 1, startParts.day)
    : null
  const deadlineDayMs = deadlineParts
    ? Date.UTC(deadlineParts.year, deadlineParts.month - 1, deadlineParts.day)
    : null
  const daysUntilDeadline =
    deadlineDayMs !== null
      ? Math.round((deadlineDayMs - todayMs) / 86_400_000)
      : null
  const daysUntilStart =
    startDayMs !== null ? Math.round((startDayMs - todayMs) / 86_400_000) : null

  if (state.status === "open") {
    if (deadlineStr && state.deadlineAt !== null && daysUntilDeadline !== null) {
      const progressPercent =
        state.startAt !== null && state.deadlineAt > state.startAt
          ? Math.min(
              96,
              Math.max(
                8,
                Math.round(
                  ((now - state.startAt) / (state.deadlineAt - state.startAt)) *
                    100,
                ),
              ),
            )
          : Math.min(
              96,
              Math.max(
                8,
                Math.round(
                  ((30 - Math.min(30, Math.max(0, daysUntilDeadline))) / 30) *
                    100,
                ),
              ),
            )

      const origStr = period?.originalDeadline?.trim() ?? ""
      const origNote =
        origStr && origStr !== deadlineStr
          ? ` · Tenggat asli ${formatJakartaDate(origStr)}`
          : ""
      return {
        title: "Batas pengumpulan",
        headline: formatJakartaDate(deadlineStr),
        countdownHighlight:
          daysUntilDeadline > 0 ? String(daysUntilDeadline) : "Hari ini",
        countdownSuffix: `${daysUntilDeadline > 0 ? "hari lagi" : "batas terakhir"}${origNote}`,
        progressPercent,
        tone: "open",
      }
    }

    const origStr = period?.originalDeadline?.trim() ?? ""
    if (origStr && parseJakartaDateParts(origStr)) {
      const origCutoff = deadlineCutoff(origStr)
      const isPastOrig = Number.isFinite(origCutoff) && now > origCutoff
      const origParts = parseJakartaDateParts(origStr)!
      const origDayMs = Date.UTC(origParts.year, origParts.month - 1, origParts.day)
      const daysUntilOrig = Math.round((origDayMs - todayMs) / 86_400_000)
      return isPastOrig
        ? {
            title: "Batas pengumpulan",
            headline: formatJakartaDate(origStr),
            countdownHighlight: "",
            countdownSuffix: "Dibuka susulan · Lewat tenggat asli",
            progressPercent: 100,
            tone: "expired",
          }
        : {
            title: "Batas pengumpulan",
            headline: formatJakartaDate(origStr),
            countdownHighlight:
              daysUntilOrig > 0 ? String(daysUntilOrig) : "Hari ini",
            countdownSuffix: `${daysUntilOrig > 0 ? "hari lagi" : "batas terakhir"} · Tenggat asli`,
            progressPercent: 0,
            tone: "open",
          }
    }

    return {
      title: "Batas pengumpulan",
      headline: "Belum Dijadwalkan",
      countdownHighlight: "",
      countdownSuffix: "Periode dibuka · Tenggat belum diatur",
      progressPercent: 0,
      tone: "open",
    }
  }

  if (state.status === "upcoming") {
    return {
      title: "Batas pengumpulan",
      headline:
        deadlineStr && state.deadlineAt !== null
          ? formatJakartaDate(deadlineStr)
          : "Belum Dijadwalkan",
      countdownHighlight:
        daysUntilStart !== null && daysUntilStart > 0
          ? String(daysUntilStart)
          : "Segera",
      countdownSuffix:
        daysUntilStart !== null && daysUntilStart > 0
          ? "hari lagi dibuka"
          : "dibuka",
      progressPercent: 0,
      tone: "upcoming",
    }
  }

  if (state.status === "expired") {
    const origStr = period?.originalDeadline?.trim() ?? ""
    const effectiveStr = deadlineStr || origStr
    const effectiveParts = effectiveStr ? parseJakartaDateParts(effectiveStr) : null
    const effectiveDayMs = effectiveParts
      ? Date.UTC(effectiveParts.year, effectiveParts.month - 1, effectiveParts.day)
      : null
    const daysPassed =
      effectiveDayMs !== null
        ? Math.max(0, Math.round((todayMs - effectiveDayMs) / 86_400_000))
        : 0
    const origSuffix =
      origStr && deadlineStr && origStr !== deadlineStr
        ? ` · Tenggat asli ${formatJakartaDate(origStr)}`
        : ""
    return {
      title: "Batas pengumpulan",
      headline:
        effectiveStr && state.deadlineAt !== null
          ? formatJakartaDate(effectiveStr)
          : "Tenggat berakhir",
      countdownHighlight: daysPassed > 0 ? String(daysPassed) : "Berakhir",
      countdownSuffix: `${daysPassed > 0 ? "hari lewat tenggat" : "hari ini"}${origSuffix}`,
      progressPercent: 100,
      tone: "expired",
    }
  }

  if (state.status === "invalid") {
    return {
      title: "Batas pengumpulan",
      headline: "Jadwal tidak valid",
      countdownHighlight: "",
      countdownSuffix: "Perbaiki rentang di Admin",
      progressPercent: 0,
      tone: "closed",
    }
  }

  const origStr = period?.originalDeadline?.trim() ?? ""
  return {
    title: "Batas pengumpulan",
    headline:
      deadlineStr && deadlineDayMs !== null
        ? formatJakartaDate(deadlineStr)
        : origStr && parseJakartaDateParts(origStr)
          ? formatJakartaDate(origStr)
          : "Belum Dijadwalkan",
    countdownHighlight: "",
    countdownSuffix:
      state.status === "unscheduled"
        ? "Belum dibuka Admin"
        : "Pengiriman ditutup",
    progressPercent: 0,
    tone: "closed",
  }
}

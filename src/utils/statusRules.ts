import type {
  HistoryRecord,
  LateStatus,
  MasterStrategicGoal,
  ReportRealStatus,
  TriwulanProgramItem,
} from "../types/index.ts"
import {
  getOrganizationNode,
  parseSentAtTimestamp,
  resolveOrganization,
} from "./organizations.ts"
import {
  extractStrategicGoalCodePrefix,
  formatStrategicGoalCode,
} from "./strategicGoals.ts"
import {
  compareQuarters,
  deadlineCutoff,
  isPeriodClosedForOverdue,
  quarterFromMonth,
  resolveEffectiveOriginalDeadline,
  type Period,
} from "./workflow.ts"

export type TargetRealStatusInput = {
  percentage: number
  targetQuarter: string
  currentQuarter: string
  completedInQuarter?: string
  isTargetPeriodClosed?: boolean
  isTw4Ended?: boolean
  isUnsubmittedClosed?: boolean
  adminLateStatus?: LateStatus
  hasExplicitAdminOverride?: boolean
  isSubmitted?: boolean
  isActiveInQuarter?: boolean
  submittedAtMs?: number | null
  originalDeadline?: string | null
  reportingOriginalDeadline?: string | null
  nowMs?: number
}

export function isTw4PeriodFinalized(
  year: string,
  periods?: Record<string, Period>,
  nowMs = Date.now(),
): boolean {
  const tw4Period = periods?.[`${year}-IV`]
  return isPeriodClosedForOverdue(tw4Period, nowMs)
}

/**
 * 6 Aturan Baku Pengambilan Status Laporan Kinerja (Single Unified Status Engine):
 * 1. 100% & waktu belum lewat -> Selesai
 * 2. < 100% & waktu belum lewat -> Belum Selesai dan Belum Terlewat
 * 3. < 100% & waktu sudah lewat (bukan akhir TW IV) -> Belum Selesai dan Terlewat
 * 4. 100% & melewati batas waktu -> Selesai Terlambat (status terlambat didahulukan)
 * 5. Belum selesai (< 100%) hingga akhir TW IV (TW IV sudah berakhir/ditutup) -> Tidak Terselesaikan
 * 6. Unit tidak melapor sampai periode ditutup/berakhir -> Tidak Terlaporkan
 */
export function deriveTargetRealStatus(
  input: TargetRealStatusInput,
): ReportRealStatus {
  if (input.isUnsubmittedClosed) {
    return "Tidak Terlaporkan"
  }

  const pct = Number.isFinite(input.percentage) ? input.percentage : 0
  const targetQ = (input.targetQuarter || "I").trim().toUpperCase()
  const currentQ = (input.currentQuarter || "I").trim().toUpperCase()
  const completedQ = input.completedInQuarter?.trim().toUpperCase()

  const origDeadlineStr = input.originalDeadline?.trim() ?? ""
  const origCutoff = origDeadlineStr ? deadlineCutoff(origDeadlineStr) : NaN
  const hasValidOrigCutoff = Number.isFinite(origCutoff)

  const reportingOrigStr = input.reportingOriginalDeadline?.trim() ?? ""
  const reportingOrigCutoff = reportingOrigStr ? deadlineCutoff(reportingOrigStr) : NaN
  const hasReportingOrig = Number.isFinite(reportingOrigCutoff)

  const submittedMs =
    typeof input.submittedAtMs === "number" && Number.isFinite(input.submittedAtMs) && input.submittedAtMs > 0
      ? input.submittedAtMs
      : null
  const isSubmitted = input.isSubmitted ?? submittedMs !== null
  const isActive = input.isActiveInQuarter ?? true
  const hasExplicitOverride = Boolean(input.hasExplicitAdminOverride)

  const isReachedOrPastTarget = compareQuarters(currentQ, targetQ) >= 0
  const isSubmittedOnTimeOrigDeadline =
    isReachedOrPastTarget &&
    hasValidOrigCutoff &&
    submittedMs !== null &&
    submittedMs <= origCutoff
  const isSubmittedOnTimeReportingOrig =
    hasReportingOrig && submittedMs !== null && submittedMs <= reportingOrigCutoff
  const isSubmittedPastOrigDeadline =
    isReachedOrPastTarget &&
    hasValidOrigCutoff &&
    submittedMs !== null &&
    submittedMs > origCutoff
  const isSubmittedPastReportingOrig =
    isActive &&
    hasReportingOrig &&
    submittedMs !== null &&
    submittedMs > reportingOrigCutoff
  const isNowPastReportingOrig =
    isActive &&
    hasReportingOrig &&
    !isSubmitted &&
    typeof input.nowMs === "number" &&
    input.nowMs > reportingOrigCutoff
  const isNowPastOrigDeadline =
    isReachedOrPastTarget &&
    hasValidOrigCutoff &&
    !isSubmittedOnTimeOrigDeadline &&
    typeof input.nowMs === "number" &&
    input.nowMs > origCutoff

  const isPastTargetQuarter =
    compareQuarters(currentQ, targetQ) > 0 ||
    (isReachedOrPastTarget && Boolean(input.isTargetPeriodClosed)) ||
    isNowPastOrigDeadline

  if (input.adminLateStatus === "Tidak Terselesaikan" && pct < 100) {
    return "Tidak Terselesaikan"
  }

  if (pct >= 100) {
    if (hasExplicitOverride && input.adminLateStatus === "Tepat Waktu") {
      return "Selesai"
    }
    if (completedQ && compareQuarters(completedQ, targetQ) > 0) {
      return "Selesai Terlambat"
    }
    if (isSubmittedPastReportingOrig) {
      return "Selesai Terlambat"
    }
    if (completedQ && compareQuarters(completedQ, targetQ) < 0) {
      if (isNowPastReportingOrig) return "Selesai Terlambat"
      if (
        (hasExplicitOverride || !isSubmittedOnTimeReportingOrig) &&
        (input.adminLateStatus === "Pencapaian Terlambat" ||
          input.adminLateStatus === "Terlambat")
      ) {
        return "Selesai Terlambat"
      }
      return "Selesai"
    }
    if (
      (input.adminLateStatus === "Pencapaian Terlambat" ||
        input.adminLateStatus === "Terlambat") &&
      (hasExplicitOverride ||
        (!isSubmittedOnTimeOrigDeadline && !isSubmittedOnTimeReportingOrig))
    ) {
      return "Selesai Terlambat"
    }
    if (isSubmittedPastOrigDeadline || isNowPastReportingOrig) {
      return "Selesai Terlambat"
    }
    if (isSubmittedOnTimeOrigDeadline || isSubmittedOnTimeReportingOrig) {
      return "Selesai"
    }
    if (completedQ && completedQ === targetQ && submittedMs === null) {
      // Locked prior-quarter 100% row without explicit late override stays Selesai
      return "Selesai"
    }
    const completedLate =
      compareQuarters(currentQ, targetQ) > 0 ||
      isNowPastOrigDeadline ||
      (isReachedOrPastTarget &&
        Boolean(input.isTargetPeriodClosed) &&
        hasValidOrigCutoff &&
        !isSubmitted)

    // Status terlambat didahulukan walau capaian 100%
    if (completedLate) {
      return "Selesai Terlambat"
    }
    return "Selesai"
  }

  // Capaian < 100%: "Tidak Terselesaikan" hanya berlaku saat TW IV telah berakhir/ditutup
  if (input.isTw4Ended) {
    return "Tidak Terselesaikan"
  }

  if (hasExplicitOverride && input.adminLateStatus === "Tepat Waktu") {
    return "Belum Selesai dan Belum Terlewat"
  }

  if (
    isPastTargetQuarter ||
    isSubmittedPastReportingOrig ||
    isNowPastReportingOrig ||
    isSubmittedPastOrigDeadline ||
    (input.adminLateStatus === "Terlambat" &&
      (hasExplicitOverride || !isSubmittedOnTimeReportingOrig))
  ) {
    return "Belum Selesai dan Terlewat"
  }

  return "Belum Selesai dan Belum Terlewat"
}

export function isIncompleteWorkStatus(status: ReportRealStatus): boolean {
  return (
    status === "Belum Selesai dan Terlewat" ||
    status === "Tidak Terselesaikan"
  )
}

export function isAttentionRequiredStatus(status: ReportRealStatus): boolean {
  return (
    status === "Belum Selesai dan Terlewat" ||
    status === "Tidak Terselesaikan" ||
    status === "Tidak Terlaporkan"
  )
}

export function mapRealStatusToLegacyLateStatus(
  status: ReportRealStatus,
): LateStatus {
  switch (status) {
    case "Selesai":
    case "Belum Selesai dan Belum Terlewat":
      return "Tepat Waktu"
    case "Selesai Terlambat":
      return "Pencapaian Terlambat"
    case "Tidak Terselesaikan":
      return "Tidak Terselesaikan"
    case "Belum Selesai dan Terlewat":
    case "Tidak Terlaporkan":
      return "Terlambat"
  }
}

export function realStatusCssTone(
  status: ReportRealStatus,
): "done" | "late-done" | "progress" | "overdue" | "unresolved" | "unreported" {
  switch (status) {
    case "Selesai":
      return "done"
    case "Selesai Terlambat":
      return "late-done"
    case "Belum Selesai dan Belum Terlewat":
      return "progress"
    case "Belum Selesai dan Terlewat":
      return "overdue"
    case "Tidak Terselesaikan":
      return "unresolved"
    case "Tidak Terlaporkan":
      return "unreported"
  }
}

export type SsConditionBreakdown = {
  ssCode: string
  strategicGoal: string
  total: number
  selesai: number
  selesaiTerlambat: number
  belumSelesai: number
  belumSelesaiTerlewat: number
  tidakTerselesaikan: number
  tidakTerlaporkan: number
  averagePercent: number
  summaryText: string
}

export type SasaranConditionItem = {
  id: string
  ssCode: string
  strategicGoal: string
  program: string
  target: string
  percentage: number
  realStatus: ReportRealStatus
  targetQuarter: string
}

export type QuarterConditionBreakdown = {
  total: number
  selesai: number
  selesaiTerlambat: number
  belumSelesai: number
  belumSelesaiTerlewat: number
  tidakTerselesaikan: number
  tidakTerlaporkan: number
  summaryText: string
  perSs: SsConditionBreakdown[]
  perSasaran: SasaranConditionItem[]
}

function formatConditionParts(counts: {
  selesai: number
  selesaiTerlambat: number
  belumSelesai: number
  belumSelesaiTerlewat: number
  tidakTerselesaikan: number
  tidakTerlaporkan: number
}): string {
  const parts: string[] = []
  if (counts.selesai > 0) parts.push(`${counts.selesai} selesai`)
  if (counts.selesaiTerlambat > 0)
    parts.push(`${counts.selesaiTerlambat} selesai terlambat`)
  if (counts.belumSelesai > 0) parts.push(`${counts.belumSelesai} belum selesai`)
  if (counts.belumSelesaiTerlewat > 0)
    parts.push(`${counts.belumSelesaiTerlewat} belum selesai dan terlewat`)
  if (counts.tidakTerselesaikan > 0)
    parts.push(`${counts.tidakTerselesaikan} tidak terselesaikan`)
  if (counts.tidakTerlaporkan > 0)
    parts.push(`${counts.tidakTerlaporkan} tidak terlaporkan`)
  return parts.join(", ")
}

function compactSsCode(rawCode?: string, fallbackIdx = 1): string {
  const cleaned = (rawCode ?? "").trim().toUpperCase()
  const match = cleaned.match(/^SS[\s_-]*0*(\d+)$/)
  if (match) return `SS${match[1].padStart(2, "0")}`
  if (cleaned) return cleaned.replace(/[\s-]+/g, "")
  return `SS${String(Math.max(1, fallbackIdx)).padStart(2, "0")}`
}

export function resolveRecordSubmittedTimestamp(
  record?: Pick<
    HistoryRecord,
    "submittedAt" | "firstSubmittedAt" | "sentAt" | "updatedAt" | "reviews" | "status" | "unsubmittedClosed"
  > | null,
): number | null {
  if (!record || record.unsubmittedClosed) return null
  for (const isoCandidate of [record.firstSubmittedAt, record.submittedAt]) {
    if (isoCandidate) {
      const parsed = Date.parse(isoCandidate)
      if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
  }
  const sentMs = parseSentAtTimestamp(record.sentAt || "")
  if (sentMs > 0) return sentMs
  if (record.status && record.status !== "Draf") {
    if (Array.isArray(record.reviews) && record.reviews.length > 0) {
      let earliest = Infinity
      for (const rev of record.reviews) {
        const ts = rev?.at ? Date.parse(rev.at) : NaN
        if (Number.isFinite(ts) && ts > 0 && ts < earliest) {
          earliest = ts
        }
      }
      if (Number.isFinite(earliest)) return earliest
    }
    if (record.updatedAt) {
      const upd = Date.parse(record.updatedAt)
      if (Number.isFinite(upd) && upd > 0) return upd
    }
  }
  return null
}

/** Finds the earliest manual submitted timestamp for a unit's specific quarter record (used to recompute locked carryover 100% rows). */
export function findUnitQuarterSubmittedTimestamp(
  allRecords: HistoryRecord[] | undefined,
  year: string,
  quarter: string,
  unitCode?: string | null,
): number | null {
  if (!allRecords?.length || !year || !quarter || !unitCode) return null
  const qNorm = quarter.trim().toUpperCase()
  const targetCanon = (getOrganizationNode(unitCode)?.id ?? unitCode).trim().toLowerCase()
  const periodRe = new RegExp(`^Triwulan\\s+${qNorm}\\b.*\\b${year}\\b`, "i")
  let earliest = Infinity
  for (const rec of allRecords) {
    if (rec.type !== "Laporan Triwulan" || rec.status === "Draf" || rec.unsubmittedClosed) {
      continue
    }
    if (!periodRe.test((rec.period ?? "").trim())) continue
    const raw = resolveOrganization(rec)?.subUnit || rec.subUnit || rec.unit || ""
    const canon = (getOrganizationNode(raw)?.id ?? raw).trim().toLowerCase()
    if (canon !== targetCanon) continue
    const ts = resolveRecordSubmittedTimestamp(rec)
    if (ts !== null && ts < earliest) earliest = ts
  }
  return Number.isFinite(earliest) ? earliest : null
}

const LEGACY_MONTH_NAME_MAP: Record<string, number> = {
  januari: 1,
  jan: 1,
  februari: 2,
  feb: 2,
  maret: 3,
  mar: 3,
  april: 4,
  apr: 4,
  mei: 5,
  may: 5,
  juni: 6,
  jun: 6,
  juli: 7,
  jul: 7,
  agustus: 8,
  agu: 8,
  agt: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  oktober: 10,
  okt: 10,
  oct: 10,
  november: 11,
  nov: 11,
  desember: 12,
  des: 12,
  dec: 12,
}

/** Parses legacy month range strings (YYYY-MM or Indonesian month names) into monthStart/monthEnd/targetQuarter. */
export function parseLegacyMonthRange(
  raw?: string | null,
  fallbackYear?: string,
  fallbackQuarter?: string,
): { monthStart: string; monthEnd: string; targetQuarter: string } {
  const cleaned = (raw ?? "").trim()
  const yr = fallbackYear && /^\d{4}$/.test(fallbackYear) ? fallbackYear : "2026"
  if (cleaned && cleaned !== "-") {
    const ymMatches = Array.from(cleaned.matchAll(/\b(\d{4})-(\d{1,2})\b/g))
    if (ymMatches.length > 0) {
      const first = ymMatches[0]
      const last = ymMatches[ymMatches.length - 1]
      const mStart = `${first[1]}-${String(Math.min(12, Math.max(1, Number(first[2])))).padStart(2, "0")}`
      const mEnd = `${last[1]}-${String(Math.min(12, Math.max(1, Number(last[2])))).padStart(2, "0")}`
      return {
        monthStart: mStart,
        monthEnd: mEnd,
        targetQuarter: quarterFromMonth(mEnd) || fallbackQuarter || "I",
      }
    }
    const qMatch = cleaned.match(/\b(?:TW|Triwulan)\s*(IV|III|II|I)\b/gi)
    if (qMatch && qMatch.length > 0) {
      const lastQ = qMatch[qMatch.length - 1].replace(/^(?:TW|Triwulan)\s*/i, "").toUpperCase()
      return { monthStart: "", monthEnd: "", targetQuarter: lastQ }
    }
    const tokens = cleaned
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
    const foundMonths: number[] = []
    for (const tok of tokens) {
      if (LEGACY_MONTH_NAME_MAP[tok] !== undefined) {
        foundMonths.push(LEGACY_MONTH_NAME_MAP[tok])
      }
    }
    if (foundMonths.length > 0) {
      const firstM = foundMonths[0]
      const lastM = foundMonths[foundMonths.length - 1]
      const mStart = `${yr}-${String(firstM).padStart(2, "0")}`
      const mEnd = `${yr}-${String(lastM).padStart(2, "0")}`
      return {
        monthStart: mStart,
        monthEnd: mEnd,
        targetQuarter: quarterFromMonth(mEnd) || fallbackQuarter || "I",
      }
    }
  }
  return { monthStart: "", monthEnd: "", targetQuarter: fallbackQuarter || "I" }
}

/** Reconstructs TriwulanProgramItem[] from legacy record.items when triwulanPrograms is absent/empty. */
export function reconstructTriwulanProgramsFromItems(
  record?: HistoryRecord | null,
  fallbackYear?: string,
  fallbackQuarter?: string,
): TriwulanProgramItem[] {
  if (!record || !Array.isArray(record.items) || record.items.length === 0) return []
  const items = record.items
  let stride = 12
  const firstGoal = items.findIndex((it) => it.label === "Sasaran Strategis")
  if (firstGoal >= 0) {
    const secondGoal = items.findIndex(
      (it, idx) => idx > firstGoal && it.label === "Sasaran Strategis",
    )
    if (secondGoal > firstGoal) stride = secondGoal - firstGoal
    else if (items.length <= 14) stride = items.length
  } else if (items.length <= 14) {
    stride = items.length
  }
  const yr = fallbackYear || record.period?.match(/\b(\d{4})\b/)?.[1] || "2026"
  const q =
    fallbackQuarter ||
    record.period?.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]?.toUpperCase() ||
    "I"
  const programs: TriwulanProgramItem[] = []
  for (let i = 0; i < items.length; i += stride) {
    const chunk = items.slice(i, i + stride)
    const goalVal = chunk.find((c) => c.label === "Sasaran Strategis")?.value?.trim() ?? ""
    const progVal = chunk.find((c) => c.label === "Program Kerja")?.value?.trim() ?? ""
    const targetVal = chunk.find((c) => c.label === "Sasaran")?.value?.trim() ?? ""
    const monthVal = chunk.find((c) => c.label.includes("Bulan"))?.value?.trim() ?? ""
    const stageVal = chunk.find((c) => c.label.includes("Tahap"))?.value?.trim() ?? ""
    const realVal =
      chunk.find(
        (c) => c.label.includes("Realisasi Pelaksanaan") || c.label === "Realisasi",
      )?.value?.trim() ?? ""
    const pctVal = chunk.find((c) => c.label.includes("(%)"))?.value?.trim() ?? ""
    const obsVal =
      chunk.find(
        (c) => c.label.includes("Kendala") && !c.label.includes("Penyelesaian"),
      )?.value?.trim() ?? ""
    const solVal = chunk.find((c) => c.label.includes("Rencana"))?.value?.trim() ?? ""
    const solTimeVal = chunk.find((c) => c.label.includes("Waktu"))?.value?.trim() ?? ""
    const noteVal = chunk.find((c) => c.label.includes("Keterangan"))?.value?.trim() ?? ""
    const evVal = chunk.find((c) => c.label.includes("Evidence"))?.value?.trim() ?? ""
    const hasMeaningful = Boolean(
      (goalVal && goalVal !== "-") ||
        (progVal && progVal !== "-") ||
        (targetVal && targetVal !== "-") ||
        (pctVal && pctVal !== "-"),
    )
    if (!hasMeaningful) continue
    const parsedMonth = parseLegacyMonthRange(monthVal, yr, q)
    const sasId = `sas-${i}`
    const sasItem = {
      id: sasId,
      strategicGoal: goalVal || "-",
      target: targetVal || "-",
      monthStart: parsedMonth.monthStart,
      monthEnd: parsedMonth.monthEnd,
      startQuarter: quarterFromMonth(parsedMonth.monthStart) || q,
      targetQuarter: parsedMonth.targetQuarter,
      stage: stageVal === "-" ? "" : stageVal,
      stageTargetTime: "",
      realization: realVal === "-" ? "" : realVal,
      percentage: pctVal === "-" ? "" : pctVal.replace("%", "").trim(),
      obstacle: obsVal === "-" ? "" : obsVal,
      solution: solVal === "-" ? "" : solVal,
      solutionTime: solTimeVal === "-" ? "" : solTimeVal,
      notes: noteVal === "-" ? "" : noteVal,
      evidence: evVal === "-" ? "" : evVal,
    }
    const last = programs[programs.length - 1]
    if (last && last.strategicGoal === (goalVal || "-") && last.program === (progVal || "-")) {
      last.sasaranList.push(sasItem)
    } else {
      programs.push({
        id: `prog-${programs.length + 1}`,
        strategicGoal: goalVal || "-",
        program: progVal || "-",
        sasaranList: [sasItem],
      })
    }
  }
  return programs
}

export function summarizeQuarterRealCondition({
  record,
  programs,
  allRecords,
  quarter,
  year,
  periods,
  strategicGoals = [],
  nowMs = Date.now(),
}: {
  record?: HistoryRecord | null
  programs?: TriwulanProgramItem[]
  allRecords?: HistoryRecord[]
  quarter: string
  year: string
  periods?: Record<string, Period>
  strategicGoals?: MasterStrategicGoal[]
  nowMs?: number
}): QuarterConditionBreakdown {
  const empty: QuarterConditionBreakdown = {
    total: 0,
    selesai: 0,
    selesaiTerlambat: 0,
    belumSelesai: 0,
    belumSelesaiTerlewat: 0,
    tidakTerselesaikan: 0,
    tidakTerlaporkan: 0,
    summaryText: "",
    perSs: [],
    perSasaran: [],
  }
  const qCode = (quarter || "I").toUpperCase()
  const rawPrograms =
    programs ??
    (record?.triwulanPrograms && record.triwulanPrograms.length > 0
      ? record.triwulanPrograms
      : reconstructTriwulanProgramsFromItems(record, year, qCode))
  if (!rawPrograms.length) return empty
  const sourcePrograms = rawPrograms

  const tw4Period = periods?.[`${year}-IV`]
  const tw4OrigStr = resolveEffectiveOriginalDeadline(tw4Period)
  const tw4OrigCutoff = tw4OrigStr ? deadlineCutoff(tw4OrigStr) : NaN
  const isTw4Ended =
    qCode === "IV" &&
    ((Boolean(record) && record!.status !== "Draf") ||
      isTw4PeriodFinalized(year, periods, nowMs) ||
      (Number.isFinite(tw4OrigCutoff) && nowMs > tw4OrigCutoff))
  const submittedAtMs =
    record && record.status !== "Draf" && !record.unsubmittedClosed
      ? resolveRecordSubmittedTimestamp(record)
      : null

  const codeById = new Map<string, string>()
  const codeByName = new Map<string, string>()
  const masterNameByCode = new Map<string, string>()
  const usedCodes = new Set<string>()
  strategicGoals.forEach((g, idx) => {
    const c = formatStrategicGoalCode(g.code, idx + 1)
    usedCodes.add(c)
    if (g.id) codeById.set(g.id, c)
    if (g.name) {
      const strippedLower = extractStrategicGoalCodePrefix(g.name).stripped.toLowerCase()
      const fullLower = g.name.trim().replace(/\s+/g, " ").toLowerCase()
      if (g.active !== false || !codeByName.has(strippedLower)) {
        codeByName.set(strippedLower, c)
      }
      if (g.active !== false || !codeByName.has(fullLower)) {
        codeByName.set(fullLower, c)
      }
      if (g.active !== false || !masterNameByCode.has(c)) {
        masterNameByCode.set(c, g.name.trim())
      }
    }
  })
  const fallbackCodeMap = new Map<string, string>()
  let nextFallback = 1
  const resolveCode = (
    goalId?: string,
    goalName?: string,
  ): { code: string; isMaster: boolean; displayName: string } => {
    const parsed = extractStrategicGoalCodePrefix(goalName)
    const strippedLower = parsed.stripped.toLowerCase()
    const fullLower = (goalName ?? "").trim().replace(/\s+/g, " ").toLowerCase()
    const hitById = goalId ? codeById.get(goalId) : undefined
    const hitByName =
      (strippedLower ? codeByName.get(strippedLower) : undefined) ||
      (fullLower ? codeByName.get(fullLower) : undefined)
    const hitByPrefixCode =
      parsed.code && masterNameByCode.has(parsed.code) ? parsed.code : undefined
    const masterHit = hitById || hitByName || hitByPrefixCode
    if (masterHit) {
      return {
        code: masterHit,
        isMaster: true,
        displayName: masterNameByCode.get(masterHit) || parsed.stripped || goalName || "Sasaran Strategis",
      }
    }
    const key = strippedLower || fullLower || "__default__"
    const existing = fallbackCodeMap.get(key)
    if (existing) {
      return {
        code: existing,
        isMaster: false,
        displayName: parsed.stripped || goalName || "Sasaran Strategis",
      }
    }
    let candidate = parsed.code && !usedCodes.has(parsed.code)
      ? parsed.code
      : compactSsCode("", nextFallback++)
    while (usedCodes.has(candidate)) {
      candidate = compactSsCode("", nextFallback++)
    }
    usedCodes.add(candidate)
    fallbackCodeMap.set(key, candidate)
    return {
      code: candidate,
      isMaster: false,
      displayName: parsed.stripped || goalName || "Sasaran Strategis",
    }
  }

  let total = 0
  let selesai = 0
  let selesaiTerlambat = 0
  let belumSelesai = 0
  let belumSelesaiTerlewat = 0
  let tidakTerselesaikan = 0
  let tidakTerlaporkan = 0

  type SsAcc = SsConditionBreakdown & { pctSum: number }
  const ssMap = new Map<string, SsAcc>()
  const perSasaran: SasaranConditionItem[] = []

  for (const prog of sourcePrograms) {
    for (const sas of prog.sasaranList) {
      total += 1
      const startQ = (sas.startQuarter || quarterFromMonth(sas.monthStart) || "I").trim().toUpperCase()
      const targetQ = (
        sas.targetQuarter ||
        quarterFromMonth(sas.monthEnd || sas.monthStart) ||
        startQ
      ).trim().toUpperCase()
      const pctRaw = Number.parseFloat(
        (sas.percentage ?? "").replace("%", "").replace(",", "."),
      )
      const pct = sas.isLockedCompleted
        ? 100
        : Number.isFinite(pctRaw)
          ? Math.min(100, Math.max(0, pctRaw))
          : 0

      const targetPeriod = periods?.[`${year}-${targetQ}`]
      const originalDeadline = resolveEffectiveOriginalDeadline(targetPeriod)
      const isTargetPeriodClosed =
        isPeriodClosedForOverdue(targetPeriod, nowMs) &&
        compareQuarters(qCode, targetQ) >= 0

      const completedQ = sas.completedInQuarter?.trim().toUpperCase()
      const isPriorLocked = Boolean(
        sas.isLockedCompleted && completedQ && completedQ !== qCode,
      )
      const evalReportingQ = isPriorLocked ? completedQ! : qCode
      const reportingPeriod = periods?.[`${year}-${evalReportingQ}`]
      const reportingOriginalDeadline = resolveEffectiveOriginalDeadline(reportingPeriod)
      const recordUnitCode =
        (record ? resolveOrganization(record)?.subUnit : undefined) ||
        record?.subUnit ||
        record?.unit ||
        ""
      const rowSubmittedAtMs = isPriorLocked
        ? findUnitQuarterSubmittedTimestamp(allRecords, year, completedQ!, recordUnitCode)
        : submittedAtMs
      const isRowSubmitted = isPriorLocked
        ? true
        : Boolean(record && record.status !== "Draf" && !record.unsubmittedClosed)
      const hasRowInput = Boolean(
        sas.stage?.trim() ||
          sas.realization?.trim() ||
          sas.evidence?.trim() ||
          pct > 0,
      )
      const isActiveInQuarter = compareQuarters(qCode, startQ) >= 0 || hasRowInput
      const hasExplicitAdminOverride = Boolean(
        sas.adminLateNote && sas.adminLateNote.startsWith("Ditetapkan Admin:"),
      )
      const rawLateNote = record?.lateNotes?.[sas.id]
      const effectiveAdminLate =
        hasExplicitAdminOverride
          ? rawLateNote ?? sas.lateStatus
          : rawLateNote && rawLateNote !== "Tepat Waktu"
            ? rawLateNote
            : sas.lateStatus && sas.lateStatus !== "Tepat Waktu"
              ? sas.lateStatus
              : undefined

      const realStatus = deriveTargetRealStatus({
        percentage: pct,
        targetQuarter: targetQ,
        currentQuarter: qCode,
        completedInQuarter: sas.completedInQuarter,
        isTargetPeriodClosed,
        isTw4Ended,
        isUnsubmittedClosed: Boolean(record?.unsubmittedClosed),
        adminLateStatus: effectiveAdminLate,
        hasExplicitAdminOverride,
        isSubmitted: isRowSubmitted,
        isActiveInQuarter,
        submittedAtMs: rowSubmittedAtMs,
        originalDeadline,
        reportingOriginalDeadline,
        nowMs,
      })

      if (realStatus === "Selesai") selesai += 1
      else if (realStatus === "Selesai Terlambat") selesaiTerlambat += 1
      else if (realStatus === "Belum Selesai dan Belum Terlewat")
        belumSelesai += 1
      else if (realStatus === "Belum Selesai dan Terlewat")
        belumSelesaiTerlewat += 1
      else if (realStatus === "Tidak Terselesaikan") tidakTerselesaikan += 1
      else if (realStatus === "Tidak Terlaporkan") tidakTerlaporkan += 1

      const goalId =
        sas.strategicGoalId ||
        sas.annualSource?.strategicGoalId ||
        prog.strategicGoalId
      const goalName =
        sas.strategicGoal ||
        sas.annualSource?.strategicGoal ||
        prog.strategicGoal ||
        "Sasaran Strategis"
      const resolvedGoal = resolveCode(goalId, goalName)
      const ssCode = resolvedGoal.code
      const displayGoalName = resolvedGoal.displayName
      const ssKey = resolvedGoal.isMaster
        ? `master::${ssCode}`
        : `custom::${ssCode}||${displayGoalName.trim().toLowerCase()}`
      let acc = ssMap.get(ssKey)
      if (!acc) {
        acc = {
          ssCode,
          strategicGoal: displayGoalName,
          total: 0,
          selesai: 0,
          selesaiTerlambat: 0,
          belumSelesai: 0,
          belumSelesaiTerlewat: 0,
          tidakTerselesaikan: 0,
          tidakTerlaporkan: 0,
          averagePercent: 0,
          summaryText: "",
          pctSum: 0,
        }
        ssMap.set(ssKey, acc)
      }
      acc.total += 1
      acc.pctSum += pct
      if (realStatus === "Selesai") acc.selesai += 1
      else if (realStatus === "Selesai Terlambat") acc.selesaiTerlambat += 1
      else if (realStatus === "Belum Selesai dan Belum Terlewat")
        acc.belumSelesai += 1
      else if (realStatus === "Belum Selesai dan Terlewat")
        acc.belumSelesaiTerlewat += 1
      else if (realStatus === "Tidak Terselesaikan") acc.tidakTerselesaikan += 1
      else if (realStatus === "Tidak Terlaporkan") acc.tidakTerlaporkan += 1

      perSasaran.push({
        id: sas.id || `${prog.id}-${total}`,
        ssCode,
        strategicGoal: displayGoalName,
        program: prog.program || "Program Kerja",
        target: sas.target || "-",
        percentage: pct,
        realStatus,
        targetQuarter: targetQ,
      })
    }
  }

  if (total === 0) return empty

  const perSs: SsConditionBreakdown[] = Array.from(ssMap.values())
    .map(({ pctSum, ...rest }) => ({
      ...rest,
      averagePercent: rest.total ? Math.round((pctSum / rest.total) * 10) / 10 : 0,
      summaryText: formatConditionParts(rest),
    }))
    .sort((a, b) => a.ssCode.localeCompare(b.ssCode, undefined, { numeric: true }))

  return {
    total,
    selesai,
    selesaiTerlambat,
    belumSelesai,
    belumSelesaiTerlewat,
    tidakTerselesaikan,
    tidakTerlaporkan,
    summaryText: formatConditionParts({
      selesai,
      selesaiTerlambat,
      belumSelesai,
      belumSelesaiTerlewat,
      tidakTerselesaikan,
      tidakTerlaporkan,
    }),
    perSs,
    perSasaran,
  }
}

export type QuarterStepConditionTone = "ok" | "warn" | "neutral"

export function formatQuarterStepCondition(
  breakdown: Pick<
    QuarterConditionBreakdown,
    | "total"
    | "selesai"
    | "selesaiTerlambat"
    | "belumSelesai"
    | "belumSelesaiTerlewat"
    | "tidakTerselesaikan"
    | "tidakTerlaporkan"
    | "summaryText"
  >,
): { text: string; tone: QuarterStepConditionTone } {
  if (!breakdown || breakdown.total <= 0) {
    return { text: "", tone: "neutral" }
  }
  const hasProblem =
    breakdown.selesaiTerlambat > 0 ||
    breakdown.belumSelesaiTerlewat > 0 ||
    breakdown.tidakTerselesaikan > 0 ||
    breakdown.tidakTerlaporkan > 0

  if (breakdown.selesai === breakdown.total) {
    return {
      text: `${breakdown.total} sasaran: semua selesai`,
      tone: "ok",
    }
  }

  const detail =
    breakdown.summaryText ||
    formatConditionParts({
      selesai: breakdown.selesai,
      selesaiTerlambat: breakdown.selesaiTerlambat,
      belumSelesai: breakdown.belumSelesai,
      belumSelesaiTerlewat: breakdown.belumSelesaiTerlewat,
      tidakTerselesaikan: breakdown.tidakTerselesaikan,
      tidakTerlaporkan: breakdown.tidakTerlaporkan,
    })

  return {
    text: detail ? `${breakdown.total} sasaran: ${detail}` : `${breakdown.total} sasaran`,
    tone: hasProblem ? "warn" : "neutral",
  }
}

export type AggregatedSsConditionRow = SsConditionBreakdown & {
  unitCount: number
  completionPercent: number
}

export type AggregatedQuarterCondition = Omit<
  QuarterConditionBreakdown,
  "perSs" | "perSasaran"
> & {
  unitCount: number
  unreportedUnitCount: number
  averagePercent: number
  completionPercent: number
  perSs: AggregatedSsConditionRow[]
}

/**
 * Aggregates real condition per Sasaran Strategis across multiple units for Admin
 * and Pimpinan dashboards, deduplicating the latest non-draft Triwulan record per
 * canonical unit and merging counts/exact percentages by canonical SS code.
 */
export function aggregateQuarterRealCondition({
  records,
  quarter,
  year,
  periods,
  strategicGoals = [],
  allowedSubUnits,
  nowMs = Date.now(),
}: {
  records: HistoryRecord[]
  quarter: string
  year: string
  periods?: Record<string, Period>
  strategicGoals?: MasterStrategicGoal[]
  allowedSubUnits?: string[]
  nowMs?: number
}): AggregatedQuarterCondition {
  const qCode = (quarter || "I").trim().toUpperCase()
  const periodRegex = new RegExp(`^Triwulan\\s+${qCode}\\b.*\\b${year}\\b`, "i")
  const allowedSet = Array.isArray(allowedSubUnits)
    ? new Set(
        allowedSubUnits.map((id) =>
          (getOrganizationNode(id)?.id ?? id).trim().toLowerCase(),
        ),
      )
    : null

  const statusRank = (s: HistoryRecord["status"]) =>
    s === "Disetujui" ? 3 : s === "Menunggu" ? 2 : s === "Revisi" ? 1 : 0
  const latestByUnit = new Map<string, { rec: HistoryRecord; ts: number; rank: number; isManual: boolean }>()
  for (const rec of records) {
    if (rec.type !== "Laporan Triwulan" || rec.status === "Draf") continue
    if (!periodRegex.test((rec.period ?? "").trim())) continue
    const rawUnit =
      resolveOrganization(rec)?.subUnit || rec.subUnit || rec.unit || ""
    const unitKey = (getOrganizationNode(rawUnit)?.id ?? rawUnit)
      .trim()
      .toLowerCase()
    if (!unitKey) continue
    if (allowedSet && !allowedSet.has(unitKey)) continue
    const ts =
      (rec.updatedAt ? Date.parse(rec.updatedAt) : 0) ||
      parseSentAtTimestamp(rec.sentAt || "")
    const rank = statusRank(rec.status)
    const isManual = !rec.unsubmittedClosed
    const prev = latestByUnit.get(unitKey)
    if (
      !prev ||
      (isManual && !prev.isManual) ||
      (isManual === prev.isManual &&
        (ts > prev.ts || (ts === prev.ts && rank > prev.rank)))
    ) {
      latestByUnit.set(unitKey, { rec, ts, rank, isManual })
    }
  }

  const masterNameByCode = new Map<string, string>()
  const masterCodeByName = new Map<string, string>()
  const usedMasterCodes = new Set<string>()
  strategicGoals.forEach((g, idx) => {
    if (g.name) {
      const code = formatStrategicGoalCode(g.code, idx + 1)
      usedMasterCodes.add(code)
      if (!masterNameByCode.has(code) || g.active !== false) {
        masterNameByCode.set(code, g.name.trim())
      }
      const strippedLower = extractStrategicGoalCodePrefix(g.name).stripped.toLowerCase()
      if (!masterCodeByName.has(strippedLower) || g.active !== false) {
        masterCodeByName.set(strippedLower, code)
      }
    }
  })

  type Acc = SsConditionBreakdown & { pctSum: number; units: Set<string>; isMaster: boolean }
  const ssMap = new Map<string, Acc>()
  const countedUnits = new Set<string>()
  const unreportedUnits = new Set<string>()
  let total = 0
  let totalPctSum = 0
  let selesai = 0
  let selesaiTerlambat = 0
  let belumSelesai = 0
  let belumSelesaiTerlewat = 0
  let tidakTerselesaikan = 0
  let tidakTerlaporkan = 0

  for (const [unitKey, { rec }] of latestByUnit.entries()) {
    if (rec.unsubmittedClosed) {
      unreportedUnits.add(unitKey)
      continue
    }
    const breakdown = summarizeQuarterRealCondition({
      record: rec,
      allRecords: records,
      quarter: qCode,
      year,
      periods,
      strategicGoals,
      nowMs,
    })
    if (breakdown.perSasaran.length === 0) continue
    countedUnits.add(unitKey)
    for (const item of breakdown.perSasaran) {
      total += 1
      totalPctSum += item.percentage
      if (item.realStatus === "Selesai") selesai += 1
      else if (item.realStatus === "Selesai Terlambat") selesaiTerlambat += 1
      else if (item.realStatus === "Belum Selesai dan Belum Terlewat")
        belumSelesai += 1
      else if (item.realStatus === "Belum Selesai dan Terlewat")
        belumSelesaiTerlewat += 1
      else if (item.realStatus === "Tidak Terselesaikan")
        tidakTerselesaikan += 1
      else if (item.realStatus === "Tidak Terlaporkan") tidakTerlaporkan += 1

      const isMaster = Boolean(item.ssCode && masterNameByCode.has(item.ssCode))
      const strippedLower = extractStrategicGoalCodePrefix(item.strategicGoal).stripped.toLowerCase()
      const matchedMaster = isMaster ? item.ssCode : masterCodeByName.get(strippedLower)
      const bucketKey = matchedMaster
        ? `master::${matchedMaster}`
        : `custom::${strippedLower || "sasaran-strategis"}`
      let acc = ssMap.get(bucketKey)
      if (!acc) {
        acc = {
          ssCode: matchedMaster || "",
          strategicGoal: matchedMaster
            ? (masterNameByCode.get(matchedMaster) || item.strategicGoal)
            : (extractStrategicGoalCodePrefix(item.strategicGoal).stripped || item.strategicGoal),
          isMaster: Boolean(matchedMaster),
          total: 0,
          selesai: 0,
          selesaiTerlambat: 0,
          belumSelesai: 0,
          belumSelesaiTerlewat: 0,
          tidakTerselesaikan: 0,
          tidakTerlaporkan: 0,
          averagePercent: 0,
          summaryText: "",
          pctSum: 0,
          units: new Set<string>(),
        }
        ssMap.set(bucketKey, acc)
      }
      acc.total += 1
      acc.pctSum += item.percentage
      acc.units.add(unitKey)
      if (item.realStatus === "Selesai") acc.selesai += 1
      else if (item.realStatus === "Selesai Terlambat")
        acc.selesaiTerlambat += 1
      else if (item.realStatus === "Belum Selesai dan Belum Terlewat")
        acc.belumSelesai += 1
      else if (item.realStatus === "Belum Selesai dan Terlewat")
        acc.belumSelesaiTerlewat += 1
      else if (item.realStatus === "Tidak Terselesaikan")
        acc.tidakTerselesaikan += 1
      else if (item.realStatus === "Tidak Terlaporkan")
        acc.tidakTerlaporkan += 1
    }
  }

  // Assign deterministic sequential fallback SS codes to unmatched goals after sorting alphabetically
  const usedAggCodes = new Set<string>(usedMasterCodes)
  const customBuckets = Array.from(ssMap.values())
    .filter((b) => !b.isMaster)
    .sort((a, b) => a.strategicGoal.localeCompare(b.strategicGoal, "id"))
  let nextCustomIdx = 1
  for (const bucket of customBuckets) {
    let candidate = compactSsCode("", nextCustomIdx++)
    while (usedAggCodes.has(candidate)) {
      candidate = compactSsCode("", nextCustomIdx++)
    }
    usedAggCodes.add(candidate)
    bucket.ssCode = candidate
  }

  const perSs: AggregatedSsConditionRow[] = Array.from(ssMap.values())
    .map(({ pctSum, units, isMaster: _isMaster, ...rest }) => {
      const doneCount = rest.selesai + rest.selesaiTerlambat
      return {
        ...rest,
        unitCount: units.size,
        averagePercent: rest.total
          ? Math.round((pctSum / rest.total) * 10) / 10
          : 0,
        completionPercent: rest.total
          ? Math.round((doneCount / rest.total) * 1000) / 10
          : 0,
        summaryText: formatConditionParts(rest),
      }
    })
    .sort((a, b) => a.ssCode.localeCompare(b.ssCode, undefined, { numeric: true }))

  // Count allowed units with no manual submission when this reporting quarter is closed/expired.
  const quarterPeriod = periods?.[`${year}-${qCode}`]
  if (allowedSet && isPeriodClosedForOverdue(quarterPeriod, nowMs)) {
    for (const unitKey of allowedSet) {
      const entry = latestByUnit.get(unitKey)
      if (!entry || !entry.isManual) {
        unreportedUnits.add(unitKey)
      }
    }
  }
  const reportedUnreportedCount = Math.max(tidakTerlaporkan, unreportedUnits.size)

  const doneTotal = selesai + selesaiTerlambat
  return {
    unitCount: countedUnits.size,
    unreportedUnitCount: unreportedUnits.size,
    total,
    selesai,
    selesaiTerlambat,
    belumSelesai,
    belumSelesaiTerlewat,
    tidakTerselesaikan,
    tidakTerlaporkan: reportedUnreportedCount,
    averagePercent: total ? Math.round((totalPctSum / total) * 10) / 10 : 0,
    completionPercent: total ? Math.round((doneTotal / total) * 1000) / 10 : 0,
    summaryText: formatConditionParts({
      selesai,
      selesaiTerlambat,
      belumSelesai,
      belumSelesaiTerlewat,
      tidakTerselesaikan,
      tidakTerlaporkan,
    }),
    perSs,
  }
}

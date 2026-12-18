import type {
  HistoryRecord,
  LateStatus,
  MasterStrategicGoal,
  ReportRealStatus,
  TriwulanProgramItem,
} from "../types/index.ts"
import { parseSentAtTimestamp } from "./organizations.ts"
import {
  compareQuarters,
  deadlineCutoff,
  getPeriodState,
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
  submittedAtMs?: number | null
  originalDeadline?: string | null
  nowMs?: number
}

export function isTw4PeriodFinalized(
  year: string,
  periods?: Record<string, Period>,
  nowMs = Date.now(),
): boolean {
  const tw4Period = periods?.[`${year}-IV`]
  if (!tw4Period) return false
  const tw4State = getPeriodState(tw4Period, nowMs)
  return (
    tw4State.status === "expired" ||
    Boolean(tw4State.status === "closed" && tw4Period.closedByAdmin)
  )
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
  const targetQ = (input.targetQuarter || "I").toUpperCase()
  const currentQ = (input.currentQuarter || "I").toUpperCase()
  const completedQ = input.completedInQuarter?.trim().toUpperCase()

  const origDeadlineStr = input.originalDeadline?.trim() ?? ""
  const origCutoff = origDeadlineStr ? deadlineCutoff(origDeadlineStr) : NaN
  const hasValidOrigCutoff = Number.isFinite(origCutoff)
  const submittedMs =
    typeof input.submittedAtMs === "number" && Number.isFinite(input.submittedAtMs) && input.submittedAtMs > 0
      ? input.submittedAtMs
      : null
  const isNowPastOrigDeadline =
    hasValidOrigCutoff && typeof input.nowMs === "number" && input.nowMs > origCutoff
  const isSubmittedPastOrigDeadline =
    hasValidOrigCutoff && submittedMs !== null && submittedMs > origCutoff
  const isSubmittedOnTimeOrigDeadline =
    hasValidOrigCutoff && submittedMs !== null && submittedMs <= origCutoff

  const isPastTargetQuarter =
    compareQuarters(currentQ, targetQ) > 0 ||
    Boolean(input.isTargetPeriodClosed) ||
    isNowPastOrigDeadline

  if (input.adminLateStatus === "Tidak Terselesaikan" && pct < 100) {
    return "Tidak Terselesaikan"
  }

  if (pct >= 100) {
    if (completedQ && compareQuarters(completedQ, targetQ) > 0) {
      return "Selesai Terlambat"
    }
    if (completedQ && compareQuarters(completedQ, targetQ) < 0) {
      return "Selesai"
    }
    if (
      input.adminLateStatus === "Pencapaian Terlambat" ||
      input.adminLateStatus === "Terlambat"
    ) {
      return "Selesai Terlambat"
    }
    if (isSubmittedPastOrigDeadline) {
      return "Selesai Terlambat"
    }
    if (isSubmittedOnTimeOrigDeadline) {
      return "Selesai"
    }
    if (completedQ && completedQ === targetQ && !hasValidOrigCutoff) {
      return "Selesai"
    }
    const completedLate = isPastTargetQuarter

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

  if (isPastTargetQuarter || input.adminLateStatus === "Terlambat") {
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
  record?: Pick<HistoryRecord, "submittedAt" | "firstSubmittedAt" | "sentAt"> | null,
): number | null {
  if (!record) return null
  const isoCandidate = record.firstSubmittedAt || record.submittedAt
  if (isoCandidate) {
    const parsed = Date.parse(isoCandidate)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  const sentMs = parseSentAtTimestamp(record.sentAt || "")
  return sentMs > 0 ? sentMs : null
}

export function summarizeQuarterRealCondition({
  record,
  programs,
  quarter,
  year,
  periods,
  strategicGoals = [],
  nowMs = Date.now(),
}: {
  record?: HistoryRecord | null
  programs?: TriwulanProgramItem[]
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
  const sourcePrograms = programs ?? record?.triwulanPrograms ?? []
  if (!sourcePrograms.length) return empty

  const qCode = (quarter || "I").toUpperCase()
  const isTw4Ended = isTw4PeriodFinalized(year, periods, nowMs)
  const submittedAtMs =
    record && record.status !== "Draf"
      ? resolveRecordSubmittedTimestamp(record)
      : null

  const codeById = new Map<string, string>()
  const codeByName = new Map<string, string>()
  const usedCodes = new Set<string>()
  for (const g of strategicGoals) {
    const c = compactSsCode(g.code)
    usedCodes.add(c)
    if (g.id) codeById.set(g.id, c)
    if (g.name) codeByName.set(g.name.trim().toLowerCase(), c)
  }
  const fallbackCodeMap = new Map<string, string>()
  let nextFallback = 1
  const resolveCode = (goalId?: string, goalName?: string): string => {
    const hit =
      (goalId ? codeById.get(goalId) : undefined) ||
      (goalName ? codeByName.get(goalName.trim().toLowerCase()) : undefined)
    if (hit) return hit
    const key = (goalName ?? "").trim().toLowerCase() || "__default__"
    const existing = fallbackCodeMap.get(key)
    if (existing) return existing
    let candidate = compactSsCode("", nextFallback++)
    while (usedCodes.has(candidate)) {
      candidate = compactSsCode("", nextFallback++)
    }
    usedCodes.add(candidate)
    fallbackCodeMap.set(key, candidate)
    return candidate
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
      const startQ = sas.startQuarter || quarterFromMonth(sas.monthStart) || "I"
      const targetQ =
        sas.targetQuarter ||
        quarterFromMonth(sas.monthEnd || sas.monthStart) ||
        startQ
      const pctRaw = Number.parseFloat(
        (sas.percentage ?? "").replace("%", "").replace(",", "."),
      )
      const pct = sas.isLockedCompleted
        ? 100
        : Number.isFinite(pctRaw)
          ? Math.min(100, Math.max(0, pctRaw))
          : 0

      const targetPeriod = periods?.[`${year}-${targetQ}`]
      const targetPeriodState = targetPeriod
        ? getPeriodState(targetPeriod, nowMs)
        : null
      const originalDeadline = resolveEffectiveOriginalDeadline(targetPeriod)
      const isTargetPeriodClosed =
        targetPeriodState?.status === "expired" ||
        Boolean(
          targetPeriodState?.status === "closed" &&
            targetPeriod?.closedByAdmin &&
            compareQuarters(qCode, targetQ) >= 0,
        )

      const realStatus = deriveTargetRealStatus({
        percentage: pct,
        targetQuarter: targetQ,
        currentQuarter: qCode,
        completedInQuarter: sas.completedInQuarter,
        isTargetPeriodClosed,
        isTw4Ended,
        isUnsubmittedClosed: Boolean(record?.unsubmittedClosed),
        adminLateStatus: record?.lateNotes?.[sas.id] ?? sas.lateStatus,
        submittedAtMs:
          qCode === targetQ && !sas.completedInQuarter ? submittedAtMs : null,
        originalDeadline,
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
      const ssCode = resolveCode(goalId, goalName)
      const ssKey = `${ssCode}||${goalName.trim().toLowerCase()}`
      let acc = ssMap.get(ssKey)
      if (!acc) {
        acc = {
          ssCode,
          strategicGoal: goalName,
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
        strategicGoal: goalName,
        program: prog.program || "Program Kerja",
        target: sas.target || "-",
        percentage: pct,
        realStatus,
        targetQuarter: targetQ,
      })
    }
  }

  if (total === 0) return empty

  const perSs: SsConditionBreakdown[] = Array.from(ssMap.values()).map(
    ({ pctSum, ...rest }) => ({
      ...rest,
      averagePercent: rest.total ? Math.round((pctSum / rest.total) * 10) / 10 : 0,
      summaryText: formatConditionParts(rest),
    }),
  )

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

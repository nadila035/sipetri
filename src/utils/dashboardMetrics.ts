import type {
  HistoryRecord,
  MasterStrategicGoal,
  TriwulanProgramItem,
  TriwulanSasaranItem,
} from "../types/index.ts"
import {
  getUnitAnnualPrerequisiteState,
  recordMatchesUnitCode,
  syncTriwulanFromApprovedAnnual,
} from "./annualSources.ts"
import { parseSentAtTimestamp } from "./organizations.ts"
import { extractStrategicGoalCodePrefix } from "./strategicGoals.ts"
import { parsePercentValue } from "./triwulanInput.ts"
import { getPeriodState, QUARTER_ORDER, type Period } from "./workflow.ts"

export type DashboardProgramBar = {
  key: string
  xLabel: string
  ssCode: string
  programIndex: number
  strategicGoal: string
  programName: string
  percentage: number
  sasaranCount: number
  completedCount: number
}

export type QuarterAchievementSummary = {
  quarter: string
  capaianPercent: number
  sumPercent?: number
  totalSasaran: number
  completedSasaran: number
  filledSasaran: number
  bars: DashboardProgramBar[]
  programs?: TriwulanProgramItem[]
}

/**
 * Mengubah kode master SS (misal "SS-01", "SS 1", "SS02") menjadi kode ringkas "SS01".
 */
export function normalizeCompactSsCode(
  rawCode?: string,
  fallbackIndex = 1,
): string {
  const cleaned = (rawCode ?? "").trim().toUpperCase()
  const match = cleaned.match(/^SS[\s_-]*0*(\d+)$/)
  if (match) {
    return `SS${match[1].padStart(2, "0")}`
  }
  if (cleaned) {
    return cleaned.replace(/[\s-]+/g, "")
  }
  return `SS${String(Math.max(1, fallbackIndex)).padStart(2, "0")}`
}

export function resolveSasaranPercentage(sas: TriwulanSasaranItem): number {
  if (sas.isLockedCompleted) return 100
  const parsed = parsePercentValue(sas.percentage)
  return parsed ?? 0
}

/**
 * Rumus resmi Capaian Triwulan:
 * Capaian = (Sasaran 1 + Sasaran 2 + ... + Sasaran N) / Jumlah Sasaran
 */
export function computeQuarterCapaianPercent(
  programs: TriwulanProgramItem[],
): {
  capaianPercent: number
  sumPercent: number
  totalSasaran: number
  completedSasaran: number
  filledSasaran: number
} {
  const allSasaran = programs.flatMap((p) => p.sasaranList)
  const totalSasaran = allSasaran.length
  if (totalSasaran === 0) {
    return {
      capaianPercent: 0,
      sumPercent: 0,
      totalSasaran: 0,
      completedSasaran: 0,
      filledSasaran: 0,
    }
  }

  let sumPct = 0
  let completedSasaran = 0
  let filledSasaran = 0

  for (const sas of allSasaran) {
    const pct = resolveSasaranPercentage(sas)
    sumPct += pct
    if (pct >= 100) completedSasaran += 1
    if (
      Boolean(sas.isLockedCompleted) ||
      Boolean(sas.stage.trim()) ||
      Boolean(sas.realization.trim()) ||
      sas.percentage.trim() !== ""
    ) {
      filledSasaran += 1
    }
  }

  const rawAvg = sumPct / totalSasaran
  const capaianPercent = Math.round(rawAvg * 10) / 10
  return {
    capaianPercent,
    sumPercent: sumPct,
    totalSasaran,
    completedSasaran,
    filledSasaran,
  }
}

/**
 * Menentukan triwulan terakhir yang sedang benar-benar dibuka (canSubmit) oleh Admin
 * pada tahun pelaporan. Periode yang belum masuk tanggal mulai, lewat tenggat, atau
 * invalid diabaikan. Jika tidak ada yang sedang dibuka, fallback ke triwulan terakhir
 * yang memiliki laporan atau periode aktif default.
 */
export function resolveLatestOpenedQuarter({
  periods,
  records,
  year,
  unitCode,
  fallbackQuarter,
  now = Date.now(),
}: {
  periods: Record<string, Period>
  records: HistoryRecord[]
  year: string
  unitCode: string
  fallbackQuarter: string
  now?: number
}): string {
  if (
    fallbackQuarter &&
    QUARTER_ORDER.includes(fallbackQuarter as (typeof QUARTER_ORDER)[number]) &&
    getPeriodState(periods[`${year}-${fallbackQuarter}`], now).canSubmit
  ) {
    return fallbackQuarter
  }

  const reversed = [...QUARTER_ORDER].reverse()

  for (const q of reversed) {
    const p = periods[`${year}-${q}`]
    if (getPeriodState(p, now).canSubmit) return q
  }

  for (const q of reversed) {
    const hasUnitQuarterRecord = records.some(
      (r) =>
        r.type === "Laporan Triwulan" &&
        r.period === `Triwulan ${q} · ${year}` &&
        recordMatchesUnitCode(r, unitCode),
    )
    if (hasUnitQuarterRecord) return q
  }

  return fallbackQuarter || "I"
}

function findUnitQuarterRecord(
  records: HistoryRecord[],
  year: string,
  quarter: string,
  unitCode: string,
  excludeDrafts = false,
): HistoryRecord | undefined {
  const matches = records
    .filter(
      (r) =>
        r.type === "Laporan Triwulan" &&
        !r.unsubmittedClosed &&
        (!excludeDrafts || r.status !== "Draf") &&
        r.period === `Triwulan ${quarter} · ${year}` &&
        recordMatchesUnitCode(r, unitCode),
    )
    .sort((a, b) => {
      const rank = (s: HistoryRecord["status"]) =>
        s === "Disetujui" ? 4 : s === "Menunggu" ? 3 : s === "Revisi" ? 2 : 1
      const diff = rank(b.status) - rank(a.status)
      if (diff !== 0) return diff
      const aTs =
        (a.updatedAt ? Date.parse(a.updatedAt) : 0) ||
        parseSentAtTimestamp(a.sentAt)
      const bTs =
        (b.updatedAt ? Date.parse(b.updatedAt) : 0) ||
        parseSentAtTimestamp(b.sentAt)
      return bTs - aTs
    })
  return matches[0]
}

/**
 * Membangun batang grafik per Program Kerja dengan pelabelan sumbu X:
 * SS01-1, SS01-2, SS02-1, dst. mendukung banyak program dalam satu Sasaran Strategis.
 */
export function buildProgramAchievementBars(
  programs: TriwulanProgramItem[],
  strategicGoals: MasterStrategicGoal[] = [],
): DashboardProgramBar[] {
  const codeById = new Map<string, string>()
  const codeByName = new Map<string, string>()
  const usedMasterCodes = new Set<string>()
  strategicGoals.forEach((g, idx) => {
    const compact = normalizeCompactSsCode(g.code, idx + 1)
    usedMasterCodes.add(compact)
    if (g.id) codeById.set(g.id, compact)
    if (g.name) {
      const strippedLower = extractStrategicGoalCodePrefix(g.name).stripped.toLowerCase()
      const fullLower = g.name.trim().replace(/\s+/g, " ").toLowerCase()
      if (g.active !== false || !codeByName.has(strippedLower)) {
        codeByName.set(strippedLower, compact)
      }
      if (g.active !== false || !codeByName.has(fullLower)) {
        codeByName.set(fullLower, compact)
      }
    }
  })

  const fallbackGoalCode = new Map<string, string>()
  let nextGoalSeq = 1

  const resolveSsForItem = (goalId?: string, goalName?: string): string => {
    const parsed = extractStrategicGoalCodePrefix(goalName)
    const strippedLower = parsed.stripped.toLowerCase()
    const fullLower = (goalName ?? "").trim().replace(/\s+/g, " ").toLowerCase()
    const rawFromMaster =
      (goalId ? codeById.get(goalId) : undefined) ||
      (strippedLower ? codeByName.get(strippedLower) : undefined) ||
      (fullLower ? codeByName.get(fullLower) : undefined) ||
      (parsed.code && usedMasterCodes.has(parsed.code) ? parsed.code : undefined)
    if (rawFromMaster) {
      return rawFromMaster
    }
    const normName = strippedLower || fullLower || "__default__"
    const existing = fallbackGoalCode.get(normName)
    if (existing) return existing
    let candidate = normalizeCompactSsCode("", nextGoalSeq++)
    while (usedMasterCodes.has(candidate)) {
      candidate = normalizeCompactSsCode("", nextGoalSeq++)
    }
    usedMasterCodes.add(candidate)
    fallbackGoalCode.set(normName, candidate)
    return candidate
  }

  type GroupBucket = {
    key: string
    ssCode: string
    strategicGoal: string
    programName: string
    percentages: number[]
  }

  const groups: GroupBucket[] = []
  const groupMap = new Map<string, GroupBucket>()

  for (const prog of programs) {
    for (const sas of prog.sasaranList) {
      const goalId =
        sas.strategicGoalId ||
        sas.annualSource?.strategicGoalId ||
        prog.strategicGoalId
      const goalName =
        sas.strategicGoal ||
        sas.annualSource?.strategicGoal ||
        prog.strategicGoal ||
        "Sasaran Strategis"
      const ssCode = resolveSsForItem(goalId, goalName)
      const progName = (prog.program || "Program Kerja").trim()
      const bucketKey = `${ssCode}||${progName.toLowerCase()}`

      let bucket = groupMap.get(bucketKey)
      if (!bucket) {
        bucket = {
          key: bucketKey,
          ssCode,
          strategicGoal: goalName,
          programName: progName,
          percentages: [],
        }
        groupMap.set(bucketKey, bucket)
        groups.push(bucket)
      }
      bucket.percentages.push(resolveSasaranPercentage(sas))
    }
  }

  const seqPerSs = new Map<string, number>()
  return groups.map((g) => {
    const seq = (seqPerSs.get(g.ssCode) ?? 0) + 1
    seqPerSs.set(g.ssCode, seq)
    const sum = g.percentages.reduce((acc, v) => acc + v, 0)
    const avg = g.percentages.length ? sum / g.percentages.length : 0
    const percentage = Math.round(avg * 10) / 10
    const completedCount = g.percentages.filter((v) => v >= 100).length
    return {
      key: `${g.ssCode}-${seq}-${g.programName}`,
      xLabel: `${g.ssCode}-${seq}`,
      ssCode: g.ssCode,
      programIndex: seq,
      strategicGoal: g.strategicGoal,
      programName: g.programName,
      percentage,
      sasaranCount: g.percentages.length,
      completedCount,
    }
  })
}

export function computeUnitQuarterAchievement({
  records,
  year,
  quarter,
  unitCode,
  strategicGoals = [],
  periods,
  nowMs,
  excludeDrafts = false,
}: {
  records: HistoryRecord[]
  year: string
  quarter: string
  unitCode: string
  strategicGoals?: MasterStrategicGoal[]
  periods?: Record<string, Period>
  nowMs?: number
  excludeDrafts?: boolean
}): QuarterAchievementSummary {
  const prereq = getUnitAnnualPrerequisiteState(records, year, unitCode)
  const quarterRecord = findUnitQuarterRecord(
    records,
    year,
    quarter,
    unitCode,
    excludeDrafts,
  )

  const programs = prereq.approvedRecord
    ? syncTriwulanFromApprovedAnnual({
        existingPrograms: quarterRecord?.triwulanPrograms ?? [],
        approvedRecord: prereq.approvedRecord,
        allRecords: records,
        year,
        quarter,
        unitCode,
        periods,
        nowMs,
      })
    : (quarterRecord?.triwulanPrograms ?? [])

  const stats = computeQuarterCapaianPercent(programs)
  const bars = buildProgramAchievementBars(programs, strategicGoals)

  return {
    quarter,
    ...stats,
    bars,
    programs,
  }
}

export function formatCapaianPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? `${rounded}%` : `${String(rounded).replace(".", ",")}%`
}

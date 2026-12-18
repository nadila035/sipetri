import type {
  EvidenceAttachment,
  HistoryRecord,
  LateStatus,
  ReportRealStatus,
} from "../types/index.ts"
import { formatStageWithTargetTime } from "./drafts.ts"
import { resolveOrganization } from "./organizations.ts"
import { getSasaranKinerjaReviewCriteria } from "./review.ts"
import {
  deriveTargetRealStatus,
  findUnitQuarterSubmittedTimestamp,
  isTw4PeriodFinalized,
  mapRealStatusToLegacyLateStatus,
  parseLegacyMonthRange,
  resolveRecordSubmittedTimestamp,
} from "./statusRules.ts"
import {
  compareQuarters,
  deadlineCutoff,
  isPeriodClosedForOverdue,
  quarterFromMonth,
  resolveEffectiveOriginalDeadline,
  type Period,
} from "./workflow.ts"

/**
 * Standar baku kode dokumen Laporan Triwulan:
 * LTW-[Periode]-[Tahun]-[Program Studi/Unit]-[Fakultas/Induk]
 * Contoh: LTW-I-2026-PRODI S1-TI-FTEN
 */
export function buildTriwulanDocumentCode({
  quarter,
  year,
  subUnit,
  parentUnit,
  isDraft = false,
}: {
  quarter: string
  year: string
  subUnit: string
  parentUnit?: string
  isDraft?: boolean
}): string {
  const q = quarter.trim().toUpperCase() || "I"
  const y = year.trim() || "2026"
  const org = resolveOrganization({
    unit: subUnit || parentUnit || "",
    subUnit,
    parentUnit,
  })
  const unitPart = (org?.subUnit || subUnit || parentUnit || "UNIT").trim()
  const parentPart = (org?.parentUnit || parentUnit || "").trim()
  const hasDistinctParent =
    Boolean(parentPart) &&
    parentPart.toUpperCase() !== unitPart.toUpperCase()
  const prefix = isDraft ? "DRAF-LTW" : "LTW"
  return hasDistinctParent
    ? `${prefix}-${q}-${y}-${unitPart}-${parentPart}`
    : `${prefix}-${q}-${y}-${unitPart}`
}

/**
 * Standar baku kode dokumen Sasaran Kinerja:
 * SK-[Tahun]-[Program Studi/Unit]-[Fakultas/Induk]
 */
export function buildSasaranDocumentCode({
  year,
  subUnit,
  parentUnit,
  isDraft = false,
}: {
  year: string
  subUnit: string
  parentUnit?: string
  isDraft?: boolean
}): string {
  const y = year.trim() || "2026"
  const org = resolveOrganization({
    unit: subUnit || parentUnit || "",
    subUnit,
    parentUnit,
  })
  const unitPart = (org?.subUnit || subUnit || parentUnit || "UNIT").trim()
  const parentPart = (org?.parentUnit || parentUnit || "").trim()
  const hasDistinctParent =
    Boolean(parentPart) &&
    parentPart.toUpperCase() !== unitPart.toUpperCase()
  const prefix = isDraft ? "DRAF-SK" : "SK"
  return hasDistinctParent
    ? `${prefix}-${y}-${unitPart}-${parentPart}`
    : `${prefix}-${y}-${unitPart}`
}

const LEGACY_RANDOM_LTR_REGEX = /^LTR-\d{4}-(IV|III|II|I)-.+-[0-9a-f]{6}$/i
const LEGACY_RANDOM_DRAF_LTR_REGEX =
  /^DRAF-LTR-\d{4}-(IV|III|II|I)-.+-[0-9a-f]{6}$/i
const LEGACY_RANDOM_SK_REGEX = /^SK-\d{4}-.+-[0-9a-f]{6}$/i
const LEGACY_RANDOM_DRAF_SK_REGEX = /^DRAF-SK-\d{4}-.+-[0-9a-f]{6}$/i

/**
 * Menormalisasi kode dokumen lama berakhiran hash 6 karakter ke format baku SK / LTW.
 */
export function formatDisplayDocumentCode(
  record: Pick<
    HistoryRecord,
    "id" | "type" | "period" | "unit" | "subUnit" | "parentUnit" | "status"
  >,
): string {
  if (record.type === "Sasaran Kinerja") {
    const isLegacySubmitted = LEGACY_RANDOM_SK_REGEX.test(record.id)
    const isLegacyDraft = LEGACY_RANDOM_DRAF_SK_REGEX.test(record.id)
    if (!isLegacySubmitted && !isLegacyDraft) return record.id
    const year = record.period.match(/\b(\d{4})\b/)?.[1] ?? "2026"
    return buildSasaranDocumentCode({
      year,
      subUnit: record.subUnit || record.unit,
      parentUnit: record.parentUnit,
      isDraft: isLegacyDraft || record.status === "Draf",
    })
  }
  if (record.type !== "Laporan Triwulan") return record.id
  const isLegacySubmitted = LEGACY_RANDOM_LTR_REGEX.test(record.id)
  const isLegacyDraft = LEGACY_RANDOM_DRAF_LTR_REGEX.test(record.id)
  if (!isLegacySubmitted && !isLegacyDraft) return record.id
  const quarter =
    record.period.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]?.toUpperCase() ??
    "I"
  const year = record.period.match(/\b(\d{4})\b/)?.[1] ?? "2026"
  return buildTriwulanDocumentCode({
    quarter,
    year,
    subUnit: record.subUnit || record.unit,
    parentUnit: record.parentUnit,
    isDraft: isLegacyDraft || record.status === "Draf",
  })
}

export const formatBulanPelaksanaan = (
  mulai?: string,
  selesai?: string,
): string => {
  if (!mulai) return "-"
  const monthNames = [
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
  ]
  const parseM = (val: string) => {
    const parts = val.split("-")
    if (
      parts.length === 2 &&
      !isNaN(Number(parts[0])) &&
      !isNaN(Number(parts[1]))
    ) {
      const y = parts[0]
      const mIdx = parseInt(parts[1], 10) - 1
      if (mIdx >= 0 && mIdx < 12)
        return { month: monthNames[mIdx], year: y, ok: true }
    }
    return { month: val, year: "", ok: false }
  }

  const startObj = parseM(mulai)
  if (!startObj.ok) {
    if (selesai && selesai !== mulai) return `${mulai} - ${selesai}`
    return mulai
  }

  if (!selesai || selesai === mulai) {
    return `${startObj.month} ${startObj.year}`.trim()
  }

  const endObj = parseM(selesai)
  if (!endObj.ok) return `${mulai} - ${selesai}`

  if (startObj.year === endObj.year) {
    return `${startObj.month} - ${endObj.month} ${startObj.year}`
  }
  return `${startObj.month} ${startObj.year} - ${endObj.month} ${endObj.year}`
}

export type TableMergeSpan = {
  groupNumber: number
  noSpan: number
  goalSpan: number
  programSpan: number
  goalEndIndex: number
  programEndIndex: number
}

function normalizeMergeKey(raw?: string | null): string {
  const trimmed = (raw ?? "").trim()
  if (!trimmed || trimmed === "-") return ""
  return trimmed.replace(/\s+/g, " ").toLowerCase()
}

export function computeTableMergeSpans(
  rows: ReadonlyArray<{
    strategicGoal?: string | null
    programName?: string | null
  }>,
): TableMergeSpan[] {
  const n = rows.length
  const goalKeys = rows.map((r) => normalizeMergeKey(r.strategicGoal))
  const progKeys = rows.map((r) => normalizeMergeKey(r.programName))

  let runningGroupNumber = 0

  return rows.map((_, i) => {
    const gKey = goalKeys[i]
    const pKey = progKeys[i]

    let goalSpan = 1
    let goalEndIndex = i
    if (gKey) {
      if (i > 0 && goalKeys[i - 1] === gKey) {
        goalSpan = 0
      } else {
        let j = i
        while (j + 1 < n && goalKeys[j + 1] === gKey) {
          j += 1
        }
        goalSpan = j - i + 1
        goalEndIndex = j
      }
    }

    let programSpan = 1
    let programEndIndex = i
    if (pKey) {
      const sameGoalPrev = i > 0 && Boolean(gKey) && goalKeys[i - 1] === gKey
      if (sameGoalPrev && progKeys[i - 1] === pKey) {
        programSpan = 0
      } else if (gKey) {
        let j = i
        while (
          j + 1 < n &&
          goalKeys[j + 1] === gKey &&
          progKeys[j + 1] === pKey
        ) {
          j += 1
        }
        programSpan = j - i + 1
        programEndIndex = j
      }
    }

    const noSpan = programSpan
    if (noSpan > 0) {
      runningGroupNumber += 1
    }

    return {
      groupNumber: runningGroupNumber,
      noSpan,
      goalSpan,
      programSpan,
      goalEndIndex,
      programEndIndex,
    }
  })
}

export type SasaranKinerjaDisplayRow = {
  key: string
  rowNumber: number
  strategicGoal: string
  programName: string
  sasaran: string
  bulanMulai: string
  bulanSelesai: string
  bulanFormatted: string
  keterangan: string
  stratItemIdx: number
  progItemIdx: number
  sasaranItemIdx: number
  bulanItemIdx: number
  keteranganItemIdx: number
}

export function getSasaranKinerjaDisplayRows(
  record: HistoryRecord,
): SasaranKinerjaDisplayRow[] {
  const criteriaSlots = getSasaranKinerjaReviewCriteria(record)
  const out: SasaranKinerjaDisplayRow[] = []
  let rowCounter = 0

  for (const crit of criteriaSlots) {
    for (const strat of crit.stratSlots) {
      const goalText = (strat.name || crit.name || "-").trim() || "-"
      for (const prog of strat.programSlots) {
        const progText = (prog.name || "-").trim() || "-"
        const sList = prog.sasaranSlots.length
          ? prog.sasaranSlots
          : [
              {
                id: `${prog.id}-empty`,
                sasaran: "-",
                bulanMulai: "-",
                bulanSelesai: "",
                keterangan: "-",
                sasaranItemIdx: -1,
                bulanItemIdx: -1,
                keteranganItemIdx: -1,
              },
            ]

        for (const sas of sList) {
          rowCounter += 1
          out.push({
            key: `${strat.id}-${prog.id}-${sas.id}-${rowCounter}`,
            rowNumber: rowCounter,
            strategicGoal: goalText,
            programName: progText,
            sasaran: (sas.sasaran || "-").trim() || "-",
            bulanMulai: sas.bulanMulai,
            bulanSelesai: sas.bulanSelesai,
            bulanFormatted: formatBulanPelaksanaan(
              sas.bulanMulai,
              sas.bulanSelesai,
            ),
            keterangan: (sas.keterangan || "-").trim() || "-",
            stratItemIdx: strat.stratItemIdx,
            progItemIdx: prog.progItemIdx,
            sasaranItemIdx: sas.sasaranItemIdx,
            bulanItemIdx: sas.bulanItemIdx,
            keteranganItemIdx: sas.keteranganItemIdx,
          })
        }
      }
    }
  }

  return out
}

export type TriwulanDisplaySasaran = {
  id: string
  strategicGoal: string
  target: string
  month: string
  stage: string
  realization: string
  percentage: string
  obstacle: string
  solution: string
  solutionTime: string
  notes: string
  evidence: string
  evidenceFile?: EvidenceAttachment
  lateStatus?: LateStatus
  realStatus?: ReportRealStatus
  adminLateNote?: string
  isLockedCompleted?: boolean
  completedInQuarter?: string
  carryOverFromQuarter?: string
  priorPercentage?: number
  targetQuarter?: string
  completionLabel?: string
  stride: 11 | 12
  baseIdx: number
}

export type TriwulanDisplayProgram = {
  id: string
  strategicGoal: string
  program: string
  sasaranList: TriwulanDisplaySasaran[]
}

export type TriwulanFlatDisplayRow = {
  key: string
  rowNumber: number
  programId: string
  sasaranId: string
  strategicGoal: string
  programName: string
  sasaran: TriwulanDisplaySasaran
  goalItemIdx: number
  progItemIdx: number
  sasaranItemIdx: number
  monthItemIdx: number
  stageItemIdx: number
  realizationItemIdx: number
  pctItemIdx: number
  obstacleItemIdx: number
  solutionItemIdx: number
  solutionTimeItemIdx: number
  notesItemIdx: number
  evidenceItemIdx: number
}

export function detectTriwulanItemStride(record: HistoryRecord): 11 | 12 {
  if (record.items?.[0]?.label === "Sasaran Strategis") return 12
  if (
    record.items?.length &&
    record.items.length % 12 === 0 &&
    record.items.length % 11 !== 0
  ) {
    return 12
  }
  if (
    record.items?.length &&
    record.items.length % 11 === 0 &&
    record.items[0]?.label === "Program Kerja"
  ) {
    return 11
  }
  return 12
}

export function resolveRecordQuarter(record: Pick<HistoryRecord, "period">): string {
  return (
    (record.period ?? "")
      .match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]
      ?.toUpperCase() ?? ""
  )
}

export function isAnnualClosingQuarter(record: Pick<HistoryRecord, "type" | "period">): boolean {
  return record.type === "Laporan Triwulan" && resolveRecordQuarter(record) === "IV"
}

/** "Selesai di Triwulan II" for rows that reached 100%, else undefined. */
export function resolveCompletionLabel(
  sas: { percentage?: string; isLockedCompleted?: boolean; completedInQuarter?: string },
  recordQuarter: string,
): string | undefined {
  const pct = Number.parseFloat((sas.percentage ?? "").replace("%", "").replace(",", "."))
  const isDone = Boolean(sas.isLockedCompleted) || (Number.isFinite(pct) && pct >= 100)
  if (!isDone) return undefined
  const quarter = sas.completedInQuarter || recordQuarter
  return quarter ? `Selesai di Triwulan ${quarter}` : undefined
}

const LEGACY_COMPLETION_NOTE =
  /Selesai (100% pada|di) Triwulan (IV|III|II|I)\.?(?:\s*[:·\-\u2013\u2014]\s*)?/gi
const LEGACY_STATUS_PREFIX =
  /^(?:\s*(?:\[(?:Tidak Terselesaikan|Terlambat|Pencapaian Terlambat|Selesai Terlambat|Belum Selesai dan Terlewat|Tidak Terlaporkan)\]|(?:Tidak Terselesaikan|Pencapaian Terlambat|Selesai Terlambat|Belum Selesai dan Terlewat|Tidak Terlaporkan)(?:\s*[:·\-\u2013\u2014]\s*|\s*$)))+/i

/** Strips repeated legacy completion & bracketed/plain status prefixes cleanly. */
export function stripLegacyTriwulanNote(notes?: string): string {
  let current = (notes ?? "").trim()
  for (let i = 0; i < 6; i += 1) {
    const next = current
      .replace(LEGACY_COMPLETION_NOTE, "")
      .replace(LEGACY_STATUS_PREFIX, "")
      .trim()
    if (next === current) break
    current = next
  }
  return current
}

/** Effective late status for Triwulan display/export, deriving TW IV < 100% & past-original-deadline states. */
export function resolveEffectiveTriwulanLateStatus(
  sas: {
    percentage?: string
    isLockedCompleted?: boolean
    completedInQuarter?: string
    targetQuarter?: string
    monthStart?: string
    monthEnd?: string
    lateStatus?: LateStatus
    stage?: string
    realization?: string
    obstacle?: string
    solution?: string
    notes?: string
    evidence?: string
  },
  recordQuarter: string,
  options?: {
    explicitOverride?: LateStatus
    hasExplicitAdminOverride?: boolean
    isSubmitted?: boolean
    isActiveInQuarter?: boolean
    originalDeadline?: string | null
    reportingOriginalDeadline?: string | null
    submittedAtMs?: number | null
    nowMs?: number
    isTargetPeriodClosed?: boolean
  },
): LateStatus | undefined {
  if (
    options?.explicitOverride &&
    (options.hasExplicitAdminOverride || options.explicitOverride !== "Tepat Waktu")
  ) {
    return options.explicitOverride
  }
  const qNorm = recordQuarter.trim().toUpperCase()
  const pct = Number.parseFloat(
    (sas.percentage ?? "").replace("%", "").replace(",", "."),
  )
  const isDone =
    Boolean(sas.isLockedCompleted) || (Number.isFinite(pct) && pct >= 100)
  const targetQ = (
    sas.targetQuarter ||
    quarterFromMonth(sas.monthEnd || sas.monthStart) ||
    qNorm
  ).trim().toUpperCase()
  const origStr = options?.originalDeadline?.trim() ?? ""
  const origCutoff = origStr ? deadlineCutoff(origStr) : NaN
  const hasOrig = Number.isFinite(origCutoff)
  const repOrigStr = options?.reportingOriginalDeadline?.trim() ?? ""
  const repOrigCutoff = repOrigStr ? deadlineCutoff(repOrigStr) : NaN
  const hasRepOrig = Number.isFinite(repOrigCutoff)
  const isReachedOrPastTarget =
    !qNorm || !targetQ || compareQuarters(qNorm, targetQ) >= 0
  const hasSubMs =
    typeof options?.submittedAtMs === "number" &&
    Number.isFinite(options.submittedAtMs) &&
    options.submittedAtMs > 0
  const isSubmitted = Boolean(options?.isSubmitted) || hasSubMs
  const isActive = options?.isActiveInQuarter ?? true
  const evalTs = hasSubMs
    ? options!.submittedAtMs!
    : !isSubmitted && typeof options?.nowMs === "number" && Number.isFinite(options.nowMs)
      ? options.nowMs
      : null
  const isSubmittedOnTimeRep =
    hasRepOrig && hasSubMs && options!.submittedAtMs! <= repOrigCutoff
  const isSubmittedOnTimeOrig =
    isReachedOrPastTarget && hasOrig && hasSubMs && options!.submittedAtMs! <= origCutoff
  const isPastOrig = isReachedOrPastTarget && hasOrig && evalTs !== null && evalTs > origCutoff
  const isPastRepOrig =
    isActive && hasRepOrig && evalTs !== null && evalTs > repOrigCutoff
  const hasRealInput = Boolean(
    options?.isSubmitted ||
      sas.stage?.trim() ||
      sas.realization?.trim() ||
      sas.obstacle?.trim() ||
      sas.solution?.trim() ||
      sas.notes?.trim() ||
      sas.evidence?.trim() ||
      (Number.isFinite(pct) && pct > 0),
  )

  if (qNorm === "IV" && !isDone && hasRealInput) {
    return "Tidak Terselesaikan"
  }
  if (isDone) {
    const completedQ = sas.completedInQuarter?.trim().toUpperCase()
    if (completedQ && compareQuarters(completedQ, targetQ) > 0) {
      return "Pencapaian Terlambat"
    }
    if (isPastRepOrig) {
      return "Pencapaian Terlambat"
    }
    if (
      qNorm &&
      targetQ &&
      compareQuarters(qNorm, targetQ) === 0 &&
      (!completedQ || completedQ === targetQ) &&
      isPastOrig
    ) {
      return "Pencapaian Terlambat"
    }
    if (
      !completedQ &&
      qNorm &&
      targetQ &&
      compareQuarters(qNorm, targetQ) > 0
    ) {
      return "Pencapaian Terlambat"
    }
    if (
      !completedQ &&
      isReachedOrPastTarget &&
      Boolean(options?.isTargetPeriodClosed) &&
      hasOrig &&
      !isSubmitted &&
      (options?.submittedAtMs === null || options?.submittedAtMs === undefined)
    ) {
      return "Pencapaian Terlambat"
    }
    if (
      (isSubmittedOnTimeOrig || isSubmittedOnTimeRep) &&
      !options?.hasExplicitAdminOverride
    ) {
      return "Tepat Waktu"
    }
  } else if (
    hasRealInput &&
    (isPastOrig ||
      isPastRepOrig ||
      (isReachedOrPastTarget && Boolean(options?.isTargetPeriodClosed)) ||
      (qNorm && targetQ && compareQuarters(qNorm, targetQ) > 0))
  ) {
    return "Terlambat"
  }
  if (isSubmittedOnTimeRep && !isReachedOrPastTarget && !options?.hasExplicitAdminOverride) {
    return "Tepat Waktu"
  }
  return sas.lateStatus
}

/** Keterangan text for print/Excel: completion label, late tag, then unit notes. */
export function buildTriwulanNotesText(sas: {
  notes?: string
  lateStatus?: LateStatus
  realStatus?: ReportRealStatus
  completionLabel?: string
}): string {
  const base = stripLegacyTriwulanNote(sas.notes)
  const statusTag =
    sas.realStatus === "Tidak Terlaporkan"
      ? "[Tidak Terlaporkan]"
      : sas.lateStatus && sas.lateStatus !== "Tepat Waktu"
        ? `[${sas.lateStatus}]`
        : ""
  const parts = [
    sas.completionLabel,
    statusTag,
    base && base !== "-" ? base : "",
  ].filter((p): p is string => Boolean(p))
  return parts.length > 0 ? parts.join("\n") : "-"
}

export function getTriwulanData(
  record: HistoryRecord,
  options?: {
    periods?: Record<string, Period>
    nowMs?: number
    allRecords?: HistoryRecord[]
  },
): TriwulanDisplayProgram[] {
  const stride = detectTriwulanItemStride(record)
  const recordQuarter = resolveRecordQuarter(record).trim().toUpperCase()
  const recordYear = record.period?.match(/\b(\d{4})\b/)?.[1] ?? ""
  const recordUnitCode =
    resolveOrganization(record)?.subUnit || record.subUnit || record.unit || ""
  const evalNowMs = options?.nowMs ?? Date.now()
  const isRecordSubmitted = record.status !== "Draf" && !record.unsubmittedClosed
  const submittedAtMs = isRecordSubmitted
    ? resolveRecordSubmittedTimestamp(record)
    : null
  const tw4Period = recordYear && options?.periods ? options.periods[`${recordYear}-IV`] : undefined
  const tw4OrigStr = resolveEffectiveOriginalDeadline(tw4Period)
  const tw4OrigCutoff = tw4OrigStr ? deadlineCutoff(tw4OrigStr) : NaN
  const isTw4Ended =
    recordQuarter === "IV" &&
    (record.status !== "Draf" ||
      Boolean(
        recordYear &&
          options?.periods &&
          isTw4PeriodFinalized(recordYear, options.periods, evalNowMs),
      ) ||
      (Number.isFinite(tw4OrigCutoff) && evalNowMs > tw4OrigCutoff))

  if (record.triwulanPrograms && record.triwulanPrograms.length > 0) {
    let globalSasIdx = 0
    return record.triwulanPrograms.map((prog, pIdx) => {
      const progGoal =
        prog.strategicGoal ||
        prog.sasaranList[0]?.strategicGoal ||
        prog.sasaranList[0]?.annualSource?.strategicGoal ||
        "-"
      const sasList: TriwulanDisplaySasaran[] = prog.sasaranList.map(
        (sas, sIdx) => {
          const baseIdx = globalSasIdx * stride
          globalSasIdx++
          const periodeBulan = formatBulanPelaksanaan(
            sas.monthStart,
            sas.monthEnd,
          )
          const persen = sas.percentage
            ? `${sas.percentage.replace("%", "")}%`
            : "0%"
          const sasId = sas.id || `sas-${pIdx}-${sIdx}`
          const startQ = (
            sas.startQuarter ||
            quarterFromMonth(sas.monthStart) ||
            "I"
          ).trim().toUpperCase()
          const targetQ = (
            sas.targetQuarter ||
            quarterFromMonth(sas.monthEnd || sas.monthStart) ||
            recordQuarter ||
            "I"
          ).trim().toUpperCase()
          const targetPeriod =
            recordYear && options?.periods
              ? options.periods[`${recordYear}-${targetQ}`]
              : undefined
          const originalDeadline = resolveEffectiveOriginalDeadline(targetPeriod)
          const isTargetPeriodClosed =
            Boolean(targetPeriod) &&
            isPeriodClosedForOverdue(targetPeriod, evalNowMs) &&
            compareQuarters(recordQuarter || "I", targetQ) >= 0
          const completedQ = sas.completedInQuarter?.trim().toUpperCase()
          const isPriorLocked = Boolean(
            sas.isLockedCompleted && completedQ && completedQ !== recordQuarter,
          )
          const evalReportingQ = isPriorLocked ? completedQ! : recordQuarter || "I"
          const reportingPeriod =
            recordYear && options?.periods
              ? options.periods[`${recordYear}-${evalReportingQ}`]
              : undefined
          const reportingOriginalDeadline = resolveEffectiveOriginalDeadline(reportingPeriod)
          const rowSubmittedAtMs = isPriorLocked
            ? findUnitQuarterSubmittedTimestamp(
                options?.allRecords,
                recordYear,
                completedQ!,
                recordUnitCode,
              )
            : submittedAtMs
          const isRowSubmitted = isPriorLocked ? true : isRecordSubmitted
          const pctNumeric = sas.isLockedCompleted
            ? 100
            : Number.parseFloat((sas.percentage ?? "").replace("%", "").replace(",", ".")) || 0
          const hasRowInput = Boolean(
            sas.stage?.trim() ||
              sas.realization?.trim() ||
              sas.evidence?.trim() ||
              pctNumeric > 0,
          )
          const isActiveInQuarter =
            compareQuarters(recordQuarter || "I", startQ) >= 0 || hasRowInput
          const hasExplicitAdminOverride = Boolean(
            sas.adminLateNote && sas.adminLateNote.startsWith("Ditetapkan Admin:"),
          )
          const rawLateNote = record.lateNotes?.[sasId]
          const explicitOverride =
            hasExplicitAdminOverride
              ? rawLateNote ?? sas.lateStatus
              : rawLateNote && rawLateNote !== "Tepat Waktu"
                ? rawLateNote
                : undefined
          const resolvedLateStatus = resolveEffectiveTriwulanLateStatus(
            sas,
            recordQuarter,
            {
              explicitOverride,
              hasExplicitAdminOverride,
              isSubmitted: isRowSubmitted,
              isActiveInQuarter,
              originalDeadline,
              reportingOriginalDeadline,
              submittedAtMs: rowSubmittedAtMs,
              nowMs: evalNowMs,
              isTargetPeriodClosed,
            },
          )
          const resolvedRealStatus = deriveTargetRealStatus({
            percentage: pctNumeric,
            targetQuarter: targetQ,
            currentQuarter: recordQuarter || "I",
            completedInQuarter: sas.completedInQuarter,
            isTargetPeriodClosed,
            isTw4Ended,
            isUnsubmittedClosed: Boolean(record.unsubmittedClosed),
            adminLateStatus: resolvedLateStatus,
            hasExplicitAdminOverride,
            isSubmitted: isRowSubmitted,
            isActiveInQuarter,
            submittedAtMs: rowSubmittedAtMs,
            originalDeadline,
            reportingOriginalDeadline,
            nowMs: evalNowMs,
          })
          const derivedLateFromReal =
            resolvedRealStatus === "Selesai Terlambat" ||
            resolvedRealStatus === "Tidak Terselesaikan" ||
            resolvedRealStatus === "Belum Selesai dan Terlewat" ||
            resolvedRealStatus === "Tidak Terlaporkan"
              ? mapRealStatusToLegacyLateStatus(resolvedRealStatus)
              : undefined
          const finalLateStatus =
            explicitOverride
              ? resolvedLateStatus
              : !resolvedLateStatus || resolvedLateStatus === "Tepat Waktu"
                ? (derivedLateFromReal ?? resolvedLateStatus)
                : resolvedLateStatus
          return {
            id: sasId,
            strategicGoal:
              sas.strategicGoal ||
              sas.annualSource?.strategicGoal ||
              prog.strategicGoal ||
              "-",
            target: sas.target || "-",
            month: periodeBulan || "-",
            stage:
              formatStageWithTargetTime(sas.stage, sas.stageTargetTime) || "-",
            realization: sas.realization || "-",
            percentage: persen,
            obstacle: sas.obstacle || "-",
            solution: sas.solution || "-",
            solutionTime: sas.solutionTime || "-",
            notes: sas.notes || "-",
            evidence: sas.evidence || "-",
            evidenceFile: sas.evidenceFile,
            lateStatus: finalLateStatus,
            realStatus: resolvedRealStatus,
            adminLateNote: sas.adminLateNote,
            isLockedCompleted: sas.isLockedCompleted,
            completedInQuarter: sas.completedInQuarter,
            carryOverFromQuarter: sas.carryOverFromQuarter,
            priorPercentage: sas.priorPercentage,
            targetQuarter: sas.targetQuarter,
            completionLabel: resolveCompletionLabel(sas, recordQuarter),
            stride,
            baseIdx,
          }
        },
      )
      return {
        id: prog.id || `prog-${pIdx + 1}`,
        strategicGoal: progGoal,
        program: prog.program || "-",
        sasaranList: sasList,
      }
    })
  }

  const items = record.items || []
  const progsList: TriwulanDisplayProgram[] = []

  for (let i = 0; i < items.length; i += stride) {
    const chunk = items.slice(i, i + stride)
    const goalVal =
      chunk.find((c) => c.label === "Sasaran Strategis")?.value ?? "-"
    const progVal = chunk.find((c) => c.label === "Program Kerja")?.value ?? "-"
    const targetVal = chunk.find((c) => c.label === "Sasaran")?.value ?? "-"
    const monthVal = chunk.find((c) => c.label.includes("Bulan"))?.value ?? "-"
    const stageVal = chunk.find((c) => c.label.includes("Tahap"))?.value ?? "-"
    const realVal =
      chunk.find(
        (c) =>
          c.label.includes("Realisasi Pelaksanaan") || c.label === "Realisasi",
      )?.value ?? "-"
    const pctVal = chunk.find((c) => c.label.includes("(%)"))?.value ?? "-"
    const obsVal =
      chunk.find(
        (c) => c.label.includes("Kendala") && !c.label.includes("Penyelesaian"),
      )?.value ?? "-"
    const solVal = chunk.find((c) => c.label.includes("Rencana"))?.value ?? "-"
    const solTimeVal =
      chunk.find((c) => c.label.includes("Waktu"))?.value ?? "-"
    const noteVal =
      chunk.find((c) => c.label.includes("Keterangan"))?.value ?? "-"
    const evVal = chunk.find((c) => c.label.includes("Evidence"))?.value ?? "-"

    const parsedLegacyMonth = parseLegacyMonthRange(
      monthVal,
      recordYear,
      recordQuarter || "I",
    )
    const legacyStartQ = (quarterFromMonth(parsedLegacyMonth.monthStart) || "I").trim().toUpperCase()
    const legacyTargetQ = (parsedLegacyMonth.targetQuarter || recordQuarter || "I").trim().toUpperCase()
    const legacyTargetPeriod =
      recordYear && options?.periods
        ? options.periods[`${recordYear}-${legacyTargetQ}`]
        : undefined
    const legacyReportingPeriod =
      recordYear && options?.periods
        ? options.periods[`${recordYear}-${recordQuarter || "I"}`]
        : undefined
    const legacyOrigDeadline = resolveEffectiveOriginalDeadline(legacyTargetPeriod)
    const legacyRepOrigDeadline = resolveEffectiveOriginalDeadline(legacyReportingPeriod)
    const legacyTargetClosed =
      Boolean(legacyTargetPeriod) &&
      isPeriodClosedForOverdue(legacyTargetPeriod, evalNowMs) &&
      compareQuarters(recordQuarter || "I", legacyTargetQ) >= 0
    const legacyPctNum =
      Number.parseFloat((pctVal ?? "").replace("%", "").replace(",", ".")) || 0
    const legacyHasInput = Boolean(
      (stageVal && stageVal !== "-") ||
        (realVal && realVal !== "-") ||
        (evVal && evVal !== "-") ||
        legacyPctNum > 0,
    )
    const legacyIsActive =
      compareQuarters(recordQuarter || "I", legacyStartQ) >= 0 || legacyHasInput
    const legacyRowSubmittedMs = submittedAtMs
    const legacyRawNote = record.lateNotes?.[`sas-${i}`]
    const legacyExplicit =
      legacyRawNote && legacyRawNote !== "Tepat Waktu" ? legacyRawNote : undefined
    const legacyResolvedLate = resolveEffectiveTriwulanLateStatus(
      {
        percentage: pctVal,
        monthStart: parsedLegacyMonth.monthStart,
        monthEnd: parsedLegacyMonth.monthEnd,
        targetQuarter: legacyTargetQ,
        stage: stageVal === "-" ? "" : stageVal,
        realization: realVal === "-" ? "" : realVal,
        obstacle: obsVal === "-" ? "" : obsVal,
        solution: solVal === "-" ? "" : solVal,
        notes: noteVal === "-" ? "" : noteVal,
        evidence: evVal === "-" ? "" : evVal,
      },
      recordQuarter,
      {
        explicitOverride: legacyExplicit,
        isSubmitted: isRecordSubmitted,
        isActiveInQuarter: legacyIsActive,
        originalDeadline: legacyOrigDeadline,
        reportingOriginalDeadline: legacyRepOrigDeadline,
        submittedAtMs: legacyRowSubmittedMs,
        nowMs: evalNowMs,
        isTargetPeriodClosed: legacyTargetClosed,
      },
    )
    const legacyRealStatus = deriveTargetRealStatus({
      percentage: legacyPctNum,
      targetQuarter: legacyTargetQ,
      currentQuarter: recordQuarter || "I",
      isTargetPeriodClosed: legacyTargetClosed,
      isTw4Ended,
      isUnsubmittedClosed: Boolean(record.unsubmittedClosed),
      adminLateStatus: legacyResolvedLate,
      isSubmitted: isRecordSubmitted,
      isActiveInQuarter: legacyIsActive,
      submittedAtMs: legacyRowSubmittedMs,
      originalDeadline: legacyOrigDeadline,
      reportingOriginalDeadline: legacyRepOrigDeadline,
      nowMs: evalNowMs,
    })
    const legacyDerivedLate =
      legacyRealStatus === "Selesai Terlambat" ||
      legacyRealStatus === "Tidak Terselesaikan" ||
      legacyRealStatus === "Belum Selesai dan Terlewat" ||
      legacyRealStatus === "Tidak Terlaporkan"
        ? mapRealStatusToLegacyLateStatus(legacyRealStatus)
        : undefined
    const sasObj: TriwulanDisplaySasaran = {
      id: `sas-${i}`,
      strategicGoal: goalVal,
      target: targetVal,
      month: monthVal,
      stage: stageVal,
      realization: realVal,
      percentage: pctVal,
      obstacle: obsVal,
      solution: solVal,
      solutionTime: solTimeVal,
      notes: noteVal,
      evidence: evVal,
      targetQuarter: legacyTargetQ,
      lateStatus: legacyExplicit
        ? legacyResolvedLate
        : !legacyResolvedLate || legacyResolvedLate === "Tepat Waktu"
          ? (legacyDerivedLate ?? legacyResolvedLate)
          : legacyResolvedLate,
      realStatus: legacyRealStatus,
      completionLabel: resolveCompletionLabel(
        { percentage: pctVal },
        recordQuarter,
      ),
      stride,
      baseIdx: i,
    }

    const lastProg = progsList[progsList.length - 1]
    if (
      lastProg &&
      lastProg.strategicGoal === goalVal &&
      lastProg.program === progVal
    ) {
      lastProg.sasaranList.push(sasObj)
    } else {
      progsList.push({
        id: `prog-${progsList.length + 1}`,
        strategicGoal: goalVal,
        program: progVal,
        sasaranList: [sasObj],
      })
    }
  }

  return progsList.length > 0
    ? progsList
    : [
        {
          id: "prog-1",
          strategicGoal: "-",
          program: "-",
          sasaranList: [
            {
              id: "sas-1",
              strategicGoal: "-",
              target: "-",
              month: "-",
              stage: "-",
              realization: "-",
              percentage: "0%",
              obstacle: "-",
              solution: "-",
              solutionTime: "-",
              notes: "-",
              evidence: "-",
              stride,
              baseIdx: 0,
            },
          ],
        },
      ]
}

export function getTriwulanDisplayRows(
  record: HistoryRecord,
  options?: {
    periods?: Record<string, Period>
    nowMs?: number
    allRecords?: HistoryRecord[]
  },
): TriwulanFlatDisplayRow[] {
  const programs = getTriwulanData(record, options)
  const out: TriwulanFlatDisplayRow[] = []
  let rowCounter = 0

  for (const prog of programs) {
    for (const [sIdx, sas] of prog.sasaranList.entries()) {
      rowCounter += 1
      const stride = sas.stride ?? 12
      const baseIdx = sas.baseIdx ?? (rowCounter - 1) * stride
      const goalOff = stride === 12 ? 0 : -1
      const progOff = stride === 12 ? 1 : 0

      out.push({
        key: `${prog.id}-${sas.id || sIdx}-${rowCounter}`,
        rowNumber: rowCounter,
        programId: prog.id,
        sasaranId: sas.id || `sas-${sIdx}`,
        strategicGoal:
          (sas.strategicGoal && sas.strategicGoal !== "-"
            ? sas.strategicGoal
            : prog.strategicGoal) || "-",
        programName: prog.program || "-",
        sasaran: sas,
        goalItemIdx: goalOff >= 0 ? baseIdx + goalOff : -1,
        progItemIdx: baseIdx + progOff,
        sasaranItemIdx: baseIdx + progOff + 1,
        monthItemIdx: baseIdx + progOff + 2,
        stageItemIdx: baseIdx + progOff + 3,
        realizationItemIdx: baseIdx + progOff + 4,
        pctItemIdx: baseIdx + progOff + 5,
        obstacleItemIdx: baseIdx + progOff + 6,
        solutionItemIdx: baseIdx + progOff + 7,
        solutionTimeItemIdx: baseIdx + progOff + 8,
        notesItemIdx: baseIdx + progOff + 9,
        evidenceItemIdx: baseIdx + progOff + 10,
      })
    }
  }

  return out
}

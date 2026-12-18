import type {
  HistoryRecord,
  LateStatus,
  TriwulanProgramItem,
  TriwulanSasaranItem,
} from "../types/index.ts"
import { parseSentAtTimestamp, resolveOrganization } from "./organizations.ts"
import { resolveRecordSubmittedTimestamp } from "./statusRules.ts"
import {
  compareQuarters,
  deadlineCutoff,
  isPeriodClosedForOverdue,
  quarterFromMonth,
  QUARTER_ORDER,
  resolveEffectiveOriginalDeadline,
  type Period,
} from "./workflow.ts"

export type AnnualSource = NonNullable<TriwulanSasaranItem["annualSource"]>

export function recordMatchesUnitCode(
  record: Pick<HistoryRecord, "unit" | "parentUnit" | "subUnit">,
  unitCode: string,
): boolean {
  const target = unitCode.trim().toLowerCase()
  if (!target) return false
  const org = resolveOrganization(record)
  const candidates = [
    org?.subUnit,
    record.subUnit,
    record.unit,
  ]
    .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
    .map((v) => v.trim().toLowerCase())
  return candidates.includes(target)
}

export type AnnualPrerequisiteState = {
  status: "missing" | "incomplete" | "draft" | "waiting" | "revision" | "approved"
  canAccessTriwulan: boolean
  approvedRecord?: HistoryRecord
  latestRecord?: HistoryRecord
}

export function hasCompletedAnnualSelection(
  record: HistoryRecord,
  year: string,
  unitCode: string,
): boolean {
  if (Array.isArray(record.criteriaData)) {
    const sources = extractAnnualSourcesFromRecord(record, year, unitCode)
    if (sources.length === 0) return false
    return sources.every(
      (s) =>
        Boolean(s.strategicGoal?.trim()) &&
        Boolean(s.program?.trim()) &&
        Boolean(s.target?.trim()),
    )
  }
  if (Array.isArray(record.items) && record.items.length > 0) {
    const hasGoal = record.items.some(
      (i) =>
        (i.label === "Sasaran Strategis" || i.label === "Strategi") &&
        Boolean(i.value?.trim()) &&
        i.value.trim() !== "-",
    )
    const hasProgram = record.items.some(
      (i) =>
        i.label === "Program Kerja" &&
        Boolean(i.value?.trim()) &&
        i.value.trim() !== "-",
    )
    return hasGoal && hasProgram
  }
  // Minimal summary stubs without payload remain eligible for backward compatibility
  return true
}

export function getUnitAnnualPrerequisiteState(
  records: HistoryRecord[],
  year: string,
  unitCode: string,
): AnnualPrerequisiteState {
  const unitAnnualRecords = records
    .filter(
      (r) =>
        r.type === "Sasaran Kinerja" &&
        r.period === `Tahun ${year}` &&
        recordMatchesUnitCode(r, unitCode),
    )
    .sort((a, b) => {
      const aTs =
        (a.updatedAt ? Date.parse(a.updatedAt) : 0) ||
        parseSentAtTimestamp(a.sentAt)
      const bTs =
        (b.updatedAt ? Date.parse(b.updatedAt) : 0) ||
        parseSentAtTimestamp(b.sentAt)
      return bTs - aTs
    })

  if (unitAnnualRecords.length === 0) {
    return { status: "missing", canAccessTriwulan: false }
  }

  const approvedRecord = unitAnnualRecords.find((r) => r.status === "Disetujui")
  const latestRecord = unitAnnualRecords[0]

  if (approvedRecord) {
    const selectionComplete = hasCompletedAnnualSelection(
      approvedRecord,
      year,
      unitCode,
    )
    if (!selectionComplete) {
      return {
        status: "incomplete",
        canAccessTriwulan: false,
        latestRecord: approvedRecord,
      }
    }
    return {
      status: "approved",
      canAccessTriwulan: true,
      approvedRecord,
      latestRecord,
    }
  }

  if (unitAnnualRecords.some((r) => r.status === "Revisi")) {
    return {
      status: "revision",
      canAccessTriwulan: false,
      latestRecord:
        unitAnnualRecords.find((r) => r.status === "Revisi") ?? latestRecord,
    }
  }

  if (unitAnnualRecords.some((r) => r.status === "Menunggu")) {
    return {
      status: "waiting",
      canAccessTriwulan: false,
      latestRecord:
        unitAnnualRecords.find((r) => r.status === "Menunggu") ?? latestRecord,
    }
  }

  return {
    status: "draft",
    canAccessTriwulan: false,
    latestRecord,
  }
}

export function extractAnnualSourcesFromRecord(
  record: HistoryRecord,
  year: string,
  unitOverride?: string,
): AnnualSource[] {
  const unitVal = unitOverride ?? record.subUnit ?? record.unit
  return (record.criteriaData ?? []).flatMap((criteria) =>
    (criteria.strategies && criteria.strategies.length > 0
      ? criteria.strategies
      : criteria.strategy
        ? [criteria.strategy]
        : []
    ).flatMap((strategy) => {
      const strategicGoal = strategy.name?.trim() || criteria.name?.trim() || ""
      const strategicGoalId = strategy.strategicGoalId || ""
      return (strategy.programs ?? []).flatMap((program) =>
        (program.sasaranList && program.sasaranList.length > 0
          ? program.sasaranList
          : program.targets ?? []
        ).map((target: any) => ({
          recordId: record.id,
          criteriaId: criteria.id,
          strategyId: strategy.id,
          strategicGoalId,
          strategicGoal,
          programId: program.id,
          targetId: target.id,
          year,
          unit: unitVal,
          status: record.status,
          capturedAt: record.sentAt,
          program: program.name,
          target: target.sasaran ?? target.target ?? "",
          monthStart: target.bulan_mulai ?? target.monthStart ?? "",
          monthEnd: target.bulan_selesai ?? target.monthEnd ?? "",
          notes: target.keterangan ?? target.notes ?? "",
        })),
      )
    }),
  )
}

export function annualSources(
  records: HistoryRecord[],
  year: string,
  unit: string,
): AnnualSource[] {
  return records
    .filter(
      (r) =>
        r.type === "Sasaran Kinerja" &&
        r.period === `Tahun ${year}` &&
        recordMatchesUnitCode(r, unit),
    )
    .flatMap((record) => extractAnnualSourcesFromRecord(record, year, unit))
}

export function approvedAnnualSources(
  records: HistoryRecord[],
  year: string,
  unit: string,
): AnnualSource[] {
  const prereq = getUnitAnnualPrerequisiteState(records, year, unit)
  if (!prereq.approvedRecord) return []
  return extractAnnualSourcesFromRecord(prereq.approvedRecord, year, unit)
}

export function sourceKey(source: AnnualSource): string {
  return JSON.stringify([
    source.recordId,
    source.criteriaId,
    source.strategyId,
    source.programId,
    source.targetId,
  ])
}

export function logicalTargetKey(input: {
  strategicGoal?: string
  program: string
  target: string
  targetId?: string
}): string {
  if (input.targetId) return `tid:${input.targetId}`
  return `name:${(input.strategicGoal ?? "").trim().toLowerCase()}|${input.program
    .trim()
    .toLowerCase()}|${input.target.trim().toLowerCase()}`
}

function sameText(a: string | undefined, b: string | undefined): boolean {
  const left = (a ?? "").trim()
  return left !== "" && left === (b ?? "").trim()
}

const LEGACY_COMPLETION_NOTE =
  /Selesai (?:100% pada|di) Triwulan (IV|III|II|I)\.?/gi
const LEGACY_STATUS_NOTE_PREFIX =
  /^(?:\s*(?:\[(?:Tidak Terselesaikan|Terlambat|Pencapaian Terlambat|Selesai Terlambat|Belum Selesai dan Terlewat|Tidak Terlaporkan)\]|(?:Tidak Terselesaikan|Pencapaian Terlambat|Selesai Terlambat|Belum Selesai dan Terlewat|Tidak Terlaporkan)(?:\s*[:·\-\u2013\u2014]\s*|\s*$)))+/i

export function stripLegacyCompletionNote(notes: string): string {
  let current = (notes ?? "").trim()
  for (let i = 0; i < 6; i += 1) {
    const next = current
      .replace(LEGACY_COMPLETION_NOTE, "")
      .replace(LEGACY_STATUS_NOTE_PREFIX, "")
      .trim()
    if (next === current) break
    current = next
  }
  return current
}

export function computeLateStatus({
  currentQuarter,
  targetQuarter,
  percentage,
  completedInQuarter,
  explicitOverride,
  hasRealInput = false,
  isTw4Ended = false,
  originalDeadline,
  reportingOriginalDeadline,
  isSubmitted,
  isActiveInQuarter = true,
  submittedAtMs,
  nowMs,
  isTargetPeriodClosed = false,
}: {
  currentQuarter: string
  targetQuarter: string
  percentage: number
  completedInQuarter?: string
  explicitOverride?: LateStatus
  hasRealInput?: boolean
  isTw4Ended?: boolean
  originalDeadline?: string | null
  reportingOriginalDeadline?: string | null
  isSubmitted?: boolean
  isActiveInQuarter?: boolean
  submittedAtMs?: number | null
  nowMs?: number
  isTargetPeriodClosed?: boolean
}): LateStatus {
  if (explicitOverride) return explicitOverride
  const origStr = originalDeadline?.trim() ?? ""
  const origCutoff = origStr ? deadlineCutoff(origStr) : NaN
  const hasOrig = Number.isFinite(origCutoff)
  const repOrigStr = reportingOriginalDeadline?.trim() ?? ""
  const repOrigCutoff = repOrigStr ? deadlineCutoff(repOrigStr) : NaN
  const hasRepOrig = Number.isFinite(repOrigCutoff)
  const qNorm = currentQuarter.trim().toUpperCase()
  const targetNorm = targetQuarter.trim().toUpperCase()
  const isReachedOrPastTarget = compareQuarters(qNorm, targetNorm) >= 0
  const hasSubMs =
    typeof submittedAtMs === "number" &&
    Number.isFinite(submittedAtMs) &&
    submittedAtMs > 0
  const submittedFlag = isSubmitted ?? hasSubMs
  const evalTs = hasSubMs
    ? submittedAtMs!
    : typeof nowMs === "number" && Number.isFinite(nowMs)
      ? nowMs
      : null
  const isPastOrigDeadline =
    isReachedOrPastTarget && hasOrig && evalTs !== null && evalTs > origCutoff
  const isSubmittedPastRepOrig =
    isActiveInQuarter && hasRepOrig && hasSubMs && submittedAtMs! > repOrigCutoff
  const isNowPastRepOrig =
    isActiveInQuarter &&
    hasRepOrig &&
    !submittedFlag &&
    typeof nowMs === "number" &&
    nowMs > repOrigCutoff

  if (completedInQuarter) {
    const cmp = compareQuarters(completedInQuarter, targetNorm)
    if (cmp > 0) return "Pencapaian Terlambat"
    if (isSubmittedPastRepOrig) return "Pencapaian Terlambat"
    if (cmp === 0 && hasOrig && hasSubMs && submittedAtMs! > origCutoff) {
      return "Pencapaian Terlambat"
    }
    return "Tepat Waktu"
  }
  const isPastTarget =
    compareQuarters(qNorm, targetNorm) > 0 ||
    isPastOrigDeadline ||
    isSubmittedPastRepOrig ||
    isNowPastRepOrig ||
    (isReachedOrPastTarget && isTargetPeriodClosed)
  if (isPastTarget) {
    if (percentage >= 100) return "Pencapaian Terlambat"
    return qNorm === "IV" && (isTw4Ended || hasRealInput)
      ? "Tidak Terselesaikan"
      : "Terlambat"
  }
  if (qNorm === "IV" && (isTw4Ended || hasRealInput) && percentage < 100) {
    return "Tidak Terselesaikan"
  }
  return "Tepat Waktu"
}

export function importAnnualSources(
  programs: TriwulanProgramItem[],
  sources: AnnualSource[],
  year: string,
  unit: string,
): TriwulanProgramItem[] {
  const result = structuredClone(programs)

  const existing = new Set(
    result.flatMap((p) =>
      p.sasaranList.flatMap((s) =>
        s.annualSource ? [sourceKey(s.annualSource)] : [],
      ),
    ),
  )

  for (const source of sources) {
    const key = sourceKey(source)

    if (source.year !== year || source.unit !== unit || existing.has(key))
      continue

    existing.add(key)

    const sourceGoalNorm = (source.strategicGoal ?? "").trim().toLowerCase()
    let program = result.find(
      (p) =>
        (p.strategicGoal ?? "").trim().toLowerCase() === sourceGoalNorm &&
        p.sasaranList.some(
          (s) =>
            s.annualSource?.recordId === source.recordId &&
            s.annualSource.programId === source.programId,
        ),
    )

    if (!program) {
      program = {
        id: crypto.randomUUID(),
        strategicGoalId: source.strategicGoalId,
        strategicGoal: source.strategicGoal,
        program: source.program,
        sasaranList: [],
      }

      result.push(program)
    }

    const startQ = quarterFromMonth(source.monthStart) ?? "I"
    const targetQ =
      quarterFromMonth(source.monthEnd || source.monthStart) ?? startQ

    program.sasaranList.push({
      id: crypto.randomUUID(),
      strategicGoalId: source.strategicGoalId,
      strategicGoal: source.strategicGoal,
      target: source.target,
      monthStart: source.monthStart,
      monthEnd: source.monthEnd,
      startQuarter: startQ,
      targetQuarter: targetQ,
      stage: "",
      realization: "",
      percentage: "",
      notes: "",
      obstacle: "",
      solution: "",
      solutionTime: "",
      evidence: "",
      annualSource: structuredClone(source),
    })
  }

  return result.filter(
    (p) =>
      p.program ||
      p.sasaranList.some(
        (s) =>
          s.target ||
          s.realization ||
          s.evidence ||
          s.notes ||
          s.stage ||
          s.monthStart ||
          s.monthEnd ||
          s.percentage ||
          s.obstacle ||
          s.solution ||
          s.solutionTime,
      ),
  )
}

export type PriorQuarterEntry = {
  quarter: string
  recordId: string
  recordStatus: HistoryRecord["status"]
  percentage: number | null
  lateStatus?: LateStatus
  submittedAtMs?: number | null
  sasaran: TriwulanSasaranItem
}

function parseStoredPercent(raw: string | undefined): number | null {
  const value = (raw ?? "").trim().replace(/%/g, "").replace(/,/g, ".")
  if (!value) return null
  const num = Number.parseFloat(value)
  if (!Number.isFinite(num)) return null
  return Math.min(100, Math.max(0, num))
}

function recordTimestamp(record: HistoryRecord): number {
  return (
    (record.updatedAt ? Date.parse(record.updatedAt) : 0) ||
    parseSentAtTimestamp(record.sentAt)
  )
}

/**
 * Per-row timeline of what the unit actually reported in earlier quarters.
 * Drafts are excluded: only submitted documents (Menunggu, Disetujui, Revisi)
 * count as history. Values are stored as reported, never summed.
 */
export function collectPriorQuarterTimeline(
  records: HistoryRecord[],
  year: string,
  unitCode: string,
  currentQuarter: string,
): Map<string, PriorQuarterEntry[]> {
  const map = new Map<string, PriorQuarterEntry[]>()
  const priorQuarters = QUARTER_ORDER.filter(
    (q) => compareQuarters(q, currentQuarter) < 0,
  )
  const statusRank = (s: HistoryRecord["status"]) =>
    s === "Disetujui" ? 4 : s === "Menunggu" ? 3 : s === "Revisi" ? 2 : 1

  for (const q of priorQuarters) {
    const chosen = records
      .filter(
        (r) =>
          r.type === "Laporan Triwulan" &&
          r.status !== "Draf" &&
          r.period === `Triwulan ${q} · ${year}` &&
          recordMatchesUnitCode(r, unitCode),
      )
      .sort((a, b) => {
        const diff = statusRank(b.status) - statusRank(a.status)
        if (diff !== 0) return diff
        return recordTimestamp(b) - recordTimestamp(a)
      })[0]
    if (!chosen?.triwulanPrograms) continue
    const chosenSubmittedMs = chosen.unsubmittedClosed
      ? null
      : resolveRecordSubmittedTimestamp(chosen)

    for (const prog of chosen.triwulanPrograms) {
      for (const sas of prog.sasaranList) {
        const pct = parseStoredPercent(sas.percentage)
        const hasInput = Boolean(
          sas.stage?.trim() || sas.realization?.trim() || (pct !== null && pct > 0),
        )
        if (!hasInput) continue
        const key = logicalTargetKey({
          strategicGoal: sas.strategicGoal ?? prog.strategicGoal,
          program: prog.program,
          target: sas.target,
          targetId: sas.annualSource?.targetId,
        })
        const list = map.get(key) ?? []
        list.push({
          quarter: q,
          recordId: chosen.id,
          recordStatus: chosen.status,
          percentage: pct,
          lateStatus: chosen.lateNotes?.[sas.id] ?? sas.lateStatus,
          submittedAtMs: chosenSubmittedMs,
          sasaran: sas,
        })
        map.set(key, list)
      }
    }
  }

  return map
}

/** First submitted quarter where the row reached 100% (locks later quarters). */
export function findCompletionEntry(
  timeline: PriorQuarterEntry[] | undefined,
): PriorQuarterEntry | undefined {
  return timeline?.find(
    (e) =>
      e.percentage !== null &&
      e.percentage >= 100 &&
      (e.recordStatus === "Disetujui" || e.recordStatus === "Menunggu"),
  )
}

export function triwulanRowKey(
  sas: TriwulanSasaranItem,
  prog: Pick<TriwulanProgramItem, "program" | "strategicGoal">,
): string {
  return logicalTargetKey({
    strategicGoal: sas.strategicGoal ?? prog.strategicGoal,
    program: prog.program,
    target: sas.target,
    targetId: sas.annualSource?.targetId,
  })
}

export function syncTriwulanFromApprovedAnnual({
  existingPrograms,
  approvedRecord,
  allRecords,
  year,
  quarter,
  unitCode,
  periods,
  nowMs,
}: {
  existingPrograms: TriwulanProgramItem[]
  approvedRecord: HistoryRecord
  allRecords: HistoryRecord[]
  year: string
  quarter: string
  unitCode: string
  periods?: Record<string, Period>
  nowMs?: number
}): TriwulanProgramItem[] {
  const sources = extractAnnualSourcesFromRecord(approvedRecord, year, unitCode)
  if (sources.length === 0) return existingPrograms

  const baseImported = importAnnualSources(
    existingPrograms,
    sources,
    year,
    unitCode,
  )

  const timelineMap = collectPriorQuarterTimeline(
    allRecords,
    year,
    unitCode,
    quarter,
  )

  return baseImported.map((prog) => {
    const nextSasaranList = prog.sasaranList.map((sas) => {
      const startQ =
        sas.startQuarter || quarterFromMonth(sas.monthStart) || "I"
      const targetQ =
        sas.targetQuarter ||
        quarterFromMonth(sas.monthEnd || sas.monthStart) ||
        startQ

      const timeline = timelineMap.get(triwulanRowKey(sas, prog)) ?? []
      const completion = findCompletionEntry(timeline)

      if (completion) {
        const doneQuarter = (
          completion.sasaran.completedInQuarter || completion.quarter
        ).trim().toUpperCase()
        const done = completion.sasaran
        const targetPeriod = periods?.[`${year}-${targetQ}`]
        const donePeriod = periods?.[`${year}-${doneQuarter}`]
        const lateStatus = computeLateStatus({
          currentQuarter: quarter,
          targetQuarter: targetQ,
          percentage: 100,
          completedInQuarter: doneQuarter,
          explicitOverride:
            done.adminLateNote?.startsWith("Ditetapkan Admin:") &&
            done.lateStatus
              ? done.lateStatus
              : completion.lateStatus === "Pencapaian Terlambat" ||
                  completion.lateStatus === "Terlambat"
                ? "Pencapaian Terlambat"
                : undefined,
          originalDeadline: resolveEffectiveOriginalDeadline(targetPeriod),
          reportingOriginalDeadline: resolveEffectiveOriginalDeadline(donePeriod),
          isSubmitted: true,
          submittedAtMs: completion.submittedAtMs ?? null,
          nowMs,
        })
        return {
          ...sas,
          strategicGoalId:
            sas.strategicGoalId ||
            sas.annualSource?.strategicGoalId ||
            prog.strategicGoalId,
          strategicGoal:
            sas.strategicGoal ||
            sas.annualSource?.strategicGoal ||
            prog.strategicGoal,
          startQuarter: startQ,
          targetQuarter: targetQ,
          priorPercentage: 100,
          isLockedCompleted: true,
          completedInQuarter: doneQuarter,
          carryOverFromQuarter: undefined,
          stage: done.stage || sas.stage,
          stageTargetTime: done.stageTargetTime || sas.stageTargetTime || "",
          realization: done.realization || sas.realization,
          percentage: "100",
          obstacle: "",
          solution: "",
          solutionTime: "",
          notes: stripLegacyCompletionNote(done.notes || sas.notes || ""),
          evidence: done.evidence || sas.evidence,
          lateStatus,
        }
      }

      // Latest value actually reported in an earlier quarter (no summing).
      const lastReported = [...timeline]
        .reverse()
        .find((e) => e.percentage !== null)
      const priorPct = lastReported?.percentage ?? 0
      const lastSas = timeline[timeline.length - 1]?.sasaran
      const isCarryOver =
        Boolean(lastReported && priorPct < 100) ||
        compareQuarters(startQ, quarter) < 0

      // A new quarter starts with an empty row. Older builds copied the
      // previous quarter into untouched drafts; clear those copies so only
      // values the unit typed this quarter remain.
      const working: TriwulanSasaranItem =
        lastSas && !sas.draftSavedAt
          ? {
            ...sas,
            stage: sameText(sas.stage, lastSas.stage) ? "" : sas.stage,
            stageTargetTime: sameText(sas.stageTargetTime, lastSas.stageTargetTime)
              ? ""
              : sas.stageTargetTime ?? "",
            realization: sameText(sas.realization, lastSas.realization)
              ? ""
              : sas.realization,
            percentage:
              sas.percentage.trim() &&
                parseStoredPercent(sas.percentage) === priorPct
                ? ""
                : sas.percentage,
            obstacle: sameText(sas.obstacle, lastSas.obstacle) ? "" : sas.obstacle,
            solution: sameText(sas.solution, lastSas.solution) ? "" : sas.solution,
            solutionTime: sameText(sas.solutionTime, lastSas.solutionTime)
              ? ""
              : sas.solutionTime,
            notes: sameText(sas.notes, lastSas.notes) ? "" : sas.notes,
            evidence: sameText(sas.evidence, lastSas.evidence) ? "" : sas.evidence,
          }
          : sas

      const currentPct = parseStoredPercent(working.percentage)
      const isFull = currentPct !== null && currentPct >= 100
      const hasCurrentInput = Boolean(
        working.stage.trim() ||
        working.realization.trim() ||
        working.percentage.trim() !== "",
      )

      const activeTargetPeriod = periods?.[`${year}-${targetQ}`]
      const activeReportingPeriod = periods?.[`${year}-${quarter}`]
      const lateStatus = computeLateStatus({
        currentQuarter: quarter,
        targetQuarter: targetQ,
        percentage: currentPct ?? priorPct,
        explicitOverride: working.adminLateNote?.startsWith("Ditetapkan Admin:")
          ? working.lateStatus
          : undefined,
        hasRealInput: hasCurrentInput,
        isSubmitted: false,
        isActiveInQuarter: compareQuarters(quarter, startQ) >= 0 || hasCurrentInput,
        originalDeadline: resolveEffectiveOriginalDeadline(activeTargetPeriod),
        reportingOriginalDeadline: resolveEffectiveOriginalDeadline(activeReportingPeriod),
        nowMs,
        isTargetPeriodClosed:
          Boolean(activeTargetPeriod) &&
          compareQuarters(quarter, targetQ) >= 0 &&
          isPeriodClosedForOverdue(activeTargetPeriod, nowMs),
      })

      return {
        ...working,
        strategicGoalId:
          working.strategicGoalId ||
          working.annualSource?.strategicGoalId ||
          prog.strategicGoalId,
        strategicGoal:
          working.strategicGoal ||
          working.annualSource?.strategicGoal ||
          prog.strategicGoal,
        startQuarter: startQ,
        targetQuarter: targetQ,
        priorPercentage: priorPct,
        isLockedCompleted: false,
        completedInQuarter: undefined,
        carryOverFromQuarter: isCarryOver
          ? lastReported?.quarter ?? targetQ
          : undefined,
        stageTargetTime: working.stageTargetTime ?? "",
        obstacle: isFull ? "" : working.obstacle,
        solution: isFull ? "" : working.solution,
        solutionTime: isFull ? "" : working.solutionTime,
        lateStatus,
      }
    })

    return {
      ...prog,
      strategicGoalId:
        prog.strategicGoalId || nextSasaranList[0]?.strategicGoalId || "",
      strategicGoal:
        prog.strategicGoal || nextSasaranList[0]?.strategicGoal || "",
      sasaranList: nextSasaranList,
    }
  })
}

import type {
  HistoryRecord,
  LateStatus,
  ReportRealStatus,
} from "../types/index.ts"
import {
  extractAnnualSourcesFromRecord,
  getUnitAnnualPrerequisiteState,
  logicalTargetKey,
  recordMatchesUnitCode,
} from "./annualSources.ts"
import { computeUnitQuarterAchievement } from "./dashboardMetrics.ts"
import {
  getOrganizationNode,
  matchesScopedUnitFilter,
  parseSentAtTimestamp,
  reportingUnits,
  resolveOrganization,
} from "./organizations.ts"
import {
  deriveTargetRealStatus,
  reconstructTriwulanProgramsFromItems,
  resolveRecordSubmittedTimestamp,
} from "./statusRules.ts"
import { parsePercentValue } from "./triwulanInput.ts"
import {
  compareQuarters,
  deadlineCutoff,
  getPeriodState,
  isPeriodClosedForOverdue,
  quarterFromMonth,
  QUARTER_ORDER,
  resolveEffectiveOriginalDeadline,
  type Period,
} from "./workflow.ts"

export type MonitoringSummaryCounts = {
  total: number
  unsubmittedCount: number
  incompleteCount: number
  completedLateCount: number
  attentionCount: number
  unmappedCount: number
}

/**
 * Satu sumber kebenaran hitungan Monitoring Keterlambatan agar kartu KPI,
 * tabel, ekspor CSV, badge Sidebar, Dashboard Unit/Pimpinan, dan Dashboard Admin selalu sama.
 */
export function computeMonitoringSummaryCounts(
  entries: LateMonitoringEntry[],
): MonitoringSummaryCounts {
  let unsubmittedCount = 0
  let incompleteCount = 0
  let completedLateCount = 0
  let unmappedCount = 0
  for (const e of entries) {
    if (e.unmappedOrg) unmappedCount += 1
    if (e.lateTrigger === "unsubmitted_period") {
      unsubmittedCount += 1
    } else if (
      e.realStatus === "Selesai Terlambat" ||
      e.lateStatus === "Pencapaian Terlambat"
    ) {
      completedLateCount += 1
    } else if (
      e.realStatus === "Tidak Terselesaikan" ||
      e.realStatus === "Belum Selesai dan Terlewat" ||
      e.lateStatus === "Terlambat" ||
      e.lateStatus === "Tidak Terselesaikan"
    ) {
      incompleteCount += 1
    }
  }
  return {
    total: entries.length,
    unsubmittedCount,
    incompleteCount,
    completedLateCount,
    attentionCount: unsubmittedCount + incompleteCount,
    unmappedCount,
  }
}

export type LateTriggerType = "unsubmitted_period" | "incomplete_target"

export type LateQuarterSnapshot = {
  quarter: string
  recordId?: string
  recordStatus?: HistoryRecord["status"]
  percentage: number
  obstacle: string
  solution: string
  solutionTime: string
  evidence: string
}

export type LateMonitoringEntry = {
  id: string
  unit: string
  parentUnit: string
  subUnit: string
  unitLabel: string
  year: string
  targetQuarter: string
  latestReportedQuarter: string
  completedInQuarter?: string
  strategicGoal: string
  program: string
  target: string
  monthStart: string
  monthEnd: string
  percentage: number
  remainingPercentage: number
  lateStatus: "Terlambat" | "Pencapaian Terlambat" | "Tidak Terselesaikan"
  realStatus: ReportRealStatus
  unmappedOrg?: boolean
  lateTrigger: LateTriggerType
  triggerLabel: string
  adminLateNote?: string
  obstacle: string
  solution: string
  solutionTime: string
  evidence: string
  targetRecordId?: string
  targetRecordStatus?: HistoryRecord["status"]
  latestRecordId?: string
  latestRecordStatus?: HistoryRecord["status"]
  quarterSnapshots?: Record<string, LateQuarterSnapshot>
}

export function isQuarterClosedForUnsubmittedTrigger({
  period,
  quarter,
  activeQuarter,
  nowMs,
}: {
  period?: Period
  quarter: string
  activeQuarter: string
  nowMs: number
  hasApprovedAnnual?: boolean
}): boolean {
  if (!period) return false
  if (activeQuarter && compareQuarters(quarter, activeQuarter) > 0) return false
  if (!activeQuarter && !period.closedByAdmin && getPeriodState(period, nowMs).status !== "expired") {
    return false
  }
  return isPeriodClosedForOverdue(period, nowMs)
}

export function collectLateTriwulanItems({
  records,
  periods,
  year,
  years,
  deletedYears,
  activeYear,
  activeQuarter,
  sessionSubUnit,
  sessionSubUnits,
  excludeDraftForSubUnits,
  extraUnits,
  nowMs = Date.now(),
}: {
  records: HistoryRecord[]
  periods: Record<string, Period>
  year: string
  years?: string[]
  deletedYears?: string[]
  activeYear?: string
  activeQuarter: string
  sessionSubUnit?: string
  sessionSubUnits?: string[]
  excludeDraftForSubUnits?: string[]
  extraUnits?: Array<{
    subUnit: string
    parentUnit: string
    name?: string
    unmapped?: boolean
  }>
  nowMs?: number
}): LateMonitoringEntry[] {
  const deletedYearSet = new Set(deletedYears ?? [])
  // Multi-year "Semua Periode" support (Item 9)
  const normalizedYear = (year || "").trim().toLowerCase()
  if (normalizedYear === "all" || normalizedYear === "semua") {
    const yearSet = new Set<string>(
      (years ?? []).filter((y) => !deletedYearSet.has(y)),
    )
    for (const r of records) {
      const m = (r.period || "").match(/\b(\d{4})\b/)
      if (m && !deletedYearSet.has(m[1])) yearSet.add(m[1])
    }
    for (const key of Object.keys(periods)) {
      const m = key.match(/^(\d{4})-/)
      if (m && !deletedYearSet.has(m[1])) yearSet.add(m[1])
    }
    const sortedYears = Array.from(yearSet).sort((a, b) => b.localeCompare(a))
    const refYear = activeYear || sortedYears[0] || ""
    const seenIds = new Set<string>()
    const combined: LateMonitoringEntry[] = []
    for (const yr of sortedYears) {
      const yrNum = Number(yr)
      const refNum = Number(refYear)
      const effectiveActiveQ =
        Number.isFinite(yrNum) && Number.isFinite(refNum) && refYear
          ? yrNum < refNum
            ? "IV"
            : yrNum > refNum
              ? ""
              : activeQuarter
          : activeQuarter
      for (const entry of collectLateTriwulanItems({
        records,
        periods,
        year: yr,
        activeYear: refYear,
        activeQuarter: effectiveActiveQ,
        sessionSubUnit,
        sessionSubUnits,
        excludeDraftForSubUnits,
        extraUnits,
        nowMs,
      })) {
        if (seenIds.has(entry.id)) continue
        seenIds.add(entry.id)
        combined.push(entry)
      }
    }
    return combined
  }

  if (deletedYearSet.has(year)) {
    return []
  }

  // Adjust activeQuarter when viewing a single non-active year directly
  const effectiveYearActiveQuarter = (() => {
    if (!activeYear || activeYear === year) return activeQuarter
    const yrNum = Number(year)
    const refNum = Number(activeYear)
    if (!Number.isFinite(yrNum) || !Number.isFinite(refNum)) return activeQuarter
    if (yrNum < refNum) return "IV"
    if (yrNum > refNum) return ""
    return activeQuarter
  })()

  const allowedSubUnitSet =
    sessionSubUnits && sessionSubUnits.length > 0
      ? new Set(
          sessionSubUnits.map((id) =>
            (getOrganizationNode(id)?.id ?? id).trim().toLowerCase(),
          ),
        )
      : sessionSubUnit?.trim()
        ? new Set([
            (getOrganizationNode(sessionSubUnit)?.id ?? sessionSubUnit)
              .trim()
              .toLowerCase(),
          ])
        : null

  const draftExcludedSet = new Set(
    (excludeDraftForSubUnits ?? []).map((id) =>
      (getOrganizationNode(id)?.id ?? id).trim().toLowerCase(),
    ),
  )

  const knownSubUnits = new Set(
    reportingUnits.map((u) => u.subUnit.trim().toLowerCase()),
  )
  const combinedUnits: Array<{
    subUnit: string
    parentUnit: string
    unmapped?: boolean
    /** When populated (for deleted/unmapped residual records only), restrict Pemicu 1 to quarters where this unit actually had activity. */
    residualRecordQuarters?: Set<string>
  }> = reportingUnits.map((u) => ({
    subUnit: u.subUnit,
    parentUnit: u.parentUnit,
    unmapped: false,
  }))
  for (const extra of extraUnits ?? []) {
    const rawSub = extra.subUnit.trim()
    if (!rawSub) continue
    const canonicalNode = getOrganizationNode(rawSub)
    const sub = canonicalNode?.id ?? rawSub
    if (knownSubUnits.has(sub.toLowerCase())) continue
    knownSubUnits.add(sub.toLowerCase())
    combinedUnits.push({
      subUnit: sub,
      parentUnit: extra.parentUnit.trim() || sub,
      unmapped: !canonicalNode && extra.unmapped !== false,
    })
  }
  const yearWordRe = /^\d{4}$/.test(year) ? new RegExp(`\\b${year}\\b`) : null
  const residualEntryByKey = new Map<string, (typeof combinedUnits)[number]>()
  for (const rec of records) {
    if (rec.status === "Draf") continue
    const recPeriod = rec.period || ""
    const recYearMatch = recPeriod.match(/\b(\d{4})\b/)
    const recYear = recYearMatch?.[1] ?? ""
    if (recYear && deletedYearSet.has(recYear)) continue
    if (yearWordRe ? !yearWordRe.test(recPeriod) : recPeriod !== year) continue
    const rawSub = (rec.subUnit || rec.unit || "").trim()
    if (!rawSub) continue
    const canonicalNode = getOrganizationNode(rawSub)
    if (canonicalNode) continue
    const sub = rawSub
    const key = sub.toLowerCase()
    const qMatch = recPeriod.match(/Triwulan\s+(IV|III|II|I)\b/i)
    const recQ = qMatch?.[1]?.toUpperCase() ?? ""
    const existingResidual = residualEntryByKey.get(key)
    if (existingResidual) {
      if (recQ && existingResidual.residualRecordQuarters) {
        existingResidual.residualRecordQuarters.add(recQ)
      }
      continue
    }
    if (knownSubUnits.has(key)) continue
    knownSubUnits.add(key)
    // Keep residual deleted/unmapped units scoped strictly to quarters that actually have records
    // so deleted QA accounts never generate phantom Tidak Terlaporkan rows in other closed quarters.
    const entry: (typeof combinedUnits)[number] = {
      subUnit: sub,
      parentUnit: (rec.parentUnit || sub).trim(),
      unmapped: true,
      residualRecordQuarters: new Set(recQ ? [recQ] : []),
    }
    combinedUnits.push(entry)
    residualEntryByKey.set(key, entry)
  }

  const unitsToInspect = allowedSubUnitSet
    ? combinedUnits.filter((u) =>
        allowedSubUnitSet.has(u.subUnit.toLowerCase()),
      )
    : combinedUnits

  const entries: LateMonitoringEntry[] = []

  const tw4Period = periods[`${year}-IV`]
  const isTw4Closed = isPeriodClosedForOverdue(tw4Period, nowMs)

  for (const orgUnit of unitsToInspect) {
    const unitCode = orgUnit.subUnit
    const unitLabel =
      orgUnit.parentUnit === orgUnit.subUnit
        ? orgUnit.subUnit
        : `${orgUnit.parentUnit} · ${orgUnit.subUnit}`

    const approvedAnnual = records
      .filter(
        (r) =>
          r.type === "Sasaran Kinerja" &&
          r.period === `Tahun ${year}` &&
          r.status === "Disetujui" &&
          recordMatchesUnitCode(r, unitCode),
      )
      .sort(
        (a, b) =>
          parseSentAtTimestamp(b.sentAt) - parseSentAtTimestamp(a.sentAt),
      )[0]

    type AggregatedTarget = {
      key: string
      strategicGoal: string
      program: string
      target: string
      monthStart: string
      monthEnd: string
      targetQuarter: string
      latestQuarter: string
      latestSubmittedQuarter?: string
      latestSubmittedPastReportingDeadline?: boolean
      percentage: number
      firstCompletedQuarter?: string
      firstCompletedAtMs?: number | null
      latestSubmittedAtMs?: number | null
      adminOverride?: LateStatus
      adminLateNote?: string
      obstacle: string
      solution: string
      solutionTime: string
      evidence: string
      targetRecordId?: string
      targetRecordStatus?: HistoryRecord["status"]
      latestRecordId?: string
      latestRecordStatus?: HistoryRecord["status"]
      quarterSnapshots: Record<string, LateQuarterSnapshot>
    }

    const targetMap = new Map<string, AggregatedTarget>()

    if (approvedAnnual) {
      const annualItems = extractAnnualSourcesFromRecord(
        approvedAnnual,
        year,
        unitCode,
      )
      for (const src of annualItems) {
        const startQ = quarterFromMonth(src.monthStart) ?? "I"
        const targetQ =
          quarterFromMonth(src.monthEnd || src.monthStart) ?? startQ
        const key = logicalTargetKey({
          strategicGoal: src.strategicGoal,
          program: src.program,
          target: src.target,
          targetId: src.targetId,
        })
        targetMap.set(key, {
          key,
          strategicGoal: src.strategicGoal || "-",
          program: src.program || "-",
          target: src.target || "-",
          monthStart: src.monthStart || "",
          monthEnd: src.monthEnd || "",
          targetQuarter: targetQ,
          latestQuarter: "-",
          percentage: 0,
          obstacle: "",
          solution: "",
          solutionTime: "",
          evidence: "",
          quarterSnapshots: {},
        })
      }
    }

    const hideDraftsForUnit = draftExcludedSet.has(unitCode.toLowerCase())
    const submittedQuarters = new Set<string>()
    const autoClosedRecordByQuarter = new Map<string, HistoryRecord>()

    for (const q of QUARTER_ORDER) {
      const qPeriodRe = new RegExp(`^Triwulan\\s+${q}\\b.*\\b${year}\\b`, "i")
      const autoClosedDoc = records.find(
        (r) =>
          r.type === "Laporan Triwulan" &&
          Boolean(r.unsubmittedClosed) &&
          qPeriodRe.test((r.period ?? "").trim()) &&
          recordMatchesUnitCode(r, unitCode),
      )
      if (autoClosedDoc) {
        autoClosedRecordByQuarter.set(q, autoClosedDoc)
      }

      const hasManualSubmittedQuarterDoc = records.some(
        (r) =>
          r.type === "Laporan Triwulan" &&
          r.status !== "Draf" &&
          !r.unsubmittedClosed &&
          qPeriodRe.test((r.period ?? "").trim()) &&
          recordMatchesUnitCode(r, unitCode),
      )
      if (hasManualSubmittedQuarterDoc) {
        submittedQuarters.add(q)
      }

      const qRecords = records
        .filter(
          (r) =>
            r.type === "Laporan Triwulan" &&
            !r.unsubmittedClosed &&
            qPeriodRe.test((r.period ?? "").trim()) &&
            (!hideDraftsForUnit || r.status !== "Draf") &&
            recordMatchesUnitCode(r, unitCode),
        )
        .sort((a, b) => {
          const aIsDraft = a.status === "Draf" ? 1 : 0
          const bIsDraft = b.status === "Draf" ? 1 : 0
          if (aIsDraft !== bIsDraft) return aIsDraft - bIsDraft
          const aTs =
            (a.updatedAt ? Date.parse(a.updatedAt) : 0) ||
            parseSentAtTimestamp(a.sentAt)
          const bTs =
            (b.updatedAt ? Date.parse(b.updatedAt) : 0) ||
            parseSentAtTimestamp(b.sentAt)
          if (bTs !== aTs) return bTs - aTs
          const rank = (s: HistoryRecord["status"]) =>
            s === "Disetujui" ? 4 : s === "Menunggu" ? 3 : s === "Revisi" ? 2 : 1
          return rank(b.status) - rank(a.status)
        })

      const rec = qRecords[0]
      if (!rec) continue
      const recPrograms =
        rec.triwulanPrograms && rec.triwulanPrograms.length > 0
          ? rec.triwulanPrograms
          : reconstructTriwulanProgramsFromItems(rec, year, q)
      if (recPrograms.length === 0) continue

      if (rec.status === "Draf") {
        const hasAnyRealInput = recPrograms.some((p) =>
          p.sasaranList.some(
            (s) =>
              Boolean(s.draftSavedAt) ||
              Boolean(s.stage.trim()) ||
              Boolean(s.realization.trim()) ||
              (Boolean(s.percentage.trim()) && (parsePercentValue(s.percentage) ?? 0) > 0),
          ),
        )
        if (!hasAnyRealInput) continue
      }

      for (const prog of recPrograms) {
        for (const sas of prog.sasaranList) {
          const strategicGoal =
            sas.strategicGoal ||
            prog.strategicGoal ||
            sas.annualSource?.strategicGoal ||
            "-"
          const startQ =
            sas.startQuarter || quarterFromMonth(sas.monthStart) || q
          const targetQ =
            sas.targetQuarter ||
            quarterFromMonth(sas.monthEnd || sas.monthStart) ||
            startQ

          const rawKey = logicalTargetKey({
            strategicGoal,
            program: prog.program,
            target: sas.target,
            targetId: sas.annualSource?.targetId,
          })
          // Legacy items-only TW records lack annualSource.targetId; match existing SK targetMap entry by name to prevent doubling.
          let key = rawKey
          if (!sas.annualSource?.targetId && !targetMap.has(rawKey)) {
            const nameMatchKey = logicalTargetKey({
              strategicGoal,
              program: prog.program,
              target: sas.target,
            })
            for (const [candKey, cand] of targetMap.entries()) {
              if (
                logicalTargetKey({
                  strategicGoal: cand.strategicGoal,
                  program: cand.program,
                  target: cand.target,
                }) === nameMatchKey
              ) {
                key = candKey
                break
              }
            }
          }

          const parsedPct = parsePercentValue(sas.percentage) ?? 0
          const pct = sas.isLockedCompleted
            ? 100
            : Math.min(100, Math.max(0, parsedPct))
          const existing = targetMap.get(key)
          const rowHasInput = Boolean(
            sas.stage.trim() || sas.realization.trim() || pct > 0,
          )

          const recSubmittedMs =
            rec.status !== "Draf" ? resolveRecordSubmittedTimestamp(rec) : null
          const normCompletedQ = sas.completedInQuarter?.trim().toUpperCase()
          let firstCompletedQuarter = existing?.firstCompletedQuarter
          let firstCompletedAtMs = existing?.firstCompletedAtMs ?? null
          if (normCompletedQ) {
            if (
              !firstCompletedQuarter ||
              compareQuarters(normCompletedQ, firstCompletedQuarter) < 0
            ) {
              firstCompletedQuarter = normCompletedQ
              firstCompletedAtMs =
                normCompletedQ === q ? recSubmittedMs : firstCompletedAtMs
            }
          } else if (pct >= 100) {
            if (
              !firstCompletedQuarter ||
              compareQuarters(q, firstCompletedQuarter) < 0
            ) {
              firstCompletedQuarter = q
              firstCompletedAtMs = recSubmittedMs
            }
          }

          const bestPct = firstCompletedQuarter
            ? 100
            : rowHasInput
              ? pct
              : (existing?.percentage ?? 0)

          const isExplicitManualAdmin = Boolean(
            sas.adminLateNote && sas.adminLateNote.startsWith("Ditetapkan Admin:"),
          )
          const rawRecNote = rec.lateNotes?.[sas.id]
          const explicitRowLate = isExplicitManualAdmin
            ? rawRecNote ?? sas.lateStatus
            : rawRecNote && rawRecNote !== "Tepat Waktu"
              ? rawRecNote
              : sas.lateStatus && sas.lateStatus !== "Tepat Waktu"
                ? sas.lateStatus
                : undefined
          const verifiedAdminOverride =
            rec.status === "Disetujui" && explicitRowLate
              ? explicitRowLate
              : existing?.adminOverride

          const effectiveTargetQ = (targetQ || existing?.targetQuarter || "I")
            .trim()
            .toUpperCase()
          const qReportingOrigStr = resolveEffectiveOriginalDeadline(
            periods[`${year}-${q}`],
          )
          const qReportingOrigMs = qReportingOrigStr
            ? deadlineCutoff(qReportingOrigStr)
            : NaN
          const isRowActiveInQ = compareQuarters(q, startQ) >= 0 || rowHasInput
          const qSubmittedLateForReporting =
            rec.status !== "Draf" &&
            isRowActiveInQ &&
            recSubmittedMs !== null &&
            Number.isFinite(qReportingOrigMs) &&
            recSubmittedMs > qReportingOrigMs
          const nextSnapshots: Record<string, LateQuarterSnapshot> = {
            ...(existing?.quarterSnapshots ?? {}),
            [q]: {
              quarter: q,
              recordId: rec.status !== "Draf" ? rec.id : undefined,
              recordStatus: rec.status,
              percentage: firstCompletedQuarter && compareQuarters(q, firstCompletedQuarter) >= 0 ? 100 : pct,
              obstacle: pct >= 100 ? "" : sas.obstacle || "",
              solution: pct >= 100 ? "" : sas.solution || "",
              solutionTime: pct >= 100 ? "" : sas.solutionTime || "",
              evidence: sas.evidence || "",
            },
          }

          const isTargetQRecord = q === effectiveTargetQ && rec.status !== "Draf"
          const targetRecordId = isTargetQRecord
            ? rec.id
            : existing?.targetRecordId
          const targetRecordStatus = isTargetQRecord
            ? rec.status
            : existing?.targetRecordStatus

          const latestRecordId =
            rec.status !== "Draf" ? rec.id : existing?.latestRecordId
          const latestRecordStatus =
            rec.status !== "Draf" ? rec.status : existing?.latestRecordStatus

          targetMap.set(key, {
            key,
            strategicGoal: strategicGoal || existing?.strategicGoal || "-",
            program: prog.program || existing?.program || "-",
            target: sas.target || existing?.target || "-",
            monthStart: sas.monthStart || existing?.monthStart || "",
            monthEnd: sas.monthEnd || existing?.monthEnd || "",
            targetQuarter: effectiveTargetQ,
            latestQuarter: q,
            latestSubmittedQuarter:
              rec.status !== "Draf" ? q : existing?.latestSubmittedQuarter,
            latestSubmittedPastReportingDeadline:
              rec.status !== "Draf"
                ? qSubmittedLateForReporting
                : existing?.latestSubmittedPastReportingDeadline,
            percentage: bestPct,
            firstCompletedQuarter,
            firstCompletedAtMs,
            latestSubmittedAtMs: recSubmittedMs ?? existing?.latestSubmittedAtMs ?? null,
            adminOverride: verifiedAdminOverride,
            adminLateNote: sas.adminLateNote || existing?.adminLateNote,
            obstacle:
              bestPct >= 100 ? "" : sas.obstacle || existing?.obstacle || "",
            solution:
              bestPct >= 100 ? "" : sas.solution || existing?.solution || "",
            solutionTime:
              bestPct >= 100
                ? ""
                : sas.solutionTime || existing?.solutionTime || "",
            evidence: sas.evidence || existing?.evidence || "",
            targetRecordId,
            targetRecordStatus,
            latestRecordId,
            latestRecordStatus,
            quarterSnapshots: nextSnapshots,
          })
        }
      }
    }

    const org = resolveOrganization({
      unit: unitCode,
      parentUnit: orgUnit.parentUnit,
      subUnit: orgUnit.subUnit,
    })

    // Pemicu 1: Unit tidak melaporkan kinerja hingga batas waktu periode ditutup -> Tidak Terlaporkan (B4 & B5)
    for (const q of QUARTER_ORDER) {
      if (submittedQuarters.has(q)) continue
      const autoClosedDoc = autoClosedRecordByQuarter.get(q)
      if (
        orgUnit.residualRecordQuarters &&
        !autoClosedDoc &&
        !orgUnit.residualRecordQuarters.has(q)
      ) {
        continue
      }
      const qPeriod = periods[`${year}-${q}`]
      if (
        !autoClosedDoc &&
        !isQuarterClosedForUnsubmittedTrigger({
          period: qPeriod,
          quarter: q,
          activeQuarter: effectiveYearActiveQuarter,
          nowMs,
          hasApprovedAnnual: Boolean(approvedAnnual),
        })
      ) {
        continue
      }
      entries.push({
        id: `${unitCode}-${year}-unsubmitted-${q}`,
        unit: unitCode,
        parentUnit: org?.parentUnit ?? orgUnit.parentUnit,
        subUnit: org?.subUnit ?? orgUnit.subUnit,
        unitLabel,
        year,
        targetQuarter: q,
        latestReportedQuarter: "-",
        strategicGoal: "Kepatuhan Pelaporan Triwulan",
        program: `Laporan Realisasi Triwulan ${q} Tahun ${year}`,
        target: `Periode Triwulan ${q} sudah tutup tanpa pengiriman laporan`,
        monthStart: "",
        monthEnd: "",
        percentage: 0,
        remainingPercentage: 100,
        lateStatus: q === "IV" ? "Tidak Terselesaikan" : "Terlambat",
        realStatus: "Tidak Terlaporkan",
        unmappedOrg: Boolean(orgUnit.unmapped),
        lateTrigger: "unsubmitted_period",
        triggerLabel: "Tidak Terlaporkan",
        obstacle: "",
        solution: "",
        solutionTime: "",
        evidence: "",
        targetRecordId: autoClosedDoc?.id,
        targetRecordStatus: autoClosedDoc?.status,
        latestRecordId: autoClosedDoc?.id,
        latestRecordStatus: autoClosedDoc?.status,
        quarterSnapshots: {
          [q]: {
            quarter: q,
            recordId: autoClosedDoc?.id,
            recordStatus: autoClosedDoc?.status,
            percentage: 0,
            obstacle: "",
            solution: "",
            solutionTime: "",
            evidence: "",
          },
        },
      })
    }

    // Pemicu 2: Program kerja melewati target triwulan atau tenggat asli, atau belum selesai hingga TW IV (Item 1, B3 & B6)
    for (const item of targetMap.values()) {
      const targetPeriodKey = `${year}-${item.targetQuarter}`
      const targetPeriod = periods[targetPeriodKey]
      const origDeadlineStr = resolveEffectiveOriginalDeadline(targetPeriod)
      const origDeadlineMs = origDeadlineStr ? deadlineCutoff(origDeadlineStr) : NaN
      const hasValidOrigDeadline = Number.isFinite(origDeadlineMs)
      const isNowPastOrigDeadline = hasValidOrigDeadline && nowMs > origDeadlineMs
      const isTargetPeriodActuallyClosed = isPeriodClosedForOverdue(targetPeriod, nowMs)

      const isPastTargetQuarter =
        (Boolean(effectiveYearActiveQuarter) &&
          compareQuarters(effectiveYearActiveQuarter, item.targetQuarter) > 0) ||
        isTargetPeriodActuallyClosed ||
        isNowPastOrigDeadline ||
        (item.latestQuarter !== "-" &&
          compareQuarters(item.latestQuarter, item.targetQuarter) > 0)

      const tw4OrigStr = resolveEffectiveOriginalDeadline(periods[`${year}-IV`])
      const tw4OrigMs = tw4OrigStr ? deadlineCutoff(tw4OrigStr) : NaN
      const isTw4PastOrigDeadline = Number.isFinite(tw4OrigMs) && nowMs > tw4OrigMs
      const isYearEndReached =
        isTw4Closed ||
        item.latestSubmittedQuarter === "IV" ||
        (effectiveYearActiveQuarter === "IV" && isTw4PastOrigDeadline)

      let resolvedStatus:
        | "Terlambat"
        | "Pencapaian Terlambat"
        | "Tidak Terselesaikan"
        | null = null

      const completedSubmittedMs =
        item.firstCompletedAtMs ??
        (!item.firstCompletedQuarter ||
        item.latestQuarter === item.firstCompletedQuarter
          ? item.latestSubmittedAtMs
          : null) ??
        null
      const completedAfterOrigDeadline =
        hasValidOrigDeadline &&
        completedSubmittedMs !== null &&
        completedSubmittedMs > origDeadlineMs
      const completedQuarterKey = item.firstCompletedQuarter || item.latestSubmittedQuarter
      const completedReportingOrigStr = completedQuarterKey
        ? resolveEffectiveOriginalDeadline(periods[`${year}-${completedQuarterKey}`])
        : ""
      const completedReportingOrigMs = completedReportingOrigStr
        ? deadlineCutoff(completedReportingOrigStr)
        : NaN
      const completedAfterReportingOrigDeadline =
        Number.isFinite(completedReportingOrigMs) &&
        completedSubmittedMs !== null &&
        completedSubmittedMs > completedReportingOrigMs
      const isSubmittedPastActiveReporting = Boolean(
        item.latestSubmittedPastReportingDeadline,
      )

      if (item.adminOverride === "Tepat Waktu") {
        resolvedStatus = null
      } else if (item.adminOverride === "Tidak Terselesaikan") {
        resolvedStatus = "Tidak Terselesaikan"
      } else if (item.percentage >= 100) {
        if (
          item.firstCompletedQuarter &&
          compareQuarters(item.firstCompletedQuarter, item.targetQuarter) > 0
        ) {
          resolvedStatus = "Pencapaian Terlambat"
        } else if (completedAfterReportingOrigDeadline) {
          resolvedStatus = "Pencapaian Terlambat"
        } else if (
          (!item.firstCompletedQuarter ||
            compareQuarters(item.firstCompletedQuarter, item.targetQuarter) === 0) &&
          completedAfterOrigDeadline
        ) {
          resolvedStatus = "Pencapaian Terlambat"
        } else if (
          item.adminOverride === "Pencapaian Terlambat" &&
          !(
            Number.isFinite(completedReportingOrigMs) &&
            completedSubmittedMs !== null &&
            completedSubmittedMs <= completedReportingOrigMs &&
            !item.adminLateNote?.startsWith("Ditetapkan Admin:")
          )
        ) {
          resolvedStatus = "Pencapaian Terlambat"
        } else {
          resolvedStatus = null
        }
      } else if (
        item.adminOverride === "Terlambat" ||
        isSubmittedPastActiveReporting ||
        (item.percentage < 100 &&
          (isPastTargetQuarter ||
            (item.targetQuarter === "IV" && item.latestSubmittedQuarter === "IV")))
      ) {
        resolvedStatus = isYearEndReached ? "Tidak Terselesaikan" : "Terlambat"
      }

      if (!resolvedStatus) continue

      const fallbackTargetDocId =
        item.targetRecordId ??
        item.quarterSnapshots[item.targetQuarter]?.recordId ??
        autoClosedRecordByQuarter.get(item.targetQuarter)?.id ??
        item.latestRecordId

      const fallbackTargetDocStatus =
        item.targetRecordStatus ??
        item.quarterSnapshots[item.targetQuarter]?.recordStatus ??
        autoClosedRecordByQuarter.get(item.targetQuarter)?.status ??
        item.latestRecordStatus

      const resolvedRealStatus = deriveTargetRealStatus({
        percentage: item.percentage,
        targetQuarter: item.targetQuarter,
        currentQuarter:
          item.latestQuarter !== "-"
            ? item.latestQuarter
            : effectiveYearActiveQuarter || item.targetQuarter,
        completedInQuarter: item.firstCompletedQuarter,
        isTargetPeriodClosed: isPastTargetQuarter,
        isTw4Ended: isYearEndReached,
        adminLateStatus: resolvedStatus,
        hasExplicitAdminOverride: Boolean(
          item.adminLateNote && item.adminLateNote.startsWith("Ditetapkan Admin:"),
        ),
        isSubmitted: Boolean(item.latestSubmittedQuarter || item.firstCompletedQuarter),
        submittedAtMs: completedSubmittedMs,
        originalDeadline: origDeadlineStr,
        reportingOriginalDeadline: completedReportingOrigStr,
        nowMs,
      })

      entries.push({
        id: `${unitCode}-${year}-${item.key}`,
        unit: unitCode,
        parentUnit: org?.parentUnit ?? orgUnit.parentUnit,
        subUnit: org?.subUnit ?? orgUnit.subUnit,
        unitLabel,
        year,
        targetQuarter: item.targetQuarter,
        latestReportedQuarter: item.latestQuarter,
        completedInQuarter: item.firstCompletedQuarter,
        strategicGoal: item.strategicGoal,
        program: item.program,
        target: item.target,
        monthStart: item.monthStart,
        monthEnd: item.monthEnd,
        percentage: item.percentage,
        remainingPercentage: Math.max(0, 100 - item.percentage),
        lateStatus: resolvedStatus,
        realStatus: resolvedRealStatus,
        unmappedOrg: Boolean(orgUnit.unmapped),
        lateTrigger: "incomplete_target",
        triggerLabel: resolvedRealStatus,
        adminLateNote: item.adminLateNote,
        obstacle: item.obstacle,
        solution: item.solution,
        solutionTime: item.solutionTime,
        evidence: item.evidence,
        targetRecordId: fallbackTargetDocId,
        targetRecordStatus: fallbackTargetDocStatus,
        latestRecordId: item.latestRecordId ?? fallbackTargetDocId,
        latestRecordStatus: item.latestRecordStatus ?? fallbackTargetDocStatus,
        quarterSnapshots: item.quarterSnapshots,
      })
    }
  }

  return entries.sort((a, b) => {
    const rank = (s: LateMonitoringEntry["lateStatus"]) =>
      s === "Tidak Terselesaikan" ? 0 : s === "Terlambat" ? 1 : 2
    if (rank(a.lateStatus) !== rank(b.lateStatus)) {
      return rank(a.lateStatus) - rank(b.lateStatus)
    }
    const qDiff = compareQuarters(a.targetQuarter, b.targetQuarter)
    if (qDiff !== 0) return qDiff
    if (a.percentage !== b.percentage) return a.percentage - b.percentage
    return a.unitLabel.localeCompare(b.unitLabel, "id-ID")
  })
}

/**
 * Memastikan saat filter triwulan spesifik (TW I, II, III, IV) dibuka,
 * baris dan tombol aksi menampilkan data serta dokumen triwulan terkait
 * tanpa tertukar/menarik data triwulan lain (D1).
 */
export function projectLateEntryForQuarter(
  entry: LateMonitoringEntry,
  selectedQuarter?: string,
): LateMonitoringEntry {
  const effectiveQ =
    selectedQuarter && selectedQuarter !== "Semua"
      ? selectedQuarter
      : entry.targetQuarter
  const snap = entry.quarterSnapshots?.[effectiveQ]
  if (!snap) {
    return {
      ...entry,
      latestRecordId: entry.targetRecordId ?? entry.latestRecordId,
      latestRecordStatus: entry.targetRecordStatus ?? entry.latestRecordStatus,
    }
  }
  if (selectedQuarter && selectedQuarter !== "Semua") {
    return {
      ...entry,
      percentage: snap.percentage,
      remainingPercentage: Math.max(0, 100 - snap.percentage),
      obstacle: snap.obstacle,
      solution: snap.solution,
      solutionTime: snap.solutionTime,
      evidence: snap.evidence,
      latestRecordId: snap.recordId ?? entry.targetRecordId ?? entry.latestRecordId,
      latestRecordStatus:
        snap.recordStatus ?? entry.targetRecordStatus ?? entry.latestRecordStatus,
    }
  }
  return {
    ...entry,
    latestRecordId:
      entry.lateStatus === "Pencapaian Terlambat"
        ? entry.latestRecordId ?? entry.targetRecordId
        : entry.targetRecordId ?? snap.recordId ?? entry.latestRecordId,
    latestRecordStatus:
      entry.lateStatus === "Pencapaian Terlambat"
        ? entry.latestRecordStatus ?? entry.targetRecordStatus
        : entry.targetRecordStatus ?? snap.recordStatus ?? entry.latestRecordStatus,
  }
}

export function filterLateMonitoringEntries(
  entries: LateMonitoringEntry[],
  filters: {
    overdueQuarter?: string
    lateStatus?: string
    triggerFilter?: string
    unitFilter?: string
    query?: string
  },
): LateMonitoringEntry[] {
  const qLower = filters.query?.trim().toLowerCase() ?? ""
  return entries
    .filter((entry) => {
      if (
        filters.overdueQuarter &&
        filters.overdueQuarter !== "Semua" &&
        entry.targetQuarter !== filters.overdueQuarter
      ) {
        return false
      }
      if (filters.lateStatus && filters.lateStatus !== "Semua") {
        if (filters.lateStatus === "Tidak Terlaporkan") {
          if (entry.lateTrigger !== "unsubmitted_period") {
            return false
          }
        } else if (filters.lateStatus === "Belum Selesai dan Terlewat") {
          if (
            entry.lateTrigger === "unsubmitted_period" ||
            entry.realStatus !== "Belum Selesai dan Terlewat"
          ) {
            return false
          }
        } else if (filters.lateStatus === "Tidak Terselesaikan") {
          if (
            entry.lateTrigger === "unsubmitted_period" ||
            entry.realStatus !== "Tidak Terselesaikan"
          ) {
            return false
          }
        } else if (
          filters.lateStatus === "Selesai Terlambat" ||
          filters.lateStatus === "Pencapaian Terlambat"
        ) {
          if (
            entry.realStatus !== "Selesai Terlambat" &&
            entry.lateStatus !== "Pencapaian Terlambat"
          ) {
            return false
          }
        } else if (
          entry.realStatus !== filters.lateStatus &&
          entry.lateStatus !== filters.lateStatus
        ) {
          return false
        }
      }
      if (
        filters.triggerFilter &&
        filters.triggerFilter !== "Semua" &&
        entry.lateTrigger !== filters.triggerFilter
      ) {
        return false
      }
      if (filters.unitFilter && filters.unitFilter !== "Semua") {
        if (
          !matchesScopedUnitFilter(
            entry.subUnit || entry.unit,
            filters.unitFilter,
            entry.parentUnit,
          )
        ) {
          return false
        }
      }
      if (qLower) {
        const hay = [
          entry.unitLabel,
          entry.strategicGoal,
          entry.program,
          entry.target,
          entry.obstacle,
          entry.solution,
        ]
          .join(" ")
          .toLowerCase()
        if (!hay.includes(qLower)) return false
      }
      return true
    })
    .map((entry) => projectLateEntryForQuarter(entry, filters.overdueQuarter))
}

/**
 * Menghitung persentase Ketuntasan keseluruhan dari seluruh kegiatan/sasaran
 * pada unit yang berada dalam cakupan filter (bukan hanya item terlambat - D2).
 */
export function computeOverallCompletionSummary({
  records,
  year,
  deletedYears,
  activeYear,
  activeQuarter,
  overdueQuarter,
  allowedSubUnits,
  unitFilter,
  extraUnits,
  excludeDrafts = false,
}: {
  records: HistoryRecord[]
  year: string
  deletedYears?: string[]
  activeYear?: string
  activeQuarter: string
  overdueQuarter?: string
  allowedSubUnits?: string[]
  unitFilter?: string
  excludeDrafts?: boolean
  extraUnits?: Array<{
    unit: string
    parentUnit: string
    subUnit: string
    name?: string
  }>
}): {
  capaianPercent: number
  completionPercent: number
  totalSasaran: number
  completedSasaran: number
  evaluatedUnits: number
} {
  const deletedYearSet = new Set(deletedYears ?? [])
  const allowedSet =
    Array.isArray(allowedSubUnits) && allowedSubUnits.length > 0
      ? new Set(
          allowedSubUnits.map((u) =>
            (getOrganizationNode(u)?.id ?? u).trim().toLowerCase(),
          ),
        )
      : Array.isArray(allowedSubUnits)
        ? new Set<string>()
        : null

  const targetYears: string[] =
    year === "all" || year === "Semua"
      ? Array.from(
          new Set(
            records
              .map((r) => r.period.match(/\b(\d{4})\b/)?.[1])
              .filter((y): y is string => Boolean(y && !deletedYearSet.has(y))),
          ),
        )
      : deletedYearSet.has(year)
        ? []
        : [year]
  const targetYearSet = new Set(targetYears)

  const unitPool: Array<{
    parentUnit: string
    subUnit: string
    residualYears?: Set<string>
  }> = [...reportingUnits]
  const seenUnits = new Set(unitPool.map((u) => u.subUnit.toLowerCase()))
  for (const extra of extraUnits ?? []) {
    const rawCode = (extra.subUnit || extra.unit || "").trim()
    if (!rawCode) continue
    const code = getOrganizationNode(rawCode)?.id ?? rawCode
    if (seenUnits.has(code.toLowerCase())) continue
    seenUnits.add(code.toLowerCase())
    unitPool.push({
      parentUnit: extra.parentUnit || code,
      subUnit: code,
    })
  }
  const residualByKey = new Map<string, (typeof unitPool)[number]>()
  for (const rec of records) {
    if (rec.status === "Draf") continue
    const recYear = rec.period?.match(/\b(\d{4})\b/)?.[1] ?? ""
    if (!recYear || deletedYearSet.has(recYear) || !targetYearSet.has(recYear)) {
      continue
    }
    const rawCode = (rec.subUnit || rec.unit || "").trim()
    if (!rawCode) continue
    if (getOrganizationNode(rawCode)) continue
    const key = rawCode.toLowerCase()
    const existing = residualByKey.get(key)
    if (existing) {
      existing.residualYears?.add(recYear)
      continue
    }
    if (seenUnits.has(key)) continue
    seenUnits.add(key)
    const entry = {
      parentUnit: rec.parentUnit || rawCode,
      subUnit: rawCode,
      residualYears: new Set([recYear]),
    }
    unitPool.push(entry)
    residualByKey.set(key, entry)
  }

  let totalSasaran = 0
  let completedSasaran = 0
  let weightedPctSum = 0
  let evaluatedUnits = 0

  const evaluatedUnitSet = new Set<string>()
  for (const yr of targetYears) {
    const yearEvalQuarter = (() => {
      if (overdueQuarter && overdueQuarter !== "Semua") return overdueQuarter
      if (activeYear && activeYear !== yr) {
        const yNum = Number(yr)
        const aNum = Number(activeYear)
        if (Number.isFinite(yNum) && Number.isFinite(aNum)) {
          return yNum < aNum ? "IV" : activeQuarter
        }
      }
      return activeQuarter
    })()
    for (const orgUnit of unitPool) {
      if (orgUnit.residualYears && !orgUnit.residualYears.has(yr)) continue
      if (allowedSet && !allowedSet.has(orgUnit.subUnit.toLowerCase())) continue
      if (
        unitFilter &&
        unitFilter !== "Semua" &&
        !matchesScopedUnitFilter(
          orgUnit.subUnit,
          unitFilter,
          orgUnit.parentUnit,
        )
      ) {
        continue
      }

      const prereq = getUnitAnnualPrerequisiteState(records, yr, orgUnit.subUnit)
      if (prereq.status !== "approved") continue

      const summary = computeUnitQuarterAchievement({
        records,
        year: yr,
        quarter: yearEvalQuarter,
        unitCode: orgUnit.subUnit,
        strategicGoals: [],
        excludeDrafts,
      })
      if (summary.totalSasaran === 0) continue

      evaluatedUnitSet.add(
        (getOrganizationNode(orgUnit.subUnit)?.id ?? orgUnit.subUnit).trim().toLowerCase(),
      )
      evaluatedUnits = evaluatedUnitSet.size
      totalSasaran += summary.totalSasaran
      completedSasaran += summary.completedSasaran
      weightedPctSum +=
        typeof summary.sumPercent === "number"
          ? summary.sumPercent
          : summary.capaianPercent * summary.totalSasaran
    }
  }

  if (totalSasaran === 0) {
    return {
      capaianPercent: 0,
      completionPercent: 0,
      totalSasaran: 0,
      completedSasaran: 0,
      evaluatedUnits: 0,
    }
  }

  const rawAvg = weightedPctSum / totalSasaran
  const capaianPercent = Math.round(rawAvg * 10) / 10
  const completionPercent = Math.round((completedSasaran / totalSasaran) * 1000) / 10
  return {
    capaianPercent,
    completionPercent,
    totalSasaran,
    completedSasaran,
    evaluatedUnits,
  }
}

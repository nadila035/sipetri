import type { HistoryRecord, HistoryType } from "../types/index.ts"
import {
  getUnitAnnualPrerequisiteState,
  recordMatchesUnitCode,
} from "./annualSources.ts"
import { formatUpdatedAtLabel } from "./drafts.ts"
import {
  formatStatusLabel,
  isPeriodClosedForOverdue,
  type Period,
} from "./workflow.ts"
import {
  collectLateTriwulanItems,
  computeMonitoringSummaryCounts,
  isQuarterClosedForUnsubmittedTrigger,
} from "./lateMonitoring.ts"
import {
  getOrganizationNode,
  matchesScopedUnitFilter,
  parseSentAtTimestamp,
  reportingCoverage,
  reportingUnits,
  resolveOrganization,
  type ReportingUnitEntry,
} from "./organizations.ts"

export type LeaderMonitorStatusFilter =
  | "Semua"
  | "not-started"
  | "waiting"
  | "revision"
  | "approved"
  | "quarter-missing"

export type LeaderMonitorRow = {
  unitId: string
  parentId: string
  subtitle: string
  annualStatus: "approved" | "waiting" | "revision" | "not-started"
  annualBadgeClass: "approved" | "waiting" | "revision" | "not-started"
  annualBadgeText: string
  quarterLocked: boolean
  quarterBadgeClass: "approved" | "waiting" | "revision" | "not-started"
  quarterBadgeText: string
  quarterStatusRaw: string
  latestRecordId?: string
  lastUpdatedText: string
}

/**
 * Membangun ringkasan progres pelaporan tiap unit naungan pada Dashboard Pimpinan.
 */
export function buildLeaderMonitorRows({
  monitoredSubUnits,
  monitoredChildRecords,
  year,
  quarter,
  ownerSubUnit,
  periods,
  nowMs = Date.now(),
}: {
  monitoredSubUnits: string[]
  monitoredChildRecords: HistoryRecord[]
  year: string
  quarter: string
  ownerSubUnit?: string
  periods?: Record<string, Period>
  nowMs?: number
}): LeaderMonitorRow[] {
  const canonicalOwner = ownerSubUnit
    ? getOrganizationNode(ownerSubUnit)?.id ?? ownerSubUnit
    : ""

  return monitoredSubUnits.map((unitId) => {
    const node = getOrganizationNode(unitId)
    const parentId = node?.parentId ?? ""
    const rawName = node?.name
      ? node.name.replace(/^Program Studi\s+(?:Sarjana\s+)?/i, "")
      : node?.tierLabel ?? "Unit Naungan"
    const subtitle =
      parentId && canonicalOwner && parentId !== canonicalOwner
        ? `${parentId} · ${rawName}`
        : rawName

    const childDocs = monitoredChildRecords
      .filter((r) => recordMatchesUnitCode(r, unitId))
      .sort((a, b) => {
        const aTs =
          (a.updatedAt ? Date.parse(a.updatedAt) : 0) ||
          parseSentAtTimestamp(a.sentAt)
        const bTs =
          (b.updatedAt ? Date.parse(b.updatedAt) : 0) ||
          parseSentAtTimestamp(b.sentAt)
        return bTs - aTs
      })

    const childAnnual = getUnitAnnualPrerequisiteState(childDocs, year, unitId)
    const childQuarterDoc = childDocs.find(
      (r) =>
        r.type === "Laporan Triwulan" &&
        !r.unsubmittedClosed &&
        r.period === `Triwulan ${quarter} · ${year}`,
    )
    const hasAutoClosedDoc = childDocs.some(
      (r) =>
        r.type === "Laporan Triwulan" &&
        Boolean(r.unsubmittedClosed) &&
        r.period === `Triwulan ${quarter} · ${year}`,
    )
    const quarterClosed =
      hasAutoClosedDoc ||
      (periods
        ? isQuarterClosedForUnsubmittedTrigger({
            period: periods[`${year}-${quarter}`],
            quarter,
            activeQuarter: quarter,
            nowMs,
            hasApprovedAnnual: childAnnual.status === "approved",
          })
        : false)

    const annualStatus: LeaderMonitorRow["annualStatus"] =
      childAnnual.status === "approved" ||
      childAnnual.status === "waiting" ||
      childAnnual.status === "revision"
        ? childAnnual.status
        : "not-started"

    const annualBadgeText =
      annualStatus === "approved"
        ? "Sudah Dilaporkan"
        : annualStatus === "waiting"
          ? "Menunggu"
          : annualStatus === "revision"
            ? "Revisi"
            : "Belum Diajukan"

    const quarterLocked = annualStatus !== "approved"
    const missingLabel = quarterClosed ? "Tidak Terlaporkan" : "Belum Dikirim"
    const quarterStatusRaw = quarterLocked
      ? "Terkunci"
      : childQuarterDoc?.status ?? missingLabel

    const quarterBadgeClass: LeaderMonitorRow["quarterBadgeClass"] =
      childQuarterDoc?.status === "Disetujui"
        ? "approved"
        : childQuarterDoc?.status === "Revisi" || (!quarterLocked && !childQuarterDoc && quarterClosed)
          ? "revision"
          : childQuarterDoc?.status === "Menunggu"
            ? "waiting"
            : "not-started"

    const quarterBadgeText = quarterLocked
      ? "Terkunci"
      : childQuarterDoc?.status
        ? childQuarterDoc.status === "Disetujui"
          ? "Sudah Dilaporkan"
          : formatStatusLabel(childQuarterDoc.status)
        : missingLabel

    const latestRecord =
      childQuarterDoc ??
      childAnnual.approvedRecord ??
      childAnnual.latestRecord ??
      childDocs[0]

    const lastUpdatedText = latestRecord
      ? formatUpdatedAtLabel(latestRecord.updatedAt) || latestRecord.sentAt
      : "-"

    return {
      unitId,
      parentId,
      subtitle,
      annualStatus,
      annualBadgeClass: annualStatus,
      annualBadgeText,
      quarterLocked,
      quarterBadgeClass,
      quarterBadgeText,
      quarterStatusRaw,
      latestRecordId: latestRecord?.id,
      lastUpdatedText,
    }
  })
}

/**
 * Menyaring baris Pantauan Unit Naungan berdasarkan pencarian, status, dan kelompok induk.
 */
export function filterLeaderMonitorRows(
  rows: LeaderMonitorRow[],
  filters: {
    statusFilter?: LeaderMonitorStatusFilter
    groupFilter?: string
    query?: string
  },
): LeaderMonitorRow[] {
  const qLower = filters.query?.trim().toLowerCase() ?? ""
  const statusFilter = filters.statusFilter ?? "Semua"
  const groupFilter = filters.groupFilter ?? "Semua"

  return rows.filter((row) => {
    if (groupFilter && groupFilter !== "Semua") {
      if (!matchesScopedUnitFilter(row.unitId, groupFilter, row.parentId)) {
        return false
      }
    }

    if (statusFilter === "not-started" && row.annualStatus !== "not-started") {
      return false
    }
    if (
      statusFilter === "waiting" &&
      row.annualStatus !== "waiting" &&
      row.quarterStatusRaw !== "Menunggu"
    ) {
      return false
    }
    if (
      statusFilter === "revision" &&
      row.annualStatus !== "revision" &&
      row.quarterStatusRaw !== "Revisi"
    ) {
      return false
    }
    if (statusFilter === "approved" && row.annualStatus !== "approved") {
      return false
    }
    if (
      statusFilter === "quarter-missing" &&
      (row.annualStatus !== "approved" ||
        (row.quarterStatusRaw !== "Belum Dikirim" &&
          row.quarterStatusRaw !== "Tidak Terlaporkan"))
    ) {
      return false
    }

    if (qLower) {
      const hay = `${row.unitId} ${row.parentId} ${row.subtitle}`.toLowerCase()
      if (!hay.includes(qLower)) return false
    }

    return true
  })
}

export type LeaderMonitoringSummary = {
  isInstitutionWide: boolean
  scopedUnits: ReportingUnitEntry[]
  coverage: {
    expected: number
    submitted: number
    missing: number
    approved: number
    percent: number
    unmapped: number
  }
  yearDocs: HistoryRecord[]
  waitingCount: number
  approvedCount: number
  revisionCount: number
  approvedPct: number
  activeCarryOverCount: number
}

// Rektor monitors all 80 institutional units (79 subordinates + Rektor); WR and Dekan scope to their subordinate units only.
export function computeLeaderMonitoringSummary({
  records,
  periods,
  year,
  quarter,
  ownerSubUnit,
  monitoredSubUnits,
  activeYear,
  activeQuarter,
  deletedYears,
  nowMs = Date.now(),
}: {
  records: HistoryRecord[]
  periods: Record<string, Period>
  year: string
  quarter: string
  ownerSubUnit: string
  monitoredSubUnits: string[]
  activeYear?: string
  activeQuarter?: string
  deletedYears?: string[]
  nowMs?: number
}): LeaderMonitoringSummary {
  const canonicalOwner =
    getOrganizationNode(ownerSubUnit)?.id ?? ownerSubUnit.trim()
  const isInstitutionWide = canonicalOwner === "Rektor"

  const descendantSet = new Set(
    monitoredSubUnits.map((id) =>
      (getOrganizationNode(id)?.id ?? id).trim().toLowerCase(),
    ),
  )

  const scopedUnits = isInstitutionWide
    ? reportingUnits
    : reportingUnits.filter((u) => descendantSet.has(u.subUnit.toLowerCase()))

  let coverage: LeaderMonitoringSummary["coverage"]
  if (isInstitutionWide) {
    const full = reportingCoverage(records, year, quarter)
    coverage = {
      expected: full.expected,
      submitted: full.submitted,
      missing: full.missing,
      approved: full.approved,
      percent: full.percent,
      unmapped: full.unmapped,
    }
  } else {
    const full = reportingCoverage(records, year, quarter, canonicalOwner)
    const scopedRows = full.rows.filter((row) =>
      descendantSet.has(row.subUnit.toLowerCase()),
    )
    const expected = scopedRows.length
    const submitted = scopedRows.filter((row) => Boolean(row.record)).length
    const approved = scopedRows.filter(
      (row) => row.record?.status === "Disetujui",
    ).length
    coverage = {
      expected,
      submitted,
      missing: expected - submitted,
      approved,
      percent: expected ? (submitted / expected) * 100 : 0,
      unmapped: 0,
    }
  }

  const yearDocMap = new Map<string, HistoryRecord>()
  for (const record of records) {
    if (
      record.status === "Draf" ||
      record.unsubmittedClosed ||
      !record.period.includes(year)
    )
      continue
    const org = resolveOrganization(record)
    const unitKey = org?.subUnit ?? record.subUnit ?? record.unit
    if (!isInstitutionWide && !descendantSet.has(unitKey.trim().toLowerCase())) {
      continue
    }
    const dedupeKey = `${unitKey.trim().toLowerCase()}::${record.type}::${record.period}`
    const existing = yearDocMap.get(dedupeKey)
    const recTs =
      (record.updatedAt ? Date.parse(record.updatedAt) : 0) ||
      parseSentAtTimestamp(record.sentAt)
    const prevTs = existing
      ? (existing.updatedAt ? Date.parse(existing.updatedAt) : 0) ||
        parseSentAtTimestamp(existing.sentAt)
      : -1
    if (!existing || recTs > prevTs) {
      yearDocMap.set(dedupeKey, record)
    }
  }

  const yearDocs = Array.from(yearDocMap.values())
  const waitingCount = yearDocs.filter((r) => r.status === "Menunggu").length
  const approvedCount = yearDocs.filter((r) => r.status === "Disetujui").length
  const revisionCount = yearDocs.filter((r) => r.status === "Revisi").length
  const approvedPct = yearDocs.length
    ? Math.round((approvedCount / yearDocs.length) * 100)
    : 0

  const activeCarryOverCount = computeMonitoringSummaryCounts(
    collectLateTriwulanItems({
      records,
      periods,
      year,
      activeYear: activeYear ?? year,
      activeQuarter: activeQuarter ?? quarter,
      deletedYears,
      sessionSubUnits: isInstitutionWide ? undefined : monitoredSubUnits,
      excludeDraftForSubUnits: monitoredSubUnits,
      nowMs,
    }),
  ).attentionCount

  return {
    isInstitutionWide,
    scopedUnits,
    coverage,
    yearDocs,
    waitingCount,
    approvedCount,
    revisionCount,
    approvedPct,
    activeCarryOverCount,
  }
}

export function buildLeaderMonitoringCsv({
  scopedUnits,
  yearDocs,
  year,
  quarter,
  ownerSubUnit,
  periods,
  nowMs = Date.now(),
}: {
  scopedUnits: ReportingUnitEntry[]
  yearDocs: HistoryRecord[]
  year: string
  quarter: string
  ownerSubUnit: string
  periods?: Record<string, Period>
  nowMs?: number
}): { csvContent: string; filename: string; unitCount: number } {
  const quarterLabels = ["I", "II", "III", "IV"] as const
  const csvEscape = (val: string | number) => {
    const str = String(val ?? "")
    return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
  }

  const findUnitPeriodStatus = (
    subUnit: string,
    type: HistoryType,
    periodStr: string,
  ): HistoryRecord | undefined =>
    yearDocs.find((rec) => {
      const org = resolveOrganization(rec)
      const code = org?.subUnit ?? rec.subUnit ?? rec.unit
      return code === subUnit && rec.type === type && rec.period === periodStr
    })

  const formatCellStatus = (rec?: HistoryRecord, qKey?: string) => {
    if (!rec) {
      if (qKey && periods && isPeriodClosedForOverdue(periods[`${year}-${qKey}`], nowMs)) {
        return "Tidak Terlaporkan"
      }
      return "Belum Melapor"
    }
    if (rec.unsubmittedClosed) return "Tidak Terlaporkan"
    return rec.status === "Revisi"
      ? "Perlu Revisi"
      : formatStatusLabel(rec.status)
  }

  const header = [
    "No",
    "Induk Unit",
    "Unit Pelapor",
    "Nama Resmi Unit",
    `SK ${year}`,
    "TW I",
    "TW II",
    "TW III",
    "TW IV",
    "Pengiriman Terakhir",
  ]

  const body = scopedUnits.map((u, idx) => {
    const sk = findUnitPeriodStatus(
      u.subUnit,
      "Sasaran Kinerja",
      `Tahun ${year}`,
    )
    const qDocs = quarterLabels.map((q) =>
      findUnitPeriodStatus(
        u.subUnit,
        "Laporan Triwulan",
        `Triwulan ${q} · ${year}`,
      ),
    )
    const latestSent = [sk, ...qDocs]
      .filter((x): x is HistoryRecord => Boolean(x))
      .sort(
        (a, b) =>
          parseSentAtTimestamp(b.sentAt) - parseSentAtTimestamp(a.sentAt),
      )[0]

    return [
      idx + 1,
      u.parentUnit,
      u.subUnit,
      u.name,
      formatCellStatus(sk),
      ...qDocs.map((doc, i) => formatCellStatus(doc, quarterLabels[i])),
      latestSent?.sentAt ?? "-",
    ]
  })

  const csvContent =
    "\uFEFF" +
    [header, ...body].map((row) => row.map(csvEscape).join(",")).join("\r\n")
  const scopeSlug = ownerSubUnit
    .trim()
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_|_$/g, "")
  const filename = `Ringkasan_Monitoring_SIPETRI_${scopeSlug || "Pimpinan"}_${year}_TW_${quarter}.csv`

  return { csvContent, filename, unitCount: scopedUnits.length }
}

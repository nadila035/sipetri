import type { HistoryRecord } from "../types/index.ts"
import {
  getUnitAnnualPrerequisiteState,
  recordMatchesUnitCode,
} from "./annualSources.ts"
import { formatUpdatedAtLabel } from "./drafts.ts"
import { formatStatusLabel } from "./workflow.ts"
import {
  getOrganizationNode,
  matchesScopedUnitFilter,
  parseSentAtTimestamp,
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
}: {
  monitoredSubUnits: string[]
  monitoredChildRecords: HistoryRecord[]
  year: string
  quarter: string
  ownerSubUnit?: string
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
        r.period === `Triwulan ${quarter} · ${year}`,
    )

    const annualStatus: LeaderMonitorRow["annualStatus"] =
      childAnnual.status === "approved" ||
      childAnnual.status === "waiting" ||
      childAnnual.status === "revision"
        ? childAnnual.status
        : "not-started"

    const annualBadgeText =
      annualStatus === "approved"
        ? "Sudah Sesuai"
        : annualStatus === "waiting"
          ? "Menunggu"
          : annualStatus === "revision"
            ? "Revisi"
            : "Belum Diajukan"

    const quarterLocked = annualStatus !== "approved"
    const quarterStatusRaw = quarterLocked
      ? "Terkunci"
      : childQuarterDoc?.status ?? "Belum Dikirim"

    const quarterBadgeClass: LeaderMonitorRow["quarterBadgeClass"] =
      childQuarterDoc?.status === "Disetujui"
        ? "approved"
        : childQuarterDoc?.status === "Revisi"
          ? "revision"
          : childQuarterDoc?.status === "Menunggu"
            ? "waiting"
            : "not-started"

    const quarterBadgeText = quarterLocked
      ? "Terkunci"
      : childQuarterDoc?.status
        ? formatStatusLabel(childQuarterDoc.status)
        : "Belum Dikirim"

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
        row.quarterStatusRaw !== "Belum Dikirim")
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

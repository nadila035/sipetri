import type { HistoryRecord } from "../types/index.ts"
import {
  getDescendantUnitIds,
  getDirectChildUnitIds,
  getOrganizationNode,
  reportingCoverage,
} from "./organizations.ts"

export type IndukSummaryBucket = {
  key: string
  label: string
  expected: number
  approved: number
  waiting: number
  revision: number
  submitted: number
  percent: number
}

export function computeIndukReportingSummaries({
  records,
  year,
  quarter,
  unit = "",
  leaderUnitId,
}: {
  records: HistoryRecord[]
  year: string
  quarter: string
  unit?: string
  leaderUnitId?: string
}): { summaries: IndukSummaryBucket[]; totalExpected: number } {
  const canonicalLeader = leaderUnitId
    ? getOrganizationNode(leaderUnitId)?.id ?? leaderUnitId
    : ""
  const isInstitutionWide = !canonicalLeader || canonicalLeader === "Rektor"

  if (isInstitutionWide) {
    const coverage = reportingCoverage(records, year, quarter, unit)
    const groupDefs: Array<{
      key: string
      label: string
      match: (row: (typeof coverage.rows)[number]) => boolean
    }> = [
      {
        key: "FTEN",
        label: "FTEN (Fakultas Telematika Energi)",
        match: (r) => r.subUnit === "FTEN" || r.parentUnit === "FTEN",
      },
      {
        key: "FTBE",
        label: "FTBE (Fakultas Teknologi & Bisnis Energi)",
        match: (r) => r.subUnit === "FTBE" || r.parentUnit === "FTBE",
      },
      {
        key: "FTIK",
        label: "FTIK (Fakultas Teknologi Infrastruktur)",
        match: (r) => r.subUnit === "FTIK" || r.parentUnit === "FTIK",
      },
      {
        key: "FKET",
        label: "FKET (Fakultas Ketenagalistrikan)",
        match: (r) => r.subUnit === "FKET" || r.parentUnit === "FKET",
      },
      {
        key: "SPS_SVK",
        label: "SPS & SVK (Pascasarjana & Vokasi)",
        match: (r) =>
          r.subUnit === "SPS" ||
          r.parentUnit === "SPS" ||
          r.subUnit === "SVK" ||
          r.parentUnit === "SVK",
      },
      {
        key: "WR_I",
        label: "WR I & Unit Koordinasi",
        match: (r) => r.bidangId === "WR I",
      },
      {
        key: "WR_II",
        label: "WR II & Unit Koordinasi",
        match: (r) => r.bidangId === "WR II",
      },
      {
        key: "WR_III",
        label: "WR III & Unit Koordinasi",
        match: (r) => r.bidangId === "WR III",
      },
      {
        key: "WR_IV",
        label: "WR IV & Unit Koordinasi",
        match: (r) => r.bidangId === "WR IV",
      },
      {
        key: "REKTORAT",
        label: "Rektorat, Lembaga & Pusat",
        match: () => true,
      },
    ]

    const groupedBuckets = new Map<string, typeof coverage.rows>(
      groupDefs.map((g) => [g.key, []]),
    )
    for (const row of coverage.rows) {
      const target = groupDefs.find((g) => g.match(row))
      if (target) {
        groupedBuckets.get(target.key)!.push(row)
      }
    }
    const summaries = groupDefs
      .map((g) => {
        const rows = groupedBuckets.get(g.key) ?? []
        const expected = rows.length
        const approved = rows.filter((r) => r.record?.status === "Disetujui").length
        const waiting = rows.filter((r) => r.record?.status === "Menunggu").length
        const revision = rows.filter((r) => r.record?.status === "Revisi").length
        const submitted = approved + waiting + revision
        const percent = expected ? (submitted / expected) * 100 : 0
        return {
          key: g.key,
          label: g.label,
          expected,
          approved,
          waiting,
          revision,
          submitted,
          percent,
        }
      })
      .filter((g) => g.expected > 0)

    return { summaries, totalExpected: coverage.expected }
  }

  const descendants = new Set(
    getDescendantUnitIds(canonicalLeader).map((id) => id.toLowerCase()),
  )
  const fullCoverage = reportingCoverage(records, year, quarter, canonicalLeader)
  const scopedRows = fullCoverage.rows.filter((r) =>
    descendants.has(r.subUnit.toLowerCase()),
  )

  const directChildren = getDirectChildUnitIds(canonicalLeader)
  const directGroups: Array<{
    key: string
    label: string
    memberSet: Set<string>
  }> = directChildren.map((childId) => {
    const childNode = getOrganizationNode(childId)
    const childDescendants = getDescendantUnitIds(childId)
    const label =
      childNode && childNode.name && childNode.name !== childId
        ? `${childId} (${childNode.name})`
        : childId
    return {
      key: childId,
      label,
      memberSet: new Set(
        [childId, ...childDescendants].map((id) => id.toLowerCase()),
      ),
    }
  })

  const summaries: IndukSummaryBucket[] = []
  for (const grp of directGroups) {
    const rows = scopedRows.filter((r) =>
      grp.memberSet.has(r.subUnit.toLowerCase()),
    )
    if (rows.length === 0) continue
    const expected = rows.length
    const approved = rows.filter((r) => r.record?.status === "Disetujui").length
    const waiting = rows.filter((r) => r.record?.status === "Menunggu").length
    const revision = rows.filter((r) => r.record?.status === "Revisi").length
    const submitted = approved + waiting + revision
    const percent = expected ? (submitted / expected) * 100 : 0
    summaries.push({
      key: grp.key,
      label: grp.label,
      expected,
      approved,
      waiting,
      revision,
      submitted,
      percent,
    })
  }

  return { summaries, totalExpected: scopedRows.length }
}

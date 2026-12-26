import test from "node:test"
import assert from "node:assert/strict"
import { ORGANIZATION_NODES, unitOptions, reportingUnits, resolveOrganization, matchesOrganization, parseSentAtTimestamp, reportingCoverage, getDescendantUnitIds, getUniqueUnitFilterGroups, getValidParentUnitOptions, hasSubordinateUnits, isLeaderUnit, syncDynamicOrganizationNodes } from "./src/utils/organizations.ts"
import { computeLeaderMonitoringSummary, buildLeaderMonitoringCsv } from "./src/utils/leaderMonitor.ts"

const record = (unit, overrides = {}) => ({ id: unit, unit, type: "Laporan Triwulan", period: "Triwulan I · 2026", sentAt: "11/11/2026, 10.00.00", status: "Menunggu", items: [], ...overrides })

test("getUniqueUnitFilterGroups has zero duplicates, valid parents exclude leaves, and syncDynamicOrganizationNodes maps custom units", () => {
  const groups = getUniqueUnitFilterGroups()
  const flatIds = groups.flatMap((g) => g.options.map((o) => o.value))
  assert.equal(flatIds.length, new Set(flatIds).size)
  assert.equal(flatIds.filter((id) => id === "SPI").length, 1)
  assert.equal(flatIds.filter((id) => id === "PJM").length, 1)
  assert.equal(flatIds.filter((id) => id === "Perpustakaan").length, 1)

  const flatOptions = groups.flatMap((g) => g.options)
  for (const leafLeaderId of ["SPI", "PJM", "Perpustakaan"]) {
    assert.equal(isLeaderUnit(leafLeaderId), true)
    assert.equal(hasSubordinateUnits(leafLeaderId), false)
    const opt = flatOptions.find((o) => o.value === leafLeaderId)
    assert.ok(opt)
    assert.equal(opt.label.includes("Semua Subunit"), false)
  }

  const parentIds = getValidParentUnitOptions().map((n) => n.id)
  assert.equal(parentIds.length, 20)
  assert.equal(parentIds.includes("SPI"), false)
  assert.equal(parentIds.includes("PJM"), false)
  assert.equal(parentIds.includes("Perpustakaan"), false)
  assert.equal(parentIds.includes("PMA"), true)

  try {
    syncDynamicOrganizationNodes([
      {
        username: "qa.dyn",
        displayName: "Unit Dinamis QA",
        role: "staff",
        parentUnit: "PMA",
        subUnit: "UNIT-DYN-QA",
        active: true,
      },
    ])
    assert.equal(reportingUnits.length, 81)
    assert.equal(getDescendantUnitIds("PMA").includes("UNIT-DYN-QA"), true)
    assert.equal(getDescendantUnitIds("Rektor").includes("UNIT-DYN-QA"), true)
    assert.equal(resolveOrganization(record("UNIT-DYN-QA")).parentUnit, "PMA")
  } finally {
    syncDynamicOrganizationNodes([])
    assert.equal(reportingUnits.length, 80)
  }
})

test("master contains 80 unique reporters (5 tier-1, 18 tier-2, 57 tier-3), 23 leaders, and 5 laboratories", () => {
  assert.equal(Object.keys(unitOptions).length, 23)
  assert.equal(ORGANIZATION_NODES.length, 80)
  assert.equal(reportingUnits.length, 80)
  assert.equal(new Set(reportingUnits.map(row => row.subUnit)).size, 80)
  assert.equal(ORGANIZATION_NODES.filter(n => n.tier === 1).length, 5)
  assert.equal(ORGANIZATION_NODES.filter(n => n.tier === 2).length, 18)
  assert.equal(ORGANIZATION_NODES.filter(n => n.tier === 3).length, 57)
  assert.equal(reportingUnits.filter(u => u.isLeader).length, 23)
  assert.equal(reportingUnits.filter(u => !u.isLeader).length, 57)
  assert.equal(getDescendantUnitIds("Rektor").length, 79)

  // Verify all 5 laboratories exist under their exact parents and SPS has no laboratory
  const expectedLabs = [
    ["LAB FKET", "FKET"],
    ["LAB FTBE", "FTBE"],
    ["LAB FTIK", "FTIK"],
    ["LAB FTEN", "FTEN"],
    ["LAB SVK", "SVK"],
  ]
  for (const [labId, parentId] of expectedLabs) {
    assert.equal(resolveOrganization(record(labId))?.parentUnit, parentId)
    assert.equal(getDescendantUnitIds(parentId).includes(labId), true)
    assert.equal(getDescendantUnitIds("Rektor").includes(labId), true)
  }
  assert.equal(getDescendantUnitIds("SPS").some((id) => id.startsWith("LAB")), false)

  assert.equal(resolveOrganization(record("PJM")).parentUnit, "Rektor")
  assert.equal(resolveOrganization(record("BAUM")).parentUnit, "Rektorat")
  assert.equal(resolveOrganization(record("Unknown")), undefined)
  assert.equal(matchesOrganization(record("BAUM"), "Rektorat"), true)
})

test("coverage includes missing reporters, isolates periods and excludes unknown/annual documents", () => {
  const result = reportingCoverage([record("BAUM"), record("Unknown"), record("PJM", { type: "Sasaran Kinerja" }), record("SPI", { period: "Triwulan II · 2026" }), record("FKET", { period: "Triwulan I · 2025" })], "2026", "I")
  assert.equal(result.expected, 80)
  assert.equal(result.submitted, 1)
  assert.equal(result.missing, 79)
  assert.equal(result.unmapped, 1)
  assert.equal(result.rows.find(row => row.subUnit === "SPI").record, undefined)
})

test("duplicate submissions count once, latest status wins regardless of order", () => {
  const records = [record("BAUM", { status: "Disetujui", sentAt: "10/11/2026, 10.00.00" }), record("BAUM", { status: "Revisi" }), record("BHSE", { status: "Disetujui" })]
  const result = reportingCoverage(records, "2026", "I", "Rektorat")
  assert.equal(result.expected, 5)
  assert.equal(result.submitted, 2)
  assert.equal(result.approved, 1)
  assert.equal(result.percent, 40)
  assert.equal(result.rows.find(row => row.subUnit === "BAUM").record.status, "Revisi")
  assert.equal(reportingCoverage(records, "2026", "I", "BHSE").expected, 1)
})

test("explicit identity must be valid, unknown selector cannot inflate coverage", () => {
  assert.equal(resolveOrganization(record("BAUM", { parentUnit: "PKA", subUnit: "BAUM" })), undefined)
  assert.equal(reportingCoverage([], "2026", "I", "Unknown").percent, 0)
})

test("parseSentAtTimestamp normalizes numeric and Indonesian month formats for coverage and sorting", () => {
  const march = parseSentAtTimestamp("28 Maret 2025, 09:05")
  const june = parseSentAtTimestamp("18 Juni 2025, 10:24")
  const julyNumeric = parseSentAtTimestamp("05/07/2025, 14.30.00")
  assert.ok(march > 0 && june > march && julyNumeric > june)
  assert.equal(parseSentAtTimestamp("belum valid"), 0)

  const mixed = reportingCoverage(
    [
      record("BPK", { status: "Revisi", sentAt: "18 Juni 2025, 10:24" }),
      record("BPK", { status: "Disetujui", sentAt: "05/07/2025, 14.30.00" }),
    ],
    "2026",
    "I",
    "PRP",
  )
  assert.equal(mixed.rows.find((row) => row.subUnit === "BPK").record.status, "Disetujui")
})

test("leader monitoring summary scopes Rektor to all 80 units (79 subordinates) and Dekan/WR to subordinate units only", () => {
  const ftenSubs = getDescendantUnitIds("FTEN")
  const wr1Subs = getDescendantUnitIds("WR I")
  const rektorSubs = getDescendantUnitIds("Rektor")
  assert.equal(rektorSubs.length, 79)
  assert.equal(ftenSubs.length, 4)
  const records = [
    record("FTEN", { id: "rec-ften-tw", status: "Disetujui", period: "Triwulan IV · 2026" }),
    record("PRODI S1-TI", { id: "rec-ti-sk", type: "Sasaran Kinerja", status: "Menunggu", period: "Tahun 2026" }),
    record("PRODI S1-TI", { id: "rec-ti-tw", status: "Disetujui", period: "Triwulan IV · 2026" }),
    record("PRODI S1-SI", { id: "rec-si-draft", status: "Draf", period: "Triwulan IV · 2026" }),
    record("BAUM", { id: "rec-baum-rev", status: "Revisi", period: "Triwulan IV · 2026" }),
  ]

  const rektorSummary = computeLeaderMonitoringSummary({
    records,
    periods: {},
    year: "2026",
    quarter: "IV",
    ownerSubUnit: "Rektor",
    monitoredSubUnits: rektorSubs,
  })
  assert.equal(rektorSummary.isInstitutionWide, true)
  assert.equal(rektorSummary.coverage.expected, 80)
  assert.equal(rektorSummary.coverage.submitted, 3)
  assert.equal(rektorSummary.waitingCount, 1)
  assert.equal(rektorSummary.approvedCount, 2)
  assert.equal(rektorSummary.revisionCount, 1)

  const ftenSummary = computeLeaderMonitoringSummary({
    records,
    periods: {},
    year: "2026",
    quarter: "IV",
    ownerSubUnit: "FTEN",
    monitoredSubUnits: ftenSubs,
  })
  assert.equal(ftenSummary.isInstitutionWide, false)
  assert.equal(ftenSummary.coverage.expected, ftenSubs.length)
  assert.equal(ftenSummary.coverage.submitted, 1)
  assert.equal(ftenSummary.waitingCount, 1)
  assert.equal(ftenSummary.approvedCount, 1)
  assert.equal(ftenSummary.revisionCount, 0)

  const wr1Summary = computeLeaderMonitoringSummary({
    records,
    periods: {},
    year: "2026",
    quarter: "IV",
    ownerSubUnit: "WR I",
    monitoredSubUnits: wr1Subs,
  })
  assert.equal(wr1Summary.isInstitutionWide, false)
  assert.equal(wr1Summary.coverage.expected, wr1Subs.length)
  assert.equal(wr1Summary.coverage.submitted, 0)

  const csv = buildLeaderMonitoringCsv({
    scopedUnits: ftenSummary.scopedUnits,
    yearDocs: ftenSummary.yearDocs,
    year: "2026",
    quarter: "IV",
    ownerSubUnit: "FTEN",
  })
  assert.equal(csv.unitCount, ftenSubs.length)
  assert.match(csv.filename, /^Ringkasan_Monitoring_SIPETRI_FTEN_2026_TW_IV\.csv$/)
  assert.ok(csv.csvContent.includes("PRODI S1-TI"))
  assert.ok(!csv.csvContent.includes("BAUM"))
})

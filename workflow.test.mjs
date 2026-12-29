import test from "node:test"

import assert from "node:assert/strict"

import {
  canSubmit,
  deadlineCutoff,
  startCutoff,
  getPeriodState,
  isPeriodClosedForOverdue,
  addDaysToDateString,
  resolveRecordPeriodKey,
  formatPeriodCardStatusNote,
  formatPeriodStatusTag,
  formatDeadlineSummary,
  formatStatusLabel,
  getDeadlineCardModel,
  canReview,
  resolveActivePeriodAfterChange,
  preserveOriginalPeriodDates,
  resolveEffectiveOriginalDeadline,
} from "./src/utils/workflow.ts"

import {
  reviseRecord,
  undoRecordValidation,
  validateRevisionEdits,
} from "./src/utils/revision.ts"

import {
  buildCommandPaletteItems,
  filterCommandPaletteItems,
} from "./src/utils/commandPalette.ts"

import {
  buildSasaranKinerjaItems,
  buildTriwulanItems,
  createEmptyTriwulanSasaran,
  extractFlatSasaranRows,
  formatStageWithTargetTime,
  rebuildCriteriaFromFlatRows,
  splitStageTargetTime,
} from "./src/utils/drafts.ts"

import {
  buildSasaranDocumentCode,
  buildTriwulanDocumentCode,
  buildTriwulanNotesText,
  computeTableMergeSpans,
  formatDisplayDocumentCode,
  getSasaranKinerjaDisplayRows,
  getTriwulanDisplayRows,
  isAnnualClosingQuarter,
  resolveCompletionLabel,
  resolveEffectiveTriwulanLateStatus,
  stripLegacyTriwulanNote,
} from "./src/utils/format.ts"

import {
  applyRowReviewNotesToItems,
  formatReviewItemLocation,
  formatReviewRowLocation,
  getReviewPrograms,
  getReviewRowTargets,
  getSasaranKinerjaReviewCriteria,
} from "./src/utils/review.ts"

import {
  collectEvidenceArchiveByStatus,
  collectOfficialArchiveRecords,
  collectVerifiedEvidenceArchive,
  isOfficialArchivedRecord,
  summarizeEvidenceArchiveCounts,
  summarizeEvidenceCountsByStatus,
} from "./src/utils/archive.ts"
import {
  buildAdminRecapPdfHtml,
  buildPrintablePdfHtml,
  resolveUnitSuperiorLabel,
} from "./src/utils/exportPdf.ts"
import {
  clearUnvalidatedClosedRecords,
  closeOtherQuarterFlags,
  finalizeClosedQuarterRecords,
  stripLegacyPendingUnsubmittedRecords,
  validateQuarterOpenRequest,
} from "./src/utils/periodRules.ts"
import { computeIndukReportingSummaries } from "./src/utils/indukReporting.ts"
import {
  buildProgramAchievementBars,
  computeQuarterCapaianPercent,
  computeUnitQuarterAchievement,
  normalizeCompactSsCode,
  resolveLatestOpenedQuarter,
} from "./src/utils/dashboardMetrics.ts"

import {
  annualSources,
  collectPriorQuarterTimeline,
  computeLateStatus,
  getUnitAnnualPrerequisiteState,
  importAnnualSources,
  sourceKey,
  syncTriwulanFromApprovedAnnual,
} from "./src/utils/annualSources.ts"

import {
  checkEvidenceLink,
  describePercentValidationError,
  isValidEvidenceLink,
  needsObstacleFollowUp,
  normalizePercentString,
  parsePercentValue,
  sanitizePercentInput,
} from "./src/utils/triwulanInput.ts"
import {
  aggregateQuarterRealCondition,
  deriveTargetRealStatus,
  formatQuarterStepCondition,
  summarizeQuarterRealCondition,
} from "./src/utils/statusRules.ts"
import { mergeReportingStates } from "./server/stateMerge.ts"
import {
  isNotificationReadForUnit,
  markStoredNotificationsRead,
  acknowledgeStoredNotifications,
  collectRecipientNotifications,
  createAppNotification,
} from "./src/utils/notifications.ts"
import {
  menuToUrlPath,
  parseWorkspaceLocation,
} from "./src/utils/routes.ts"

import {
  DEFAULT_STRATEGIC_GOALS,
  OFFICIAL_STRATEGIC_GOAL_IDS,
  addMasterStrategicGoal,
  areSasaranNotesConflicting,
  formatStrategicGoalCode,
  formatStrategicGoalCodeDisplay,
  formatStrategicGoalDropdownLabel,
  normalizeStrategicGoalMatchKey,
  propagateStrategicGoalRename,
  removeMasterStrategicGoal,
  resolveStrategicGoalByCodeOrAlias,
  updateMasterStrategicGoal,
} from "./src/utils/strategicGoals.ts"
import {
  applyReportingStatePatch,
  computeReportingStatePatch,
  isEmptyReportingStatePatch,
} from "./src/utils/statePatch.ts"

import {
  collectLateTriwulanItems,
  computeMonitoringSummaryCounts,
  computeOverallCompletionSummary,
  filterLateMonitoringEntries,
  isQuarterClosedForUnsubmittedTrigger,
} from "./src/utils/lateMonitoring.ts"
import { parseSentAtTimestamp } from "./src/utils/organizations.ts"

import fs from "node:fs"
import path from "node:path"

import {
  SOP_ADMIN_DOC,
  SOP_STAFF_DOC,
  filterSopChapters,
  getAllowedWorkspaceSopRoles,
  getSopSpec,
} from "./src/data/sopContent.ts"

import {
  buildMasterWorkbookBytes,
  buildSingleRecordWorkbookBytes,
  buildUnitPackageZipBytes,
} from "./src/utils/exportExcel.ts"

import {
  authenticateCredentials,
  canEditRecordForSession,
  filterVisibleRecordsForSession,
  getSessionRoleSubtitle,
  getUserInitials,
  listLeaderAccounts,
  listStaffUnitAccounts,
} from "./src/utils/auth.ts"
import {
  getGroupedMonitoredUnitOptions,
  matchesScopedUnitFilter,
} from "./src/utils/organizations.ts"
import {
  buildLeaderMonitorRows,
  filterLeaderMonitorRows,
} from "./src/utils/leaderMonitor.ts"

const annual = {
  id: "annual",
  type: "Sasaran Kinerja",
  period: "Tahun 2025",
  unit: "Unit",
  status: "Menunggu",
  sentAt: "snapshot",
  criteriaData: [
    {
      id: "c",
      strategy: {
        id: "s",
        programs: [
          {
            id: "p",
            name: "Program",
            targets: [
              {
                id: "t",
                target: "Target",
                monthStart: "2025-01",
                notes: "annual note",
              },
            ],
          },
        ],
      },
    },
  ],
}

test("annual import matches exact year and unit without approval requirement", () => {
  assert.equal(annualSources([annual], "2025", "Unit").length, 1)

  assert.equal(annualSources([annual], "2026", "Unit").length, 0)

  assert.equal(annualSources([annual], "2025", "Other").length, 0)

  assert.equal(
    annualSources([{ ...annual, criteriaData: undefined }], "2025", "Unit")
      .length,
    0,
  )
})

test("reimport preserves realization evidence notes and immutable snapshot across reload", () => {
  const sources = annualSources([annual], "2025", "Unit")

  const first = importAnnualSources([], sources, "2025", "Unit")

  Object.assign(first[0].sasaranList[0], {
    realization: "done",
    evidence: "https://example.com",
    notes: "quarter note",
  })

  const reloaded = JSON.parse(JSON.stringify(first))

  const next = importAnnualSources(
    reloaded,
    [...sources, ...sources],
    "2025",
    "Unit",
  )

  assert.deepEqual(next, first)

  sources[0].target = "changed annual"

  assert.equal(next[0].sasaranList[0].annualSource.target, "Target")

  assert.deepEqual(importAnnualSources([], sources, "2026", "Unit"), [])

  assert.deepEqual(importAnnualSources([], sources, "2025", "Other"), [])
})

test("distinct annual documents remain explicit sources; legacy rows preserved", () => {
  const sources = annualSources(
    [annual, { ...annual, id: "annual-2" }],
    "2025",
    "Unit",
  )

  assert.notEqual(sourceKey(sources[0]), sourceKey(sources[1]))

  const legacy = [
    {
      id: "legacy",
      program: "Manual",
      sasaranList: [
        { id: "manual", target: "Manual", realization: "existing" },
      ],
    },
  ]

  assert.deepEqual(
    importAnnualSources(legacy, sources, "2025", "Unit")[0],
    legacy[0],
  )
})

test("quarter revision retains annual snapshot", () => {
  const programs = importAnnualSources(
    [],
    annualSources([annual], "2025", "Unit"),
    "2025",
    "Unit",
  )

  const result = reviseRecord(
    { status: "Revisi", items: [], triwulanPrograms: programs },
    {},
  )

  assert.deepEqual(
    result.triwulanPrograms[0].sasaranList[0].annualSource,
    programs[0].sasaranList[0].annualSource,
  )
})

const period = { deadline: "2026-10-30", open: true }

const cutoff = Date.parse("2026-10-30T16:59:59.999Z")

for (const [name, time, allowed] of [
  ["before", cutoff - 1, true],
  ["exact", cutoff, true],
  ["after", cutoff + 1, false],
]) {
  test(`Jakarta cutoff ${name}`, () =>
    assert.equal(canSubmit(period, time), allowed))
}

test("timezone explicit", () =>
  assert.equal(deadlineCutoff(period.deadline), cutoff))

test("closed before deadline", () =>
  assert.equal(canSubmit({ ...period, open: false }, cutoff - 1), false))

test("reopen before deadline", () =>
  assert.equal(canSubmit(period, cutoff - 1), true))

test("reopen does not extend deadline", () =>
  assert.equal(canSubmit(period, cutoff + 1), false))

test("closed or expired period also locks resubmission under Option A until extended", () => {
  assert.equal(canSubmit({ ...period, open: false }, cutoff - 1), false)
  assert.equal(canSubmit(period, cutoff + 1), false)
  assert.equal(
    resolveRecordPeriodKey({
      type: "Laporan Triwulan",
      period: "Triwulan III · 2026",
    }),
    "2026-III",
  )
  assert.equal(
    resolveRecordPeriodKey({
      type: "Sasaran Kinerja",
      period: "Tahun 2026",
    }),
    "2026-annual",
  )
})

test("unconfigured period defaults locked until Admin opens it", () => {
  assert.equal(canSubmit(), false)
  assert.equal(getPeriodState().status, "unscheduled")
  assert.equal(formatPeriodStatusTag(getPeriodState().status), "Belum Dibuka")
})

test("empty deadline allows open period when Admin opens freely", () => {
  assert.equal(canSubmit({ deadline: "", open: true }), true)
  assert.equal(getPeriodState({ deadline: "", open: true }).status, "open")
  assert.equal(
    formatPeriodStatusTag(getPeriodState({ deadline: "", open: true }).status),
    "Dibuka",
  )
})

for (const deadline of ["2026-02-30", "invalid", "2026-13-01"])
  test(`invalid date fails closed: ${deadline}`, () =>
    assert.equal(canSubmit({ deadline, open: true }), false))

for (const status of ["Revisi", "Disetujui"])
  test(`cannot review ${status}`, () =>
    assert.equal(canReview(status, "Disetujui", {}), false))

test("approval of pending record", () =>
  assert.equal(canReview("Menunggu", "Disetujui", {}), true))

test("revision needs nonblank notes", () => {
  assert.equal(canReview("Menunggu", "Revisi", { 0: " " }), false)

  assert.equal(canReview("Menunggu", "Revisi", { 0: "Perbaiki" }), true)
})

test("revision resubmits and clears flags while preserving review history", () => {
  const record = {
    status: "Revisi",
    items: [
      { label: "Sasaran", value: "lama", note: "ubah", needsRevision: true },
    ],
    reviews: [{ id: "prior" }],
  }

  const updated = reviseRecord(record, { 0: "baru" })

  assert.equal(updated.status, "Menunggu")

  assert.equal(updated.items[0].value, "baru")

  assert.equal(updated.items[0].needsRevision, false)

  assert.equal(updated.reviews.length, 2)

  assert.equal(record.items[0].value, "lama")
})

for (const status of ["Menunggu", "Disetujui"])
  test(`revision cannot modify ${status}`, () => {
    const record = { status, items: [] }

    assert.equal(reviseRecord(record, {}), record)
  })

test("startDate and deadline window blocks before startDate and allows inside range", () => {
  const windowed = {
    startDate: "2026-03-25",
    deadline: "2026-04-14",
    open: true,
  }
  const startMs = Date.parse("2026-03-24T17:00:00.000Z")
  const endMs = Date.parse("2026-04-14T16:59:59.999Z")

  assert.equal(startCutoff("2026-03-25"), startMs)
  assert.equal(canSubmit(windowed, startMs - 1), false)
  assert.equal(getPeriodState(windowed, startMs - 1).status, "upcoming")

  assert.equal(canSubmit(windowed, startMs), true)
  assert.equal(getPeriodState(windowed, startMs).status, "open")

  assert.equal(canSubmit(windowed, endMs), true)
  assert.equal(canSubmit(windowed, endMs + 1), false)
  assert.equal(getPeriodState(windowed, endMs + 1).status, "expired")
})

test("invalid startDate or inverted range fails closed", () => {
  assert.equal(
    canSubmit({ startDate: "2026-02-30", deadline: "2026-04-14", open: true }),
    false,
  )
  assert.equal(
    getPeriodState({
      startDate: "2026-05-01",
      deadline: "2026-04-14",
      open: true,
    }).status,
    "invalid",
  )
  assert.equal(
    canSubmit({
      startDate: "2026-05-01",
      deadline: "2026-04-14",
      open: true,
    }),
    false,
  )
})

test("extending deadline adds days accurately and unlocks expired period", () => {
  const extendedDeadline = addDaysToDateString("2026-10-30", 7)
  assert.equal(extendedDeadline, "2026-11-06")
  const afterOldCutoff = Date.parse("2026-10-30T17:00:00.000Z")
  assert.equal(canSubmit({ deadline: "2026-10-30", open: true }, afterOldCutoff), false)
  assert.equal(canSubmit({ deadline: extendedDeadline, open: true }, afterOldCutoff), true)
})

test("formatStageWithTargetTime and splitStageTargetTime roundtrip cleanly", () => {
  const formatted = formatStageWithTargetTime(
    "Penyusunan draf pedoman",
    "Minggu ke-2 Mei 2026",
  )
  assert.equal(
    formatted,
    "Penyusunan draf pedoman\nWaktu Pelaksanaan: Minggu ke-2 Mei 2026",
  )
  assert.deepEqual(splitStageTargetTime(formatted), {
    stage: "Penyusunan draf pedoman",
    stageTargetTime: "Minggu ke-2 Mei 2026",
  })
  assert.deepEqual(
    splitStageTargetTime("Tahap lama\nTarget/Waktu Selesai: Juni 2026"),
    { stage: "Tahap lama", stageTargetTime: "Juni 2026" },
  )
  assert.deepEqual(splitStageTargetTime("Tanpa keterangan target"), {
    stage: "Tanpa keterangan target",
    stageTargetTime: "",
  })
})

test("reviseRecord updates Tahap Pelaksanaan without duplicating target time label", () => {
  const sasaran = {
    ...createEmptyTriwulanSasaran(),
    strategicGoal: "SS-01",
    target: "Sasaran 1",
    monthStart: "2026-04",
    monthEnd: "2026-06",
    stage: "Tahap awal",
    stageTargetTime: "Mei 2026",
    realization: "Berjalan",
    percentage: "100",
  }
  const programs = [
    {
      id: "p-1",
      strategicGoal: "SS-01",
      program: "Program 1",
      sasaranList: [sasaran],
    },
  ]
  const items = buildTriwulanItems(programs).map((item, idx) =>
    idx === 4 ? { ...item, needsRevision: true, note: "Lengkapi uraian" } : item,
  )
  const record = {
    id: "LTR-2026-II-1",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan II",
    period: "Triwulan II · 2026",
    unit: "BKU",
    sentAt: "10 Juli 2026",
    status: "Revisi",
    progress: 100,
    items,
    triwulanPrograms: programs,
    reviews: [],
  }

  const revisedValue = formatStageWithTargetTime(
    "Tahap awal sudah diperbarui",
    "Akhir Mei 2026",
  )
  const updated = reviseRecord(record, { 4: revisedValue })

  assert.equal(updated.status, "Menunggu")
  assert.equal(updated.items[4].value, revisedValue)
  assert.equal(
    updated.triwulanPrograms[0].sasaranList[0].stage,
    "Tahap awal sudah diperbarui",
  )
  assert.equal(
    updated.triwulanPrograms[0].sasaranList[0].stageTargetTime,
    "Akhir Mei 2026",
  )
})

test("getDeadlineCardModel formats active countdown, open-ended, upcoming, expired, and closed states", () => {
  const june18Midday = Date.parse("2025-06-18T05:00:00.000Z")
  const openWithDeadline = getDeadlineCardModel(
    { startDate: "2025-06-01", deadline: "2025-06-30", open: true },
    june18Midday,
  )
  assert.equal(openWithDeadline.title, "Batas pengumpulan")
  assert.equal(openWithDeadline.headline, "30 Juni 2025")
  assert.equal(openWithDeadline.countdownHighlight, "12")
  assert.equal(openWithDeadline.countdownSuffix, "hari lagi")
  assert.equal(openWithDeadline.progressPercent, 58)
  assert.equal(openWithDeadline.tone, "open")

  const openUnlimited = getDeadlineCardModel(
    { startDate: "", deadline: "", open: true },
    june18Midday,
  )
  assert.equal(openUnlimited.headline, "Belum Dijadwalkan")
  assert.equal(openUnlimited.progressPercent, 0)

  const upcoming = getDeadlineCardModel(
    { startDate: "2025-06-25", deadline: "2025-07-10", open: true },
    june18Midday,
  )
  assert.equal(upcoming.headline, "10 Juli 2025")
  assert.equal(upcoming.countdownHighlight, "7")
  assert.equal(upcoming.countdownSuffix, "hari lagi dibuka")
  assert.equal(upcoming.progressPercent, 0)

  const expired = getDeadlineCardModel(
    { startDate: "2025-05-01", deadline: "2025-06-15", open: true },
    june18Midday,
  )
  assert.equal(expired.headline, "15 Juni 2025")
  assert.equal(expired.countdownHighlight, "3")
  assert.equal(expired.countdownSuffix, "hari lewat tenggat")
  assert.equal(expired.tone, "expired")

  const closed = getDeadlineCardModel(
    { startDate: "", deadline: "2025-06-30", open: false },
    june18Midday,
  )
  assert.equal(closed.headline, "30 Juni 2025")
  assert.equal(closed.countdownSuffix, "Pengiriman ditutup")
  assert.equal(closed.progressPercent, 0)
})

test("formatDeadlineSummary keeps concise deadline-only labels across states", () => {
  const midNov2026 = Date.parse("2026-11-20T05:00:00.000Z")
  const lateNov2026 = Date.parse("2026-11-28T05:00:00.000Z")
  assert.equal(
    formatDeadlineSummary(
      {
        startDate: "2026-11-01",
        deadline: "2026-11-27",
        open: true,
      },
      midNov2026,
    ),
    "27 November 2026",
  )
  assert.equal(
    formatDeadlineSummary(
      {
        startDate: "2026-11-01",
        deadline: "2026-11-27",
        open: true,
      },
      lateNov2026,
    ),
    "27 November 2026 (Terkunci)",
  )
  assert.equal(
    formatDeadlineSummary(
      {
        startDate: "2026-01-01",
        deadline: "2026-01-31",
        open: false,
      },
      midNov2026,
    ),
    "31 Januari 2026 (Terkunci)",
  )
  assert.equal(
    formatDeadlineSummary(
      { startDate: "", deadline: "", open: true },
      midNov2026,
    ),
    "Belum Dijadwalkan",
  )
  assert.equal(
    formatDeadlineSummary(
      { startDate: "", deadline: "", open: false },
      midNov2026,
    ),
    "Belum Dijadwalkan",
  )
})

test("getReviewPrograms groups multi-sasaran 13-column Laporan Triwulan programs cleanly", () => {
  const sas1 = createEmptyTriwulanSasaran("sas-1")
  sas1.strategicGoal = "SS06 (6a) - Good University Governance"
  sas1.target = "Sasaran Pertama"
  sas1.percentage = "80"
  const sas2 = createEmptyTriwulanSasaran("sas-2")
  sas2.strategicGoal = "SS06 (6a) - Good University Governance"
  sas2.target = "Sasaran Kedua"
  sas2.percentage = "95"
  const sas3 = createEmptyTriwulanSasaran("sas-3")
  sas3.strategicGoal = "SS07 (6b) - Independence & Sustainable"
  sas3.target = "Sasaran Ketiga"

  const triwulanPrograms = [
    {
      id: "prog-1",
      strategicGoal: "SS06 (6a) - Good University Governance",
      program: "Digitalisasi Layanan",
      sasaranList: [sas1, sas2],
    },
    {
      id: "prog-2",
      strategicGoal: "SS07 (6b) - Independence & Sustainable",
      program: "Penguatan Kemandirian Sumber Daya",
      sasaranList: [sas3],
    },
  ]

  const record = {
    id: "LTR-TEST-MULTI",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan III",
    period: "Triwulan III · 2026",
    unit: "BPK",
    sentAt: "10 Oktober 2026",
    status: "Menunggu",
    progress: 100,
    triwulanPrograms,
    items: buildTriwulanItems(triwulanPrograms),
  }

  const reviewed = getReviewPrograms(record)
  assert.equal(reviewed.length, 2)
  assert.equal(reviewed[0].name, "Digitalisasi Layanan")
  assert.deepEqual(reviewed[0].programItemIndexes, [0, 1])
  assert.equal(reviewed[0].sasaranList.length, 2)
  assert.equal(reviewed[0].sasaranList[0].label, "Sasaran Pertama")
  assert.equal(reviewed[0].sasaranList[0].itemIndexes.length, 10)
  assert.equal(reviewed[0].sasaranList[0].itemIndexes[0], 2)
  assert.equal(reviewed[0].sasaranList[1].label, "Sasaran Kedua")
  assert.equal(reviewed[0].sasaranList[1].itemIndexes.length, 10)
  assert.equal(reviewed[0].sasaranList[1].itemIndexes[0], 14)
  assert.equal(
    formatReviewItemLocation(record, reviewed, 18),
    "Program 1 · Sasaran 2 · Realisasi (%)",
  )
  assert.equal(
    formatReviewItemLocation(record, reviewed, 1),
    "Program 1 · Program Kerja",
  )

  const legacyRecord = {
    ...record,
    triwulanPrograms: undefined,
  }
  const fallbackReviewed = getReviewPrograms(legacyRecord)
  assert.equal(fallbackReviewed.length, 2)
  assert.equal(fallbackReviewed[0].sasaranList.length, 2)
  assert.equal(fallbackReviewed[1].sasaranList.length, 1)
})

test("getReviewPrograms groups multi-sasaran 6-column Sasaran Kinerja programs cleanly", () => {
  const criteriaData = [
    {
      id: "crit-1",
      name: "Digitalisasi Tata Kelola",
      strategy: {
        id: "strat-1",
        name: "Digitalisasi Tata Kelola",
        programs: [],
      },
      strategies: [
        {
          id: "strat-1",
          name: "Digitalisasi Tata Kelola",
          programs: [
            {
              id: "prog-1",
              name: "Pengembangan Sistem",
              targets: [],
              sasaranList: [
                {
                  id: "s-1",
                  sasaran: "Modul verifikasi aktif",
                  bulan_mulai: "2026-01",
                  bulan_selesai: "2026-06",
                  keterangan: "Tahap 1",
                },
                {
                  id: "s-2",
                  sasaran: "Modul arsip aktif",
                  bulan_mulai: "2026-07",
                  bulan_selesai: "2026-12",
                  keterangan: "Tahap 2",
                },
              ],
            },
          ],
        },
      ],
    },
  ]

  const record = {
    id: "SK-TEST-MULTI",
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja Tahun 2026",
    period: "Tahun 2026",
    unit: "BPK",
    sentAt: "10 Januari 2026",
    status: "Menunggu",
    progress: 100,
    criteriaData,
    items: buildSasaranKinerjaItems(criteriaData),
  }

  const reviewed = getReviewPrograms(record)
  assert.equal(reviewed.length, 1)
  assert.deepEqual(reviewed[0].programItemIndexes, [0, 1])
  assert.equal(reviewed[0].sasaranList.length, 2)
  assert.deepEqual(reviewed[0].sasaranList[0].itemIndexes, [2, 3, 4])
  assert.deepEqual(reviewed[0].sasaranList[1].itemIndexes, [5, 6, 7])
  assert.equal(
    formatReviewItemLocation(record, reviewed, 5),
    "Program 1 · Sasaran 2 · Sasaran Kinerja",
  )
})

test("reviseRecord preserves edited Program Kerja name on multi-sasaran Laporan Triwulan", () => {
  const sas1 = createEmptyTriwulanSasaran("sas-1")
  sas1.strategicGoal = "SS-01"
  sas1.target = "Target 1"
  const sas2 = createEmptyTriwulanSasaran("sas-2")
  sas2.strategicGoal = "SS-01"
  sas2.target = "Target 2"
  const programs = [
    {
      id: "prog-1",
      strategicGoal: "SS-01",
      program: "Program Lama",
      sasaranList: [sas1, sas2],
    },
  ]
  const record = {
    id: "LTR-REV-MULTI",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan I",
    period: "Triwulan I · 2026",
    unit: "BPK",
    sentAt: "10 April 2026",
    status: "Revisi",
    progress: 100,
    items: buildTriwulanItems(programs),
    triwulanPrograms: programs,
    reviews: [],
  }

  const updated = reviseRecord(record, { 1: "Program Baru" })
  assert.equal(updated.triwulanPrograms[0].program, "Program Baru")
})

test("getSasaranKinerjaReviewCriteria maps structured 6-column multi-sasaran and fallback rows to exact item indexes", () => {
  const criteriaData = [
    {
      id: "crit-1",
      name: "Strategi A",
      strategy: { id: "s1", name: "Strategi A", programs: [] },
      strategies: [
        {
          id: "s1",
          name: "Strategi A",
          programs: [
            {
              id: "p1",
              name: "Program A",
              targets: [],
              sasaranList: [
                {
                  id: "t1",
                  sasaran: "Sasaran 1",
                  bulan_mulai: "2026-01",
                  bulan_selesai: "2026-06",
                  keterangan: "Ket 1",
                },
                {
                  id: "t2",
                  sasaran: "Sasaran 2",
                  bulan_mulai: "2026-07",
                  bulan_selesai: "2026-12",
                  keterangan: "Ket 2",
                },
              ],
            },
          ],
        },
      ],
    },
  ]

  const record = {
    id: "SK-CRIT-MULTI",
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja Tahun 2026",
    period: "Tahun 2026",
    unit: "BPK",
    sentAt: "10 Januari 2026",
    status: "Menunggu",
    progress: 100,
    criteriaData,
    items: buildSasaranKinerjaItems(criteriaData),
  }

  const structured = getSasaranKinerjaReviewCriteria(record)
  assert.equal(structured.length, 1)
  assert.equal(structured[0].critItemIdx, -1)
  assert.equal(structured[0].stratSlots[0].stratItemIdx, 0)
  assert.equal(structured[0].stratSlots[0].programSlots[0].progItemIdx, 1)
  assert.equal(
    structured[0].stratSlots[0].programSlots[0].sasaranSlots.length,
    2,
  )
  assert.equal(
    structured[0].stratSlots[0].programSlots[0].sasaranSlots[0].sasaranItemIdx,
    2,
  )
  assert.equal(
    structured[0].stratSlots[0].programSlots[0].sasaranSlots[1].sasaranItemIdx,
    5,
  )

  const legacy = getSasaranKinerjaReviewCriteria({
    ...record,
    criteriaData: undefined,
  })
  assert.equal(legacy.length, 1)
  assert.equal(legacy[0].stratSlots[0].programSlots[0].sasaranSlots.length, 2)
  assert.equal(
    legacy[0].stratSlots[0].programSlots[0].sasaranSlots[1].keteranganItemIdx,
    7,
  )
})

test("SOP role isolation, chapter structure, and keyword search work accurately", () => {
  assert.deepEqual(getAllowedWorkspaceSopRoles("staff"), ["staff"])
  assert.deepEqual(getAllowedWorkspaceSopRoles("admin"), ["admin"])

  assert.equal(getSopSpec("staff").chapters.length, 5)
  assert.equal(getSopSpec("admin").chapters.length, 6)

  for (const doc of [SOP_STAFF_DOC, SOP_ADMIN_DOC]) {
    const serialized = JSON.stringify(doc)
    assert.equal(serialized.includes("\u2014"), false)
    for (const ch of doc.chapters) {
      assert.ok(ch.purpose.length > 10)
      assert.ok(ch.steps.length >= 2)
      assert.ok(ch.mandatoryRules.length >= 1)
      assert.ok(ch.quickFixes.length >= 1)
    }
  }

  const staffUnder100 = filterSopChapters(SOP_STAFF_DOC.chapters, "100%")
  assert.ok(
    staffUnder100.some((ch) => ch.id === "staf-bab-3-laporan-triwulan"),
  )

  const staffStatusTable = SOP_STAFF_DOC.chapters.find(
    (ch) => ch.id === "staf-bab-4-riwayat-revisi-unduh",
  )
  assert.deepEqual(
    staffStatusTable?.statusTable?.map((r) => r.status),
    ["Draf", "Menunggu", "Revisi", "Sudah Dilaporkan"],
  )

  const adminExports = SOP_ADMIN_DOC.chapters.find(
    (ch) => ch.id === "admin-bab-5-arsip-rekap-master",
  )
  assert.deepEqual(
    adminExports?.exportTable?.map((r) => r.extension),
    [".pdf", ".xlsx", ".zip", ".xlsx"],
  )
  assert.equal(
    filterSopChapters(SOP_ADMIN_DOC.chapters, "kata-kunci-tidak-ada").length,
    0,
  )
})

test("Master Recap .xlsx and Unit Package .zip builders produce valid PKZIP containers", () => {
  const sampleRecords = [
    {
      id: "SK-2026-FKET",
      type: "Sasaran Kinerja",
      title: "Sasaran Kinerja Tahun 2026",
      period: "Tahun 2026",
      unit: "FKET",
      parentUnit: "FKET",
      subUnit: "FKET",
      sentAt: "10/01/2026, 09.00.00",
      status: "Disetujui",
      progress: 100,
      items: [],
      criteriaData: [
        {
          id: "c1",
          name: "Pendidikan",
          strategy: {
            id: "s1",
            name: "Mutu Prodi",
            programs: [
              {
                id: "p1",
                name: "Akreditasi",
                targets: [
                  {
                    id: "t1",
                    target: "Unggul",
                    monthStart: "2026-01",
                    monthEnd: "2026-06",
                    notes: "-",
                  },
                ],
              },
            ],
          },
        },
      ],
    },
    {
      id: "LTR-2026-I-BPK",
      type: "Laporan Triwulan",
      title: "Laporan Realisasi Triwulan I",
      period: "Triwulan I · 2026",
      unit: "BPK",
      parentUnit: "PRP",
      subUnit: "BPK",
      sentAt: "05/04/2026, 14.30.00",
      status: "Disetujui",
      progress: 100,
      items: [],
      triwulanPrograms: [
        {
          id: "tp1",
          program: "Evaluasi Anggaran",
          sasaranList: [
            {
              ...createEmptyTriwulanSasaran("ts1"),
              target: "Monitoring RKA",
              monthStart: "2026-01",
              monthEnd: "2026-03",
              stage: "Kompilasi",
              realization: "80% unit terkumpul",
              percentage: "80",
              obstacle: "2 unit belum lengkap",
              solution: "Pendampingan teknis",
              solutionTime: "2026-04-15",
              evidence: "https://drive.google.com/example",
            },
          ],
        },
      ],
    },
    {
      id: "LTR-2026-I-BPTI-WAIT",
      type: "Laporan Triwulan",
      title: "Laporan Realisasi Triwulan I",
      period: "Triwulan I · 2026",
      unit: "BPTI",
      parentUnit: "PMA",
      subUnit: "BPTI",
      sentAt: "06/04/2026, 10.00.00",
      status: "Menunggu",
      progress: 100,
      items: [],
      triwulanPrograms: [],
    },
    {
      id: "LTR-2026-I-BAA-REV",
      type: "Laporan Triwulan",
      title: "Laporan Realisasi Triwulan I",
      period: "Triwulan I · 2026",
      unit: "BAA",
      parentUnit: "WR I",
      subUnit: "BAA",
      sentAt: "06/04/2026, 11.00.00",
      status: "Revisi",
      progress: 80,
      items: [],
      triwulanPrograms: [],
    },
    {
      id: "DRAF-SK-2026-BAUM",
      type: "Sasaran Kinerja",
      title: "Sasaran Kinerja 2026",
      period: "Tahun 2026",
      unit: "BAUM",
      parentUnit: "REKTORAT",
      subUnit: "BAUM",
      sentAt: "Belum dikirim",
      status: "Draf",
      progress: 30,
      items: [],
    },
  ]

  const xlsxBytes = buildMasterWorkbookBytes(sampleRecords, "2026", "")
  assert.equal(xlsxBytes[0], 0x50)
  assert.equal(xlsxBytes[1], 0x4b)
  assert.equal(xlsxBytes[2], 0x03)
  assert.equal(xlsxBytes[3], 0x04)
  const xlsxText = new TextDecoder().decode(xlsxBytes)
  assert.ok(xlsxText.includes("Ringkasan 80 Unit"))
  assert.ok(xlsxText.includes("Daftar Dokumen"))
  assert.ok(xlsxText.includes("Rincian Triwulan"))
  assert.ok(xlsxText.includes("Rincian Sasaran RKA"))
  assert.ok(xlsxText.includes("Perpustakaan"))
  assert.equal(xlsxText.includes("LTR-2026-I-BPTI-WAIT"), false)
  assert.equal(xlsxText.includes("LTR-2026-I-BAA-REV"), false)
  assert.equal(xlsxText.includes("DRAF-SK-2026-BAUM"), false)

  const zipBytes = buildUnitPackageZipBytes(sampleRecords, "2026", "")
  assert.equal(zipBytes[0], 0x50)
  assert.equal(zipBytes[1], 0x4b)
  const zipText = new TextDecoder().decode(zipBytes)
  assert.ok(zipText.includes("00_Indeks_Arsip_SIPETRI.xlsx"))
  assert.ok(zipText.includes("FKET/SK-2026-FKET_Sasaran_Kinerja.xlsx"))
  assert.ok(zipText.includes("PRP/BPK/LTR-2026-I-BPK_Laporan_Triwulan.xlsx"))
  assert.equal(zipText.includes("LTR-2026-I-BPTI-WAIT"), false)
  assert.equal(zipText.includes("LTR-2026-I-BAA-REV"), false)
  assert.equal(zipText.includes("DRAF-SK-2026-BAUM"), false)
})

test("Independent Sasaran Strategis per row, merge spans, and XLSX mergeCells work accurately", () => {
  const officialSs5 = DEFAULT_STRATEGIC_GOALS[4]
  const officialSs2 = DEFAULT_STRATEGIC_GOALS[1]
  // Step 1: Start with 2 rows sharing SS05 and Program Kerja "hghgh", plus Row 3 under SS05 with "jbbhbh"
  const initialCriteria = rebuildCriteriaFromFlatRows([
    {
      strategicGoalId: officialSs5.id,
      strategicGoal: officialSs5.name,
      programName: "hghgh",
      sasaranId: "sas-1",
      sasaranText: "bjbjjb",
      bulanMulai: "2026-01",
      bulanSelesai: "2026-12",
      keterangan: "jjjhhjb",
    },
    {
      strategicGoalId: officialSs5.id,
      strategicGoal: officialSs5.name,
      programName: "hghgh",
      sasaranId: "sas-2",
      sasaranText: "mmnkn",
      bulanMulai: "2026-01",
      bulanSelesai: "2026-12",
      keterangan: "nnnkm",
    },
    {
      strategicGoalId: officialSs5.id,
      strategicGoal: officialSs5.name,
      programName: "jbbhbh",
      sasaranId: "sas-3",
      sasaranText: "nknkkn",
      bulanMulai: "2026-01",
      bulanSelesai: "2026-12",
      keterangan: "nknkkn",
    },
  ])

  const initialRecord = {
    id: "SK-2026-FTBE-MERGE",
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja Tahun 2026",
    period: "Tahun 2026",
    unit: "FTBE",
    parentUnit: "FTBE",
    subUnit: "FTBE",
    sentAt: "28/11/2026",
    status: "Disetujui",
    progress: 100,
    criteriaData: initialCriteria,
    items: buildSasaranKinerjaItems(initialCriteria),
  }

  // Verify contiguous merge spans on initial 3 rows:
  // Rows 1 & 2 share No = 1 (noSpan = 2), Goal spans 3 rows, Program 1 spans 2 rows; Row 3 becomes No = 2 (noSpan = 1)!
  const displayBefore = getSasaranKinerjaDisplayRows(initialRecord)
  const spansBefore = computeTableMergeSpans(displayBefore)
  assert.deepEqual(
    spansBefore.map((s) => [
      s.groupNumber,
      s.noSpan,
      s.goalSpan,
      s.programSpan,
    ]),
    [
      [1, 2, 3, 2],
      [1, 0, 0, 0],
      [2, 1, 0, 1],
    ],
  )

  // Verify single-record XLSX export emits real <mergeCells> for A9:A10 (No), B9:B11 (Sasaran Strategis), and C9:C10 (Program Kerja)
  const skXlsxBytes = buildSingleRecordWorkbookBytes(initialRecord)
  const skXlsxXml = new TextDecoder().decode(skXlsxBytes)
  assert.ok(skXlsxXml.includes('<mergeCell ref="A9:A10"/>'))
  assert.ok(skXlsxXml.includes('<mergeCell ref="B9:B11"/>'))
  assert.ok(skXlsxXml.includes('<mergeCell ref="C9:C10"/>'))
  assert.ok(skXlsxXml.includes("FF4ED64E"))

  // Step 2: Edit ONLY Row 2 ("mmnkn") to choose a DIFFERENT Sasaran Strategis (SS02) while keeping Program Kerja "hghgh"!
  const extracted = extractFlatSasaranRows(initialCriteria)
  assert.equal(extracted.length, 3)
  extracted[1] = {
    ...extracted[1],
    criteriaId: undefined,
    strategyId: undefined,
    programId: undefined,
    strategicGoalId: officialSs2.id,
    strategicGoal: officialSs2.name,
  }

  const afterEditCriteria = rebuildCriteriaFromFlatRows(extracted)
  const afterEditRows = extractFlatSasaranRows(afterEditCriteria)
  assert.equal(afterEditRows.length, 3)
  // Row 1 MUST keep SS05!
  assert.equal(afterEditRows[0].strategicGoal, officialSs5.name)
  assert.equal(afterEditRows[0].programName, "hghgh")
  // Row 2 MUST keep its newly chosen SS02 even though Program Kerja is also "hghgh"!
  assert.equal(afterEditRows[1].strategicGoal, officialSs2.name)
  assert.equal(afterEditRows[1].programName, "hghgh")
  // Row 3 MUST also remain untouched (SS05, jbbhbh)!
  assert.equal(afterEditRows[2].strategicGoal, officialSs5.name)
  assert.equal(afterEditRows[2].programName, "jbbhbh")

  // Verify merge spans do NOT merge "hghgh" or "No" across SS05 (Row 1) and SS02 (Row 2)
  const spansAfterEdit = computeTableMergeSpans(afterEditRows)
  assert.deepEqual(
    spansAfterEdit.map((s) => [
      s.groupNumber,
      s.noSpan,
      s.goalSpan,
      s.programSpan,
    ]),
    [
      [1, 1, 1, 1],
      [2, 1, 1, 1],
      [3, 1, 1, 1],
    ],
  )

  // Verify Triwulan sync preserves distinct Sasaran Strategis when Program Kerja names match
  const updatedApprovedRecord = {
    ...initialRecord,
    criteriaData: afterEditCriteria,
    items: buildSasaranKinerjaItems(afterEditCriteria),
  }
  const syncedTw = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: updatedApprovedRecord,
    allRecords: [updatedApprovedRecord],
    year: "2026",
    quarter: "I",
    unitCode: "FTBE",
  })
  const twDisplay = getTriwulanDisplayRows({
    id: "LTR-2026-I-FTBE",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan I",
    period: "Triwulan I · 2026",
    unit: "FTBE",
    sentAt: "28/11/2026",
    status: "Draf",
    progress: 0,
    items: buildTriwulanItems(syncedTw),
    triwulanPrograms: syncedTw,
  })
  assert.equal(twDisplay[0].strategicGoal, officialSs5.name)
  assert.equal(twDisplay[1].strategicGoal, officialSs2.name)
})


test("Master Sasaran Strategis CRUD and rename propagation work end-to-end", () => {
  const initial = structuredClone(DEFAULT_STRATEGIC_GOALS)
  assert.equal(initial.length, 8)

  const added = addMasterStrategicGoal(initial, {
    alias: "9a",
    longTermGoal: "Energy Transition Lab Excellence",
    name: "Kemandirian Laboratorium Riset Energi Baru",
    description: "Energy Transition Lab Excellence",
  })
  assert.equal(added.ok, true)
  if (!added.ok) return
  assert.equal(added.created.code, "SS09")
  assert.equal(added.created.alias, "9a")
  assert.equal(added.created.longTermGoal, "Energy Transition Lab Excellence")
  assert.equal(added.list.length, 9)

  const duplicate = addMasterStrategicGoal(added.list, {
    name: "kemandirian laboratorium riset energi baru",
  })
  assert.equal(duplicate.ok, false)

  const dupAlias = addMasterStrategicGoal(added.list, {
    alias: "6a",
    name: "Sasaran Strategis Baru Berbeda",
  })
  assert.equal(dupAlias.ok, false)

  const edited = updateMasterStrategicGoal(added.list, added.created.id, {
    alias: "9b",
    longTermGoal: "Transition Lab Hub",
    name: "Keunggulan Laboratorium Riset Transisi Energi",
  })
  assert.equal(edited.ok, true)
  if (!edited.ok) return
  assert.equal(edited.updated.alias, "9b")
  assert.equal(edited.updated.longTermGoal, "Transition Lab Hub")
  assert.equal(edited.updated.description, "Transition Lab Hub")

  const draftRecords = [
    {
      id: "DRAF-SK-2026-fket",
      type: "Sasaran Kinerja",
      period: "Tahun 2026",
      unit: "FKET",
      status: "Draf",
      sentAt: "Belum dikirim",
      progress: 100,
      items: [{ label: "Sasaran Strategis", value: added.created.name }],
      criteriaData: [
        {
          id: "c1",
          name: added.created.name,
          strategy: {
            id: "s1",
            strategicGoalId: added.created.id,
            name: added.created.name,
            programs: [],
          },
          strategies: [
            {
              id: "s1",
              strategicGoalId: added.created.id,
              name: added.created.name,
              programs: [],
            },
          ],
        },
      ],
    },
  ]

  const propagated = propagateStrategicGoalRename(
    draftRecords,
    edited.updated.id,
    edited.previous.name,
    edited.updated.name,
  )
  assert.equal(
    propagated[0].criteriaData[0].strategies[0].name,
    "Keunggulan Laboratorium Riset Transisi Energi",
  )
  assert.equal(
    propagated[0].items[0].value,
    "Keunggulan Laboratorium Riset Transisi Energi",
  )

  const removed = removeMasterStrategicGoal(edited.list, edited.updated.id)
  assert.equal(removed.ok, true)
  if (removed.ok) {
    assert.equal(removed.list.length, 8)
  }
})

test("Prerequisite workflow, auto-populate after ACC, carry-over, 100% lock, and late monitoring work accurately", () => {
  const officialSs1 = DEFAULT_STRATEGIC_GOALS[0]
  const skDraft = {
    id: "SK-2026-FKET",
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja Tahun 2026",
    period: "Tahun 2026",
    unit: "FKET",
    parentUnit: "FKET",
    subUnit: "FKET",
    sentAt: "10/01/2026, 09.00.00",
    status: "Menunggu",
    progress: 100,
    items: [],
    criteriaData: [
      {
        id: "crit-1",
        name: officialSs1.name,
        strategy: { id: "st-1", name: officialSs1.name, programs: [] },
        strategies: [
          {
            id: "st-1",
            strategicGoalId: officialSs1.id,
            name: officialSs1.name,
            programs: [
              {
                id: "prog-tw1-done",
                name: "Audit Kurikulum OBE",
                targets: [],
                sasaranList: [
                  {
                    id: "target-a",
                    sasaran: "100% RPS berbasis OBE",
                    bulan_mulai: "2026-01",
                    bulan_selesai: "2026-03",
                    keterangan: "Selesai TW I",
                  },
                ],
              },
              {
                id: "prog-tw1-carry",
                name: "Sertifikasi Kompetensi Dosen",
                targets: [],
                sasaranList: [
                  {
                    id: "target-b",
                    sasaran: "25 dosen tersertifikasi industri",
                    bulan_mulai: "2026-01",
                    bulan_selesai: "2026-03",
                    keterangan: "Target TW I",
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  }

  // Before Admin ACC: Triwulan is locked
  const waitingPrereq = getUnitAnnualPrerequisiteState(
    [skDraft],
    "2026",
    "FKET",
  )
  assert.equal(waitingPrereq.status, "waiting")
  assert.equal(waitingPrereq.canAccessTriwulan, false)

  // Admin approves (ACC) Sasaran Kinerja
  const skApproved = { ...skDraft, status: "Disetujui" }
  const approvedPrereq = getUnitAnnualPrerequisiteState(
    [skApproved],
    "2026",
    "FKET",
  )
  assert.equal(approvedPrereq.status, "approved")
  assert.equal(approvedPrereq.canAccessTriwulan, true)

  // Auto-populate TW I
  const tw1Auto = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: skApproved,
    allRecords: [skApproved],
    year: "2026",
    quarter: "I",
    unitCode: "FKET",
  })
  assert.equal(tw1Auto.length, 2)
  assert.equal(tw1Auto[0].strategicGoal, officialSs1.name)
  assert.equal(tw1Auto[0].sasaranList[0].isLockedCompleted, false)

  // Unit submits TW I: target-a = 100%, target-b = 60% (<100%), and Admin approves TW I
  const tw1SubmittedPrograms = structuredClone(tw1Auto)
  tw1SubmittedPrograms[0].sasaranList[0].stage = "Evaluasi selesai"
  tw1SubmittedPrograms[0].sasaranList[0].realization = "Seluruh RPS disahkan"
  tw1SubmittedPrograms[0].sasaranList[0].percentage = "100"

  tw1SubmittedPrograms[1].sasaranList[0].stage = "Batch 1 berjalan"
  tw1SubmittedPrograms[1].sasaranList[0].realization = "15 dari 25 dosen lulus"
  tw1SubmittedPrograms[1].sasaranList[0].percentage = "60"
  tw1SubmittedPrograms[1].sasaranList[0].obstacle = "Jadwal asesor mundur"
  tw1SubmittedPrograms[1].sasaranList[0].solution = "Penjadwalan batch 2"
  tw1SubmittedPrograms[1].sasaranList[0].solutionTime = "Mei 2026"

  const tw1ApprovedRecord = {
    id: "LTR-2026-I-FKET",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan I",
    period: "Triwulan I · 2026",
    unit: "FKET",
    parentUnit: "FKET",
    subUnit: "FKET",
    sentAt: "05/04/2026, 10.00.00",
    status: "Disetujui",
    progress: 100,
    items: buildTriwulanItems(tw1SubmittedPrograms),
    triwulanPrograms: tw1SubmittedPrograms,
  }

  // Open TW II:
  // - target-a (validated 100% in TW I) MUST be locked read-only (isLockedCompleted: true)
  // - target-b (60% in TW I, targetQuarter I) MUST carry-over starting at 60% with lateStatus = "Terlambat"
  const tw2Synced = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: skApproved,
    allRecords: [skApproved, tw1ApprovedRecord],
    year: "2026",
    quarter: "II",
    unitCode: "FKET",
  })

  const tw2ItemA = tw2Synced[0].sasaranList[0]
  const tw2ItemB = tw2Synced[1].sasaranList[0]

  assert.equal(tw2ItemA.isLockedCompleted, true)
  assert.equal(tw2ItemA.completedInQuarter, "I")
  assert.equal(tw2ItemA.percentage, "100")

  assert.equal(tw2ItemB.isLockedCompleted, false)
  assert.equal(tw2ItemB.carryOverFromQuarter, "I")
  assert.equal(tw2ItemB.priorPercentage, 60)
  // New quarter starts empty: nothing is copied or summed from TW I
  assert.equal(tw2ItemB.percentage, "")
  assert.equal(tw2ItemB.stage, "")
  assert.equal(tw2ItemB.realization, "")
  assert.equal(tw2ItemB.obstacle, "")
  assert.equal(tw2ItemB.lateStatus, "Terlambat")

  // Late Monitoring detects target-b as overdue in TW I
  const lateDuringTw2 = collectLateTriwulanItems({
    records: [skApproved, tw1ApprovedRecord],
    periods: {},
    year: "2026",
    activeQuarter: "II",
  })
  assert.equal(lateDuringTw2.length, 1)
  assert.equal(lateDuringTw2[0].subUnit, "FKET")
  assert.equal(lateDuringTw2[0].targetQuarter, "I")
  assert.equal(lateDuringTw2[0].percentage, 60)
  assert.equal(lateDuringTw2[0].remainingPercentage, 40)
  assert.equal(lateDuringTw2[0].lateStatus, "Terlambat")
  assert.equal(
    filterLateMonitoringEntries(lateDuringTw2, { overdueQuarter: "I" }).length,
    1,
  )
  assert.equal(
    filterLateMonitoringEntries(lateDuringTw2, { overdueQuarter: "II" }).length,
    0,
  )

  // Now unit finishes target-b to 100% in TW II -> status becomes "Pencapaian Terlambat"
  tw2ItemB.percentage = "100"
  tw2ItemB.draftSavedAt = "2026-05-10T09:00:00.000Z"
  const tw2ResyncedAfter100 = syncTriwulanFromApprovedAnnual({
    existingPrograms: tw2Synced,
    approvedRecord: skApproved,
    allRecords: [skApproved, tw1ApprovedRecord],
    year: "2026",
    quarter: "II",
    unitCode: "FKET",
  })
  assert.equal(
    tw2ResyncedAfter100[1].sasaranList[0].lateStatus,
    "Pencapaian Terlambat",
  )

  // Verify Late Monitoring updates to Pencapaian Terlambat and NEVER flags target-a (completed on-time in TW I) even if an untouched TW III draft exists
  const tw2DraftRecord = {
    id: "DRAF-LTR-2026-II-fket",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan II",
    period: "Triwulan II · 2026",
    unit: "FKET",
    parentUnit: "FKET",
    subUnit: "FKET",
    sentAt: "Belum dikirim",
    updatedAt: "2026-05-10T09:00:00.000Z",
    status: "Draf",
    progress: 100,
    items: buildTriwulanItems(tw2ResyncedAfter100),
    triwulanPrograms: tw2ResyncedAfter100,
  }
  const untouchedTw3AutoDraft = {
    id: "DRAF-LTR-2026-III-fket-auto",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan III",
    period: "Triwulan III · 2026",
    unit: "FKET",
    parentUnit: "FKET",
    subUnit: "FKET",
    sentAt: "Belum dikirim",
    status: "Draf",
    progress: 0,
    items: [],
    triwulanPrograms: tw1Auto.map((p) => ({
      ...p,
      sasaranList: p.sasaranList.map((s) => ({
        ...s,
        lateStatus: "Terlambat",
      })),
    })),
  }

  const lateAfterTw2Draft100 = collectLateTriwulanItems({
    records: [
      skApproved,
      tw1ApprovedRecord,
      tw2DraftRecord,
      untouchedTw3AutoDraft,
    ],
    periods: {},
    year: "2026",
    activeQuarter: "III",
  })
  assert.equal(lateAfterTw2Draft100.length, 1)
  assert.equal(lateAfterTw2Draft100[0].program, "Sertifikasi Kompetensi Dosen")
  assert.equal(lateAfterTw2Draft100[0].percentage, 100)
  assert.equal(lateAfterTw2Draft100[0].lateStatus, "Pencapaian Terlambat")
})

test("3-role login hierarchy (Staff, Pimpinan, Admin) and subordinate read-only visibility work accurately", () => {
  assert.ok(listLeaderAccounts().length > 0)
  assert.ok(listStaffUnitAccounts().length > 0)

  const staffAuth = authenticateCredentials("s1-ti", "test-fixture-pw")
  assert.equal(staffAuth.ok, true)
  if (!staffAuth.ok) return
  assert.equal(staffAuth.session.role, "staff")
  assert.equal(staffAuth.session.subUnit, "PRODI S1-TI")

  const leaderAuth = authenticateCredentials("ften", "test-fixture-pw")
  assert.equal(leaderAuth.ok, true)
  if (!leaderAuth.ok) return
  assert.equal(leaderAuth.session.role, "pimpinan")
  assert.equal(leaderAuth.session.subUnit, "FTEN")
  assert.ok((leaderAuth.session.monitoredSubUnits ?? []).includes("PRODI S1-TI"))

  const adminAuth = authenticateCredentials("admin", "admin2026")
  assert.equal(adminAuth.ok, true)
  if (!adminAuth.ok) return
  assert.equal(adminAuth.session.role, "admin")

  const records = [
    {
      id: "SK-2026-FTEN",
      type: "Sasaran Kinerja",
      title: "Sasaran Kinerja FTEN",
      period: "Tahun 2026",
      unit: "FTEN",
      parentUnit: "WR1",
      subUnit: "FTEN",
      sentAt: "10/01/2026",
      status: "Revisi",
      progress: 100,
      items: [],
    },
    {
      id: "SK-2026-S1-TI-SUBMITTED",
      type: "Sasaran Kinerja",
      title: "Sasaran Kinerja PRODI S1-TI",
      period: "Tahun 2026",
      unit: "PRODI S1-TI",
      parentUnit: "FTEN",
      subUnit: "PRODI S1-TI",
      sentAt: "11/01/2026",
      status: "Menunggu",
      progress: 100,
      items: [],
    },
    {
      id: "DRAF-SK-2026-prodi-s1-ti",
      type: "Sasaran Kinerja",
      title: "Draf PRODI S1-TI",
      period: "Tahun 2026",
      unit: "PRODI S1-TI",
      parentUnit: "FTEN",
      subUnit: "PRODI S1-TI",
      sentAt: "Belum dikirim",
      status: "Draf",
      progress: 50,
      items: [],
    },
  ]

  // Pimpinan sees own record + submitted subordinate record, NEVER subordinate draft
  const visibleForLeader = filterVisibleRecordsForSession(
    records,
    leaderAuth.session,
  )
  assert.deepEqual(
    visibleForLeader.map((r) => r.id),
    ["SK-2026-FTEN", "SK-2026-S1-TI-SUBMITTED"],
  )
  // Pimpinan can edit own unit record, cannot edit subordinate record
  assert.equal(canEditRecordForSession(records[0], leaderAuth.session), true)
  assert.equal(canEditRecordForSession(records[1], leaderAuth.session), false)
})

test("Sidebar profile labels, role subtitles, and avatar initials are clean across all roles", () => {
  const rektorAuth = authenticateCredentials("rektor", "test-fixture-pw")
  const wr1Auth = authenticateCredentials("wr1", "test-fixture-pw")
  const wr4Auth = authenticateCredentials("wr4", "test-fixture-pw")
  const ftenAuth = authenticateCredentials("ften", "test-fixture-pw")
  const prpAuth = authenticateCredentials("prp", "test-fixture-pw")
  const spiAuth = authenticateCredentials("spi", "test-fixture-pw")
  const tiAuth = authenticateCredentials("s1-ti", "test-fixture-pw")
  const d3tlAuth = authenticateCredentials("d3-tl", "test-fixture-pw")
  const adminAuth = authenticateCredentials("admin", "admin2026")

  assert.ok(
    rektorAuth.ok &&
      wr1Auth.ok &&
      wr4Auth.ok &&
      ftenAuth.ok &&
      prpAuth.ok &&
      spiAuth.ok &&
      tiAuth.ok &&
      d3tlAuth.ok &&
      adminAuth.ok,
  )
  if (
    !rektorAuth.ok ||
    !wr1Auth.ok ||
    !wr4Auth.ok ||
    !ftenAuth.ok ||
    !prpAuth.ok ||
    !spiAuth.ok ||
    !tiAuth.ok ||
    !d3tlAuth.ok ||
    !adminAuth.ok
  ) {
    return
  }

  assert.equal(rektorAuth.session.displayName, "Rektor")
  assert.equal(getSessionRoleSubtitle(rektorAuth.session), "Pimpinan Institusi")
  assert.equal(getUserInitials(rektorAuth.session), "RK")

  assert.equal(wr1Auth.session.displayName, "Wakil Rektor I")
  assert.equal(getSessionRoleSubtitle(wr1Auth.session), "Pimpinan Bidang")
  assert.equal(getUserInitials(wr1Auth.session), "W1")
  assert.equal(wr4Auth.session.displayName, "Wakil Rektor IV")
  assert.equal(getUserInitials(wr4Auth.session), "W4")

  assert.equal(ftenAuth.session.displayName, "Dekan FTEN")
  assert.equal(getSessionRoleSubtitle(ftenAuth.session), "Pimpinan Fakultas")
  assert.equal(getUserInitials(ftenAuth.session), "FT")

  assert.equal(prpAuth.session.displayName, "Direktur PRP")
  assert.equal(getSessionRoleSubtitle(prpAuth.session), "Pimpinan Unit")
  assert.equal(getUserInitials(prpAuth.session), "PR")

  assert.equal(spiAuth.session.role, "pimpinan")
  assert.equal(spiAuth.session.displayName, "Kepala SPI")
  assert.equal(getSessionRoleSubtitle(spiAuth.session), "Pimpinan Unit")
  assert.equal(getUserInitials(spiAuth.session), "SP")

  const pjmAuth = authenticateCredentials("pjm", "test-fixture-pw")
  const perpusAuth = authenticateCredentials("perpustakaan", "test-fixture-pw")
  assert.ok(pjmAuth.ok && perpusAuth.ok)
  if (pjmAuth.ok && perpusAuth.ok) {
    assert.equal(pjmAuth.session.role, "pimpinan")
    assert.equal(pjmAuth.session.displayName, "Direktur PJM")
    assert.equal(getSessionRoleSubtitle(pjmAuth.session), "Pimpinan Unit")
    assert.equal(perpusAuth.session.role, "pimpinan")
    assert.equal(perpusAuth.session.displayName, "Kepala Perpustakaan")
    assert.equal(getSessionRoleSubtitle(perpusAuth.session), "Pimpinan Unit")
  }

  assert.equal(tiAuth.session.displayName, "PRODI S1-TI")
  assert.equal(getSessionRoleSubtitle(tiAuth.session), "Unit Pelapor")
  assert.equal(getUserInitials(tiAuth.session), "TI")

  assert.equal(d3tlAuth.session.displayName, "PRODI D3-TL")
  assert.equal(getUserInitials(d3tlAuth.session), "TL")

  assert.equal(adminAuth.session.displayName, "Admin")
  assert.equal(getSessionRoleSubtitle(adminAuth.session), "Admin")
  assert.equal(getUserInitials(adminAuth.session), "AD")
})

test("Pimpinan late monitoring scopes own and submitted subordinate units without leaking drafts", () => {
  const rektorAuth = authenticateCredentials("rektor", "test-fixture-pw")
  const ftenAuth = authenticateCredentials("ften", "test-fixture-pw")
  assert.ok(rektorAuth.ok && ftenAuth.ok)
  if (!rektorAuth.ok || !ftenAuth.ok) return

  const makeApprovedAnnual = (unit, parentUnit) => ({
    id: `SK-2026-${unit}`,
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja Tahun 2026",
    period: "Tahun 2026",
    unit,
    parentUnit,
    subUnit: unit,
    sentAt: "05/01/2026, 09.00.00",
    status: "Disetujui",
    progress: 100,
    items: [],
    criteriaData: [
      {
        id: `c-${unit}`,
        name: "Mutu",
        strategy: {
          id: `s-${unit}`,
          name: "Mutu",
          programs: [
            {
              id: `p-${unit}`,
              name: `Program ${unit}`,
              targets: [
                {
                  id: `t-${unit}`,
                  target: `Target ${unit}`,
                  monthStart: "2026-01",
                  monthEnd: "2026-03",
                  notes: "-",
                },
              ],
            },
          ],
        },
      },
    ],
  })

  const skRektor = makeApprovedAnnual("Rektor", "Rektor")
  const skSpi = makeApprovedAnnual("SPI", "Rektor")
  const skFten = makeApprovedAnnual("FTEN", "Rektor")
  const skTi = makeApprovedAnnual("PRODI S1-TI", "FTEN")

  const makeTwRecord = (id, unit, parentUnit, status, percentage, skRecord) => {
    const programs = syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: skRecord,
      allRecords: [skRecord],
      year: "2026",
      quarter: "I",
      unitCode: unit,
    })
    programs[0].sasaranList[0].percentage = String(percentage)
    programs[0].sasaranList[0].stage = "Pelaksanaan"
    programs[0].sasaranList[0].realization = "Capaian awal"
    if (status === "Draf") {
      programs[0].sasaranList[0].draftSavedAt = "2026-04-02T10:00:00.000Z"
    }
    return {
      id,
      type: "Laporan Triwulan",
      title: "Laporan Realisasi Triwulan I",
      period: "Triwulan I · 2026",
      unit,
      parentUnit,
      subUnit: unit,
      sentAt: status === "Draf" ? "Belum dikirim" : "06/04/2026, 10.00.00",
      status,
      progress: 100,
      items: buildTriwulanItems(programs),
      triwulanPrograms: programs,
    }
  }

  // Rektor has submitted TW I at 40% AND an own TW II draft resolving to 100%
  const ltrRektorSubmitted = makeTwRecord(
    "LTR-2026-I-REKTOR",
    "Rektor",
    "Rektor",
    "Disetujui",
    40,
    skRektor,
  )
  // PRODI S1-TI has submitted TW I at 50% AND an UNSENT TW I/II draft resolving to 100%
  const ltrTiSubmitted = makeTwRecord(
    "LTR-2026-I-S1TI",
    "PRODI S1-TI",
    "FTEN",
    "Menunggu",
    50,
    skTi,
  )
  const ltrTiUnsentDraft = makeTwRecord(
    "DRAF-LTR-2026-I-S1TI-PRIV",
    "PRODI S1-TI",
    "FTEN",
    "Draf",
    100,
    skTi,
  )
  ltrTiUnsentDraft.period = "Triwulan II · 2026"

  const rektorEntries = collectLateTriwulanItems({
    records: [
      skRektor,
      skSpi,
      skFten,
      skTi,
      ltrRektorSubmitted,
      ltrTiSubmitted,
      ltrTiUnsentDraft,
    ],
    periods: {},
    year: "2026",
    activeQuarter: "II",
    sessionSubUnits: ["Rektor", ...(rektorAuth.session.monitoredSubUnits ?? [])],
    excludeDraftForSubUnits: rektorAuth.session.monitoredSubUnits ?? [],
  })

  // Must include Rektor, SPI, FTEN, and PRODI S1-TI
  const subUnits = rektorEntries.map((e) => e.subUnit)
  assert.ok(subUnits.includes("Rektor"))
  assert.ok(subUnits.includes("SPI"))
  assert.ok(subUnits.includes("FTEN"))
  assert.ok(subUnits.includes("PRODI S1-TI"))

  // Subordinate draft must NOT suppress PRODI S1-TI's submitted overdue status or overwrite latestRecordId
  const tiEntry = rektorEntries.find((e) => e.subUnit === "PRODI S1-TI")
  assert.equal(tiEntry?.lateStatus, "Terlambat")
  assert.equal(tiEntry?.percentage, 50)
  assert.equal(tiEntry?.latestRecordId, "LTR-2026-I-S1TI")

  // unit:Rektor filter must match ONLY Rektor (never SPI whose parentUnit is Rektor)
  const onlyRektor = filterLateMonitoringEntries(rektorEntries, {
    unitFilter: "unit:Rektor",
  })
  assert.deepEqual(
    onlyRektor.map((e) => e.subUnit),
    ["Rektor"],
  )

  // scope:FTEN filter must match FTEN and its descendant PRODI S1-TI
  const scopeFten = filterLateMonitoringEntries(rektorEntries, {
    unitFilter: "scope:FTEN",
  })
  assert.deepEqual(
    scopeFten.map((e) => e.subUnit).sort(),
    ["FTEN", "PRODI S1-TI"],
  )

  // Grouped dropdown options behave cleanly for both Dekan FTEN (flat) and Rektor (grouped)
  const ftenGroups = getGroupedMonitoredUnitOptions(
    "FTEN",
    ftenAuth.session.monitoredSubUnits ?? [],
  )
  assert.equal(ftenGroups.length, 1)
  assert.deepEqual(
    ftenGroups[0].options.map((o) => o.value),
    ["unit:PRODI S1-TI", "unit:PRODI S1-SI", "unit:PRODI S1-SD", "unit:LAB FTEN"],
  )

  const rektorGroups = getGroupedMonitoredUnitOptions(
    "Rektor",
    rektorAuth.session.monitoredSubUnits ?? [],
  )
  assert.ok(rektorGroups.length > 5)
  assert.ok(
    rektorGroups[0].options.some((o) => o.value === "unit:SPI"),
  )
  const ftenSubGroup = rektorGroups.find((g) => g.label === "FTEN")
  assert.ok(
    ftenSubGroup?.options.some((o) => o.value === "scope:FTEN") &&
      ftenSubGroup?.options.some((o) => o.value === "unit:PRODI S1-TI") &&
      ftenSubGroup?.options.some((o) => o.value === "unit:LAB FTEN"),
  )
})

test("Dashboard leader monitor row builder, filters, and grouped unit matching work accurately", () => {
  const rektorAuth = authenticateCredentials("rektor", "test-fixture-pw")
  const ftenAuth = authenticateCredentials("ften", "test-fixture-pw")
  assert.ok(rektorAuth.ok && ftenAuth.ok)
  if (!rektorAuth.ok || !ftenAuth.ok) return

  const childRecords = [
    {
      id: "SK-2026-SPI",
      type: "Sasaran Kinerja",
      title: "Sasaran Kinerja Tahun 2026",
      period: "Tahun 2026",
      unit: "SPI",
      parentUnit: "Rektor",
      subUnit: "SPI",
      sentAt: "10/01/2026, 09.00.00",
      status: "Disetujui",
      progress: 100,
      items: [],
    },
    {
      id: "SK-2026-S1-TI",
      type: "Sasaran Kinerja",
      title: "Sasaran Kinerja Tahun 2026",
      period: "Tahun 2026",
      unit: "PRODI S1-TI",
      parentUnit: "FTEN",
      subUnit: "PRODI S1-TI",
      sentAt: "11/01/2026, 10.00.00",
      status: "Disetujui",
      progress: 100,
      items: [],
    },
    {
      id: "LTR-2026-I-S1-TI",
      type: "Laporan Triwulan",
      title: "Laporan Realisasi Triwulan I",
      period: "Triwulan I · 2026",
      unit: "PRODI S1-TI",
      parentUnit: "FTEN",
      subUnit: "PRODI S1-TI",
      sentAt: "15/04/2026, 11.00.00",
      status: "Revisi",
      progress: 100,
      items: [],
    },
    {
      id: "SK-2026-FTEN",
      type: "Sasaran Kinerja",
      title: "Sasaran Kinerja Tahun 2026",
      period: "Tahun 2026",
      unit: "FTEN",
      parentUnit: "Rektor",
      subUnit: "FTEN",
      sentAt: "12/01/2026, 08.00.00",
      status: "Menunggu",
      progress: 100,
      items: [],
    },
  ]

  const rektorRows = buildLeaderMonitorRows({
    monitoredSubUnits: ["SPI", "FTEN", "PRODI S1-TI", "PRODI S1-SI"],
    monitoredChildRecords: childRecords,
    year: "2026",
    quarter: "I",
    ownerSubUnit: "Rektor",
  })

  // Nested PRODI S1-TI under Rektor carries parent prefix "FTEN · ..."
  const tiUnderRektor = rektorRows.find((r) => r.unitId === "PRODI S1-TI")
  assert.ok(tiUnderRektor?.subtitle.startsWith("FTEN · "))
  assert.equal(tiUnderRektor?.annualStatus, "approved")
  assert.equal(tiUnderRektor?.quarterStatusRaw, "Revisi")

  // Under Dekan FTEN, PRODI S1-TI omits redundant "FTEN · " prefix
  const ftenRows = buildLeaderMonitorRows({
    monitoredSubUnits: ftenAuth.session.monitoredSubUnits ?? [],
    monitoredChildRecords: childRecords,
    year: "2026",
    quarter: "I",
    ownerSubUnit: "FTEN",
  })
  const tiUnderFten = ftenRows.find((r) => r.unitId === "PRODI S1-TI")
  assert.equal(tiUnderFten?.subtitle.startsWith("FTEN · "), false)

  // Status filters
  assert.deepEqual(
    filterLeaderMonitorRows(rektorRows, { statusFilter: "revision" }).map(
      (r) => r.unitId,
    ),
    ["PRODI S1-TI"],
  )
  assert.deepEqual(
    filterLeaderMonitorRows(rektorRows, { statusFilter: "waiting" }).map(
      (r) => r.unitId,
    ),
    ["FTEN"],
  )
  assert.deepEqual(
    filterLeaderMonitorRows(rektorRows, {
      statusFilter: "quarter-missing",
    }).map((r) => r.unitId),
    ["SPI"],
  )
  assert.deepEqual(
    filterLeaderMonitorRows(rektorRows, { statusFilter: "not-started" }).map(
      (r) => r.unitId,
    ),
    ["PRODI S1-SI"],
  )

  // Group & search filters
  assert.deepEqual(
    filterLeaderMonitorRows(rektorRows, { groupFilter: "scope:FTEN" }).map(
      (r) => r.unitId,
    ),
    ["FTEN", "PRODI S1-TI", "PRODI S1-SI"],
  )
  assert.deepEqual(
    filterLeaderMonitorRows(rektorRows, { groupFilter: "direct:Rektor" }).map(
      (r) => r.unitId,
    ),
    ["SPI"],
  )
  assert.deepEqual(
    filterLeaderMonitorRows(rektorRows, { query: "informatika" }).map(
      (r) => r.unitId,
    ),
    ["PRODI S1-TI"],
  )

  // Shared unit scope matcher handles exact, subtree, and direct leaf scopes accurately
  assert.equal(matchesScopedUnitFilter("PRODI S1-TI", "scope:FTEN"), true)
  assert.equal(matchesScopedUnitFilter("FTEN", "scope:FTEN"), true)
  assert.equal(matchesScopedUnitFilter("SPI", "scope:FTEN"), false)
  assert.equal(matchesScopedUnitFilter("SPI", "unit:Rektor"), false)
  assert.equal(matchesScopedUnitFilter("Rektor", "unit:Rektor"), true)
})

test("Zero em-dashes (U+2014) exist anywhere across src/ TypeScript and TSX files", () => {
  const walk = (dir) => {
    const out = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) out.push(...walk(full))
      else if (/\.(ts|tsx|css)$/.test(entry.name)) out.push(full)
    }
    return out
  }
  const files = walk(path.resolve("src"))
  assert.ok(files.length > 20)
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8")
    assert.equal(
      content.includes("\u2014"),
      false,
      `Found forbidden em-dash in ${file}`,
    )
  }
})

// ---------------------------------------------------------------------------
// Revisi input Triwulan: input bebas %, evidence wajib, riwayat, kunci 100%
// ---------------------------------------------------------------------------

function buildRevisionSk() {
  return {
    id: "SK-2026-REV",
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja 2026",
    period: "Tahun 2026",
    unit: "FKET",
    parentUnit: "FKET",
    subUnit: "FKET",
    sentAt: "10/01/2026, 09.00.00",
    status: "Disetujui",
    progress: 100,
    items: [],
    criteriaData: [
      {
        id: "crit-rev",
        name: "Academic Excellence",
        strategy: { id: "st-rev", name: "Academic Excellence", programs: [] },
        strategies: [
          {
            id: "st-rev",
            strategicGoalId: "ss-itpln-2026-01",
            name: "Academic Excellence",
            programs: [
              {
                id: "prog-a",
                name: "Program A",
                targets: [],
                sasaranList: [
                  {
                    id: "tgt-a",
                    sasaran: "Sasaran A",
                    bulan_mulai: "2026-01",
                    bulan_selesai: "2026-03",
                    keterangan: "",
                  },
                ],
              },
              {
                id: "prog-b",
                name: "Program B",
                targets: [],
                sasaranList: [
                  {
                    id: "tgt-b",
                    sasaran: "Sasaran B",
                    bulan_mulai: "2026-01",
                    bulan_selesai: "2026-12",
                    keterangan: "",
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  }
}

function buildQuarterRecord(quarter, status, programs, extra = {}) {
  return {
    id: `LTR-2026-${quarter}-FKET-${status}`,
    type: "Laporan Triwulan",
    title: `Laporan Realisasi Triwulan ${quarter}`,
    period: `Triwulan ${quarter} · 2026`,
    unit: "FKET",
    parentUnit: "FKET",
    subUnit: "FKET",
    sentAt: status === "Draf" ? "Belum dikirim" : "05/04/2026, 10.00.00",
    status,
    progress: 100,
    items: buildTriwulanItems(programs),
    triwulanPrograms: programs,
    ...extra,
  }
}

function fillRow(sas, values) {
  Object.assign(sas, {
    stage: "Tahap",
    stageTargetTime: "Minggu 2 Februari",
    realization: "Realisasi",
    evidence: "https://drive.google.com/file/d/abc/view",
    ...values,
  })
}

test("Evidence link validator accepts cloud storage URLs and rejects malformed input", () => {
  const drive = checkEvidenceLink("https://drive.google.com/drive/folders/xyz")
  assert.equal(drive.ok, true)
  assert.equal(drive.provider, "Google Drive")
  assert.equal(checkEvidenceLink("https://itpln-my.sharepoint.com/:f:/g/abc").provider, "OneDrive / SharePoint")
  assert.equal(checkEvidenceLink("https://storage.googleapis.com/bucket/file.pdf").provider, "Google Cloud Storage")
  assert.equal(isValidEvidenceLink("https://repo.itpln.ac.id/bukti.pdf"), true)

  assert.equal(checkEvidenceLink("").ok, false)
  assert.equal(checkEvidenceLink("drive.google.com/abc").ok, false)
  assert.equal(checkEvidenceLink("https://drive google.com").ok, false)
  assert.equal(checkEvidenceLink("ftp://files.example.com/a").ok, false)
  assert.equal(checkEvidenceLink("javascript:alert(1)").ok, false)
  assert.equal(checkEvidenceLink("https://localhost/abc").ok, false)
})

test("Free percentage input keeps real values (10, 20, 70, 90) without quick presets", () => {
  assert.equal(sanitizePercentInput("70%"), "70")
  assert.equal(sanitizePercentInput("12,5"), "12.5")
  assert.equal(sanitizePercentInput("abc90"), "90")
  assert.equal(sanitizePercentInput("007"), "7")
  assert.equal(sanitizePercentInput("1.2.3"), "1.23")
  for (const value of ["10", "20", "70", "90", "100", "0", "33.33"]) {
    assert.equal(parsePercentValue(value), Number(value))
  }
  assert.equal(parsePercentValue(""), null)
  assert.equal(parsePercentValue("101"), null)
  assert.equal(parsePercentValue("-5"), null)
  assert.equal(parsePercentValue("7o"), null)
  assert.equal(normalizePercentString("70.0"), "70")
  assert.equal(needsObstacleFollowUp("90"), true)
  assert.equal(needsObstacleFollowUp("100"), false)
})

test("New quarter starts empty, history keeps last real value, and drafts are not history", () => {
  const sk = buildRevisionSk()
  const tw1Programs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk,
      allRecords: [sk],
      year: "2026",
      quarter: "I",
      unitCode: "FKET",
    }),
  )
  fillRow(tw1Programs[0].sasaranList[0], { percentage: "40", obstacle: "Kendala A", solution: "Rencana A", solutionTime: "Mei" })
  fillRow(tw1Programs[1].sasaranList[0], { percentage: "60", obstacle: "Kendala B", solution: "Rencana B", solutionTime: "Juni" })
  const tw1 = buildQuarterRecord("I", "Disetujui", tw1Programs)

  const tw2Programs = structuredClone(tw1Programs)
  fillRow(tw2Programs[0].sasaranList[0], { percentage: "70", obstacle: "Kendala A2", solution: "Rencana A2", solutionTime: "Juli" })
  fillRow(tw2Programs[1].sasaranList[0], { percentage: "50", obstacle: "Kendala B2", solution: "Rencana B2", solutionTime: "Juli" })
  const tw2 = buildQuarterRecord("II", "Menunggu", tw2Programs)

  // A TW II draft must never count as history
  const tw2Draft = buildQuarterRecord("II", "Draf", structuredClone(tw1Programs))

  const timeline = collectPriorQuarterTimeline([sk, tw1, tw2Draft], "2026", "FKET", "III")
  for (const entries of timeline.values()) {
    assert.deepEqual(entries.map((e) => e.quarter), ["I"])
  }

  const tw3 = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: sk,
    allRecords: [sk, tw1, tw2],
    year: "2026",
    quarter: "III",
    unitCode: "FKET",
  })
  const a = tw3[0].sasaranList[0]
  const b = tw3[1].sasaranList[0]
  // Last reported value, not the max (B dropped 60 -> 50) and not a sum
  assert.equal(a.priorPercentage, 70)
  assert.equal(b.priorPercentage, 50)
  for (const row of [a, b]) {
    assert.equal(row.percentage, "")
    assert.equal(row.stage, "")
    assert.equal(row.realization, "")
    assert.equal(row.evidence, "")
    assert.equal(row.isLockedCompleted, false)
  }
})

test("Legacy untouched draft rows copied from the previous quarter are cleared; typed rows stay", () => {
  const sk = buildRevisionSk()
  const tw1Programs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk,
      allRecords: [sk],
      year: "2026",
      quarter: "I",
      unitCode: "FKET",
    }),
  )
  fillRow(tw1Programs[0].sasaranList[0], { percentage: "40", obstacle: "K", solution: "R", solutionTime: "W" })
  fillRow(tw1Programs[1].sasaranList[0], { percentage: "60", obstacle: "K", solution: "R", solutionTime: "W" })
  const tw1 = buildQuarterRecord("I", "Disetujui", tw1Programs)

  const legacyTw2 = structuredClone(tw1Programs)
  fillRow(legacyTw2[1].sasaranList[0], {
    stage: "Tahap baru TW II",
    percentage: "75",
    draftSavedAt: "2026-05-01T00:00:00.000Z",
  })
  const synced = syncTriwulanFromApprovedAnnual({
    existingPrograms: legacyTw2,
    approvedRecord: sk,
    allRecords: [sk, tw1],
    year: "2026",
    quarter: "II",
    unitCode: "FKET",
  })
  assert.equal(synced[0].sasaranList[0].stage, "")
  assert.equal(synced[0].sasaranList[0].percentage, "")
  assert.equal(synced[1].sasaranList[0].stage, "Tahap baru TW II")
  assert.equal(synced[1].sasaranList[0].percentage, "75")
})

test("Row reaching 100% in a submitted quarter locks every later quarter and unlocks if sent back", () => {
  const sk = buildRevisionSk()
  const tw1Programs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk,
      allRecords: [sk],
      year: "2026",
      quarter: "I",
      unitCode: "FKET",
    }),
  )
  fillRow(tw1Programs[0].sasaranList[0], { percentage: "100", notes: "Tuntas" })
  fillRow(tw1Programs[1].sasaranList[0], { percentage: "30", obstacle: "K", solution: "R", solutionTime: "W" })

  for (const status of ["Menunggu", "Disetujui"]) {
    const tw1 = buildQuarterRecord("I", status, tw1Programs)
    for (const q of ["II", "III", "IV"]) {
      const synced = syncTriwulanFromApprovedAnnual({
        existingPrograms: [],
        approvedRecord: sk,
        allRecords: [sk, tw1],
        year: "2026",
        quarter: q,
        unitCode: "FKET",
      })
      const locked = synced[0].sasaranList[0]
      assert.equal(locked.isLockedCompleted, true, `${status} TW ${q}`)
      assert.equal(locked.completedInQuarter, "I")
      assert.equal(locked.percentage, "100")
      assert.equal(locked.notes, "Tuntas")
      assert.equal(locked.evidence, "https://drive.google.com/file/d/abc/view")
      assert.equal(synced[1].sasaranList[0].isLockedCompleted, false)
    }
  }

  const sentBack = buildQuarterRecord("I", "Revisi", tw1Programs)
  const reopened = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: sk,
    allRecords: [sk, sentBack],
    year: "2026",
    quarter: "II",
    unitCode: "FKET",
  })
  assert.equal(reopened[0].sasaranList[0].isLockedCompleted, false)
})

test("Print/Excel Keterangan shows 'Selesai di Triwulan X' and TW IV lists every program", () => {
  const sk = buildRevisionSk()
  const tw1Programs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk,
      allRecords: [sk],
      year: "2026",
      quarter: "I",
      unitCode: "FKET",
    }),
  )
  fillRow(tw1Programs[0].sasaranList[0], { percentage: "100", notes: "Selesai 100% pada Triwulan I" })
  fillRow(tw1Programs[1].sasaranList[0], { percentage: "30", obstacle: "K", solution: "R", solutionTime: "W" })
  const tw1 = buildQuarterRecord("I", "Disetujui", tw1Programs)

  const tw4Programs = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: sk,
    allRecords: [sk, tw1],
    year: "2026",
    quarter: "IV",
    unitCode: "FKET",
  })
  fillRow(tw4Programs[1].sasaranList[0], { percentage: "100", draftSavedAt: "2026-11-01T00:00:00.000Z" })
  const tw4 = buildQuarterRecord("IV", "Menunggu", tw4Programs)

  assert.equal(isAnnualClosingQuarter(tw4), true)
  assert.equal(isAnnualClosingQuarter(tw1), false)

  const rows = getTriwulanDisplayRows(tw4)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].sasaran.completionLabel, "Selesai di Triwulan I")
  assert.equal(rows[1].sasaran.completionLabel, "Selesai di Triwulan IV")

  const notesA = buildTriwulanNotesText(rows[0].sasaran)
  assert.equal(notesA, "Selesai di Triwulan I")
  const notesB = buildTriwulanNotesText(rows[1].sasaran)
  assert.equal(notesB, "Selesai di Triwulan IV")
  assert.equal(
    buildTriwulanNotesText({
      notes: "Menunggu SK",
      lateStatus: "Pencapaian Terlambat",
      completionLabel: "Selesai di Triwulan III",
    }),
    "Selesai di Triwulan III\n[Pencapaian Terlambat]\nMenunggu SK",
  )

  assert.equal(resolveCompletionLabel({ percentage: "90" }, "II"), undefined)
  assert.equal(
    resolveCompletionLabel({ percentage: "100", isLockedCompleted: true, completedInQuarter: "II" }, "III"),
    "Selesai di Triwulan II",
  )
  assert.equal(buildTriwulanNotesText({ notes: "", lateStatus: "Tepat Waktu" }), "-")
})

test("Late monitoring reports the latest real percentage instead of the highest one", () => {
  const sk = buildRevisionSk()
  const base = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: sk,
    allRecords: [sk],
    year: "2026",
    quarter: "I",
    unitCode: "FKET",
  })
  const tw1Programs = structuredClone(base)
  fillRow(tw1Programs[0].sasaranList[0], { percentage: "60", obstacle: "K", solution: "R", solutionTime: "W" })
  fillRow(tw1Programs[1].sasaranList[0], { percentage: "10", obstacle: "K", solution: "R", solutionTime: "W" })
  const tw2Programs = structuredClone(base)
  fillRow(tw2Programs[0].sasaranList[0], { percentage: "45", obstacle: "K", solution: "R", solutionTime: "W" })
  fillRow(tw2Programs[1].sasaranList[0], { percentage: "20", obstacle: "K", solution: "R", solutionTime: "W" })

  const late = collectLateTriwulanItems({
    records: [
      sk,
      buildQuarterRecord("I", "Disetujui", tw1Programs),
      buildQuarterRecord("II", "Disetujui", tw2Programs),
    ],
    periods: {},
    year: "2026",
    activeQuarter: "III",
  })
  const programA = late.find((e) => e.program === "Program A")
  assert.ok(programA)
  assert.equal(programA.percentage, 45)
  assert.equal(programA.remainingPercentage, 55)
})

// ---------------------------------------------------------------------------
// Revisi tahap 3-5 (poin 12-23): review per baris, hapus edit admin, batal
// validasi, Sudah Sesuai, dependency rule, kode LTW, PDF, arsip eviden,
// 2 pemicu keterlambatan, formula Capaian, dan grafik batang SS01-1/SS01-2.
// ---------------------------------------------------------------------------

test("Req 12 & 13: Per-row Admin revision notes flag all editable fields of a row and Admin has zero pencil edit icons", () => {
  const sk = buildRevisionSk()
  const base = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: sk,
    allRecords: [sk],
    year: "2026",
    quarter: "I",
    unitCode: "FKET",
  })
  fillRow(base[0].sasaranList[0], { percentage: "70", obstacle: "K1", solution: "R1", solutionTime: "Apr" })
  fillRow(base[1].sasaranList[0], { percentage: "100" })
  const rec = buildQuarterRecord("I", "Menunggu", base)

  const targets = getReviewRowTargets(rec)
  assert.equal(targets.length, 2)
  assert.equal(targets[0].rowNumber, 1)
  assert.equal(targets[1].rowNumber, 2)

  const rowNotes = { [String(targets[0].anchorIndex)]: "Lengkapi uraian kendala baris 1" }
  const nextItems = applyRowReviewNotesToItems(rec, rowNotes)

  // Note is stored once on row 1 anchor, and all editable fields on row 1 are flagged
  assert.equal(nextItems[targets[0].anchorIndex].note, "Lengkapi uraian kendala baris 1")
  for (const idx of targets[0].editableItemIndexes) {
    assert.equal(nextItems[idx].needsRevision, true)
  }
  // Row 2 stays untouched
  for (const idx of targets[1].editableItemIndexes) {
    assert.equal(nextItems[idx].needsRevision, false)
    assert.equal(nextItems[idx].note, undefined)
  }
  assert.equal(
    formatReviewRowLocation(rec, targets, targets[0].anchorIndex),
    "Baris #1 · Program A",
  )

  // Req 13: Admin.tsx must not render any pencil ("note") icon on unit report tables
  const adminSrc = fs.readFileSync(path.resolve("src/pages/Admin.tsx"), "utf8")
  assert.equal(/name="note"/.test(adminSrc), false)
})

test("Req 14 & 15: Undo validation reverts Sudah Dilaporkan -> Revisi and unlocks later quarters; status labels standardize to Sudah Dilaporkan", () => {
  assert.equal(formatStatusLabel("Disetujui"), "Sudah Dilaporkan")
  assert.equal(formatStatusLabel("Disetujui (ACC)"), "Sudah Dilaporkan")
  assert.equal(formatStatusLabel("Tervalidasi"), "Sudah Dilaporkan")
  assert.equal(formatStatusLabel("Sudah Sesuai"), "Sudah Dilaporkan")
  assert.equal(formatStatusLabel("Menunggu"), "Menunggu")
  assert.equal(formatStatusLabel("Revisi"), "Revisi")

  const sk = buildRevisionSk()
  const tw1Programs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk,
      allRecords: [sk],
      year: "2026",
      quarter: "I",
      unitCode: "FKET",
    }),
  )
  fillRow(tw1Programs[0].sasaranList[0], { percentage: "100", completedInQuarter: "I" })
  fillRow(tw1Programs[1].sasaranList[0], { percentage: "50", obstacle: "K", solution: "R", solutionTime: "Mei" })
  const approvedTw1 = buildQuarterRecord("I", "Disetujui", tw1Programs)

  const undone = undoRecordValidation(
    approvedTw1,
    "Tautan eviden tidak dapat dibuka",
    "Admin PRP",
    "2026-04-10T08:00:00.000Z",
  )
  assert.equal(undone.status, "Revisi")
  assert.equal(undone.triwulanPrograms[0].sasaranList[0].completedInQuarter, undefined)
  assert.ok(undone.items.some((item) => item.needsRevision))
  assert.ok(
    undone.items.some((item) =>
      item.note?.includes("[Batal Validasi] Tautan eviden tidak dapat dibuka"),
    ),
  )

  // Later quarter (TW II) must unlock row 1 once TW I validation is undone
  const tw2AfterUndo = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: sk,
    allRecords: [sk, undone],
    year: "2026",
    quarter: "II",
    unitCode: "FKET",
  })
  assert.equal(tw2AfterUndo[0].sasaranList[0].isLockedCompleted, false)
})

test("Req 16: Dependency rule locks Triwulan if Sasaran Strategis / Program Kerja selection is incomplete even if status is approved", () => {
  const incompleteSk = {
    id: "SK-2026-INCOMPLETE",
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja 2026",
    period: "Tahun 2026",
    unit: "PRODI S1-TI",
    parentUnit: "FTEN",
    subUnit: "PRODI S1-TI",
    sentAt: "10/01/2026, 09.00.00",
    status: "Disetujui",
    progress: 50,
    items: [],
    criteriaData: [
      {
        id: "crit-inc",
        name: "",
        strategy: { id: "st-inc", name: "", programs: [] },
        strategies: [
          {
            id: "st-inc",
            name: "",
            programs: [
              {
                id: "p-inc",
                name: "",
                targets: [],
                sasaranList: [
                  { id: "t-inc", sasaran: "Target tanpa SS", bulan_mulai: "2026-01", bulan_selesai: "2026-03", keterangan: "" },
                ],
              },
            ],
          },
        ],
      },
    ],
  }
  const state = getUnitAnnualPrerequisiteState([incompleteSk], "2026", "PRODI S1-TI")
  assert.equal(state.canAccessTriwulan, false)
  assert.equal(state.status, "incomplete")
})

test("Req 17 & 18: Standardized LTW document codes and isolated A4 Landscape PDF HTML generator work cleanly", () => {
  const code = buildTriwulanDocumentCode({
    quarter: "I",
    year: "2026",
    subUnit: "PRODI S1-TI",
    parentUnit: "FTEN",
  })
  assert.equal(code, "LTW-I-2026-PRODI S1-TI-FTEN")

  // Legacy random-hash LTR IDs normalize cleanly for display
  const normalized = formatDisplayDocumentCode({
    id: "LTR-2026-I-PRODI S1-TI-b29509",
    type: "Laporan Triwulan",
    period: "Triwulan I · 2026",
    unit: "PRODI S1-TI",
    subUnit: "PRODI S1-TI",
    parentUnit: "FTEN",
    status: "Disetujui",
  })
  assert.equal(normalized, "LTW-I-2026-PRODI S1-TI-FTEN")

  assert.equal(
    buildSasaranDocumentCode({
      year: "2026",
      subUnit: "PRODI S1-TI",
      parentUnit: "FTEN",
    }),
    "SK-2026-PRODI S1-TI-FTEN",
  )
  assert.equal(
    buildSasaranDocumentCode({
      year: "2026",
      subUnit: "PRODI S1-TI",
      parentUnit: "FTEN",
      isDraft: true,
    }),
    "DRAF-SK-2026-PRODI S1-TI-FTEN",
  )
  assert.equal(
    formatDisplayDocumentCode({
      id: "SK-2026-PRODI S1-TI-a9afd0",
      type: "Sasaran Kinerja",
      period: "Tahun 2026",
      unit: "PRODI S1-TI",
      subUnit: "PRODI S1-TI",
      parentUnit: "FTEN",
      status: "Disetujui",
    }),
    "SK-2026-PRODI S1-TI-FTEN",
  )
  assert.equal(
    formatDisplayDocumentCode({
      id: "DRAF-SK-2026-prodi s1-ti-a9afd0",
      type: "Sasaran Kinerja",
      period: "Tahun 2026",
      unit: "PRODI S1-TI",
      subUnit: "PRODI S1-TI",
      parentUnit: "FTEN",
      status: "Draf",
    }),
    "DRAF-SK-2026-PRODI S1-TI-FTEN",
  )
  assert.equal(
    formatDisplayDocumentCode({
      id: "SK-2026-FKET",
      type: "Sasaran Kinerja",
      period: "Tahun 2026",
      unit: "FKET",
      subUnit: "FKET",
      parentUnit: "Rektor",
      status: "Disetujui",
    }),
    "SK-2026-FKET",
  )

  const sk = buildRevisionSk()
  const tw4Progs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk,
      allRecords: [sk],
      year: "2026",
      quarter: "IV",
      unitCode: "FKET",
    }),
  )
  fillRow(tw4Progs[0].sasaranList[0], { percentage: "100", evidence: "https://drive.google.com/file/d/pdf-test/view" })
  fillRow(tw4Progs[1].sasaranList[0], { percentage: "100", evidence: "https://drive.google.com/file/d/pdf-test-2/view" })
  const tw4Rec = {
    ...buildQuarterRecord("IV", "Disetujui", tw4Progs),
    id: buildTriwulanDocumentCode({ quarter: "IV", year: "2026", subUnit: "PRODI S1-TI", parentUnit: "FTEN" }),
    unit: "PRODI S1-TI",
    subUnit: "PRODI S1-TI",
    parentUnit: "FTEN",
  }

  const pdfHtml = buildPrintablePdfHtml(tw4Rec)
  assert.ok(pdfHtml.includes("size: A4 landscape"))
  assert.ok(pdfHtml.includes("LTW-IV-2026-PRODI S1-TI-FTEN"))
  assert.ok(pdfHtml.includes("Sudah Dilaporkan"))
  assert.ok(pdfHtml.includes("LAPORAN KINERJA TRIWULAN IV (LAPORAN AKHIR TAHUN)"))
  assert.ok(pdfHtml.includes('class="pdf-evidence-link" href="https://drive.google.com/file/d/pdf-test/view"'))
  assert.ok(pdfHtml.includes("Selesai di Triwulan IV"))
  assert.ok(pdfHtml.includes('width:10.0%'))
  assert.ok(pdfHtml.includes('width:11.8%'))
})

test("Req 19: Verified evidence archive automatically collects only Sudah Dilaporkan Triwulan links and drops undone records", () => {
  const sk = buildRevisionSk()
  const progs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk,
      allRecords: [sk],
      year: "2026",
      quarter: "I",
      unitCode: "FKET",
    }),
  )
  fillRow(progs[0].sasaranList[0], { percentage: "100", evidence: "https://drive.google.com/file/d/ev-ok-1/view" })
  fillRow(progs[1].sasaranList[0], { percentage: "70", obstacle: "K", solution: "R", solutionTime: "Mei", evidence: "https://itpln-my.sharepoint.com/:f:/g/ev-ok-2" })

  const approvedTw1 = buildQuarterRecord("I", "Disetujui", progs, {
    id: "LTW-I-2026-FKET-Rektor",
  })
  const waitingTw2 = buildQuarterRecord("II", "Menunggu", progs, {
    id: "LTW-II-2026-FKET-Rektor",
  })

  const archive = collectVerifiedEvidenceArchive([sk, approvedTw1, waitingTw2], { year: "2026" })
  assert.equal(archive.length, 2)
  assert.equal(archive[0].statusLabel, "Sudah Dilaporkan")
  assert.equal(archive[0].documentCode, "LTW-I-2026-FKET-Rektor")
  assert.equal(archive[0].providerLabel, "Google Drive")
  assert.equal(archive[1].providerLabel, "OneDrive / SharePoint")

  const undone = undoRecordValidation(approvedTw1, "Salah validasi")
  const archiveAfterUndo = collectVerifiedEvidenceArchive([sk, undone, waitingTw2], { year: "2026" })
  assert.equal(archiveAfterUndo.length, 0)
})

test("Req 21: Late monitoring fires both Trigger 1 (unsubmitted on closed period) and Trigger 2 (target < 100% when period ends)", () => {
  const sk = buildRevisionSk()
  const periods = {
    "2026-I": { startDate: "2026-01-01", deadline: "2026-03-31", open: false, closedByAdmin: true },
    "2026-II": { startDate: "2026-04-01", deadline: "2026-06-30", open: true, closedByAdmin: false },
  }

  // Case 1: Unit has approved SK, period TW I is closed by Admin, and unit NEVER submitted TW I -> Trigger 1 fires
  const trigger1Entries = collectLateTriwulanItems({
    records: [sk],
    periods,
    year: "2026",
    activeQuarter: "I",
    sessionSubUnit: "FKET",
    nowMs: Date.parse("2026-03-15T05:00:00.000Z"),
  })
  assert.ok(trigger1Entries.some((e) => e.lateTrigger === "unsubmitted_period" && e.targetQuarter === "I"))
  // Trigger 2 also fires for Program A targeted in TW I (Jan-Mar) with 0% < 100% since TW I is closed
  assert.ok(trigger1Entries.some((e) => e.lateTrigger === "incomplete_target" && e.program === "Program A"))

  // Case 2: Unit DID submit TW I (Program A = 80% < 100%, Program B = 40% targeted TW IV)
  const tw1Progs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk,
      allRecords: [sk],
      year: "2026",
      quarter: "I",
      unitCode: "FKET",
    }),
  )
  fillRow(tw1Progs[0].sasaranList[0], { percentage: "80", obstacle: "K", solution: "R", solutionTime: "Apr" })
  fillRow(tw1Progs[1].sasaranList[0], { percentage: "40", obstacle: "K", solution: "R", solutionTime: "Nov" })
  const submittedTw1 = buildQuarterRecord("I", "Menunggu", tw1Progs, {
    sentAt: "14/03/2026, 10.00.00",
  })

  const trigger2Only = collectLateTriwulanItems({
    records: [sk, submittedTw1],
    periods,
    year: "2026",
    activeQuarter: "I",
    sessionSubUnit: "FKET",
    nowMs: Date.parse("2026-03-15T05:00:00.000Z"),
  })
  assert.equal(trigger2Only.some((e) => e.lateTrigger === "unsubmitted_period"), false)
  assert.equal(trigger2Only.length, 1)
  assert.equal(trigger2Only[0].lateTrigger, "incomplete_target")
  assert.equal(trigger2Only[0].program, "Program A")
  assert.equal(trigger2Only[0].percentage, 80)
})

test("Req 22 & 23: Dashboard Capaian uses (S1+...+SN)/N, dynamic latest opened quarter, and SS01-1 / SS01-2 / SS02-1 bar labels", () => {
  assert.equal(normalizeCompactSsCode("SS-01"), "SS01")
  assert.equal(normalizeCompactSsCode("SS 2"), "SS02")

  const goals = [
    { id: "ss-itpln-2026-01", code: "SS01", name: "Academic Excellence", createdAt: "", updatedAt: "" },
    { id: "ss-itpln-2026-02", code: "SS02", name: "Research & Publication", createdAt: "", updatedAt: "" },
  ]

  const multiPrograms = [
    {
      id: "p1",
      strategicGoalId: "ss-itpln-2026-01",
      strategicGoal: "Academic Excellence",
      program: "Kurikulum OBE",
      sasaranList: [
        { ...createEmptyTriwulanSasaran("s1"), strategicGoalId: "ss-itpln-2026-01", strategicGoal: "Academic Excellence", target: "RPS OBE", percentage: "80" },
        { ...createEmptyTriwulanSasaran("s2"), strategicGoalId: "ss-itpln-2026-01", strategicGoal: "Academic Excellence", target: "Audit OBE", percentage: "60" },
      ],
    },
    {
      id: "p2",
      strategicGoalId: "ss-itpln-2026-01",
      strategicGoal: "Academic Excellence",
      program: "Akreditasi Unggul",
      sasaranList: [
        { ...createEmptyTriwulanSasaran("s3"), strategicGoalId: "ss-itpln-2026-01", strategicGoal: "Academic Excellence", target: "Borang Akreditasi", percentage: "100" },
      ],
    },
    {
      id: "p3",
      strategicGoalId: "ss-itpln-2026-02",
      strategicGoal: "Research & Publication",
      program: "Publikasi Scopus",
      sasaranList: [
        { ...createEmptyTriwulanSasaran("s4"), strategicGoalId: "ss-itpln-2026-02", strategicGoal: "Research & Publication", target: "10 Jurnal", percentage: "50" },
      ],
    },
  ]

  // Overall Capaian = (80 + 60 + 100 + 50) / 4 = 72.5%
  const stats = computeQuarterCapaianPercent(multiPrograms)
  assert.equal(stats.capaianPercent, 72.5)
  assert.equal(stats.totalSasaran, 4)
  assert.equal(stats.completedSasaran, 1)

  // Multi-program X-axis labels: SS01-1 (70%), SS01-2 (100%), SS02-1 (50%)
  const bars = buildProgramAchievementBars(multiPrograms, goals)
  assert.deepEqual(
    bars.map((b) => [b.xLabel, b.percentage]),
    [
      ["SS01-1", 70],
      ["SS01-2", 100],
      ["SS02-1", 50],
    ],
  )

  // Single-sasaran unit produces 1 bar cleanly without anomaly
  const singleBar = buildProgramAchievementBars([multiPrograms[1]], goals)
  assert.deepEqual(
    singleBar.map((b) => [b.xLabel, b.percentage]),
    [["SS01-1", 100]],
  )

  // Dynamic latest opened quarter picks the latest actively open (canSubmit) quarter
  const refNow = Date.parse("2026-06-15T05:00:00Z")
  const latestQ = resolveLatestOpenedQuarter({
    periods: {
      "2026-I": { startDate: "", deadline: "", open: false },
      "2026-II": { startDate: "", deadline: "", open: true },
      "2026-III": { startDate: "", deadline: "", open: true },
      "2026-IV": { startDate: "", deadline: "", open: false },
    },
    records: [],
    year: "2026",
    unitCode: "FKET",
    fallbackQuarter: "I",
    now: refNow,
  })
  assert.equal(latestQ, "III")

  // Upcoming or expired periods with open:true must NOT be treated as currently opened
  const activeOnlyQ = resolveLatestOpenedQuarter({
    periods: {
      "2026-I": { startDate: "2026-01-01", deadline: "2026-03-31", open: true },
      "2026-II": { startDate: "2026-06-01", deadline: "2026-06-30", open: true },
      "2026-III": { startDate: "2026-09-01", deadline: "2026-09-30", open: true },
      "2026-IV": { startDate: "2026-12-31", deadline: "2026-12-01", open: true },
    },
    records: [],
    year: "2026",
    unitCode: "FKET",
    fallbackQuarter: "I",
    now: refNow,
  })
  assert.equal(activeOnlyQ, "II")

  // End-to-end computeUnitQuarterAchievement check
  const sk = buildRevisionSk()
  const tw1Progs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk,
      allRecords: [sk],
      year: "2026",
      quarter: "I",
      unitCode: "FKET",
    }),
  )
  fillRow(tw1Progs[0].sasaranList[0], { percentage: "100" })
  fillRow(tw1Progs[1].sasaranList[0], { percentage: "50", obstacle: "K", solution: "R", solutionTime: "Mei" })
  const tw1Rec = buildQuarterRecord("I", "Disetujui", tw1Progs)
  const summary = computeUnitQuarterAchievement({
    records: [sk, tw1Rec],
    year: "2026",
    quarter: "I",
    unitCode: "FKET",
    strategicGoals: goals,
  })
  assert.equal(summary.capaianPercent, 75)
  assert.deepEqual(summary.bars.map((b) => b.xLabel), ["SS01-1", "SS01-2"])
})

test("Batal Validasi preserves prior row values on reload and counts explicit verifier notes accurately", () => {
  const sk = buildRevisionSk()
  const tw1Progs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk,
      allRecords: [sk],
      year: "2026",
      quarter: "I",
      unitCode: "FKET",
    }),
  )
  fillRow(tw1Progs[0].sasaranList[0], {
    percentage: "70",
    stage: "Pelaksanaan survei",
    stageTargetTime: "Minggu 2 Februari",
    realization: "70% responden terdata",
    obstacle: "Respon lambat",
    solution: "Follow-up berkala",
    solutionTime: "Maret 2026",
    evidence: "https://drive.google.com/file/d/rev1/view",
  })
  fillRow(tw1Progs[1].sasaranList[0], {
    percentage: "100",
    stage: "Finalisasi laporan",
    stageTargetTime: "Minggu 4 Februari",
    realization: "Laporan final terbit",
    evidence: "https://drive.google.com/file/d/rev2/view",
  })

  const approvedRec = buildQuarterRecord("I", "Disetujui", tw1Progs)
  const undone = undoRecordValidation(
    approvedRec,
    "Perlu perbaikan eviden baris 1",
    "Admin PRP",
  )

  assert.equal(undone.status, "Revisi")
  const explicitNotes = undone.items.filter((it) => Boolean(it.note?.trim()))
  assert.equal(explicitNotes.length, 1)
  assert.match(explicitNotes[0].note, /Perlu perbaikan eviden baris 1/)

  // Reloading worksheet from the Revisi record preserves prior values instead of clearing to 0%
  const reloaded = syncTriwulanFromApprovedAnnual({
    existingPrograms: undone.triwulanPrograms ?? [],
    approvedRecord: sk,
    allRecords: [sk, undone],
    year: "2026",
    quarter: "I",
    unitCode: "FKET",
  })
  assert.equal(reloaded[0].sasaranList[0].percentage, "70")
  assert.equal(
    reloaded[0].sasaranList[0].evidence,
    "https://drive.google.com/file/d/rev1/view",
  )
  assert.equal(reloaded[1].sasaranList[0].percentage, "100")
  assert.equal(reloaded[1].sasaranList[0].isLockedCompleted, false)
})

test("Command Palette isolates items by role and ranks multi-token searches cleanly", () => {
  const sampleRecords = [
    {
      id: "SK-2026-PRODI S1-TI-a9afd0",
      type: "Sasaran Kinerja",
      title: "Sasaran Kinerja Tahun 2026",
      period: "Tahun 2026",
      unit: "PRODI S1-TI",
      subUnit: "PRODI S1-TI",
      parentUnit: "FTEN",
      sentAt: "06/12/2026, 10.00.00",
      status: "Disetujui",
      progress: 100,
      items: [],
    },
    {
      id: "DRAF-SK-2026-FKET-Rektor",
      type: "Sasaran Kinerja",
      title: "Sasaran Kinerja Tahun 2026",
      period: "Tahun 2026",
      unit: "FKET",
      subUnit: "FKET",
      parentUnit: "Rektor",
      sentAt: "Belum dikirim",
      status: "Draf",
      progress: 50,
      items: [],
    },
  ]

  const adminSession = {
    userId: "admin-1",
    username: "admin",
    displayName: "Admin PRP",
    role: "admin",
    parentUnit: "PRP",
    subUnit: "PRP",
    loggedInAt: "2026-12-06T00:00:00Z",
  }
  const adminItems = buildCommandPaletteItems({
    session: adminSession,
    records: sampleRecords,
    activeMenu: "Dashboard Monitoring",
  })
  assert.ok(adminItems.some((i) => i.category === "unit" && i.title === "PRODI S1-TI"))
  assert.ok(!adminItems.some((i) => i.id === "doc:DRAF-SK-2026-FKET-Rektor"))
  const tiHits = filterCommandPaletteItems(adminItems, "sk 2026 s1-ti")
  assert.equal(tiHits[0]?.title, "SK-2026-PRODI S1-TI-FTEN")

  const staffSession = {
    userId: "u-fket",
    username: "fket",
    displayName: "Staf FKET",
    role: "staff",
    parentUnit: "Rektor",
    subUnit: "FKET",
    loggedInAt: "2026-12-06T00:00:00Z",
  }
  const staffItems = buildCommandPaletteItems({
    session: staffSession,
    records: sampleRecords,
    activeMenu: "Dashboard",
  })
  assert.equal(staffItems.filter((i) => i.category === "unit").length, 0)
  assert.ok(staffItems.some((i) => i.id === "doc:DRAF-SK-2026-FKET-Rektor"))
  assert.ok(!staffItems.some((i) => i.id === "doc:SK-2026-PRODI S1-TI-a9afd0"))
})

test("Mode A auto-sync switches active unit period when Admin opens or closes schedules", () => {
  const now = Date.parse("2026-06-15T05:00:00Z")
  const basePeriods = {
    "2026-annual": { startDate: "", deadline: "", open: true },
    "2026-I": { startDate: "", deadline: "", open: true },
    "2026-II": { startDate: "", deadline: "", open: false, closedByAdmin: true },
    "2026-III": { startDate: "", deadline: "", open: false },
    "2026-IV": { startDate: "", deadline: "", open: false },
  }

  // Opening TW II switches active unit period to TW II while keeping TW I open (Mode A)
  const openedTW2 = {
    ...basePeriods,
    "2026-II": { startDate: "", deadline: "2026-06-30", open: true },
  }
  const afterOpenTW2 = resolveActivePeriodAfterChange({
    currentYear: "2026",
    currentQuarter: "I",
    changedSlotKey: "2026-II",
    periods: openedTW2,
    now,
  })
  assert.deepEqual(afterOpenTW2, { year: "2026", quarter: "II", changed: true })
  assert.equal(openedTW2["2026-I"].open, true)

  // Closing active TW II falls back to still-open TW I
  const closedTW2 = {
    ...openedTW2,
    "2026-II": { startDate: "", deadline: "2026-06-30", open: false, closedByAdmin: true },
  }
  const afterCloseTW2 = resolveActivePeriodAfterChange({
    currentYear: "2026",
    currentQuarter: "II",
    changedSlotKey: "2026-II",
    periods: closedTW2,
    now,
  })
  assert.deepEqual(afterCloseTW2, { year: "2026", quarter: "I", changed: true })

  // Item 17: Opening Sasaran Kinerja for a new year while its TW is closed MUST NOT move active view to a closed TW
  const opened2027Annual = {
    ...basePeriods,
    "2027-annual": { startDate: "", deadline: "", open: true },
    "2027-I": { startDate: "", deadline: "", open: false },
  }
  const afterOpen2027 = resolveActivePeriodAfterChange({
    currentYear: "2026",
    currentQuarter: "I",
    changedSlotKey: "2027-annual",
    periods: opened2027Annual,
    now,
  })
  assert.deepEqual(afterOpen2027, { year: "2026", quarter: "I", changed: false })

  // Opening Sasaran Kinerja when TW I of 2027 IS open switches cleanly to 2027-I
  const opened2027Both = {
    ...basePeriods,
    "2027-annual": { startDate: "", deadline: "", open: true },
    "2027-I": { startDate: "", deadline: "", open: true },
  }
  const afterOpen2027Both = resolveActivePeriodAfterChange({
    currentYear: "2026",
    currentQuarter: "I",
    changedSlotKey: "2027-annual",
    periods: opened2027Both,
    now,
  })
  assert.deepEqual(afterOpen2027Both, { year: "2027", quarter: "I", changed: true })

  // Card status labels stay concise and explicit
  assert.equal(
    formatPeriodCardStatusNote({ startDate: "", deadline: "", open: true }, now),
    "Dibuka · Tanpa batas tanggal",
  )
  assert.equal(
    formatPeriodCardStatusNote(
      { startDate: "", deadline: "2026-06-30", open: true },
      now,
    ),
    "Dibuka · s.d. 30 Juni 2026",
  )
  assert.equal(
    formatPeriodCardStatusNote(
      { startDate: "", deadline: "", open: false, closedByAdmin: true },
      now,
    ),
    "Dikunci Admin",
  )
})

test("Revision validation blocks invalid percentage/evidence and Mode A keeps dashboard KPI & chart quarter synced", () => {
  const twRec = buildQuarterRecord("II", "Revisi", [
    {
      id: "p-1",
      strategicGoalId: "sg-1",
      strategicGoal: "Academic Excellence",
      program: "Prodi Baru",
      sasaranList: [
        {
          id: "s-1",
          target: "Akreditasi Unggul",
          monthStart: "2026-01",
          monthEnd: "2026-06",
          stage: "Pengajuan borang",
          realization: "Borang masuk",
          percentage: "60",
          obstacle: "Menunggu jadwal",
          solution: "Koordinasi BAN-PT",
          solutionTime: "Juni 2026",
          notes: "",
          evidence: "https://drive.google.com/file/d/valid123",
        },
      ],
    },
  ])
  const pctIdx = twRec.items.findIndex((it) => it.label === "Realisasi (%)")
  const evIdx = twRec.items.findIndex((it) => it.label === "Link Evidence")
  const obsIdx = twRec.items.findIndex((it) => it.label === "Kendala")

  assert.ok(validateRevisionEdits(twRec, { [pctIdx]: "150" })?.includes("0 sampai 100"))
  assert.ok(validateRevisionEdits(twRec, { [evIdx]: "123" })?.includes("tautan"))
  assert.ok(validateRevisionEdits(twRec, { [obsIdx]: "" })?.includes("Kendala"))
  assert.equal(validateRevisionEdits(twRec, { [pctIdx]: "100" }), null)

  // Future-scheduled untouched rows (e.g. TW IV inside TW II report) must not block revision submission
  const twWithFutureRow = buildQuarterRecord("II", "Revisi", [
    {
      id: "p-1",
      strategicGoalId: "sg-1",
      strategicGoal: "Academic Excellence",
      program: "Prodi Baru",
      sasaranList: [
        ...twRec.triwulanPrograms[0].sasaranList,
        {
          id: "s-future",
          target: "Evaluasi Akhir Tahun",
          monthStart: "2026-10",
          monthEnd: "2026-12",
          startQuarter: "IV",
          targetQuarter: "IV",
          stage: "",
          realization: "",
          percentage: "0",
          obstacle: "",
          solution: "",
          solutionTime: "",
          notes: "Jadwal pelaksanaan mulai Triwulan IV",
          evidence: "",
        },
      ],
    },
  ])
  assert.equal(validateRevisionEdits(twWithFutureRow, { [pctIdx]: "80" }), null)

  // Setting percentage to 100% during revision clears obstacles automatically
  const revisedFull = reviseRecord(twRec, { [pctIdx]: "100" }, "Staf Unit")
  assert.equal(revisedFull.triwulanPrograms[0].sasaranList[0].percentage, "100")
  assert.equal(revisedFull.triwulanPrograms[0].sasaranList[0].obstacle, "")

  // Mode A: when both TW II and TW IV are open and Admin sets TW II as active (fallbackQuarter), chart follows TW II
  const now = Date.parse("2026-06-15T05:00:00Z")
  const syncedQuarter = resolveLatestOpenedQuarter({
    periods: {
      "2026-I": { startDate: "", deadline: "", open: false },
      "2026-II": { startDate: "", deadline: "", open: true },
      "2026-III": { startDate: "", deadline: "", open: false },
      "2026-IV": { startDate: "", deadline: "", open: true },
    },
    records: [],
    year: "2026",
    unitCode: "PRODI S1-TI",
    fallbackQuarter: "II",
    now,
  })
  assert.equal(syncedQuarter, "II")
})

test("Revisi Final 12/10/2026: A2/A3 single active TW & validation gate, B4-B6 closed/TW4 statuses, C3 Rektor vs WR1-4, D1/D2 late monitoring, E1-E4 PDFs", () => {
  const now = Date.parse("2026-06-15T05:00:00Z")

  // A2: Block opening TW II while TW I is still open
  const openTw1Periods = {
    "2026-annual": { startDate: "", deadline: "", open: true },
    "2026-I": { startDate: "", deadline: "", open: true },
    "2026-II": { startDate: "", deadline: "", open: false },
  }
  const blockConcurrent = validateQuarterOpenRequest({
    targetSlotKey: "2026-II",
    nextPeriod: { startDate: "", deadline: "", open: true },
    periods: openTw1Periods,
    records: [],
    now,
  })
  assert.equal(blockConcurrent.ok, false)
  assert.equal(blockConcurrent.code, "concurrent_open")

  // Once TW I is closed and no units have unvalidated TW I reports, TW II can open cleanly without deadlock
  const closedEmptyPeriods = {
    "2026-annual": { startDate: "", deadline: "", open: true },
    "2026-I": { startDate: "", deadline: "", open: false, closedByAdmin: true },
    "2026-II": { startDate: "", deadline: "", open: false },
  }
  const allowCleanSwitchToTw2 = validateQuarterOpenRequest({
    targetSlotKey: "2026-II",
    nextPeriod: { startDate: "", deadline: "", open: true },
    periods: closedEmptyPeriods,
    records: [],
    now,
  })
  assert.equal(allowCleanSwitchToTw2.ok, true)

  // Setup two units with approved Sasaran Kinerja (FKET submits TW I, Perpustakaan leaves TW I empty)
  const skFket = {
    id: "SK-2026-FKET-Rektor",
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja Tahun 2026",
    period: "Tahun 2026",
    unit: "FKET",
    subUnit: "FKET",
    parentUnit: "Rektor",
    sentAt: "02/01/2026, 09.00.00",
    status: "Disetujui",
    progress: 100,
    items: [],
    criteriaData: [
      {
        id: "c1",
        name: "K1",
        strategy: {
          id: "st1",
          name: "SS-01",
          programs: [
            {
              id: "p1",
              name: "Program A",
              targets: [
                { id: "t1", target: "Sasaran A", monthStart: "2026-01", monthEnd: "2026-03", notes: "" },
                { id: "t2", target: "Sasaran B", monthStart: "2026-01", monthEnd: "2026-06", notes: "" },
              ],
            },
          ],
        },
      },
    ],
  }
  const skPerpus = {
    ...structuredClone(skFket),
    id: "SK-2026-Perpustakaan-WR I",
    unit: "Perpustakaan",
    subUnit: "Perpustakaan",
    parentUnit: "WR I",
  }

  const tw1FketProgs = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: skFket,
    allRecords: [skFket, skPerpus],
    year: "2026",
    quarter: "I",
    unitCode: "FKET",
  })
  tw1FketProgs[0].sasaranList[0].stage = "Tahap 1"
  tw1FketProgs[0].sasaranList[0].realization = "50% berjalan"
  tw1FketProgs[0].sasaranList[0].percentage = "50"
  tw1FketProgs[0].sasaranList[0].obstacle = "Kendala TW I"
  tw1FketProgs[0].sasaranList[0].solution = "Solusi TW I"
  tw1FketProgs[0].sasaranList[0].solutionTime = "April 2026"
  tw1FketProgs[0].sasaranList[0].evidence = "https://drive.google.com/file/d/tw1"
  tw1FketProgs[0].sasaranList[1].stage = "Tahap awal"
  tw1FketProgs[0].sasaranList[1].realization = "100% selesai lebih cepat"
  tw1FketProgs[0].sasaranList[1].percentage = "100"
  tw1FketProgs[0].sasaranList[1].completedInQuarter = "I"
  tw1FketProgs[0].sasaranList[1].evidence = "https://drive.google.com/file/d/tw1b"

  const tw1FketPending = {
    id: "LTW-I-2026-FKET-Rektor",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan I",
    period: "Triwulan I · 2026",
    unit: "FKET",
    subUnit: "FKET",
    parentUnit: "Rektor",
    sentAt: "20/03/2026, 10.00.00",
    status: "Menunggu",
    progress: 100,
    triwulanPrograms: tw1FketProgs,
    items: buildTriwulanItems(tw1FketProgs),
  }

  // Closing TW I does NOT auto-generate synthetic unsubmittedClosed records;
  // it only clears local Draf and legacy pending unsubmittedClosed rows.
  const closedTw1Periods = {
    ...closeOtherQuarterFlags(openTw1Periods, "none"),
    "2026-I": { startDate: "", deadline: "", open: false, closedByAdmin: true },
  }
  const perpusDraftTw1 = {
    id: "DRAF-I-2026-Perpustakaan",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan I",
    period: "Triwulan I · 2026",
    unit: "Perpustakaan",
    subUnit: "Perpustakaan",
    parentUnit: "WR I",
    sentAt: "18/03/2026, 08.00.00",
    status: "Draf",
    progress: 10,
    items: [],
  }
  const finalized = finalizeClosedQuarterRecords({
    records: [skFket, skPerpus, tw1FketPending, perpusDraftTw1],
    year: "2026",
    quarter: "I",
    sentAtLabel: "31/03/2026, 23.59.59",
    nowIso: "2026-03-31T16:59:59.000Z",
  })
  assert.equal(finalized.createdCount, 0)
  assert.equal(finalized.removedDraftCount, 1)
  assert.equal(
    finalized.nextRecords.some((r) => r.unsubmittedClosed),
    false,
  )
  assert.equal(
    finalized.nextRecords.some((r) => r.id === "DRAF-I-2026-Perpustakaan"),
    false,
  )

  // Pending validation rule: submitted TW I report still Menunggu blocks opening TW II
  const blockedByPendingTw1 = validateQuarterOpenRequest({
    targetSlotKey: "2026-II",
    nextPeriod: { startDate: "", deadline: "", open: true },
    periods: closedTw1Periods,
    records: finalized.nextRecords,
    now,
  })
  assert.equal(blockedByPendingTw1.ok, false)
  assert.equal(blockedByPendingTw1.code, "pending_validation")
  assert.equal(blockedByPendingTw1.waitingCount, 1)
  assert.equal(blockedByPendingTw1.revisionCount, 0)

  // Re-opening a closed quarter clears unvalidated auto-closed ghost records but keeps real & validated records
  const legacyGhostTw1 = {
    id: "LTW-I-2026-Perpustakaan-WR I",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan I",
    period: "Triwulan I · 2026",
    unit: "Perpustakaan",
    subUnit: "Perpustakaan",
    parentUnit: "WR I",
    sentAt: "31/03/2026, 23.59.59",
    status: "Menunggu",
    unsubmittedClosed: true,
    progress: 0,
    items: [],
  }
  const reopenedRecords = clearUnvalidatedClosedRecords(
    [...finalized.nextRecords, legacyGhostTw1],
    "2026",
    "I",
  )
  assert.equal(
    reopenedRecords.some((r) => r.unsubmittedClosed && r.status !== "Disetujui"),
    false,
  )
  assert.equal(
    reopenedRecords.some((r) => r.id === "LTW-I-2026-FKET-Rektor"),
    true,
  )

  const allValidatedRecords = finalized.nextRecords.map((r) =>
    r.type === "Laporan Triwulan" ? { ...r, status: "Disetujui" } : r,
  )
  // Legacy unsubmittedClosed ghost record must NOT block opening TW II once real reports are approved
  const gateAfterValidateAll = validateQuarterOpenRequest({
    targetSlotKey: "2026-II",
    nextPeriod: { startDate: "", deadline: "", open: true },
    periods: closedTw1Periods,
    records: [...allValidatedRecords, legacyGhostTw1],
    now,
  })
  assert.equal(gateAfterValidateAll.ok, true)

  // B3, B4, B5, B6 & D1: Check late monitoring cross-quarter isolation and TW IV Tidak Terselesaikan
  const tw4FketProgs = structuredClone(tw1FketProgs)
  tw4FketProgs[0].sasaranList[0].percentage = "80"
  tw4FketProgs[0].sasaranList[0].obstacle = "Kendala TW IV"
  tw4FketProgs[0].sasaranList[0].solution = "Solusi TW IV"
  const tw4FketApproved = {
    ...tw1FketPending,
    id: "LTW-IV-2026-FKET-Rektor",
    title: "Laporan Realisasi Triwulan IV",
    period: "Triwulan IV · 2026",
    status: "Disetujui",
    sentAt: "20/12/2026, 10.00.00",
    triwulanPrograms: tw4FketProgs,
    items: buildTriwulanItems(tw4FketProgs),
  }

  const lateAtTw4 = collectLateTriwulanItems({
    records: [...allValidatedRecords, tw4FketApproved],
    periods: {
      ...closedTw1Periods,
      "2026-IV": { startDate: "", deadline: "", open: false, closedByAdmin: true },
    },
    year: "2026",
    activeQuarter: "IV",
    nowMs: now,
  })

  // Early completion (FKET Sasaran B finished 100% in TW I with target TW II) triggers NO late item (B3)
  assert.equal(
    lateAtTw4.some((e) => e.unit === "FKET" && e.target === "Sasaran B"),
    false,
  )

  // Unfinished Sasaran A by TW IV gets status "Tidak Terselesaikan" (B6)
  const fketSasaranA = lateAtTw4.find((e) => e.unit === "FKET" && e.target === "Sasaran A")
  assert.equal(fketSasaranA?.lateStatus, "Tidak Terselesaikan")

  // D1: Filtering specifically by TW I projects TW I's 50% & LTW-I document ID (not TW IV's 80% / LTW-IV!)
  const tw1Projected = filterLateMonitoringEntries(lateAtTw4, {
    overdueQuarter: "I",
    unitFilter: "FKET",
  })
  assert.equal(tw1Projected[0]?.percentage, 50)
  assert.equal(tw1Projected[0]?.obstacle, "Kendala TW I")
  assert.equal(tw1Projected[0]?.latestRecordId, "LTW-I-2026-FKET-Rektor")

  // B4 & B5: Unsubmitted Perpustakaan on closed TW I has triggerLabel "Tidak Terlaporkan" & empty obstacle/solution
  const perpusUnsubTw1 = filterLateMonitoringEntries(lateAtTw4, {
    overdueQuarter: "I",
    unitFilter: "Perpustakaan",
  })
  const perpusUnsubTrigger1 = perpusUnsubTw1.find(
    (e) => e.lateTrigger === "unsubmitted_period",
  )
  assert.equal(perpusUnsubTrigger1?.triggerLabel, "Tidak Terlaporkan")
  assert.equal(perpusUnsubTrigger1?.obstacle, "")
  assert.equal(perpusUnsubTrigger1?.solution, "")

  // D2: Ketuntasan computes overall average across ALL sasaran (80% + 100%) / 2 = 90% for FKET
  const fketOverall = computeOverallCompletionSummary({
    records: [...allValidatedRecords, tw4FketApproved],
    year: "2026",
    activeQuarter: "IV",
    allowedSubUnits: ["FKET"],
  })
  assert.equal(fketOverall.capaianPercent, 90)
  assert.equal(fketOverall.totalSasaran, 2)

  // C3: Rektor sees all 80 reporting units across institutional Induks; WR I sees ONLY WR I coordinated units
  const rektorChart = computeIndukReportingSummaries({
    records: allValidatedRecords,
    year: "2026",
    quarter: "I",
    leaderUnitId: "Rektor",
  })
  const wr1Chart = computeIndukReportingSummaries({
    records: allValidatedRecords,
    year: "2026",
    quarter: "I",
    leaderUnitId: "WR I",
  })
  assert.equal(rektorChart.totalExpected, 80)
  assert.ok(wr1Chart.totalExpected > 0 && wr1Chart.totalExpected < 20)
  assert.ok(wr1Chart.summaries.some((s) => s.key === "Perpustakaan"))
  assert.equal(wr1Chart.summaries.some((s) => s.key === "FTEN"), false)

  // E1, E2, E3: Unit PDF removes "Status:" from footer code line, uses Mengetahui + WR I & Pembuat Laporan with blank names, and prints timestamp
  const perpusSubmittedDemo = {
    ...tw4FketApproved,
    id: "LTW-IV-2026-Perpustakaan-WR I",
    unit: "Perpustakaan",
    subUnit: "Perpustakaan",
    parentUnit: "WR I",
    author: "Pegawai Lama",
  }
  assert.equal(
    resolveUnitSuperiorLabel(perpusSubmittedDemo),
    "Wakil Rektor I Bidang Akademik (WR I)",
  )
  const unitPdf = buildPrintablePdfHtml(perpusSubmittedDemo, {
    printedDateText: "11 Desember 2026",
    printedAtText: "11 Desember 2026, 01.30 WIB",
  })
  assert.equal(unitPdf.includes("LTW-IV-2026-Perpustakaan-WR I · Status:"), false)
  assert.ok(unitPdf.includes("<span>LTW-IV-2026-Perpustakaan-WR I</span>"))
  assert.ok(unitPdf.includes("<span>Mengetahui,</span>"))
  assert.ok(unitPdf.includes("<b>Wakil Rektor I Bidang Akademik (WR I)</b>"))
  assert.ok(unitPdf.includes("<b>Pembuat Laporan</b>"))
  assert.ok(!unitPdf.includes("<strong>Pegawai Lama</strong>") || unitPdf.includes("<b>PEMBUAT LAPORAN</b><span>:</span><strong>Pegawai Lama</strong>"))
  assert.equal(unitPdf.includes("<b>Penanggung Jawab</b>"), false)
  assert.equal(unitPdf.includes("<b>PENANGGUNG JAWAB</b>"), false)
  assert.ok(unitPdf.includes("Dicetak melalui Sistem Pelaporan Triwulan ITPLN · 11 Desember 2026, 01.30 WIB"))

  // E4: Admin Recap PDF omits signature block and includes timestamp + printedBy user
  const adminRecapPdf = buildAdminRecapPdfHtml(allValidatedRecords, {
    year: "2026",
    quarter: "I",
    printedBy: "Admin",
    printedAtText: "11 Desember 2026, 01.35 WIB",
  })
  assert.equal(adminRecapPdf.includes("pdf-signatures"), false)
  assert.ok(adminRecapPdf.includes("Dicetak oleh: Admin"))
  assert.ok(adminRecapPdf.includes("11 Desember 2026, 01.35 WIB"))
})

test("TW IV rows under 100% derive Tidak Terselesaikan across worksheet, detail, and PDF/Excel", () => {
  // Previously-saved TW IV submitted record with 90% and legacy "Tepat Waktu" lateStatus
  const legacyTw4Record = {
    id: "LTW-IV-2026-PRODI S1-TI-FTEN",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan IV",
    period: "Triwulan IV · 2026",
    unit: "PRODI S1-TI",
    parentUnit: "FTEN",
    subUnit: "PRODI S1-TI",
    sentAt: "10/12/2026, 10.00.00",
    status: "Disetujui",
    progress: 90,
    items: [],
    triwulanPrograms: [
      {
        id: "p1",
        strategicGoal: "Meningkatkan Implementasi SPMI",
        program: "meningkatkan mutu",
        sasaranList: [
          {
            ...createEmptyTriwulanSasaran("s-90"),
            target: "kelengkapan dokumen iso",
            monthStart: "2026-01",
            monthEnd: "2026-12",
            stage: "penyusunan dokumen",
            realization: "draf dokumen",
            percentage: "90",
            lateStatus: "Tepat Waktu",
            evidence: "https://example.com/iso",
          },
          {
            ...createEmptyTriwulanSasaran("s-100"),
            target: "kerjasama",
            monthStart: "2026-01",
            monthEnd: "2026-12",
            stage: "kerjasama",
            realization: "sudah",
            percentage: "100",
            lateStatus: "Tepat Waktu",
            evidence: "https://example.com/mou",
          },
        ],
      },
    ],
  }

  const rows = getTriwulanDisplayRows(legacyTw4Record)
  assert.equal(rows[0].sasaran.lateStatus, "Tidak Terselesaikan")
  assert.equal(buildTriwulanNotesText(rows[0].sasaran), "[Tidak Terselesaikan]")
  assert.equal(rows[1].sasaran.lateStatus, "Tepat Waktu")
  assert.equal(buildTriwulanNotesText(rows[1].sasaran), "Selesai di Triwulan IV")

  // Untouched draft row in TW IV with 0% and no real input should not be flagged yet
  assert.equal(
    resolveEffectiveTriwulanLateStatus(
      { percentage: "", stage: "", realization: "", lateStatus: "Tepat Waktu" },
      "IV",
      { isSubmitted: false },
    ),
    "Tepat Waktu",
  )

  // Draft row in TW IV with real input < 100% derives Tidak Terselesaikan
  assert.equal(
    resolveEffectiveTriwulanLateStatus(
      { percentage: "90", stage: "draf", realization: "90%", lateStatus: "Tepat Waktu" },
      "IV",
      { isSubmitted: false },
    ),
    "Tidak Terselesaikan",
  )
})

test("P0-P3 & Revisi 1-3: tombstones, negative percent rejection, per-unit read tracking, 6 status rules, WR I 10 units, routes, and evidence summary", () => {
  // P0.1: State merge respects tombstones & never reverts approved record back to Menunggu
  const serverBase = {
    year: "2026",
    quarter: "I",
    availableYears: ["2026", "2025"],
    strategicGoals: [
      { id: "sg-1", code: "SS-01", name: "Goal Aktif", active: true },
      { id: "sg-del", code: "SS-02", name: "Goal Dihapus", active: true },
    ],
    records: [
      {
        id: "LTW-I-2026-BPAS-PMA",
        type: "Laporan Triwulan",
        title: "Laporan Realisasi Triwulan I",
        period: "Triwulan I · 2026",
        unit: "BPAS",
        parentUnit: "PMA",
        subUnit: "BPAS",
        sentAt: "10/03/2026, 09.00.00",
        updatedAt: "2026-03-10T09:00:00.000Z",
        status: "Disetujui",
        progress: 100,
        items: [],
      },
      {
        id: "DRAF-LTW-I-2026-BPAS-PMA",
        type: "Laporan Triwulan",
        title: "Draf Lama",
        period: "Triwulan I · 2026",
        unit: "BPAS",
        parentUnit: "PMA",
        subUnit: "BPAS",
        sentAt: "09/03/2026, 09.00.00",
        updatedAt: "2026-03-09T09:00:00.000Z",
        status: "Draf",
        progress: 50,
        items: [],
      },
    ],
    notifications: [],
    periods: {},
  }
  const incomingUpdate = {
    ...serverBase,
    availableYears: ["2026"],
    deletedYears: ["2025"],
    strategicGoals: [{ id: "sg-1", code: "SS-01", name: "Goal Aktif", active: true }],
    deletedGoalIds: { "sg-del": "2026-03-11T00:00:00.000Z" },
    records: [
      {
        ...serverBase.records[0],
        status: "Menunggu",
        updatedAt: "2026-03-10T08:00:00.000Z", // stale older write must not downgrade Disetujui
      },
    ],
    deletedRecordIds: { "DRAF-LTW-I-2026-BPAS-PMA": "2026-03-11T00:00:00.000Z" },
  }
  const merged = mergeReportingStates(serverBase, incomingUpdate)
  assert.equal(
    merged.records.find((r) => r.id === "LTW-I-2026-BPAS-PMA")?.status,
    "Disetujui",
  )
  assert.equal(
    merged.records.some((r) => r.id === "DRAF-LTW-I-2026-BPAS-PMA"),
    false,
  )
  assert.equal(
    merged.strategicGoals.some((g) => g.id === "sg-del"),
    false,
  )
  assert.equal(merged.availableYears.includes("2025"), false)

  // P1.3: Batal Validasi produces single notification (no legacy duplicate) and _document audit note
  const undoNotif = createAppNotification({
    recipient: "staff",
    category: "validation_cancelled",
    title: "Laporan Realisasi Triwulan I",
    message: "Validasi dibatalkan",
    actor: "Admin",
    targetMenu: "Riwayat",
    recordId: "LTW-I-2026-BPAS-PMA",
    targetUnit: "BPAS",
  })
  const undoneRecord = undoRecordValidation(
    {
      ...serverBase.records[0],
      items: [
        { label: "Sasaran", value: "Target A" },
        { label: "Realisasi (%)", value: "100%" },
      ],
    },
    "Perlu lampiran bukti baru",
    "Admin",
    "2026-03-12T00:00:00.000Z",
  )
  assert.equal(undoneRecord.status, "Revisi")
  assert.equal(undoneRecord.items[0].needsRevision, false) // Read-only Sasaran stays untouched
  assert.equal(undoneRecord.items[1].needsRevision, true)
  const staffNotifs = collectRecipientNotifications({
    recipient: "staff",
    storedNotifications: [undoNotif],
    records: [undoneRecord],
    periods: {},
    year: "2026",
    quarter: "I",
    session: {
      userId: "u-bpas",
      username: "bpas",
      displayName: "BPAS",
      role: "staff",
      parentUnit: "PMA",
      subUnit: "BPAS",
      loggedInAt: "2026-03-12T00:00:00.000Z",
    },
  })
  assert.equal(
    staffNotifs.filter((n) => n.notification.recordId === "LTW-I-2026-BPAS-PMA").length,
    1,
  )

  // P1.4: Broadcast read tracking is isolated per unit (1 unit reading does not mark other 74 units read)
  const broadcastNotif = createAppNotification({
    recipient: "staff",
    category: "admin_reminder",
    title: "Pengingat TW I",
    message: "Segera kirim laporan TW I",
    actor: "Admin",
    targetMenu: "Isi Laporan Triwulan",
    targetScope: "all",
    priority: "urgent",
    active: true,
  })
  const afterBpasRead = markStoredNotificationsRead(
    [broadcastNotif],
    "staff",
    [broadcastNotif.id],
    "BPAS",
  )
  assert.equal(isNotificationReadForUnit(afterBpasRead[0], "BPAS"), true)
  assert.equal(isNotificationReadForUnit(afterBpasRead[0], "BPTI"), false)
  const afterAck = acknowledgeStoredNotifications(
    afterBpasRead,
    "staff",
    [broadcastNotif.id],
    "BPAS",
    "2026-03-12T10:00:00.000Z",
    "BPAS",
  )
  assert.ok(afterAck[0].acknowledgedByUnits?.BPAS)
  assert.equal(afterAck[0].acknowledgedByUnits?.BPTI, undefined)

  // P2.9: Negative percent (-5) strictly rejected, never coerced to 5
  assert.equal(sanitizePercentInput("-5"), "-5")
  assert.equal(parsePercentValue("-5"), null)
  assert.ok(describePercentValidationError("-5")?.includes("negatif"))
  assert.equal(parsePercentValue("105"), null)
  assert.equal(parsePercentValue("70"), 70)

  // P2.8 / P3.15: Arsip Eviden counts both cloud links and uploaded files accurately
  const archiveSummary = summarizeEvidenceArchiveCounts([
    {
      id: "e1",
      recordId: "r1",
      documentCode: "LTW-I-2026-BPTI-PMA",
      year: "2026",
      quarter: "I",
      period: "Triwulan I · 2026",
      unit: "BPTI",
      parentUnit: "PMA",
      subUnit: "BPTI",
      strategicGoal: "SS01",
      program: "P1",
      target: "T1",
      percentage: "100",
      evidenceUrl: "https://drive.google.com/file/d/abc/view",
      evidenceKind: "link",
      providerLabel: "Google Drive",
      statusLabel: "Sudah Sesuai",
      approvedAt: "10/03/2026",
    },
    {
      id: "e2",
      recordId: "r1",
      documentCode: "LTW-I-2026-BPTI-PMA",
      year: "2026",
      quarter: "I",
      period: "Triwulan I · 2026",
      unit: "BPTI",
      parentUnit: "PMA",
      subUnit: "BPTI",
      strategicGoal: "SS01",
      program: "P2",
      target: "T2",
      percentage: "80",
      evidenceUrl: "/api/evidence/ev-123",
      evidenceKind: "file",
      providerLabel: "laporan.pdf",
      statusLabel: "Sudah Sesuai",
      approvedAt: "10/03/2026",
    },
  ])
  assert.equal(archiveSummary.links, 1)
  assert.equal(archiveSummary.files, 1)
  assert.equal(archiveSummary.summaryLabel, "2 bukti (1 tautan · 1 berkas)")

  // Revisi 1: 6-rule report status derivation
  assert.equal(
    deriveTargetRealStatus({ percentage: 100, targetQuarter: "II", currentQuarter: "I" }),
    "Selesai",
  )
  assert.equal(
    deriveTargetRealStatus({ percentage: 70, targetQuarter: "II", currentQuarter: "I" }),
    "Belum Selesai dan Belum Terlewat",
  )
  assert.equal(
    deriveTargetRealStatus({ percentage: 70, targetQuarter: "I", currentQuarter: "II" }),
    "Belum Selesai dan Terlewat",
  )
  assert.equal(
    deriveTargetRealStatus({
      percentage: 100,
      targetQuarter: "I",
      currentQuarter: "II",
      completedInQuarter: "II",
    }),
    "Selesai Terlambat",
  )
  assert.equal(
    deriveTargetRealStatus({ percentage: 85, targetQuarter: "IV", currentQuarter: "IV", isTw4Ended: true }),
    "Tidak Terselesaikan",
  )
  assert.equal(
    deriveTargetRealStatus({
      percentage: 0,
      targetQuarter: "I",
      currentQuarter: "I",
      isUnsubmittedClosed: true,
    }),
    "Tidak Terlaporkan",
  )

  // QA 29-Point Regression Checks: HTTPS evidence enforcement, empty/repeated SS merge spans, upcoming preservation, unauthorized admin route
  assert.equal(checkEvidenceLink("http://drive.google.com/file/d/123").ok, false)
  assert.equal(checkEvidenceLink("https://drive.google.com/file/d/123").ok, true)

  const repeatedSpans = computeTableMergeSpans([
    { strategicGoal: "", programName: "Prog A" },
    { strategicGoal: "", programName: "Prog B" },
    { strategicGoal: "SS01", programName: "Prog C" },
    { strategicGoal: "SS01", programName: "Prog D" },
  ])
  assert.equal(repeatedSpans[0].goalSpan, 1)
  assert.equal(repeatedSpans[1].goalSpan, 1)
  assert.equal(repeatedSpans[2].goalSpan, 2)
  assert.equal(repeatedSpans[3].goalSpan, 0)

  const preservedSchedule = closeOtherQuarterFlags(
    {
      "2026-I": { startDate: "2026-01-01", deadline: "2026-03-31", open: true },
      "2026-II": { startDate: "2026-04-01", deadline: "2026-06-30", open: true },
    },
    "2026-I",
    Date.parse("2026-02-15T05:00:00.000Z"),
  )
  assert.equal(preservedSchedule["2026-II"].open, true)
  assert.equal(preservedSchedule["2026-II"].startDate, "2026-04-01")

  const staffAdminRoute = parseWorkspaceLocation("/admin/verifikasi-tw", "", "staff")
  assert.equal(staffAdminRoute.unauthorizedRoute, true)
  assert.equal(staffAdminRoute.menu, "Dashboard")

  // Real per-target breakdown on Dashboard
  const cond = summarizeQuarterRealCondition({
    quarter: "I",
    year: "2026",
    record: {
      ...serverBase.records[0],
      triwulanPrograms: [
        {
          id: "p1",
          strategicGoal: "SS01",
          program: "Program 1",
          sasaranList: [
            { ...createEmptyTriwulanSasaran("s1"), monthStart: "2026-01", monthEnd: "2026-03", percentage: "100" },
            { ...createEmptyTriwulanSasaran("s2"), monthStart: "2026-04", monthEnd: "2026-06", percentage: "40" },
            { ...createEmptyTriwulanSasaran("s3"), monthStart: "2026-04", monthEnd: "2026-06", percentage: "50" },
            { ...createEmptyTriwulanSasaran("s4"), monthStart: "2026-04", monthEnd: "2026-06", percentage: "60" },
          ],
        },
      ],
    },
  })
  assert.equal(cond.summaryText, "1 selesai, 3 belum selesai")

  // Revisi 3: WR I sees strictly 10 units; Rektor sees all 80 units
  const wr1Chart = computeIndukReportingSummaries({
    records: [],
    year: "2026",
    quarter: "I",
    leaderUnitId: "WR I",
  })
  const rektorChart = computeIndukReportingSummaries({
    records: [],
    year: "2026",
    quarter: "I",
    leaderUnitId: "Rektor",
  })
  assert.equal(wr1Chart.totalExpected, 10)
  assert.equal(rektorChart.totalExpected, 80)

  // P1.7: URL route round-trip for staff and admin menus
  assert.equal(menuToUrlPath("Isi Laporan Triwulan", "staff"), "/laporan-triwulan")
  assert.equal(parseWorkspaceLocation("/laporan-triwulan", "", "staff").menu, "Isi Laporan Triwulan")
  assert.equal(menuToUrlPath("Manajemen Akun", "admin"), "/admin/manajemen-akun")
  assert.equal(parseWorkspaceLocation("/admin/manajemen-akun", "", "admin").menu, "Manajemen Akun")
  assert.equal(parseWorkspaceLocation("/dokumen/LTW-I-2026-BPTI-PMA", "", "staff").docId, "LTW-I-2026-BPTI-PMA")
})

test("QA 17-point revision: original deadline, per-SS condition, monitoring parity, completion vs capaian, evidence counts, SK dup, merge safety, and notes prefix", () => {
  // 1. Original deadline preserved across reopen / extension
  const prevPeriod = { startDate: "2026-01-01", deadline: "2026-03-31", open: false }
  const extended = preserveOriginalPeriodDates(prevPeriod, {
    startDate: "2026-04-02",
    deadline: "2026-04-15",
    open: true,
  })
  assert.equal(extended.originalDeadline, "2026-03-31")
  assert.equal(resolveEffectiveOriginalDeadline(extended), "2026-03-31")
  const origCutoff = deadlineCutoff("2026-03-31")

  // On-time 100% stays Selesai even after period closes
  const onTimeStatus = deriveTargetRealStatus({
    percentage: 100,
    targetQuarter: "I",
    currentQuarter: "I",
    isTargetPeriodClosed: true,
    submittedAtMs: origCutoff - 60_000,
    originalDeadline: "2026-03-31",
  })
  assert.equal(onTimeStatus, "Selesai")

  // Late 100% (past original deadline) becomes Selesai Terlambat
  const lateStatus = deriveTargetRealStatus({
    percentage: 100,
    targetQuarter: "I",
    currentQuarter: "I",
    isTargetPeriodClosed: false,
    submittedAtMs: origCutoff + 60_000,
    originalDeadline: "2026-03-31",
  })
  assert.equal(lateStatus, "Selesai Terlambat")

  // 3. summarizeQuarterRealCondition includes perSs and perSasaran breakdowns
  const cond = summarizeQuarterRealCondition({
    quarter: "I",
    record: {
      id: "LTW-I-2026-BPTI-PMA",
      type: "Laporan Triwulan",
      title: "Laporan Realisasi Triwulan I",
      period: "Triwulan I · 2026",
      unit: "BPTI",
      status: "Disetujui",
      items: [],
      triwulanPrograms: [
        {
          id: "p1",
          strategicGoal: "Meningkatkan Mutu",
          program: "Program A",
          sasaranList: [
            { ...createEmptyTriwulanSasaran("s1"), target: "T1", monthStart: "2026-01", monthEnd: "2026-03", percentage: "100" },
            { ...createEmptyTriwulanSasaran("s2"), target: "T2", monthStart: "2026-04", monthEnd: "2026-06", percentage: "50" },
          ],
        },
      ],
    },
  })
  assert.equal(cond.perSs.length, 1)
  assert.equal(cond.perSasaran.length, 2)
  assert.equal(cond.perSs[0].selesai, 1)

  // 2 & 15. Monitoring counts parity + completionPercent vs capaianPercent
  const counts = computeMonitoringSummaryCounts([
    { id: "1", lateTrigger: "unsubmitted_period", realStatus: "Tidak Terlaporkan", unmappedOrg: false },
    { id: "2", lateTrigger: "incomplete_target", realStatus: "Tidak Terselesaikan", unmappedOrg: false },
    { id: "3", lateTrigger: "completed_late", realStatus: "Selesai Terlambat", unmappedOrg: false },
  ])
  assert.equal(counts.unsubmittedCount, 1)
  assert.equal(counts.incompleteCount, 1)
  assert.equal(counts.completedLateCount, 1)
  assert.equal(counts.attentionCount, 2)

  const skRec = {
    id: "SK-2026-BPTI-PMA",
    type: "Sasaran Kinerja",
    period: "Tahun 2026",
    unit: "BPTI",
    subUnit: "BPTI",
    parentUnit: "PMA",
    status: "Disetujui",
    items: [],
    criteriaData: [
      {
        id: "c1",
        name: "SS",
        strategy: {
          id: "st1",
          name: "SS",
          programs: [
            {
              id: "p1",
              name: "P1",
              sasaranList: [
                { id: "s1", sasaran: "T1", bulan_mulai: "2026-01", bulan_selesai: "2026-03" },
                { id: "s2", sasaran: "T2", bulan_mulai: "2026-01", bulan_selesai: "2026-03" },
              ],
            },
          ],
        },
      },
    ],
  }
  const syncedPrograms = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: skRec,
    allRecords: [skRec],
    year: "2026",
    quarter: "I",
    unitCode: "BPTI",
  })
  syncedPrograms[0].sasaranList[0].percentage = "100"
  syncedPrograms[0].sasaranList[1].percentage = "50"
  const overall = computeOverallCompletionSummary({
    records: [
      skRec,
      {
        id: "LTW-I-2026-BPTI-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPTI",
        subUnit: "BPTI",
        parentUnit: "PMA",
        status: "Disetujui",
        items: [],
        triwulanPrograms: syncedPrograms,
      },
    ],
    year: "2026",
    activeQuarter: "I",
    unitFilter: "BPTI",
  })
  assert.equal(overall.completionPercent, 50)
  assert.equal(overall.capaianPercent, 75)

  // 10. Evidence counts by status (approved / waiting / revision)
  const evCounts = summarizeEvidenceCountsByStatus(
    [
      {
        id: "LTW-I-2026-BPTI-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPTI",
        status: "Disetujui",
        items: [],
        triwulanPrograms: [
          { id: "p1", strategicGoal: "SS", program: "P1", sasaranList: [{ ...createEmptyTriwulanSasaran("s1"), evidence: "https://drive.google.com/a" }] },
        ],
      },
      {
        id: "LTW-I-2026-BPAA-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPAA",
        status: "Menunggu",
        items: [],
        triwulanPrograms: [
          { id: "p2", strategicGoal: "SS", program: "P2", sasaranList: [{ ...createEmptyTriwulanSasaran("s2"), evidence: "https://drive.google.com/b" }] },
        ],
      },
      {
        id: "LTW-I-2026-BPAS-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPAS",
        status: "Revisi",
        items: [],
        triwulanPrograms: [
          { id: "p3", strategicGoal: "SS", program: "P3", sasaranList: [{ ...createEmptyTriwulanSasaran("s3"), evidence: "https://drive.google.com/c" }] },
        ],
      },
    ],
    { year: "2026" },
  )
  assert.equal(evCounts.approved.total, 1)
  assert.equal(evCounts.waiting.total, 1)
  assert.equal(evCounts.revision.total, 1)
  assert.equal(evCounts.total.total, 3)

  // 5. validateRevisionEdits rejects exact duplicate SK rows ("-" == "")
  const dupSkErr = validateRevisionEdits(
    {
      id: "SK-2026-BPTI-PMA",
      type: "Sasaran Kinerja",
      title: "SK",
      period: "Tahun 2026",
      unit: "BPTI",
      status: "Revisi",
      items: [],
      criteriaData: [
        {
          id: "c1",
          name: "SS 1",
          strategy: {
            id: "st1",
            name: "SS 1",
            programs: [
              {
                id: "p1",
                name: "Prog A",
                sasaranList: [
                  { id: "s1", sasaran: "Target A", bulan_mulai: "2026-01", bulan_selesai: "2026-03", keterangan: "" },
                  { id: "s2", sasaran: "Target A", bulan_mulai: "2026-01", bulan_selesai: "2026-03", keterangan: "-" },
                ],
              },
            ],
          },
        },
      ],
    },
    {},
  )
  assert.ok(dupSkErr && dupSkErr.includes("Duplikat"))

  // 1 & 6. mergeReportingStates preserves originalDeadline and does not resurrect deleted years
  const merged = mergeReportingStates(
    {
      year: "2026",
      quarter: "I",
      availableYears: ["2026"],
      deletedYears: ["2099"],
      periods: {
        "2026-I": { startDate: "2026-04-02", deadline: "2026-04-15", originalDeadline: "2026-03-31", open: true },
      },
      records: [],
    },
    {
      year: "2026",
      quarter: "I",
      availableYears: ["2026", "2099"],
      periods: {
        "2026-I": { startDate: "2026-04-02", deadline: "2026-04-20", open: true },
      },
      records: [],
    },
  )
  assert.equal(merged.periods["2026-I"].originalDeadline, "2026-03-31")
  assert.equal((merged.availableYears ?? []).includes("2099"), false)

  // 17. TW IV note prefix not duplicated
  const noteTxt = buildTriwulanNotesText({
    lateStatus: "Tidak Terselesaikan",
    notes: "[Tidak Terselesaikan] Sudah dicatat",
  })
  assert.equal((noteTxt.match(/Tidak Terselesaikan/g) ?? []).length, 1)

  // 17. PRODI superior/position label has no duplicate phrase
  const superior = resolveUnitSuperiorLabel("Prodi S1-TI", "FTEN")
  assert.equal(/Program Studi\s+Program Studi/i.test(superior), false)
})

test("QA 9 remaining items: same-quarter originalDeadline, no false-positive on-time, aggregate per-SS, expired state, cross-year residual isolation, archive dedup before filter, note stripping, notification tombstones", () => {
  const origCutoff = deadlineCutoff("2026-03-31")
  const afterOrig = origCutoff + 120_000

  // 1a. computeLateStatus marks same-quarter submission past originalDeadline as late
  assert.equal(
    computeLateStatus({
      currentQuarter: "I",
      targetQuarter: "I",
      percentage: 100,
      originalDeadline: "2026-03-31",
      submittedAtMs: afterOrig,
      nowMs: afterOrig,
    }),
    "Pencapaian Terlambat",
  )
  assert.equal(
    computeLateStatus({
      currentQuarter: "I",
      targetQuarter: "I",
      percentage: 50,
      originalDeadline: "2026-03-31",
      submittedAtMs: afterOrig,
      nowMs: afterOrig,
    }),
    "Terlambat",
  )

  // 1b. getPeriodState returns expired when !open && !closedByAdmin && past deadline
  const expiredState = getPeriodState(
    { startDate: "2026-01-01", deadline: "2026-03-31", open: false, closedByAdmin: false },
    afterOrig,
  )
  assert.equal(expiredState.status, "expired")

  // 1c. "Buka Susulan" (open, empty deadline, preserved originalDeadline) surfaces originalDeadline
  const susulanPeriod = {
    startDate: "2026-01-01",
    deadline: "",
    originalDeadline: "2026-03-31",
    open: true,
  }
  assert.ok(formatDeadlineSummary(susulanPeriod, afterOrig).includes("31"))
  const susulanCard = getDeadlineCardModel(susulanPeriod, afterOrig)
  assert.ok(
    `${susulanCard.title} ${susulanCard.headline} ${susulanCard.countdownHighlight} ${susulanCard.countdownSuffix}`.includes("31") ||
      `${susulanCard.title} ${susulanCard.headline} ${susulanCard.countdownHighlight} ${susulanCard.countdownSuffix}`.toLowerCase().includes("asli"),
  )

  // 1d. On-time approved 100% row stays Selesai even after originalDeadline passes
  const onTimeCond = summarizeQuarterRealCondition({
    quarter: "I",
    year: "2026",
    nowMs: afterOrig,
    periods: {
      "2026-I": {
        startDate: "2026-01-01",
        deadline: "2026-04-15",
        originalDeadline: "2026-03-31",
        open: true,
      },
    },
    record: {
      id: "LTW-I-2026-BPTI-PMA",
      type: "Laporan Triwulan",
      title: "Laporan Realisasi Triwulan I",
      period: "Triwulan I · 2026",
      unit: "BPTI",
      status: "Disetujui",
      firstSubmittedAt: new Date(origCutoff - 60_000).toISOString(),
      items: [],
      triwulanPrograms: [
        {
          id: "p1",
          strategicGoal: "Meningkatkan Mutu",
          program: "Program A",
          sasaranList: [
            {
              ...createEmptyTriwulanSasaran("s1"),
              target: "T1",
              monthStart: "2026-01",
              monthEnd: "2026-03",
              percentage: "100",
              completedInQuarter: "I",
            },
          ],
        },
      ],
    },
  })
  assert.equal(onTimeCond.selesai, 1)
  assert.equal(onTimeCond.selesaiTerlambat, 0)

  // 3. aggregateQuarterRealCondition merges multiple units and sorts SS01, SS02 numerically
  const goals = [
    { id: "g2", code: "SS02", name: "Riset Unggul", active: true },
    { id: "g1", code: "SS01", name: "Mutu Akademik", active: true },
  ]
  const agg = aggregateQuarterRealCondition({
    quarter: "I",
    year: "2026",
    strategicGoals: goals,
    nowMs: origCutoff - 60_000,
    records: [
      {
        id: "LTW-I-2026-BPTI-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPTI",
        subUnit: "BPTI",
        status: "Disetujui",
        items: [],
        triwulanPrograms: [
          {
            id: "p2",
            strategicGoal: "Riset Unggul",
            program: "R1",
            sasaranList: [
              { ...createEmptyTriwulanSasaran("s1"), target: "RT1", percentage: "50", monthStart: "2026-01", monthEnd: "2026-03" },
            ],
          },
        ],
      },
      {
        id: "LTW-I-2026-BPAA-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPAA",
        subUnit: "BPAA",
        status: "Disetujui",
        items: [],
        triwulanPrograms: [
          {
            id: "p1",
            strategicGoal: "Mutu Akademik",
            program: "M1",
            sasaranList: [
              { ...createEmptyTriwulanSasaran("s2"), target: "MT1", percentage: "100", monthStart: "2026-01", monthEnd: "2026-03" },
            ],
          },
        ],
      },
    ],
  })
  assert.equal(agg.unitCount, 2)
  assert.equal(agg.total, 2)
  assert.equal(agg.completionPercent, 50)
  assert.equal(agg.averagePercent, 75)
  assert.deepEqual(
    agg.perSs.map((s) => s.ssCode),
    ["SS01", "SS02"],
  )

  // 2. Cross-year residual unmapped unit does NOT leak from 2096 into 2095
  const residualRecords = [
    {
      id: "LTW-I-2096-QA2096A-PMA",
      type: "Laporan Triwulan",
      period: "Triwulan I · 2096",
      unit: "QA2096A",
      subUnit: "QA2096A",
      status: "Disetujui",
      unsubmittedClosed: true,
      items: [],
      triwulanPrograms: [],
    },
  ]
  const late2095 = collectLateTriwulanItems({
    records: residualRecords,
    periods: {
      "2095-I": { startDate: "2095-01-01", deadline: "2095-03-31", open: false, closedByAdmin: true },
    },
    year: "2095",
    activeYear: "2095",
    activeQuarter: "I",
    nowMs: deadlineCutoff("2095-04-05"),
  })
  assert.equal(
    late2095.some((item) => item.subUnit === "QA2096A"),
    false,
    "Unmapped residual unit from 2096 must not leak into 2095 monitoring",
  )

  // 6 (orig #10). Archive deduplicates latest non-draft per unit+period BEFORE status filter
  const dupEvRecords = [
    {
      id: "LTW-I-2026-BPTI-OLD",
      type: "Laporan Triwulan",
      period: "Triwulan I · 2026",
      unit: "BPTI",
      subUnit: "BPTI",
      status: "Revisi",
      updatedAt: "2026-03-10T01:00:00.000Z",
      items: [],
      triwulanPrograms: [
        { id: "p1", strategicGoal: "SS", program: "P1", sasaranList: [{ ...createEmptyTriwulanSasaran("s1"), evidence: "https://drive.google.com/old" }] },
      ],
    },
    {
      id: "LTW-I-2026-BPTI-NEW",
      type: "Laporan Triwulan",
      period: "Triwulan I · 2026",
      unit: "BPTI",
      subUnit: "BPTI",
      status: "Disetujui",
      updatedAt: "2026-03-11T01:00:00.000Z",
      items: [],
      triwulanPrograms: [
        { id: "p1", strategicGoal: "SS", program: "P1", sasaranList: [{ ...createEmptyTriwulanSasaran("s1"), evidence: "https://drive.google.com/new" }] },
      ],
    },
  ]
  const evSummary = summarizeEvidenceCountsByStatus(dupEvRecords, { year: "2026" })
  const evAll = collectEvidenceArchiveByStatus(dupEvRecords, { year: "2026", status: "all" })
  const evRev = collectEvidenceArchiveByStatus(dupEvRecords, { year: "2026", status: "Revisi" })
  assert.equal(evSummary.total.total, 1)
  assert.equal(evSummary.approved.total, 1)
  assert.equal(evSummary.revision.total, 0)
  assert.equal(evAll.length, 1)
  assert.equal(evRev.length, 0)

  // 9 (orig #17). stripLegacyTriwulanNote strips stacked brackets, plain prefixes, and Selesai di TW X
  assert.equal(
    stripLegacyTriwulanNote("[Tidak Terselesaikan] [Tidak Terselesaikan] Selesai di Triwulan II - Catatan inti"),
    "Catatan inti",
  )
  assert.equal(
    stripLegacyTriwulanNote("Tidak Terselesaikan: Perlu lanjutan"),
    "Perlu lanjutan",
  )

  // 5 (orig #8) & 7 (orig #11). mergeReportingStates respects deletedNotificationIds & non-admin isolation
  const mergedSafe = mergeReportingStates(
    {
      year: "2026",
      quarter: "II",
      periods: {
        "2026-I": { startDate: "2026-01-01", deadline: "2026-03-31", open: false },
      },
      records: [],
      notifications: [],
      deletedNotificationIds: { "notif-del-1": "2026-04-01T00:00:00.000Z" },
    },
    {
      year: "2025",
      quarter: "I",
      periods: {
        "2026-I": { startDate: "2026-01-01", deadline: "2026-04-15", open: true },
      },
      records: [],
      notifications: [
        { id: "notif-del-1", recipient: "staff", category: "admin_reminder", title: "Lama", message: "Lama", createdAt: "2026-03-01T00:00:00.000Z" },
      ],
    },
    { isNonAdminCaller: true },
  )
  assert.equal(mergedSafe.year, "2026")
  assert.equal(mergedSafe.quarter, "II")
  assert.equal(mergedSafe.periods["2026-I"].deadline, "2026-03-31")
  assert.equal(
    (mergedSafe.notifications ?? []).some((n) => n.id === "notif-del-1"),
    false,
  )
})

test("QA round-2 (7 items): timestamp parsing, reset expired deadline, legacy items & SS aggregation, master dup, reviseRecord cleanup", () => {
  // 1a. parseSentAtTimestamp handles abbreviated Indonesian months, pukul, MM/DD swap, WITA/WIT
  assert.ok(parseSentAtTimestamp("18 Des 2026, 09.15 WIB") > 0)
  assert.ok(parseSentAtTimestamp("18 Desember 2026 pukul 09.15 WIB") > 0)
  const wib = parseSentAtTimestamp("18 Des 2026, 09.00 WIB")
  const wita = parseSentAtTimestamp("18 Des 2026, 10.00 WITA")
  const wit = parseSentAtTimestamp("18 Des 2026, 11.00 WIT")
  assert.equal(wib, wita)
  assert.equal(wib, wit)
  const usDate = parseSentAtTimestamp("12/18/2026, 9:15:00 AM")
  assert.equal(new Date(usDate).getUTCFullYear(), 2026)

  // 1b. Reset expired period with preserved originalDeadline stays expired & closed for overdue
  const afterMar = deadlineCutoff("2026-04-05")
  const resetExpired = {
    startDate: "",
    deadline: "",
    originalDeadline: "2026-03-31",
    open: false,
    closedByAdmin: false,
  }
  assert.equal(getPeriodState(resetExpired, afterMar).status, "expired")
  assert.equal(isPeriodClosedForOverdue(resetExpired, afterMar), true)

  // 1c. closeOtherQuarterFlags preserves expired without forcing closedByAdmin: true
  const closedFlags = closeOtherQuarterFlags(
    {
      "2026-I": { startDate: "2026-01-01", deadline: "2026-03-31", open: true, closedByAdmin: false },
      "2026-II": { startDate: "2026-04-01", deadline: "2026-06-30", open: true, closedByAdmin: false },
    },
    "2026-II",
    afterMar,
  )
  assert.equal(Boolean(closedFlags["2026-I"].closedByAdmin), false)

  // 1d. TW I target viewed in 2027 without TW IV does NOT turn retroactively into Tidak Terselesaikan
  const tw1Future = summarizeQuarterRealCondition({
    quarter: "I",
    year: "2026",
    nowMs: deadlineCutoff("2027-02-01"),
    periods: {
      "2026-I": { startDate: "2026-01-01", deadline: "2026-03-31", open: false, closedByAdmin: true },
      "2026-III": { startDate: "2026-07-01", deadline: "2026-09-30", open: false, closedByAdmin: true },
    },
    record: {
      id: "LTW-I-2026-BPTI-PMA",
      type: "Laporan Triwulan",
      period: "Triwulan I · 2026",
      unit: "BPTI",
      status: "Disetujui",
      firstSubmittedAt: "2026-03-20T03:00:00.000Z",
      items: [],
      triwulanPrograms: [
        {
          id: "p1",
          strategicGoal: "Mutu",
          program: "P1",
          sasaranList: [
            { ...createEmptyTriwulanSasaran("s1"), target: "T3", percentage: "20", monthStart: "2026-07", monthEnd: "2026-09" },
          ],
        },
      ],
    },
  })
  assert.equal(tw1Future.tidakTerselesaikan, 0)
  assert.equal(tw1Future.belumSelesai, 1)

  // 1e. Future quarter (open: false, !closedByAdmin, no deadline) is NOT closed for unsubmitted trigger
  assert.equal(
    isQuarterClosedForUnsubmittedTrigger({
      period: { startDate: "", deadline: "", open: false, closedByAdmin: false },
      quarter: "III",
      activeQuarter: "I",
      nowMs: deadlineCutoff("2026-02-15"),
    }),
    false,
  )

  // 1f. buildTriwulanNotesText emits [Tidak Terlaporkan] when realStatus is Tidak Terlaporkan
  assert.ok(
    buildTriwulanNotesText({ notes: "", realStatus: "Tidak Terlaporkan" }).includes(
      "[Tidak Terlaporkan]",
    ),
  )

  // 2. aggregateQuarterRealCondition: allowedSubUnits: [] -> 0; prefixed SS01 merges; unmatched don't collide; unsubmittedClosed excluded from unitCount
  const emptyAgg = aggregateQuarterRealCondition({
    quarter: "I",
    year: "2026",
    allowedSubUnits: [],
    records: [
      {
        id: "LTW-I-2026-BPTI-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPTI",
        subUnit: "BPTI",
        status: "Disetujui",
        items: [],
        triwulanPrograms: [
          { id: "p1", strategicGoal: "Mutu", program: "P1", sasaranList: [{ ...createEmptyTriwulanSasaran("s1"), target: "T", percentage: "100" }] },
        ],
      },
    ],
  })
  assert.equal(emptyAgg.unitCount, 0)
  assert.equal(emptyAgg.total, 0)

  const multiAgg = aggregateQuarterRealCondition({
    quarter: "I",
    year: "2026",
    strategicGoals: [{ id: "g1", code: "SS01", name: "Mutu Akademik", active: true }],
    nowMs: deadlineCutoff("2026-03-15"),
    records: [
      {
        id: "LTW-I-2026-BPTI-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPTI",
        subUnit: "BPTI",
        status: "Disetujui",
        items: [],
        triwulanPrograms: [
          { id: "p1", strategicGoal: "SS01 - Mutu Akademik", program: "P1", sasaranList: [{ ...createEmptyTriwulanSasaran("s1"), target: "T1", percentage: "100" }] },
          { id: "p2", strategicGoal: "Custom Alpha", program: "P2", sasaranList: [{ ...createEmptyTriwulanSasaran("s2"), target: "T2", percentage: "50" }] },
        ],
      },
      {
        id: "LTW-I-2026-BPAA-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPAA",
        subUnit: "BPAA",
        status: "Disetujui",
        items: [],
        triwulanPrograms: [
          { id: "p3", strategicGoal: "Mutu Akademik", program: "P3", sasaranList: [{ ...createEmptyTriwulanSasaran("s3"), target: "T3", percentage: "0" }] },
          { id: "p4", strategicGoal: "Custom Beta", program: "P4", sasaranList: [{ ...createEmptyTriwulanSasaran("s4"), target: "T4", percentage: "50" }] },
        ],
      },
      {
        id: "LTW-I-2026-BPAS-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPAS",
        subUnit: "BPAS",
        status: "Disetujui",
        unsubmittedClosed: true,
        items: [],
        triwulanPrograms: [],
      },
    ],
  })
  assert.equal(multiAgg.unitCount, 2)
  assert.equal(multiAgg.unreportedUnitCount, 1)
  const ss01Bucket = multiAgg.perSs.find((b) => b.ssCode === "SS01")
  assert.equal(ss01Bucket?.total, 2)
  const customCodes = multiAgg.perSs.filter((b) => b.ssCode !== "SS01").map((b) => b.ssCode)
  assert.equal(new Set(customCodes).size, 2)

  // 2b. computeOverallCompletionSummary avoids rounding drift (100/3 * 3)
  const precisionSk = {
    id: "SK-2026-BPTI-PMA",
    type: "Sasaran Kinerja",
    period: "Tahun 2026",
    unit: "BPTI",
    subUnit: "BPTI",
    status: "Disetujui",
    items: [],
    criteriaData: [
      {
        id: "c1",
        name: "Mutu Akademik",
        strategy: {
          id: "st1",
          name: "Mutu Akademik",
          programs: [
            {
              id: "p1",
              name: "P1",
              sasaranList: [
                { id: "s1", sasaran: "T1", bulanMulai: "01", bulanSelesai: "03", keterangan: "" },
                { id: "s2", sasaran: "T2", bulanMulai: "01", bulanSelesai: "03", keterangan: "" },
                { id: "s3", sasaran: "T3", bulanMulai: "01", bulanSelesai: "03", keterangan: "" },
              ],
            },
          ],
        },
      },
    ],
  }
  const precisionSummary = computeOverallCompletionSummary({
    records: [
      precisionSk,
      {
        id: "LTW-I-2026-BPTI-PMA",
        type: "Laporan Triwulan",
        period: "Triwulan I · 2026",
        unit: "BPTI",
        subUnit: "BPTI",
        status: "Disetujui",
        items: [],
        triwulanPrograms: [
          {
            id: "p1",
            strategicGoal: "SS01",
            program: "P1",
            sasaranList: [
              { ...createEmptyTriwulanSasaran("s1"), target: "T1", percentage: "100" },
              { ...createEmptyTriwulanSasaran("s2"), target: "T2", percentage: "0" },
              { ...createEmptyTriwulanSasaran("s3"), target: "T3", percentage: "0" },
            ],
          },
        ],
      },
    ],
    year: "2026",
    activeQuarter: "I",
    overdueQuarter: "I",
    allowedSubUnits: ["BPTI"],
  })
  assert.equal(precisionSummary.evaluatedUnits, 1)

  // 3. addMasterStrategicGoal rejects equivalent SS-01 code & extra-whitespace duplicate name
  const dupCode = addMasterStrategicGoal(
    [{ id: "g1", code: "SS01", name: "Mutu A", active: true }],
    { code: "SS-01", name: "Lain", active: true },
  )
  assert.equal(dupCode.ok, false)
  const dupName = addMasterStrategicGoal(
    [{ id: "g1", code: "SS01", name: "Mutu A", active: true }],
    { code: "SS02", name: "Mutu   A", active: true },
  )
  assert.equal(dupName.ok, false)
})

test("QA round-3 (6 remaining items): reporting-deadline lateness, shortening, carryover, timestamp, SK dup notes, stale goalId, delta_v1 patch, legacy dedup, and per-SS unreported", () => {
  // 1. TW I late submission with default bulanSelesai = 2096-12 (targetQ = IV)
  const latePeriods = {
    "2096-I": {
      startDate: "2026-12-01",
      deadline: "2026-12-25",
      originalStartDate: "2026-12-01",
      originalDeadline: "2026-12-10",
      open: true,
      closedByAdmin: false,
    },
    "2096-II": { startDate: "2027-01-01", deadline: "2027-03-31", open: false, closedByAdmin: false },
    "2096-IV": { startDate: "2096-10-01", deadline: "2096-12-31", open: false, closedByAdmin: false },
  }
  const lateSubmitMs = Date.parse("2026-12-18T10:00:00+07:00")
  const sk2096 = {
    id: "SK-2096-BPTI-PMA",
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja 2096",
    period: "Tahun 2096",
    unit: "BPTI",
    parentUnit: "PMA",
    subUnit: "BPTI",
    sentAt: "01/12/2026, 09.00.00",
    status: "Disetujui",
    progress: 100,
    items: [],
    criteriaData: [
      {
        id: "c1",
        name: "Mutu",
        strategy: { id: "s1", name: "Mutu", programs: [] },
        strategies: [
          {
            id: "s1",
            strategicGoalId: "ss-itpln-2026-01",
            name: DEFAULT_STRATEGIC_GOALS[0].name,
            programs: [
              {
                id: "p1",
                name: "Program 100",
                sasaranList: [
                  { id: "t1", sasaran: "Target 100", bulan_mulai: "2096-01", bulan_selesai: "2096-12", keterangan: "" },
                ],
              },
              {
                id: "p2",
                name: "Program 50",
                sasaranList: [
                  { id: "t2", sasaran: "Target 50", bulan_mulai: "2096-01", bulan_selesai: "2096-12", keterangan: "" },
                ],
              },
            ],
          },
        ],
      },
    ],
  }
  const tw1LateProgs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk2096,
      allRecords: [sk2096],
      year: "2096",
      quarter: "I",
      unitCode: "BPTI",
      periods: latePeriods,
      nowMs: lateSubmitMs,
    }),
  )
  fillRow(tw1LateProgs[0].sasaranList[0], { percentage: "100" })
  fillRow(tw1LateProgs[1].sasaranList[0], { percentage: "50", obstacle: "K", solution: "R", solutionTime: "Jan" })
  const tw1LateRec = {
    id: "LTW-I-2096-BPTI-PMA",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan I",
    period: "Triwulan I · 2096",
    unit: "BPTI",
    parentUnit: "PMA",
    subUnit: "BPTI",
    sentAt: "18/12/2026, 10.00.00",
    submittedAt: "2026-12-18T10:00:00+07:00",
    firstSubmittedAt: "2026-12-18T10:00:00+07:00",
    status: "Disetujui",
    progress: 100,
    items: [],
    triwulanPrograms: tw1LateProgs,
  }
  const condTw1 = summarizeQuarterRealCondition({
    record: tw1LateRec,
    quarter: "I",
    year: "2096",
    periods: latePeriods,
    strategicGoals: DEFAULT_STRATEGIC_GOALS,
    allRecords: [sk2096, tw1LateRec],
    nowMs: lateSubmitMs,
  })
  assert.equal(condTw1.selesaiTerlambat, 1)
  assert.equal(condTw1.belumSelesaiTerlewat, 1)

  const lateItems = collectLateTriwulanItems({
    records: [sk2096, tw1LateRec],
    periods: latePeriods,
    year: "2096",
    activeQuarter: "I",
    sessionSubUnit: "BPTI",
    nowMs: lateSubmitMs,
  })
  const lateCounts = computeMonitoringSummaryCounts(lateItems)
  assert.equal(lateCounts.completedLateCount, 1)
  assert.equal(lateCounts.incompleteCount, 1)

  // 2. Shortening originalDeadline is honored; extending later keeps the shorter originalDeadline
  const shortened = preserveOriginalPeriodDates(
    { startDate: "2026-12-01", deadline: "2026-12-31", originalDeadline: "2026-12-31", open: true },
    { startDate: "2026-12-01", deadline: "2026-12-10", open: true },
  )
  assert.equal(shortened.originalDeadline, "2026-12-10")
  const extended = preserveOriginalPeriodDates(shortened, {
    startDate: "2026-12-01",
    deadline: "2026-12-25",
    open: true,
  })
  assert.equal(extended.originalDeadline, "2026-12-10")

  // 3. Locked carryover 100% row from late TW I viewed in TW II recomputes to Selesai Terlambat when allRecords passed
  const tw2CarryProgs = structuredClone(
    syncTriwulanFromApprovedAnnual({
      existingPrograms: [],
      approvedRecord: sk2096,
      allRecords: [sk2096, tw1LateRec],
      year: "2096",
      quarter: "II",
      unitCode: "BPTI",
      periods: latePeriods,
      nowMs: Date.parse("2027-01-15T10:00:00+07:00"),
    }),
  )
  const tw2Rec = {
    id: "LTW-II-2096-BPTI-PMA",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan II",
    period: "Triwulan II · 2096",
    unit: "BPTI",
    parentUnit: "PMA",
    subUnit: "BPTI",
    sentAt: "15/01/2027, 10.00.00",
    submittedAt: "2027-01-15T10:00:00+07:00",
    status: "Menunggu",
    progress: 100,
    items: [],
    triwulanPrograms: tw2CarryProgs,
  }
  const tw2Rows = getTriwulanDisplayRows(tw2Rec, {
    periods: latePeriods,
    allRecords: [sk2096, tw1LateRec, tw2Rec],
    nowMs: Date.parse("2027-01-15T10:00:00+07:00"),
  })
  assert.equal(tw2Rows[0].sasaran.lateStatus, "Pencapaian Terlambat")

  // 4. parseSentAtTimestamp handles DD/MM/YYYY with 12-hour AM/PM and dot time separator
  const parsedPm = parseSentAtTimestamp("18/12/2026, 11.36.25 PM")
  assert.ok(parsedPm > 0)
  const pmDate = new Date(parsedPm)
  assert.equal(pmDate.getUTCFullYear(), 2026)
  assert.equal(pmDate.getUTCMonth(), 11)
  assert.equal(pmDate.getUTCDate(), 18)

  // 5. areSasaranNotesConflicting rejects identical or empty optional notes, allows two distinct non-empty notes
  assert.equal(areSasaranNotesConflicting("QA A", ""), true)
  assert.equal(areSasaranNotesConflicting("", "QA A"), true)
  assert.equal(areSasaranNotesConflicting("QA A", "--"), true)
  assert.equal(areSasaranNotesConflicting("QA A", "QA A"), true)
  assert.equal(areSasaranNotesConflicting("QA A", "QA B"), false)

  // 6. normalizeStrategicGoalMatchKey ignores stale strategicGoalId when rawName disagrees
  const goals = [
    { id: "ss-itpln-2026-01", code: "SS01", name: "Academic Excellence", active: true },
    { id: "ss-itpln-2026-02", code: "SS02", name: "Research & Publication", active: true },
  ]
  assert.equal(
    normalizeStrategicGoalMatchKey("Research & Publication", "ss-itpln-2026-01", goals),
    "research & publication",
  )

  // 7. reviseRecord clears strategicGoalId when Sasaran Strategis name changes
  const skItems = buildSasaranKinerjaItems(sk2096.criteriaData)
  const ssIdx = skItems.findIndex((it) => it.label === "Sasaran Strategis")
  const revisedSk = reviseRecord(
    { ...sk2096, status: "Revisi", items: skItems },
    { [ssIdx]: "Research & Publication" },
    { actor: "BPTI" },
  )
  assert.equal(revisedSk.criteriaData[0].strategies[0].strategicGoalId, undefined)

  // 8. computeReportingStatePatch + applyReportingStatePatch round-trip, non-admin isolation & tombstone cap
  const baseState = {
    year: "2026",
    quarter: "I",
    availableYears: ["2026"],
    periods: { "2026-I": { startDate: "2026-01-01", deadline: "2026-03-31", open: true } },
    records: [tw1LateRec],
    strategicGoals: goals,
    deletedRecordIds: {},
    notifications: [],
  }
  assert.equal(isEmptyReportingStatePatch(computeReportingStatePatch(baseState, baseState)), true)
  const nextYearState = { ...baseState, availableYears: ["2098", "2026"] }
  const yearPatch = computeReportingStatePatch(baseState, nextYearState)
  assert.deepEqual(yearPatch.availableYears, ["2098", "2026"])
  assert.equal(yearPatch.recordsUpsert, undefined)
  const appliedYear = applyReportingStatePatch(baseState, yearPatch)
  assert.equal(appliedYear.changed, true)
  assert.deepEqual(appliedYear.state.availableYears, ["2098", "2026"])
  const blockedNonAdmin = applyReportingStatePatch(baseState, {
    kind: "delta_v1",
    periodsSet: { "2026-I": { startDate: "2026-01-01", deadline: "2026-12-31", open: false } },
  }, { isNonAdminCaller: true, actorUnit: "BPTI" })
  assert.equal(blockedNonAdmin.serverAdjusted, true)
  assert.equal(blockedNonAdmin.changed, false)
  assert.equal(blockedNonAdmin.state.periods["2026-I"].deadline, "2026-03-31")
  const hugeTombstones = {}
  for (let i = 0; i < 2050; i += 1) {
    hugeTombstones[`DRAF-${i}`] = new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString()
  }
  const capped = applyReportingStatePatch(
    { ...baseState, deletedRecordIds: hugeTombstones },
    { kind: "delta_v1", deletedRecordIdsSet: { "DRAF-NEW": "2027-01-01T00:00:00.000Z" } },
  )
  assert.equal(Object.keys(capped.state.deletedRecordIds).length, 1500)
  assert.ok(capped.state.deletedRecordIds["DRAF-NEW"])

  // 9. Deleted residual unit does not emit phantom Tidak Terlaporkan in empty closed quarters
  const closedTwoQ = {
    "2091-I": { startDate: "2026-01-01", deadline: "2026-01-15", open: false, closedByAdmin: true },
    "2091-II": { startDate: "2026-02-01", deadline: "2026-02-15", open: false, closedByAdmin: true },
  }
  const deletedQaSk = {
    ...sk2096,
    id: "SK-2091-QAGHOST-FTEN",
    period: "Tahun 2091",
    unit: "QAGHOST",
    subUnit: "QAGHOST",
    parentUnit: "FTEN",
  }
  const deletedQaTw1 = {
    ...tw1LateRec,
    id: "LTW-I-2091-QAGHOST-FTEN",
    period: "Triwulan I · 2091",
    unit: "QAGHOST",
    subUnit: "QAGHOST",
    parentUnit: "FTEN",
    sentAt: "10/01/2026, 09.00.00",
    submittedAt: "2026-01-10T09:00:00+07:00",
    firstSubmittedAt: "2026-01-10T09:00:00+07:00",
    triwulanPrograms: tw1LateProgs.map((p) => ({
      ...p,
      sasaranList: p.sasaranList.map((s) => ({ ...s, percentage: "100" })),
    })),
  }
  const ghostItems = collectLateTriwulanItems({
    records: [deletedQaSk, deletedQaTw1],
    periods: closedTwoQ,
    year: "2091",
    activeQuarter: "II",
    nowMs: Date.parse("2026-03-01T00:00:00Z"),
  }).filter((e) => e.unit === "QAGHOST" || e.subUnit === "QAGHOST")
  assert.equal(ghostItems.some((e) => e.lateTrigger === "unsubmitted_period" && e.targetQuarter === "II"), false)

  // 10. aggregateQuarterRealCondition counts tidakTerlaporkan for missing allowedSubUnits on closed period
  const agg = aggregateQuarterRealCondition({
    records: [sk2096],
    quarter: "I",
    year: "2091",
    periods: closedTwoQ,
    strategicGoals: goals,
    allowedSubUnits: ["BPTI", "BAUM"],
    nowMs: Date.parse("2026-03-01T00:00:00Z"),
  })
  assert.equal(agg.tidakTerlaporkan, 2)

  // 11. Closed period without originalDeadline does not falsely mark on-quarter 100% row as Selesai Terlambat
  const noOrigRes = deriveTargetRealStatus({
    currentQuarter: "I",
    targetQuarter: "I",
    percentage: 100,
    isSubmitted: true,
    isActiveInQuarter: true,
    isTargetPeriodClosed: true,
    submittedAtMs: Date.parse("2026-03-20T10:00:00+07:00"),
    nowMs: Date.parse("2026-04-10T10:00:00+07:00"),
  })
  assert.equal(noOrigRes, "Selesai")
})

test("Period rules: Revisi blocks opening, 0 submissions & quarter jumps allowed, legacy ghosts stripped", () => {
  const now = Date.parse("2026-06-10T10:00:00+07:00")
  const closedPeriods = {
    "2026-I": { startDate: "", deadline: "", open: false, closedByAdmin: true },
    "2026-II": { startDate: "", deadline: "", open: false, closedByAdmin: true },
    "2026-III": { startDate: "", deadline: "", open: false },
    "2026-IV": { startDate: "", deadline: "", open: false },
  }

  // 1. 0 units reported in TW I -> jumping straight to TW III is allowed
  const jumpZero = validateQuarterOpenRequest({
    targetSlotKey: "2026-III",
    nextPeriod: { startDate: "", deadline: "", open: true },
    periods: closedPeriods,
    records: [],
    now,
  })
  assert.equal(jumpZero.ok, true)

  // 2. Revisi report in TW I blocks opening TW II and TW III
  const revRecord = {
    id: "LTW-I-2026-BAUM-Rektorat",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan I",
    period: "Triwulan I · 2026",
    unit: "BAUM",
    subUnit: "BAUM",
    parentUnit: "Rektorat",
    sentAt: "20/03/2026, 09.00.00",
    status: "Revisi",
    progress: 50,
    items: [],
  }
  const blockedByRev = validateQuarterOpenRequest({
    targetSlotKey: "2026-III",
    nextPeriod: { startDate: "", deadline: "", open: true },
    periods: closedPeriods,
    records: [revRecord],
    now,
  })
  assert.equal(blockedByRev.ok, false)
  assert.equal(blockedByRev.code, "pending_validation")
  assert.equal(blockedByRev.revisionCount, 1)
  assert.equal(blockedByRev.waitingCount, 0)
  assert.deepEqual(blockedByRev.pendingQuarters, ["I"])

  // 3. Pending report in a different year (2025) does NOT block opening 2026-II
  const pending2025 = {
    ...revRecord,
    id: "LTW-IV-2025-BAUM-Rektorat",
    period: "Triwulan IV · 2025",
    status: "Menunggu",
  }
  const otherYearAllowed = validateQuarterOpenRequest({
    targetSlotKey: "2026-II",
    nextPeriod: { startDate: "", deadline: "", open: true },
    periods: closedPeriods,
    records: [pending2025],
    now,
  })
  assert.equal(otherYearAllowed.ok, true)

  // 4. stripLegacyPendingUnsubmittedRecords and mergeReportingStates drop legacy unsubmittedClosed Menunggu rows
  const legacyPending = {
    ...revRecord,
    id: "LTW-I-2026-SPI-Rektor",
    unit: "SPI",
    subUnit: "SPI",
    status: "Menunggu",
    unsubmittedClosed: true,
  }
  const approvedLegacy = {
    ...legacyPending,
    id: "LTW-I-2026-PJM-Rektor",
    unit: "PJM",
    subUnit: "PJM",
    status: "Disetujui",
    unsubmittedClosed: true,
  }
  const stripped = stripLegacyPendingUnsubmittedRecords([
    revRecord,
    legacyPending,
    approvedLegacy,
  ])
  assert.equal(stripped.length, 2)
  assert.equal(stripped.some((r) => r.id === legacyPending.id), false)
  assert.equal(stripped.some((r) => r.id === approvedLegacy.id), true)

  const merged = mergeReportingStates(
    {
      year: "2026",
      quarter: "I",
      availableYears: ["2026"],
      strategicGoals: [],
      records: [legacyPending],
      notifications: [],
      periods: closedPeriods,
    },
    {
      year: "2026",
      quarter: "I",
      availableYears: ["2026"],
      strategicGoals: [],
      records: [revRecord, approvedLegacy],
      notifications: [],
      periods: closedPeriods,
    },
  )
  assert.equal(merged.records.some((r) => r.id === legacyPending.id), false)
  assert.equal(merged.records.some((r) => r.id === revRecord.id), true)
  assert.equal(merged.records.some((r) => r.id === approvedLegacy.id), true)
})

test("formatQuarterStepCondition formats total sasaran + breakdown and semantic tones for Dashboard cards", () => {
  const allDone = formatQuarterStepCondition({
    total: 4,
    selesai: 4,
    selesaiTerlambat: 0,
    belumSelesai: 0,
    belumSelesaiTerlewat: 0,
    tidakTerselesaikan: 0,
    tidakTerlaporkan: 0,
    summaryText: "4 selesai",
  })
  assert.equal(allDone.text, "4 sasaran: semua selesai")
  assert.equal(allDone.tone, "ok")

  const mixedLate = formatQuarterStepCondition({
    total: 4,
    selesai: 1,
    selesaiTerlambat: 1,
    belumSelesai: 2,
    belumSelesaiTerlewat: 0,
    tidakTerselesaikan: 0,
    tidakTerlaporkan: 0,
    summaryText: "1 selesai, 1 selesai terlambat, 2 belum selesai",
  })
  assert.equal(
    mixedLate.text,
    "4 sasaran: 1 selesai, 1 selesai terlambat, 2 belum selesai",
  )
  assert.equal(mixedLate.tone, "warn")

  const onTimeProgress = formatQuarterStepCondition({
    total: 4,
    selesai: 2,
    selesaiTerlambat: 0,
    belumSelesai: 2,
    belumSelesaiTerlewat: 0,
    tidakTerselesaikan: 0,
    tidakTerlaporkan: 0,
    summaryText: "2 selesai, 2 belum selesai",
  })
  assert.equal(onTimeProgress.text, "4 sasaran: 2 selesai, 2 belum selesai")
  assert.equal(onTimeProgress.tone, "neutral")

  const empty = formatQuarterStepCondition({
    total: 0,
    selesai: 0,
    selesaiTerlambat: 0,
    belumSelesai: 0,
    belumSelesaiTerlewat: 0,
    tidakTerselesaikan: 0,
    tidakTerlaporkan: 0,
    summaryText: "",
  })
  assert.equal(empty.text, "")
  assert.equal(empty.tone, "neutral")
})

test("Official 8 Sasaran Strategis 2026-2030/2026-2040 verbatim texts, fresh IDs, and alias 6a/6b/6c recognition", () => {
  assert.equal(DEFAULT_STRATEGIC_GOALS.length, 8)
  assert.equal(OFFICIAL_STRATEGIC_GOAL_IDS.length, 8)

  const expected = [
    {
      id: "ss-itpln-2026-01",
      code: "SS01",
      alias: "",
      longTermGoal: "Academic Excellence",
      name: "Terwujudnya pendidikan bermutu dan relevan yang menghasilkan lulusan kompeten dan berdaya saing nasional serta internasional dibidang energi.",
    },
    {
      id: "ss-itpln-2026-02",
      code: "SS02",
      alias: "",
      longTermGoal: "Research & Publication",
      name: "Meningkatnya keunggulan riset, publikasi, inovasi, dan hilirisasi bidang energi dan teknologi berkelanjutan.",
    },
    {
      id: "ss-itpln-2026-03",
      code: "SS03",
      alias: "",
      longTermGoal: "Community Engagement",
      name: "Meningkatnya dampak pengabdian kepada masyarakat melalui penerapan riset, inovasi, dan teknologi di bidang energi yang berkelanjutan.",
    },
    {
      id: "ss-itpln-2026-04",
      code: "SS04",
      alias: "",
      longTermGoal: "Culture, Innovation & Competitiveness",
      name: "Meningkatnya reputasi, rekognisi, budaya mutu, inovasi, dan daya saing ITPLN pada tingkat nasional dan internasional.",
    },
    {
      id: "ss-itpln-2026-05",
      code: "SS05",
      alias: "",
      longTermGoal: "Global Strategic Partnership",
      name: "Terwujudnya kemitraan strategis nasional dan internasional yang produktif dan berkelanjutan dalam mendukung tridharma.",
    },
    {
      id: "ss-itpln-2026-06",
      code: "SS06",
      alias: "6a",
      longTermGoal: "Good University Governance",
      name: "Terwujudnya tata kelola institusi yang adaptif, terintegrasi, berbasis data, risiko, mutu, dan teknologi digital.",
    },
    {
      id: "ss-itpln-2026-07",
      code: "SS07",
      alias: "6b",
      longTermGoal: "Independence & Sustainable",
      name: "Meningkatnya kapasitas, ketahanan, dan kemandirian sumber daya institusi untuk menjamin keberlanjutan tridharma.",
    },
    {
      id: "ss-itpln-2026-08",
      code: "SS08",
      alias: "6c",
      longTermGoal: "Integrated Smart & Green Campus",
      name: "Terwujudnya Integrated Smart & Green Campus sebagai Living Laboratory energi dan teknologi yang berkelanjutan.",
    },
  ]

  for (let i = 0; i < expected.length; i += 1) {
    const actual = DEFAULT_STRATEGIC_GOALS[i]
    const exp = expected[i]
    assert.equal(actual.id, exp.id)
    assert.equal(actual.code, exp.code)
    assert.equal(actual.alias, exp.alias)
    assert.equal(actual.longTermGoal, exp.longTermGoal)
    assert.equal(actual.name, exp.name)
    assert.equal(actual.description, exp.longTermGoal)
    assert.equal(actual.active, true)
    // Must not reuse legacy ss-itpln-01..06 IDs
    assert.equal(/^ss-itpln-0[1-6]$/.test(actual.id), false)
  }

  // Alias 6a/6b/6c recognition and code formatting
  assert.equal(formatStrategicGoalCode("SS 6 (6a)"), "SS06")
  assert.equal(formatStrategicGoalCodeDisplay(DEFAULT_STRATEGIC_GOALS[0]), "SS01")
  assert.equal(formatStrategicGoalCodeDisplay(DEFAULT_STRATEGIC_GOALS[5]), "SS06 (6a)")
  assert.equal(formatStrategicGoalCodeDisplay(DEFAULT_STRATEGIC_GOALS[6]), "SS07 (6b)")
  assert.equal(formatStrategicGoalCodeDisplay(DEFAULT_STRATEGIC_GOALS[7]), "SS08 (6c)")
  assert.ok(
    formatStrategicGoalDropdownLabel(DEFAULT_STRATEGIC_GOALS[5]).startsWith(
      "SS06 (6a) - Good University Governance: Terwujudnya tata kelola",
    ),
  )

  assert.equal(resolveStrategicGoalByCodeOrAlias("6a")?.id, "ss-itpln-2026-06")
  assert.equal(resolveStrategicGoalByCodeOrAlias("(6b)")?.id, "ss-itpln-2026-07")
  assert.equal(resolveStrategicGoalByCodeOrAlias("SS 6c")?.id, "ss-itpln-2026-08")
  assert.equal(resolveStrategicGoalByCodeOrAlias("SS 6 (6a)")?.id, "ss-itpln-2026-06")
  assert.equal(resolveStrategicGoalByCodeOrAlias("SS 8")?.id, "ss-itpln-2026-08")

  // Match key recognizes alias and prefixed code+alias forms
  const ss6Key = DEFAULT_STRATEGIC_GOALS[5].name.toLowerCase()
  assert.equal(
    normalizeStrategicGoalMatchKey("6a", undefined, DEFAULT_STRATEGIC_GOALS),
    ss6Key,
  )
  assert.equal(
    normalizeStrategicGoalMatchKey(
      `SS06 (6a) - ${DEFAULT_STRATEGIC_GOALS[5].name}`,
      undefined,
      DEFAULT_STRATEGIC_GOALS,
    ),
    ss6Key,
  )
  assert.equal(
    normalizeStrategicGoalMatchKey(
      `6b - ${DEFAULT_STRATEGIC_GOALS[6].name}`,
      undefined,
      DEFAULT_STRATEGIC_GOALS,
    ),
    DEFAULT_STRATEGIC_GOALS[6].name.toLowerCase(),
  )
})

test("Official final archive concept: only Sudah Dilaporkan docs & evidence appear in archive and exports; Riwayat drops Arsip Eviden; Admin drops status filter & Draf Unit", () => {
  const approvedSk = {
    id: "SK-2026-BPTI",
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja 2026",
    period: "Tahun 2026",
    unit: "BPTI",
    parentUnit: "PMA",
    subUnit: "BPTI",
    sentAt: "10/01/2026, 09.00.00",
    status: "Disetujui",
    progress: 100,
    items: [],
  }
  const approvedTw = {
    id: "LTW-I-2026-BPTI-PMA",
    type: "Laporan Triwulan",
    title: "Laporan Realisasi Triwulan I",
    period: "Triwulan I · 2026",
    unit: "BPTI",
    parentUnit: "PMA",
    subUnit: "BPTI",
    sentAt: "25/03/2026, 10.00.00",
    status: "Disetujui",
    progress: 100,
    items: [],
    triwulanPrograms: [
      {
        id: "p-ok",
        strategicGoal: DEFAULT_STRATEGIC_GOALS[0].name,
        program: "Digitalisasi Arsip",
        sasaranList: [
          {
            ...createEmptyTriwulanSasaran("s-ok"),
            target: "Arsip Final Online",
            percentage: "100",
            evidence: "https://drive.google.com/file/d/final-ok/view",
          },
        ],
      },
    ],
  }
  const waitingTw = {
    ...approvedTw,
    id: "LTW-I-2026-BAA-WRI",
    unit: "BAA",
    parentUnit: "WR I",
    subUnit: "BAA",
    status: "Menunggu",
    triwulanPrograms: [
      {
        id: "p-wait",
        strategicGoal: DEFAULT_STRATEGIC_GOALS[0].name,
        program: "Program Menunggu",
        sasaranList: [
          {
            ...createEmptyTriwulanSasaran("s-wait"),
            target: "Sasaran Menunggu",
            percentage: "80",
            evidence: "https://drive.google.com/file/d/wait-excluded/view",
          },
        ],
      },
    ],
  }
  const revisionTw = {
    ...approvedTw,
    id: "LTW-I-2026-BAUM-REK",
    unit: "BAUM",
    parentUnit: "REKTORAT",
    subUnit: "BAUM",
    status: "Revisi",
    triwulanPrograms: [
      {
        id: "p-rev",
        strategicGoal: DEFAULT_STRATEGIC_GOALS[0].name,
        program: "Program Revisi",
        sasaranList: [
          {
            ...createEmptyTriwulanSasaran("s-rev"),
            target: "Sasaran Revisi",
            percentage: "60",
            evidence: "https://drive.google.com/file/d/rev-excluded/view",
          },
        ],
      },
    ],
  }
  const draftTw = {
    ...approvedTw,
    id: "DRAF-LTW-I-2026-BPK-PRP",
    unit: "BPK",
    parentUnit: "PRP",
    subUnit: "BPK",
    status: "Draf",
    triwulanPrograms: [
      {
        id: "p-draft",
        strategicGoal: DEFAULT_STRATEGIC_GOALS[0].name,
        program: "Program Draf",
        sasaranList: [
          {
            ...createEmptyTriwulanSasaran("s-draft"),
            target: "Sasaran Draf",
            percentage: "40",
            evidence: "https://drive.google.com/file/d/draft-excluded/view",
          },
        ],
      },
    ],
  }
  const unsubmittedClosedTw = {
    ...approvedTw,
    id: "LTW-I-2026-BHM-REK",
    unit: "BHM",
    parentUnit: "REKTORAT",
    subUnit: "BHM",
    status: "Disetujui",
    unsubmittedClosed: true,
    triwulanPrograms: [],
  }
  const mixed = [
    approvedSk,
    approvedTw,
    waitingTw,
    revisionTw,
    draftTw,
    unsubmittedClosedTw,
  ]

  assert.equal(isOfficialArchivedRecord(approvedSk), true)
  assert.equal(isOfficialArchivedRecord(approvedTw), true)
  assert.equal(isOfficialArchivedRecord(waitingTw), false)
  assert.equal(isOfficialArchivedRecord(revisionTw), false)
  assert.equal(isOfficialArchivedRecord(draftTw), false)
  assert.equal(isOfficialArchivedRecord(unsubmittedClosedTw), false)

  const officialDocs = collectOfficialArchiveRecords(mixed, { year: "2026" })
  assert.deepEqual(
    officialDocs.map((r) => r.id),
    ["SK-2026-BPTI", "LTW-I-2026-BPTI-PMA"],
  )
  assert.deepEqual(
    collectOfficialArchiveRecords(mixed, {
      year: "2026",
      type: "Laporan Triwulan",
    }).map((r) => r.id),
    ["LTW-I-2026-BPTI-PMA"],
  )

  const officialEvidences = collectVerifiedEvidenceArchive(mixed, {
    year: "2026",
  })
  assert.equal(officialEvidences.length, 1)
  assert.equal(officialEvidences[0].recordId, "LTW-I-2026-BPTI-PMA")
  assert.equal(officialEvidences[0].statusLabel, "Sudah Dilaporkan")

  const pdfHtml = buildAdminRecapPdfHtml(mixed, {
    year: "2026",
    printedBy: "Admin",
    printedAtText: "11 Desember 2026, 09.00 WIB",
  })
  assert.ok(pdfHtml.includes("2 dokumen resmi Sudah Dilaporkan"))
  assert.ok(pdfHtml.includes("SK-2026-BPTI"))
  assert.ok(pdfHtml.includes("LTW-I-2026-BPTI-PMA"))
  assert.equal(pdfHtml.includes("LTW-I-2026-BAA-WRI"), false)
  assert.equal(pdfHtml.includes("LTW-I-2026-BAUM-REK"), false)
  assert.equal(pdfHtml.includes("DRAF-LTW-I-2026-BPK-PRP"), false)
  assert.equal(pdfHtml.includes("LTW-I-2026-BHM-REK"), false)

  // UI guard: RiwayatLaporan has no Arsip Eviden tab or 4 summary cards, and scopes revision banner to ownRecords
  const riwayatSrc = fs.readFileSync(
    path.resolve("src/pages/RiwayatLaporan.tsx"),
    "utf8",
  )
  assert.equal(riwayatSrc.includes("Arsip Eviden"), false)
  assert.equal(riwayatSrc.includes("history-stats"), false)
  assert.equal(riwayatSrc.includes("Total Dokumen"), false)
  assert.ok(riwayatSrc.includes("riwayat-revision-banner"))
  assert.ok(riwayatSrc.includes("ownRecords.filter("))
  assert.ok(riwayatSrc.includes('"Laporan Triwulan"'))
  assert.ok(riwayatSrc.includes('"Sasaran Kinerja"'))

  const adminSrc = fs.readFileSync(path.resolve("src/pages/Admin.tsx"), "utf8")
  assert.equal(adminSrc.includes("Draf Unit"), false)
  assert.equal(adminSrc.includes("handleDeleteDraftRecord"), false)
  assert.equal(adminSrc.includes("evidenceStatusFilter"), false)
  assert.ok(adminSrc.includes("collectVerifiedEvidenceArchive("))
  assert.ok(adminSrc.includes("{!isArchivePage && ("))

  // UI guard: LateMonitoringPage shows only 3 overdue cards (no Ketuntasan / Rata-rata Capaian)
  const latePageSrc = fs.readFileSync(
    path.resolve("src/components/LateMonitoringPage.tsx"),
    "utf8",
  )
  assert.ok(latePageSrc.includes("is-three-cards"))
  assert.ok(latePageSrc.includes("Tidak Terlaporkan"))
  assert.ok(latePageSrc.includes("Tidak Terselesaikan"))
  assert.ok(latePageSrc.includes("Terlambat"))
  assert.equal(latePageSrc.includes("Ketuntasan (100%)"), false)
  assert.equal(latePageSrc.includes("Rata-rata Capaian"), false)
})



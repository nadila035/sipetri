import test from "node:test"
import assert from "node:assert/strict"

import {
  acknowledgeStoredNotifications,
  appendNotifications,
  buildDeadlineReminderNotifications,
  buildPeriodNotification,
  collectActiveStaffReminders,
  collectRecipientNotifications,
  createAdminReminderNotification,
  createAppNotification,
  deleteAdminReminder,
  isAdminReminderActive,
  markNotificationsActedForRecord,
  markStoredNotificationsRead,
  resolveTargetUnitsForScope,
  setAdminReminderActive,
} from "./src/utils/notifications.ts"

const sampleRecord = (overrides = {}) => ({
  id: "LTR-2026-III-1",
  type: "Laporan Triwulan",
  title: "Laporan Realisasi Triwulan III",
  period: "Triwulan III · 2026",
  unit: "FKET",
  parentUnit: "Fakultas",
  subUnit: "FKET",
  sentAt: "17/11/2026, 09.00.00",
  status: "Menunggu",
  progress: 100,
  items: [{ label: "Program Kerja", value: "P1" }],
  author: "Andi Rahman",
  reviews: [],
  ...overrides,
})

test("appendNotifications prepends newest, deduplicates by id, and caps total", () => {
  const n1 = createAppNotification({
    id: "n-1",
    recipient: "staff",
    category: "period_opened",
    title: "Satu",
    message: "Pesan satu",
    actor: "Admin",
    createdAt: "2026-11-17T01:00:00.000Z",
    targetMenu: "Dashboard",
  })
  const n2 = createAppNotification({
    id: "n-2",
    recipient: "staff",
    category: "period_locked",
    title: "Dua",
    message: "Pesan dua",
    actor: "Admin",
    createdAt: "2026-11-17T02:00:00.000Z",
    targetMenu: "Dashboard",
  })
  const n3 = createAppNotification({
    id: "n-3",
    recipient: "staff",
    category: "year_added",
    title: "Tiga",
    message: "Pesan tiga",
    actor: "Admin",
    createdAt: "2026-11-17T03:00:00.000Z",
    targetMenu: "Dashboard",
  })

  const first = appendNotifications([n1], n2, 2)
  assert.deepEqual(
    first.map((n) => n.id),
    ["n-2", "n-1"],
  )

  const dedupedAndCapped = appendNotifications(first, [n3, n2], 2)
  assert.deepEqual(
    dedupedAndCapped.map((n) => n.id),
    ["n-3", "n-2"],
  )
})

test("markStoredNotificationsRead updates only matching recipient notifications", () => {
  const staffN = createAppNotification({
    id: "s-1",
    recipient: "staff",
    category: "document_approved",
    title: "Disetujui",
    message: "OK",
    actor: "Admin",
    targetMenu: "Riwayat",
  })
  const adminN = createAppNotification({
    id: "a-1",
    recipient: "admin",
    category: "document_submitted",
    title: "Masuk",
    message: "Baru",
    actor: "Staf",
    targetMenu: "Verifikasi Laporan Triwulan",
  })

  const marked = markStoredNotificationsRead([staffN, adminN], "staff", "all")
  assert.equal(marked[0].read, true)
  assert.equal(marked[1].read, false)
})

test("buildPeriodNotification detects open, lock, extension, update, and ignores no-op", () => {
  const opened = buildPeriodNotification({
    previousPeriod: { startDate: "", deadline: "", open: false },
    nextPeriod: { startDate: "", deadline: "2026-12-10", open: true },
    slotLabel: "Triwulan III",
    year: "2026",
    isAnnual: false,
  })
  assert.equal(opened?.category, "period_opened")
  assert.equal(opened?.targetMenu, "Isi Laporan Triwulan")

  const locked = buildPeriodNotification({
    previousPeriod: { startDate: "", deadline: "2026-12-10", open: true },
    nextPeriod: { startDate: "", deadline: "2026-12-10", open: false },
    slotLabel: "Sasaran Kinerja Tahunan",
    year: "2026",
    isAnnual: true,
  })
  assert.equal(locked?.category, "period_locked")
  assert.equal(locked?.targetMenu, "Isi Sasaran Kinerja")

  const extended = buildPeriodNotification({
    previousPeriod: { startDate: "", deadline: "2099-11-20", open: true },
    nextPeriod: { startDate: "", deadline: "2099-11-30", open: true },
    slotLabel: "Triwulan III",
    year: "2099",
    isAnnual: false,
  })
  assert.equal(extended?.category, "period_opened")
  assert.equal(extended?.title, "Triwulan III (2099)")
  assert.match(extended?.message ?? "", /diperpanjang/i)

  const unchanged = buildPeriodNotification({
    previousPeriod: { startDate: "2026-10-01", deadline: "2026-11-30", open: true },
    nextPeriod: { startDate: "2026-10-01", deadline: "2026-11-30", open: true },
    slotLabel: "Triwulan III",
    year: "2026",
    isAnnual: false,
  })
  assert.equal(unchanged, null)
})

test("buildDeadlineReminderNotifications alerts within 3 days only when unsubmitted", () => {
  const nowMs = Date.parse("2026-11-17T03:00:00.000Z") // 2026-11-17 10:00 WIB
  const periods = {
    "2026-annual": { startDate: "2026-01-01", deadline: "2026-12-15", open: true },
    "2026-III": { startDate: "2026-07-01", deadline: "2026-11-19", open: true },
  }

  // Only a Draf exists -> reminder still triggers
  const remindersWithDraft = buildDeadlineReminderNotifications({
    periods,
    records: [sampleRecord({ id: "DRAF-1", status: "Draf" })],
    year: "2026",
    quarter: "III",
    nowMs,
  })
  assert.equal(remindersWithDraft.length, 1)
  assert.equal(remindersWithDraft[0].category, "deadline_reminder")
  assert.equal(remindersWithDraft[0].targetMenu, "Isi Laporan Triwulan")

  // Submitted record exists -> reminder cleared
  const remindersWithSubmitted = buildDeadlineReminderNotifications({
    periods,
    records: [sampleRecord({ id: "LTR-SUB-1", status: "Menunggu" })],
    year: "2026",
    quarter: "III",
    nowMs,
  })
  assert.equal(remindersWithSubmitted.length, 0)
})

test("collectRecipientNotifications avoids duplicates for stored events and surfaces legacy fallback", () => {
  const revRecord = sampleRecord({
    id: "LTR-REV-1",
    status: "Revisi",
    reviews: [
      {
        id: "r-1",
        at: "2026-11-17T02:00:00.000Z",
        actor: "Andi Rahman",
        action: "Revisi",
        notes: { "2": "Perbaiki" },
      },
    ],
  })
  const legacyApproved = sampleRecord({
    id: "LTR-OLD-OK",
    status: "Disetujui",
    sentAt: "10/11/2026, 08.00.00",
  })
  const explicitStaff = createAppNotification({
    id: "notif-rev-1",
    recipient: "staff",
    category: "revision_requested",
    title: "Laporan perlu revisi: Laporan Realisasi Triwulan III",
    message: "1 catatan indikator perlu diperbaiki.",
    actor: "Andi Rahman",
    createdAt: "2026-11-17T02:00:00.000Z",
    targetMenu: "Riwayat",
    recordId: "LTR-REV-1",
    openRevision: true,
  })

  const staffFeed = collectRecipientNotifications({
    recipient: "staff",
    storedNotifications: [explicitStaff],
    records: [revRecord, legacyApproved],
    periods: {},
    year: "2026",
    quarter: "III",
    nowMs: Date.parse("2026-11-17T03:00:00.000Z"),
  })

  // LTR-REV-1 should appear ONCE (explicit), LTR-OLD-OK once (legacy)
  const revMatches = staffFeed.filter(
    (entry) => entry.notification.recordId === "LTR-REV-1",
  )
  assert.equal(revMatches.length, 1)
  assert.equal(revMatches[0].notification.id, "notif-rev-1")
  assert.ok(
    staffFeed.some((entry) => entry.notification.recordId === "LTR-OLD-OK"),
  )

  const adminLegacyResubmitted = sampleRecord({
    id: "LTR-WAIT-2",
    status: "Menunggu",
    reviews: [
      {
        id: "r-old",
        at: "2026-11-16T01:00:00.000Z",
        actor: "Andi Rahman",
        action: "Revisi",
        notes: { "1": "Lengkapi" },
      },
    ],
  })
  const adminFeed = collectRecipientNotifications({
    recipient: "admin",
    storedNotifications: [],
    records: [adminLegacyResubmitted],
    periods: {},
    year: "2026",
    quarter: "III",
  })
  assert.equal(adminFeed.length, 1)
  assert.equal(adminFeed[0].notification.category, "revision_resubmitted")
  assert.equal(adminFeed[0].notification.title, "Laporan Realisasi Triwulan III")
})

test("legacy fallback notifications keep concise non-repetitive title and count", () => {
  const rev = sampleRecord({
    id: "LTR-2025-II",
    title: "Laporan Realisasi Triwulan II",
    period: "Triwulan II · 2025",
    status: "Revisi",
    items: [
      { label: "Program Kerja", value: "P1", note: "Cek nama", needsRevision: true },
      { label: "Kendala", value: "-", note: "Lengkapi kendala", needsRevision: true },
    ],
  })
  const feed = collectRecipientNotifications({
    recipient: "staff",
    storedNotifications: [],
    records: [rev],
    periods: {},
    year: "2026",
    quarter: "III",
  })
  assert.equal(feed.length, 1)
  assert.equal(feed[0].notification.category, "revision_requested")
  assert.equal(feed[0].notification.title, "Laporan Realisasi Triwulan II")
  assert.equal(
    feed[0].notification.message,
    '2 catatan revisi: "Cek nama"; "Lengkapi kendala"',
  )
})

test("createAdminReminderNotification validates required fields and produces 1-way staff reminder", () => {
  const emptyTitle = createAdminReminderNotification({
    title: "  ",
    message: "Isi pesan",
  })
  assert.equal(emptyTitle.ok, false)

  const emptyMessage = createAdminReminderNotification({
    title: "Judul",
    message: "",
  })
  assert.equal(emptyMessage.ok, false)

  const missingTarget = createAdminReminderNotification({
    title: "Judul",
    message: "Pesan",
    targetScope: "specific_units",
    targetUnits: [],
  })
  assert.equal(missingTarget.ok, false)

  const invalidExpiry = createAdminReminderNotification({
    title: "Judul",
    message: "Pesan",
    expiresAt: "2026-02-30",
  })
  assert.equal(invalidExpiry.ok, false)

  const valid = createAdminReminderNotification({
    id: "rem-1",
    title: "Segera Kirim Laporan TW III",
    message: "Batas pengisian pukul 23:59 WIB.",
    actor: "Admin PRP",
    priority: "urgent",
    targetScope: "specific_units",
    targetUnits: ["FKET", "BPK"],
    targetMenu: "Isi Laporan Triwulan",
    periodLabel: "Triwulan III · 2026",
    expiresAt: "2026-11-30",
    createdAt: "2026-11-24T07:00:00.000Z",
  })
  assert.equal(valid.ok, true)
  if (!valid.ok) return
  assert.equal(valid.notification.recipient, "staff")
  assert.equal(valid.notification.category, "admin_reminder")
  assert.equal(valid.notification.priority, "urgent")
  assert.equal(valid.notification.active, true)
  assert.equal(valid.notification.read, false)
  assert.equal(valid.notification.unitLabel, "FKET, BPK")
  assert.deepEqual(valid.notification.targetUnits, ["FKET", "BPK"])
})

test("resolveTargetUnitsForScope computes all, missing_report, revision_only, and specific_units", () => {
  const submittedFket = sampleRecord({
    id: "LTR-FKET",
    unit: "FKET",
    parentUnit: "FKET",
    subUnit: "FKET",
    period: "Triwulan III · 2026",
    status: "Menunggu",
  })
  const revisionBpk = sampleRecord({
    id: "LTR-BPK",
    unit: "BPK",
    parentUnit: "PRP",
    subUnit: "BPK",
    period: "Triwulan III · 2026",
    status: "Revisi",
  })
  const records = [submittedFket, revisionBpk]

  const allUnits = resolveTargetUnitsForScope({
    scope: "all",
    records,
    year: "2026",
    quarter: "III",
  })
  assert.equal(allUnits.length, 75)

  const missingUnits = resolveTargetUnitsForScope({
    scope: "missing_report",
    records,
    year: "2026",
    quarter: "III",
  })
  assert.equal(missingUnits.length, 73)
  assert.equal(missingUnits.includes("FKET"), false)
  assert.equal(missingUnits.includes("BPK"), false)

  const revisionUnits = resolveTargetUnitsForScope({
    scope: "revision_only",
    records,
    year: "2026",
    quarter: "III",
  })
  assert.deepEqual(revisionUnits, ["BPK"])

  const specific = resolveTargetUnitsForScope({
    scope: "specific_units",
    records,
    year: "2026",
    quarter: "III",
    specificUnits: ["FTIK", "FTIK", "LPPM"],
  })
  assert.deepEqual(specific, ["FTIK", "LPPM"])
})

test("isAdminReminderActive, collectActiveStaffReminders, acknowledge, archive, and delete lifecycle", () => {
  const urgentRes = createAdminReminderNotification({
    id: "rem-urgent",
    title: "Mendesak",
    message: "Segera kirim hari ini.",
    priority: "urgent",
    expiresAt: "2026-11-24",
    createdAt: "2026-11-24T01:00:00.000Z",
  })
  const importantRes = createAdminReminderNotification({
    id: "rem-important",
    title: "Penting",
    message: "Cek kelengkapan bukti.",
    priority: "important",
    createdAt: "2026-11-24T02:00:00.000Z",
  })
  const normalRes = createAdminReminderNotification({
    id: "rem-normal",
    title: "Informasi",
    message: "Pemberitahuan umum.",
    priority: "normal",
    createdAt: "2026-11-24T03:00:00.000Z",
  })
  assert.equal(urgentRes.ok && importantRes.ok && normalRes.ok, true)
  if (!urgentRes.ok || !importantRes.ok || !normalRes.ok) return

  const beforeCutoff = Date.parse("2026-11-24T16:59:59.999Z")
  const afterCutoff = Date.parse("2026-11-24T17:00:00.000Z")
  assert.equal(isAdminReminderActive(urgentRes.notification, beforeCutoff), true)
  assert.equal(isAdminReminderActive(urgentRes.notification, afterCutoff), false)

  let list = [normalRes.notification, importantRes.notification, urgentRes.notification]
  const activeBefore = collectActiveStaffReminders({
    storedNotifications: list,
    nowMs: beforeCutoff,
  })
  // Urgent precedes important; normal stays in bell & instant notice without persistent banner
  assert.deepEqual(
    activeBefore.map((n) => n.id),
    ["rem-urgent", "rem-important"],
  )

  list = acknowledgeStoredNotifications(
    list,
    "staff",
    ["rem-urgent"],
    "Unit",
    "2026-11-24T08:00:00.000Z",
  )
  assert.equal(list[2].read, true)
  assert.equal(list[2].acknowledgedAt, "2026-11-24T08:00:00.000Z")
  assert.equal(list[1].read, false)

  // Archived reminder no longer shows as active or in staff bell feed
  list = setAdminReminderActive(list, "rem-important", false)
  assert.equal(
    collectActiveStaffReminders({ storedNotifications: list, nowMs: beforeCutoff })
      .length,
    0,
  )
  const staffBellAfterArchive = collectRecipientNotifications({
    recipient: "staff",
    storedNotifications: list,
    records: [],
    periods: {},
    year: "2026",
    quarter: "III",
    nowMs: beforeCutoff,
  })
  assert.deepEqual(
    staffBellAfterArchive.map((entry) => entry.notification.id),
    ["rem-normal", "rem-urgent"],
  )
  const staffBellAfterExpiry = collectRecipientNotifications({
    recipient: "staff",
    storedNotifications: list,
    records: [],
    periods: {},
    year: "2026",
    quarter: "III",
    nowMs: afterCutoff,
  })
  assert.deepEqual(
    staffBellAfterExpiry.map((entry) => entry.notification.id),
    ["rem-normal"],
  )

  // Active unread admin_reminder survives appendNotifications trimming
  const activePin = createAdminReminderNotification({
    id: "rem-pinned",
    title: "Wajib Dibaca",
    message: "Jangan tergeser notifikasi otomatis.",
    priority: "urgent",
    createdAt: "2026-11-24T00:00:00.000Z",
  })
  assert.equal(activePin.ok, true)
  if (activePin.ok) {
    const routine = [1, 2, 3].map((idx) =>
      createAppNotification({
        id: `auto-${idx}`,
        recipient: "staff",
        category: "period_updated",
        title: `Update ${idx}`,
        message: "Info",
        actor: "Admin PRP",
      }),
    )
    const trimmed = appendNotifications([activePin.notification], routine, 3)
    assert.equal(trimmed.length, 3)
    assert.equal(trimmed.some((item) => item.id === "rem-pinned"), true)
  }

  list = deleteAdminReminder(list, "rem-important")
  assert.deepEqual(
    list.map((n) => n.id),
    ["rem-normal", "rem-urgent"],
  )
})

test("markNotificationsActedForRecord and superseded notifications stay accurate; 0-target reminder rejected", () => {
  const recId = "LTW-I-2026-BPTI-PMA"
  const adminSub = createAppNotification({
    id: "adm-sub-1",
    recipient: "admin",
    category: "document_submitted",
    title: "Laporan Realisasi Triwulan I",
    message: "BPTI menunggu",
    actor: "BPTI",
    recordId: recId,
    createdAt: "2026-03-01T00:00:00.000Z",
  })
  const staffRev = createAppNotification({
    id: "stf-rev-1",
    recipient: "staff",
    category: "revision_requested",
    title: "Laporan Realisasi Triwulan I",
    message: '1 catatan revisi: "Perbaiki"',
    actor: "Admin",
    recordId: recId,
    targetUnit: "BPTI",
    createdAt: "2026-03-02T00:00:00.000Z",
  })

  // Superseded admin notification automatically marked read when record is no longer Menunggu
  const approvedRec = sampleRecord({
    id: recId,
    unit: "BPTI",
    subUnit: "BPTI",
    parentUnit: "PMA",
    status: "Disetujui",
    updatedAt: "2026-03-05T00:00:00.000Z",
  })
  const adminFeed = collectRecipientNotifications({
    recipient: "admin",
    storedNotifications: [adminSub],
    records: [approvedRec],
    periods: {},
    year: "2026",
    quarter: "I",
  })
  assert.equal(adminFeed[0]?.isRead, true)

  // Superseded staff revision notification marked read when approved
  const staffFeed = collectRecipientNotifications({
    recipient: "staff",
    sessionSubUnit: "BPTI",
    storedNotifications: [staffRev],
    records: [approvedRec],
    periods: {},
    year: "2026",
    quarter: "I",
  })
  const staffRevEntry = staffFeed.find((e) => e.notification.id === "stf-rev-1")
  assert.equal(staffRevEntry?.isRead, true)

  // markNotificationsActedForRecord marks matching record & unit acted
  const updated = markNotificationsActedForRecord(
    [staffRev],
    recId,
    ["revision_requested"],
    "staff",
    "BPTI",
  )
  assert.equal(updated[0].read, true)

  // 0-target missing_report reminder rejected
  const emptyReminder = createAdminReminderNotification({
    title: "Pengingat Kosong",
    message: "Harus ditolak karena 0 target",
    targetScope: "missing_report",
    targetUnits: [],
  })
  assert.equal(emptyReminder.ok, false)
})

test("QA 9 remaining items: brand-new accountCreatedAt hides old notifications/reminders, orphaned recordId marked read, opt-in SK prerequisite for deadline reminder", () => {
  const oldNotif = createAppNotification({
    id: "old-n-1",
    recipient: "staff",
    category: "period_opened",
    title: "TW I Dibuka",
    message: "Silakan isi",
    actor: "Admin",
    targetMenu: "Isi Laporan Triwulan",
    createdAt: "2026-01-10T00:00:00.000Z",
    targetUnit: "BPTI",
  })
  const oldReminder = createAdminReminderNotification({
    id: "old-rem-1",
    title: "Reminder Lama",
    message: "Sebelum akun dibuat",
    createdAt: "2026-01-10T00:00:00.000Z",
    targetScope: "all",
  })
  assert.equal(oldReminder.ok, true)
  if (!oldReminder.ok) return

  const orphanNotif = createAppNotification({
    id: "orphan-1",
    recipient: "admin",
    category: "document_submitted",
    title: "Dokumen Dihapus",
    message: "Sudah dibersihkan",
    actor: "Staf",
    targetMenu: "Verifikasi Laporan Triwulan",
    recordId: "LTW-I-2099-DELETED-PMA",
    createdAt: "2026-03-01T00:00:00.000Z",
  })

  const accountCreatedAt = "2026-02-01T00:00:00.000Z"
  const newStaffFeed = collectRecipientNotifications({
    recipient: "staff",
    sessionSubUnit: "BPTI",
    accountCreatedAt,
    storedNotifications: [oldNotif, oldReminder.notification],
    records: [],
    periods: {},
    year: "2026",
    quarter: "I",
  })
  assert.equal(
    newStaffFeed.filter((e) => !e.isRead).length,
    0,
    "Brand-new account should start with 0 unread notifications",
  )

  const newStaffBanners = collectActiveStaffReminders({
    storedNotifications: [oldReminder.notification],
    sessionSubUnit: "BPTI",
    accountCreatedAt,
    now: Date.parse("2026-02-02T00:00:00.000Z"),
  })
  assert.equal(newStaffBanners.length, 0)

  const adminFeed = collectRecipientNotifications({
    recipient: "admin",
    storedNotifications: [orphanNotif],
    records: [],
    periods: {},
    year: "2026",
    quarter: "I",
  })
  assert.equal(adminFeed[0]?.isRead, true)

  const noSkReminders = buildDeadlineReminderNotifications({
    periods: {
      "2026-I": { startDate: "2026-01-01", deadline: "2026-03-10", open: true },
    },
    records: [],
    year: "2026",
    quarter: "I",
    now: Date.parse("2026-03-09T02:00:00.000Z"),
    requireApprovedAnnualForQuarter: true,
  })
  assert.equal(noSkReminders.length, 0)
})

test("QA round-2: acknowledgeStoredNotifications canonicalizes unit IDs and resolveTargetUnitsForScope forwards activeYear/deletedYears/nowMs", () => {
  const rem = createAdminReminderNotification({
    id: "rem-canon-1",
    title: "Cek Canonical",
    message: "Pesan uji",
    targetScope: "all",
  })
  assert.equal(rem.ok, true)
  if (!rem.ok) return
  const acked = acknowledgeStoredNotifications(
    [rem.notification],
    "staff",
    ["rem-canon-1"],
    "Staf BPTI",
    "2026-03-01T00:00:00.000Z",
    "bpti",
  )
  assert.ok(Array.isArray(acked[0].readByUnits))
  assert.ok(acked[0].readByUnits.includes("BPTI"))

  const targets = resolveTargetUnitsForScope({
    scope: "late_only",
    records: [],
    periods: {
      "2026-I": { startDate: "", deadline: "", open: false, closedByAdmin: false },
    },
    year: "2026",
    quarter: "I",
    activeYear: "2026",
    deletedYears: ["2099"],
    nowMs: Date.parse("2026-02-01T00:00:00.000Z"),
  })
  assert.ok(Array.isArray(targets))
})

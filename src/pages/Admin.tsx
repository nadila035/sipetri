import { useEffect, useMemo, useRef, useState } from "react"
import {
  getUniqueUnitFilterGroups,
  reportingUnits,
  reportingCoverage,
  matchesOrganization,
  parseSentAtTimestamp,
  resolveOrganization,
  syncDynamicOrganizationNodes,
} from "../utils/organizations"

import { AnnualSourceSummary } from "../components/AnnualSourceSummary"
import { AdminApiIntegration } from "../components/AdminApiIntegration"
import { AdminMasterSasaranStrategis } from "../components/AdminMasterIndicators"
import { AdminUserManagement } from "../components/AdminUserManagement"
import {
  EvidencePreviewModal,
  type EvidencePreviewTarget,
} from "../components/EvidencePreviewModal"
import { LateMonitoringPage } from "../components/LateMonitoringPage"
import { MonitoringOverview } from "../components/MonitoringOverview"
import { DetailModal } from "../components/DetailModal"
import {
  collectEvidenceArchiveByStatus,
  exportVerifiedEvidenceCsv,
  summarizeEvidenceArchiveCounts,
  summarizeEvidenceCountsByStatus,
  type EvidenceStatusFilter,
} from "../utils/archive"
import {
  recordMatchesUnitCode,
  syncTriwulanFromApprovedAnnual,
} from "../utils/annualSources"
import {
  collectLateTriwulanItems,
  computeMonitoringSummaryCounts,
} from "../utils/lateMonitoring"
import { buildTriwulanItems } from "../utils/drafts"
import { aggregateQuarterRealCondition } from "../utils/statusRules"
import { formatCapaianPercent } from "../utils/dashboardMetrics"

import {
  canReview,
  formatJakartaDate,
  formatPeriodCardStatusNote,
  formatPeriodStatusTag,
  formatPeriodWindow,
  formatStatusLabel,
  getDeadlineCardModel,
  getPeriodState,
  isPeriodClosedForOverdue,
  preserveOriginalPeriodDates,
  resolveActivePeriodAfterChange,
  resolveEffectiveOriginalDeadline,
} from "../utils/workflow"
import {
  clearUnvalidatedClosedRecords,
  closeOtherQuarterFlags,
  isLegacyPendingUnsubmittedRecord,
  validateQuarterOpenRequest,
} from "../utils/periodRules"
import {
  applyRowReviewNotesToItems,
  formatReviewRowLocation,
  getReviewPrograms,
  getReviewRowTargets,
} from "../utils/review"
import { undoRecordValidation } from "../utils/revision"
import {
  appendNotifications,
  buildPeriodNotification,
  createAppNotification,
  extractRevisionNotePreview,
  formatRecordUnitLabel,
  markNotificationsActedForRecord,
} from "../utils/notifications"
import {
  exportArchiveMasterXlsx,
  exportArchiveRecapExcel,
  exportArchiveUnitZip,
  exportRecordExcel,
} from "../utils/exportExcel"
import { printAdminRecapPdf } from "../utils/exportPdf"
import {
  computeTableMergeSpans,
  formatDisplayDocumentCode,
  getSasaranKinerjaDisplayRows,
  getTriwulanDisplayRows,
  stripLegacyTriwulanNote,
} from "../utils/format"
import { useDialog } from "../utils/useDialog"
import { isUploadedEvidenceUrl, isValidEvidenceLink } from "../utils/triwulanInput"

import {
  confirmNavigation,
  useConfirmableUnsavedChanges,
} from "../utils/useUnsavedChanges"

import { collectReportingYears, useReporting } from "../ReportingContext"
import { useAuth } from "../AuthContext"

import { Icon } from "../components/Icon"
import { buildGoalCodeLookup, resolveGoalCode } from "../components/WorkflowHeroCard"

import { PrintPreviewModal } from "../components/PrintPreviewModal"

import type {
  BroadcastPresetOptions,
  EvidenceAttachment,
  HistoryRecord,
  HistoryStatus,
  HistoryType,
  LateStatus,
  ManagedUserAccount,
  NotificationTargetScope,
  NotifyFn,
} from "../types"

import "../admin.css"

export const adminMenus = [
  "Dashboard Monitoring",
  "Master Sasaran Strategis",
  "Verifikasi Sasaran Kinerja",
  "Verifikasi Laporan Triwulan",
  "Monitoring Keterlambatan",
  "Arsip dan Rekapitulasi",
  "Periode dan Tenggat Waktu",
  "Manajemen Akun",
  "Integrasi API",
]

export function Admin({
  active,
  notify,
  openRecordRequest,
  unitFilterRequest,
  onSelectMenu,
  onOpenBroadcast,
}: {
  active: string
  notify: NotifyFn
  openRecordRequest?: { id: string; seq: number } | null
  unitFilterRequest?: { unit: string; seq: number } | null
  onSelectMenu?: (label: string) => void
  onOpenBroadcast?: (
    preset?: NotificationTargetScope | BroadcastPresetOptions,
  ) => void
}) {
  const {
    data,
    saveStateNow,
    flushPendingSave,
    refreshFromServer,
    refreshDirectory,
    applyServerSnapshot,
    initialStateLoaded,
    nowMs,
    directoryUsers,
    directoryVersion,
  } = useReporting()
  const { session, sessionMismatch } = useAuth()
  const [liveUsers, setLiveUsers] = useState<ManagedUserAccount[]>([])
  const [evidenceStatusFilter, setEvidenceStatusFilter] =
    useState<EvidenceStatusFilter>("all")
  const handleUsersChanged = useMemo(
    () => (nextUsers: ManagedUserAccount[]) => {
      setLiveUsers(nextUsers)
      syncDynamicOrganizationNodes(nextUsers)
      void refreshDirectory()
    },
    [refreshDirectory],
  )

  const loadLiveUsers = async () => {
    try {
      const res = await fetch("/api/admin/users", {
        credentials: "include",
        cache: "no-store",
      })
      if (!res.ok) return
      const payload = (await res.json()) as {
        ok?: boolean
        users?: ManagedUserAccount[]
      }
      if (payload.ok && Array.isArray(payload.users)) {
        setLiveUsers(payload.users)
        syncDynamicOrganizationNodes(payload.users)
        void refreshDirectory()
      }
    } catch {
      // Keep static fallback if network temporarily unavailable
    }
  }

  useEffect(() => {
    void loadLiveUsers()
  }, [])

  const liveUnitUsers = useMemo(
    () => liveUsers.filter((u) => u.active && u.role !== "admin"),
    [liveUsers],
  )
  const liveExtraUnits = useMemo(
    () =>
      liveUnitUsers.map((u) => ({
        unit: u.subUnit || u.parentUnit || u.username,
        parentUnit: u.parentUnit || u.subUnit || u.username,
        subUnit: u.subUnit || u.parentUnit || u.username,
        name: u.displayName,
      })),
    [liveUnitUsers],
  )
  const liveTotalActiveUnits = useMemo(() => {
    void directoryVersion
    if (liveUnitUsers.length === 0) return reportingUnits.length
    const distinct = new Set<string>(
      liveUnitUsers.map((u) => (u.subUnit || u.parentUnit || u.username).trim().toLowerCase()),
    )
    return distinct.size || reportingUnits.length
  }, [liveUnitUsers, directoryVersion])
  const goalCodeMap = useMemo(
    () => buildGoalCodeLookup(data.strategicGoals ?? []),
    [data.strategicGoals],
  )

  const [query, setQuery] = useState("")

  const [year, setYear] = useState("")

  const [quarter, setQuarter] = useState("")

  const [unit, setUnit] = useState("")

  const [status, setStatus] = useState("")

  const [docTypeTab, setDocTypeTab] = useState<"Semua" | HistoryType>("Semua")
  const [archiveMode, setArchiveMode] = useState<
    "dokumen" | "eviden" | "draf"
  >("dokumen")
  const [evidencePreview, setEvidencePreview] =
    useState<EvidencePreviewTarget | null>(null)
  const [busyAction, setBusyAction] = useState(false)
  const busyRef = useRef(false)
  const setBusy = (next: boolean) => {
    busyRef.current = next
    setBusyAction(next)
  }

  const [selectedId, setSelectedId] = useState("")

  const [notes, setNotes] = useState<Record<string, string>>({})
  const [lateOverrides, setLateOverrides] = useState<Record<string, LateStatus>>(
    {},
  )

  const [activeNoteIndex, setActiveNoteIndex] = useState<number | null>(null)
  const noteTextareaRef = useRef<HTMLTextAreaElement>(null)

  const [reviewReturnTarget, setReviewReturnTarget] = useState<
    "detail" | "page"
  >("page")

  const [preview, setPreview] = useState<HistoryRecord | null>(null)
  const [detailRecord, setDetailRecord] = useState<HistoryRecord | null>(null)
  const [undoTarget, setUndoTarget] = useState<HistoryRecord | null>(null)
  const [undoReason, setUndoReason] = useState("")
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string
    message: string
    confirmLabel: string
    danger?: boolean
    onConfirm: () => void | Promise<void>
  } | null>(null)
  const [qaCleanupOpen, setQaCleanupOpen] = useState(false)
  const [qaCleanupYear, setQaCleanupYear] = useState("")
  const [qaCleanupReason, setQaCleanupReason] = useState("")
  const [qaCleanupPhrase, setQaCleanupPhrase] = useState("")
  const [qaCleanupError, setQaCleanupError] = useState("")
  const [qaCleanupBusy, setQaCleanupBusy] = useState(false)
  const qaCleanupBusyRef = useRef(false)
  const [periodGateAlert, setPeriodGateAlert] = useState<{
    slotKey: string
    code: "concurrent_open" | "pending_validation"
    reason: string
    activeQuarter?: string
    activeYear?: string
    pendingYear?: string
    pendingQuarter?: string
  } | null>(null)
  const [masterExportOpen, setMasterExportOpen] = useState(false)
  const [selectedArchiveIds, setSelectedArchiveIds] = useState<string[]>([])
  const masterExportRef = useRef<HTMLDivElement>(null)

  const pendingNavFilterRef = useRef<{
    year?: string
    status?: string
    quarter?: string
  } | null>(null)
  const [prevActive, setPrevActive] = useState(active)
  if (prevActive !== active) {
    setPrevActive(active)
    const navFilter = pendingNavFilterRef.current
    pendingNavFilterRef.current = null
    setSelectedId("")
    setDetailRecord(null)
    setNotes({})
    setLateOverrides({})
    setActiveNoteIndex(null)
    setReviewReturnTarget("page")
    setMasterExportOpen(false)
    setSelectedArchiveIds([])
    setEvidencePreview(null)
    setUnit("")
    setStatus(navFilter?.status ?? "")
    setQuery("")
    setDocTypeTab("Semua")
    setEvidenceStatusFilter("all")
    setUndoTarget(null)
    setUndoReason("")
    setConfirmDialog(null)
    setPreview(null)
    setQaCleanupOpen(false)
    setQaCleanupError("")
    setPeriodGateAlert(null)
    if (active !== "Arsip dan Rekapitulasi") {
      setArchiveMode("dokumen")
    }
    if (navFilter?.year !== undefined) {
      setYear(navFilter.year)
    } else if (active === "Dashboard Monitoring") {
      setYear("")
    }
    if (navFilter?.quarter !== undefined) {
      setQuarter(navFilter.quarter)
    } else if (active === "Dashboard Monitoring") {
      setQuarter("")
    }
  }

  useEffect(() => {
    if (!masterExportOpen) return
    const handleOutside = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        !masterExportRef.current?.contains(event.target)
      ) {
        setMasterExportOpen(false)
      }
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMasterExportOpen(false)
      }
    }
    document.addEventListener("mousedown", handleOutside)
    document.addEventListener("keydown", handleKey)
    return () => {
      document.removeEventListener("mousedown", handleOutside)
      document.removeEventListener("keydown", handleKey)
    }
  }, [masterExportOpen])

  const lastRecordSeqRef = useRef(0)
  useEffect(() => {
    if (!initialStateLoaded) return
    if (!openRecordRequest || openRecordRequest.seq === lastRecordSeqRef.current) {
      return
    }
    lastRecordSeqRef.current = openRecordRequest.seq
    const targetRecord = data.records.find(
      (r) => r.id === openRecordRequest.id && r.status !== "Draf",
    )
    if (targetRecord) {
      setDetailRecord(null)
      setSelectedId(targetRecord.id)
      setNotes({})
      setLateOverrides({})
      setActiveNoteIndex(null)
      setReviewReturnTarget("page")
    } else {
      notify(
        `Dokumen "${openRecordRequest.id}" tidak ditemukan atau masih berstatus draf.`,
        "error",
      )
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href)
        if (url.searchParams.has("doc")) {
          url.searchParams.delete("doc")
          window.history.replaceState({}, "", `${url.pathname}${url.search}`)
        }
      }
    }
  }, [openRecordRequest, data.records, initialStateLoaded, notify])

  const [lastUnitSeq, setLastUnitSeq] = useState(0)
  if (unitFilterRequest && unitFilterRequest.seq !== lastUnitSeq) {
    setLastUnitSeq(unitFilterRequest.seq)
    setDocTypeTab("Semua")
    setUnit(unitFilterRequest.unit)
    setQuery("")
    setStatus("")
  }

  const allYears = collectReportingYears(data)
  const [newYearInput, setNewYearInput] = useState(() =>
    String(Math.max(...allYears.map(Number), Number(data.year)) + 1),
  )
  const [showAddYear, setShowAddYear] = useState(false)

  const [periodYear, setPeriodYear] = useState(data.year)

  const clearYearPeriodDrafts = (targetYr: string) => {
    setPeriodDrafts((prev) => {
      let changed = false
      const next: Record<string, PeriodCardDraft> = {}
      for (const [k, v] of Object.entries(prev)) {
        if (k.startsWith(`${targetYr}-`)) {
          changed = true
          continue
        }
        next[k] = v
      }
      return changed ? next : prev
    })
  }

  useEffect(() => {
    if (!initialStateLoaded) return
    if (year && !allYears.includes(year)) {
      setYear("")
    }
    if (periodYear && !allYears.includes(periodYear)) {
      setPeriodYear(data.year)
    }
  }, [initialStateLoaded, year, periodYear, allYears, data.year])

  useEffect(() => {
    setSelectedArchiveIds([])
  }, [archiveMode])

  useEffect(() => {
    setShowAddYear(false)
    setPeriodDrafts({})
  }, [active])

  type PeriodCardDraft = {
    startDate: string
    deadline: string
    open: boolean
  }

  const slotToDraft = (slot?: {
    startDate?: string
    deadline?: string
    open: boolean
  }): PeriodCardDraft => ({
    startDate: slot?.startDate ?? "",
    deadline: slot?.deadline ?? "",
    open: slot?.open ?? false,
  })

  const draftToPeriodObj = (
    draft: PeriodCardDraft,
    existing?: {
      startDate?: string
      deadline?: string
      originalStartDate?: string
      originalDeadline?: string
      closedByAdmin?: boolean
    },
  ) =>
    preserveOriginalPeriodDates(
      existing
        ? {
            startDate: existing.startDate,
            deadline: existing.deadline ?? "",
            originalStartDate: existing.originalStartDate,
            originalDeadline: existing.originalDeadline,
            open: false,
            closedByAdmin: existing.closedByAdmin,
          }
        : undefined,
      {
        startDate: draft.startDate,
        deadline: draft.deadline,
        open: draft.open,
        closedByAdmin: draft.open ? false : Boolean(existing?.closedByAdmin),
      },
    )

  const [periodDrafts, setPeriodDrafts] = useState<
    Record<string, PeriodCardDraft>
  >({})

  const getSlotDraft = (slotKey: string): PeriodCardDraft =>
    periodDrafts[slotKey] ?? slotToDraft(data.periods[slotKey])

  const isSlotDirty = (slotKey: string): boolean => {
    const draft = periodDrafts[slotKey]
    if (!draft) return false
    const saved = data.periods[slotKey] ?? {
      startDate: "",
      deadline: "",
      open: false,
    }
    return (
      draft.startDate !== (saved.startDate ?? "") ||
      draft.deadline !== saved.deadline ||
      draft.open !== saved.open
    )
  }

  const hasDirtyPeriodCards = Object.keys(periodDrafts).some(isSlotDirty)

  const selectPeriodYear = (nextYear: string) => {
    setPeriodGateAlert(null)
    setPeriodYear(nextYear)
  }

  const deletedYearsSet = useMemo(
    () => new Set(data.deletedYears ?? []),
    [data.deletedYears],
  )
  const submittedRecords = useMemo(
    () =>
      data.records.filter((r) => {
        if (r.status === "Draf") return false
        const yr = r.period.match(/\b(\d{4})\b/)?.[1]
        if (yr && deletedYearsSet.has(yr)) return false
        return true
      }),
    [data.records, deletedYearsSet],
  )

  const activeDetailRecord = detailRecord
    ? (submittedRecords.find((r) => r.id === detailRecord.id) ?? detailRecord)
    : null

  const selected = submittedRecords.find((r) => r.id === selectedId)
  const canEditReview = Boolean(
    selected &&
    selected.status === "Menunggu" &&
    active !== "Arsip dan Rekapitulasi",
  )
  const hasUnsavedReviewNotes =
    Boolean(selectedId) &&
    canEditReview &&
    Object.values(notes).some((note) => note.trim() !== "")

  useConfirmableUnsavedChanges(
    hasDirtyPeriodCards,
    "Ada perubahan jadwal periode yang belum disimpan. Tetap keluar dari halaman ini?",
  )
  useConfirmableUnsavedChanges(
    hasUnsavedReviewNotes,
    "Catatan revisi belum dikirim. Tinggalkan halaman dan buang catatan?",
  )

  const requestReviewDiscard = (onProceed: () => void) => {
    if (!hasUnsavedReviewNotes) {
      onProceed()
      return
    }
    setConfirmDialog({
      title: "Buang Catatan Revisi?",
      message:
        "Catatan revisi yang sudah ditulis belum dikirim ke unit. Tutup pemeriksaan dan buang catatan?",
      confirmLabel: "Ya, Buang Catatan",
      danger: true,
      onConfirm: onProceed,
    })
  }

  const reviewPrograms = selected ? getReviewPrograms(selected) : []
  const reviewRowTargets = selected ? getReviewRowTargets(selected) : []
  const totalSasaranCount = reviewRowTargets.length || reviewPrograms.reduce(
    (sum, program) => sum + program.sasaranList.length,
    0,
  )

  const revisionNoteCount = Object.values(notes).filter((note) =>
    note.trim(),
  ).length

  useEffect(() => {
    if (activeNoteIndex !== null) {
      noteTextareaRef.current?.focus()
    }
  }, [activeNoteIndex])

  const resetReviewSelection = () => {
    setSelectedId("")
    setNotes({})
    setLateOverrides({})
    setActiveNoteIndex(null)
    setReviewReturnTarget("page")
  }

  const closeReview = () => {
    if (busyAction) return
    requestReviewDiscard(() => resetReviewSelection())
  }

  const backFromReview = () => {
    if (busyAction) return
    requestReviewDiscard(() => {
      if (reviewReturnTarget === "detail" && selected) {
        setDetailRecord(selected)
      }
      resetReviewSelection()
    })
  }

  const openReviewModal = (
    record: HistoryRecord,
    returnTarget: "detail" | "page" = "page",
  ) => {
    requestReviewDiscard(() => {
      setSelectedId(record.id)
      setNotes({})
      setLateOverrides({})
      setActiveNoteIndex(null)
      setReviewReturnTarget(returnTarget)
    })
  }

  const handleDialogEscape = () => {
    if (busyAction) return
    if (activeNoteIndex !== null) {
      setActiveNoteIndex(null)
      return
    }
    closeReview()
  }

  useDialog(!!selected, handleDialogEscape, ".admin-review-overlay")
  useDialog(
    !!undoTarget,
    () => {
      if (busyAction) return
      setUndoTarget(null)
      setUndoReason("")
    },
    ".admin-undo-overlay",
  )
  useDialog(
    !!confirmDialog,
    () => {
      if (!busyAction) setConfirmDialog(null)
    },
    ".admin-confirm-overlay",
  )
  useDialog(
    qaCleanupOpen,
    () => {
      if (!qaCleanupBusy) {
        setQaCleanupOpen(false)
        setQaCleanupError("")
      }
    },
    ".admin-qa-cleanup-overlay",
  )

  const effectiveQuarter =
    active === "Verifikasi Sasaran Kinerja" ||
    (active === "Arsip dan Rekapitulasi" && docTypeTab === "Sasaran Kinerja")
      ? ""
      : quarter

  const matchesQuarterPeriod = (periodStr: string, qCode: string) =>
    new RegExp(`^Triwulan\\s+${qCode}\\b`, "i").test(periodStr.trim())

  const queryTrimmedLower = query.trim().toLowerCase()
  const recordsBeforeStatus = submittedRecords.filter((r) => {
    const org = resolveOrganization(r)
    const searchable =
      `${r.title} ${r.id} ${formatDisplayDocumentCode(r)} ${r.unit} ${org?.parentUnit ?? ""} ${org?.subUnit ?? ""} ${r.author ?? ""}`.toLowerCase()
    return (
      (!year || r.period.includes(year)) &&
      (!effectiveQuarter || matchesQuarterPeriod(r.period, effectiveQuarter)) &&
      matchesOrganization(r, unit) &&
      (!queryTrimmedLower || searchable.includes(queryTrimmedLower))
    )
  })

  const records = recordsBeforeStatus.filter((r) => !status || r.status === status)

  const matchesActiveDocType = (r: HistoryRecord) =>
    active === "Verifikasi Sasaran Kinerja"
      ? r.type === "Sasaran Kinerja"
      : active === "Verifikasi Laporan Triwulan"
        ? r.type === "Laporan Triwulan"
        : docTypeTab === "Semua" || r.type === docTypeTab

  const queueBeforeStatus = recordsBeforeStatus.filter(matchesActiveDocType)
  const queue = records.filter(matchesActiveDocType)

  const unitFilterBuckets = useMemo(() => {
    void directoryVersion
    const groups = getUniqueUnitFilterGroups()
    const knownSet = new Set(
      groups.flatMap((g) => g.options.map((o) => o.value.toLowerCase())),
    )
    const activeAccountUnitKeys = new Set<string>()
    for (const u of directoryUsers) {
      if (u.role === "admin") continue
      const sub = (u.subUnit || "").trim().toLowerCase()
      const uname = (u.username || "").trim().toLowerCase()
      if (sub) activeAccountUnitKeys.add(sub)
      if (uname) activeAccountUnitKeys.add(uname)
    }
    const activeUnmappedSet = new Set<string>()
    const deletedArchivedSet = new Set<string>()
    for (const r of submittedRecords) {
      if (year && !r.period.includes(year)) continue
      if (effectiveQuarter && !matchesQuarterPeriod(r.period, effectiveQuarter)) continue
      if (!matchesActiveDocType(r)) continue
      if (resolveOrganization(r)) continue
      const raw = (r.subUnit || r.unit || "").trim()
      const lower = raw.toLowerCase()
      if (!raw || knownSet.has(lower)) continue
      if (activeAccountUnitKeys.has(lower)) {
        activeUnmappedSet.add(raw)
      } else if (year) {
        deletedArchivedSet.add(raw)
      }
    }
    return {
      groups,
      activeUnmapped: Array.from(activeUnmappedSet).sort((a, b) =>
        a.localeCompare(b, "id"),
      ),
      deletedArchived: Array.from(deletedArchivedSet).sort((a, b) =>
        a.localeCompare(b, "id"),
      ),
    }
  }, [
    directoryVersion,
    directoryUsers,
    submittedRecords,
    year,
    effectiveQuarter,
    active,
    docTypeTab,
  ])

  useEffect(() => {
    if (!initialStateLoaded || !unit || directoryVersion === 0) return
    const valid = new Set<string>([
      ...unitFilterBuckets.groups.flatMap((g) =>
        g.options.map((o) => o.value.toLowerCase()),
      ),
      ...unitFilterBuckets.activeUnmapped.map((n) => n.toLowerCase()),
      ...unitFilterBuckets.deletedArchived.map((n) => n.toLowerCase()),
    ])
    if (!valid.has(unit.trim().toLowerCase())) {
      setUnit("")
    }
  }, [initialStateLoaded, unit, directoryVersion, unitFilterBuckets])

  const counts = (["Menunggu", "Disetujui", "Revisi"] as const).map(
    (label) => ({
      label,
      count: recordsBeforeStatus.filter(
        (r) =>
          r.status === label && !(label === "Disetujui" && r.unsubmittedClosed),
      ).length,
    }),
  )

  const monitoringYear = year || data.year
  const monitoringQuarter = quarter || data.quarter
  const dashboardCoverage = reportingCoverage(
    data.records,
    monitoringYear,
    monitoringQuarter,
  )

  const dashboardYearDocMap = new Map<string, HistoryRecord>()
  for (const record of submittedRecords) {
    if (record.unsubmittedClosed) continue
    if (!record.period.includes(monitoringYear)) continue
    const org = resolveOrganization(record)
    const unitKey = org?.subUnit ?? record.subUnit ?? record.unit
    const dedupeKey = `${unitKey.trim().toLowerCase()}::${record.type}::${record.period}`
    const existing = dashboardYearDocMap.get(dedupeKey)
    const recTs =
      (record.updatedAt ? Date.parse(record.updatedAt) : 0) ||
      parseSentAtTimestamp(record.sentAt)
    const prevTs = existing
      ? (existing.updatedAt ? Date.parse(existing.updatedAt) : 0) ||
        parseSentAtTimestamp(existing.sentAt)
      : -1
    if (!existing || recTs >= prevTs) {
      dashboardYearDocMap.set(dedupeKey, record)
    }
  }
  const dashboardYearDocs = Array.from(dashboardYearDocMap.values())
  const waitingYearDocs = dashboardYearDocs.filter((r) => r.status === "Menunggu")
  const approvedYearDocs = dashboardYearDocs.filter(
    (r) => r.status === "Disetujui",
  )
  const revisionYearDocs = dashboardYearDocs.filter((r) => r.status === "Revisi")
  const approvedYearPct = dashboardYearDocs.length
    ? Math.round((approvedYearDocs.length / dashboardYearDocs.length) * 100)
    : 0
  const activeLateCounts = computeMonitoringSummaryCounts(
    collectLateTriwulanItems({
      records: data.records,
      periods: data.periods,
      year: monitoringYear,
      activeYear: data.year,
      activeQuarter: monitoringYear === data.year ? data.quarter : monitoringQuarter,
      deletedYears: data.deletedYears,
      extraUnits: liveExtraUnits,
      nowMs,
    }),
  )
  const activeCarryOverCount = activeLateCounts.attentionCount
  const adminConditionSummary = useMemo(
    () =>
      aggregateQuarterRealCondition({
        records: data.records,
        quarter: monitoringQuarter,
        year: monitoringYear,
        periods: data.periods,
        strategicGoals: data.strategicGoals ?? [],
        allowedSubUnits: reportingUnits.map((u) => u.subUnit),
        nowMs,
      }),
    [
      data.records,
      monitoringQuarter,
      monitoringYear,
      data.periods,
      data.strategicGoals,
      nowMs,
      directoryVersion,
    ],
  )

  const quarterLabels = ["I", "II", "III", "IV"]

  const recentActivities = [...dashboardYearDocs]
    .sort((a, b) => parseSentAtTimestamp(b.sentAt) - parseSentAtTimestamp(a.sentAt))
    .slice(0, 4)

  const trendPeriods = quarterLabels.map((periodQuarter) => {
    const result = reportingCoverage(data.records, monitoringYear, periodQuarter)
    return {
      key: periodQuarter,
      quarter: periodQuarter,
      total: result.expected,
      submitted: result.submitted,
      percent: result.percent,
    }
  })
  const trendBounds = { left: 56, right: 584, top: 28, bottom: 186 }
  const trendCoordinates = trendPeriods.map((point, index) => {
    const slotWidth =
      (trendBounds.right - trendBounds.left) / quarterLabels.length
    const centerX = trendBounds.left + slotWidth * index + slotWidth / 2
    const barHeight = Math.max(
      point.percent > 0 ? 6 : 3,
      (point.percent / 100) * (trendBounds.bottom - trendBounds.top),
    )
    return {
      ...point,
      x: centerX,
      y: trendBounds.bottom - barHeight,
      barHeight,
    }
  })
  const reportedTrendPoints = trendPeriods.filter((point) => point.submitted > 0)
  const trendDelta =
    reportedTrendPoints.length >= 2
      ? Math.round(
        reportedTrendPoints[reportedTrendPoints.length - 1].percent -
        reportedTrendPoints[0].percent,
      )
      : reportedTrendPoints.length === 1
        ? Math.round(reportedTrendPoints[0].percent)
        : 0
  const formatPercent = (value: number) =>
    `${new Intl.NumberFormat("id-ID", {
      maximumFractionDigits: 1,
    }).format(value)}%`

  const openVerificationQueue = () => {
    if (!onSelectMenu) return
    pendingNavFilterRef.current = {
      year: monitoringYear,
      status: "Menunggu",
      quarter: "",
    }
    if (
      waitingYearDocs.some((r) => r.type === "Sasaran Kinerja") &&
      !waitingYearDocs.some((r) => r.type === "Laporan Triwulan")
    ) {
      onSelectMenu("Verifikasi Sasaran Kinerja")
      return
    }
    onSelectMenu("Verifikasi Laporan Triwulan")
  }

  const handleDownloadMonitoringCsv = () => {
    const csvEscape = (val: string | number) => {
      const str = String(val ?? "")
      return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
    }
    const findUnitPeriodStatus = (
      subUnit: string,
      type: HistoryType,
      periodStr: string,
    ): HistoryRecord | undefined =>
      dashboardYearDocs.find((rec) => {
        const org = resolveOrganization(rec)
        const code = org?.subUnit ?? rec.subUnit ?? rec.unit
        return code === subUnit && rec.type === type && rec.period === periodStr
      })

    const header = [
      "No",
      "Induk Unit",
      "Unit Pelapor",
      "Nama Resmi Unit",
      `SK ${monitoringYear}`,
      "TW I",
      "TW II",
      "TW III",
      "TW IV",
      "Pengiriman Terakhir",
    ]
    const body = reportingUnits.map((u, idx) => {
      const sk = findUnitPeriodStatus(
        u.subUnit,
        "Sasaran Kinerja",
        `Tahun ${monitoringYear}`,
      )
      const qDocs = quarterLabels.map((q) =>
        findUnitPeriodStatus(
          u.subUnit,
          "Laporan Triwulan",
          `Triwulan ${q} · ${monitoringYear}`,
        ),
      )
      const latestSent = [sk, ...qDocs]
        .filter((x): x is HistoryRecord => Boolean(x))
        .sort(
          (a, b) =>
            parseSentAtTimestamp(b.sentAt) - parseSentAtTimestamp(a.sentAt),
        )[0]
      const formatCellStatus = (rec?: HistoryRecord, slotKey?: string) => {
        if (!rec) {
          if (slotKey && isPeriodClosedForOverdue(data.periods[slotKey], nowMs)) {
            return "Tidak Terlaporkan"
          }
          return "Belum Melapor"
        }
        if (rec.unsubmittedClosed) return "Tidak Terlaporkan"
        return rec.status === "Revisi"
          ? "Perlu Revisi"
          : formatStatusLabel(rec.status)
      }
      return [
        idx + 1,
        u.parentUnit,
        u.subUnit,
        u.name,
        formatCellStatus(sk),
        ...qDocs.map((doc, qi) =>
          formatCellStatus(doc, `${monitoringYear}-${quarterLabels[qi]}`),
        ),
        latestSent?.sentAt ?? "-",
      ]
    })
    const metaRows: (string | number)[][] = [
      ["RINGKASAN MONITORING KEPATUHAN PELAPORAN SIPETRI ITPLN"],
      [
        "Cakupan Ekspor",
        `Tahun ${monitoringYear} (SK & Triwulan I-IV · Sorotan TW ${monitoringQuarter})`,
      ],
      ["Jumlah Unit Terpetakan", reportingUnits.length],
      [],
    ]
    const csvContent =
      "\uFEFF" +
      [...metaRows, header, ...body]
        .map((row) => row.map(csvEscape).join(","))
        .join("\r\n")
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `Ringkasan_Monitoring_SIPETRI_${monitoringYear}_TW_${monitoringQuarter}.csv`
    link.click()
    URL.revokeObjectURL(url)
    notify(
      `Ringkasan monitoring Tahun ${monitoringYear} (SK & TW I-IV, ${reportingUnits.length} unit, .csv) berhasil diunduh.`,
    )
  }

  const periodYearSelection = year || data.year
  const periodQuarterSelection = quarter || data.quarter
  const activePeriod = `${periodYearSelection}-${periodQuarterSelection}`
  const activeDeadline = data.periods[activePeriod] ?? {
    startDate: "",
    deadline: "",
    open: false,
  }
  const deadlineModel = getDeadlineCardModel(activeDeadline, nowMs)
  const annualPeriod = data.periods[`${periodYearSelection}-annual`] ?? {
    startDate: "",
    deadline: "",
    open: false,
  }
  const annualPeriodState = getPeriodState(annualPeriod, nowMs)

  const decide = async (action: HistoryStatus) => {
    if (!selected || selected.status !== "Menunggu" || busyRef.current || busyAction) return

    if (selected.unsubmittedClosed && action === "Revisi") {
      return notify(
        "Unit yang sudah berstatus Tidak Terlaporkan setelah periode tutup tidak dapat direvisi atau diterima lagi.",
        "error",
      )
    }

    if (!canReview(selected.status, action, notes))
      return notify(
        "Isi setidaknya satu catatan revisi pada baris kegiatan sebelum meminta revisi.",
        "error",
      )

    if (action === "Revisi" && !Object.values(notes).some((n) => n.trim()))
      return notify(
        "Isi setidaknya satu catatan revisi pada baris kegiatan sebelum meminta revisi.",
        "error",
      )

    const review = {
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      actor: session?.displayName || "Admin",
      action,
      notes: action === "Revisi" ? notes : {},
    }

    const noteCount = Object.values(review.notes).filter((n) => n.trim()).length
    const notePreview =
      action === "Revisi"
        ? extractRevisionNotePreview(review.notes)
        : { count: 0, snippet: "" }
    const unitLabel = formatRecordUnitLabel(selected)
    const targetUnit =
      resolveOrganization(selected)?.subUnit || selected.subUnit || selected.unit
    const isApprovingSasaranKinerja =
      action === "Disetujui" && selected.type === "Sasaran Kinerja"
    const isValidatingUnsubmitted =
      action === "Disetujui" && Boolean(selected.unsubmittedClosed)

    const staffNotif = createAppNotification({
      recipient: "staff",
      category: action === "Revisi" ? "revision_requested" : "document_approved",
      title: selected.title,
      message:
        action === "Revisi"
          ? notePreview.count > 0
            ? `${notePreview.count} baris kegiatan perlu diperbaiki: ${notePreview.snippet}`
            : noteCount > 0
              ? `${noteCount} baris kegiatan perlu diperbaiki`
              : "Periksa catatan revisi dari Admin"
          : isValidatingUnsubmitted
            ? `${unitLabel} · ${selected.period} ditetapkan Tidak Terlaporkan karena tidak melapor hingga periode tutup. Laporan periode ini tidak dapat dikirim lagi.`
            : isApprovingSasaranKinerja
              ? `${unitLabel} · ${selected.period} berstatus Sudah Dilaporkan. Modul Laporan Triwulan kini terbuka dan terisi otomatis.`
              : `${unitLabel} · ${selected.period} berstatus Sudah Dilaporkan`,
      actor: review.actor,
      createdAt: review.at,
      targetMenu:
        action === "Revisi"
          ? "Riwayat"
          : isApprovingSasaranKinerja
            ? "Isi Laporan Triwulan"
            : "Riwayat",
      recordId: selected.id,
      openRevision: action === "Revisi",
      unitLabel,
      periodLabel: selected.period,
      targetUnit,
    })

    const targetRecordId = selected.id
    let appliedDecision = false
    setBusy(true)
    let saveResult: Awaited<ReturnType<typeof saveStateNow>> = { ok: false }
    try {
      saveResult = await saveStateNow(
      (current) => {
        appliedDecision = false
        const liveDoc = current.records.find((r) => r.id === targetRecordId)
        if (!liveDoc || liveDoc.status !== "Menunggu") {
          return current
        }
        appliedDecision = true
        const updatedRecords = current.records.map((r) => {
          if (r.id !== targetRecordId || r.status !== "Menunggu") return r
          const computedLateBySasId = new Map<string, LateStatus>()
          if (r.type === "Laporan Triwulan") {
            const evalRows = getTriwulanDisplayRows(r, {
              periods: current.periods,
              allRecords: current.records,
              nowMs,
            })
            for (const row of evalRows) {
              if (row.sasaran.id && row.sasaran.lateStatus) {
                computedLateBySasId.set(row.sasaran.id, row.sasaran.lateStatus)
              }
            }
          }
          const explicitLateNotes: Record<string, LateStatus> = {}
          const nextTriwulanPrograms =
            r.type === "Laporan Triwulan" && r.triwulanPrograms
              ? r.triwulanPrograms.map((prog) => ({
                  ...prog,
                  sasaranList: prog.sasaranList.map((sas) => {
                    const hasNewOverride = Object.prototype.hasOwnProperty.call(
                      lateOverrides,
                      sas.id,
                    )
                    const hasPriorAdminOverride = Boolean(
                      sas.adminLateNote?.startsWith("Ditetapkan Admin:"),
                    )
                    const priorOverrideVal = hasPriorAdminOverride
                      ? r.lateNotes?.[sas.id] ?? sas.lateStatus
                      : undefined
                    const chosenLate = hasNewOverride
                      ? lateOverrides[sas.id]
                      : priorOverrideVal ??
                        computedLateBySasId.get(sas.id) ??
                        sas.lateStatus
                    if (hasNewOverride) {
                      explicitLateNotes[sas.id] = lateOverrides[sas.id]
                    } else if (hasPriorAdminOverride && priorOverrideVal) {
                      explicitLateNotes[sas.id] = priorOverrideVal
                    }
                    const adminLateNoteValue = hasNewOverride
                      ? `Ditetapkan Admin: ${lateOverrides[sas.id]}`
                      : hasPriorAdminOverride
                        ? sas.adminLateNote
                        : undefined
                    const pctNum = Number.parseFloat(sas.percentage || "0") || 0
                    const qCode =
                      r.period
                        .match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]
                        ?.toUpperCase() ?? current.quarter
                    return {
                      ...sas,
                      ...(chosenLate ? { lateStatus: chosenLate } : {}),
                      ...(adminLateNoteValue
                        ? { adminLateNote: adminLateNoteValue }
                        : {}),
                      ...(action === "Disetujui" && pctNum >= 100
                        ? {
                            completedInQuarter: sas.completedInQuarter ?? qCode,
                          }
                        : {}),
                    }
                  }),
                }))
              : r.triwulanPrograms

          const nextItems =
            action === "Revisi"
              ? applyRowReviewNotesToItems(r, review.notes)
              : r.items.map((item) => ({
                  ...item,
                  note: undefined,
                  needsRevision: false,
                }))

          const nextRecordBase = { ...r }
          delete nextRecordBase.lateNotes
          return {
            ...nextRecordBase,
            status: action,
            updatedAt: review.at,
            reviews: [...(r.reviews ?? []), review],
            ...(r.type === "Laporan Triwulan" &&
            Object.keys(explicitLateNotes).length > 0
              ? { lateNotes: explicitLateNotes }
              : {}),
            ...(nextTriwulanPrograms
              ? { triwulanPrograms: nextTriwulanPrograms }
              : {}),
            items: nextItems,
          }
        })

        let finalRecords = updatedRecords

        // Refresh any existing active Triwulan drafts when Admin validates Sasaran Kinerja
        if (isApprovingSasaranKinerja && targetUnit) {
          const docYear =
            selected.period.match(/\b(\d{4})\b/)?.[1] ?? current.year
          const approvedDoc = updatedRecords.find((r) => r.id === selected.id)
          if (approvedDoc) {
            finalRecords = updatedRecords.map((r) => {
              if (
                r.type !== "Laporan Triwulan" ||
                r.status !== "Draf" ||
                !r.period.includes(docYear) ||
                !recordMatchesUnitCode(r, targetUnit)
              ) {
                return r
              }
              const qMatch =
                r.period
                  .match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]
                  ?.toUpperCase() ?? "I"
              const syncedPrograms = syncTriwulanFromApprovedAnnual({
                existingPrograms: r.triwulanPrograms ?? [],
                approvedRecord: approvedDoc,
                allRecords: updatedRecords,
                year: docYear,
                quarter: qMatch,
                unitCode: targetUnit,
                periods: current.periods,
                nowMs,
              })
              return {
                ...r,
                updatedAt: review.at,
                items: buildTriwulanItems(syncedPrograms),
                triwulanPrograms: syncedPrograms,
              }
            })
          }
        }

        const clearedAdminNotifs = markNotificationsActedForRecord(
          current.notifications,
          selected.id,
          ["document_submitted", "revision_resubmitted"],
          "admin",
        )
        return {
          ...current,
          records: finalRecords,
          notifications: appendNotifications(clearedAdminNotifs, staffNotif),
        }
      },
      {
        action:
          action === "Disetujui" ? "document_approved" : "revision_requested",
        entityType: "record",
        entityId: targetRecordId,
        summary: `${action === "Disetujui" ? "Validasi Sudah Dilaporkan" : `Revisi (${noteCount} catatan)`} untuk ${selected.title} (${targetUnit} · ${selected.period})`,
      },
    )
    } finally {
      setBusy(false)
    }

    if (!saveResult.ok || !appliedDecision) {
      notify(
        !saveResult.ok
          ? saveResult.error ||
              "Gagal menyimpan keputusan verifikasi ke server. Silakan coba lagi."
          : "Dokumen ini sudah diproses sebelumnya (bukan lagi Menunggu). Daftar telah disegarkan.",
        "error",
      )
      if (!appliedDecision && saveResult.ok) {
        resetReviewSelection()
        void refreshFromServer()
      }
      return
    }

    notify(
      isValidatingUnsubmitted
        ? `${selected.title} (${targetUnit}): divalidasi sebagai Tidak Terlaporkan.`
        : isApprovingSasaranKinerja
          ? `${selected.title} berstatus Sudah Dilaporkan. Data otomatis disinkronkan ke Laporan Triwulan ${targetUnit}.`
          : action === "Disetujui"
            ? `${selected.title}: Sudah Dilaporkan dan tersimpan di server.`
            : `${selected.title}: dikembalikan untuk revisi.`,
    )

    resetReviewSelection()
  }

  const handleCommitUndoValidation = async () => {
    if (
      busyRef.current ||
      busyAction ||
      !undoTarget ||
      undoTarget.status !== "Disetujui" ||
      undoTarget.unsubmittedClosed
    ) {
      setUndoTarget(null)
      setUndoReason("")
      return
    }
    const targetSnap = undoTarget
    const nowIso = new Date().toISOString()
    const actorName = session?.displayName || "Admin"
    const reasonSummary = undoReason.trim()
      ? ` Alasan: ${undoReason.trim()}`
      : " Silakan perbaiki data dan kirim ulang."
    const docCode = formatDisplayDocumentCode(targetSnap)
    const fallbackTargetUnit =
      resolveOrganization(targetSnap)?.subUnit ||
      targetSnap.subUnit ||
      targetSnap.unit
    let appliedUndo = false
    let revertedSnapshot: HistoryRecord | null = null
    setBusy(true)
    let saveResult: Awaited<ReturnType<typeof saveStateNow>> = { ok: false }
    try {
      saveResult = await saveStateNow(
      (current) => {
        appliedUndo = false
        revertedSnapshot = null
        const liveDoc = current.records.find((r) => r.id === targetSnap.id)
        if (!liveDoc || liveDoc.status !== "Disetujui" || liveDoc.unsubmittedClosed) {
          return current
        }
        const reverted = undoRecordValidation(
          liveDoc,
          undoReason,
          actorName,
          nowIso,
        )
        const unitLabel = formatRecordUnitLabel(reverted)
        const targetUnit =
          resolveOrganization(reverted)?.subUnit || reverted.subUnit || reverted.unit
        const staffNotif = createAppNotification({
          recipient: "staff",
          category: "validation_cancelled",
          title: reverted.title,
          message: `Validasi ${unitLabel} · ${reverted.period} dibatalkan oleh Admin.${reasonSummary}`,
          actor: actorName,
          createdAt: nowIso,
          targetMenu: "Riwayat",
          recordId: reverted.id,
          openRevision: true,
          unitLabel,
          periodLabel: reverted.period,
          targetUnit,
        })
        revertedSnapshot = reverted
        appliedUndo = true
        const clearedApprovedNotifs = markNotificationsActedForRecord(
          current.notifications,
          reverted.id,
          ["document_approved"],
          "staff",
          targetUnit,
        )
        return {
          ...current,
          records: current.records.map((r) =>
            r.id === reverted.id ? reverted : r,
          ),
          notifications: appendNotifications(clearedApprovedNotifs, staffNotif),
        }
      },
      {
        action: "validation_cancelled",
        entityType: "record",
        entityId: targetSnap.id,
        summary: `Batal validasi ${docCode} (${fallbackTargetUnit} · ${targetSnap.period}).${reasonSummary}`,
      },
      )
    } finally {
      setBusy(false)
    }

    if (!saveResult.ok || !appliedUndo || !revertedSnapshot) {
      notify(
        !saveResult.ok
          ? saveResult.error ||
              "Gagal membatalkan validasi di server. Silakan coba lagi."
          : "Dokumen ini tidak lagi berstatus Sudah Dilaporkan di server.",
        "error",
      )
      if (!appliedUndo && saveResult.ok) {
        setUndoTarget(null)
        setUndoReason("")
        void refreshFromServer()
      }
      return
    }

    const finalReverted = revertedSnapshot as HistoryRecord
    if (selected?.id === finalReverted.id) {
      resetReviewSelection()
    }
    if (detailRecord?.id === finalReverted.id) {
      setDetailRecord(finalReverted)
    }
    setUndoTarget(null)
    setUndoReason("")
    notify(
      `Validasi ${docCode} dibatalkan dan tersimpan di server. Dokumen kembali berstatus Revisi agar unit dapat memperbaiki data.`,
      "info",
    )
  }

  const openPeriodSettings = () => {
    if (onSelectMenu) {
      onSelectMenu("Periode dan Tenggat Waktu")
      return
    }
    const menu = document.querySelector<HTMLButtonElement>(
      '.side-nav button[aria-label="Periode dan Tenggat Waktu"]',
    )
    if (!menu) {
      notify("Menu Periode dan Tenggat Waktu tidak tersedia.")
      return
    }
    menu.click()
  }

  const openReminderCenter = (
    scope: NotificationTargetScope = "all",
    targetYear?: string,
    targetQuarter?: string,
  ) => {
    if (onOpenBroadcast) {
      if (targetYear || targetQuarter) {
        onOpenBroadcast({
          scope,
          ...(targetYear ? { year: targetYear } : {}),
          ...(targetQuarter ? { quarter: targetQuarter } : {}),
        })
      } else {
        onOpenBroadcast(scope)
      }
      return
    }
    notify("Tombol siaran pengingat tersedia di bilah atas.")
  }

  const periodSlots = [
    {
      key: "annual",
      kicker: "TAHUNAN",
      title: "Sasaran Kinerja Tahunan",
      subtitle: "Januari - Desember",
      label: "Sasaran Kinerja Tahunan",
      isAnnual: true,
    },
    {
      key: "I",
      kicker: "TRIWULAN",
      title: "Triwulan I",
      subtitle: "Januari - Maret",
      label: "Triwulan I",
      isAnnual: false,
    },
    {
      key: "II",
      kicker: "TRIWULAN",
      title: "Triwulan II",
      subtitle: "April - Juni",
      label: "Triwulan II",
      isAnnual: false,
    },
    {
      key: "III",
      kicker: "TRIWULAN",
      title: "Triwulan III",
      subtitle: "Juli - September",
      label: "Triwulan III",
      isAnnual: false,
    },
    {
      key: "IV",
      kicker: "TRIWULAN",
      title: "Triwulan IV",
      subtitle: "Oktober - Desember",
      label: "Triwulan IV",
      isAnnual: false,
    },
  ]

  const updateSlotDraft = (
    slotKey: string,
    updater: (prev: PeriodCardDraft) => PeriodCardDraft,
  ) => {
    setPeriodDrafts((current) => {
      const prev = current[slotKey] ?? slotToDraft(data.periods[slotKey])
      return {
        ...current,
        [slotKey]: updater(prev),
      }
    })
  }

  const clearSlotDraft = (slotKey: string) => {
    setPeriodDrafts((current) => {
      if (!(slotKey in current)) return current
      const next = { ...current }
      delete next[slotKey]
      return next
    })
  }

  const commitCardToggleOpen = async (
    slotKey: string,
    slotLabel: string,
    openNow: boolean,
    nextPeriod: {
      startDate: string
      deadline: string
      originalStartDate?: string
      originalDeadline?: string
      open: boolean
      closedByAdmin?: boolean
    },
    feedbackMessage: string,
  ) => {
    if (busyRef.current || busyAction) return
    const slotYear = slotKey.slice(0, 4)
    const existingSaved = data.periods[slotKey]
    const safeNextPeriod = preserveOriginalPeriodDates(existingSaved, nextPeriod)
    const quarterMatch = slotKey.match(/^(\d{4})-(I|II|III|IV)$/)
    if (openNow && quarterMatch) {
      const gate = validateQuarterOpenRequest({
        targetSlotKey: slotKey,
        nextPeriod: safeNextPeriod,
        periods: data.periods,
        records: data.records,
        now: nowMs,
      })
      if (!gate.ok) {
        setPeriodGateAlert(
          gate.code === "concurrent_open"
            ? {
                slotKey,
                code: gate.code,
                reason: gate.reason,
                activeQuarter: gate.activeQuarter,
                activeYear: gate.activeYear,
              }
            : {
                slotKey,
                code: gate.code,
                reason: gate.reason,
                pendingYear: gate.targetYear,
                pendingQuarter: gate.pendingQuarters[0],
              },
        )
        return notify(gate.reason, "error")
      }
    }

    setBusy(true)
    let gateError: {
      code: "concurrent_open" | "pending_validation"
      reason: string
      activeQuarter?: string
      activeYear?: string
      pendingYear?: string
      pendingQuarter?: string
    } | null = null
    let syncedMessage = ""
    let saveResult: Awaited<ReturnType<typeof saveStateNow>> = { ok: false }
    try {
      saveResult = await saveStateNow(
      (current) => {
        gateError = null
        syncedMessage = ""
        const mergedSlot = preserveOriginalPeriodDates(
          current.periods[slotKey],
          safeNextPeriod,
        )
        if (openNow && quarterMatch) {
          const liveGate = validateQuarterOpenRequest({
            targetSlotKey: slotKey,
            nextPeriod: mergedSlot,
            periods: current.periods,
            records: current.records,
            now: nowMs,
          })
          if (!liveGate.ok) {
            gateError =
              liveGate.code === "concurrent_open"
                ? {
                    code: liveGate.code,
                    reason: liveGate.reason,
                    activeQuarter: liveGate.activeQuarter,
                    activeYear: liveGate.activeYear,
                  }
                : {
                    code: liveGate.code,
                    reason: liveGate.reason,
                    pendingYear: liveGate.targetYear,
                    pendingQuarter: liveGate.pendingQuarters[0],
                  }
            return current
          }
        }
        const rawPeriods = {
          ...current.periods,
          [slotKey]: mergedSlot,
        }
        const nextPeriods =
          openNow && quarterMatch
            ? closeOtherQuarterFlags(rawPeriods, slotKey, nowMs)
            : rawPeriods

        let finalizedRecords = current.records
        const removedIds: string[] = []
        if (quarterMatch) {
          const periodLabel = `Triwulan ${quarterMatch[2]} · ${quarterMatch[1]}`
          if (openNow) {
            for (const rec of current.records) {
              if (
                rec.type === "Laporan Triwulan" &&
                rec.period === periodLabel &&
                isLegacyPendingUnsubmittedRecord(rec)
              ) {
                removedIds.push(rec.id)
              }
            }
            finalizedRecords = clearUnvalidatedClosedRecords(
              current.records,
              quarterMatch[1],
              quarterMatch[2],
            )
          } else {
            finalizedRecords = current.records.filter((rec) => {
              const dropOnClose =
                rec.type === "Laporan Triwulan" &&
                rec.period === periodLabel &&
                (rec.status === "Draf" || isLegacyPendingUnsubmittedRecord(rec))
              if (dropOnClose) removedIds.push(rec.id)
              return !dropOnClose
            })
          }
        }

        const resolved = resolveActivePeriodAfterChange({
          currentYear: current.year,
          currentQuarter: current.quarter,
          changedSlotKey: slotKey,
          periods: nextPeriods,
          now: nowMs,
        })
        syncedMessage = resolved.changed
          ? ` Tampilan unit otomatis diarahkan ke Triwulan ${resolved.quarter} · ${resolved.year}.`
          : ""
        const adminActor = session?.displayName || "Admin"
        const periodNotif = buildPeriodNotification({
          previousPeriod: current.periods[slotKey],
          nextPeriod,
          slotLabel,
          year: slotYear,
          isAnnual: slotKey.endsWith("-annual"),
          actor: adminActor,
        })
        const syncNotif =
          !periodNotif && resolved.changed
            ? createAppNotification({
                recipient: "staff",
                category: "default_period_changed",
                title: `Triwulan ${resolved.quarter} · Tahun ${resolved.year}`,
                message: `Tampilan aktif unit otomatis diarahkan ke jadwal yang dibuka Admin.`,
                actor: adminActor,
                targetMenu: "Dashboard",
                periodLabel: `Triwulan ${resolved.quarter} · ${resolved.year}`,
              })
            : null
        let nextNotifications = current.notifications
        if (periodNotif) {
          nextNotifications = appendNotifications(nextNotifications, periodNotif)
        } else if (syncNotif) {
          nextNotifications = appendNotifications(nextNotifications, syncNotif)
        }
        const deletedAtIso = new Date().toISOString()
        const nextDeletedMap: Record<string, string> = {
          ...(current.deletedRecordIds ?? {}),
        }
        for (const rid of removedIds) {
          nextDeletedMap[rid] = deletedAtIso
        }
        return {
          ...current,
          records: finalizedRecords,
          deletedRecordIds: nextDeletedMap,
          year: resolved.year,
          quarter: resolved.quarter,
          periods: nextPeriods,
          notifications: nextNotifications,
        }
      },
      {
        action: "period_updated",
        entityType: "period",
        entityId: slotKey,
        summary: `${openNow ? "Membuka" : "Mengunci"} ${slotLabel} Tahun ${slotYear}`,
      },
      )
    } finally {
      setBusy(false)
    }

    if (gateError) {
      const ge = gateError as {
        code: "concurrent_open" | "pending_validation"
        reason: string
        activeQuarter?: string
        activeYear?: string
        pendingYear?: string
        pendingQuarter?: string
      }
      setPeriodGateAlert({ slotKey, ...ge })
      notify(ge.reason, "error")
      return
    }
    if (!saveResult.ok) {
      notify(
        saveResult.error ||
          "Gagal menyimpan perubahan status periode ke server.",
        "error",
      )
      return
    }

    clearSlotDraft(slotKey)
    notify(`${feedbackMessage}${syncedMessage}`)
  }

  const handleCardToggleOpen = async (
    slotKey: string,
    slotLabel: string,
    openNow: boolean,
  ) => {
    if (busyAction) return
    setPeriodGateAlert(null)
    const draft = getSlotDraft(slotKey)

    if (!openNow) {
      const nextPeriod = {
        startDate: draft.startDate,
        deadline: draft.deadline,
        open: false,
        closedByAdmin: true,
      }
      await commitCardToggleOpen(
        slotKey,
        slotLabel,
        false,
        nextPeriod,
        `${slotLabel} (${periodYear}) dikunci untuk seluruh unit.`,
      )
      return
    }

    const scheduledCandidate = {
      startDate: draft.startDate,
      deadline: draft.deadline,
      open: true,
      closedByAdmin: false,
    }
    const hasScheduleDates = Boolean(
      draft.startDate.trim() || draft.deadline.trim(),
    )
    const candidateState = getPeriodState(scheduledCandidate, nowMs)

    if (
      hasScheduleDates &&
      (candidateState.canSubmit || candidateState.status === "upcoming")
    ) {
      await commitCardToggleOpen(
        slotKey,
        slotLabel,
        true,
        scheduledCandidate,
        candidateState.status === "upcoming"
          ? `${slotLabel} (${periodYear}) dijadwalkan otomatis (${formatPeriodWindow(scheduledCandidate)}).`
          : `${slotLabel} (${periodYear}) dibuka sesuai jadwal (${formatPeriodWindow(scheduledCandidate)}).`,
      )
      return
    }

    if (hasScheduleDates && candidateState.status === "invalid") {
      return notify(
        "Rentang tanggal mulai dan tenggat belum valid. Perbaiki tanggal terlebih dahulu.",
        "error",
      )
    }

    if (hasScheduleDates && candidateState.status === "expired") {
      const existingSaved = data.periods[slotKey]
      const preservedOrigDeadline =
        existingSaved?.originalDeadline?.trim() ||
        existingSaved?.deadline?.trim() ||
        scheduledCandidate.deadline
      const preservedOrigStart =
        existingSaved?.originalStartDate?.trim() ||
        existingSaved?.startDate?.trim() ||
        scheduledCandidate.startDate
      setConfirmDialog({
        title: `Tenggat ${slotLabel} Sudah Lewat`,
        message: `Tanggal tenggat (${formatPeriodWindow(scheduledCandidate)}) sudah melewati hari ini. Buka ${slotLabel} (${periodYear}) untuk pengiriman susulan? Tanggal tenggat asli (${formatJakartaDate(preservedOrigDeadline)}) tetap disimpan untuk menghitung status Selesai Terlambat / Lewat Tenggat secara otomatis.`,
        confirmLabel: "Buka Susulan (Simpan Tenggat Asli)",
        onConfirm: () =>
          commitCardToggleOpen(
            slotKey,
            slotLabel,
            true,
            {
              startDate: preservedOrigStart,
              deadline: "",
              originalStartDate: preservedOrigStart,
              originalDeadline: preservedOrigDeadline,
              open: true,
              closedByAdmin: false,
            },
            `${slotLabel} (${periodYear}) dibuka untuk pengiriman susulan. Tenggat asli (${formatJakartaDate(preservedOrigDeadline)}) tetap tersimpan.`,
          ),
      })
      return
    }

    await commitCardToggleOpen(
      slotKey,
      slotLabel,
      true,
      {
        startDate: "",
        deadline: "",
        open: true,
        closedByAdmin: false,
      },
      `${slotLabel} (${periodYear}) dibuka bebas tanpa batas tanggal untuk seluruh unit.`,
    )
  }

  const handleCardDateChange = (
    slotKey: string,
    field: "startDate" | "deadline",
    value: string,
  ) => {
    updateSlotDraft(slotKey, (prev) => ({
      ...prev,
      [field]: value,
    }))
  }

  const handleCardSave = async (
    e: React.FormEvent,
    slotKey: string,
    slotLabel: string,
  ) => {
    e.preventDefault()
    if (busyRef.current || busyAction) return
    const slotYear = slotKey.slice(0, 4)
    if (
      !/^\d{4}$/.test(slotYear) ||
      +slotYear < 2000 ||
      +slotYear > 2100
    ) {
      return notify("Tahun harus antara 2000 dan 2100.", "error")
    }
    const draft = getSlotDraft(slotKey)
    if (
      draft.startDate &&
      draft.deadline &&
      draft.startDate > draft.deadline
    ) {
      return notify(
        "Tanggal mulai tidak boleh lebih akhir daripada tenggat waktu.",
        "error",
      )
    }
    const hasDates = Boolean(draft.startDate.trim() || draft.deadline.trim())
    const existingSlot = data.periods[slotKey]
    const rawCandidate = {
      startDate: draft.startDate,
      deadline: draft.deadline,
      open: hasDates ? true : draft.open,
      closedByAdmin: hasDates ? false : !draft.open,
    }
    const candidateCheck = getPeriodState(rawCandidate, nowMs)
    const isActivelyOpening =
      rawCandidate.open &&
      (candidateCheck.canSubmit || candidateCheck.status === "upcoming")
    const nextPeriod = preserveOriginalPeriodDates(existingSlot, {
      ...rawCandidate,
      open:
        candidateCheck.status === "expired"
          ? Boolean(existingSlot?.open)
          : rawCandidate.open,
    })
    const nextState = getPeriodState(nextPeriod, nowMs)
    const quarterMatch = slotKey.match(/^(\d{4})-(I|II|III|IV)$/)
    setPeriodGateAlert(null)
    if (isActivelyOpening && quarterMatch) {
      const gate = validateQuarterOpenRequest({
        targetSlotKey: slotKey,
        nextPeriod,
        periods: data.periods,
        records: data.records,
        now: nowMs,
      })
      if (!gate.ok) {
        setPeriodGateAlert(
          gate.code === "concurrent_open"
            ? {
                slotKey,
                code: gate.code,
                reason: gate.reason,
                activeQuarter: gate.activeQuarter,
                activeYear: gate.activeYear,
              }
            : {
                slotKey,
                code: gate.code,
                reason: gate.reason,
                pendingYear: gate.targetYear,
                pendingQuarter: gate.pendingQuarters[0],
              },
        )
        return notify(gate.reason, "error")
      }
    }
    setBusy(true)
    let gateError: {
      code: "concurrent_open" | "pending_validation"
      reason: string
      activeQuarter?: string
      activeYear?: string
      pendingYear?: string
      pendingQuarter?: string
    } | null = null
    let syncedMessage = ""
    let saveResult: Awaited<ReturnType<typeof saveStateNow>> = { ok: false }
    try {
      saveResult = await saveStateNow(
      (current) => {
        gateError = null
        syncedMessage = ""
        const mergedSlot = preserveOriginalPeriodDates(
          current.periods[slotKey],
          nextPeriod,
        )
        if (isActivelyOpening && quarterMatch) {
          const liveGate = validateQuarterOpenRequest({
            targetSlotKey: slotKey,
            nextPeriod: mergedSlot,
            periods: current.periods,
            records: current.records,
            now: nowMs,
          })
          if (!liveGate.ok) {
            gateError =
              liveGate.code === "concurrent_open"
                ? {
                    code: liveGate.code,
                    reason: liveGate.reason,
                    activeQuarter: liveGate.activeQuarter,
                    activeYear: liveGate.activeYear,
                  }
                : {
                    code: liveGate.code,
                    reason: liveGate.reason,
                    pendingYear: liveGate.targetYear,
                    pendingQuarter: liveGate.pendingQuarters[0],
                  }
            return current
          }
        }
        const rawPeriods = {
          ...current.periods,
          [slotKey]: mergedSlot,
        }
        const nextPeriods =
          isActivelyOpening && quarterMatch
            ? closeOtherQuarterFlags(rawPeriods, slotKey, nowMs)
            : rawPeriods

        let finalizedRecords = current.records
        const removedIds: string[] = []
        if (quarterMatch) {
          const periodLabel = `Triwulan ${quarterMatch[2]} · ${quarterMatch[1]}`
          if (nextState.canSubmit || nextState.status === "upcoming") {
            for (const rec of current.records) {
              if (
                rec.type === "Laporan Triwulan" &&
                rec.period === periodLabel &&
                isLegacyPendingUnsubmittedRecord(rec)
              ) {
                removedIds.push(rec.id)
              }
            }
            finalizedRecords = clearUnvalidatedClosedRecords(
              current.records,
              quarterMatch[1],
              quarterMatch[2],
            )
          } else {
            finalizedRecords = current.records.filter((rec) => {
              const dropOnClose =
                rec.type === "Laporan Triwulan" &&
                rec.period === periodLabel &&
                (rec.status === "Draf" || isLegacyPendingUnsubmittedRecord(rec))
              if (dropOnClose) removedIds.push(rec.id)
              return !dropOnClose
            })
          }
        }

        const resolved = resolveActivePeriodAfterChange({
          currentYear: current.year,
          currentQuarter: current.quarter,
          changedSlotKey: slotKey,
          periods: nextPeriods,
          now: nowMs,
        })
        syncedMessage = resolved.changed
          ? ` Tampilan unit otomatis diarahkan ke Triwulan ${resolved.quarter} · ${resolved.year}.`
          : ""
        const adminActor = session?.displayName || "Admin"
        const periodNotif = buildPeriodNotification({
          previousPeriod: current.periods[slotKey],
          nextPeriod,
          slotLabel,
          year: slotYear,
          isAnnual: slotKey.endsWith("-annual"),
          actor: adminActor,
        })
        const syncNotif =
          !periodNotif && resolved.changed
            ? createAppNotification({
                recipient: "staff",
                category: "default_period_changed",
                title: `Triwulan ${resolved.quarter} · Tahun ${resolved.year}`,
                message: `Tampilan aktif unit otomatis diarahkan ke jadwal yang dibuka Admin.`,
                actor: adminActor,
                targetMenu: "Dashboard",
                periodLabel: `Triwulan ${resolved.quarter} · ${resolved.year}`,
              })
            : null
        let nextNotifications = current.notifications
        if (periodNotif) {
          nextNotifications = appendNotifications(nextNotifications, periodNotif)
        } else if (syncNotif) {
          nextNotifications = appendNotifications(nextNotifications, syncNotif)
        }
        const deletedAtIso = new Date().toISOString()
        const nextDeletedMap: Record<string, string> = {
          ...(current.deletedRecordIds ?? {}),
        }
        for (const rid of removedIds) {
          nextDeletedMap[rid] = deletedAtIso
        }
        return {
          ...current,
          records: finalizedRecords,
          deletedRecordIds: nextDeletedMap,
          year: resolved.year,
          quarter: resolved.quarter,
          periods: nextPeriods,
          notifications: nextNotifications,
        }
      },
      {
        action: "period_updated",
        entityType: "period",
        entityId: slotKey,
        summary: `Menyimpan jadwal ${slotLabel} ${slotYear} (${formatPeriodStatusTag(nextState.status)})`,
      },
      )
    } finally {
      setBusy(false)
    }

    if (gateError) {
      const ge = gateError as {
        code: "concurrent_open" | "pending_validation"
        reason: string
        activeQuarter?: string
        activeYear?: string
        pendingYear?: string
        pendingQuarter?: string
      }
      setPeriodGateAlert({ slotKey, ...ge })
      notify(ge.reason, "error")
      return
    }
    if (!saveResult.ok) {
      notify(
        saveResult.error || "Gagal menyimpan jadwal periode ke server.",
        "error",
      )
      return
    }

    clearSlotDraft(slotKey)
    notify(
      `Jadwal ${slotLabel} ${slotYear} tersimpan di server (${formatPeriodStatusTag(nextState.status)}).${syncedMessage}`,
    )
  }

  const handleResetPeriodSlot = (slotKey: string, slotLabel: string) => {
    if (busyRef.current || busyAction) return
    const slotYear = slotKey.slice(0, 4)
    setConfirmDialog({
      title: `Reset Jadwal ${slotLabel}?`,
      message: `Tanggal mulai & tenggat ${slotLabel} Tahun ${slotYear} akan dikosongkan dan status dikembalikan menjadi Belum Dibuka.`,
      confirmLabel: "Ya, Reset Jadwal",
      danger: true,
      onConfirm: async () => {
        if (busyRef.current) return
        setBusy(true)
        let saveResult: Awaited<ReturnType<typeof saveStateNow>> = { ok: false }
        try {
          saveResult = await saveStateNow(
            (current) => {
              const existing = current.periods[slotKey]
              const qm = slotKey.match(/^(\d{4})-(I|II|III|IV)$/)
              const hasNonDraft = qm
                ? current.records.some(
                    (r) =>
                      r.type === "Laporan Triwulan" &&
                      r.status !== "Draf" &&
                      !r.unsubmittedClosed &&
                      r.period === `Triwulan ${qm[2]} · ${qm[1]}`,
                  )
                : current.records.some(
                    (r) =>
                      r.type === "Sasaran Kinerja" &&
                      r.status !== "Draf" &&
                      !r.unsubmittedClosed &&
                      r.period === `Tahun ${slotYear}`,
                  )
              const baseReset = {
                startDate: "",
                deadline: "",
                open: false,
                closedByAdmin: false,
              }
              return {
                ...current,
                periods: {
                  ...current.periods,
                  [slotKey]: hasNonDraft
                    ? preserveOriginalPeriodDates(existing, baseReset)
                    : baseReset,
                },
              }
            },
            {
              action: "period_updated",
              entityType: "period",
              entityId: slotKey,
              summary: `Reset jadwal ${slotLabel} Tahun ${slotYear}`,
            },
          )
        } finally {
          setBusy(false)
        }
        if (!saveResult.ok) {
          notify(saveResult.error || "Gagal mereset jadwal periode.", "error")
          return
        }
        clearSlotDraft(slotKey)
        notify(`Jadwal ${slotLabel} ${slotYear} berhasil direset.`, "info")
      },
    })
  }

  const handleAddNewYear = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busyRef.current || busyAction) return
    const candidate = newYearInput.trim()
    if (
      !/^\d{4}$/.test(candidate) ||
      Number(candidate) < 2020 ||
      Number(candidate) > 2100
    ) {
      return notify("Masukkan tahun 4 digit yang valid (2020-2100).", "error")
    }
    if (allYears.includes(candidate)) {
      if (hasDirtyPeriodCards && !confirmNavigation()) return
      selectPeriodYear(candidate)
      return notify(
        `Tahun ${candidate} sudah tersedia. Menampilkan kartu jadwal tahun ${candidate}.`,
      )
    }
    if (hasDirtyPeriodCards && !confirmNavigation()) return

    setBusy(true)
    let alreadyExists = false
    let saveResult: Awaited<ReturnType<typeof saveStateNow>> = { ok: false }
    try {
      saveResult = await saveStateNow(
      (current) => {
        alreadyExists = false
        if (collectReportingYears(current).includes(candidate)) {
          alreadyExists = true
          return current
        }
        const nextPeriods = { ...current.periods }
        for (const slot of ["annual", "I", "II", "III", "IV"]) {
          const slotId = `${candidate}-${slot}`
          if (!nextPeriods[slotId]) {
            nextPeriods[slotId] = { startDate: "", deadline: "", open: false }
          }
        }
        const yearNotif = createAppNotification({
          recipient: "staff",
          category: "year_added",
          title: `Tahun Pelaporan ${candidate}`,
          message: `Sudah ditambahkan oleh Admin; pengiriman mengikuti jadwal tiap periode.`,
          actor: session?.displayName || "Admin",
          targetMenu: "Dashboard",
          periodLabel: `Tahun ${candidate}`,
        })
        return {
          ...current,
          availableYears: Array.from(
            new Set([...(current.availableYears ?? []), candidate]),
          ).sort((a, b) => Number(b) - Number(a)),
          deletedYears: (current.deletedYears ?? []).filter(
            (y) => y !== candidate,
          ),
          periods: nextPeriods,
          notifications: appendNotifications(current.notifications, yearNotif),
        }
      },
      {
        action: "year_added",
        entityType: "year",
        entityId: candidate,
        summary: `Menambahkan tahun pelaporan ${candidate}`,
      },
      )
    } finally {
      setBusy(false)
    }

    if (alreadyExists) {
      selectPeriodYear(candidate)
      setShowAddYear(false)
      notify(
        `Tahun ${candidate} sudah tersedia di server. Menampilkan kartu jadwal tahun ${candidate}.`,
        "info",
      )
      return
    }
    if (!saveResult.ok) {
      notify(
        saveResult.error || "Gagal menambahkan tahun pelaporan ke server.",
        "error",
      )
      return
    }

    selectPeriodYear(candidate)
    setShowAddYear(false)
    const highestYear = Math.max(...allYears.map(Number), Number(candidate))
    setNewYearInput(String(highestYear + 1))
    notify(
      `Tahun pelaporan ${candidate} ditambahkan di server. Nyalakan switch periode di bawah untuk membuka akses unit.`,
    )
  }

  const handleDeleteYear = async (targetYear: string) => {
    if (busyRef.current || busyAction) return
    if (allYears.length <= 1) {
      return notify(
        "Minimal harus tersisa satu tahun pelaporan di sistem.",
        "error",
      )
    }
    if (targetYear === data.year) {
      return notify(
        `Tahun ${targetYear} sedang menjadi tahun aktif unit. Pindahkan periode aktif ke tahun lain terlebih dahulu sebelum menghapus.`,
        "error",
      )
    }
    const submittedInYear = data.records.filter(
      (r) => r.status !== "Draf" && r.period.includes(targetYear),
    )
    if (submittedInYear.length > 0) {
      return notify(
        `Tahun ${targetYear} masih memiliki ${submittedInYear.length} dokumen arsip resmi sehingga tidak dapat dihapus.`,
        "error",
      )
    }
    setConfirmDialog({
      title: `Hapus Tahun Pelaporan ${targetYear}?`,
      message: `Seluruh jadwal kosong dan draf pada Tahun ${targetYear} akan dihapus dari server dan dicatat di log audit.`,
      confirmLabel: `Ya, Hapus Tahun ${targetYear}`,
      danger: true,
      onConfirm: async () => {
        if (busyRef.current) return
        setBusy(true)
        let blockReason = ""
        let saveResult: Awaited<ReturnType<typeof saveStateNow>> = { ok: false }
        try {
          saveResult = await saveStateNow(
            (current) => {
              blockReason = ""
              const liveYears = collectReportingYears(current)
              if (liveYears.length <= 1) {
                blockReason = "Minimal harus tersisa satu tahun pelaporan di sistem."
                return current
              }
              if (current.year === targetYear) {
                blockReason = `Tahun ${targetYear} sedang menjadi tahun aktif unit. Pindahkan periode aktif terlebih dahulu.`
                return current
              }
              const liveSubmitted = current.records.filter(
                (r) => r.status !== "Draf" && r.period.includes(targetYear),
              )
              if (liveSubmitted.length > 0) {
                blockReason = `Tahun ${targetYear} kini memiliki ${liveSubmitted.length} dokumen arsip resmi sehingga tidak dapat dihapus.`
                return current
              }
              const nextPeriods = { ...current.periods }
              for (const slot of ["annual", "I", "II", "III", "IV"]) {
                delete nextPeriods[`${targetYear}-${slot}`]
              }
              const removedDraftIds: string[] = []
              const nextRecords = current.records.filter((r) => {
                const isYearDraft =
                  r.status === "Draf" && r.period.includes(targetYear)
                if (isYearDraft) removedDraftIds.push(r.id)
                return !isYearDraft
              })
              const deletedAtIso = new Date().toISOString()
              const nextDeletedMap: Record<string, string> = {
                ...(current.deletedRecordIds ?? {}),
              }
              for (const rid of removedDraftIds) {
                nextDeletedMap[rid] = deletedAtIso
              }
              const removedRecordSet = new Set(removedDraftIds)
              const yearRegex = new RegExp(`\\b${targetYear}\\b`)
              const nextDeletedNotifs: Record<string, string> = {
                ...(current.deletedNotificationIds ?? {}),
              }
              const nextNotifications = (current.notifications ?? []).filter(
                (n) => {
                  const matchesYear =
                    (n.recordId && removedRecordSet.has(n.recordId)) ||
                    (n.periodLabel && yearRegex.test(n.periodLabel))
                  if (matchesYear) {
                    nextDeletedNotifs[n.id] = deletedAtIso
                    return false
                  }
                  return true
                },
              )
              return {
                ...current,
                records: nextRecords,
                deletedRecordIds: nextDeletedMap,
                notifications: nextNotifications,
                deletedNotificationIds: nextDeletedNotifs,
                availableYears: (current.availableYears ?? []).filter(
                  (y) => y !== targetYear,
                ),
                deletedYears: Array.from(
                  new Set([...(current.deletedYears ?? []), targetYear]),
                ),
                periods: nextPeriods,
              }
            },
            {
              action: "year_deleted",
              entityType: "year",
              entityId: targetYear,
              summary: `Menghapus tahun pelaporan kosong ${targetYear} beserta jadwalnya`,
            },
          )
        } finally {
          setBusy(false)
        }

        if (blockReason) {
          notify(blockReason, "error")
          return
        }
        if (!saveResult.ok) {
          notify(saveResult.error || "Gagal menghapus tahun di server.", "error")
          return
        }
        clearYearPeriodDrafts(targetYear)
        const fallbackYear =
          allYears.find((y) => y !== targetYear) ?? data.year
        selectPeriodYear(fallbackYear)
        if (year === targetYear) setYear("")
        if (qaCleanupYear === targetYear) setQaCleanupYear("")
        notify(`Tahun pelaporan ${targetYear} berhasil dihapus.`, "info")
      },
    })
  }

  const currentCalendarYear = Number(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
    }).format(new Date(nowMs)),
  )
  const candidateQaYears = useMemo(
    () =>
      allYears.filter((y) => {
        if (y === data.year) return false
        const num = Number(y)
        return Number.isFinite(num) && num > currentCalendarYear + 1
      }),
    [allYears, data.year, currentCalendarYear],
  )
  const getOpenPeriodSlotsForYear = (yr: string): string[] => {
    const slotNames: Record<string, string> = {
      annual: "Sasaran Kinerja Tahunan",
      I: "Triwulan I",
      II: "Triwulan II",
      III: "Triwulan III",
      IV: "Triwulan IV",
    }
    return Object.entries(data.periods)
      .filter(([k, p]) => k.startsWith(`${yr}-`) && getPeriodState(p, nowMs).canSubmit)
      .map(([k]) => slotNames[k.slice(yr.length + 1)] ?? k)
  }
  const cleanableQaYears = useMemo(
    () =>
      candidateQaYears.filter((y) => getOpenPeriodSlotsForYear(y).length === 0),
    [candidateQaYears, data.periods, nowMs],
  )
  useEffect(() => {
    if (qaCleanupYear && !candidateQaYears.includes(qaCleanupYear)) {
      setQaCleanupYear("")
    }
  }, [qaCleanupYear, candidateQaYears])
  const selectedQaOpenSlots = useMemo(
    () => (qaCleanupYear ? getOpenPeriodSlotsForYear(qaCleanupYear) : []),
    [qaCleanupYear, data.periods, nowMs],
  )
  const qaCleanupPreviewCounts = useMemo(() => {
    const targetYr = qaCleanupYear.trim()
    if (!/^\d{4}$/.test(targetYr)) {
      return { total: 0, submitted: 0, draft: 0 }
    }
    const re = new RegExp(`\\b${targetYr}\\b`)
    let submitted = 0
    let draft = 0
    for (const r of data.records) {
      if (!re.test(r.period || "")) continue
      if (r.status === "Draf") draft += 1
      else submitted += 1
    }
    return { total: submitted + draft, submitted, draft }
  }, [qaCleanupYear, data.records])

  const handleSubmitQaCleanup = async (event: React.FormEvent) => {
    event.preventDefault()
    if (qaCleanupBusyRef.current || qaCleanupBusy) return
    if (sessionMismatch) {
      setQaCleanupError(
        `Sesi browser telah berganti ke @${sessionMismatch.username}. Muat ulang halaman sebelum menjalankan pembersihan QA.`,
      )
      return
    }
    setQaCleanupError("")
    const targetYr = qaCleanupYear.trim()
    if (!/^\d{4}$/.test(targetYr)) {
      setQaCleanupError("Pilih tahun pelaporan QA yang valid.")
      return
    }
    if (targetYr === data.year) {
      setQaCleanupError(
        `Tahun ${targetYr} sedang menjadi tahun aktif unit. Pindahkan periode aktif terlebih dahulu.`,
      )
      return
    }
    if (!cleanableQaYears.includes(targetYr)) {
      setQaCleanupError(
        `Tahun ${targetYr} dilindungi (tahun produksi/aktif atau masih ada periode dibuka) dan tidak dapat dibersihkan.`,
      )
      return
    }
    if (qaCleanupReason.trim().length < 5) {
      setQaCleanupError("Alasan pembersihan minimal 5 karakter.")
      return
    }
    if (qaCleanupPhrase.trim() !== targetYr) {
      setQaCleanupError(`Ketik tepat tahun "${targetYr}" untuk konfirmasi penghapusan.`)
      return
    }

    qaCleanupBusyRef.current = true
    setQaCleanupBusy(true)
    const cleanupController = new AbortController()
    const cleanupTimer = window.setTimeout(
      () => cleanupController.abort(),
      30_000,
    )
    try {
      const flushRes = await flushPendingSave()
      if (!flushRes.ok) {
        setQaCleanupError(
          flushRes.error ||
            "Gagal menyinkronkan perubahan tertunda sebelum pembersihan QA. Coba lagi.",
        )
        return
      }
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      }
      if (session?.username) {
        headers["X-Expected-User"] = session.username
      }
      const response = await fetch("/api/admin/qa-cleanup", {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify({
          year: targetYr,
          reason: qaCleanupReason.trim(),
          confirmPhrase: qaCleanupPhrase.trim(),
        }),
        signal: cleanupController.signal,
      })
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
        removedCount?: number
        message?: string
        version?: number
        data?: unknown
      }
      if (!response.ok || !payload.ok) {
        setQaCleanupError(
          payload.error || "Gagal menjalankan pembersihan data QA di server.",
        )
        return
      }
      const nextActiveYear =
        (payload.data as { year?: string } | undefined)?.year || data.year
      if (payload.data) {
        applyServerSnapshot(payload.data, payload.version)
      } else {
        await refreshFromServer()
      }
      clearYearPeriodDrafts(targetYr)
      setQaCleanupOpen(false)
      setQaCleanupYear("")
      setQaCleanupReason("")
      setQaCleanupPhrase("")
      if (periodYear === targetYr) {
        selectPeriodYear(nextActiveYear)
      }
      if (year === targetYr) {
        setYear("")
      }
      notify(
        payload.message ||
          `Pembersihan QA Tahun ${targetYr} berhasil (${payload.removedCount ?? 0} dokumen dihapus dan tercatat di log audit).`,
      )
    } catch (err) {
      setQaCleanupError(
        err instanceof Error && err.name === "AbortError"
          ? "Permintaan pembersihan QA melebihi batas waktu (30 detik). Muat ulang halaman untuk memastikan status data."
          : "Gagal terhubung ke server saat pembersihan QA.",
      )
    } finally {
      window.clearTimeout(cleanupTimer)
      qaCleanupBusyRef.current = false
      setQaCleanupBusy(false)
    }
  }

  const handleDeleteDraftRecord = (record: HistoryRecord) => {
    if (busyRef.current || busyAction || record.status !== "Draf") return
    const docCode = formatDisplayDocumentCode(record)
    setConfirmDialog({
      title: `Hapus Draf ${docCode}?`,
      message: `Dokumen draf ${record.unit} · ${record.period} akan dihapus permanen dari server dan tercatat di log audit.`,
      confirmLabel: "Ya, Hapus Draf",
      danger: true,
      onConfirm: async () => {
        if (busyRef.current) return
        setBusy(true)
        const deletedAtIso = new Date().toISOString()
        let deleted = false
        let saveResult: Awaited<ReturnType<typeof saveStateNow>> = { ok: false }
        try {
          saveResult = await saveStateNow(
            (current) => {
              deleted = false
              const live = current.records.find((r) => r.id === record.id)
              if (!live || live.status !== "Draf") return current
              deleted = true
              return {
                ...current,
                records: current.records.filter((r) => r.id !== record.id),
                deletedRecordIds: {
                  ...(current.deletedRecordIds ?? {}),
                  [record.id]: deletedAtIso,
                },
              }
            },
            {
              action: "draft_deleted",
              entityType: "record",
              entityId: record.id,
              summary: `Menghapus draf ${docCode} (${record.unit} · ${record.period})`,
            },
          )
        } finally {
          setBusy(false)
        }
        if (!saveResult.ok) {
          notify(saveResult.error || "Gagal menghapus draf di server.", "error")
          return
        }
        if (!deleted) {
          notify("Draf sudah tidak tersedia atau telah dikirim oleh unit.", "info")
          void refreshFromServer()
          return
        }
        notify(`Draf ${docCode} berhasil dihapus.`, "info")
      },
    })
  }

  const handleEvidenceVerifiedChange = async (
    recordId: string,
    sasaranId: string,
    updated: EvidenceAttachment,
  ) => {
    const nowIso = new Date().toISOString()
    const saveResult = await saveStateNow(
      (current) => ({
        ...current,
        records: current.records.map((rec) => {
          if (rec.id !== recordId || !rec.triwulanPrograms) return rec
          return {
            ...rec,
            updatedAt: nowIso,
            triwulanPrograms: rec.triwulanPrograms.map((prog) => ({
              ...prog,
              sasaranList: prog.sasaranList.map((sas) =>
                sas.id === sasaranId || sas.evidenceFile?.id === updated.id
                  ? { ...sas, evidenceFile: updated }
                  : sas,
              ),
            })),
          }
        }),
      }),
      {
        action: "evidence_verified",
        entityType: "evidence",
        entityId: updated.id,
        summary: `${updated.verified ? "Memverifikasi" : "Membatalkan verifikasi"} berkas eviden ${updated.name} pada dokumen ${recordId}`,
      },
    )
    if (!saveResult.ok) {
      notify(
        saveResult.error || "Gagal menyimpan status verifikasi eviden.",
        "error",
      )
      return
    }
    notify(
      updated.verified
        ? `Berkas eviden "${updated.name}" ditandai terverifikasi peninjau.`
        : `Status verifikasi berkas "${updated.name}" dibatalkan.`,
      "info",
    )
  }

  const handleSetPrimaryUnitPeriod = async (
    targetYear: string,
    targetQuarter: string,
  ) => {
    if (busyRef.current || busyAction) return
    setBusy(true)
    let changed = false
    let saveResult: Awaited<ReturnType<typeof saveStateNow>> = { ok: false }
    try {
      saveResult = await saveStateNow(
      (current) => {
        changed =
          current.year !== targetYear || current.quarter !== targetQuarter
        if (!changed) return current
        const activeNotif = createAppNotification({
          recipient: "staff",
          category: "default_period_changed",
          title: `Triwulan ${targetQuarter} · Tahun ${targetYear}`,
          message: `Tampilan utama beranda dan input unit diarahkan ke jadwal ini.`,
          actor: session?.displayName || "Admin",
          targetMenu: "Dashboard",
          periodLabel: `Triwulan ${targetQuarter} · ${targetYear}`,
        })
        return {
          ...current,
          year: targetYear,
          quarter: targetQuarter,
          availableYears: Array.from(
            new Set([...(current.availableYears ?? []), targetYear]),
          ).sort((a, b) => Number(b) - Number(a)),
          deletedYears: (current.deletedYears ?? []).filter(
            (y) => y !== targetYear,
          ),
          notifications: appendNotifications(current.notifications, activeNotif),
        }
      },
      {
        action: "period_updated",
        entityType: "period",
        entityId: `${targetYear}-${targetQuarter}`,
        summary: `Mengarahkan tampilan utama unit ke Triwulan ${targetQuarter} Tahun ${targetYear}`,
      },
      )
    } finally {
      setBusy(false)
    }
    if (!saveResult.ok) {
      notify(saveResult.error || "Gagal mengubah tampilan periode utama.", "error")
      return
    }
    notify(
      changed
        ? `Tampilan utama unit diarahkan ke Triwulan ${targetQuarter} Tahun ${targetYear}.`
        : `Tampilan utama unit sudah berada di Triwulan ${targetQuarter} Tahun ${targetYear}.`,
      changed ? "success" : "info",
    )
  }

  const renderPeriodCard = (slot: (typeof periodSlots)[number]) => {
    const slotKey = `${periodYear}-${slot.key}`
    const savedPeriod = data.periods[slotKey] ?? {
      startDate: "",
      deadline: "",
      open: false,
    }
    const savedState = getPeriodState(savedPeriod, nowMs)
    const draft = getSlotDraft(slotKey)
    const isDirty = isSlotDirty(slotKey)
    const draftHasDates = Boolean(
      draft.startDate.trim() || draft.deadline.trim(),
    )
    const previewObj = draftToPeriodObj(
      isDirty && draftHasDates && !savedPeriod.open
        ? { ...draft, open: true }
        : draft,
      savedPeriod,
    )
    const previewState = getPeriodState(previewObj, nowMs)
    const willAutoOpenOnSave = Boolean(
      isDirty &&
        draftHasDates &&
        !savedPeriod.open &&
        (previewState.canSubmit || previewState.status === "upcoming"),
    )
    const isLiveOpen = Boolean(
      savedPeriod.open &&
        (savedState.canSubmit || savedState.status === "upcoming"),
    )
    const isPrimaryUnitPeriod =
      !slot.isAnnual &&
      periodYear === data.year &&
      slot.key === data.quarter

    const statusLabel = formatPeriodCardStatusNote(previewObj, nowMs)

    return (
      <form
        key={slotKey}
        className={`panel admin-panel admin-slot-card${slot.isAnnual ? " is-annual-card" : ""}${previewState.status === "open" ? " is-active" : ""}${isPrimaryUnitPeriod ? " is-unit-primary" : ""}${isDirty ? " is-dirty" : ""}`}
        onSubmit={(e) => handleCardSave(e, slotKey, slot.label)}
      >
        <div className="admin-slot-head">
          <div className="admin-slot-identity">
            <span className="admin-slot-kicker">{slot.kicker}</span>
            <div className="admin-slot-heading">
              <strong className="admin-slot-title">{slot.title}</strong>
              <span className="admin-slot-subtitle">{slot.subtitle}</span>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            disabled={busyAction}
            aria-checked={isLiveOpen}
            aria-label={
              isLiveOpen
                ? `Kunci akses ${slot.label} ${periodYear}`
                : `Buka akses ${slot.label} ${periodYear}`
            }
            title={
              isLiveOpen
                ? "Klik untuk mengunci periode sekarang"
                : "Klik untuk membuka periode dan mengarahkan tampilan unit ke jadwal ini"
            }
            className={`admin-switch${isLiveOpen ? " is-on" : ""}`}
            onClick={() =>
              handleCardToggleOpen(slotKey, slot.label, !isLiveOpen)
            }
          >
            <span className="admin-switch-thumb" aria-hidden="true" />
          </button>
        </div>

        <div className="admin-slot-body">
          <div className="admin-slot-status-row">
            <div className="admin-slot-status-group">
              <span className={`admin-slot-status is-${previewState.status}`}>
                <span className="admin-slot-dot" aria-hidden="true" />
                {statusLabel}
              </span>
              {isPrimaryUnitPeriod && (
                <span className="admin-slot-unit-badge">Tampil di Unit</span>
              )}
            </div>
            <div className="admin-slot-status-actions">
              {isDirty && (
                <span className="admin-slot-dirty-tag">
                  {willAutoOpenOnSave
                    ? "Akan dibuka saat disimpan"
                    : "Belum disimpan"}
                </span>
              )}
            </div>
          </div>

          <div className="admin-slot-dates">
            <label htmlFor={`period-start-${slotKey}`}>
              <span>
                Mulai Pengisian <small>00:00 WIB</small>
              </span>
              <input
                id={`period-start-${slotKey}`}
                name={`periodStart-${slotKey}`}
                type="date"
                value={draft.startDate}
                onChange={(e) =>
                  handleCardDateChange(slotKey, "startDate", e.target.value)
                }
              />
            </label>
            <label htmlFor={`period-deadline-${slotKey}`}>
              <span>
                Tenggat Waktu <small>23:59 WIB</small>
              </span>
              <input
                id={`period-deadline-${slotKey}`}
                name={`periodDeadline-${slotKey}`}
                type="date"
                value={draft.deadline}
                onChange={(e) =>
                  handleCardDateChange(slotKey, "deadline", e.target.value)
                }
              />
            </label>
          </div>
          {(() => {
            const origDl = resolveEffectiveOriginalDeadline(savedPeriod)
            if (!origDl || origDl === savedPeriod.deadline) return null
            return (
              <p className="admin-slot-orig-deadline">
                Tenggat asli tersimpan: <strong>{formatJakartaDate(origDl)}</strong> (acuan otomatis status Selesai Terlambat).
              </p>
            )
          })()}

          {periodGateAlert?.slotKey === slotKey && (
            <div className="admin-slot-gate-alert" role="alert">
              <div className="admin-slot-gate-copy">
                <Icon name="alert" size={16} />
                <span>{periodGateAlert.reason}</span>
              </div>
              <div className="admin-slot-gate-actions">
                {periodGateAlert.code === "concurrent_open" &&
                  periodGateAlert.activeYear &&
                  periodGateAlert.activeYear !== periodYear && (
                    <button
                      type="button"
                      className="admin-slot-gate-btn"
                      onClick={() => selectPeriodYear(periodGateAlert.activeYear!)}
                    >
                      Lihat Tahun {periodGateAlert.activeYear}
                    </button>
                  )}
                {periodGateAlert.code === "pending_validation" && onSelectMenu && (
                  <button
                    type="button"
                    className="admin-slot-gate-btn"
                    onClick={() => {
                      pendingNavFilterRef.current = {
                        year: periodGateAlert.pendingYear,
                        quarter: periodGateAlert.pendingQuarter,
                      }
                      setPeriodGateAlert(null)
                      onSelectMenu("Verifikasi Laporan Triwulan")
                    }}
                  >
                    Buka Verifikasi Laporan Triwulan
                  </button>
                )}
                <button
                  type="button"
                  className="admin-slot-gate-dismiss"
                  aria-label="Tutup peringatan"
                  onClick={() => setPeriodGateAlert(null)}
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          <div className="admin-slot-footer">
            {isDirty ? (
              <>
                <button
                  className="admin-primary"
                  type="submit"
                  disabled={busyAction}
                >
                  {busyAction ? "Menyimpan..." : "Simpan Jadwal"}
                </button>
                <button
                  type="button"
                  className="admin-secondary-btn"
                  disabled={busyAction}
                  onClick={() => clearSlotDraft(slotKey)}
                >
                  Batal
                </button>
                {(draft.startDate || draft.deadline) && (
                  <button
                    type="button"
                    className="admin-secondary-btn"
                    disabled={busyAction}
                    onClick={() =>
                      updateSlotDraft(slotKey, (prev) => ({
                        ...prev,
                        startDate: "",
                        deadline: "",
                      }))
                    }
                  >
                    Kosongkan
                  </button>
                )}
              </>
            ) : (
              <>
                {!slot.isAnnual && !isPrimaryUnitPeriod && (
                  <button
                    type="button"
                    className="admin-secondary-btn"
                    disabled={busyAction}
                    onClick={() =>
                      void handleSetPrimaryUnitPeriod(periodYear, slot.key)
                    }
                  >
                    Tampilkan di Unit
                  </button>
                )}
                {(savedPeriod.startDate ||
                  savedPeriod.deadline ||
                  savedPeriod.open) && (
                  <button
                    type="button"
                    className="admin-secondary-btn"
                    disabled={busyAction}
                    onClick={() =>
                      void handleResetPeriodSlot(slotKey, slot.label)
                    }
                  >
                    Reset Jadwal
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </form>
    )
  }

  const isArchivePage = active === "Arsip dan Rekapitulasi"
  const isVerifySasaran = active === "Verifikasi Sasaran Kinerja"
  const isVerifyTriwulan = active === "Verifikasi Laporan Triwulan"

  const filters = (
    <div className="history-filters admin-queue-filters-inline">
      <select
        id="admin-filter-year"
        name="year"
        aria-label="Filter tahun"
        value={year}
        onChange={(e) => setYear(e.target.value)}
      >
        <option value="">Semua Tahun</option>
        {allYears.map((y) => (
          <option key={y} value={y}>
            Tahun {y}
          </option>
        ))}
      </select>
      {!isVerifySasaran && (!isArchivePage || docTypeTab !== "Sasaran Kinerja") && (
        <select
          id="admin-filter-quarter"
          name="quarter"
          aria-label="Filter triwulan"
          value={quarter}
          onChange={(e) => setQuarter(e.target.value)}
        >
          <option value="">Semua Periode</option>
          {["I", "II", "III", "IV"].map((q) => (
            <option key={q} value={q}>
              Triwulan {q}
            </option>
          ))}
        </select>
      )}
      <select
        id="admin-filter-unit"
        name="unit"
        aria-label="Filter unit pelapor"
        value={unit}
        onChange={(e) => setUnit(e.target.value)}
      >
        <option value="">Semua Unit</option>
        {(() => {
          const { groups, activeUnmapped, deletedArchived } = unitFilterBuckets
          return (
            <>
              {groups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </optgroup>
              ))}
              {activeUnmapped.length > 0 && (
                <optgroup label="Unit Belum Dipetakan">
                  {activeUnmapped.map((name) => (
                    <option key={name} value={name}>
                      {name} (belum dipetakan)
                    </option>
                  ))}
                </optgroup>
              )}
              {deletedArchived.length > 0 && (
                <optgroup label="Arsip Unit Dihapus">
                  {deletedArchived.map((name) => (
                    <option key={name} value={name}>
                      {name} (akun dihapus)
                    </option>
                  ))}
                </optgroup>
              )}
            </>
          )
        })()}
      </select>
      {!(isArchivePage && (archiveMode === "eviden" || archiveMode === "draf")) && (
        <select
          id="admin-filter-status"
          name="status"
          aria-label="Filter status dokumen"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">Semua Status</option>
          {counts.map((c) => (
            <option key={c.label} value={c.label}>
              {formatStatusLabel(c.label)}
            </option>
          ))}
        </select>
      )}
    </div>
  )

  const pageHeaderMeta: Record<
    string,
    { title: string; yearTag?: string; leftLabel: string; rightLabel: string }
  > = {
    "Verifikasi Laporan Triwulan": {
      title: "Verifikasi Laporan Triwulan",
      yearTag: year || "Semua Tahun",
      leftLabel: "Tahap 2 · Pelaporan Realisasi Triwulan",
      rightLabel:
        "Validasi capaian realisasi, kendala, dan tautan bukti dukung tiap triwulan unit.",
    },
    "Verifikasi Sasaran Kinerja": {
      title: "Verifikasi Sasaran Kinerja",
      yearTag: year || "Semua Tahun",
      leftLabel: "Tahap 1 · Perencanaan Tahunan (RKA Unit)",
      rightLabel:
        "Dokumen berstatus Sudah Dilaporkan otomatis membuka lembar Laporan Triwulan unit terkait.",
    },
    "Arsip dan Rekapitulasi": {
      title: "Arsip & Rekapitulasi Dokumen",
      leftLabel:
        "Arsip resmi dokumen Sasaran Kinerja & Laporan Triwulan lintas tahun.",
      rightLabel: `Total ${liveTotalActiveUnits} Unit Pelapor ITPLN`,
    },
    "Periode dan Tenggat Waktu": {
      title: `Periode & Tenggat ${periodYear}`,
      leftLabel: `Aktif di Unit: Triwulan ${data.quarter} · ${data.year}`,
      rightLabel:
        "Nyalakan switch periode untuk membuka akses sekaligus mengarahkan tampilan unit.",
    },
    "Manajemen Akun": {
      title: "Manajemen Akun & Log Audit",
      leftLabel: "Pengelolaan Akun Unit, Pimpinan, Admin & Jejak Audit Server",
      rightLabel:
        "Buat, ubah, reset kata sandi, atau hapus akun secara langsung di database.",
    },
    "Integrasi API": {
      title: "Integrasi API Manajemen Risiko",
      leftLabel: "Dataset Terbuka: Sasaran Strategis & Sasaran Kinerja",
      rightLabel:
        "Sinkronisasi realtime PostgreSQL (REST, SSE Stream, dan Webhook HMAC) siap serah ke BPTI.",
    },
  }

  const archiveEvidenceStatusCounts = useMemo(
    () =>
      isArchivePage
        ? summarizeEvidenceCountsByStatus(data.records, {
            year,
            quarter: effectiveQuarter,
            unit,
            query,
          })
        : null,
    [isArchivePage, data.records, year, effectiveQuarter, unit, query, directoryVersion],
  )
  const archiveEvidenceEntries = useMemo(
    () =>
      isArchivePage
        ? collectEvidenceArchiveByStatus(data.records, {
            year,
            quarter: effectiveQuarter,
            unit,
            query,
            status: evidenceStatusFilter,
          })
        : [],
    [
      isArchivePage,
      data.records,
      year,
      effectiveQuarter,
      unit,
      query,
      evidenceStatusFilter,
      directoryVersion,
    ],
  )
  const archiveEvidenceSummary = useMemo(
    () => summarizeEvidenceArchiveCounts(archiveEvidenceEntries),
    [archiveEvidenceEntries],
  )
  const draftRecords = useMemo(() => {
    if (!isArchivePage) return []
    const qLower = query.trim().toLowerCase()
    return data.records
      .filter((r) => {
        if (r.status !== "Draf") return false
        if (year && !r.period.includes(year)) return false
        if (
          effectiveQuarter &&
          r.type === "Laporan Triwulan" &&
          !matchesQuarterPeriod(r.period, effectiveQuarter)
        ) {
          return false
        }
        if (unit && !matchesOrganization(r, unit)) return false
        if (!qLower) return true
        const org = resolveOrganization(r)
        const hay =
          `${r.title} ${r.id} ${formatDisplayDocumentCode(r)} ${r.unit} ${org?.parentUnit ?? ""} ${org?.subUnit ?? ""}`.toLowerCase()
        return hay.includes(qLower)
      })
      .sort((a, b) => {
        const aTs =
          (a.updatedAt ? Date.parse(a.updatedAt) : 0) ||
          parseSentAtTimestamp(a.sentAt)
        const bTs =
          (b.updatedAt ? Date.parse(b.updatedAt) : 0) ||
          parseSentAtTimestamp(b.sentAt)
        return bTs - aTs
      })
  }, [isArchivePage, data.records, year, effectiveQuarter, unit, query])

  const queueCounts = {
    total: queueBeforeStatus.length,
    Menunggu: queueBeforeStatus.filter((r) => r.status === "Menunggu").length,
    Disetujui: queueBeforeStatus.filter(
      (r) => r.status === "Disetujui" && !r.unsubmittedClosed,
    ).length,
    Revisi: queueBeforeStatus.filter((r) => r.status === "Revisi").length,
    unreported: queueBeforeStatus.filter((r) => Boolean(r.unsubmittedClosed)).length,
  }
  const hasActiveQueueFilters = Boolean(
    year || effectiveQuarter || unit || status || query.trim(),
  )
  const resetQueueFilters = () => {
    setYear("")
    setQuarter("")
    setUnit("")
    setStatus("")
    setQuery("")
  }

  const visibleArchiveIds = isArchivePage ? queue.map((r) => r.id) : []
  const selectedArchiveSet = new Set(selectedArchiveIds)
  const selectedArchiveRecords = isArchivePage
    ? queue.filter((r) => selectedArchiveSet.has(r.id))
    : []
  const allVisibleArchiveChecked =
    visibleArchiveIds.length > 0 &&
    visibleArchiveIds.every((id) => selectedArchiveSet.has(id))

  const toggleArchiveRow = (id: string) => {
    setSelectedArchiveIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    )
  }

  const toggleAllArchiveRows = () => {
    if (allVisibleArchiveChecked) {
      const visibleSet = new Set(visibleArchiveIds)
      setSelectedArchiveIds((current) =>
        current.filter((id) => !visibleSet.has(id)),
      )
      return
    }
    setSelectedArchiveIds((current) =>
      Array.from(new Set([...current, ...visibleArchiveIds])),
    )
  }

  const activeUnitPeriodState = getPeriodState(
    data.periods[`${data.year}-${data.quarter}`],
    nowMs,
  )
  const openQuarterCountForYear = (["I", "II", "III", "IV"] as const).filter(
    (q) => getPeriodState(data.periods[`${periodYear}-${q}`], nowMs).canSubmit,
  ).length
  const annualOpenForYear = getPeriodState(
    data.periods[`${periodYear}-annual`],
    nowMs,
  ).canSubmit

  return (
    <>
      <section className="admin-page">
        {active !== "Dashboard Monitoring" &&
          active !== "Monitoring Keterlambatan" &&
          active !== "Master Sasaran Strategis" && (
            <header className="unit-page-hero-card is-admin-subpage-hero">
              <div className="unit-page-hero-top">
                <div className="unit-page-hero-title">
                  <h1 className="report-title">
                    {pageHeaderMeta[active]?.title ?? active}
                    {pageHeaderMeta[active]?.yearTag && (
                      <>
                        {" "}
                        <span className="report-title-year">
                          {pageHeaderMeta[active]?.yearTag}
                        </span>
                      </>
                    )}
                  </h1>
                </div>
                {isArchivePage && (
                  <div className="admin-master-export" ref={masterExportRef}>
                    <button
                      type="button"
                      className={`admin-master-export-trigger${queue.length > 0 ? " is-ready" : ""}`}
                      disabled={queue.length === 0}
                      aria-haspopup="menu"
                      aria-expanded={masterExportOpen}
                      onClick={() => setMasterExportOpen((prev) => !prev)}
                    >
                      <span>Unduh Rekap Master</span>
                      <Icon name="chevronDown" size={14} />
                    </button>
                    {masterExportOpen && queue.length > 0 && (
                      <div
                        className="admin-master-export-menu"
                        role="menu"
                        aria-label="Pilih format unduhan rekap master"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="admin-master-export-item"
                          onClick={() => {
                            setMasterExportOpen(false)
                            notify(
                              printAdminRecapPdf(queue, {
                                year,
                                quarter: effectiveQuarter,
                                unitFilter: unit,
                                docTypeLabel: docTypeTab,
                                printedBy: session?.displayName || "Admin",
                              }),
                            )
                          }}
                        >
                          <strong>
                            <span>Rekap Keseluruhan PDF</span>
                            <span className="sop-ext-pill">.pdf</span>
                          </strong>
                          <small>
                            Cetak rekap resmi tanpa tanda tangan, lengkap waktu
                            cetak &amp; nama pencetak
                          </small>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="admin-master-export-item"
                          onClick={() => {
                            setMasterExportOpen(false)
                            notify(
                              exportArchiveMasterXlsx(
                                queue,
                                year,
                                effectiveQuarter,
                                { periods: data.periods, nowMs },
                              ),
                            )
                          }}
                        >
                          <strong>
                            <span>Rekap Master Excel</span>
                            <span className="sop-ext-pill">.xlsx</span>
                          </strong>
                          <small>
                            Olah data multi-sheet &amp; ringkasan kepatuhan{" "}
                            {reportingUnits.length} unit
                          </small>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="admin-master-export-item"
                          onClick={() => {
                            setMasterExportOpen(false)
                            notify(
                              exportArchiveUnitZip(
                                queue,
                                year,
                                effectiveQuarter,
                                { periods: data.periods, nowMs },
                              ),
                            )
                          }}
                        >
                          <strong>
                            <span>Arsip Paket Unit</span>
                            <span className="sop-ext-pill">.zip</span>
                          </strong>
                          <small>
                            Simpan dokumen terpisah dalam folder per unit kerja
                          </small>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="admin-master-export-item"
                          onClick={() => {
                            setMasterExportOpen(false)
                            notify(
                              exportArchiveRecapExcel(
                                queue,
                                year,
                                effectiveQuarter,
                              ),
                            )
                          }}
                        >
                          <strong>
                            <span>Ringkasan Daftar Dokumen</span>
                            <span className="sop-ext-pill">.xlsx</span>
                          </strong>
                          <small>
                            Tabel Excel cepat daftar status, waktu kirim, &amp;
                            kelengkapan
                          </small>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="unit-page-hero-meta">
                <div className="unit-page-meta-left">
                  <span className="workflow-meta-item">
                    <strong className="admin-hero-stage-label">
                      {pageHeaderMeta[active]?.leftLabel ?? ""}
                    </strong>
                  </span>
                </div>
                <span className="unit-page-meta-right">
                  {pageHeaderMeta[active]?.rightLabel ?? ""}
                </span>
              </div>
            </header>
          )}
        {active === "Master Sasaran Strategis" ? (
          <AdminMasterSasaranStrategis
            notify={notify}
            totalActiveUnits={liveTotalActiveUnits}
          />
        ) : active === "Manajemen Akun" ? (
          <AdminUserManagement
            notify={notify}
            onUsersChanged={handleUsersChanged}
          />
        ) : active === "Integrasi API" ? (
          <AdminApiIntegration notify={notify} />
        ) : active === "Monitoring Keterlambatan" ? (
          <LateMonitoringPage
            role="admin"
            notify={notify}
            extraUnits={liveExtraUnits}
            totalActiveUnits={liveTotalActiveUnits}
            onOpenBroadcast={onOpenBroadcast}
            onOpenDocument={(recId) => {
              const target = submittedRecords.find((r) => r.id === recId)
              if (target) {
                setDetailRecord(target)
              } else {
                notify("Dokumen terkait masih berstatus Draf lokal unit.", "info")
              }
            }}
          />
        ) : active === "Periode dan Tenggat Waktu" ? (
          <div className="admin-period-stack">
            <section className="panel admin-panel admin-period-controlbar">
              <div className="admin-period-live-summary">
                <span
                  className="admin-kpi-icon admin-kpi-icon-blue"
                  aria-hidden="true"
                >
                  <Icon name="clock" size={18} />
                </span>
                <div className="admin-period-live-copy">
                  <span className="admin-period-live-kicker">
                    Aktif di Beranda &amp; Input Unit
                  </span>
                  <div className="admin-period-live-value">
                    <strong>
                      Triwulan {data.quarter} · {data.year}
                    </strong>
                    <span
                      className={`admin-slot-status is-${activeUnitPeriodState.status}`}
                    >
                      <span className="admin-slot-dot" aria-hidden="true" />
                      {formatPeriodStatusTag(activeUnitPeriodState.status)}
                    </span>
                    {periodYear !== data.year && (
                      <button
                        type="button"
                        className="admin-period-jump-btn"
                        onClick={() => {
                          if (!hasDirtyPeriodCards || confirmNavigation()) {
                            selectPeriodYear(data.year)
                          }
                        }}
                      >
                        Lihat Tahun {data.year}
                      </button>
                    )}
                  </div>
                  <p className="admin-period-live-sub">
                    Tahun {periodYear}:{" "}
                    {annualOpenForYear
                      ? "Sasaran Kinerja dibuka"
                      : "Sasaran Kinerja dikunci"}{" "}
                    · {openQuarterCountForYear} dari 4 triwulan dibuka.
                  </p>
                </div>
              </div>

              <div className="admin-period-year-controls">
                <label
                  className="admin-period-year-picker"
                  htmlFor="admin-period-year"
                >
                  <span>Tahun dikelola</span>
                  <select
                    id="admin-period-year"
                    name="periodYear"
                    value={periodYear}
                    onChange={(e) => {
                      if (!hasDirtyPeriodCards || confirmNavigation()) {
                        selectPeriodYear(e.target.value)
                      }
                    }}
                  >
                    {allYears.map((y) => (
                      <option key={y} value={y}>
                        Tahun {y}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="admin-secondary-btn admin-period-add-trigger"
                  aria-expanded={showAddYear}
                  onClick={() => setShowAddYear((prev) => !prev)}
                >
                  <Icon name="plus" size={14} />
                  <span>Tambah Tahun</span>
                </button>
                {allYears.length > 1 && periodYear !== data.year && (
                  <button
                    type="button"
                    className="admin-secondary-btn is-danger-inline"
                    disabled={busyAction}
                    onClick={() => void handleDeleteYear(periodYear)}
                  >
                    <Icon name="trash" size={14} />
                    <span>Hapus Tahun {periodYear}</span>
                  </button>
                )}
                {candidateQaYears.length > 0 && (
                  <button
                    type="button"
                    className="admin-secondary-btn is-danger-inline"
                    disabled={busyAction}
                    onClick={() => {
                      const candidate = cleanableQaYears.includes(periodYear)
                        ? periodYear
                        : cleanableQaYears[0] ??
                          (candidateQaYears.includes(periodYear)
                            ? periodYear
                            : (candidateQaYears[0] ?? ""))
                      setQaCleanupYear(candidate)
                      setQaCleanupReason("")
                      setQaCleanupPhrase("")
                      setQaCleanupError("")
                      setQaCleanupOpen(true)
                    }}
                  >
                    <Icon name="trash" size={14} />
                    <span>Pembersihan QA</span>
                  </button>
                )}
              </div>
            </section>

            {showAddYear && (
              <form
                className="panel admin-panel admin-add-year-bar"
                onSubmit={handleAddNewYear}
              >
                <div className="admin-add-year-copy">
                  <strong>Tambah Tahun Pelaporan Baru</strong>
                  <span>
                    Membuat slot Sasaran Kinerja &amp; Triwulan I-IV (2020-2100).
                  </span>
                </div>
                <div className="admin-add-year-inputs">
                  <input
                    id="admin-new-year"
                    name="newYearInput"
                    type="number"
                    min="2020"
                    max="2100"
                    value={newYearInput}
                    onChange={(e) => setNewYearInput(e.target.value)}
                    aria-label="Tahun pelaporan baru"
                  />
                  <button
                    className="admin-primary"
                    type="submit"
                    disabled={busyAction}
                  >
                    {busyAction ? "Menyimpan..." : "Simpan Tahun"}
                  </button>
                  <button
                    type="button"
                    className="admin-secondary-btn"
                    onClick={() => setShowAddYear(false)}
                  >
                    Batal
                  </button>
                </div>
              </form>
            )}

            {renderPeriodCard(periodSlots[0])}

            <div className="admin-period-card-grid">
              {periodSlots.slice(1).map(renderPeriodCard)}
            </div>
          </div>
        ) : (
          <>
            {active === "Dashboard Monitoring" ? (
              <>
                <section className="welcome admin-welcome">
                  <div className="welcome-copy">
                    <div className="welcome-meta-line admin-welcome-pill">
                      RINGKASAN INSTITUSI · {dashboardCoverage.expected} UNIT
                      PELAPOR
                    </div>
                    <h1 className="welcome-title">
                      Selamat datang, Admin
                    </h1>
                    <p>
                      Pantau kelengkapan pelaporan, antrean verifikasi, dan
                      kepatuhan tenggat seluruh unit ITPLN pada Triwulan{" "}
                      {monitoringQuarter} {monitoringYear}.
                    </p>
                    <div className="admin-welcome-actions">
                      <button
                        type="button"
                        className="admin-welcome-primary-btn"
                        onClick={openPeriodSettings}
                      >
                        Atur Periode & Tenggat <Icon name="arrow" size={16} />
                      </button>
                      <button
                        type="button"
                        className="admin-welcome-secondary-btn"
                        onClick={() => openReminderCenter("all")}
                      >
                        Kirim Pengingat
                      </button>
                    </div>
                  </div>
                  <div className="deadline-card admin-period-card">
                    <div className="deadline-top">
                      <span className="deadline-icon">
                        <Icon name="clock" size={16} />
                      </span>
                      <span>
                        {deadlineModel.title} · TW {periodQuarterSelection}{" "}
                        {periodYearSelection}
                      </span>
                    </div>
                    <strong>{deadlineModel.headline}</strong>
                    <div className="countdown">
                      {deadlineModel.countdownHighlight ? (
                        <>
                          <span>{deadlineModel.countdownHighlight}</span>{" "}
                          {deadlineModel.countdownSuffix}
                        </>
                      ) : (
                        deadlineModel.countdownSuffix
                      )}
                    </div>
                    <div className="admin-period-annual">
                      Sasaran Kinerja {periodYearSelection}:{" "}
                      <strong>
                        {formatPeriodStatusTag(annualPeriodState.status)}
                      </strong>
                    </div>
                    <div
                      className={`mini-progress${deadlineModel.tone === "expired" ? " is-expired" : ""}`}
                      aria-hidden="true"
                    >
                      <i style={{ width: `${deadlineModel.progressPercent}%` }} />
                    </div>
                  </div>
                </section>

                <div className="admin-monitoring-toolbar">
                  <div className="admin-monitoring-selects">
                    <select
                      id="admin-monitoring-year"
                      name="monitoringYear"
                      aria-label="Pilih tahun monitoring"
                      value={monitoringYear}
                      onChange={(e) => setYear(e.target.value)}
                    >
                      {allYears.map((y) => (
                        <option key={y} value={y}>
                          Tahun {y}
                        </option>
                      ))}
                    </select>
                    <select
                      id="admin-monitoring-quarter"
                      name="monitoringQuarter"
                      aria-label="Pilih triwulan monitoring"
                      value={monitoringQuarter}
                      onChange={(e) => setQuarter(e.target.value)}
                    >
                      {quarterLabels.map((q) => (
                        <option key={q} value={q}>
                          Monitoring: Triwulan {q}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    className="admin-csv-summary-btn"
                    title={`Unduh ringkasan kepatuhan ${reportingUnits.length} unit untuk SK dan TW I-IV Tahun ${monitoringYear} dalam format CSV`}
                    onClick={handleDownloadMonitoringCsv}
                  >
                    <Icon name="download" size={15} />
                    <span>Unduh CSV (SK &amp; TW {monitoringYear})</span>
                  </button>
                </div>

                <div className="admin-dash-kpi-grid">
                  <article className="panel admin-dash-kpi-card">
                    <div className="admin-dash-kpi-head">
                      <span className="admin-kpi-label">
                        Cakupan Pelaporan Unit
                      </span>
                      <span className="admin-kpi-icon admin-kpi-icon-blue">
                        <Icon name="users" size={17} />
                      </span>
                    </div>
                    <strong className="admin-dash-kpi-value is-fraction">
                      <span>{dashboardCoverage.submitted}</span>
                      <small>/ {dashboardCoverage.expected}</small>
                    </strong>
                    <div
                      className="admin-dash-kpi-progress"
                      aria-hidden="true"
                    >
                      <i
                        style={{
                          width: `${Math.min(100, Math.max(0, dashboardCoverage.percent))}%`,
                        }}
                      />
                    </div>
                    <small className="admin-dash-kpi-note">
                      {Math.round(dashboardCoverage.percent)}% dari{" "}
                      {dashboardCoverage.expected} unit wajib lapor · TW{" "}
                      {monitoringQuarter} {monitoringYear}
                      {dashboardCoverage.unmapped > 0
                        ? ` · ${dashboardCoverage.unmapped} belum terpetakan`
                        : ""}
                    </small>
                  </article>

                  <article className="panel admin-dash-kpi-card">
                    <div className="admin-dash-kpi-head">
                      <span className="admin-kpi-label">Antrean Verifikasi</span>
                      <span className="admin-kpi-icon admin-kpi-icon-amber">
                        <Icon name="clock" size={17} />
                      </span>
                    </div>
                    <strong className="admin-dash-kpi-value is-amber">
                      {waitingYearDocs.length}
                    </strong>
                    <button
                      type="button"
                      className="admin-dash-kpi-link"
                      onClick={openVerificationQueue}
                    >
                      <span>
                        Menunggu tinjauan SK &amp; TW I-IV · Tahun{" "}
                        {monitoringYear}
                      </span>
                      <Icon name="arrow" size={13} />
                    </button>
                  </article>

                  <article className="panel admin-dash-kpi-card">
                    <div className="admin-dash-kpi-head">
                      <span className="admin-kpi-label">
                        Dokumen Sudah Dilaporkan
                      </span>
                      <span className="admin-kpi-icon admin-kpi-icon-green">
                        <Icon name="check" size={17} />
                      </span>
                    </div>
                    <strong className="admin-dash-kpi-value is-green">
                      {approvedYearDocs.length}
                    </strong>
                    <small className="admin-dash-kpi-note is-green">
                      {approvedYearPct}% dari {dashboardYearDocs.length} dokumen
                      masuk (SK &amp; TW I-IV · {monitoringYear})
                    </small>
                  </article>

                  <article className="panel admin-dash-kpi-card">
                    <div className="admin-dash-kpi-head">
                      <span className="admin-kpi-label">
                        Revisi &amp; Tidak Terselesaikan
                      </span>
                      <span className="admin-kpi-icon admin-kpi-icon-red">
                        <Icon name="alert" size={17} />
                      </span>
                    </div>
                    <strong className="admin-dash-kpi-value is-red">
                      {revisionYearDocs.length + activeCarryOverCount}
                    </strong>
                    <small className="admin-dash-kpi-note">
                      {revisionYearDocs.length} dokumen revisi ·{" "}
                      {activeLateCounts.incompleteCount} sasaran belum tuntas
                      {activeLateCounts.unsubmittedCount > 0
                        ? ` · ${activeLateCounts.unsubmittedCount} periode tidak terlaporkan`
                        : ""}{" "}
                      (SK &amp; TW I-IV · {monitoringYear})
                    </small>
                  </article>
                </div>

                <MonitoringOverview
                  records={data.records}
                  year={monitoringYear}
                  quarter={monitoringQuarter}
                  periods={data.periods}
                  onReview={openReviewModal}
                  onRemindScope={openReminderCenter}
                />

                <section
                  className="panel admin-panel admin-ss-condition-panel"
                  aria-label={`Kondisi nyata per Sasaran Strategis Triwulan ${monitoringQuarter} ${monitoringYear}`}
                >
                  <div className="admin-section-heading">
                    <div>
                      <h2 className="admin-card-title">
                        Kondisi Nyata per Sasaran Strategis · TW{" "}
                        {monitoringQuarter} {monitoringYear}
                      </h2>
                      <p className="admin-card-subtitle">
                        {adminConditionSummary.total > 0
                          ? `Agregasi ${adminConditionSummary.total} sasaran dari ${adminConditionSummary.unitCount} dari ${dashboardCoverage.expected} unit wajib lapor · Ketuntasan 100%: ${formatCapaianPercent(adminConditionSummary.completionPercent)} (${adminConditionSummary.selesai + adminConditionSummary.selesaiTerlambat}/${adminConditionSummary.total} sasaran) · Rata-rata capaian: ${formatCapaianPercent(adminConditionSummary.averagePercent)} (dari ${adminConditionSummary.total} sasaran)${adminConditionSummary.unreportedUnitCount > 0 ? ` · ${adminConditionSummary.unreportedUnitCount} unit tidak terlaporkan` : ""}`
                          : `Belum ada laporan realisasi Triwulan ${monitoringQuarter} ${monitoringYear} yang dikirim unit.`}
                      </p>
                    </div>
                  </div>
                  {adminConditionSummary.total > 0 ? (
                    <>
                      <div className="admin-ss-status-strip">
                        <span className="dash-real-status-pill is-done">
                          Selesai: {adminConditionSummary.selesai}
                        </span>
                        <span className="dash-real-status-pill is-late-done">
                          Selesai Terlambat:{" "}
                          {adminConditionSummary.selesaiTerlambat}
                        </span>
                        <span className="dash-real-status-pill is-progress">
                          Belum Selesai: {adminConditionSummary.belumSelesai}
                        </span>
                        <span className="dash-real-status-pill is-overdue">
                          Terlewat: {adminConditionSummary.belumSelesaiTerlewat}
                        </span>
                        <span className="dash-real-status-pill is-unresolved">
                          Tidak Terselesaikan:{" "}
                          {adminConditionSummary.tidakTerselesaikan}
                        </span>
                        <span className="dash-real-status-pill is-unreported">
                          Tidak Terlaporkan:{" "}
                          {adminConditionSummary.tidakTerlaporkan}
                        </span>
                      </div>
                      <div className="dash-ss-condition-grid">
                        {adminConditionSummary.perSs.map((ss) => (
                          <div
                            className="dash-ss-condition-card"
                            key={`${ss.ssCode}-${ss.strategicGoal}`}
                          >
                            <div className="dash-ss-condition-top">
                              <code>{ss.ssCode}</code>
                              <b>
                                {ss.selesai + ss.selesaiTerlambat}/{ss.total}{" "}
                                sasaran tuntas (100%)
                                {ss.selesaiTerlambat > 0
                                  ? ` (termasuk ${ss.selesaiTerlambat} terlambat)`
                                  : ""}{" "}
                                · {formatCapaianPercent(ss.completionPercent)}
                              </b>
                            </div>
                            <p title={ss.strategicGoal}>{ss.strategicGoal}</p>
                            <div className="admin-ss-card-meta">
                              <span>
                                {ss.unitCount} dari{" "}
                                {adminConditionSummary.unitCount} unit pelapor
                              </span>
                              <span>
                                Rata-rata capaian{" "}
                                {formatCapaianPercent(ss.averagePercent)} (
                                {ss.total} sasaran)
                              </span>
                            </div>
                            <small>{ss.summaryText || `${ss.total} sasaran`}</small>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="empty-history is-archive-empty" role="status">
                      <span>
                        Ringkasan per Sasaran Strategis akan tampil otomatis
                        setelah unit mengirimkan Laporan Triwulan{" "}
                        {monitoringQuarter} {monitoringYear}.
                      </span>
                    </div>
                  )}
                </section>

                <div className="admin-insight-grid">
                  <section className="panel admin-panel admin-trend">
                    <div className="admin-section-heading">
                      <div>
                        <h2 className="admin-card-title">
                          Tren Cakupan Pelaporan {monitoringYear}
                        </h2>
                        <p className="admin-card-subtitle">
                          Persentase dari {dashboardCoverage.expected} unit
                          wajib lapor yang telah mengirim laporan per triwulan.
                        </p>
                      </div>
                      <span
                        className={`admin-trend-change ${trendDelta < 0 ? "is-negative" : "is-positive"}`}
                      >
                        {reportedTrendPoints.length >= 2
                          ? trendDelta === 0
                            ? "Stabil dibandingkan triwulan awal"
                            : `${trendDelta > 0 ? "Naik" : "Turun"} ${Math.abs(trendDelta)}% dari TW ${reportedTrendPoints[0].quarter}`
                          : reportedTrendPoints.length === 1
                            ? `Cakupan awal ${reportedTrendPoints[0].percent.toFixed(0).replace(/\.0$/, "")}%`
                            : "Belum ada kiriman"}
                      </span>
                    </div>
                    <div className="admin-trend-scroll">
                      <svg
                        className="admin-trend-svg"
                        viewBox="0 0 620 226"
                        role="img"
                        aria-label="Persentase cakupan pelapor per triwulan"
                      >
                        <defs>
                          <linearGradient
                            id="admin-trend-area"
                            x1="0"
                            x2="0"
                            y1="0"
                            y2="1"
                          >
                            <stop
                              offset="0%"
                              stopColor="#2c67d3"
                              stopOpacity="0.22"
                            />
                            <stop
                              offset="100%"
                              stopColor="#2c67d3"
                              stopOpacity="0.01"
                            />
                          </linearGradient>
                        </defs>
                        {[100, 75, 50, 25, 0].map((tick) => {
                          const y =
                            trendBounds.bottom -
                            (tick / 100) *
                            (trendBounds.bottom - trendBounds.top)
                          return (
                            <g key={tick}>
                              <line
                                className="admin-trend-gridline"
                                x1={trendBounds.left}
                                x2={trendBounds.right}
                                y1={y}
                                y2={y}
                              />
                              <text
                                className="admin-trend-y-label"
                                x={trendBounds.left - 12}
                                y={y + 4}
                              >
                                {tick}%
                              </text>
                            </g>
                          )
                        })}
                        {trendCoordinates.map((point) => (
                          <g key={point.key}>
                            <title>
                              {`TW ${point.quarter}: ${formatPercent(point.percent)} (${point.submitted} pelapor mengirim dari ${point.total} wajib lapor)`}
                            </title>
                            <rect
                              className="admin-trend-bar"
                              x={point.x - 24}
                              y={point.y}
                              width={48}
                              height={point.barHeight}
                              rx={6}
                              fill={point.percent >= 100 ? "#16a34a" : "#245ec0"}
                            />
                            <text
                              className="admin-trend-point-label"
                              x={point.x}
                              y={Math.max(16, point.y - 8)}
                            >
                              {Math.round(point.percent)}%
                            </text>
                          </g>
                        ))}
                        {trendCoordinates.map((point) => (
                          <text
                            className="admin-trend-x-label"
                            key={`x-${point.key}`}
                            x={point.x}
                            y="212"
                          >
                            TW {point.quarter}
                          </text>
                        ))}
                      </svg>
                    </div>
                  </section>

                  <section className="panel admin-panel admin-activity">
                    <div className="admin-section-heading">
                      <div>
                        <h2 className="admin-card-title">
                          Dokumen Terbaru Masuk
                        </h2>
                        <p className="admin-card-subtitle">
                          Kiriman terbaru SK &amp; TW I-IV · Tahun{" "}
                          {monitoringYear}.
                        </p>
                      </div>
                      {onSelectMenu && (
                        <button
                          type="button"
                          className="admin-link-action"
                          onClick={() => {
                            pendingNavFilterRef.current = {
                              year: monitoringYear,
                              status: "",
                              quarter: "",
                            }
                            onSelectMenu("Arsip dan Rekapitulasi")
                          }}
                        >
                          <span>Semua</span>
                          <Icon name="arrow" size={13} />
                        </button>
                      )}
                    </div>
                    {recentActivities.length ? (
                      <ol className="admin-activity-list is-clean-feed">
                        {recentActivities.map((record) => {
                          const org = resolveOrganization(record)
                          const unitCode =
                            org?.subUnit ?? record.subUnit ?? record.unit
                          const recordYear =
                            record.period.match(/\b(\d{4})\b/)?.[1] ??
                            monitoringYear
                          const periodShortBase =
                            record.type === "Sasaran Kinerja"
                              ? "Tahunan"
                              : record.period.split("·")[0]?.trim() ||
                                record.period
                          const periodShort = periodShortBase.includes(
                            recordYear,
                          )
                            ? periodShortBase
                            : `${periodShortBase} ${recordYear}`
                          const statusTone =
                            record.status === "Disetujui"
                              ? "monitoring-approved"
                              : record.status === "Menunggu"
                                ? "monitoring-waiting"
                                : "monitoring-revision"
                          const statusText =
                            record.status === "Revisi"
                              ? "Perlu Revisi"
                              : formatStatusLabel(record.status)
                          return (
                            <li
                              className="admin-recent-row is-clean-row"
                              key={record.id}
                            >
                              <div className="admin-activity-copy">
                                <strong>
                                  {unitCode} · {periodShort}
                                </strong>
                                <p>
                                  {record.title} · {record.sentAt}
                                </p>
                              </div>
                              <span
                                className={`monitoring-status ${statusTone}`}
                              >
                                {statusText}
                              </span>
                              <button
                                type="button"
                                className="admin-recent-eye-btn"
                                title="Periksa Dokumen"
                                aria-label={`Periksa dokumen ${record.title} ${unitCode}`}
                                onClick={() => openReviewModal(record)}
                              >
                                <Icon name="eye" size={16} />
                              </button>
                            </li>
                          )
                        })}
                      </ol>
                    ) : (
                      <div className="admin-recent-empty">
                        <span
                          className="admin-recent-empty-icon"
                          aria-hidden="true"
                        >
                          <Icon name="report" size={20} />
                        </span>
                        <strong>Belum ada dokumen masuk</strong>
                        <p>
                          Kiriman terbaru dari {dashboardCoverage.expected} unit
                          akan muncul di sini.
                        </p>
                      </div>
                    )}
                  </section>
                </div>
              </>
            ) : (
              <>
                {!isArchivePage && (
                  <div className="history-stats is-admin-strip">
                    <div>
                      <p>
                        Total Dokumen
                        <strong>{queueCounts.total}</strong>
                      </p>
                    </div>
                    <div>
                      <p>
                        Menunggu Verifikasi
                        <strong className="stat-num-amber">
                          {queueCounts.Menunggu}
                        </strong>
                      </p>
                    </div>
                    <div>
                      <p>
                        Sudah Dilaporkan
                        <strong className="stat-num-green">
                          {queueCounts.Disetujui}
                        </strong>
                      </p>
                    </div>
                    <div>
                      <p>
                        Perlu Revisi
                        <strong className="stat-num-red">
                          {queueCounts.Revisi}
                        </strong>
                      </p>
                    </div>
                  </div>
                )}

                <section
                  className={`panel admin-panel history-panel admin-queue-panel${isArchivePage ? " is-archive-panel" : " is-verify-panel"}`}
                >
                  {isArchivePage ? (
                    <div className="admin-archive-toolbar-stack">
                      <div className="admin-archive-top-row">
                        <div
                          className="history-tabs"
                          role="tablist"
                          aria-label="Mode arsip"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={archiveMode === "dokumen"}
                            className={archiveMode === "dokumen" ? "active" : ""}
                            onClick={() => setArchiveMode("dokumen")}
                          >
                            Arsip Dokumen ({queue.length})
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={archiveMode === "eviden"}
                            className={archiveMode === "eviden" ? "active" : ""}
                            onClick={() => setArchiveMode("eviden")}
                          >
                            Arsip Eviden (
                            {archiveEvidenceStatusCounts
                              ? archiveEvidenceStatusCounts.total.summaryLabel
                              : archiveEvidenceSummary.summaryLabel}
                            )
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={archiveMode === "draf"}
                            className={archiveMode === "draf" ? "active" : ""}
                            onClick={() => setArchiveMode("draf")}
                          >
                            Draf Unit ({draftRecords.length})
                          </button>
                        </div>
                        {archiveMode === "dokumen" && (
                          <div
                            className="history-tabs"
                            role="tablist"
                            aria-label="Jenis dokumen arsip"
                          >
                            {(
                              [
                                "Semua",
                                "Laporan Triwulan",
                                "Sasaran Kinerja",
                              ] as const
                            ).map((tabOption) => (
                              <button
                                type="button"
                                role="tab"
                                aria-selected={docTypeTab === tabOption}
                                className={
                                  docTypeTab === tabOption ? "active" : ""
                                }
                                key={tabOption}
                                onClick={() => setDocTypeTab(tabOption)}
                              >
                                {tabOption}
                              </button>
                            ))}
                          </div>
                        )}
                        {archiveMode === "eviden" && archiveEvidenceStatusCounts && (
                          <div className="admin-batch-bar admin-evidence-status-bar">
                            <div
                              className="history-tabs"
                              role="tablist"
                              aria-label="Filter status bukti eviden"
                            >
                              {(
                                [
                                  {
                                    key: "all" as const,
                                    label: `Semua (${archiveEvidenceStatusCounts.total.total})`,
                                  },
                                  {
                                    key: "Disetujui" as const,
                                    label: `Sudah Dilaporkan (${archiveEvidenceStatusCounts.approved.total})`,
                                  },
                                  {
                                    key: "Menunggu" as const,
                                    label: `Menunggu (${archiveEvidenceStatusCounts.waiting.total})`,
                                  },
                                  {
                                    key: "Revisi" as const,
                                    label: `Revisi (${archiveEvidenceStatusCounts.revision.total})`,
                                  },
                                ] as const
                              ).map((st) => (
                                <button
                                  key={st.key}
                                  type="button"
                                  role="tab"
                                  aria-selected={evidenceStatusFilter === st.key}
                                  className={
                                    evidenceStatusFilter === st.key ? "active" : ""
                                  }
                                  onClick={() => setEvidenceStatusFilter(st.key)}
                                >
                                  {st.label}
                                </button>
                              ))}
                            </div>
                            {archiveEvidenceEntries.length > 0 && (
                              <button
                                type="button"
                                className="primary-button admin-batch-csv-btn"
                                onClick={() =>
                                  notify(
                                    exportVerifiedEvidenceCsv(
                                      archiveEvidenceEntries,
                                      year,
                                      effectiveQuarter,
                                    ),
                                  )
                                }
                              >
                                Unduh Daftar Eviden (CSV)
                              </button>
                            )}
                          </div>
                        )}
                        {archiveMode === "dokumen" &&
                          selectedArchiveRecords.length > 0 && (
                            <div className="admin-batch-bar">
                              <span className="admin-batch-count">
                                {selectedArchiveRecords.length} dokumen dipilih
                              </span>
                              <button
                                type="button"
                                className="primary-button admin-batch-csv-btn"
                                onClick={() =>
                                  notify(
                                    exportArchiveRecapExcel(
                                      selectedArchiveRecords,
                                      year,
                                      effectiveQuarter,
                                    ),
                                  )
                                }
                              >
                                Unduh Terpilih (.xlsx)
                              </button>
                            </div>
                          )}
                      </div>
                      <div className="admin-archive-filter-row">
                        <label
                          className="matrix-search-input is-wide"
                          htmlFor="admin-filter-query"
                        >
                          <Icon name="search" size={15} />
                          <input
                            id="admin-filter-query"
                            name="query"
                            type="search"
                            aria-label="Cari dokumen, kode, atau unit"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder={
                              archiveMode === "eviden"
                                ? "Cari unit, program, sasaran, atau nama berkas eviden..."
                                : "Cari dokumen, kode, atau unit..."
                            }
                          />
                        </label>
                        {filters}
                      </div>
                    </div>
                  ) : (
                    <div className="history-toolbar admin-queue-toolbar">
                      <label
                        className="matrix-search-input is-wide"
                        htmlFor="admin-filter-query"
                      >
                        <Icon name="search" size={15} />
                        <input
                          id="admin-filter-query"
                          name="query"
                          type="search"
                          aria-label="Cari judul, kode, atau unit"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder="Cari judul, kode, atau unit..."
                        />
                      </label>
                      {filters}
                    </div>
                  )}

                  {(!isArchivePage || archiveMode === "dokumen") && (
                    <div className="admin-queue-scope-bar" role="status">
                      <span className="admin-queue-scope-text">
                        Menampilkan <strong>{queue.length}</strong> dari{" "}
                        <strong>{queueCounts.total}</strong> dokumen
                        <span>
                          ·{" "}
                          {isVerifySasaran
                            ? "Sasaran Kinerja"
                            : active === "Verifikasi Laporan Triwulan"
                              ? "Laporan Triwulan"
                              : docTypeTab === "Semua"
                                ? "SK & TW"
                                : docTypeTab}
                        </span>
                        <span>· {year ? `Tahun ${year}` : "Semua Tahun"}</span>
                        {effectiveQuarter && (
                          <span>· Triwulan {effectiveQuarter}</span>
                        )}
                        {unit && <span>· Unit: {unit}</span>}
                        {status && <span>· Status: {formatStatusLabel(status)}</span>}
                        {query.trim() && <span>· Cari: "{query.trim()}"</span>}
                        {queueCounts.unreported > 0 && (
                          <span>
                            · {queueCounts.unreported} tidak terlaporkan
                          </span>
                        )}
                      </span>
                      {hasActiveQueueFilters && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={resetQueueFilters}
                        >
                          Reset Filter
                        </button>
                      )}
                    </div>
                  )}

                  {isArchivePage && archiveMode === "eviden" ? (
                    <div className="admin-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>DOKUMEN &amp; UNIT</th>
                            <th>PROGRAM &amp; SASARAN</th>
                            <th>CAPAIAN</th>
                            <th>JENIS BUKTI</th>
                            <th>STATUS &amp; WAKTU</th>
                            <th>AKSI</th>
                          </tr>
                        </thead>
                        <tbody>
                          {archiveEvidenceEntries.length ? (
                            archiveEvidenceEntries.map((ev) => (
                              <tr key={ev.id}>
                                <td>
                                  <div className="admin-doc-summary">
                                    <strong>{ev.subUnit}</strong>
                                    <span className="admin-doc-id-pill">
                                      {ev.documentCode}
                                    </span>
                                    <small className="admin-unit-parent">
                                      {ev.period}
                                    </small>
                                  </div>
                                </td>
                                <td>
                                  <strong>{ev.program}</strong>
                                  <small className="admin-unit-parent">
                                    {ev.target}
                                  </small>
                                </td>
                                <td>
                                  <strong>
                                    {String(ev.percentage).replace(/%/g, "").trim() || "0"}%
                                  </strong>
                                </td>
                                <td>
                                  <div className="late-status-cell-stack">
                                    <span
                                      className={`status-chip ${ev.evidenceKind === "file" ? "disetujui" : "menunggu"}`}
                                    >
                                      {ev.evidenceKind === "file"
                                        ? "Berkas"
                                        : "Tautan"}
                                    </span>
                                    <small className="admin-unit-parent">
                                      {ev.providerLabel}
                                      {ev.evidenceFile?.verified
                                        ? " · Terverifikasi"
                                        : ""}
                                    </small>
                                  </div>
                                </td>
                                <td>
                                  <div className="late-status-cell-stack">
                                    <span
                                      className={`status-chip ${ev.recordStatus === "Disetujui" ? "disetujui" : ev.recordStatus === "Revisi" ? "revisi" : "menunggu"}`}
                                    >
                                      {ev.statusLabel}
                                    </span>
                                    <small className="admin-unit-parent">
                                      {ev.approvedAt}
                                    </small>
                                  </div>
                                </td>
                                <td>
                                  <div className="admin-row-icon-actions">
                                    <button
                                      type="button"
                                      className="admin-row-icon-btn"
                                      title="Pratinjau & Verifikasi Bukti"
                                      aria-label={`Pratinjau bukti ${ev.program}`}
                                      onClick={() =>
                                        setEvidencePreview({
                                          title: ev.program,
                                          subtitle: `${ev.subUnit} · ${ev.period} · ${ev.target}`,
                                          url: ev.evidenceUrl,
                                          attachment: ev.evidenceFile,
                                          canVerify: Boolean(ev.evidenceFile),
                                          onVerifiedChange: (updated) => {
                                            const sasId =
                                              ev.id.split("::")[1] || ""
                                            void handleEvidenceVerifiedChange(
                                              ev.recordId,
                                              sasId,
                                              updated,
                                            )
                                          },
                                        })
                                      }
                                    >
                                      <Icon name="eye" size={16} />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))
                          ) : (
                            <tr className="admin-empty-row">
                              <td colSpan={6} className="admin-empty-cell">
                                <div
                                  className="empty-history is-archive-empty"
                                  role="status"
                                >
                                  <span>
                                    {evidenceStatusFilter === "all"
                                      ? "Belum ada bukti eviden dari Laporan Triwulan (Menunggu, Revisi, maupun Sudah Dilaporkan) untuk filter ini."
                                      : `Belum ada bukti eviden berstatus ${formatStatusLabel(evidenceStatusFilter)} untuk filter ini.`}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  ) : isArchivePage && archiveMode === "draf" ? (
                    <div className="admin-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>DOKUMEN DRAF</th>
                            <th>UNIT PELAPOR</th>
                            <th>PERIODE</th>
                            <th>DIPERBARUI</th>
                            <th>AKSI</th>
                          </tr>
                        </thead>
                        <tbody>
                          {draftRecords.length ? (
                            draftRecords.map((r) => {
                              const org = resolveOrganization(r)
                              const displayDocCode = formatDisplayDocumentCode(r)
                              return (
                                <tr key={r.id}>
                                  <td>
                                    <div className="admin-doc-summary">
                                      <strong>{r.title}</strong>
                                      <span className="admin-doc-id-pill">
                                        {displayDocCode}
                                      </span>
                                    </div>
                                  </td>
                                  <td>
                                    <strong className="admin-unit-main">
                                      {org ? org.subUnit : r.unit}
                                    </strong>
                                    {org && org.parentUnit !== org.subUnit && (
                                      <small className="admin-unit-parent">
                                        {org.parentUnit}
                                      </small>
                                    )}
                                  </td>
                                  <td>{r.period}</td>
                                  <td>
                                    {r.updatedAt
                                      ? new Date(r.updatedAt).toLocaleString(
                                          "id-ID",
                                        )
                                      : r.sentAt}
                                  </td>
                                  <td>
                                    <div className="admin-row-icon-actions">
                                      <button
                                        type="button"
                                        className="admin-row-icon-btn is-danger"
                                        disabled={busyAction}
                                        title="Hapus Draf (Tercatat Audit)"
                                        aria-label={`Hapus draf ${displayDocCode}`}
                                        onClick={() =>
                                          void handleDeleteDraftRecord(r)
                                        }
                                      >
                                        <Icon name="trash" size={16} />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              )
                            })
                          ) : (
                            <tr className="admin-empty-row">
                              <td colSpan={5} className="admin-empty-cell">
                                <div
                                  className="empty-history is-archive-empty"
                                  role="status"
                                >
                                  <span>
                                    Tidak ada dokumen draf unit sesuai filter.
                                  </span>
                                </div>
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="admin-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            {isArchivePage && (
                              <th className="col-select">
                                <input
                                  id="admin-archive-select-all"
                                  name="adminArchiveSelectAll"
                                  type="checkbox"
                                  className="admin-row-checkbox"
                                  aria-label="Pilih semua dokumen terlihat"
                                  checked={allVisibleArchiveChecked}
                                  disabled={queue.length === 0}
                                  onChange={toggleAllArchiveRows}
                                />
                              </th>
                            )}
                            <th>DOKUMEN</th>
                            <th>UNIT PELAPOR</th>
                            {!isArchivePage && <th>JUMLAH PROGRAM</th>}
                            <th>
                              {isArchivePage ? "PERIODE & DIKIRIM" : "DIKIRIM"}
                            </th>
                            <th>STATUS</th>
                            <th>AKSI</th>
                          </tr>
                        </thead>
                        <tbody>
                          {queue.length ? (
                            queue.map((r) => {
                              const org = resolveOrganization(r)
                              const unitLabel = org
                                ? `${org.parentUnit} · ${org.subUnit}`
                                : r.unit
                              const reviewProgs = !isArchivePage
                                ? getReviewPrograms(r)
                                : []
                              const programCount = reviewProgs.length
                              const sasaranCount = !isArchivePage
                                ? getReviewRowTargets(r).length ||
                                  reviewProgs.reduce(
                                    (sum, p) => sum + p.sasaranList.length,
                                    0,
                                  )
                                : 0
                              const archiveYear =
                                r.period.match(/\b(\d{4})\b/)?.[1] ?? ""
                              const archivePeriodHeading =
                                r.type === "Sasaran Kinerja" && archiveYear
                                  ? `Tahunan ${archiveYear}`
                                  : r.period
                              const displayDocCode =
                                formatDisplayDocumentCode(r)

                              return (
                                <tr key={r.id}>
                                  {isArchivePage && (
                                    <td className="col-select">
                                      <input
                                        id={`admin-archive-row-${r.id}`}
                                        name="adminArchiveSelectedRows"
                                        type="checkbox"
                                        className="admin-row-checkbox"
                                        aria-label={`Pilih ${displayDocCode}`}
                                        checked={selectedArchiveSet.has(r.id)}
                                        onChange={() => toggleArchiveRow(r.id)}
                                      />
                                    </td>
                                  )}
                                  <td>
                                    <div className="admin-doc-summary">
                                      <strong>{r.title}</strong>
                                      <span className="admin-doc-id-pill">
                                        {displayDocCode}
                                      </span>
                                    </div>
                                  </td>
                                  <td>
                                    <strong className="admin-unit-main">
                                      {org ? org.subUnit : r.unit}
                                    </strong>
                                    {org && org.parentUnit !== org.subUnit ? (
                                      <small className="admin-unit-parent">
                                        {org.parentUnit}
                                      </small>
                                    ) : !org &&
                                      unitLabel &&
                                      unitLabel !== r.unit ? (
                                      <small className="admin-unit-parent">
                                        {unitLabel}
                                      </small>
                                    ) : null}
                                  </td>
                                  {!isArchivePage && (
                                    <td>
                                      <strong className="admin-program-count">
                                        {programCount} program · {sasaranCount}{" "}
                                        sasaran
                                      </strong>
                                    </td>
                                  )}
                                  <td>
                                    {isArchivePage ? (
                                      <>
                                        <strong>{archivePeriodHeading}</strong>
                                        <small>{r.sentAt}</small>
                                      </>
                                    ) : isVerifyTriwulan ? (
                                      <>
                                        <span>{r.sentAt}</span>
                                        <small>{r.period}</small>
                                      </>
                                    ) : (
                                      <span>{r.sentAt}</span>
                                    )}
                                  </td>
                                  <td>
                                    <div className="late-status-cell-stack">
                                      <span
                                        className={`status-chip ${r.unsubmittedClosed ? (r.status === "Disetujui" ? "revisi" : "menunggu") : r.status.toLowerCase()}`}
                                      >
                                        {r.unsubmittedClosed
                                          ? r.status === "Disetujui"
                                            ? "Tidak Terlaporkan"
                                            : "Menunggu"
                                          : formatStatusLabel(r.status)}
                                      </span>
                                      {r.unsubmittedClosed && (
                                        <small className="late-trigger-caption">
                                          {r.status === "Disetujui"
                                            ? "Divalidasi Admin (Kosong 0%)"
                                            : "Tidak Terlaporkan (Data Kosong 0%)"}
                                        </small>
                                      )}
                                    </div>
                                  </td>
                                  <td>
                                    <div className="admin-row-icon-actions">
                                      <button
                                        type="button"
                                        className="admin-row-icon-btn"
                                        title={
                                          isArchivePage
                                            ? "Lihat Detail Dokumen"
                                            : "Periksa & Validasi Dokumen"
                                        }
                                        aria-label={`Periksa ${r.title} (${displayDocCode})`}
                                        onClick={() => setDetailRecord(r)}
                                      >
                                        <Icon name="eye" size={16} />
                                      </button>
                                      {r.status === "Disetujui" &&
                                        !r.unsubmittedClosed && (
                                          <button
                                            type="button"
                                            className="admin-row-icon-btn"
                                            title="Batal Validasi"
                                            aria-label={`Batal validasi ${r.title} (${displayDocCode})`}
                                            onClick={() => {
                                              setUndoReason("")
                                              setUndoTarget(r)
                                            }}
                                          >
                                            <Icon name="rotateCcw" size={15} />
                                          </button>
                                        )}
                                      {isArchivePage && (
                                        <button
                                          type="button"
                                          className="admin-row-icon-btn"
                                          title="Unduh Excel (.xlsx)"
                                          aria-label={`Unduh Excel ${r.title} (${displayDocCode})`}
                                          onClick={() =>
                                            notify(
                                              exportRecordExcel(r, {
                                                periods: data.periods,
                                                nowMs,
                                              }),
                                            )
                                          }
                                        >
                                          <Icon name="download" size={16} />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="admin-row-icon-btn"
                                        title="Pratinjau & Cetak PDF"
                                        aria-label={`Pratinjau & cetak PDF ${r.title} (${displayDocCode})`}
                                        onClick={() => setPreview(r)}
                                      >
                                        <Icon name="printer" size={16} />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              )
                            })
                          ) : (
                            <tr className="admin-empty-row">
                              <td colSpan={6} className="admin-empty-cell">
                                <div
                                  className={`empty-history${isArchivePage ? " is-archive-empty" : ""}`}
                                  role="status"
                                >
                                  {isArchivePage ? (
                                    <span>
                                      Belum ada dokumen arsip sesuai filter.
                                    </span>
                                  ) : (
                                    <>
                                      <strong>
                                        {hasActiveQueueFilters
                                          ? "Tidak ada dokumen sesuai filter aktif"
                                          : isVerifySasaran
                                            ? "Belum ada dokumen Sasaran Kinerja masuk"
                                            : "Belum ada dokumen Laporan Triwulan masuk"}
                                      </strong>
                                      <span>
                                        {hasActiveQueueFilters
                                          ? "Coba ubah atau reset filter di atas untuk melihat seluruh antrean."
                                          : "Ubah pilihan filter di atas atau tunggu kiriman dari unit pelapor."}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )}
            {selected &&
              (() => {
                const rowTargets = reviewRowTargets
                const getRowSavedNotes = (target?: (typeof rowTargets)[number]) => {
                  if (!target) return []
                  const list = target.allItemIndexes
                    .map((idx) => selected.items[idx]?.note?.trim())
                    .filter((v): v is string => Boolean(v))
                  return Array.from(new Set(list))
                }
                const savedRevisionRowCount = rowTargets.filter(
                  (t) => getRowSavedNotes(t).length > 0,
                ).length
                const backLabel =
                  reviewReturnTarget === "detail"
                    ? "Kembali ke detail dokumen"
                    : "Kembali ke halaman sebelumnya"
                const activeRowTarget =
                  activeNoteIndex !== null
                    ? rowTargets.find((t) => t.anchorIndex === activeNoteIndex)
                    : undefined

                const renderReadonlyValue = (
                  displayValue: string,
                  options?: {
                    isStrategicGoal?: boolean
                    isLink?: boolean
                    centerText?: boolean
                  },
                ) => {
                  const trimmedVal = (displayValue || "").trim()
                  const isUrl =
                    Boolean(options?.isLink) && /^https:\/\/\S+$/i.test(trimmedVal)
                  const goalCode = options?.isStrategicGoal
                    ? resolveGoalCode(goalCodeMap, undefined, trimmedVal)
                    : ""
                  return (
                    <div
                      className={`admin-review-cell is-readonly${options?.centerText ? " is-centered" : ""
                        }`}
                    >
                      {isUrl ? (
                        <a
                          href={trimmedVal}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="admin-evidence-link"
                        >
                          {trimmedVal}
                        </a>
                      ) : (
                        <div className="admin-review-cell-text">
                          {goalCode && (
                            <span className="cell-goal-code">{goalCode}</span>
                          )}
                          <p>{trimmedVal || "-"}</p>
                        </div>
                      )}
                    </div>
                  )
                }

                const renderRowActionCell = (
                  target: (typeof rowTargets)[number] | undefined,
                ) => {
                  if (!target || target.anchorIndex < 0) {
                    return <span className="cell-sub-meta">-</span>
                  }
                  const draftNote = (notes[String(target.anchorIndex)] ?? "").trim()
                  const savedNotes = getRowSavedNotes(target)
                  const isActiveRow =
                    canEditReview && activeNoteIndex === target.anchorIndex
                  return (
                    <div className="admin-row-note-stack">
                      {canEditReview ? (
                        <>
                          <button
                            type="button"
                            className={[
                              "admin-row-review-btn",
                              draftNote && "has-note",
                              isActiveRow && "is-editing",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            aria-pressed={isActiveRow}
                            aria-label={
                              draftNote
                                ? `Ubah catatan revisi baris ${target.rowNumber}`
                                : `Beri catatan revisi baris ${target.rowNumber}`
                            }
                            onClick={() =>
                              setActiveNoteIndex((current) =>
                                current === target.anchorIndex
                                  ? null
                                  : target.anchorIndex,
                              )
                            }
                          >
                            <Icon name="message" size={14} />
                            <span>
                              {draftNote ? "Ubah Catatan" : "Beri Catatan"}
                            </span>
                          </button>
                          {draftNote ? (
                            <button
                              type="button"
                              className="admin-review-cell-note"
                              onClick={() =>
                                setActiveNoteIndex(target.anchorIndex)
                              }
                            >
                              <strong>Catatan baris:</strong>
                              <span>{draftNote}</span>
                            </button>
                          ) : savedNotes.length > 0 ? (
                            <div className="admin-review-cell-prior">
                              <strong>Catatan sebelumnya:</strong>
                              <span>{savedNotes.join(" · ")}</span>
                            </div>
                          ) : null}
                        </>
                      ) : savedNotes.length > 0 ? (
                        <div className="cell-note admin-review-cell-saved">
                          <strong>Catatan:</strong>
                          <span>{savedNotes.join(" · ")}</span>
                        </div>
                      ) : (
                        <span className="admin-row-ok-tag">
                          {selected.status === "Disetujui"
                            ? "Sudah Dilaporkan"
                            : "-"}
                        </span>
                      )}
                    </div>
                  )
                }

                const renderTargetsTable = () => {
                  const displayRows = getSasaranKinerjaDisplayRows(selected)
                  const spans = computeTableMergeSpans(displayRows)
                  return (
                    <div className="admin-review-table-wrap target-table-wrap">
                      <table className="detail-target-table admin-review-target-table sasaran-green-table">
                        <colgroup>
                          <col style={{ width: "48px" }} />
                          <col style={{ width: "20%" }} />
                          <col style={{ width: "18%" }} />
                          <col style={{ width: "22%" }} />
                          <col style={{ width: "14%" }} />
                          <col style={{ width: "13%" }} />
                          <col style={{ width: "170px" }} />
                        </colgroup>
                        <thead>
                          <tr>
                            <th style={{ textAlign: "center" }}>No</th>
                            <th>SASARAN STRATEGIS</th>
                            <th>PROGRAM KERJA</th>
                            <th>SASARAN KINERJA</th>
                            <th style={{ textAlign: "center" }}>
                              BULAN PELAKSANAAN PROGRAM KERJA
                            </th>
                            <th>KETERANGAN</th>
                            <th className="th-action admin-review-row-note-th">
                              CATATAN REVISI
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {displayRows.map((row, idx) => {
                            const span = spans[idx]
                            const target = rowTargets[idx]
                            const hasDraft = Boolean(
                              target &&
                              target.anchorIndex >= 0 &&
                              (notes[String(target.anchorIndex)] ?? "").trim(),
                            )
                            const hasSaved = getRowSavedNotes(target).length > 0
                            const isFlagged = canEditReview ? hasDraft : hasSaved
                            const isEditingRow =
                              canEditReview &&
                              target &&
                              activeNoteIndex === target.anchorIndex

                            return (
                              <tr
                                key={row.key}
                                className={[
                                  isFlagged && "is-row-flagged",
                                  isEditingRow && "is-row-editing-note",
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                              >
                                {span.noSpan > 0 && (
                                  <td
                                    rowSpan={span.noSpan}
                                    className="admin-review-num-cell is-merged-cell"
                                  >
                                    {span.groupNumber}
                                  </td>
                                )}
                                {span.goalSpan > 0 && (
                                  <td
                                    rowSpan={span.goalSpan}
                                    className="is-merged-cell"
                                  >
                                    {renderReadonlyValue(row.strategicGoal, {
                                      isStrategicGoal: true,
                                    })}
                                  </td>
                                )}
                                {span.programSpan > 0 && (
                                  <td
                                    rowSpan={span.programSpan}
                                    className="is-merged-cell"
                                  >
                                    {renderReadonlyValue(row.programName)}
                                  </td>
                                )}
                                <td>{renderReadonlyValue(row.sasaran)}</td>
                                <td>
                                  {renderReadonlyValue(row.bulanFormatted, {
                                    centerText: true,
                                  })}
                                </td>
                                <td>{renderReadonlyValue(row.keterangan)}</td>
                                <td className="admin-review-row-note-cell">
                                  {renderRowActionCell(target)}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )
                }

                const renderTriwulanTable = () => {
                  const displayRows = getTriwulanDisplayRows(selected, {
                    periods: data.periods,
                    allRecords: data.records,
                    nowMs,
                  })
                  const spans = computeTableMergeSpans(displayRows)
                  const docYear =
                    selected.period.match(/\b(\d{4})\b/)?.[1] ?? data.year
                  return (
                    <div className="admin-review-table-wrap target-table-wrap">
                      <table className="detail-triwulan-table admin-review-triwulan-table triwulan-grid-table">
                        <thead>
                          <tr>
                            <th
                              className="th-blue"
                              style={{ width: "46px", textAlign: "center" }}
                            >
                              No
                            </th>
                            <th className="th-blue">Sasaran Strategis</th>
                            <th className="th-blue">
                              Program Kerja {docYear}
                            </th>
                            <th className="th-blue">Sasaran</th>
                            <th
                              className="th-blue"
                              style={{ textAlign: "center" }}
                            >
                              BULAN PELAKSANAAN PROGRAM KERJA
                            </th>
                            <th className="th-blue">
                              Tahap Pelaksanaan (Uraian)
                            </th>
                            <th className="th-blue">
                              Realisasi Pelaksanaan (Uraian)
                            </th>
                            <th
                              className="th-blue"
                              style={{ textAlign: "center" }}
                            >
                              Realisasi Pelaksanaan (%)
                            </th>
                            <th className="th-pink">
                              Kendala (diisi jika program kerja belum terlaksana)
                            </th>
                            <th className="th-pink">
                              Rencana Penyelesaian Kendala (diisi jika pencapaian
                              program kerja tidak sesuai dengan rencana)
                            </th>
                            <th className="th-pink">
                              Waktu Penyelesaian kendala (diisi jika pencapaian
                              program kerja tidak sesuai dengan rencana)
                            </th>
                            <th className="th-green">KETERANGAN</th>
                            <th className="th-yellow">Link Evidence</th>
                            <th className="th-action col-sticky-action admin-review-row-note-th">
                              Catatan Revisi
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {displayRows.map((row, idx) => {
                            const span = spans[idx]
                            const sas = row.sasaran
                            const target = rowTargets[idx]
                            const hasDraft = Boolean(
                              target &&
                              target.anchorIndex >= 0 &&
                              (notes[String(target.anchorIndex)] ?? "").trim(),
                            )
                            const hasSaved = getRowSavedNotes(target).length > 0
                            const isFlagged = canEditReview ? hasDraft : hasSaved
                            const isEditingRow =
                              canEditReview &&
                              target &&
                              activeNoteIndex === target.anchorIndex
                            const currentLateStatus =
                              lateOverrides[sas.id] ??
                              sas.lateStatus ??
                              "Tepat Waktu"

                            return (
                              <tr
                                key={row.key}
                                className={[
                                  isFlagged && "is-row-flagged",
                                  isEditingRow && "is-row-editing-note",
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                              >
                                {span.noSpan > 0 && (
                                  <td
                                    rowSpan={span.noSpan}
                                    className="admin-review-num-cell is-merged-cell"
                                  >
                                    {span.groupNumber}
                                  </td>
                                )}
                                {span.goalSpan > 0 && (
                                  <td
                                    rowSpan={span.goalSpan}
                                    className="is-merged-cell"
                                  >
                                    {renderReadonlyValue(row.strategicGoal, {
                                      isStrategicGoal: true,
                                    })}
                                  </td>
                                )}
                                {span.programSpan > 0 && (
                                  <td
                                    rowSpan={span.programSpan}
                                    className="is-merged-cell"
                                  >
                                    {renderReadonlyValue(row.programName)}
                                  </td>
                                )}
                                <td>{renderReadonlyValue(sas.target)}</td>
                                <td>
                                  {renderReadonlyValue(sas.month, {
                                    centerText: true,
                                  })}
                                </td>
                                <td>{renderReadonlyValue(sas.stage)}</td>
                                <td>{renderReadonlyValue(sas.realization)}</td>
                                <td style={{ fontWeight: 700 }}>
                                  {renderReadonlyValue(sas.percentage, {
                                    centerText: true,
                                  })}
                                </td>
                                <td>{renderReadonlyValue(sas.obstacle)}</td>
                                <td>{renderReadonlyValue(sas.solution)}</td>
                                <td>
                                  {renderReadonlyValue(sas.solutionTime, {
                                    centerText: true,
                                  })}
                                </td>
                                <td>
                                  {sas.completionLabel && (
                                    <span className="late-badge is-closed-100">
                                      {sas.completionLabel}
                                    </span>
                                  )}
                                  {renderReadonlyValue(
                                    stripLegacyTriwulanNote(sas.notes),
                                  )}
                                  {canEditReview ? (
                                    <select
                                      id={`admin-late-status-${sas.id || row.rowNumber}`}
                                      name={`lateStatus[${sas.id || row.rowNumber}]`}
                                      className="admin-late-status-select"
                                      aria-label={`Status keterlambatan baris ${row.rowNumber}`}
                                      disabled={Boolean(selected.unsubmittedClosed)}
                                      value={currentLateStatus}
                                      onChange={(e) => {
                                        const nextVal = e.target.value as LateStatus
                                        const baseVal = sas.lateStatus ?? "Tepat Waktu"
                                        setLateOverrides((prev) => {
                                          if (nextVal === baseVal) {
                                            const copy = { ...prev }
                                            delete copy[sas.id]
                                            return copy
                                          }
                                          return { ...prev, [sas.id]: nextVal }
                                        })
                                      }}
                                    >
                                      <option value="Tepat Waktu">
                                        Status: Tepat Waktu
                                      </option>
                                      <option value="Terlambat">
                                        Status: Terlambat
                                      </option>
                                      <option value="Pencapaian Terlambat">
                                        Status: Pencapaian Terlambat
                                      </option>
                                      <option value="Tidak Terselesaikan">
                                        Status: Tidak Terselesaikan
                                      </option>
                                    </select>
                                  ) : (
                                    (selected.unsubmittedClosed ||
                                      currentLateStatus !== "Tepat Waktu") && (
                                      <span
                                        className={
                                          selected.unsubmittedClosed ||
                                          currentLateStatus === "Terlambat" ||
                                          currentLateStatus ===
                                            "Tidak Terselesaikan"
                                            ? "late-badge is-overdue"
                                            : "late-badge is-late-done"
                                        }
                                      >
                                        {selected.unsubmittedClosed
                                          ? "Tidak Terlaporkan"
                                          : sas.realStatus || currentLateStatus}
                                      </span>
                                    )
                                  )}
                                </td>
                                <td style={{ overflowWrap: "anywhere" }}>
                                  {(() => {
                                    const rawSas = selected.triwulanPrograms
                                      ?.flatMap((p) => p.sasaranList)
                                      .find((s) => s.id === row.sasaranId)
                                    const attachment = rawSas?.evidenceFile
                                    const evUrl = (
                                      attachment?.url ||
                                      sas.evidence ||
                                      ""
                                    ).trim()
                                    return (
                                      <div className="admin-evidence-cell-stack">
                                        {attachment ? (
                                          <button
                                            type="button"
                                            className="evidence-chip-btn"
                                            onClick={() =>
                                              setEvidencePreview({
                                                title: row.programName,
                                                subtitle: `${selected.unit} · ${selected.period} · ${sas.target}`,
                                                url: attachment.url,
                                                attachment,
                                                canVerify: true,
                                                onVerifiedChange: (updated) => {
                                                  void handleEvidenceVerifiedChange(
                                                    selected.id,
                                                    row.sasaranId,
                                                    updated,
                                                  )
                                                },
                                              })
                                            }
                                          >
                                            <Icon name="file" size={13} />
                                            <span>{attachment.name}</span>
                                            {attachment.verified && (
                                              <span className="evidence-verified-pill">
                                                Terverifikasi
                                              </span>
                                            )}
                                          </button>
                                        ) : evUrl ? (
                                          <>
                                            {renderReadonlyValue(evUrl, {
                                              isLink: true,
                                            })}
                                            {(isUploadedEvidenceUrl(evUrl) ||
                                              isValidEvidenceLink(evUrl)) && (
                                              <button
                                                type="button"
                                                className="evidence-chip-btn is-subtle"
                                                onClick={() =>
                                                  setEvidencePreview({
                                                    title: row.programName,
                                                    subtitle: `${selected.unit} · ${selected.period} · ${sas.target}`,
                                                    url: evUrl,
                                                  })
                                                }
                                              >
                                                <Icon name="eye" size={12} />
                                                <span>Pratinjau</span>
                                              </button>
                                            )}
                                          </>
                                        ) : (
                                          renderReadonlyValue("", {
                                            isLink: true,
                                          })
                                        )}
                                      </div>
                                    )
                                  })()}
                                </td>
                                <td className="col-sticky-action admin-review-row-note-cell">
                                  {renderRowActionCell(target)}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )
                }

                return (
                  <div
                    className="admin-review-overlay"
                    role="dialog"
                    aria-modal="true"
                    aria-label={`Pemeriksaan ${selected.title}`}
                  >
                    <section className="admin-review-modal is-table-mode">
                      <header className="admin-review-modal-header is-minimal">
                        <button
                          type="button"
                          className="admin-review-back"
                          aria-label={backLabel}
                          title={backLabel}
                          disabled={busyAction}
                          onClick={backFromReview}
                        >
                          <Icon name="arrowLeft" size={19} />
                        </button>
                        <div className="admin-review-head-copy">
                          <strong>{selected.title}</strong>
                          <span>
                            {formatDisplayDocumentCode(selected)} ·{" "}
                            {selected.period} ·{" "}
                            {selected.unsubmittedClosed
                              ? "Tidak Terlaporkan"
                              : formatStatusLabel(selected.status)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="admin-review-close"
                          aria-label="Tutup pemeriksaan"
                          title="Tutup pemeriksaan"
                          disabled={busyAction}
                          onClick={closeReview}
                        >
                          ✕
                        </button>
                      </header>

                      <div className="admin-review-table-toolbar">
                        <p>
                          {selected.unsubmittedClosed
                            ? selected.status === "Menunggu"
                              ? "Unit tidak melapor hingga periode tutup (capaian 0%). Validasi untuk menetapkan status Tidak Terlaporkan agar TW berikutnya dapat dibuka."
                              : "Dokumen telah ditetapkan sebagai Tidak Terlaporkan dan laporan periode ini tidak dapat diterima lagi."
                            : canEditReview
                              ? "Mode pemeriksaan baca-saja. Klik tombol Beri Catatan di ujung kanan setiap baris kegiatan untuk menulis catatan revisi, atau validasi dokumen menjadi Sudah Dilaporkan."
                              : "Menampilkan dokumen secara baca-saja beserta riwayat catatan pemeriksaan."}
                        </p>
                        <div className="admin-review-table-badges">
                          <span>
                            {reviewPrograms.length} program · {totalSasaranCount}{" "}
                            baris kegiatan
                          </span>
                          <span>
                            {selected.type === "Sasaran Kinerja"
                              ? "6 kolom + Catatan Revisi"
                              : "13 kolom + Catatan Revisi"}
                          </span>
                        </div>
                      </div>

                      <div className="admin-review-table-scroll">
                        <AnnualSourceSummary record={selected} />

                        {selected.type === "Sasaran Kinerja"
                          ? renderTargetsTable()
                          : renderTriwulanTable()}

                        <details className="admin-review-history">
                          <summary>Riwayat pemeriksaan</summary>
                          {selected.reviews?.length ? (
                            <ol>
                              {selected.reviews.map((review) => (
                                <li key={review.id}>
                                  {new Date(review.at).toLocaleString("id-ID")} ·{" "}
                                  {review.actor} ·{" "}
                                  {formatStatusLabel(review.action)}
                                  <ul>
                                    {Object.entries(review.notes).map(
                                      ([index, note]) => (
                                        <li key={index}>
                                          {formatReviewRowLocation(
                                            selected,
                                            rowTargets,
                                            Number(index),
                                          )}
                                          : {note}
                                        </li>
                                      ),
                                    )}
                                  </ul>
                                </li>
                              ))}
                            </ol>
                          ) : (
                            <p>Belum ada riwayat pemeriksaan tersimpan.</p>
                          )}
                        </details>
                      </div>

                      {canEditReview &&
                        activeNoteIndex !== null &&
                        activeRowTarget && (
                          <div
                            className="admin-review-note-dock"
                            role="region"
                            aria-label="Editor catatan revisi baris kegiatan"
                          >
                            <div className="admin-review-note-dock-head">
                              <div className="admin-review-note-dock-info">
                                <strong>
                                  Baris #{activeRowTarget.rowNumber} ·{" "}
                                  {activeRowTarget.programName}
                                </strong>
                                <span>
                                  Sasaran: {activeRowTarget.targetLabel || "-"}
                                </span>
                              </div>
                              <div className="admin-review-note-dock-actions">
                                {Boolean(
                                  notes[String(activeNoteIndex)]?.trim(),
                                ) && (
                                    <button
                                      type="button"
                                      className="admin-review-note-clear"
                                      onClick={() => {
                                        setNotes((current) => {
                                          const next = { ...current }
                                          delete next[String(activeNoteIndex)]
                                          return next
                                        })
                                        setActiveNoteIndex(null)
                                      }}
                                    >
                                      Hapus Catatan
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  className="admin-review-note-done"
                                  onClick={() => setActiveNoteIndex(null)}
                                >
                                  Selesai
                                </button>
                              </div>
                            </div>
                            <textarea
                              ref={noteTextareaRef}
                              id={`admin-review-note-${activeNoteIndex}`}
                              name={`reviewNotes[${activeNoteIndex}]`}
                              rows={2}
                              maxLength={500}
                              placeholder="Tuliskan catatan revisi untuk baris kegiatan ini..."
                              aria-label={`Catatan revisi Baris ${activeRowTarget.rowNumber} (${activeRowTarget.programName})`}
                              value={notes[String(activeNoteIndex)] ?? ""}
                              onChange={(e) =>
                                setNotes((current) => ({
                                  ...current,
                                  [String(activeNoteIndex)]: e.target.value,
                                }))
                              }
                            />
                            <small className="char-counter">
                              {(notes[String(activeNoteIndex)] ?? "").length}/500
                              karakter
                            </small>
                          </div>
                        )}

                      <footer className="admin-review-modal-footer">
                        <p>
                          <strong>{reviewPrograms.length}</strong>
                          <span> program · </span>
                          <strong>{totalSasaranCount}</strong>
                          <span> baris · </span>
                          <strong>
                            {canEditReview
                              ? revisionNoteCount
                              : savedRevisionRowCount}
                          </strong>
                          <span> baris diberi catatan</span>
                        </p>
                        {canEditReview ? (
                          <div className="admin-review-footer-actions">
                            {!selected.unsubmittedClosed && (
                              <button
                                type="button"
                                className="admin-review-revision"
                                disabled={busyAction}
                                onClick={() => void decide("Revisi")}
                              >
                                {busyAction
                                  ? "Menyimpan..."
                                  : `Kirim Revisi (${revisionNoteCount})`}
                              </button>
                            )}
                            <button
                              type="button"
                              className="admin-review-approve"
                              disabled={busyAction}
                              onClick={() => void decide("Disetujui")}
                            >
                              <Icon name="check" size={16} />
                              <span>
                                {busyAction
                                  ? "Menyimpan..."
                                  : selected.unsubmittedClosed
                                    ? "Validasi (Tidak Terlaporkan)"
                                    : "Validasi (Sudah Dilaporkan)"}
                              </span>
                            </button>
                          </div>
                        ) : busyAction ? (
                          <div className="admin-review-footer-actions">
                            <button
                              type="button"
                              className="admin-review-approve"
                              disabled
                            >
                              <span>Menyimpan keputusan...</span>
                            </button>
                          </div>
                        ) : selected.status === "Disetujui" &&
                          !selected.unsubmittedClosed ? (
                          <div className="admin-review-footer-actions">
                            <button
                              type="button"
                              className="admin-undo-validation-btn"
                              disabled={busyAction}
                              onClick={() => {
                                setUndoReason("")
                                setUndoTarget(selected)
                              }}
                            >
                              <Icon name="rotateCcw" size={15} />
                              <span>Batal Validasi</span>
                            </button>
                          </div>
                        ) : null}
                      </footer>
                    </section>
                  </div>
                )
              })()}
          </>
        )}
      </section>
      <DetailModal
        record={activeDetailRecord}
        isAdmin
        canReview
        onClose={() => setDetailRecord(null)}
        onPrintPreview={(rec) => setPreview(rec)}
        onOpenReview={(rec) => {
          setDetailRecord(null)
          openReviewModal(rec, "detail")
        }}
        onUndoValidation={(rec) => {
          setUndoReason("")
          setUndoTarget(rec)
        }}
      />
      <PrintPreviewModal record={preview} onClose={() => setPreview(null)} />
      <EvidencePreviewModal
        target={evidencePreview}
        onClose={() => setEvidencePreview(null)}
      />
      {undoTarget && (
        <div
          className="submit-success-overlay admin-undo-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-undo-title"
        >
          <div className="admin-undo-dialog">
            <header className="admin-undo-head">
              <span className="admin-undo-icon" aria-hidden="true">
                <Icon name="rotateCcw" size={20} />
              </span>
              <div>
                <h2 id="admin-undo-title">Batalkan Validasi Dokumen?</h2>
                <p>
                  {formatDisplayDocumentCode(undoTarget)} · {undoTarget.unit} ·{" "}
                  {undoTarget.period}
                </p>
              </div>
            </header>
            <p className="admin-undo-copy">
              Status dokumen akan dikembalikan dari{" "}
              <strong>Sudah Dilaporkan</strong> menjadi <strong>Revisi</strong>{" "}
              sehingga unit dapat memperbaiki data dan mengirim ulang untuk
              diverifikasi kembali.
            </p>
            <label className="modal-form-field" htmlFor="admin-undo-reason">
              <span>Alasan pembatalan validasi (opsional)</span>
              <textarea
                id="admin-undo-reason"
                name="undoReason"
                rows={3}
                maxLength={500}
                placeholder="Contoh: Ditemukan kekeliruan tautan eviden atau capaian persen belum sesuai bukti."
                value={undoReason}
                onChange={(e) => setUndoReason(e.target.value)}
              />
              <small className="char-counter">{undoReason.length}/500 karakter</small>
            </label>
            <footer className="admin-undo-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={busyAction}
                onClick={() => {
                  setUndoTarget(null)
                  setUndoReason("")
                }}
              >
                Kembali
              </button>
              <button
                type="button"
                className="admin-undo-confirm-btn"
                disabled={busyAction}
                onClick={() => void handleCommitUndoValidation()}
              >
                <Icon name="rotateCcw" size={15} />
                <span>
                  {busyAction ? "Memproses..." : "Ya, Batalkan Validasi"}
                </span>
              </button>
            </footer>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup dialog batal validasi"
            onClick={() => {
              if (busyAction) return
              setUndoTarget(null)
              setUndoReason("")
            }}
          />
        </div>
      )}
      {confirmDialog && (
        <div
          className="submit-success-overlay admin-confirm-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-confirm-title"
        >
          <div className="submit-success-dialog">
            <h2 id="admin-confirm-title">{confirmDialog.title}</h2>
            <p>{confirmDialog.message}</p>
            <div className="submit-success-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={busyAction}
                onClick={() => setConfirmDialog(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className={`primary-button${confirmDialog.danger ? " is-danger-btn" : ""}`}
                disabled={busyAction}
                onClick={async () => {
                  if (busyRef.current || busyAction) return
                  const action = confirmDialog.onConfirm
                  try {
                    await action()
                  } catch (err) {
                    notify(
                      err instanceof Error
                        ? err.message
                        : "Terjadi kesalahan saat memproses aksi.",
                      "error",
                    )
                  } finally {
                    setConfirmDialog(null)
                  }
                }}
              >
                {busyAction ? "Memproses..." : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup dialog konfirmasi"
            disabled={busyAction}
            onClick={() => {
              if (!busyAction) setConfirmDialog(null)
            }}
          />
        </div>
      )}

      {qaCleanupOpen && (
        <div
          className="submit-success-overlay admin-qa-cleanup-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-qa-cleanup-title"
        >
          <form className="admin-undo-dialog" noValidate onSubmit={handleSubmitQaCleanup}>
            <header className="admin-undo-head">
              <span className="admin-undo-icon" aria-hidden="true">
                <Icon name="trash" size={20} />
              </span>
              <div>
                <h2 id="admin-qa-cleanup-title">Pembersihan Data QA Terkendali</h2>
                <p>Hapus seluruh dokumen dan jadwal tahun uji coba dengan catatan log audit.</p>
              </div>
            </header>
            {qaCleanupError && (
              <div className="login-error" role="alert">
                <span aria-hidden="true">!</span>
                <span>{qaCleanupError}</span>
              </div>
            )}
            <label className="modal-form-field" htmlFor="qa-cleanup-year">
              <span>Tahun Uji Coba QA (non-aktif &amp; bukan tahun produksi)</span>
              <select
                id="qa-cleanup-year"
                value={qaCleanupYear}
                onChange={(e) => {
                  setQaCleanupYear(e.target.value)
                  setQaCleanupPhrase("")
                  setQaCleanupError("")
                }}
              >
                {candidateQaYears.map((y) => {
                  const hasOpen = !cleanableQaYears.includes(y)
                  return (
                    <option key={y} value={y}>
                      Tahun {y}
                      {hasOpen ? " (tutup periode terbuka dulu)" : ""}
                    </option>
                  )
                })}
              </select>
            </label>
            <div className="admin-qa-preview-box" role="status">
              <strong>
                Dampak Pembersihan Tahun {qaCleanupYear || "-"}:
              </strong>{" "}
              <span>
                {qaCleanupPreviewCounts.total} dokumen (
                {qaCleanupPreviewCounts.submitted} terkirim ·{" "}
                {qaCleanupPreviewCounts.draft} draf) beserta seluruh jadwal
                periode tahun tersebut akan dihapus permanen.
              </span>
            </div>
            {selectedQaOpenSlots.length > 0 && (
              <div className="admin-qa-preview-box is-blocked" role="alert">
                <strong>Periode masih dibuka:</strong>{" "}
                <span>
                  Tutup terlebih dahulu {selectedQaOpenSlots.join(", ")} pada
                  Tahun {qaCleanupYear} sebelum menjalankan pembersihan QA.
                  Tahun aktif ({data.year}) dan tahun produksi (hingga{" "}
                  {currentCalendarYear + 1}) dikecualikan otomatis.
                </span>
              </div>
            )}
            <label className="modal-form-field" htmlFor="qa-cleanup-reason">
              <span>Alasan Pembersihan (wajib, min. 5 karakter)</span>
              <input
                id="qa-cleanup-reason"
                type="text"
                maxLength={240}
                placeholder="Contoh: Pembersihan data uji coba QA sebelum serah terima BPTI"
                value={qaCleanupReason}
                onChange={(e) => {
                  setQaCleanupReason(e.target.value)
                  setQaCleanupError("")
                }}
              />
            </label>
            <label className="modal-form-field" htmlFor="qa-cleanup-phrase">
              <span>
                Ketik tepat tahun <strong>{qaCleanupYear || "YYYY"}</strong>{" "}
                untuk konfirmasi
              </span>
              <input
                id="qa-cleanup-phrase"
                type="text"
                placeholder={qaCleanupYear || "2099"}
                value={qaCleanupPhrase}
                onChange={(e) => {
                  setQaCleanupPhrase(e.target.value)
                  setQaCleanupError("")
                }}
              />
            </label>
            <footer className="admin-undo-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={qaCleanupBusy}
                onClick={() => {
                  setQaCleanupOpen(false)
                  setQaCleanupError("")
                }}
              >
                Batal
              </button>
              <button
                type="submit"
                className="admin-undo-confirm-btn"
                disabled={qaCleanupBusy || selectedQaOpenSlots.length > 0}
              >
                <Icon name="trash" size={15} />
                <span>{qaCleanupBusy ? "Membersihkan..." : "Bersihkan Data QA"}</span>
              </button>
            </footer>
          </form>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup dialog pembersihan QA"
            onClick={() => {
              if (!qaCleanupBusy) {
                setQaCleanupOpen(false)
                setQaCleanupError("")
              }
            }}
          />
        </div>
      )}
    </>
  )
}

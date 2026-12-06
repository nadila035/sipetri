import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import {
  unitOptions,
  reportingUnits,
  reportingCoverage,
  matchesOrganization,
  parseSentAtTimestamp,
  resolveOrganization,
} from "../utils/organizations"

import { AnnualSourceSummary } from "../components/AnnualSourceSummary"
import { AdminMasterSasaranStrategis } from "../components/AdminMasterIndicators"
import { LateMonitoringPage } from "../components/LateMonitoringPage"
import { MonitoringOverview } from "../components/MonitoringOverview"
import { DetailModal } from "../components/DetailModal"
import {
  recordMatchesUnitCode,
  syncTriwulanFromApprovedAnnual,
} from "../utils/annualSources"
import { collectLateTriwulanItems } from "../utils/lateMonitoring"
import { buildTriwulanItems, upsertDraftRecord } from "../utils/drafts"

import {
  canReview,
  formatPeriodStatusTag,
  formatPeriodWindow,
  formatStatusLabel,
  getDeadlineCardModel,
  getPeriodState,
} from "../utils/workflow"
import {
  applyRowReviewNotesToItems,
  formatReviewRowLocation,
  getReviewPrograms,
  getReviewRowTargets,
} from "../utils/review"
import { undoRecordValidation } from "../utils/revision"
import {
  collectVerifiedEvidenceArchive,
  exportVerifiedEvidenceCsv,
} from "../utils/archive"
import {
  appendNotifications,
  buildPeriodNotification,
  createAppNotification,
  formatRecordUnitLabel,
} from "../utils/notifications"
import {
  exportArchiveMasterXlsx,
  exportArchiveRecapExcel,
  exportArchiveUnitZip,
  exportRecordExcel,
} from "../utils/exportExcel"
import {
  computeTableMergeSpans,
  formatDisplayDocumentCode,
  getSasaranKinerjaDisplayRows,
  getTriwulanDisplayRows,
} from "../utils/format"
import { useDialog } from "../utils/useDialog"

import {
  confirmNavigation,
  useConfirmableUnsavedChanges,
  useUnsavedChanges,
} from "../utils/useUnsavedChanges"

import { collectReportingYears, useReporting } from "../ReportingContext"
import { useAuth } from "../AuthContext"

import { Icon } from "../components/Icon"
import { buildGoalCodeLookup, resolveGoalCode } from "../components/WorkflowHeroCard"

import { PrintPreviewModal } from "../components/PrintPreviewModal"

import type {
  BroadcastPresetOptions,
  HistoryRecord,
  HistoryStatus,
  HistoryType,
  LateStatus,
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
]

export function Admin({
  active,
  notify,
  openRecordRequest,
  onSelectMenu,
  onOpenBroadcast,
}: {
  active: string
  notify: NotifyFn
  openRecordRequest?: { id: string; seq: number } | null
  onSelectMenu?: (label: string) => void
  onOpenBroadcast?: (
    preset?: NotificationTargetScope | BroadcastPresetOptions,
  ) => void
}) {
  const { data, setData } = useReporting()
  const { session } = useAuth()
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
  const [archiveView, setArchiveView] = useState<"evidence" | "documents">(
    "evidence",
  )
  const [masterExportOpen, setMasterExportOpen] = useState(false)
  const [selectedArchiveIds, setSelectedArchiveIds] = useState<string[]>([])
  const masterExportRef = useRef<HTMLDivElement>(null)

  const [prevActive, setPrevActive] = useState(active)
  if (prevActive !== active) {
    setPrevActive(active)
    setSelectedId("")
    setDetailRecord(null)
    setNotes({})
    setActiveNoteIndex(null)
    setReviewReturnTarget("page")
    setMasterExportOpen(false)
    setSelectedArchiveIds([])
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

  const [lastRecordSeq, setLastRecordSeq] = useState(0)
  if (openRecordRequest && openRecordRequest.seq !== lastRecordSeq) {
    setLastRecordSeq(openRecordRequest.seq)
    const targetRecord = data.records.find(
      (r) => r.id === openRecordRequest.id && r.status !== "Draf",
    )
    if (targetRecord) {
      setDetailRecord(null)
      setSelectedId(targetRecord.id)
      setNotes({})
      setActiveNoteIndex(null)
      setReviewReturnTarget("page")
    }
  }

  const allYears = collectReportingYears(data)
  const [newYearInput, setNewYearInput] = useState(() =>
    String(Math.max(...allYears.map(Number), Number(data.year)) + 1),
  )
  const [activeYearInput, setActiveYearInput] = useState(data.year)
  const [activeQuarterInput, setActiveQuarterInput] = useState(data.quarter)

  const [periodYear, setPeriodYear] = useState(data.year)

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

  const draftToPeriodObj = (draft: PeriodCardDraft) => ({
    startDate: draft.startDate,
    deadline: draft.deadline,
    open: draft.open,
    closedByAdmin: !draft.open,
  })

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
    setPeriodDrafts({})
    setPeriodYear(nextYear)
  }

  const submittedRecords = data.records.filter((r) => r.status !== "Draf")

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

  useUnsavedChanges(hasDirtyPeriodCards)
  useConfirmableUnsavedChanges(
    hasUnsavedReviewNotes,
    "Catatan revisi belum dikirim. Tinggalkan halaman dan buang catatan?",
  )

  const confirmReviewDiscard = () =>
    !hasUnsavedReviewNotes ||
    window.confirm(
      "Catatan revisi belum dikirim. Tutup pemeriksaan dan buang catatan?",
    )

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
    if (!confirmReviewDiscard()) return
    resetReviewSelection()
  }

  const backFromReview = () => {
    if (!confirmReviewDiscard()) return
    if (reviewReturnTarget === "detail" && selected) {
      setDetailRecord(selected)
    }
    resetReviewSelection()
  }

  const openReviewModal = (
    record: HistoryRecord,
    returnTarget: "detail" | "page" = "page",
  ) => {
    if (!confirmReviewDiscard()) return
    setSelectedId(record.id)
    setNotes({})
    setLateOverrides(record.lateNotes ?? {})
    setActiveNoteIndex(null)
    setReviewReturnTarget(returnTarget)
  }

  const handleDialogEscape = () => {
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
      setUndoTarget(null)
      setUndoReason("")
    },
    ".admin-undo-overlay",
  )

  const effectiveQuarter =
    active === "Verifikasi Sasaran Kinerja" ? "" : quarter

  const records = submittedRecords.filter((r) => {
    const org = resolveOrganization(r)
    const searchable =
      `${r.title} ${r.id} ${r.unit} ${org?.parentUnit ?? ""} ${org?.subUnit ?? ""} ${r.author ?? ""}`.toLowerCase()
    return (
      (!year || r.period.includes(year)) &&
      (!effectiveQuarter ||
        r.period.startsWith(`Triwulan ${effectiveQuarter} ·`)) &&
      matchesOrganization(r, unit) &&
      (!status || r.status === status) &&
      searchable.includes(query.toLowerCase())
    )
  })

  const queue = records.filter((r) =>
    active === "Verifikasi Sasaran Kinerja"
      ? r.type === "Sasaran Kinerja"
      : active === "Verifikasi Laporan Triwulan"
        ? r.type === "Laporan Triwulan"
        : docTypeTab === "Semua" || r.type === docTypeTab,
  )

  const counts = (["Menunggu", "Disetujui", "Revisi"] as const).map(
    (label) => ({
      label,
      count: records.filter((r) => r.status === label).length,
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
    if (!record.period.includes(monitoringYear)) continue
    const org = resolveOrganization(record)
    const unitKey = org?.subUnit ?? record.subUnit ?? record.unit
    const dedupeKey = `${unitKey}::${record.type}::${record.period}`
    const existing = dashboardYearDocMap.get(dedupeKey)
    if (
      !existing ||
      parseSentAtTimestamp(record.sentAt) > parseSentAtTimestamp(existing.sentAt)
    ) {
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
  const activeCarryOverCount = collectLateTriwulanItems({
    records: data.records,
    periods: data.periods,
    year: monitoringYear,
    activeQuarter: monitoringQuarter,
  }).filter((item) => item.lateStatus === "Terlambat").length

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
      const formatCellStatus = (rec?: HistoryRecord) =>
        !rec
          ? "Belum Melapor"
          : rec.status === "Revisi"
            ? "Perlu Revisi"
            : formatStatusLabel(rec.status)
      return [
        idx + 1,
        u.parentUnit,
        u.subUnit,
        u.name,
        formatCellStatus(sk),
        ...qDocs.map(formatCellStatus),
        latestSent?.sentAt ?? "-",
      ]
    })
    const csvContent =
      "\uFEFF" +
      [header, ...body].map((row) => row.map(csvEscape).join(",")).join("\r\n")
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `Ringkasan_Monitoring_SIPETRI_${monitoringYear}_TW_${monitoringQuarter}.csv`
    link.click()
    URL.revokeObjectURL(url)
    notify(
      `Ringkasan monitoring Triwulan ${monitoringQuarter} ${monitoringYear} (${reportingUnits.length} unit, .csv) berhasil diunduh.`,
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
  const deadlineModel = getDeadlineCardModel(activeDeadline)
  const annualPeriod = data.periods[`${periodYearSelection}-annual`] ?? {
    startDate: "",
    deadline: "",
    open: false,
  }
  const annualPeriodState = getPeriodState(annualPeriod)

  const decide = (action: HistoryStatus) => {
    if (!selected || selected.status !== "Menunggu") return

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
      actor: session?.displayName || "Admin PRP",
      action,
      notes: action === "Revisi" ? notes : {},
    }

    const noteCount = Object.values(review.notes).filter((n) => n.trim()).length
    const unitLabel = formatRecordUnitLabel(selected)
    const targetUnit =
      resolveOrganization(selected)?.subUnit || selected.subUnit || selected.unit
    const isApprovingSasaranKinerja =
      action === "Disetujui" && selected.type === "Sasaran Kinerja"

    const staffNotif = createAppNotification({
      recipient: "staff",
      category: action === "Revisi" ? "revision_requested" : "document_approved",
      title: selected.title,
      message:
        action === "Revisi"
          ? noteCount > 0
            ? `${noteCount} baris kegiatan perlu diperbaiki`
            : "Periksa catatan revisi dari Admin PRP"
          : isApprovingSasaranKinerja
            ? `${unitLabel} · ${selected.period} berstatus Sudah Sesuai. Modul Laporan Triwulan kini terbuka dan terisi otomatis.`
            : `${unitLabel} · ${selected.period} berstatus Sudah Sesuai`,
      actor: review.actor,
      createdAt: review.at,
      targetMenu:
        action === "Revisi"
          ? "Riwayat"
          : isApprovingSasaranKinerja
            ? "Isi Laporan Triwulan"
            : "Riwayat",
      recordId: isApprovingSasaranKinerja ? undefined : selected.id,
      openRevision: action === "Revisi",
      unitLabel,
      periodLabel: selected.period,
      targetUnit,
    })

    setData((current) => {
      const updatedRecords = current.records.map((r) => {
        if (r.id !== selected.id || r.status !== "Menunggu") return r
        const mergedLateNotes =
          r.type === "Laporan Triwulan"
            ? { ...(r.lateNotes ?? {}), ...lateOverrides }
            : r.lateNotes
        const nextTriwulanPrograms =
          r.type === "Laporan Triwulan" && r.triwulanPrograms
            ? r.triwulanPrograms.map((prog) => ({
              ...prog,
              sasaranList: prog.sasaranList.map((sas) => {
                const chosenLate = mergedLateNotes?.[sas.id] ?? sas.lateStatus
                const pctNum = Number.parseFloat(sas.percentage || "0") || 0
                const qCode =
                  r.period.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]?.toUpperCase() ??
                  current.quarter
                return {
                  ...sas,
                  ...(chosenLate ? { lateStatus: chosenLate } : {}),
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

        return {
          ...r,
          status: action,
          reviews: [...(r.reviews ?? []), review],
          ...(mergedLateNotes && Object.keys(mergedLateNotes).length > 0
            ? { lateNotes: mergedLateNotes }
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
              r.period.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]?.toUpperCase() ??
              "I"
            const syncedPrograms = syncTriwulanFromApprovedAnnual({
              existingPrograms: r.triwulanPrograms ?? [],
              approvedRecord: approvedDoc,
              allRecords: updatedRecords,
              year: docYear,
              quarter: qMatch,
              unitCode: targetUnit,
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

      return {
        ...current,
        records: finalRecords,
        notifications: appendNotifications(current.notifications, staffNotif),
      }
    })

    notify(
      isApprovingSasaranKinerja
        ? `${selected.title} berstatus Sudah Sesuai. Data otomatis disinkronkan ke Laporan Triwulan ${targetUnit}.`
        : action === "Disetujui"
          ? `${selected.title}: Sudah Sesuai.`
          : `${selected.title}: dikembalikan untuk revisi.`,
    )

    resetReviewSelection()
  }

  const handleCommitUndoValidation = () => {
    if (!undoTarget || undoTarget.status !== "Disetujui") {
      setUndoTarget(null)
      setUndoReason("")
      return
    }
    const nowIso = new Date().toISOString()
    const actorName = session?.displayName || "Admin PRP"
    const reverted = undoRecordValidation(
      undoTarget,
      undoReason,
      actorName,
      nowIso,
    )
    const unitLabel = formatRecordUnitLabel(reverted)
    const targetUnit =
      resolveOrganization(reverted)?.subUnit || reverted.subUnit || reverted.unit
    const reasonSummary = undoReason.trim()
      ? ` Alasan: ${undoReason.trim()}`
      : " Silakan perbaiki data dan kirim ulang."

    const staffNotif = createAppNotification({
      recipient: "staff",
      category: "validation_cancelled",
      title: reverted.title,
      message: `Validasi ${unitLabel} · ${reverted.period} dibatalkan oleh Admin PRP.${reasonSummary}`,
      actor: actorName,
      createdAt: nowIso,
      targetMenu: "Riwayat",
      recordId: reverted.id,
      openRevision: true,
      unitLabel,
      periodLabel: reverted.period,
      targetUnit,
    })

    setData((current) => ({
      ...current,
      records: current.records.map((r) =>
        r.id === reverted.id ? reverted : r,
      ),
      notifications: appendNotifications(current.notifications, staffNotif),
    }))

    if (selected?.id === reverted.id) {
      resetReviewSelection()
    }
    if (detailRecord?.id === reverted.id) {
      setDetailRecord(reverted)
    }
    const docCode = formatDisplayDocumentCode(reverted)
    setUndoTarget(null)
    setUndoReason("")
    notify(
      `Validasi ${docCode} dibatalkan. Dokumen kembali berstatus Revisi agar unit dapat memperbaiki data.`,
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

  const openReminderCenter = (scope: NotificationTargetScope = "all") => {
    if (onOpenBroadcast) {
      onOpenBroadcast(scope)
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

  const handleCardToggleOpen = (
    slotKey: string,
    slotLabel: string,
    openNow: boolean,
  ) => {
    const draft = getSlotDraft(slotKey)
    let nextPeriod: {
      startDate: string
      deadline: string
      open: boolean
      closedByAdmin?: boolean
    }
    let feedbackMessage: string

    if (!openNow) {
      nextPeriod = {
        startDate: draft.startDate,
        deadline: draft.deadline,
        open: false,
        closedByAdmin: true,
      }
      feedbackMessage = `${slotLabel} (${periodYear}) dikunci untuk seluruh unit.`
    } else {
      const scheduledCandidate = {
        startDate: draft.startDate,
        deadline: draft.deadline,
        open: true,
        closedByAdmin: false,
      }
      const hasScheduleDates = Boolean(
        draft.startDate.trim() || draft.deadline.trim(),
      )
      const canSubmitOnSchedule =
        hasScheduleDates && getPeriodState(scheduledCandidate).canSubmit

      if (canSubmitOnSchedule) {
        nextPeriod = scheduledCandidate
        feedbackMessage = `${slotLabel} (${periodYear}) dibuka sesuai jadwal (${formatPeriodWindow(nextPeriod)}).`
      } else {
        if (
          hasScheduleDates &&
          isSlotDirty(slotKey) &&
          !window.confirm(
            `Draf tanggal pada ${slotLabel} (${periodYear}) berada di luar rentang aktif hari ini. Buka bebas tanpa tanggal dan hapus draf tanggal?`,
          )
        ) {
          return
        }
        nextPeriod = {
          startDate: "",
          deadline: "",
          open: true,
          closedByAdmin: false,
        }
        feedbackMessage = `${slotLabel} (${periodYear}) dibuka bebas tanpa batas tanggal untuk seluruh unit.`
      }
    }

    setData((current) => {
      const periodNotif = buildPeriodNotification({
        previousPeriod: current.periods[slotKey],
        nextPeriod,
        slotLabel,
        year: periodYear,
        isAnnual: slotKey.endsWith("-annual"),
        actor: `${session?.displayName || "Admin PRP"} (Admin PRP)`,
      })
      return {
        ...current,
        periods: {
          ...current.periods,
          [slotKey]: nextPeriod,
        },
        notifications: periodNotif
          ? appendNotifications(current.notifications, periodNotif)
          : current.notifications,
      }
    })
    clearSlotDraft(slotKey)
    notify(feedbackMessage)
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

  const handleCardSave = (
    e: React.FormEvent,
    slotKey: string,
    slotLabel: string,
  ) => {
    e.preventDefault()
    if (
      !/^\d{4}$/.test(periodYear) ||
      +periodYear < 2000 ||
      +periodYear > 2100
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
    const nextPeriod = draftToPeriodObj(draft)
    const nextState = getPeriodState(nextPeriod)
    setData((current) => {
      const periodNotif = buildPeriodNotification({
        previousPeriod: current.periods[slotKey],
        nextPeriod,
        slotLabel,
        year: periodYear,
        isAnnual: slotKey.endsWith("-annual"),
        actor: `${session?.displayName || "Admin PRP"} (Admin PRP)`,
      })
      return {
        ...current,
        periods: {
          ...current.periods,
          [slotKey]: nextPeriod,
        },
        notifications: periodNotif
          ? appendNotifications(current.notifications, periodNotif)
          : current.notifications,
      }
    })
    clearSlotDraft(slotKey)
    notify(
      `Jadwal ${slotLabel} ${periodYear} tersimpan (${formatPeriodStatusTag(nextState.status)}).`,
    )
  }

  const handleAddNewYear = (e: React.FormEvent) => {
    e.preventDefault()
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
    setData((current) => {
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
        message: `Sudah ditambahkan oleh Admin PRP; pengiriman mengikuti jadwal tiap periode.`,
        actor: `${session?.displayName || "Admin PRP"} (Admin PRP)`,
        targetMenu: "Dashboard",
        periodLabel: `Tahun ${candidate}`,
      })
      return {
        ...current,
        availableYears: Array.from(
          new Set([...(current.availableYears ?? []), candidate]),
        ).sort((a, b) => Number(b) - Number(a)),
        periods: nextPeriods,
        notifications: appendNotifications(current.notifications, yearNotif),
      }
    })
    selectPeriodYear(candidate)
    const highestYear = Math.max(...allYears.map(Number), Number(candidate))
    setNewYearInput(String(highestYear + 1))
    notify(
      `Tahun pelaporan ${candidate} ditambahkan. Data tahun lain tetap tersimpan; atur akses tiap periode di kartu bawah ini.`,
    )
  }

  const renderPeriodCard = (slot: (typeof periodSlots)[number]) => {
    const slotKey = `${periodYear}-${slot.key}`
    const savedPeriod = data.periods[slotKey] ?? {
      startDate: "",
      deadline: "",
      open: false,
    }
    const savedState = getPeriodState(savedPeriod)
    const draft = getSlotDraft(slotKey)
    const previewObj = draftToPeriodObj(draft)
    const previewState = getPeriodState(previewObj)
    const isDirty = isSlotDirty(slotKey)
    const isLiveOpen = savedState.canSubmit

    const statusLabel =
      previewState.status === "open"
        ? "Akses Dibuka"
        : previewState.status === "closed" ||
          previewState.status === "unscheduled"
          ? "Akses Dikunci"
          : formatPeriodStatusTag(previewState.status)

    return (
      <form
        key={slotKey}
        className={`panel admin-panel admin-slot-card${slot.isAnnual ? " is-annual-card" : ""}${previewState.status === "open" ? " is-active" : ""}${isDirty ? " is-dirty" : ""}`}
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
            aria-checked={isLiveOpen}
            aria-label={
              isLiveOpen
                ? `Kunci akses ${slot.label} ${periodYear}`
                : `Buka akses ${slot.label} ${periodYear}`
            }
            title={
              isLiveOpen
                ? "Klik untuk mengunci periode sekarang"
                : "Klik untuk langsung membuka periode sekarang"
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
            <span className={`admin-slot-status is-${previewState.status}`}>
              <span className="admin-slot-dot" aria-hidden="true" />
              {statusLabel}
            </span>
            {isDirty && (
              <span className="admin-slot-dirty-tag">Belum disimpan</span>
            )}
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

          {isDirty && (
            <div className="admin-slot-footer">
              <button className="admin-primary" type="submit">
                Simpan Jadwal
              </button>
              <button
                type="button"
                className="admin-secondary-btn"
                onClick={() => clearSlotDraft(slotKey)}
              >
                Batal
              </button>
              {(draft.startDate || draft.deadline) && (
                <button
                  type="button"
                  className="admin-secondary-btn"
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
            </div>
          )}
        </div>
      </form>
    )
  }

  const handleSaveActivePeriod = (e: React.FormEvent) => {
    e.preventDefault()
    const targetKey = `${activeYearInput}-${activeQuarterInput}`
    const targetState = getPeriodState(data.periods[targetKey])
    if (
      !targetState.canSubmit &&
      !window.confirm(
        `Periode Triwulan ${activeQuarterInput} ${activeYearInput} saat ini berstatus "${formatPeriodStatusTag(targetState.status)}" (staf belum dapat mengirim laporan baru). Tetap jadikan default beranda staf?`,
      )
    ) {
      return
    }
    setData((current) => {
      const changed =
        current.year !== activeYearInput ||
        current.quarter !== activeQuarterInput
      const activeNotif = changed
        ? createAppNotification({
          recipient: "staff",
          category: "default_period_changed",
          title: `Triwulan ${activeQuarterInput} · Tahun ${activeYearInput}`,
          message: `Periode default beranda staf diarahkan ke jadwal ini.`,
          actor: `${session?.displayName || "Admin PRP"} (Admin PRP)`,
          targetMenu: "Dashboard",
          periodLabel: `Triwulan ${activeQuarterInput} · ${activeYearInput}`,
        })
        : null
      return {
        ...current,
        year: activeYearInput,
        quarter: activeQuarterInput,
        availableYears: Array.from(
          new Set([...(current.availableYears ?? []), activeYearInput]),
        ).sort((a, b) => Number(b) - Number(a)),
        notifications: activeNotif
          ? appendNotifications(current.notifications, activeNotif)
          : current.notifications,
      }
    })
    notify(
      `Periode aktif diperbarui ke Triwulan ${activeQuarterInput} Tahun ${activeYearInput}.`,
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
        {Object.entries(unitOptions).map(([parent, children]) => (
          <optgroup key={parent} label={parent}>
            <option value={parent}>
              {parent}
              {children.length ? " (semua subunit)" : ""}
            </option>
            {children.map((child) => (
              <option key={child} value={child}>
                {child}
              </option>
            ))}
          </optgroup>
        ))}
        {Array.from(
          new Set(
            submittedRecords
              .filter((r) => !resolveOrganization(r))
              .map((r) => r.unit),
          ),
        )
          .filter((name) => !Object.hasOwn(unitOptions, name))
          .map((name) => (
            <option key={name} value={name}>
              {name} (belum dipetakan)
            </option>
          ))}
      </select>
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
    </div>
  )

  const pageHeaderMeta: Record<
    string,
    { title: string; yearTag?: string; leftLabel: string; rightLabel: string }
  > = {
    "Verifikasi Laporan Triwulan": {
      title: "Verifikasi Laporan Triwulan",
      yearTag: year || data.year,
      leftLabel: "Tahap 2 · Pelaporan Realisasi Triwulan",
      rightLabel:
        "Validasi capaian realisasi, kendala, dan tautan bukti dukung tiap triwulan unit.",
    },
    "Verifikasi Sasaran Kinerja": {
      title: "Verifikasi Sasaran Kinerja",
      yearTag: year || data.year,
      leftLabel: "Tahap 1 · Perencanaan Tahunan (RKA Unit)",
      rightLabel:
        "Dokumen berstatus Sudah Sesuai otomatis membuka lembar Laporan Triwulan unit terkait.",
    },
    "Arsip dan Rekapitulasi": {
      title: "Arsip & Rekapitulasi Dokumen",
      leftLabel:
        "Mengumpulkan otomatis berkas eviden dari Laporan Triwulan berstatus Sudah Sesuai serta arsip dokumen resmi.",
      rightLabel: `Total ${reportingUnits.length} Unit Pelapor ITPLN`,
    },
    "Periode dan Tenggat Waktu": {
      title: `Periode & Tenggat ${periodYear}`,
      leftLabel: `Jadwal Aktif: Tahun ${periodYear}`,
      rightLabel: "Atur jendela pengisian dan jadwal tenggat per periode.",
    },
  }

  const queueCounts = {
    Menunggu: queue.filter((r) => r.status === "Menunggu").length,
    Disetujui: queue.filter((r) => r.status === "Disetujui").length,
    Revisi: queue.filter((r) => r.status === "Revisi").length,
  }

  const verifiedEvidenceEntries = useMemo(
    () =>
      isArchivePage
        ? collectVerifiedEvidenceArchive(data.records, {
            year,
            quarter: effectiveQuarter,
            unit,
            query,
          })
        : [],
    [isArchivePage, data.records, year, effectiveQuarter, unit, query],
  )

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

  const staffTargetPeriodState = getPeriodState(
    data.periods[`${activeYearInput}-${activeQuarterInput}`],
  )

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
                            exportArchiveMasterXlsx(
                              queue,
                              year,
                              effectiveQuarter,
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
                            exportArchiveUnitZip(queue, year, effectiveQuarter),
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
                          <span className="sop-ext-pill">.csv</span>
                        </strong>
                        <small>
                          Tabel cepat daftar status, waktu kirim, &amp;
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
          <AdminMasterSasaranStrategis notify={notify} />
        ) : active === "Monitoring Keterlambatan" ? (
          <LateMonitoringPage
            role="admin"
            notify={notify}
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
            <div className="admin-period-topbar">
              <section className="panel admin-panel admin-period-panel">
                <div className="admin-period-panel-head">
                  <span
                    className="admin-kpi-icon admin-kpi-icon-blue"
                    aria-hidden="true"
                  >
                    <Icon name="calendar" size={18} />
                  </span>
                  <div>
                    <h2>Tahun Pelaporan</h2>
                    <p>Pilih atau tambahkan tahun jadwal yang dikelola.</p>
                  </div>
                </div>
                <div className="admin-filters">
                  <label htmlFor="admin-period-year">
                    Kelola tahun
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
                </div>
                <form className="admin-year-form" onSubmit={handleAddNewYear}>
                  <label htmlFor="admin-new-year">
                    Tambah tahun baru (2020-2100)
                    <div className="admin-inline-form">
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
                      <button className="admin-secondary-btn" type="submit">
                        + Buat Tahun Baru
                      </button>
                    </div>
                  </label>
                </form>
              </section>

              <section className="panel admin-panel admin-period-panel">
                <div className="admin-period-panel-head">
                  <span
                    className="admin-kpi-icon admin-kpi-icon-green"
                    aria-hidden="true"
                  >
                    <Icon name="clock" size={18} />
                  </span>
                  <div>
                    <h2>Periode Default Beranda Staf</h2>
                    <p>
                      Aktif saat ini:{" "}
                      <strong>
                        Triwulan {data.quarter} · {data.year}
                      </strong>
                      .
                    </p>
                  </div>
                </div>
                <form
                  className="admin-year-form"
                  onSubmit={handleSaveActivePeriod}
                >
                  <div className="admin-filters">
                    <label htmlFor="admin-default-year">
                      Tahun beranda staf
                      <select
                        id="admin-default-year"
                        name="activeYearInput"
                        value={activeYearInput}
                        onChange={(e) => setActiveYearInput(e.target.value)}
                      >
                        {allYears.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label htmlFor="admin-default-quarter">
                      Triwulan beranda staf
                      <select
                        id="admin-default-quarter"
                        name="activeQuarterInput"
                        value={activeQuarterInput}
                        onChange={(e) => setActiveQuarterInput(e.target.value)}
                      >
                        {["I", "II", "III", "IV"].map((q) => (
                          <option key={q} value={q}>
                            Triwulan {q}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <p className="admin-hint">
                    Status periode pilihan:{" "}
                    <strong>
                      {formatPeriodStatusTag(staffTargetPeriodState.status)}
                    </strong>
                    .
                  </p>
                  <div className="admin-period-form-actions">
                    <button className="admin-primary" type="submit">
                      Terapkan ke Beranda Staf
                    </button>
                  </div>
                </form>
              </section>
            </div>

            <div className="admin-period-section-head">
              <div>
                <h2>Jadwal Periode Tahun {periodYear}</h2>
                <p>Atur akses pengisian dan rentang tanggal tiap periode.</p>
              </div>
            </div>

            <div className="admin-access-callout" role="note">
              <span className="admin-access-callout-icon" aria-hidden="true">
                <Icon name="help" size={17} />
              </span>
              <div>
                <strong>Kontrol akses pengisian</strong>
                <p>
                  Staf hanya dapat mengisi laporan pada periode yang berstatus
                  Dibuka dan sebelum tenggat berakhir.
                </p>
              </div>
            </div>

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
                      Selamat datang, Administrator PRP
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
                    onClick={handleDownloadMonitoringCsv}
                  >
                    <Icon name="download" size={15} />
                    <span>Unduh Ringkasan (CSV)</span>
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
                      {Math.round(dashboardCoverage.percent)}% unit telah
                      melapor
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
                      <span>Menunggu tinjauan SK & TW</span>
                      <Icon name="arrow" size={13} />
                    </button>
                  </article>

                  <article className="panel admin-dash-kpi-card">
                    <div className="admin-dash-kpi-head">
                      <span className="admin-kpi-label">
                        Dokumen Sudah Sesuai
                      </span>
                      <span className="admin-kpi-icon admin-kpi-icon-green">
                        <Icon name="check" size={17} />
                      </span>
                    </div>
                    <strong className="admin-dash-kpi-value is-green">
                      {approvedYearDocs.length}
                    </strong>
                    <small className="admin-dash-kpi-note is-green">
                      {approvedYearPct}% dari total kiriman
                    </small>
                  </article>

                  <article className="panel admin-dash-kpi-card">
                    <div className="admin-dash-kpi-head">
                      <span className="admin-kpi-label">
                        Revisi & Tertunggak
                      </span>
                      <span className="admin-kpi-icon admin-kpi-icon-red">
                        <Icon name="alert" size={17} />
                      </span>
                    </div>
                    <strong className="admin-dash-kpi-value is-red">
                      {revisionYearDocs.length + activeCarryOverCount}
                    </strong>
                    <small className="admin-dash-kpi-note">
                      {revisionYearDocs.length} revisi · {activeCarryOverCount}{" "}
                      carry-over aktif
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

                <div className="admin-insight-grid">
                  <section className="panel admin-panel admin-trend">
                    <div className="admin-section-heading">
                      <div>
                        <h2 className="admin-card-title">
                          Tren Cakupan Pelaporan {monitoringYear}
                        </h2>
                        <p className="admin-card-subtitle">
                          Persentase unit yang telah mengirim laporan per
                          triwulan.
                        </p>
                      </div>
                      <span
                        className={`admin-trend-change ${trendDelta < 0 ? "is-negative" : "is-positive"}`}
                      >
                        {`${trendDelta >= 0 ? "+" : "-"}${Math.abs(trendDelta)} poin persentase`}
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
                          Kiriman terbaru dari unit pelapor.
                        </p>
                      </div>
                      {onSelectMenu && (
                        <button
                          type="button"
                          className="admin-link-action"
                          onClick={() => onSelectMenu("Arsip dan Rekapitulasi")}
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
                          const periodShort =
                            record.type === "Sasaran Kinerja"
                              ? "Tahunan"
                              : record.period.split("·")[0]?.trim() ||
                                record.period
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
                        <strong>{queue.length}</strong>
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
                        Sudah Sesuai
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
                          aria-label="Tampilan arsip dokumen"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={archiveView === "evidence"}
                            className={
                              archiveView === "evidence" ? "active" : ""
                            }
                            onClick={() => setArchiveView("evidence")}
                          >
                            Arsip Eviden Triwulan ({verifiedEvidenceEntries.length})
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={archiveView === "documents"}
                            className={
                              archiveView === "documents" ? "active" : ""
                            }
                            onClick={() => setArchiveView("documents")}
                          >
                            Daftar Dokumen ({queue.length})
                          </button>
                        </div>
                        {archiveView === "evidence" ? (
                          <div className="admin-batch-bar">
                            <span className="admin-batch-count">
                              Otomatis dari Laporan Triwulan berstatus Sudah Sesuai
                            </span>
                            <button
                              type="button"
                              className="secondary-button"
                              disabled={verifiedEvidenceEntries.length === 0}
                              onClick={() =>
                                notify(
                                  exportVerifiedEvidenceCsv(
                                    verifiedEvidenceEntries,
                                    year,
                                    effectiveQuarter,
                                  ),
                                )
                              }
                            >
                              <Icon name="download" size={14} />
                              <span>Unduh Eviden (.csv)</span>
                            </button>
                          </div>
                        ) : (
                          <div className="admin-archive-subtabs-wrap">
                            <div
                              className="history-tabs is-sub-tabs"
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
                            {selectedArchiveRecords.length > 0 && (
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
                                  Unduh Terpilih (CSV)
                                </button>
                              </div>
                            )}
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
                            aria-label="Cari dokumen, kode, program, atau tautan eviden"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder={
                              archiveView === "evidence"
                                ? "Cari kode LTW, unit, program kerja, atau tautan eviden..."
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

                  {isArchivePage && archiveView === "evidence" ? (
                    <div className="admin-table-wrap">
                      <table className="admin-evidence-archive-table">
                        <thead>
                          <tr>
                            <th>KODE &amp; PERIODE</th>
                            <th>UNIT PELAPOR</th>
                            <th>PROGRAM KERJA &amp; SASARAN</th>
                            <th>CAPAIAN</th>
                            <th>TAUTAN EVIDEN</th>
                            <th>STATUS</th>
                            <th>AKSI</th>
                          </tr>
                        </thead>
                        <tbody>
                          {verifiedEvidenceEntries.length > 0 ? (
                            verifiedEvidenceEntries.map((ev) => {
                              const parentRec = submittedRecords.find(
                                (rec) => rec.id === ev.recordId,
                              )
                              return (
                                <tr key={ev.id}>
                                  <td>
                                    <div className="admin-doc-summary">
                                      <strong>{ev.period}</strong>
                                      <span className="admin-doc-id-pill">
                                        {ev.documentCode}
                                      </span>
                                    </div>
                                  </td>
                                  <td>
                                    <strong className="admin-unit-main">
                                      {ev.subUnit}
                                    </strong>
                                    <small className="admin-unit-parent">
                                      {ev.parentUnit}
                                    </small>
                                  </td>
                                  <td>
                                    <div className="admin-ev-program-cell">
                                      <strong>{ev.program}</strong>
                                      <span>{ev.target}</span>
                                    </div>
                                  </td>
                                  <td>
                                    <strong className="admin-program-count">
                                      {ev.percentage}
                                    </strong>
                                  </td>
                                  <td>
                                    <a
                                      href={ev.evidenceUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="grid-evidence-link"
                                    >
                                      <span>{ev.providerLabel}</span>
                                      <span aria-hidden="true">↗</span>
                                    </a>
                                  </td>
                                  <td>
                                    <span className="status-chip disetujui">
                                      {ev.statusLabel}
                                    </span>
                                  </td>
                                  <td>
                                    <div className="admin-row-icon-actions">
                                      {parentRec && (
                                        <>
                                          <button
                                            type="button"
                                            className="admin-row-icon-btn"
                                            title="Lihat Dokumen"
                                            aria-label={`Lihat dokumen ${ev.documentCode}`}
                                            onClick={() =>
                                              setDetailRecord(parentRec)
                                            }
                                          >
                                            <Icon name="eye" size={16} />
                                          </button>
                                          <button
                                            type="button"
                                            className="admin-row-icon-btn"
                                            title="Pratinjau & Cetak PDF"
                                            aria-label={`Pratinjau cetak PDF ${ev.documentCode}`}
                                            onClick={() => setPreview(parentRec)}
                                          >
                                            <Icon name="printer" size={16} />
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )
                            })
                          ) : (
                            <tr className="admin-empty-row">
                              <td colSpan={7} className="admin-empty-cell">
                                <div
                                  className="empty-history is-archive-empty"
                                  role="status"
                                >
                                  <strong>
                                    Belum ada berkas eviden berstatus Sudah Sesuai
                                  </strong>
                                  <span>
                                    Tautan eviden akan terkumpul otomatis dari
                                    setiap Laporan Triwulan yang disahkan
                                    berstatus Sudah Sesuai oleh Admin.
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
                            const programCount = !isArchivePage
                              ? getReviewPrograms(r).length
                              : 0
                            const archiveYear =
                              r.period.match(/\b(\d{4})\b/)?.[1] ?? ""
                            const archivePeriodHeading =
                              r.type === "Sasaran Kinerja" && archiveYear
                                ? `Tahunan ${archiveYear}`
                                : r.period
                            const displayDocCode = formatDisplayDocumentCode(r)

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
                                  <small className="admin-unit-parent">
                                    {org && org.parentUnit !== org.subUnit
                                      ? org.parentUnit
                                      : unitLabel}
                                  </small>
                                </td>
                                {!isArchivePage && (
                                  <td>
                                    <strong className="admin-program-count">
                                      {programCount} program kerja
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
                                  <span
                                    className={`status-chip ${r.status.toLowerCase()}`}
                                  >
                                    {formatStatusLabel(r.status)}
                                  </span>
                                </td>
                                <td>
                                  <div className="admin-row-icon-actions">
                                    {isArchivePage ? (
                                      <button
                                        type="button"
                                        className="admin-row-icon-btn"
                                        title="Unduh Excel (.xlsx)"
                                        aria-label={`Unduh Excel ${r.title} (${displayDocCode})`}
                                        onClick={() =>
                                          notify(exportRecordExcel(r))
                                        }
                                      >
                                        <Icon name="download" size={16} />
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        className="admin-row-icon-btn"
                                        title="Periksa & Validasi Dokumen"
                                        aria-label={`Periksa ${r.title} (${displayDocCode})`}
                                        onClick={() => setDetailRecord(r)}
                                      >
                                        <Icon name="eye" size={16} />
                                      </button>
                                    )}
                                    {r.status === "Disetujui" && (
                                      <button
                                        type="button"
                                        className="admin-row-icon-btn is-undo-btn"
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
                                      {isVerifySasaran
                                        ? "Belum ada dokumen Sasaran Kinerja masuk"
                                        : "Belum ada dokumen Laporan Triwulan masuk"}
                                    </strong>
                                    <span>
                                      Ubah pilihan filter di atas atau tunggu
                                      kiriman dari unit pelapor.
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
                    Boolean(options?.isLink) && /^https?:\/\/\S+$/i.test(trimmedVal)
                  const goalCode = options?.isStrategicGoal
                    ? resolveGoalCode(goalCodeMap, undefined, trimmedVal)
                    : ""
                  return (
                    <div
                      className={`admin-review-cell is-readonly${
                        options?.centerText ? " is-centered" : ""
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
                          {selected.status === "Disetujui" ? "Sudah Sesuai" : "-"}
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
                  const displayRows = getTriwulanDisplayRows(selected)
                  const spans = computeTableMergeSpans(displayRows)
                  const docYear =
                    selected.period.match(/\b(\d{4})\b/)?.[1] ?? data.year
                  return (
                    <div className="admin-review-table-wrap target-table-wrap">
                      <table className="detail-triwulan-table admin-review-triwulan-table triwulan-grid-table">
                        <thead>
                          <tr>
                            <th
                              className="th-blue sticky-no"
                              style={{ width: "46px", textAlign: "center" }}
                            >
                              No
                            </th>
                            <th className="th-blue">Sasaran Strategis</th>
                            <th className="th-blue sticky-program">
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
                                    className="sticky-no admin-review-num-cell is-merged-cell"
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
                                    className="sticky-program is-merged-cell"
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
                                  {renderReadonlyValue(sas.notes)}
                                  {canEditReview ? (
                                    <select
                                      id={`admin-late-status-${sas.id || row.rowNumber}`}
                                      name={`lateStatus[${sas.id || row.rowNumber}]`}
                                      className="admin-late-status-select"
                                      aria-label={`Status keterlambatan baris ${row.rowNumber}`}
                                      value={currentLateStatus}
                                      onChange={(e) =>
                                        setLateOverrides((prev) => ({
                                          ...prev,
                                          [sas.id]:
                                            e.target.value as LateStatus,
                                        }))
                                      }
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
                                    </select>
                                  ) : (
                                    currentLateStatus !== "Tepat Waktu" && (
                                      <span
                                        className={
                                          currentLateStatus === "Terlambat"
                                            ? "late-badge is-overdue"
                                            : "late-badge is-late-done"
                                        }
                                      >
                                        {currentLateStatus}
                                      </span>
                                    )
                                  )}
                                </td>
                                <td style={{ overflowWrap: "anywhere" }}>
                                  {renderReadonlyValue(sas.evidence, {
                                    isLink: true,
                                  })}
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
                          onClick={backFromReview}
                        >
                          <Icon name="arrowLeft" size={19} />
                        </button>
                        <div className="admin-review-head-copy">
                          <strong>{selected.title}</strong>
                          <span>
                            {formatDisplayDocumentCode(selected)} ·{" "}
                            {selected.period} ·{" "}
                            {formatStatusLabel(selected.status)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="admin-review-close"
                          aria-label="Tutup pemeriksaan"
                          title="Tutup pemeriksaan"
                          onClick={closeReview}
                        >
                          ✕
                        </button>
                      </header>

                      <div className="admin-review-table-toolbar">
                        <p>
                          {canEditReview
                            ? "Mode pemeriksaan baca-saja. Klik tombol Beri Catatan di ujung kanan setiap baris kegiatan untuk menulis catatan revisi, atau validasi dokumen menjadi Sudah Sesuai."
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
                            <button
                              type="button"
                              className="admin-review-revision"
                              onClick={() => decide("Revisi")}
                            >
                              Kirim Revisi ({revisionNoteCount})
                            </button>
                            <button
                              type="button"
                              className="admin-review-approve"
                              onClick={() => decide("Disetujui")}
                            >
                              <Icon name="check" size={16} />
                              <span>Validasi (Sudah Sesuai)</span>
                            </button>
                          </div>
                        ) : selected.status === "Disetujui" ? (
                          <div className="admin-review-footer-actions">
                            <button
                              type="button"
                              className="admin-undo-validation-btn"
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
              <strong>Sudah Sesuai</strong> menjadi <strong>Revisi</strong>{" "}
              sehingga unit dapat memperbaiki data dan mengirim ulang untuk
              diverifikasi kembali.
            </p>
            <label className="modal-form-field" htmlFor="admin-undo-reason">
              <span>Alasan pembatalan validasi (opsional)</span>
              <textarea
                id="admin-undo-reason"
                name="undoReason"
                rows={3}
                placeholder="Contoh: Ditemukan kekeliruan tautan eviden atau capaian persen belum sesuai bukti."
                value={undoReason}
                onChange={(e) => setUndoReason(e.target.value)}
              />
            </label>
            <footer className="admin-undo-actions">
              <button
                type="button"
                className="secondary-button"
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
                onClick={handleCommitUndoValidation}
              >
                <Icon name="rotateCcw" size={15} />
                <span>Ya, Batalkan Validasi</span>
              </button>
            </footer>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup dialog batal validasi"
            onClick={() => {
              setUndoTarget(null)
              setUndoReason("")
            }}
          />
        </div>
      )}
    </>
  )
}

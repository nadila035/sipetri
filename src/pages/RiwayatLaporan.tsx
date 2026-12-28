import { useEffect, useMemo, useRef, useState } from "react"
import { useDialog } from "../utils/useDialog"
import { pushWorkspaceUrl } from "../utils/routes"
import {
  confirmNavigation,
  useConfirmableUnsavedChanges,
} from "../utils/useUnsavedChanges"
import { collectReportingYears, useReporting } from "../ReportingContext"
import { Icon } from "../components/Icon"
import {
  formatUnitHierarchyDisplay,
  UnitIdentityMeta,
} from "../components/LockedUnitIdentityCard"
import { DetailModal } from "../components/DetailModal"
import { PrintPreviewModal } from "../components/PrintPreviewModal"
import {
  SubmitConfirmModal,
  type SubmitConfirmInfo,
} from "../components/SubmitConfirmModal"
import {
  SubmitSuccessModal,
  type SubmitSuccessInfo,
} from "../components/SubmitSuccessModal"
import type { HistoryRecord, HistoryStatus, HistoryType, NotifyFn } from "../types"
import { exportRecordExcel } from "../utils/exportExcel"
import {
  collectEvidenceArchiveByStatus,
  exportVerifiedEvidenceCsv,
  summarizeEvidenceArchiveCounts,
  summarizeEvidenceCountsByStatus,
  type EvidenceStatusFilter,
} from "../utils/archive"
import {
  EvidencePreviewModal,
  type EvidencePreviewTarget,
} from "../components/EvidencePreviewModal"
import { recordMatchesUnitCode } from "../utils/annualSources"
import { formatDisplayDocumentCode } from "../utils/format"
import { formatUpdatedAtLabel } from "../utils/drafts"
import { reviseRecord, validateRevisionEdits } from "../utils/revision"
import {
  canEditRecordForSession,
  filterRecordsForSession,
  filterVisibleRecordsForSession,
  getSessionLockedOrganization,
  recordBelongsToMonitoredChild,
} from "../utils/auth"
import {
  getGroupedMonitoredUnitOptions,
  getOrganizationNode,
  matchesScopedUnitFilter,
} from "../utils/organizations"
import { useAuth } from "../AuthContext"
import {
  appendNotifications,
  createAppNotification,
  formatRecordUnitLabel,
  markNotificationsActedForRecord,
} from "../utils/notifications"
import {
  describePeriodLockReason,
  formatStatusLabel,
  getPeriodState,
  resolveRecordPeriodKey,
} from "../utils/workflow"

export const initialHistory: HistoryRecord[] = []

type RiwayatLaporanProps = {
  notify: NotifyFn
  onContinueDraft: (record: HistoryRecord) => void
  onOpenMenu?: (label: string) => void
  onOpenHelp?: () => void
  initialStatus?: "Semua" | HistoryStatus
  initialScope?: "all" | "own" | "children"
  openRecordRequest?: { id: string; seq: number; revise?: boolean } | null
  unitFilterRequest?: { unit: string; seq: number } | null
}

function historyPeriod(period: string) {
  return {
    label: period.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[0] ?? "Tahunan",
    year: period.match(/\b\d{4}\b/)?.[0] ?? "-",
  }
}

export function RiwayatLaporan({
  notify,
  onContinueDraft,
  onOpenMenu: _onOpenMenu,
  onOpenHelp,
  initialStatus = "Semua",
  initialScope = "all",
  openRecordRequest,
  unitFilterRequest,
}: RiwayatLaporanProps) {
  const {
    data,
    saveStateNow,
    refreshFromServer,
    initialStateLoaded,
    directoryVersion,
    nowMs,
  } = useReporting()
  const { session } = useAuth()
  const isPimpinan = session?.role === "pimpinan"
  const ownRecords = filterRecordsForSession(data.records, session)
  const visibleRecords = filterVisibleRecordsForSession(data.records, session)
  const childRecords = isPimpinan
    ? visibleRecords.filter((record) =>
      recordBelongsToMonitoredChild(record, session),
    )
    : []
  const monitoredUnits = session?.monitoredSubUnits ?? []
  const hasMonitoredUnits = isPimpinan && monitoredUnits.length > 0
  const canonicalOwnSubUnit =
    getOrganizationNode(session?.subUnit ?? "")?.id ?? session?.subUnit ?? ""
  const monitoredGroups = useMemo(
    () =>
      hasMonitoredUnits
        ? getGroupedMonitoredUnitOptions(canonicalOwnSubUnit, monitoredUnits)
        : [],
    [hasMonitoredUnits, canonicalOwnSubUnit, monitoredUnits, directoryVersion],
  )
  const useMonitoredOptgroup =
    monitoredGroups.length > 1 ||
    (monitoredGroups.length === 1 &&
      monitoredGroups[0].label !== canonicalOwnSubUnit)
  const [scope, setScope] = useState<"all" | "own" | "children">(initialScope)
  const [childUnitFilter, setChildUnitFilter] = useState("")
  const [tab, setTab] = useState<
    "Semua" | HistoryType | "Arsip Eviden"
  >("Semua")
  const [status, setStatus] = useState<"Semua" | HistoryStatus>(initialStatus)
  const [yearFilter, setYearFilter] = useState(data.year)
  const [evidenceStatusFilter, setEvidenceStatusFilter] =
    useState<EvidenceStatusFilter>("all")
  const [query, setQuery] = useState("")
  const yearOptions = collectReportingYears(data)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = useMemo(
    () => (selectedId ? data.records.find((r) => r.id === selectedId) ?? null : null),
    [selectedId, data.records],
  )
  const setSelected = (rec: HistoryRecord | null) => setSelectedId(rec?.id ?? null)
  const yearInitializedRef = useRef(false)
  useEffect(() => {
    if (!initialStateLoaded) return
    if (!yearInitializedRef.current) {
      yearInitializedRef.current = true
      if (!yearFilter || !yearOptions.includes(yearFilter)) {
        setYearFilter(data.year)
      }
      return
    }
    if (yearFilter && !yearOptions.includes(yearFilter)) {
      setYearFilter(data.year)
    }
  }, [initialStateLoaded, yearFilter, yearOptions, data.year])
  useEffect(() => {
    if (!initialStateLoaded || !isPimpinan || !childUnitFilter) return
    const validValues = new Set<string>([
      ...(canonicalOwnSubUnit ? [`unit:${canonicalOwnSubUnit}`] : []),
      ...monitoredGroups.flatMap((g) => g.options.map((o) => o.value)),
    ])
    if (!validValues.has(childUnitFilter)) {
      setChildUnitFilter("")
    }
  }, [initialStateLoaded, isPimpinan, childUnitFilter, canonicalOwnSubUnit, monitoredGroups])
  const [printPreview, setPrintPreview] = useState<HistoryRecord | null>(null)
  const [evidencePreview, setEvidencePreview] =
    useState<EvidencePreviewTarget | null>(null)
  const [confirmInfo, setConfirmInfo] = useState<SubmitConfirmInfo | null>(null)
  const [successInfo, setSuccessInfo] = useState<SubmitSuccessInfo | null>(null)
  const [editing, setEditing] = useState(false)
  const [edits, setEdits] = useState<Record<number, string>>({})
  const [revisionError, setRevisionError] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)

  const scopedRecords = !hasMonitoredUnits
    ? ownRecords
    : scope === "own"
      ? ownRecords
      : scope === "children"
        ? childRecords
        : visibleRecords

  const selectedPeriodKey = selected ? resolveRecordPeriodKey(selected) : null
  const selectedPeriod = selectedPeriodKey
    ? data.periods[selectedPeriodKey]
    : undefined
  const selectedPeriodState = selectedPeriodKey
    ? getPeriodState(selectedPeriod, nowMs)
    : null
  const isValidationCancelledRevision = Boolean(
    selected &&
      selected.status === "Revisi" &&
      selected.reviews?.length &&
      selected.reviews[selected.reviews.length - 1]?.actor?.includes(
        "Batal Validasi",
      ),
  )
  const revisionLocked = Boolean(
    editing &&
      !isValidationCancelledRevision &&
      selectedPeriodState &&
      !selectedPeriodState.canSubmit,
  )
  const revisionLockReason = revisionLocked
    ? `${describePeriodLockReason(selectedPeriod, "Periode dokumen ini", nowMs)} Perpanjangan waktu atau pembukaan periode dari Admin diperlukan sebelum perbaikan dapat dikirim ulang.`
    : ""
  const hasRevisionEdits = Boolean(
    editing &&
    !revisionLocked &&
    selected &&
    selected.items.some(
      (item, index) => (edits[index] ?? item.value) !== item.value,
    ),
  )
  useConfirmableUnsavedChanges(
    hasRevisionEdits,
    "Ada perubahan revisi yang belum dikirim. Tetap keluar dari halaman ini?",
  )

  const filtered = scopedRecords.filter(
    (record) =>
      (tab === "Semua" || tab === "Arsip Eviden" || record.type === tab) &&
      (status === "Semua" || record.status === status) &&
      (!yearFilter || record.period.includes(yearFilter)) &&
      (!childUnitFilter ||
        scope === "own" ||
        matchesScopedUnitFilter(
          record.subUnit || record.unit,
          childUnitFilter,
          record.parentUnit,
        )) &&
      `${record.title} ${record.id} ${formatDisplayDocumentCode(record)} ${record.unit} ${record.subUnit ?? ""} ${record.parentUnit ?? ""}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  )

  const yearScopedRecords = useMemo(
    () =>
      yearFilter
        ? scopedRecords.filter((r) => r.period.includes(yearFilter))
        : scopedRecords,
    [scopedRecords, yearFilter],
  )

  const unitScopedEvidenceRecords = useMemo(
    () =>
      scopedRecords.filter(
        (r) =>
          !childUnitFilter ||
          scope === "own" ||
          matchesScopedUnitFilter(
            r.subUnit || r.unit,
            childUnitFilter,
            r.parentUnit,
          ),
      ),
    [scopedRecords, childUnitFilter, scope],
  )

  const evidenceStatusCounts = useMemo(
    () =>
      summarizeEvidenceCountsByStatus(unitScopedEvidenceRecords, {
        year: yearFilter,
        query,
      }),
    [unitScopedEvidenceRecords, yearFilter, query],
  )

  const verifiedEvidenceList = useMemo(
    () =>
      collectEvidenceArchiveByStatus(unitScopedEvidenceRecords, {
        year: yearFilter,
        query,
        status: evidenceStatusFilter,
      }),
    [unitScopedEvidenceRecords, yearFilter, query, evidenceStatusFilter],
  )
  const evidenceCounts = useMemo(
    () => summarizeEvidenceArchiveCounts(verifiedEvidenceList),
    [verifiedEvidenceList],
  )

  const openDetail = (record: HistoryRecord, revise = false) => {
    const canEdit = canEditRecordForSession(record, session)
    setSelected(record)
    setEditing(Boolean(revise && canEdit))
    setRevisionError("")
    setEdits(
      Object.fromEntries(
        record.items.map((item, index) => [index, item.value]),
      ),
    )
  }

  const [lastRecordSeq, setLastRecordSeq] = useState(0)
  const [lastUnitSeq, setLastUnitSeq] = useState(0)
  const [pendingConfirmAction, setPendingConfirmAction] = useState<
    | { kind: "deleteDraft"; record: HistoryRecord }
    | { kind: "closeRevision" }
    | { kind: "cancelRevision" }
    | null
  >(null)

  useDialog(
    Boolean(pendingConfirmAction),
    () => {
      if (!submitting) setPendingConfirmAction(null)
    },
    ".riwayat-confirm-overlay",
  )

  useEffect(() => {
    if (!unitFilterRequest || unitFilterRequest.seq === lastUnitSeq) return
    setLastUnitSeq(unitFilterRequest.seq)
    if (isPimpinan) {
      const rawUnit = unitFilterRequest.unit.trim()
      const validValues = new Set<string>([
        ...(canonicalOwnSubUnit ? [`unit:${canonicalOwnSubUnit}`] : []),
        ...monitoredGroups.flatMap((g) => g.options.map((o) => o.value)),
      ])
      const resolved = validValues.has(rawUnit)
        ? rawUnit
        : validValues.has(`unit:${rawUnit}`)
          ? `unit:${rawUnit}`
          : validValues.has(`scope:${rawUnit}`)
            ? `scope:${rawUnit}`
            : ""
      setScope(resolved === `unit:${canonicalOwnSubUnit}` ? "all" : "children")
      setChildUnitFilter(resolved)
      setTab("Semua")
      setStatus("Semua")
    }
  }, [unitFilterRequest, lastUnitSeq, isPimpinan, canonicalOwnSubUnit, monitoredGroups])

  useEffect(() => {
    if (!initialStateLoaded) return
    if (!openRecordRequest || openRecordRequest.seq === lastRecordSeq) return
    setLastRecordSeq(openRecordRequest.seq)
    const target = visibleRecords.find((item) => item.id === openRecordRequest.id)
    if (target) {
      openDetail(
        target,
        Boolean(
          openRecordRequest.revise &&
          target.status === "Revisi" &&
          canEditRecordForSession(target, session),
        ),
      )
      return
    }
    const existsInAll = data.records.some((r) => r.id === openRecordRequest.id)
    if (session) {
      pushWorkspaceUrl("Riwayat", session.role, { docId: null, replace: true })
    }
    notify(
      existsInAll
        ? "Akses ditolak: Anda tidak memiliki izin untuk membuka dokumen milik unit lain."
        : `Dokumen "${openRecordRequest.id}" tidak ditemukan atau telah dihapus.`,
      "error",
    )
  }, [openRecordRequest, lastRecordSeq, visibleRecords, data.records, session, notify, initialStateLoaded])

  useEffect(() => {
    if (editing && (!selected || selected.status !== "Revisi")) {
      setEditing(false)
      setConfirmInfo(null)
    }
  }, [editing, selected])

  const exportExcel = (record: HistoryRecord) => {
    notify(exportRecordExcel(record, { periods: data.periods, nowMs }))
  }

  const requestSaveRevision = () => {
    if (!selected) return
    if (!canEditRecordForSession(selected, session)) return
    if (selected.status !== "Revisi") return
    if (revisionLocked) {
      const msg =
        revisionLockReason ||
        "Periode pengumpulan sedang terkunci. Hubungi Admin untuk perpanjangan waktu."
      setRevisionError(msg)
      return notify(msg, "error")
    }
    const validationError = validateRevisionEdits(
      selected,
      edits,
      data.strategicGoals ?? [],
    )
    if (validationError) {
      setRevisionError(validationError)
      return notify(validationError, "error")
    }
    setRevisionError("")
    setConfirmInfo({
      title: "Konfirmasi Kirim Perbaikan",
      description:
        "Periksa kembali perubahan revisi Anda. Setelah dikirim ulang, dokumen akan masuk kembali ke antrean verifikasi Admin.",
      documentTitle: selected.title,
      period: selected.period,
      unit: selected.unit,
      cancelLabel: "Cek Kembali",
      confirmLabel: "Ya, Kirim Perbaikan",
    })
  }

  const commitSaveRevision = async () => {
    if (submittingRef.current) return
    if (
      !selected ||
      !canEditRecordForSession(selected, session) ||
      selected.status !== "Revisi" ||
      revisionLocked
    ) {
      setConfirmInfo(null)
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    try {
      const targetRecord = selected
      const nowDate = new Date()
      const nowIso = nowDate.toISOString()
      let applied = false
      let blockError = ""
      let updatedSnapshot: HistoryRecord | null = null
      const saved = await saveStateNow(
        (current) => {
          applied = false
          blockError = ""
          updatedSnapshot = null
          const liveTarget = current.records.find(
            (item) => item.id === targetRecord.id,
          )
          if (!liveTarget || liveTarget.status !== "Revisi") {
            return current
          }
          const livePeriodKey = resolveRecordPeriodKey(liveTarget)
          const livePeriod = livePeriodKey
            ? current.periods[livePeriodKey]
            : undefined
          const livePeriodState = livePeriodKey
            ? getPeriodState(livePeriod, nowDate.getTime())
            : null
          const liveIsCancelledValidation = Boolean(
            liveTarget.reviews?.length &&
              liveTarget.reviews[liveTarget.reviews.length - 1]?.actor?.includes(
                "Batal Validasi",
              ),
          )
          if (
            livePeriodState &&
            !livePeriodState.canSubmit &&
            !liveIsCancelledValidation
          ) {
            blockError = `${describePeriodLockReason(livePeriod, "Periode dokumen ini", nowDate.getTime())} Perpanjangan waktu dari Admin diperlukan sebelum perbaikan dapat dikirim ulang.`
            return current
          }
          const liveValidationError = validateRevisionEdits(
            liveTarget,
            edits,
            current.strategicGoals ?? [],
          )
          if (liveValidationError) {
            blockError = liveValidationError
            return current
          }
          const revised = reviseRecord(liveTarget, edits, session?.displayName, {
            periods: current.periods,
            nowMs: nowDate.getTime(),
          })
          const updated: HistoryRecord = {
            ...revised,
            updatedAt: nowIso,
            author: session?.displayName || revised.author,
          }
          const unitLabel = formatRecordUnitLabel(updated)
          const targetSubUnit = updated.subUnit || updated.unit
          const revisionRound = (updated.reviews ?? []).filter(
            (rev) => rev.action === "Revisi",
          ).length
          const adminNotif = createAppNotification({
            recipient: "admin",
            category: "revision_resubmitted",
            title: updated.title,
            message: `${unitLabel} · ${updated.period}${revisionRound > 0 ? ` · Putaran ke-${revisionRound}` : ""} siap diperiksa kembali.`,
            actor: `${updated.author || "Staf Unit"} (${unitLabel})`,
            targetMenu:
              updated.type === "Sasaran Kinerja"
                ? "Verifikasi Sasaran Kinerja"
                : "Verifikasi Laporan Triwulan",
            recordId: updated.id,
            unitLabel,
            periodLabel: updated.period,
          })
          updatedSnapshot = updated
          applied = true
          const droppedDrafts: Record<string, string> = {}
          const nextRecords = current.records
            .filter((item) => {
              const isCompanionDraft =
                item.status === "Draf" &&
                item.type === updated.type &&
                item.period === updated.period &&
                recordMatchesUnitCode(item, targetSubUnit)
              if (isCompanionDraft) {
                droppedDrafts[item.id] = nowIso
                return false
              }
              return true
            })
            .map((item) => (item.id === targetRecord.id ? updated : item))
          const nextDeleted = {
            ...(current.deletedRecordIds ?? {}),
            ...droppedDrafts,
          }
          delete nextDeleted[updated.id]
          let nextNotifs = markNotificationsActedForRecord(
            current.notifications,
            targetRecord.id,
            ["revision_requested", "validation_cancelled"],
            "staff",
            targetSubUnit,
          )
          if (updated.id !== targetRecord.id) {
            nextNotifs = markNotificationsActedForRecord(
              nextNotifs,
              updated.id,
              ["revision_requested", "validation_cancelled"],
              "staff",
              targetSubUnit,
            )
          }
          return {
            ...current,
            records: nextRecords,
            deletedRecordIds: nextDeleted,
            notifications: appendNotifications(nextNotifs, adminNotif),
          }
        },
        {
          action: "revision_resubmitted",
          entityType: "document",
          entityId: targetRecord.id,
          summary: `${formatRecordUnitLabel(targetRecord)} mengirim ulang perbaikan ${targetRecord.title} (${targetRecord.period}) ke antrean Admin.`,
        },
      )

      if (blockError || !saved.ok || !applied || !updatedSnapshot) {
        const msg = blockError
          ? blockError
          : !saved.ok
            ? saved.error ||
              "Gagal mengirim ulang perbaikan ke server. Periksa koneksi lalu coba lagi."
            : "Status dokumen sudah berubah di server (bukan lagi Revisi). Daftar telah disegarkan."
        setConfirmInfo(null)
        setRevisionError(msg)
        notify(msg, "error")
        if (!applied && !blockError && saved.ok) {
          setEditing(false)
          void refreshFromServer()
        }
        return
      }

      const finalDoc = updatedSnapshot as HistoryRecord
      setConfirmInfo(null)
      setSelected(null)
      setEditing(false)
      setSuccessInfo({
        title: "Perbaikan Revisi Berhasil Dikirim",
        subtitle:
          "Hasil perbaikan telah tersimpan di server dan masuk kembali ke antrean verifikasi Admin.",
        documentTitle: finalDoc.title,
        period: finalDoc.period,
        unit: finalDoc.unit,
        sentAt: nowDate.toLocaleString("id-ID", {
          timeZone: "Asia/Jakarta",
        }),
        statusLabel: "Menunggu Verifikasi",
      })
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const executeDeleteDraft = async (record: HistoryRecord) => {
    if (submittingRef.current) return false
    submittingRef.current = true
    setSubmitting(true)
    try {
      const nowIso = new Date().toISOString()
      let deletedDraft = false
      const saved = await saveStateNow(
        (current) => {
          deletedDraft = false
          const live = current.records.find((r) => r.id === record.id)
          if (!live || live.status !== "Draf") return current
          deletedDraft = true
          return {
            ...current,
            records: current.records.filter((r) => r.id !== record.id),
            deletedRecordIds: {
              ...(current.deletedRecordIds ?? {}),
              [record.id]: nowIso,
            },
          }
        },
        {
          action: "draft_deleted",
          entityType: "document",
          entityId: record.id,
          summary: `${session?.displayName || "Unit"} menghapus draf ${record.title} (${record.period}).`,
        },
      )
      if (!saved.ok) {
        notify(saved.error || "Gagal menghapus draf di server.", "error")
        return false
      }
      if (!deletedDraft) {
        notify(
          "Draf sudah tidak tersedia atau telah dikirim sebelumnya.",
          "info",
        )
        void refreshFromServer()
        return false
      }
      if (selected?.id === record.id) {
        setSelected(null)
      }
      notify(`Draf ${record.title} (${record.period}) berhasil dihapus.`)
      return true
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const handleDeleteDraft = (record: HistoryRecord) => {
    if (record.status !== "Draf" || !canEditRecordForSession(record, session)) {
      return
    }
    setPendingConfirmAction({ kind: "deleteDraft", record })
  }

  const counts = {
    Menunggu: yearScopedRecords.filter(
      (item) => item.status === "Menunggu" && !item.unsubmittedClosed,
    ).length,
    Disetujui: yearScopedRecords.filter(
      (item) => item.status === "Disetujui" && !item.unsubmittedClosed,
    ).length,
    Revisi: yearScopedRecords.filter(
      (item) => item.status === "Revisi" && !item.unsubmittedClosed,
    ).length,
    Draf: yearScopedRecords.filter((item) => item.status === "Draf").length,
  }
  const lockedOrg = getSessionLockedOrganization(session)
  const { primaryUnit, hierarchySubtitle } = formatUnitHierarchyDisplay(
    lockedOrg.unit,
    lockedOrg.subUnit,
    session,
  )

  return (
    <div className="history-page">
      <header className="unit-page-hero-card">
        <div className="unit-page-hero-top">
          <div className="unit-page-hero-title">
            <h1 className="report-title">Riwayat Dokumen & Verifikasi</h1>
          </div>
          <button
            type="button"
            className="history-help"
            onClick={() => {
              if (onOpenHelp) {
                onOpenHelp()
                return
              }
              notify(
                isPimpinan
                  ? "Dokumen unit naungan tampil dalam mode hanya lihat (draf lokal tetap privat sampai dikirim)."
                  : "Status diperbarui otomatis setelah proses verifikasi selesai.",
              )
            }}
          >
            <Icon name="help" size={16} /> Panduan Status
          </button>
        </div>
        <div className="unit-page-hero-meta">
          <div className="unit-page-meta-left">
            <UnitIdentityMeta
              unitLabel={primaryUnit}
              hierarchyLabel={hierarchySubtitle}
              session={session}
            />
          </div>
          <span className="unit-page-meta-right">
            {hasMonitoredUnits
              ? scope === "own"
                ? `Kelola draf & arsip resmi ${session?.subUnit}`
                : scope === "children"
                  ? `Mode hanya lihat arsip resmi ${monitoredUnits.length} unit naungan`
                  : `Kelola arsip ${session?.subUnit} & pantau ${monitoredUnits.length} unit naungan`
              : "Lanjutkan draf, pantau status laporan, dan unduh arsip resmi"}
          </span>
        </div>

        {hasMonitoredUnits && (
          <div
            className="unit-page-hero-scope leader-scope-bar"
            role="region"
            aria-label="Cakupan pantauan dokumen pimpinan"
          >
            <div className="leader-scope-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={scope === "all"}
                className={scope === "all" ? "is-active" : ""}
                onClick={() => setScope("all")}
              >
                Semua ({visibleRecords.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === "own"}
                className={scope === "own" ? "is-active" : ""}
                onClick={() => {
                  setScope("own")
                  setChildUnitFilter("")
                }}
              >
                Milik Saya · {session?.subUnit} ({ownRecords.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === "children"}
                className={scope === "children" ? "is-active" : ""}
                onClick={() => {
                  setScope("children")
                  if (childUnitFilter === `unit:${canonicalOwnSubUnit}`) {
                    setChildUnitFilter("")
                  }
                }}
              >
                Unit Naungan ({childRecords.length})
              </button>
            </div>
            {scope !== "own" && monitoredUnits.length > 0 && (
              <select
                id="riwayat-child-unit"
                aria-label="Filter unit naungan"
                value={childUnitFilter}
                onChange={(e) => setChildUnitFilter(e.target.value)}
              >
                <option value="">
                  {scope === "all"
                    ? `Semua Unit (${monitoredUnits.length + 1})`
                    : `Semua Unit Naungan (${monitoredUnits.length})`}
                </option>
                {scope === "all" && canonicalOwnSubUnit && (
                  <option value={`unit:${canonicalOwnSubUnit}`}>
                    {canonicalOwnSubUnit} (Milik Saya)
                  </option>
                )}
                {useMonitoredOptgroup
                  ? monitoredGroups.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.options.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
                  ))
                  : monitoredGroups.flatMap((group) =>
                    group.options.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    )),
                  )}
              </select>
            )}
          </div>
        )}
      </header>

      <div className="history-stats is-unit-strip">
        <div>
          <p>
            Total Dokumen
            <strong>{yearScopedRecords.length}</strong>
            <small>
              {counts.Draf > 0
                ? `Termasuk ${counts.Draf} draf aktif`
                : "Seluruh dokumen periode"}
            </small>
          </p>
        </div>
        <div>
          <p>
            Menunggu Verifikasi
            <strong className="stat-num-blue">{counts.Menunggu}</strong>
            <small>Antrean Admin</small>
          </p>
        </div>
        <div>
          <p>
            Sudah Dilaporkan
            <strong className="stat-num-green">{counts.Disetujui}</strong>
            <small className="stat-note-green">Arsip resmi terkunci</small>
          </p>
        </div>
        <div>
          <p>
            Perlu Revisi
            <strong className="stat-num-red">{counts.Revisi}</strong>
            <small>
              {counts.Revisi === 0
                ? "Tidak ada catatan revisi"
                : `${counts.Revisi} dokumen perlu perbaikan`}
            </small>
          </p>
        </div>
      </div>

      <section
        className={`history-panel${hasMonitoredUnits ? " is-pimpinan-history" : ""}`}
      >
        <div className="history-toolbar">
          {hasMonitoredUnits ? (
            <span className="late-toolbar-count">
              {tab === "Arsip Eviden" ? (
                <>
                  Menampilkan <strong>{evidenceCounts.summaryLabel}</strong>{" "}
                  {evidenceStatusFilter === "all"
                    ? "dari seluruh status"
                    : `berstatus ${formatStatusLabel(evidenceStatusFilter)}`}
                </>
              ) : (
                <>
                  Menampilkan <strong>{filtered.length}</strong> dari{" "}
                  {yearScopedRecords.length} dokumen
                </>
              )}
            </span>
          ) : (
            <div className="history-tabs">
              {(
                [
                  "Semua",
                  "Laporan Triwulan",
                  "Sasaran Kinerja",
                  "Arsip Eviden",
                ] as const
              ).map((item) => (
                <button
                  type="button"
                  className={tab === item ? "active" : ""}
                  key={item}
                  onClick={() => setTab(item)}
                >
                  {item === "Arsip Eviden"
                    ? `Arsip Eviden (${evidenceStatusCounts.total.summaryLabel})`
                    : item}
                </button>
              ))}
            </div>
          )}
          <div className="history-filters">
            <label htmlFor="riwayat-search">
              <Icon name="search" size={16} />
              <input
                id="riwayat-search"
                name="query"
                aria-label="Cari dokumen atau kode"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari dokumen atau kode..."
              />
            </label>
            {hasMonitoredUnits && (
              <select
                id="riwayat-doc-type"
                name="docTypeFilter"
                aria-label="Filter jenis dokumen"
                value={tab}
                onChange={(e) => setTab(e.target.value as typeof tab)}
              >
                <option value="Semua">Semua Jenis</option>
                <option value="Laporan Triwulan">Laporan Triwulan</option>
                <option value="Sasaran Kinerja">Sasaran Kinerja</option>
                <option value="Arsip Eviden">
                  Arsip Eviden ({evidenceStatusCounts.total.summaryLabel})
                </option>
              </select>
            )}
            <select
              id="riwayat-year"
              name="yearFilter"
              aria-label="Filter tahun"
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
            >
              <option value="">Semua Tahun</option>
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  Tahun {y}
                </option>
              ))}
            </select>
            {tab !== "Arsip Eviden" && (
              <select
                id="riwayat-status"
                name="statusFilter"
                aria-label="Filter status"
                value={status}
                onChange={(e) => setStatus(e.target.value as typeof status)}
              >
                <option value="Semua">Semua Status</option>
                <option value="Draf">Draf</option>
                <option value="Menunggu">Menunggu</option>
                <option value="Disetujui">Sudah Dilaporkan</option>
                <option value="Revisi">Revisi</option>
              </select>
            )}
          </div>
        </div>

        {tab === "Arsip Eviden" ? (
          <div className="riwayat-evidence-wrap">
            <div className="riwayat-evidence-bar">
              <div className="riwayat-evidence-status-summary">
                <div
                  className="history-tabs"
                  role="tablist"
                  aria-label="Filter status bukti eviden"
                >
                  {(
                    [
                      {
                        key: "all" as const,
                        label: `Semua (${evidenceStatusCounts.total.total})`,
                      },
                      {
                        key: "Disetujui" as const,
                        label: `Sudah Dilaporkan (${evidenceStatusCounts.approved.total})`,
                      },
                      {
                        key: "Menunggu" as const,
                        label: `Menunggu (${evidenceStatusCounts.waiting.total})`,
                      },
                      {
                        key: "Revisi" as const,
                        label: `Revisi (${evidenceStatusCounts.revision.total})`,
                      },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.key}
                      type="button"
                      role="tab"
                      aria-selected={evidenceStatusFilter === st.key}
                      className={evidenceStatusFilter === st.key ? "active" : ""}
                      onClick={() => setEvidenceStatusFilter(st.key)}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                className="secondary-button"
                disabled={verifiedEvidenceList.length === 0}
                onClick={() =>
                  notify(
                    exportVerifiedEvidenceCsv(verifiedEvidenceList, yearFilter),
                  )
                }
              >
                <Icon name="download" size={14} /> Unduh Eviden (.csv)
              </button>
            </div>
            {verifiedEvidenceList.length > 0 ? (
              <div className="admin-table-wrap">
                <table className="admin-evidence-archive-table">
                  <thead>
                    <tr>
                      <th>KODE &amp; PERIODE</th>
                      {isPimpinan && <th>UNIT</th>}
                      <th>PROGRAM KERJA &amp; SASARAN</th>
                      <th>CAPAIAN</th>
                      <th>BUKTI EVIDEN</th>
                      <th>STATUS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {verifiedEvidenceList.map((ev) => (
                      <tr key={ev.id}>
                        <td>
                          <div className="admin-doc-summary">
                            <strong>{ev.period}</strong>
                            <span className="admin-doc-id-pill">
                              {ev.documentCode}
                            </span>
                          </div>
                        </td>
                        {isPimpinan && (
                          <td>
                            <strong className="admin-unit-main">
                              {ev.subUnit}
                            </strong>
                          </td>
                        )}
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
                          <button
                            type="button"
                            className="grid-evidence-link"
                            onClick={() =>
                              setEvidencePreview({
                                title: ev.program,
                                subtitle: `${ev.subUnit} · ${ev.period} · ${ev.target}`,
                                url: ev.evidenceUrl,
                                attachment: ev.evidenceFile,
                              })
                            }
                          >
                            <Icon
                              name={ev.evidenceKind === "file" ? "file" : "download"}
                              size={13}
                            />
                            <span>
                              {ev.evidenceKind === "file" ? "Berkas: " : "Tautan: "}
                              {ev.providerLabel}
                            </span>
                          </button>
                        </td>
                        <td>
                          <span
                            className={`status-chip ${ev.recordStatus === "Disetujui" ? "disetujui" : ev.recordStatus === "Revisi" ? "revisi" : "menunggu"}`}
                          >
                            {ev.statusLabel}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-history" role="status">
                <strong>
                  {evidenceStatusFilter === "all"
                    ? "Belum ada berkas atau tautan eviden pada filter ini"
                    : `Belum ada eviden berstatus ${formatStatusLabel(evidenceStatusFilter)}`}
                </strong>
                <span>
                  {evidenceStatusFilter === "all"
                    ? "Tautan dan berkas eviden dari Laporan Triwulan yang dikirim (Menunggu, Revisi, maupun Sudah Dilaporkan) akan muncul di sini."
                    : `Tidak ditemukan eviden dengan status ${formatStatusLabel(evidenceStatusFilter)} untuk tahun dan kata kunci yang dipilih.`}
                </span>
              </div>
            )}
          </div>
        ) : (
        <>
        <div className="history-table-head">
          <span>DOKUMEN</span>
          {isPimpinan && <span>UNIT</span>}
          <span>PERIODE</span>
          <span>DIKIRIM</span>
          <span>STATUS</span>
          <span>AKSI</span>
        </div>
        <div className="history-list">
          {filtered.map((record) => {
            const canEdit = canEditRecordForSession(record, session)
            const isChildReadOnly = recordBelongsToMonitoredChild(
              record,
              session,
            )
            const updatedLabel =
              record.status === "Draf"
                ? formatUpdatedAtLabel(record.updatedAt)
                : null
            const displayCode = formatDisplayDocumentCode(record)
            const isStandardizedLtw =
              displayCode.startsWith("LTW-") ||
              displayCode.startsWith("DRAF-LTW-")
            return (
              <div
                className={`history-row${isChildReadOnly ? " is-monitored-child" : ""}`}
                key={record.id}
              >
                <div className="document-cell">
                  <span
                    className={
                      record.type === "Laporan Triwulan"
                        ? "doc-icon blue"
                        : "doc-icon violet"
                    }
                  >
                    <Icon
                      name={
                        record.type === "Laporan Triwulan" ? "report" : "target"
                      }
                      size={18}
                    />
                  </span>
                  <p>
                    <strong>{record.title}</strong>
                    <span>
                      {isPimpinan || isStandardizedLtw ? (
                        <>
                          {displayCode}
                          {!isPimpinan && updatedLabel
                            ? ` · Diperbarui ${updatedLabel}`
                            : ""}
                        </>
                      ) : (
                        <>
                          {displayCode} · {record.unit}
                          {record.parentUnit && record.parentUnit !== record.unit
                            ? ` (${record.parentUnit})`
                            : ""}
                          {updatedLabel ? ` · Diperbarui ${updatedLabel}` : ""}
                        </>
                      )}
                    </span>
                  </p>
                </div>
                {isPimpinan && (
                  <div className="history-unit-cell">
                    {isChildReadOnly ? (
                      (() => {
                        const childUnitCode = record.subUnit || record.unit
                        const childParent =
                          getOrganizationNode(childUnitCode)?.parentId ??
                          record.parentUnit
                        return (
                          <>
                            <div className="history-unit-child-line">
                              <strong>{childUnitCode}</strong>
                              <span
                                className="history-unit-view-badge"
                                title="Unit Naungan - Hanya Lihat"
                                aria-label="Hanya lihat"
                              >
                                <Icon name="eye" size={12} />
                              </span>
                            </div>
                            <span>
                              {childParent && childParent !== childUnitCode
                                ? `${childParent} · Hanya lihat`
                                : "Unit Naungan · Hanya lihat"}
                            </span>
                          </>
                        )
                      })()
                    ) : (
                      <>
                        <strong>{record.subUnit || record.unit}</strong>
                        <span>Milik Saya</span>
                      </>
                    )}
                  </div>
                )}
                <div className="period-cell">
                  <strong>{historyPeriod(record.period).label}</strong>
                  <span>{historyPeriod(record.period).year}</span>
                </div>
                <div className="sent-cell">
                  <span>{record.sentAt}</span>
                  {isPimpinan && updatedLabel && (
                    <small className="history-updated-sub">
                      Diperbarui {updatedLabel}
                    </small>
                  )}
                </div>
                <div>
                  <span
                    className={`status-chip ${record.unsubmittedClosed ? "revisi" : record.status.toLowerCase()}`}
                  >
                    {record.unsubmittedClosed
                      ? "Tidak Terlaporkan"
                      : formatStatusLabel(record.status)}
                  </span>
                </div>
                <div className="history-actions">
                  {canEdit && record.status === "Draf" ? (
                    <div className="history-draft-actions">
                      <button
                        type="button"
                        aria-label={`Lanjut Isi ${record.title}`}
                        onClick={() => {
                          if (!confirmNavigation()) return
                          onContinueDraft(record)
                        }}
                      >
                        Lanjut Isi
                      </button>
                      <button
                        type="button"
                        className="text-button is-danger-inline"
                        aria-label={`Hapus draf ${record.title}`}
                        onClick={() => void handleDeleteDraft(record)}
                      >
                        Hapus
                      </button>
                    </div>
                  ) : canEdit && record.status === "Revisi" ? (
                    <button
                      type="button"
                      className="revise-button"
                      onClick={() => openDetail(record, true)}
                    >
                      Perbaiki
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openDetail(record, false)}
                    >
                      Lihat Detail
                    </button>
                  )}
                </div>
              </div>
            )
          })}
          {!filtered.length && (
            <div className="empty-history" role="status">
              <span className="history-empty-icon" aria-hidden="true">
                <Icon
                  name={scopedRecords.length === 0 ? "history" : "search"}
                  size={18}
                />
              </span>
              {scopedRecords.length === 0 ? (
                isPimpinan && scope === "children" ? (
                  <>
                    <strong>Belum ada dokumen unit naungan masuk</strong>
                    <span>
                      Ubah pilihan tampilan atau tunggu kiriman dokumen resmi
                      dari unit naungan.
                    </span>
                  </>
                ) : tab === "Sasaran Kinerja" ? (
                  <>
                    <strong>
                      Belum ada dokumen Sasaran Kinerja tersimpan
                    </strong>
                    <span>
                      Dokumen Sasaran Kinerja unit akan tampil di sini setelah
                      dibuat atau dikirim.
                    </span>
                  </>
                ) : tab === "Laporan Triwulan" ? (
                  <>
                    <strong>
                      Belum ada dokumen Laporan Triwulan tersimpan
                    </strong>
                    <span>
                      Dokumen Laporan Triwulan unit akan tampil di sini setelah
                      dibuat atau dikirim.
                    </span>
                  </>
                ) : (
                  <>
                    <strong>
                      {isPimpinan && scope === "all"
                        ? "Belum ada dokumen riwayat masuk"
                        : "Belum ada dokumen riwayat tersimpan"}
                    </strong>
                    <span>
                      {isPimpinan && scope === "all"
                        ? "Dokumen milik sendiri dan kiriman resmi unit naungan akan tampil di sini."
                        : "Dokumen Sasaran Kinerja dan Laporan Triwulan yang dibuat akan tampil di sini."}
                    </span>
                  </>
                )
              ) : (
                <>
                  <strong>Dokumen tidak ditemukan sesuai filter</strong>
                  <span>
                    Ubah pilihan filter di atas atau atur ulang pencarian untuk
                    melihat riwayat dokumen.
                  </span>
                  <div className="history-empty-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        setTab("Semua")
                        setStatus("Semua")
                        setYearFilter("")
                        setChildUnitFilter("")
                        setQuery("")
                      }}
                    >
                      Reset Semua Filter
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
        </>
        )}
      </section>

      <DetailModal
        record={selected}
        editing={editing}
        edits={edits}
        revisionLocked={revisionLocked}
        revisionLockReason={revisionLockReason}
        revisionError={revisionError}
        onClose={() => {
          if (hasRevisionEdits) {
            setPendingConfirmAction({ kind: "closeRevision" })
            return
          }
          setSelected(null)
          setEditing(false)
          setRevisionError("")
          setEdits({})
        }}
        onCancelEditing={() => {
          if (hasRevisionEdits) {
            setPendingConfirmAction({ kind: "cancelRevision" })
            return
          }
          if (selected) {
            setEdits(
              Object.fromEntries(
                selected.items.map((item, index) => [index, item.value]),
              ),
            )
          }
          setRevisionError("")
          setEditing(false)
        }}
        onUpdateEdit={(index, value) => {
          if (revisionError) setRevisionError("")
          setEdits((current) => ({ ...current, [index]: value }))
        }}
        onSaveRevision={requestSaveRevision}
        onExportExcel={exportExcel}
        onPrintPreview={(rec) => setPrintPreview(rec)}
      />

      <PrintPreviewModal
        record={printPreview}
        onClose={() => setPrintPreview(null)}
      />
      <SubmitConfirmModal
        info={confirmInfo}
        busy={submitting}
        onCancel={() => {
          if (!submitting) setConfirmInfo(null)
        }}
        onConfirm={commitSaveRevision}
      />
      <SubmitSuccessModal
        info={successInfo}
        onClose={() => setSuccessInfo(null)}
      />
      <EvidencePreviewModal
        target={evidencePreview}
        onClose={() => setEvidencePreview(null)}
      />

      {pendingConfirmAction && (
        <div
          className="submit-success-overlay riwayat-confirm-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="riwayat-confirm-title"
        >
          <div className="admin-undo-dialog">
            <header className="admin-undo-head">
              <span className="admin-undo-icon" aria-hidden="true">
                <Icon
                  name={
                    pendingConfirmAction.kind === "deleteDraft"
                      ? "trash"
                      : "alert"
                  }
                  size={20}
                />
              </span>
              <div>
                <h2 id="riwayat-confirm-title">
                  {pendingConfirmAction.kind === "deleteDraft"
                    ? "Hapus Draf Dokumen?"
                    : "Batalkan Perubahan Revisi?"}
                </h2>
                <p>
                  {pendingConfirmAction.kind === "deleteDraft"
                    ? `${pendingConfirmAction.record.title} · ${pendingConfirmAction.record.period}`
                    : "Perubahan yang belum dikirim akan dibuang."}
                </p>
              </div>
            </header>
            <p className="admin-undo-copy">
              {pendingConfirmAction.kind === "deleteDraft"
                ? `Draf "${pendingConfirmAction.record.title} (${pendingConfirmAction.record.period})" akan dihapus dari server dan tercatat pada log audit.`
                : "Seluruh perubahan revisi yang belum dikirim akan dibatalkan."}
            </p>
            <footer className="admin-undo-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={submitting}
                onClick={() => setPendingConfirmAction(null)}
              >
                Kembali
              </button>
              <button
                type="button"
                className="admin-undo-confirm-btn"
                disabled={submitting}
                onClick={async () => {
                  if (submittingRef.current) return
                  const act = pendingConfirmAction
                  if (!act) return
                  if (act.kind === "deleteDraft") {
                    try {
                      await executeDeleteDraft(act.record)
                    } finally {
                      setPendingConfirmAction(null)
                    }
                    return
                  }
                  setPendingConfirmAction(null)
                  if (act.kind === "closeRevision") {
                    setSelected(null)
                    setEditing(false)
                    setRevisionError("")
                    setEdits({})
                  } else if (act.kind === "cancelRevision") {
                    if (selected) {
                      setEdits(
                        Object.fromEntries(
                          selected.items.map((item, index) => [
                            index,
                            item.value,
                          ]),
                        ),
                      )
                    }
                    setRevisionError("")
                    setEditing(false)
                  }
                }}
              >
                <span>
                  {submitting
                    ? "Memproses..."
                    : pendingConfirmAction.kind === "deleteDraft"
                      ? "Ya, Hapus Draf"
                      : "Ya, Batalkan Perubahan"}
                </span>
              </button>
            </footer>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup dialog konfirmasi"
            disabled={submitting}
            onClick={() => {
              if (!submitting) setPendingConfirmAction(null)
            }}
          />
        </div>
      )}
    </div>
  )
}
export default RiwayatLaporan

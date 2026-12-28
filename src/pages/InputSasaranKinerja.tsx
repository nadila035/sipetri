import { useEffect, useMemo, useRef, useState } from "react"
import type { SetStateAction } from "react"
import { AnimatePresence, motion } from "motion/react"
import {
  describePeriodLockReason,
  formatDeadlineSummary,
  formatPeriodStatusTag,
  getPeriodState,
} from "../utils/workflow"
import { collectReportingYears, useReporting } from "../ReportingContext"
import { DetailModal } from "../components/DetailModal"
import { Icon } from "../components/Icon"
import { formatUnitHierarchyDisplay } from "../components/LockedUnitIdentityCard"
import {
  buildGoalCodeLookup,
  resolveGoalCode,
  WorkflowHeroCard,
  type WorkflowStatusTone,
  type WorkflowStepItem,
} from "../components/WorkflowHeroCard"
import { PrintPreviewModal } from "../components/PrintPreviewModal"
import { RowDetailModal } from "../components/RowDetailModal"
import {
  SubmitConfirmModal,
  type SubmitConfirmInfo,
} from "../components/SubmitConfirmModal"
import {
  SubmitSuccessModal,
  type SubmitSuccessInfo,
} from "../components/SubmitSuccessModal"
import { useDialog } from "../utils/useDialog"
import {
  confirmNavigation,
  useConfirmableUnsavedChanges,
} from "../utils/useUnsavedChanges"
import {
  buildSasaranKinerjaItems,
  calculateSasaranKinerjaCompleteness,
  createEmptyCriteria,
  createEmptySasaran,
  extractFlatSasaranRows,
  formatUpdatedAtLabel,
  hasCriteriaContent,
  insertItemAt,
  normalizeCriteriaList,
  promoteDraftToSubmitted,
  rebuildCriteriaFromFlatRows,
  upsertDraftRecord,
  type FlatSasaranInputRow,
} from "../utils/drafts"
import {
  buildSasaranDocumentCode,
  computeTableMergeSpans,
  formatBulanPelaksanaan,
  formatDisplayDocumentCode,
  getSasaranKinerjaDisplayRows,
} from "../utils/format"
import { SASARAN_KINERJA_HEADERS } from "../utils/tableColumns"
import { exportRecordExcel } from "../utils/exportExcel"
import {
  getUnitAnnualPrerequisiteState,
  recordMatchesUnitCode,
} from "../utils/annualSources"
import {
  getSessionLockedOrganization,
  recordBelongsToSession,
} from "../utils/auth"
import { useAuth } from "../AuthContext"
import { getReviewRowTargets } from "../utils/review"
import {
  appendNotifications,
  createAppNotification,
  formatRecordUnitLabel,
  markNotificationsActedForRecord,
} from "../utils/notifications"
import { parseSentAtTimestamp } from "../utils/organizations"
import {
  areSasaranNotesConflicting,
  formatStrategicGoalDropdownLabel,
  normalizeOptionalNoteKey,
  normalizeStrategicGoalMatchKey,
} from "../utils/strategicGoals"
import type { CriteriaItem, HistoryRecord, NotifyFn } from "../types"

type InputSasaranKinerjaProps = {
  notify: NotifyFn
  resumeDraftId?: string | null
  onViewHistory?: () => void
  onOpenTriwulan?: () => void
}

type FlatSasaranRow = FlatSasaranInputRow & {
  rowIndex: number
  rowNumber: number
  isComplete: boolean
}

type ModalEditorState = {
  mode: "create" | "edit" | "addSasaranToProgram"
  groupNumber?: number
  rowIndex?: number
  sasaranId?: string
  strategicGoalId: string
  strategicGoal: string
  programName: string
  sasaranText: string
  bulanMulai: string
  bulanSelesai: string
  keterangan: string
}

export function InputSasaranKinerja({
  notify,
  resumeDraftId = null,
  onViewHistory,
  onOpenTriwulan,
}: InputSasaranKinerjaProps) {
  const { data, setData, saveStateNow, storageError, nowMs } = useReporting()
  const { session } = useAuth()
  const lockedOrg = getSessionLockedOrganization(session)
  const unit = lockedOrg.unit
  const subUnit = lockedOrg.subUnit

  const isYearSubmittedOrApproved = (targetYear: string) => {
    const state = getUnitAnnualPrerequisiteState(
      data.records,
      targetYear,
      subUnit,
    )
    return state.status === "approved" || state.status === "waiting"
  }

  const findDraftForYear = (targetYear: string) => {
    if (isYearSubmittedOrApproved(targetYear)) return undefined
    return data.records.find(
      (record) =>
        record.type === "Sasaran Kinerja" &&
        record.status === "Draf" &&
        record.period === `Tahun ${targetYear}` &&
        recordMatchesUnitCode(record, subUnit),
    )
  }

  const findRevisionForYear = (targetYear: string) => {
    if (isYearSubmittedOrApproved(targetYear)) return undefined
    return data.records.find(
      (record) =>
        record.type === "Sasaran Kinerja" &&
        record.status === "Revisi" &&
        record.period === `Tahun ${targetYear}` &&
        recordMatchesUnitCode(record, subUnit),
    )
  }

  const requestedResumeRecord = resumeDraftId
    ? data.records.find(
      (record) =>
        record.id === resumeDraftId &&
        record.type === "Sasaran Kinerja" &&
        record.status === "Draf" &&
        recordBelongsToSession(record, session),
    )
    : undefined

  const requestedResumeYear =
    requestedResumeRecord?.period.match(/\b\d{4}\b/)?.[0] ?? null

  const initialResumeRecord =
    requestedResumeRecord &&
      (!requestedResumeYear || !isYearSubmittedOrApproved(requestedResumeYear))
      ? requestedResumeRecord
      : !resumeDraftId
        ? findDraftForYear(data.year)
        : undefined

  const initialYear =
    initialResumeRecord?.period.match(/\b\d{4}\b/)?.[0] ?? data.year
  const initialRevisionRecord = !initialResumeRecord
    ? findRevisionForYear(initialYear)
    : undefined

  const [draftYear, setDraftYearState] = useState<string>(() => initialYear)
  const [activeDraftId, setActiveDraftId] = useState<string | null>(
    () => initialResumeRecord?.id ?? null,
  )
  const [lastSavedAt, setLastSavedAt] = useState<string>(
    () => initialResumeRecord?.updatedAt ?? "",
  )
  const [lastModifiedAt, setLastModifiedAt] = useState<string>(
    () =>
      initialResumeRecord?.updatedAt ?? initialRevisionRecord?.updatedAt ?? "",
  )
  const [criteria, setCriteriaState] = useState<CriteriaItem[]>(() => {
    const source = initialResumeRecord ?? initialRevisionRecord
    return source?.criteriaData?.length
      ? normalizeCriteriaList(source.criteriaData)
      : []
  })
  const [revisionBaselineJson, setRevisionBaselineJson] = useState<
    string | null
  >(() =>
    !initialResumeRecord && initialRevisionRecord?.criteriaData?.length
      ? JSON.stringify(normalizeCriteriaList(initialRevisionRecord.criteriaData))
      : null,
  )

  const [modalState, setModalState] = useState<ModalEditorState | null>(null)
  const [modalError, setModalError] = useState("")
  const modalBodyRef = useRef<HTMLDivElement>(null)
  const [detailRow, setDetailRow] = useState<FlatSasaranRow | null>(null)
  const [pendingDeleteRow, setPendingDeleteRow] =
    useState<FlatSasaranRow | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [printPreviewRecord, setPrintPreviewRecord] =
    useState<HistoryRecord | null>(null)
  const [confirmInfo, setConfirmInfo] = useState<SubmitConfirmInfo | null>(null)
  const [successInfo, setSuccessInfo] = useState<SubmitSuccessInfo | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const [attempted, setAttempted] = useState(false)

  useDialog(
    Boolean(modalState),
    () => {
      setModalState(null)
      setModalError("")
    },
    ".sasaran-row-modal-overlay",
    { animate: false },
  )

  const reportModalError = (msg: string) => {
    setModalError(msg)
    window.requestAnimationFrame(() => {
      modalBodyRef.current?.scrollTo({ top: 0, behavior: "smooth" })
    })
  }

  useDialog(
    Boolean(pendingDeleteRow),
    () => setPendingDeleteRow(null),
    ".sasaran-delete-confirm-overlay",
  )

  const yearOptions = Array.from(
    new Set([...collectReportingYears(data), draftYear]),
  )
  const annualPeriod = data.periods[`${draftYear}-annual`]
  const periodState = getPeriodState(annualPeriod, nowMs)
  const isPeriodLocked = !periodState.canSubmit
  const isLockedForNewInput = isPeriodLocked && activeDraftId === null
  const lockReason = describePeriodLockReason(
    annualPeriod,
    `Sasaran Kinerja Tahun ${draftYear}`,
    nowMs,
  )

  const annualPrereq = getUnitAnnualPrerequisiteState(
    data.records,
    draftYear,
    subUnit,
  )
  const hasSubmittedAnnual =
    annualPrereq.status === "approved" ||
    annualPrereq.status === "waiting" ||
    annualPrereq.status === "revision"

  const strategicGoals = data.strategicGoals ?? []

  const activeRevisionInfo = useMemo(() => {
    const revRec =
      annualPrereq.status === "revision" ? annualPrereq.latestRecord : undefined
    if (!revRec) return null
    const rowTargets = getReviewRowTargets(revRec)
    const rowNotes = new Map<number, string[]>()
    const entries: Array<{ rowNumber?: number; label: string; note: string }> =
      []
    const seenAll = new Set<string>()
    const seenNoteText = new Set<string>()
    const pushEntry = (
      noteRaw: string | undefined,
      rowNumber: number | undefined,
      label: string,
      onlyIfNewText = false,
    ) => {
      const note = (noteRaw ?? "").trim().replace(/\s+/g, " ")
      if (!note) return
      const lower = note.toLowerCase()
      if (onlyIfNewText && seenNoteText.has(lower)) return
      const dedupKey = `${rowNumber ?? 0}||${lower}`
      if (seenAll.has(dedupKey)) return
      seenAll.add(dedupKey)
      seenNoteText.add(lower)
      entries.push({ rowNumber, label, note })
      if (rowNumber !== undefined) {
        const list = rowNotes.get(rowNumber) ?? []
        if (!list.includes(note)) {
          list.push(note)
          rowNotes.set(rowNumber, list)
        }
      }
    }

    for (const target of rowTargets) {
      for (const idx of target.allItemIndexes) {
        pushEntry(
          revRec.items[idx]?.note,
          target.rowNumber,
          `Baris #${target.rowNumber}${target.programName ? ` · ${target.programName}` : ""}`,
        )
      }
    }
    const latestReview = [...(revRec.reviews ?? [])]
      .reverse()
      .find((r) => r.action === "Revisi")
    if (latestReview?.notes) {
      for (const [key, val] of Object.entries(latestReview.notes)) {
        const numMatch = key.match(/\d+/)
        const idx = numMatch ? Number(numMatch[0]) : Number.NaN
        const matchedTarget = Number.isFinite(idx)
          ? rowTargets.find((t) => t.allItemIndexes.includes(idx))
          : undefined
        pushEntry(
          val,
          matchedTarget?.rowNumber,
          matchedTarget
            ? `Baris #${matchedTarget.rowNumber}${matchedTarget.programName ? ` · ${matchedTarget.programName}` : ""}`
            : "Catatan Umum",
        )
      }
    }
    for (const item of revRec.items) {
      pushEntry(item.note, undefined, item.label || "Catatan Umum", true)
    }

    return {
      recordId: revRec.id,
      actor: (latestReview?.actor || "Admin").replace(/\s*\(admin\)\s*/i, ""),
      entries,
      rowNotes,
    }
  }, [annualPrereq.status, annualPrereq.latestRecord])

  const stateRef = useRef({ criteria, draftYear, activeDraftId })
  stateRef.current = { criteria, draftYear, activeDraftId }

  const buildDraft = (
    draftId: string,
    snapshot: {
      criteria: CriteriaItem[]
      draftYear: string
    },
    nowIso: string,
  ): HistoryRecord => {
    const normalized =
      snapshot.criteria.length > 0
        ? snapshot.criteria
        : [createEmptyCriteria()]
    return {
      id: draftId,
      author: session?.displayName || "Staf Unit",
      type: "Sasaran Kinerja",
      title: `Sasaran Kinerja Tahun ${snapshot.draftYear}`,
      period: `Tahun ${snapshot.draftYear}`,
      unit: subUnit || unit,
      parentUnit: unit,
      subUnit: subUnit || unit,
      sentAt: "Belum dikirim",
      updatedAt: nowIso,
      status: "Draf",
      progress:
        snapshot.criteria.length > 0
          ? calculateSasaranKinerjaCompleteness(normalized)
          : 0,
      criteriaData: normalized,
      items: buildSasaranKinerjaItems(normalized),
    }
  }

  const persistDraftImmediate = async (
    nextCriteria: CriteriaItem[],
    targetYear = stateRef.current.draftYear,
    explicitToast?: string,
  ): Promise<boolean> => {
    const nowIso = new Date().toISOString()
    const draftId =
      stateRef.current.activeDraftId ??
      buildSasaranDocumentCode({
        year: targetYear,
        subUnit: subUnit || unit,
        parentUnit: unit,
        isDraft: true,
      })
    const draftRecord = buildDraft(
      draftId,
      { criteria: nextCriteria, draftYear: targetYear },
      nowIso,
    )
    const upsertClearingTombstone = (current: typeof data) => {
      const nextDeleted = current.deletedRecordIds
        ? { ...current.deletedRecordIds }
        : undefined
      if (nextDeleted && draftId in nextDeleted) {
        delete nextDeleted[draftId]
      }
      return {
        ...current,
        records: upsertDraftRecord(current.records, draftRecord),
        ...(nextDeleted ? { deletedRecordIds: nextDeleted } : {}),
      }
    }
    if (explicitToast) {
      const saved = await saveStateNow(upsertClearingTombstone)
      if (!saved.ok) {
        notify(
          saved.error || "Gagal menyimpan draf Sasaran Kinerja ke server.",
          "error",
        )
        return false
      }
      stateRef.current.activeDraftId = draftId
      setActiveDraftId(draftId)
      setRevisionBaselineJson(null)
      setLastSavedAt(nowIso)
      setLastModifiedAt(nowIso)
      notify(explicitToast)
      return true
    }
    setData(upsertClearingTombstone)
    stateRef.current.activeDraftId = draftId
    setActiveDraftId(draftId)
    setRevisionBaselineJson(null)
    setLastSavedAt(nowIso)
    setLastModifiedAt(nowIso)
    return true
  }

  const setCriteria = (update: SetStateAction<CriteriaItem[]>) => {
    const prev = stateRef.current
    const next = typeof update === "function" ? update(prev.criteria) : update
    stateRef.current = { ...prev, criteria: next }
    setCriteriaState(next)
    const nowIso = new Date().toISOString()
    setLastModifiedAt(nowIso)
    if (prev.activeDraftId) {
      setLastSavedAt(nowIso)
      setData((current) => ({
        ...current,
        records: upsertDraftRecord(
          current.records,
          buildDraft(
            prev.activeDraftId!,
            { criteria: next, draftYear: prev.draftYear },
            nowIso,
          ),
        ),
      }))
    }
  }

  const switchYear = (nextYear: string) => {
    setModalState(null)
    setModalError("")
    setDetailRow(null)
    setPendingDeleteRow(null)
    setPreviewOpen(false)
    const existingDraft = findDraftForYear(nextYear)
    const existingRevision = !existingDraft
      ? findRevisionForYear(nextYear)
      : undefined
    setDraftYearState(nextYear)
    setAttempted(false)
    if (existingDraft) {
      const normalized = existingDraft.criteriaData?.length
        ? normalizeCriteriaList(existingDraft.criteriaData)
        : []
      setActiveDraftId(existingDraft.id)
      setRevisionBaselineJson(null)
      setCriteriaState(normalized)
      setLastSavedAt(existingDraft.updatedAt ?? "")
      setLastModifiedAt(existingDraft.updatedAt ?? "")
      stateRef.current = {
        criteria: normalized,
        draftYear: nextYear,
        activeDraftId: existingDraft.id,
      }
    } else if (existingRevision?.criteriaData?.length) {
      const normalized = normalizeCriteriaList(existingRevision.criteriaData)
      setActiveDraftId(null)
      setRevisionBaselineJson(JSON.stringify(normalized))
      setCriteriaState(normalized)
      setLastSavedAt("")
      setLastModifiedAt(existingRevision.updatedAt ?? "")
      stateRef.current = {
        criteria: normalized,
        draftYear: nextYear,
        activeDraftId: null,
      }
    } else {
      setActiveDraftId(null)
      setRevisionBaselineJson(null)
      setCriteriaState([])
      setLastSavedAt("")
      setLastModifiedAt("")
      stateRef.current = {
        criteria: [],
        draftYear: nextYear,
        activeDraftId: null,
      }
    }
  }

  const hydratedRevisionSigRef = useRef<string>(
    initialRevisionRecord
      ? `${initialRevisionRecord.id}:${initialRevisionRecord.updatedAt ?? initialRevisionRecord.sentAt}`
      : "",
  )
  useEffect(() => {
    if (annualPrereq.status !== "revision") return
    const revRec = annualPrereq.latestRecord
    if (!revRec?.criteriaData?.length) return
    const sig = `${revRec.id}:${revRec.updatedAt ?? revRec.sentAt}`
    if (hydratedRevisionSigRef.current === sig) return
    if (activeDraftId !== null) return
    if (criteria.length > 0 && hasCriteriaContent(criteria, "", "")) return
    hydratedRevisionSigRef.current = sig
    const normalized = normalizeCriteriaList(revRec.criteriaData)
    setRevisionBaselineJson(JSON.stringify(normalized))
    setCriteriaState(normalized)
    setLastModifiedAt(revRec.updatedAt ?? "")
    stateRef.current = {
      criteria: normalized,
      draftYear,
      activeDraftId: null,
    }
  }, [annualPrereq.status, annualPrereq.latestRecord, activeDraftId, criteria, draftYear])

  const hasUnsavedWithoutDraft =
    activeDraftId === null &&
    criteria.length > 0 &&
    hasCriteriaContent(criteria, "", "") &&
    (revisionBaselineJson === null ||
      JSON.stringify(criteria) !== revisionBaselineJson)

  const handleChangeYear = (nextYear: string) => {
    if (nextYear === draftYear) return
    if (hasUnsavedWithoutDraft && !confirmNavigation()) {
      return
    }
    switchYear(nextYear)
  }

  useConfirmableUnsavedChanges(
    hasUnsavedWithoutDraft,
    "Isian sasaran kinerja belum disimpan sebagai draf. Tetap tinggalkan halaman?",
  )

  // Follow the active reporting year whenever Admin opens or shifts a period
  const lastActiveYearRef = useRef(data.year)
  useEffect(() => {
    if (lastActiveYearRef.current === data.year) return
    if (modalState || confirmInfo || submitting || hasUnsavedWithoutDraft) return
    lastActiveYearRef.current = data.year
    if (data.year === draftYear) return
    switchYear(data.year)
    notify(
      `Admin mengaktifkan Tahun Pelaporan ${data.year}. Lembar kerja disesuaikan otomatis.`,
      "info",
    )
  }, [data.year, draftYear, modalState, confirmInfo, submitting, hasUnsavedWithoutDraft])

  const flatRows = useMemo<FlatSasaranRow[]>(() => {
    const rawRows = extractFlatSasaranRows(criteria)
    return rawRows.map((entry, idx) => {
      const validDates =
        Boolean(entry.bulanMulai) &&
        Boolean(entry.bulanSelesai) &&
        entry.bulanSelesai >= entry.bulanMulai
      return {
        ...entry,
        rowIndex: idx,
        rowNumber: idx + 1,
        isComplete: Boolean(
          entry.strategicGoal.trim() &&
          entry.programName.trim() &&
          entry.sasaranText.trim() &&
          validDates,
        ),
      }
    })
  }, [criteria])

  const mergeSpans = useMemo(
    () => computeTableMergeSpans(flatRows),
    [flatRows],
  )

  const existingProgramSuggestions = useMemo(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const r of flatRows) {
      const clean = r.programName.trim()
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase())
        out.push(clean)
      }
    }
    return out
  }, [flatRows])

  const openCreateModal = () => {
    if (isLockedForNewInput) {
      notify(
        `${lockReason} Pilih tahun periode yang terbuka atau hubungi Admin.`,
        "error",
      )
      return
    }
    setModalError("")
    setModalState({
      mode: "create",
      strategicGoalId: "",
      strategicGoal: "",
      programName: "",
      sasaranText: "",
      bulanMulai: `${draftYear}-01`,
      bulanSelesai: `${draftYear}-12`,
      keterangan: "",
    })
  }

  const openAddSasaranToProgram = (
    row: FlatSasaranRow,
    groupNumber: number,
  ) => {
    if (isLockedForNewInput) {
      notify(
        `${lockReason} Pilih tahun periode yang terbuka atau hubungi Admin.`,
        "error",
      )
      return
    }
    const findGoalForRow = (rowGoalId?: string, rowGoalName?: string) => {
      const key = normalizeStrategicGoalMatchKey(rowGoalName, undefined, strategicGoals)
      if (key) {
        const byName = strategicGoals.find(
          (g) =>
            normalizeStrategicGoalMatchKey(g.name, undefined, strategicGoals) ===
            key,
        )
        if (byName) return byName
      }
      return rowGoalId
        ? strategicGoals.find((g) => g.id === rowGoalId)
        : undefined
    }
    const matchedGoal = findGoalForRow(row.strategicGoalId, row.strategicGoal)
    setModalError("")
    setModalState({
      mode: "addSasaranToProgram",
      groupNumber,
      rowIndex: row.rowIndex,
      strategicGoalId: matchedGoal?.id ?? (row.strategicGoal.trim() ? "" : row.strategicGoalId),
      strategicGoal: matchedGoal?.name ?? row.strategicGoal,
      programName: row.programName,
      sasaranText: "",
      bulanMulai: row.bulanMulai || `${draftYear}-01`,
      bulanSelesai: row.bulanSelesai || `${draftYear}-12`,
      keterangan: "",
    })
  }

  const openEditRowModal = (row: FlatSasaranRow, groupNumber: number) => {
    if (isLockedForNewInput) {
      setDetailRow(row)
      return
    }
    const editKey = normalizeStrategicGoalMatchKey(
      row.strategicGoal,
      undefined,
      strategicGoals,
    )
    const matchedGoal =
      (editKey
        ? strategicGoals.find(
            (g) =>
              normalizeStrategicGoalMatchKey(g.name, undefined, strategicGoals) ===
              editKey,
          )
        : undefined) ??
      (row.strategicGoalId
        ? strategicGoals.find((g) => g.id === row.strategicGoalId)
        : undefined)
    setModalError("")
    setModalState({
      mode: "edit",
      groupNumber,
      rowIndex: row.rowIndex,
      sasaranId: row.sasaranId,
      strategicGoalId: matchedGoal?.id ?? (row.strategicGoal.trim() ? "" : row.strategicGoalId),
      strategicGoal: matchedGoal?.name ?? row.strategicGoal,
      programName: row.programName,
      sasaranText: row.sasaranText,
      bulanMulai: row.bulanMulai,
      bulanSelesai: row.bulanSelesai,
      keterangan: row.keterangan,
    })
  }

  const applyModalChanges = (saveAsPersistentDraft: boolean) => {
    if (!modalState) return
    if (isLockedForNewInput) {
      notify(
        `${lockReason} Pilih tahun periode yang terbuka atau hubungi Admin.`,
        "error",
      )
      setModalState(null)
      setModalError("")
      return
    }
    const goalName = modalState.strategicGoal.trim()
    const progName = modalState.programName.trim()
    const sasText = modalState.sasaranText.trim()
    const bMulai = modalState.bulanMulai.trim()
    const bSelesai = modalState.bulanSelesai.trim()
    const ket = modalState.keterangan.trim()

    if (!saveAsPersistentDraft) {
      if (!goalName) {
        reportModalError(
          "Pilih Sasaran Strategis dari daftar pilihan terlebih dahulu.",
        )
        return
      }
      if (!progName) {
        reportModalError("Nama Program Kerja wajib diisi.")
        return
      }
      if (!sasText) {
        reportModalError("Uraian Sasaran Kinerja wajib diisi.")
        return
      }
      if (!bMulai) {
        reportModalError("Bulan mulai pelaksanaan wajib dipilih.")
        return
      }
      if (!bSelesai) {
        reportModalError("Bulan selesai pelaksanaan wajib dipilih.")
        return
      }
    }
    if (bMulai && bSelesai && bSelesai < bMulai) {
      reportModalError(
        "Bulan selesai tidak boleh lebih awal daripada bulan mulai pelaksanaan.",
      )
      return
    }

    const norm = (val: string) => val.trim().replace(/\s+/g, " ").toLowerCase()
    const goalKeyInput = normalizeStrategicGoalMatchKey(
      goalName,
      modalState.strategicGoalId,
      strategicGoals,
    )
    const matchedGoal = strategicGoals.find(
      (g) =>
        (modalState.strategicGoalId && g.id === modalState.strategicGoalId) ||
        norm(g.name) === norm(goalName) ||
        (goalKeyInput &&
          normalizeStrategicGoalMatchKey(g.name, g.id, strategicGoals) ===
            goalKeyInput),
    )
    const resolvedGoalId = matchedGoal?.id ?? modalState.strategicGoalId
    const resolvedGoalName = matchedGoal?.name ?? goalName

    const currentRows = extractFlatSasaranRows(stateRef.current.criteria)
    const goalKey = normalizeStrategicGoalMatchKey(
      resolvedGoalName,
      resolvedGoalId,
      strategicGoals,
    )
    const progKey = norm(progName)
    const targetKey = norm(sasText)
    const notesKey = normalizeOptionalNoteKey(ket)

    const editIdx =
      modalState.mode === "edit"
        ? (() => {
            if (
              typeof modalState.rowIndex === "number" &&
              modalState.rowIndex >= 0 &&
              modalState.rowIndex < currentRows.length
            ) {
              const atIdx = currentRows[modalState.rowIndex]
              if (
                !modalState.sasaranId ||
                atIdx.sasaranId === modalState.sasaranId
              ) {
                return modalState.rowIndex
              }
            }
            if (modalState.sasaranId) {
              const byId = currentRows.findIndex(
                (r) => r.sasaranId === modalState.sasaranId,
              )
              if (byId >= 0) return byId
            }
            return typeof modalState.rowIndex === "number" &&
              modalState.rowIndex >= 0 &&
              modalState.rowIndex < currentRows.length
              ? modalState.rowIndex
              : -1
          })()
        : -1

    // Reject exact duplicate of (SS + Program Kerja + Sasaran Kinerja) on Tambah AND Edit whenever
    // Keterangan matches OR either side is empty/dash (optional Keterangan cannot bypass duplicates).
    // Two distinct non-empty Keterangan values remain allowed; same SS with differing program/target remains allowed.
    if (goalKey && progKey && targetKey) {
      const duplicateRow = currentRows.find((existing, idx) => {
        if (modalState.mode === "edit" && idx === editIdx) {
          return false
        }
        return (
          normalizeStrategicGoalMatchKey(
            existing.strategicGoal,
            existing.strategicGoalId,
            strategicGoals,
          ) === goalKey &&
          norm(existing.programName) === progKey &&
          norm(existing.sasaranText) === targetKey &&
          areSasaranNotesConflicting(existing.keterangan, ket)
        )
      })
      if (duplicateRow) {
        reportModalError(
          "Baris duplikat terdeteksi: kombinasi Sasaran Strategis, Program Kerja, dan Sasaran Kinerja yang sama dengan Keterangan sama atau kosong sudah ada. Ubah minimal salah satu isian agar tidak ganda.",
        )
        return
      }
    }

    const goalRank = (goalId?: string, goalLabel?: string): number => {
      if (goalId) {
        const byId = strategicGoals.findIndex((g) => g.id === goalId)
        if (byId >= 0) return byId
      }
      const key = norm(goalLabel ?? "")
      if (key) {
        const byName = strategicGoals.findIndex((g) => norm(g.name) === key)
        if (byName >= 0) return byName
      }
      return Number.MAX_SAFE_INTEGER
    }

    // Keep repeated SS/Program blocks contiguous and never split an existing SS block
    // when inserting a new SS; align brand-new SS blocks to canonical master SS order.
    const insertRowGrouped = (
      baseRows: FlatSasaranInputRow[],
      entry: FlatSasaranInputRow,
    ): FlatSasaranInputRow[] => {
      const entryGoalKey = norm(entry.strategicGoal)
      const entryProgKey = norm(entry.programName)
      let insertAt = baseRows.length
      if (entryGoalKey) {
        let lastMatchingGoalProg = -1
        let lastMatchingGoal = -1
        for (let i = 0; i < baseRows.length; i++) {
          if (norm(baseRows[i].strategicGoal) === entryGoalKey) {
            lastMatchingGoal = i
            if (entryProgKey && norm(baseRows[i].programName) === entryProgKey) {
              lastMatchingGoalProg = i
            }
          }
        }
        if (lastMatchingGoalProg >= 0) {
          insertAt = lastMatchingGoalProg + 1
          entry.criteriaId = baseRows[lastMatchingGoalProg].criteriaId
          entry.strategyId = baseRows[lastMatchingGoalProg].strategyId
          entry.programId = baseRows[lastMatchingGoalProg].programId
        } else if (lastMatchingGoal >= 0) {
          insertAt = lastMatchingGoal + 1
          entry.criteriaId = baseRows[lastMatchingGoal].criteriaId
          entry.strategyId = baseRows[lastMatchingGoal].strategyId
        } else {
          const targetRank = goalRank(entry.strategicGoalId, entry.strategicGoal)
          let idx = 0
          while (idx < baseRows.length) {
            const blockKey = norm(baseRows[idx].strategicGoal)
            const blockRank = goalRank(
              baseRows[idx].strategicGoalId,
              baseRows[idx].strategicGoal,
            )
            if (blockRank > targetRank) {
              insertAt = idx
              break
            }
            while (
              idx < baseRows.length &&
              norm(baseRows[idx].strategicGoal) === blockKey
            ) {
              idx += 1
            }
            insertAt = idx
          }
        }
      }
      return insertItemAt(baseRows, Math.min(insertAt, baseRows.length), entry)
    }

    let nextFlatRows: FlatSasaranInputRow[]

    if (modalState.mode === "edit" && editIdx >= 0) {
      const targetRow = currentRows[editIdx]
      const sameGoal =
        normalizeStrategicGoalMatchKey(
          targetRow.strategicGoal,
          targetRow.strategicGoalId,
          strategicGoals,
        ) === goalKey
      const sameProg = norm(targetRow.programName) === progKey
      const updatedEntry: FlatSasaranInputRow = {
        criteriaId: sameGoal ? targetRow.criteriaId : undefined,
        strategyId: sameGoal ? targetRow.strategyId : undefined,
        strategicGoalId: resolvedGoalId,
        strategicGoal: resolvedGoalName,
        programId: sameGoal && sameProg ? targetRow.programId : undefined,
        programName: progName,
        sasaranId: modalState.sasaranId || targetRow.sasaranId,
        sasaranText: sasText,
        bulanMulai: bMulai,
        bulanSelesai: bSelesai,
        keterangan: ket,
      }
      if (sameGoal && sameProg) {
        nextFlatRows = currentRows.map((item, idx) =>
          idx === editIdx ? updatedEntry : item,
        )
      } else {
        const withoutTarget = currentRows.filter((_, idx) => idx !== editIdx)
        nextFlatRows = insertRowGrouped(withoutTarget, updatedEntry)
      }
    } else if (
      modalState.mode === "addSasaranToProgram" &&
      typeof modalState.rowIndex === "number" &&
      modalState.rowIndex >= 0 &&
      modalState.rowIndex < currentRows.length
    ) {
      const baseRow = currentRows[modalState.rowIndex]
      const sameGoal =
        normalizeStrategicGoalMatchKey(
          baseRow.strategicGoal,
          baseRow.strategicGoalId,
          strategicGoals,
        ) === goalKey
      const sameProg = norm(baseRow.programName) === progKey
      const newEntry: FlatSasaranInputRow = {
        criteriaId: sameGoal ? baseRow.criteriaId : undefined,
        strategyId: sameGoal ? baseRow.strategyId : undefined,
        strategicGoalId: resolvedGoalId,
        strategicGoal: resolvedGoalName,
        programId: sameGoal && sameProg ? baseRow.programId : undefined,
        programName: progName,
        sasaranId: createEmptySasaran().id,
        sasaranText: sasText,
        bulanMulai: bMulai,
        bulanSelesai: bSelesai,
        keterangan: ket,
      }
      if (sameGoal && sameProg) {
        let insertAt = modalState.rowIndex + 1
        while (
          insertAt < currentRows.length &&
          normalizeStrategicGoalMatchKey(
            currentRows[insertAt].strategicGoal,
            currentRows[insertAt].strategicGoalId,
            strategicGoals,
          ) === goalKey &&
          norm(currentRows[insertAt].programName) === progKey
        ) {
          insertAt += 1
        }
        nextFlatRows = insertItemAt(currentRows, insertAt, newEntry)
      } else {
        nextFlatRows = insertRowGrouped(currentRows, newEntry)
      }
    } else {
      const newEntry: FlatSasaranInputRow = {
        strategicGoalId: resolvedGoalId,
        strategicGoal: resolvedGoalName,
        programName: progName,
        sasaranId: createEmptySasaran().id,
        sasaranText: sasText,
        bulanMulai: bMulai,
        bulanSelesai: bSelesai,
        keterangan: ket,
      }
      nextFlatRows = insertRowGrouped(currentRows, newEntry)
    }

    const nextCriteria = rebuildCriteriaFromFlatRows(nextFlatRows)
    setCriteria(nextCriteria)
    if (saveAsPersistentDraft) {
      persistDraftImmediate(
        nextCriteria,
        draftYear,
        "Draf Sasaran Kinerja berhasil disimpan.",
      )
    }
    setModalState(null)
    setModalError("")
  }

  const removeFlatRow = (row: FlatSasaranRow) => {
    if (isLockedForNewInput) {
      notify(
        `${lockReason} Pilih tahun periode yang terbuka atau hubungi Admin.`,
        "error",
      )
      return
    }
    const currentRows = extractFlatSasaranRows(criteria)
    const remaining = currentRows.filter((_, idx) => idx !== row.rowIndex)
    setCriteria(rebuildCriteriaFromFlatRows(remaining))
  }

  const completeness =
    flatRows.length > 0
      ? Math.round(
        (flatRows.filter((r) => r.isComplete).length / flatRows.length) * 100,
      )
      : 0

  const incomplete =
    flatRows.length === 0 || flatRows.some((row) => !row.isComplete)

  const findDuplicatePair = (
    rows: Array<{
      rowNumber: number
      strategicGoalId?: string
      strategicGoal: string
      programName: string
      sasaranText: string
      keterangan: string
    }>,
  ): [number, number] | null => {
    const normVal = (val: string) => val.trim().replace(/\s+/g, " ").toLowerCase()
    const seen = new Map<string, Array<{ rowNumber: number; ket: string }>>()
    for (const row of rows) {
      const gKey = normalizeStrategicGoalMatchKey(
        row.strategicGoal,
        row.strategicGoalId,
        strategicGoals,
      )
      const pKey = normVal(row.programName)
      const tKey = normVal(row.sasaranText)
      if (!gKey || !pKey || !tKey) continue
      const coreKey = [gKey, pKey, tKey].join("||")
      const existingList = seen.get(coreKey)
      if (existingList) {
        const hit = existingList.find((prev) =>
          areSasaranNotesConflicting(prev.ket, row.keterangan),
        )
        if (hit) return [hit.rowNumber, row.rowNumber]
        existingList.push({ rowNumber: row.rowNumber, ket: row.keterangan })
      } else {
        seen.set(coreKey, [{ rowNumber: row.rowNumber, ket: row.keterangan }])
      }
    }
    return null
  }

  const saveDraft = () => {
    if (isLockedForNewInput) {
      notify(
        `${lockReason} Pilih tahun periode yang terbuka atau hubungi Admin.`,
        "error",
      )
      return
    }
    const liveRows = extractFlatSasaranRows(stateRef.current.criteria).map(
      (r, idx) => ({ ...r, rowNumber: idx + 1 }),
    )
    const dup = findDuplicatePair(liveRows)
    if (dup) {
      notify(
        `Baris #${dup[1]} duplikat persis dengan baris #${dup[0]} (Sasaran Strategis, Program Kerja, Sasaran Kinerja, dan Keterangan sama). Ubah atau hapus salah satu baris sebelum menyimpan draf.`,
        "error",
      )
      return
    }
    void persistDraftImmediate(
      stateRef.current.criteria,
      stateRef.current.draftYear,
      activeDraftId
        ? "Draf Sasaran Kinerja berhasil diperbarui."
        : "Draf Sasaran Kinerja disimpan. Simpan otomatis kini aktif.",
    )
  }

  const requestSubmit = (): boolean => {
    setAttempted(true)
    if (isPeriodLocked) {
      setPreviewOpen(false)
      setPrintPreviewRecord(null)
      notify(
        `${lockReason} Hubungi Admin untuk membuka atau memperpanjang periode.`,
        "error",
      )
      window.scrollTo({ top: 0, behavior: "smooth" })
      return false
    }
    if (incomplete) {
      setPreviewOpen(false)
      setPrintPreviewRecord(null)
      notify(
        flatRows.length === 0
          ? "Tambahkan minimal 1 baris Sasaran Kinerja sebelum mengirim dokumen."
          : "Lengkapi Sasaran Strategis, Program Kerja, Sasaran Kinerja, dan Bulan Pelaksanaan pada seluruh baris sebelum mengirim.",
        "error",
      )
      window.scrollTo({ top: 0, behavior: "smooth" })
      return false
    }

    const activeGoalNames = new Set(
      (data.strategicGoals ?? [])
        .filter((g) => g.active !== false)
        .map((g) => g.name.trim().toLowerCase()),
    )
    const inactiveRow = flatRows.find(
      (row) =>
        row.strategicGoal.trim() &&
        activeGoalNames.size > 0 &&
        !activeGoalNames.has(row.strategicGoal.trim().toLowerCase()),
    )
    if (inactiveRow) {
      setPreviewOpen(false)
      setPrintPreviewRecord(null)
      notify(
        `Baris #${inactiveRow.rowNumber}: Sasaran Strategis "${inactiveRow.strategicGoal}" sudah dihapus atau dinonaktifkan oleh Admin. Ubah ke pilihan aktif terlebih dahulu.`,
        "error",
      )
      window.scrollTo({ top: 0, behavior: "smooth" })
      return false
    }

    const dupPair = findDuplicatePair(flatRows)
    if (dupPair) {
      setPreviewOpen(false)
      setPrintPreviewRecord(null)
      notify(
        `Baris #${dupPair[1]} duplikat persis dengan baris #${dupPair[0]} (Sasaran Strategis, Program Kerja, Sasaran Kinerja, dan Keterangan sama). Hapus atau ubah salah satu baris terlebih dahulu.`,
        "error",
      )
      window.scrollTo({ top: 0, behavior: "smooth" })
      return false
    }

    const uniqueGoals = new Set(
      flatRows.map((r) => r.strategicGoal.trim().toLowerCase()),
    ).size
    const uniquePrograms = new Set(
      flatRows.map(
        (r) =>
          `${r.strategicGoal.trim().toLowerCase()}||${r.programName.trim().toLowerCase()}`,
      ),
    ).size

    setConfirmInfo({
      title: "Konfirmasi Pengiriman Sasaran Kinerja",
      description:
        "Setelah dikirim dan berstatus Sudah Dilaporkan dari Admin, seluruh Sasaran Strategis, Program Kerja, dan Sasaran Kinerja ini akan otomatis tertarik ke lembar kerja Laporan Triwulan unit Anda.",
      documentTitle: `Sasaran Kinerja Tahun ${draftYear}`,
      period: `Tahun ${draftYear}`,
      unit: lockedOrg.unitLabel,
      summary: `${uniqueGoals} sasaran strategis · ${uniquePrograms} program kerja · ${flatRows.length} sasaran kinerja`,
      cancelLabel: "Cek Kembali",
      confirmLabel: "Ya, Kirim Sasaran",
    })
    return true
  }

  const commitSubmit = async () => {
    if (submittingRef.current) return false
    submittingRef.current = true
    setSubmitting(true)
    setPreviewOpen(false)
    setPrintPreviewRecord(null)

    const nowDate = new Date()
    const nowIso = nowDate.toISOString()
    const sentAt = nowDate.toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })
    const standardizedId = buildSasaranDocumentCode({
      year: draftYear,
      subUnit: subUnit || unit,
      parentUnit: unit,
    })
    const priorRevisionRecord = data.records.find(
      (r) =>
        r.type === "Sasaran Kinerja" &&
        r.status === "Revisi" &&
        r.period === `Tahun ${draftYear}` &&
        recordMatchesUnitCode(r, subUnit),
    )

    const priorSentMs = priorRevisionRecord?.sentAt
      ? parseSentAtTimestamp(priorRevisionRecord.sentAt)
      : 0
    const preservedFirstSubmittedAt =
      priorRevisionRecord?.firstSubmittedAt ||
      priorRevisionRecord?.submittedAt ||
      (priorSentMs > 0 ? new Date(priorSentMs).toISOString() : nowIso)

    const submittedRecord: HistoryRecord = {
      id: standardizedId,
      author: session?.displayName || "Staf Unit",
      type: "Sasaran Kinerja",
      title: `Sasaran Kinerja Tahun ${draftYear}`,
      period: `Tahun ${draftYear}`,
      unit: subUnit || unit,
      parentUnit: unit,
      subUnit: subUnit || unit,
      sentAt,
      submittedAt: nowIso,
      firstSubmittedAt: preservedFirstSubmittedAt,
      updatedAt: nowIso,
      status: "Menunggu",
      progress: 100,
      criteriaData: criteria,
      items: buildSasaranKinerjaItems(criteria),
      ...(priorRevisionRecord?.reviews?.length
        ? {
          reviews: [
            ...priorRevisionRecord.reviews,
            {
              id: crypto.randomUUID(),
              at: nowIso,
              actor: `${session?.displayName || "Staf Unit"} (staf)`,
              action: "Menunggu",
              notes: {},
            },
          ],
        }
        : {}),
    }

    const unitLabel = formatRecordUnitLabel(submittedRecord)
    const adminNotif = createAppNotification({
      recipient: "admin",
      category: priorRevisionRecord ? "revision_resubmitted" : "document_submitted",
      title: submittedRecord.title,
      message: `${unitLabel} · ${submittedRecord.period} menunggu verifikasi Admin.`,
      actor: `${submittedRecord.author || "Staf Unit"} (${unitLabel})`,
      targetMenu: "Verifikasi Sasaran Kinerja",
      recordId: submittedRecord.id,
      unitLabel,
      periodLabel: submittedRecord.period,
    })

    const liveDup = findDuplicatePair(
      extractFlatSasaranRows(stateRef.current.criteria).map((r, i) => ({
        ...r,
        rowNumber: i + 1,
      })),
    )
    if (liveDup) {
      submittingRef.current = false
      setSubmitting(false)
      setConfirmInfo(null)
      notify(
        `Baris #${liveDup[1]} duplikat persis dengan baris #${liveDup[0]}. Hapus atau ubah salah satu baris sebelum mengirim.`,
        "error",
      )
      return false
    }

    let saved: { ok: boolean; error?: string }
    let blockError = ""
    try {
      saved = await saveStateNow(
        (current) => {
          blockError = ""
          const livePeriodState = getPeriodState(
            current.periods[`${draftYear}-annual`],
            nowDate.getTime(),
          )
          const hasLiveRevision = current.records.some(
            (r) =>
              r.type === "Sasaran Kinerja" &&
              r.status === "Revisi" &&
              r.period === submittedRecord.period &&
              recordMatchesUnitCode(r, subUnit),
          )
          if (!livePeriodState.canSubmit && !hasLiveRevision) {
            blockError = `${describePeriodLockReason(
              current.periods[`${draftYear}-annual`],
              `Sasaran Kinerja Tahun ${draftYear}`,
              nowDate.getTime(),
            )} Hubungi Admin untuk membuka periode.`
            return current
          }
          const blockingExisting = current.records.find(
            (r) =>
              r.type === "Sasaran Kinerja" &&
              (r.status === "Menunggu" || r.status === "Disetujui") &&
              r.period === submittedRecord.period &&
              recordMatchesUnitCode(r, subUnit),
          )
          if (blockingExisting) {
            blockError =
              blockingExisting.status === "Disetujui"
                ? `Sasaran Kinerja Tahun ${draftYear} sudah berstatus Sudah Dilaporkan.`
                : `Sasaran Kinerja Tahun ${draftYear} sudah terkirim dan sedang menunggu verifikasi Admin.`
            return current
          }
          const removedDraftIds: Record<string, string> = {}
          const remaining = current.records.filter((r) => {
            const shouldDrop =
              r.type === "Sasaran Kinerja" &&
              (r.status === "Draf" ||
                r.status === "Revisi" ||
                r.id === standardizedId) &&
              r.period === submittedRecord.period &&
              recordMatchesUnitCode(r, subUnit)
            if (shouldDrop && r.id !== standardizedId) {
              removedDraftIds[r.id] = nowIso
            }
            return !shouldDrop
          })
          if (activeDraftId && activeDraftId !== standardizedId) {
            removedDraftIds[activeDraftId] = nowIso
          }
          const nextDeletedRecords = {
            ...(current.deletedRecordIds ?? {}),
            ...removedDraftIds,
          }
          delete nextDeletedRecords[standardizedId]
          let clearedNotifs = markNotificationsActedForRecord(
            current.notifications,
            standardizedId,
            ["revision_requested", "validation_cancelled"],
            "staff",
            subUnit || unit,
          )
          if (priorRevisionRecord && priorRevisionRecord.id !== standardizedId) {
            clearedNotifs = markNotificationsActedForRecord(
              clearedNotifs,
              priorRevisionRecord.id,
              ["revision_requested", "validation_cancelled"],
              "staff",
              subUnit || unit,
            )
          }
          return {
            ...current,
            targetDraft: false,
            records: promoteDraftToSubmitted(
              remaining,
              activeDraftId,
              submittedRecord,
            ),
            deletedRecordIds: nextDeletedRecords,
            notifications: appendNotifications(clearedNotifs, adminNotif),
          }
        },
        {
          action: priorRevisionRecord ? "sk_resubmitted" : "sk_submitted",
          entityType: "document",
          entityId: standardizedId,
          summary: `${unitLabel} mengirim ${submittedRecord.title} ke antrean verifikasi Admin.`,
        },
      )
    } finally {
      submittingRef.current = false
      setSubmitting(false)
      setConfirmInfo(null)
    }

    if (blockError) {
      notify(blockError, "error")
      return false
    }
    if (!saved.ok) {
      notify(
        saved.error ||
          "Gagal mengirim Sasaran Kinerja ke server. Periksa data atau koneksi Anda lalu coba lagi.",
        "error",
      )
      return false
    }

    stateRef.current = { criteria: [], draftYear, activeDraftId: null }
    setCriteriaState([])
    setActiveDraftId(null)
    setRevisionBaselineJson(null)
    setLastSavedAt("")
    setLastModifiedAt("")
    setAttempted(false)
    setSuccessInfo({
      title: "Sasaran Kinerja Berhasil Dikirim",
      subtitle:
        "Dokumen Sasaran Kinerja telah tersimpan di server dan masuk ke antrean verifikasi Admin.",
      documentTitle: submittedRecord.title,
      period: submittedRecord.period,
      unit: lockedOrg.unitLabel,
      sentAt,
      statusLabel: "Menunggu Verifikasi Admin",
    })
    return true
  }

  const updatedLabel = formatUpdatedAtLabel(lastSavedAt)
  const { primaryUnit, hierarchySubtitle } = formatUnitHierarchyDisplay(
    unit,
    subUnit,
    session,
  )
  const hasMeaningfulDraft = useMemo(
    () =>
      flatRows.some(
        (row) =>
          Boolean(row.strategicGoal.trim()) ||
          Boolean(row.programName.trim()) ||
          Boolean(row.sasaranText.trim()) ||
          Boolean(row.bulanMulai) ||
          Boolean(row.keterangan.trim()),
      ),
    [flatRows],
  )

  const isAnnualLockedByStatus =
    annualPrereq.status === "approved" || annualPrereq.status === "waiting"

  const statusTone: WorkflowStatusTone = isAnnualLockedByStatus
    ? annualPrereq.status === "approved"
      ? "approved"
      : "waiting"
    : activeDraftId !== null
      ? storageError
        ? "error"
        : "draft"
      : hasMeaningfulDraft
        ? "idle"
        : annualPrereq.status === "revision"
          ? "revision"
          : "idle"
  const statusText = isAnnualLockedByStatus
    ? annualPrereq.status === "approved"
      ? "Sudah Dilaporkan"
      : "Menunggu Verifikasi"
    : activeDraftId !== null
      ? storageError
        ? "Draf Belum Tersimpan"
        : "Draf Tersimpan"
      : hasMeaningfulDraft
        ? "Belum Disimpan"
        : annualPrereq.status === "revision"
          ? "Perlu Revisi"
          : "Belum Diisi"

  const workflowSteps: WorkflowStepItem[] = [
    {
      stepNumber: 1,
      label: "Penyusunan Draf",
      state:
        annualPrereq.status === "approved" || annualPrereq.status === "waiting"
          ? "done"
          : annualPrereq.status === "revision"
            ? "warning"
            : "active",
    },
    {
      stepNumber: 2,
      label: "Verifikasi Admin",
      state:
        annualPrereq.status === "approved"
          ? "done"
          : annualPrereq.status === "waiting"
            ? "active"
            : annualPrereq.status === "revision"
              ? "warning"
              : "upcoming",
    },
    {
      stepNumber: 3,
      label: "Sudah Dilaporkan",
      state: annualPrereq.status === "approved" ? "done" : "upcoming",
    },
    {
      stepNumber: 4,
      label: "Laporan Triwulan",
      state: annualPrereq.status === "approved" ? "active" : "upcoming",
    },
  ]

  const goalCodeMap = useMemo(
    () => buildGoalCodeLookup(strategicGoals),
    [strategicGoals],
  )

  const lockedAnnualRecord =
    annualPrereq.status === "approved"
      ? annualPrereq.approvedRecord
      : annualPrereq.status === "waiting"
        ? annualPrereq.latestRecord
        : undefined

  const lockedAnnualRows = useMemo<FlatSasaranRow[]>(() => {
    if (!lockedAnnualRecord) return []
    if (lockedAnnualRecord.criteriaData?.length) {
      return extractFlatSasaranRows(
        normalizeCriteriaList(lockedAnnualRecord.criteriaData),
      ).map((entry, idx) => ({
        ...entry,
        rowIndex: idx,
        rowNumber: idx + 1,
        isComplete: true,
      }))
    }
    if (lockedAnnualRecord.items?.length) {
      return getSasaranKinerjaDisplayRows(lockedAnnualRecord).map(
        (entry, idx) => ({
          criteriaId: `fallback-c-${idx}`,
          strategyId: `fallback-s-${idx}`,
          strategicGoalId: "",
          strategicGoal: entry.strategicGoal,
          programId: `fallback-p-${idx}`,
          programName: entry.programName,
          sasaranId: `fallback-t-${idx}`,
          sasaranText: entry.sasaran,
          bulanMulai: entry.bulanMulai,
          bulanSelesai: entry.bulanSelesai,
          keterangan: entry.keterangan === "-" ? "" : entry.keterangan,
          rowIndex: idx,
          rowNumber: entry.rowNumber,
          isComplete: true,
        }),
      )
    }
    return []
  }, [lockedAnnualRecord])

  const lockedAnnualMergeSpans = useMemo(
    () => computeTableMergeSpans(lockedAnnualRows),
    [lockedAnnualRows],
  )

  const isShowingApprovedView = Boolean(
    isAnnualLockedByStatus &&
    lockedAnnualRecord &&
    lockedAnnualRows.length > 0,
  )

  const displayRows = isShowingApprovedView ? lockedAnnualRows : flatRows
  const displayMergeSpans = isShowingApprovedView
    ? lockedAnnualMergeSpans
    : mergeSpans
  const displayCompleteness = isShowingApprovedView ? 100 : completeness

  const approvedUpdatedLabel =
    formatUpdatedAtLabel(lockedAnnualRecord?.updatedAt) ||
    lockedAnnualRecord?.sentAt ||
    ""

  const previewRecord = previewOpen
    ? isShowingApprovedView && lockedAnnualRecord
      ? lockedAnnualRecord
      : buildDraft(
        activeDraftId ?? "PRATINJAU-SEMENTARA",
        { criteria, draftYear },
        lastModifiedAt,
      )
    : null

  return (
    <div className="target-page">
      <WorkflowHeroCard
        title={`Sasaran Kinerja Tahun ${draftYear}`}
        statusLabel={statusText}
        statusTone={statusTone}
        unitLabel={primaryUnit}
        hierarchyLabel={hierarchySubtitle}
        session={session}
        stepperAriaLabel="Tahapan penyusunan sasaran kinerja"
        steps={workflowSteps}
        controls={
          <div className="workflow-select-group">
            <label
              className="workflow-select-control"
              htmlFor="sasaran-draft-year"
            >
              <Icon name="calendar" size={14} />
              <span className="sr-only">Tahun sasaran kinerja</span>
              <select
                id="sasaran-draft-year"
                name="draftYear"
                aria-label="Tahun sasaran kinerja"
                value={draftYear}
                onChange={(e) => handleChangeYear(e.target.value)}
              >
                {yearOptions.map((y) => {
                  const yState = getPeriodState(
                    data.periods[`${y}-annual`],
                    nowMs,
                  )
                  const tag = formatPeriodStatusTag(yState.status)
                  return (
                    <option key={y} value={y}>
                      Tahun {y} · {tag}
                    </option>
                  )
                })}
              </select>
            </label>
          </div>
        }
        metaRight={
          <div className="workflow-meta-stack">
            <span className="workflow-meta-item">
              <Icon name="calendar" size={14} />
              <span>
                Tenggat:{" "}
                <strong>{formatDeadlineSummary(annualPeriod, nowMs)}</strong>
              </span>
            </span>
            <span className="workflow-meta-item">
              <Icon name="clock" size={14} />
              <span>
                Terakhir diperbarui:{" "}
                {isShowingApprovedView ? (
                  <strong>{approvedUpdatedLabel || "Disahkan Admin"}</strong>
                ) : activeDraftId !== null ? (
                  storageError ? (
                    <strong className="workflow-error-text">
                      Gagal menyimpan ke penyimpanan browser
                    </strong>
                  ) : updatedLabel ? (
                    <strong>
                      <time dateTime={lastSavedAt}>{updatedLabel}</time>
                    </strong>
                  ) : (
                    <strong>Simpan otomatis aktif</strong>
                  )
                ) : (
                  <strong>Belum ada pembaruan</strong>
                )}
              </span>
            </span>
          </div>
        }
      />

      {hasSubmittedAnnual && annualPrereq.latestRecord && (
        <div
          className={`prerequisite-status-banner is-${annualPrereq.status}`}
          role="status"
        >
          <span className="prerequisite-status-icon" aria-hidden="true">
            <Icon
              name={annualPrereq.status === "approved" ? "check" : "clock"}
              size={16}
            />
          </span>
          <div className="prerequisite-banner-copy">
            <strong>
              {annualPrereq.status === "approved"
                ? `Sasaran Kinerja Tahun ${draftYear} Berstatus Sudah Dilaporkan`
                : annualPrereq.status === "revision"
                  ? `Sasaran Kinerja Tahun ${draftYear} Perlu Diperbaiki (Revisi)`
                  : `Sasaran Kinerja Tahun ${draftYear} Menunggu Verifikasi Admin`}
            </strong>
            <span>
              {annualPrereq.status === "approved"
                ? "Seluruh program kerja telah disinkronisasi otomatis ke lembar kerja Laporan Triwulan unit Anda."
                : annualPrereq.status === "revision"
                  ? "Data sebelumnya telah dimuat ulang. Perbaiki baris terkait di bawah lalu kirim ulang dokumen."
                  : `Dokumen (${formatDisplayDocumentCode(annualPrereq.latestRecord)}) sedang dalam antrean pemeriksaan Admin.`}
            </span>
            {annualPrereq.status === "revision" &&
              activeRevisionInfo &&
              activeRevisionInfo.entries.length > 0 && (
                <ul className="sk-revision-note-list">
                  {activeRevisionInfo.entries.map((entry, i) => (
                    <li key={`${entry.rowNumber ?? "g"}-${i}`}>
                      <strong>{entry.label}:</strong> {entry.note}
                    </li>
                  ))}
                </ul>
              )}
          </div>
          <div className="prerequisite-banner-actions">
            {annualPrereq.status === "approved" && onOpenTriwulan && (
              <button
                type="button"
                className="primary-button"
                onClick={onOpenTriwulan}
              >
                <span>Buka Laporan Triwulan</span>
                <Icon name="arrow" size={15} />
              </button>
            )}
            {annualPrereq.status === "revision" && onViewHistory && (
              <button
                type="button"
                className="secondary-button"
                onClick={onViewHistory}
              >
                Lihat di Riwayat
              </button>
            )}
          </div>
        </div>
      )}

      {isPeriodLocked && (
        <div className="period-lock-banner" role="status">
          <Icon name="clock" size={18} />
          <div>
            <strong>
              {activeDraftId !== null
                ? "Periode Terkunci untuk Pengiriman Baru"
                : "Periode Sasaran Kinerja Terkunci"}
            </strong>
            <span>
              {lockReason}{" "}
              {activeDraftId !== null
                ? "Draf tersimpan masih dapat ditinjau, namun pengiriman baru menunggu pembukaan jadwal Admin."
                : "Pilih tahun periode yang berstatus Dibuka atau hubungi Admin."}
            </span>
          </div>
        </div>
      )}

      <section className="panel matrix-grid-panel">
        <div className="matrix-grid-toolbar">
          <div className="matrix-grid-toolbar-copy">
            <h2>
              Tabel Sasaran Kinerja Unit{" "}
              {!isShowingApprovedView && (
                <span className="toolbar-mode-note">6 Kolom Resmi</span>
              )}
            </h2>
            <p>
              Susun program kerja dan sasaran kinerja tahunan unit sebelum masuk
              ke Laporan Triwulan. <strong>Catatan eviden:</strong> unggah bukti
              dukung tidak diwajibkan pada tahap Sasaran Kinerja (RKA); bukti
              dukung dilampirkan saat pengisian realisasi Laporan Triwulan.
            </p>
          </div>
          {!isShowingApprovedView && (
            <div className="matrix-grid-toolbar-actions">
              <button
                type="button"
                className="primary-button"
                disabled={isLockedForNewInput}
                onClick={openCreateModal}
              >
                <Icon name="plus" size={15} />
                <span>Tambah Program / Sasaran</span>
              </button>
            </div>
          )}
        </div>

        <div className="official-grid-scroll" data-lenis-prevent>
          <table className="sasaran-green-table">
            <thead>
              <tr>
                {SASARAN_KINERJA_HEADERS.map((col, idx) => (
                  <th
                    key={col.label}
                    className={
                      [
                        "col-no",
                        "col-goal",
                        "col-program",
                        "col-sasaran",
                        "col-months",
                        "col-notes",
                        "col-actions",
                      ][idx]
                    }
                    title={col.title}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {displayRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="matrix-empty-cell">
                    <div className="matrix-empty-state">
                      <div className="matrix-empty-icon" aria-hidden="true">
                        <Icon
                          name={
                            annualPrereq.status === "approved"
                              ? "check"
                              : "filePlus"
                          }
                          size={22}
                        />
                      </div>
                      <strong>
                        {annualPrereq.status === "approved"
                          ? `Belum Ada Pengajuan Tambahan untuk Tahun ${draftYear}`
                          : `Belum Ada Sasaran Kinerja Tahun ${draftYear}`}
                      </strong>
                      <p>
                        {annualPrereq.status === "approved" ? (
                          <>
                            Gunakan <strong>+ Tambah Program / Sasaran</strong> di
                            kanan atas hanya jika perlu menambah target baru.
                          </>
                        ) : (
                          "Tambahkan program kerja dan sasaran kinerja agar dapat diverifikasi Admin serta disinkronkan ke Laporan Triwulan."
                        )}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                displayRows.map((row, idx) => {
                  const span = displayMergeSpans[idx]
                  const rowInvalid =
                    !isShowingApprovedView && attempted && !row.isComplete
                  const goalCode = resolveGoalCode(
                    goalCodeMap,
                    row.strategicGoalId,
                    row.strategicGoal,
                  )
                  const rowRevNotes =
                    !isShowingApprovedView && activeRevisionInfo
                      ? (activeRevisionInfo.rowNotes.get(row.rowNumber) ?? [])
                      : []
                  return (
                    <tr
                      key={row.sasaranId || `row-${idx}`}
                      className={[
                        "matrix-clickable-row",
                        rowInvalid && "is-row-invalid",
                        rowRevNotes.length > 0 && "is-row-revision",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() =>
                        isShowingApprovedView || isLockedForNewInput
                          ? setDetailRow(row)
                          : openEditRowModal(row, span.groupNumber)
                      }
                    >
                      {span.noSpan > 0 && (
                        <td
                          className="col-no is-merged-cell"
                          rowSpan={span.noSpan}
                        >
                          {span.groupNumber}
                        </td>
                      )}
                      {span.goalSpan > 0 && (
                        <td
                          className="col-goal is-merged-cell"
                          rowSpan={span.goalSpan}
                        >
                          {goalCode && (
                            <span className="cell-goal-code">{goalCode}</span>
                          )}
                          <strong>{row.strategicGoal || "-"}</strong>
                        </td>
                      )}
                      {span.programSpan > 0 && (
                        <td
                          className="col-program is-merged-cell"
                          rowSpan={span.programSpan}
                        >
                          <strong>{row.programName || "-"}</strong>
                        </td>
                      )}
                      <td className="col-sasaran">
                        <span>{row.sasaranText || "-"}</span>
                      </td>
                      <td className="col-months">
                        <span className="month-range-text">
                          {formatBulanPelaksanaan(
                            row.bulanMulai,
                            row.bulanSelesai,
                          )}
                        </span>
                      </td>
                      <td className="col-notes">
                        <span>{row.keterangan || "-"}</span>
                        {rowRevNotes.length > 0 && (
                          <div className="sk-inline-revision-note" role="note">
                            <strong>Catatan Revisi:</strong>{" "}
                            <span>{rowRevNotes.join(" · ")}</span>
                          </div>
                        )}
                      </td>
                      <td
                        className="col-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="matrix-row-actions">
                          {isShowingApprovedView || isLockedForNewInput ? (
                            <>
                              <button
                                type="button"
                                className="matrix-icon-btn is-locked"
                                title="Lihat Detail"
                                aria-label={`Lihat detail sasaran nomor ${span.groupNumber}`}
                                onClick={() => setDetailRow(row)}
                              >
                                <Icon name="eye" size={15} />
                              </button>
                              <span
                                className="row-lock-glyph"
                                title={
                                  isShowingApprovedView
                                    ? annualPrereq.status === "approved"
                                      ? "Sudah Dilaporkan · Terkunci"
                                      : "Terkirim · Terkunci"
                                    : "Periode Terkunci · Baca-saja"
                                }
                                aria-label="Terkunci dan tidak dapat diedit"
                              >
                                <Icon name="lock" size={14} />
                              </span>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="matrix-icon-btn"
                                title={`Edit sasaran pada Program Kerja No. ${span.groupNumber}`}
                                aria-label={`Edit sasaran pada nomor ${span.groupNumber}`}
                                onClick={() =>
                                  openEditRowModal(row, span.groupNumber)
                                }
                              >
                                <Icon name="note" size={15} />
                              </button>
                              <button
                                type="button"
                                className="matrix-icon-btn is-add"
                                title={`Tambah sasaran kinerja pada Program Kerja No. ${span.groupNumber}`}
                                aria-label={`Tambah sasaran kinerja pada nomor ${span.groupNumber}`}
                                onClick={() =>
                                  openAddSasaranToProgram(row, span.groupNumber)
                                }
                              >
                                <Icon name="plusCircle" size={15} />
                              </button>
                              <button
                                type="button"
                                className="matrix-icon-btn is-danger"
                                title={`Hapus sasaran pada nomor ${span.groupNumber}`}
                                aria-label={`Hapus sasaran pada nomor ${span.groupNumber}`}
                                onClick={() => setPendingDeleteRow(row)}
                              >
                                <Icon name="trash" size={15} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="report-actions">
        <span className="report-actions-status">
          <span
            className={`actions-dot ${displayRows.length === 0
                ? "is-empty"
                : displayCompleteness === 100
                  ? "is-ready"
                  : "is-partial"
              }`}
            aria-hidden="true"
          />
          <span>
            {displayRows.length} baris sasaran · Kelengkapan{" "}
            <strong>{displayCompleteness}%</strong>
          </span>
        </span>
        <div>
          <button
            type="button"
            className="secondary-button preview-button"
            disabled={displayRows.length === 0}
            onClick={() =>
              setPrintPreviewRecord(
                isShowingApprovedView && lockedAnnualRecord
                  ? lockedAnnualRecord
                  : buildDraft(
                    activeDraftId ?? "PRATINJAU-SEMENTARA",
                    { criteria, draftYear },
                    lastModifiedAt,
                  ),
              )
            }
          >
            <Icon name="eye" size={15} /> Pratinjau
          </button>
          {!isShowingApprovedView && (
            <>
              <button
                type="button"
                className="secondary-button"
                disabled={isLockedForNewInput || flatRows.length === 0}
                onClick={saveDraft}
              >
                Simpan Draf
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={isPeriodLocked || flatRows.length === 0}
                onClick={requestSubmit}
              >
                Kirim Sasaran <Icon name="send" size={14} />
              </button>
            </>
          )}
        </div>
      </div>

      <AnimatePresence>
        {modalState && (
          <motion.div
            className="submit-success-overlay sasaran-row-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sasaran-modal-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <motion.div
              className="triwulan-row-modal is-clean-form-modal"
              initial={{ opacity: 0, y: 18, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              <header className="triwulan-row-modal-head">
                <div>
                  <h2 id="sasaran-modal-title">
                    {modalState.mode === "edit"
                      ? "Edit Program Kerja"
                      : modalState.mode === "addSasaranToProgram"
                        ? "Tambah Sasaran pada Program Kerja"
                        : "Tambah Program Kerja"}
                  </h2>
                  <p className="clean-modal-subtitle">
                    {modalState.mode === "addSasaranToProgram"
                      ? `Tambahkan rincian sasaran pada baris No. ${modalState.groupNumber ?? 1} untuk ${primaryUnit}`
                      : `Lengkapi rincian sasaran kinerja untuk ${primaryUnit}`}
                  </p>
                </div>
                <button
                  type="button"
                  className="triwulan-modal-close"
                  aria-label="Tutup jendela pengisian"
                  onClick={() => {
                    setModalState(null)
                    setModalError("")
                  }}
                >
                  <Icon name="x" size={18} />
                </button>
              </header>

              <div
                className="triwulan-row-modal-body"
                ref={modalBodyRef}
                data-lenis-prevent
              >
                {modalError && (
                  <div className="login-error" role="alert">
                    <span aria-hidden="true">!</span>
                    <span>{modalError}</span>
                  </div>
                )}

                {modalState.mode === "edit" &&
                  activeRevisionInfo &&
                  typeof modalState.rowIndex === "number" &&
                  (() => {
                    const specificNotes =
                      activeRevisionInfo.rowNotes.get(modalState.rowIndex + 1) ??
                      []
                    if (specificNotes.length === 0) return null
                    return (
                      <div className="triwulan-modal-revision-note" role="note">
                        <Icon name="alert" size={16} />
                        <div>
                          <strong>
                            Catatan Verifikator ({activeRevisionInfo.actor})
                          </strong>
                          <span>{specificNotes.join(" · ")}</span>
                        </div>
                      </div>
                    )
                  })()}

                {modalState.mode === "addSasaranToProgram" ? (
                  <div className="locked-program-context-box">
                    <div className="locked-program-context-head">
                      <span className="locked-program-badge">
                        <Icon name="lock" size={13} />
                        <span>
                          Terkunci pada Baris No. {modalState.groupNumber ?? 1}{" "}
                          (Satu Baris Merge Cell)
                        </span>
                      </span>
                      <button
                        type="button"
                        className="switch-new-row-btn"
                        onClick={() =>
                          setModalState((prev) =>
                            prev
                              ? {
                                ...prev,
                                mode: "create",
                                groupNumber: undefined,
                                rowIndex: undefined,
                              }
                              : prev,
                          )
                        }
                      >
                        Buat Nomor Baru?
                      </button>
                    </div>
                    <div className="inherited-rka-summary">
                      <div>
                        <span>No. Baris Program</span>
                        <strong>
                          No. {modalState.groupNumber ?? 1} (Menyatu Otomatis)
                        </strong>
                      </div>
                      <div>
                        <span>Program Kerja (Terkunci)</span>
                        <strong>{modalState.programName || "-"}</strong>
                      </div>
                      <div style={{ gridColumn: "1 / -1" }}>
                        <span>Sasaran Strategis (Terkunci)</span>
                        <strong>{modalState.strategicGoal || "-"}</strong>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {modalState.mode === "edit" && (
                      <div className="modal-row-scope-hint">
                        <Icon name="layers" size={15} />
                        <span>
                          Perubahan Sasaran Strategis atau Program Kerja pada
                          jendela ini hanya berlaku untuk item sasaran ini dan
                          tidak menimpa sasaran lain.
                        </span>
                      </div>
                    )}

                    <label
                      className="modal-form-field"
                      htmlFor="modal-strategic-goal"
                    >
                      <span>
                        Sasaran Strategis <b>*</b>
                      </span>
                      <select
                        id="modal-strategic-goal"
                        name="strategicGoal"
                        value={modalState.strategicGoal}
                        onChange={(e) => {
                          const selectedName = e.target.value
                          const found = strategicGoals.find(
                            (g) => g.name === selectedName,
                          )
                          setModalState((prev) =>
                            prev
                              ? {
                                ...prev,
                                strategicGoalId: found?.id ?? "",
                                strategicGoal: selectedName,
                              }
                              : prev,
                          )
                        }}
                      >
                        <option value="">-- Pilih Sasaran Strategis --</option>
                        {strategicGoals
                          .filter((goal) => goal.active !== false)
                          .map((goal) => (
                            <option key={goal.id} value={goal.name}>
                              {formatStrategicGoalDropdownLabel(goal)}
                            </option>
                          ))}
                        {modalState.strategicGoal &&
                          !strategicGoals.some(
                            (g) =>
                              g.active !== false &&
                              g.name === modalState.strategicGoal,
                          ) && (
                            <option value={modalState.strategicGoal} disabled>
                              {modalState.strategicGoal} (Dihapus / Nonaktif - pilih yang aktif)
                            </option>
                          )}
                      </select>
                    </label>

                    <label
                      className="modal-form-field"
                      htmlFor="modal-program-kerja"
                    >
                      <div className="field-label-with-counter">
                        <span>
                          Program Kerja <b>*</b>
                        </span>
                        <small className="char-counter">
                          {modalState.programName.length}/240
                        </small>
                      </div>
                      <input
                        id="modal-program-kerja"
                        name="programName"
                        type="text"
                        maxLength={240}
                        list="existing-program-kerja-list"
                        placeholder="Contoh: Pemutakhiran Perangkat Laboratorium..."
                        value={modalState.programName}
                        onChange={(e) =>
                          setModalState((prev) =>
                            prev
                              ? { ...prev, programName: e.target.value }
                              : prev,
                          )
                        }
                      />
                      {existingProgramSuggestions.length > 0 && (
                        <datalist id="existing-program-kerja-list">
                          {existingProgramSuggestions.map((prog) => (
                            <option key={prog} value={prog} />
                          ))}
                        </datalist>
                      )}
                    </label>
                  </>
                )}

                <label
                  className="modal-form-field"
                  htmlFor="modal-sasaran-text"
                >
                  <div className="field-label-with-counter">
                    <span>
                      Sasaran Kinerja <b>*</b>
                    </span>
                    <small className="char-counter">
                      {modalState.sasaranText.length}/500
                    </small>
                  </div>
                  <textarea
                    id="modal-sasaran-text"
                    name="sasaranText"
                    rows={3}
                    maxLength={500}
                    autoFocus={modalState.mode === "addSasaranToProgram"}
                    placeholder="Uraikan target/indikator capaian yang terukur..."
                    value={modalState.sasaranText}
                    onChange={(e) =>
                      setModalState((prev) =>
                        prev ? { ...prev, sasaranText: e.target.value } : prev,
                      )
                    }
                  />
                </label>

                <div className="modal-form-two-col">
                  <label
                    className="modal-form-field"
                    htmlFor="modal-bulan-mulai"
                  >
                    <span>
                      Bulan Mulai <b>*</b>
                    </span>
                    <input
                      id="modal-bulan-mulai"
                      name="bulanMulai"
                      type="month"
                      min={`${draftYear}-01`}
                      max={`${draftYear}-12`}
                      value={modalState.bulanMulai}
                      onChange={(e) =>
                        setModalState((prev) =>
                          prev ? { ...prev, bulanMulai: e.target.value } : prev,
                        )
                      }
                    />
                  </label>

                  <label
                    className="modal-form-field"
                    htmlFor="modal-bulan-selesai"
                  >
                    <span>
                      Bulan Selesai <b>*</b>
                    </span>
                    <input
                      id="modal-bulan-selesai"
                      name="bulanSelesai"
                      type="month"
                      min={modalState.bulanMulai || `${draftYear}-01`}
                      max={`${draftYear}-12`}
                      value={modalState.bulanSelesai}
                      onChange={(e) =>
                        setModalState((prev) =>
                          prev
                            ? { ...prev, bulanSelesai: e.target.value }
                            : prev,
                        )
                      }
                    />
                  </label>
                </div>

                <label className="modal-form-field" htmlFor="modal-keterangan">
                  <div className="field-label-with-counter">
                    <span>Keterangan</span>
                    <small className="char-counter">
                      {modalState.keterangan.length}/400
                    </small>
                  </div>
                  <textarea
                    id="modal-keterangan"
                    name="keterangan"
                    rows={2}
                    maxLength={400}
                    placeholder="Catatan pendukung atau unit terkait (opsional)"
                    value={modalState.keterangan}
                    onChange={(e) =>
                      setModalState((prev) =>
                        prev ? { ...prev, keterangan: e.target.value } : prev,
                      )
                    }
                  />
                </label>
              </div>

              <footer className="triwulan-row-modal-foot">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setModalState(null)
                    setModalError("")
                  }}
                >
                  Batal
                </button>
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => applyModalChanges(false)}
                >
                  {modalState.mode === "edit"
                    ? "Simpan Perubahan"
                    : modalState.mode === "addSasaranToProgram"
                      ? "Simpan Sasaran"
                      : "Simpan Program"}
                </button>
              </footer>
            </motion.div>
            <button
              type="button"
              className="overlay-close"
              aria-label="Tutup jendela pengisian"
              onClick={() => {
                setModalState(null)
                setModalError("")
              }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <RowDetailModal
        open={Boolean(detailRow)}
        title="Detail Sasaran Kinerja"
        statusText={
          isShowingApprovedView
            ? "Sudah Dilaporkan · Terkunci"
            : annualPrereq.status === "waiting"
              ? "Menunggu Verifikasi"
              : annualPrereq.status === "revision"
                ? "Perlu Revisi"
                : "Draf Sasaran Kinerja"
        }
        statusTone={
          isShowingApprovedView
            ? "approved"
            : annualPrereq.status === "waiting"
              ? "progress"
              : annualPrereq.status === "revision"
                ? "late"
                : "draft"
        }
        onClose={() => setDetailRow(null)}
      >
        {detailRow && (
          <>
            <div className="row-detail-field">
              <span className="row-detail-label">Sasaran Strategis</span>
              <div className="row-detail-goal-line">
                {(() => {
                  const code = resolveGoalCode(
                    goalCodeMap,
                    detailRow.strategicGoalId,
                    detailRow.strategicGoal,
                  )
                  return code ? (
                    <span className="cell-goal-code is-inline">{code}</span>
                  ) : null
                })()}
                <strong>{detailRow.strategicGoal || "-"}</strong>
              </div>
            </div>
            <div className="row-detail-field">
              <span className="row-detail-label">Program Kerja</span>
              <strong>{detailRow.programName || "-"}</strong>
            </div>
            <div className="row-detail-field">
              <span className="row-detail-label">Sasaran Kinerja</span>
              <p>{detailRow.sasaranText || "-"}</p>
            </div>
            <div className="row-detail-grid">
              <div className="row-detail-field">
                <span className="row-detail-label">Bulan Pelaksanaan</span>
                <strong>
                  {formatBulanPelaksanaan(
                    detailRow.bulanMulai,
                    detailRow.bulanSelesai,
                  )}
                </strong>
              </div>
              <div className="row-detail-field">
                <span className="row-detail-label">Keterangan</span>
                <p>{detailRow.keterangan || "-"}</p>
              </div>
            </div>
          </>
        )}
      </RowDetailModal>

      {pendingDeleteRow && (
        <div
          className="submit-success-overlay sasaran-delete-confirm-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sasaran-delete-confirm-title"
        >
          <div className="admin-undo-dialog">
            <header className="admin-undo-head">
              <span className="admin-undo-icon" aria-hidden="true">
                <Icon name="trash" size={20} />
              </span>
              <div>
                <h2 id="sasaran-delete-confirm-title">Hapus Baris Sasaran Kinerja?</h2>
                <p>{pendingDeleteRow.programName || "Program Kerja"}</p>
              </div>
            </header>
            <p className="admin-undo-copy">
              Baris sasaran <strong>"{pendingDeleteRow.sasaranText || "-"}"</strong> akan
              dihapus dari tabel Sasaran Kinerja Tahun {draftYear}. Tindakan ini
              tidak menghapus dokumen yang sudah dikirim sebelumnya.
            </p>
            <footer className="admin-undo-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setPendingDeleteRow(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="admin-undo-confirm-btn"
                onClick={() => {
                  removeFlatRow(pendingDeleteRow)
                  setPendingDeleteRow(null)
                  notify("Baris Sasaran Kinerja berhasil dihapus.")
                }}
              >
                <Icon name="trash" size={15} />
                <span>Ya, Hapus Baris</span>
              </button>
            </footer>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup konfirmasi hapus baris"
            onClick={() => setPendingDeleteRow(null)}
          />
        </div>
      )}

      <DetailModal
        record={previewRecord}
        isDraftPreview={!isShowingApprovedView}
        onClose={() => setPreviewOpen(false)}
        onExportExcel={(rec) => notify(exportRecordExcel(rec))}
        onPrintPreview={(rec) => {
          setPreviewOpen(false)
          setPrintPreviewRecord(rec)
        }}
      />

      <PrintPreviewModal
        record={printPreviewRecord}
        variant="modal"
        onClose={() => setPrintPreviewRecord(null)}
        headerTitle={`Pratinjau Cetak - Sasaran Kinerja Tahun ${draftYear}`}
      />

      <SubmitConfirmModal
        info={confirmInfo}
        busy={submitting}
        onCancel={() => {
          if (!submitting) setConfirmInfo(null)
        }}
        onConfirm={() => {
          void commitSubmit()
        }}
      />
      <SubmitSuccessModal
        info={successInfo}
        onClose={() => setSuccessInfo(null)}
        onViewHistory={
          onViewHistory
            ? () => {
              setSuccessInfo(null)
              onViewHistory()
            }
            : undefined
        }
      />
    </div>
  )
}

export default InputSasaranKinerja

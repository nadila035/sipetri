import { useEffect, useMemo, useRef, useState } from "react"
import type { SetStateAction } from "react"
import { AnimatePresence, motion } from "motion/react"
import {
  compareQuarters,
  deadlineCutoff,
  describePeriodLockReason,
  formatDeadlineSummary,
  formatPeriodStatusTag,
  formatStatusLabel,
  getPeriodState,
  isPeriodClosedForOverdue,
  quarterFromMonth,
  resolveEffectiveOriginalDeadline,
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
import {
  RowDetailModal,
  type RowDetailStatusTone,
} from "../components/RowDetailModal"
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
  buildTriwulanItems,
  formatUpdatedAtLabel,
  normalizeTriwulanPrograms,
  promoteDraftToSubmitted,
  upsertDraftRecord,
} from "../utils/drafts"
import {
  buildTriwulanDocumentCode,
  computeTableMergeSpans,
  formatBulanPelaksanaan,
  formatDisplayDocumentCode,
  resolveCompletionLabel,
  resolveEffectiveTriwulanLateStatus,
} from "../utils/format"
import { getTriwulanColumnHeaders } from "../utils/tableColumns"
import { getReviewRowTargets } from "../utils/review"
import { exportRecordExcel } from "../utils/exportExcel"
import {
  collectPriorQuarterTimeline,
  computeLateStatus,
  getUnitAnnualPrerequisiteState,
  recordMatchesUnitCode,
  stripLegacyCompletionNote,
  syncTriwulanFromApprovedAnnual,
  triwulanRowKey,
} from "../utils/annualSources"
import {
  checkEvidenceLink,
  describePercentValidationError,
  isUploadedEvidenceUrl,
  isValidEvidenceLink,
  normalizePercentString,
  parsePercentValue,
  sanitizePercentInput,
} from "../utils/triwulanInput"
import {
  EvidencePreviewModal,
  type EvidencePreviewTarget,
} from "../components/EvidencePreviewModal"
import {
  getSessionLockedOrganization,
  recordBelongsToSession,
} from "../utils/auth"
import { useAuth } from "../AuthContext"
import {
  appendNotifications,
  createAppNotification,
  formatRecordUnitLabel,
  markNotificationsActedForRecord,
} from "../utils/notifications"
import { parseSentAtTimestamp } from "../utils/organizations"
import {
  findUnitQuarterSubmittedTimestamp,
  reconstructTriwulanProgramsFromItems,
  resolveRecordSubmittedTimestamp,
} from "../utils/statusRules"
import type {
  EvidenceAttachment,
  HistoryRecord,
  NotifyFn,
  TriwulanProgramItem,
  TriwulanSasaranItem,
} from "../types"

type InputLaporanTriwulanProps = {
  notify: NotifyFn
  resumeDraftId?: string | null
  requestedPeriod?: { year: string; quarter: string; seq: number } | null
  onViewHistory?: () => void
  onOpenSasaranKinerja?: () => void
}

function inferEvidenceMimeType(file: File): string {
  const raw = (file.type || "").split(";")[0]?.trim().toLowerCase() ?? ""
  if (raw && raw !== "application/octet-stream") return raw
  const lower = file.name.trim().toLowerCase()
  if (lower.endsWith(".pdf")) return "application/pdf"
  if (lower.endsWith(".png")) return "image/png"
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg"
  if (lower.endsWith(".webp")) return "image/webp"
  if (lower.endsWith(".doc")) return "application/msword"
  if (lower.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  }
  if (lower.endsWith(".xls")) return "application/vnd.ms-excel"
  if (lower.endsWith(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  }
  return "application/octet-stream"
}

function parseResumePeriod(
  period: string,
  fallbackQuarter: string,
  fallbackYear: string,
) {
  return {
    quarter:
      period.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]?.toUpperCase() ??
      fallbackQuarter,
    year: period.match(/\b(\d{4})\b/)?.[1] ?? fallbackYear,
  }
}

type GridFilterMode = "all" | "active" | "late" | "locked"

type FlatTriwulanRow = {
  rowNumber: number
  pIdx: number
  sIdx: number
  programId: string
  sasaranId: string
  strategicGoal: string
  programName: string
  sasaran: TriwulanSasaranItem
  startQuarter: string
  targetQuarter: string
  isFutureScheduled: boolean
  isComplete: boolean
}

type RowModalState = {
  rowNumber: number
  pIdx: number
  sIdx: number
  sasaranId: string
  rowKey: string
  strategicGoal: string
  programName: string
  target: string
  monthStart: string
  monthEnd: string
  startQuarter: string
  targetQuarter: string
  priorPercentage: number
  carryOverFromQuarter?: string
  isLockedCompleted: boolean
  completedInQuarter?: string
  stage: string
  realization: string
  percentage: string
  obstacle: string
  solution: string
  solutionTime: string
  notes: string
  evidence: string
  evidenceFile?: EvidenceAttachment
}

export function InputLaporanTriwulan({
  notify,
  resumeDraftId = null,
  requestedPeriod = null,
  onViewHistory,
  onOpenSasaranKinerja,
}: InputLaporanTriwulanProps) {
  const { data, setData, saveStateNow, storageError, nowMs } = useReporting()
  const { session } = useAuth()
  const lockedOrg = getSessionLockedOrganization(session)
  const unit = lockedOrg.unit
  const subUnit = lockedOrg.subUnit

  const isPeriodLockedBySubmission = (
    targetYear: string,
    targetQuarter: string,
  ) =>
    data.records.some(
      (record) =>
        record.type === "Laporan Triwulan" &&
        ((record.unsubmittedClosed && record.status === "Disetujui") ||
          (!record.unsubmittedClosed &&
            (record.status === "Menunggu" || record.status === "Disetujui"))) &&
        record.period === `Triwulan ${targetQuarter} · ${targetYear}` &&
        recordMatchesUnitCode(record, subUnit),
    )

  const findDraftForPeriod = (targetYear: string, targetQuarter: string) => {
    if (isPeriodLockedBySubmission(targetYear, targetQuarter)) return undefined
    return data.records.find(
      (record) =>
        record.type === "Laporan Triwulan" &&
        record.status === "Draf" &&
        record.period === `Triwulan ${targetQuarter} · ${targetYear}` &&
        recordMatchesUnitCode(record, subUnit),
    )
  }

  const findRevisionForPeriod = (targetYear: string, targetQuarter: string) => {
    if (isPeriodLockedBySubmission(targetYear, targetQuarter)) return undefined
    return data.records.find(
      (record) =>
        record.type === "Laporan Triwulan" &&
        record.status === "Revisi" &&
        record.period === `Triwulan ${targetQuarter} · ${targetYear}` &&
        recordMatchesUnitCode(record, subUnit),
    )
  }

  const requestedResumeRecord = resumeDraftId
    ? data.records.find(
      (record) =>
        record.id === resumeDraftId &&
        record.type === "Laporan Triwulan" &&
        record.status === "Draf" &&
        recordBelongsToSession(record, session),
    )
    : undefined

  const requestedResumePeriod = requestedResumeRecord
    ? parseResumePeriod(requestedResumeRecord.period, data.quarter, data.year)
    : null

  const targetInitYear = requestedPeriod?.year ?? data.year
  const targetInitQuarter = requestedPeriod?.quarter ?? data.quarter

  const resumeRecord =
    requestedResumeRecord &&
      (!requestedResumePeriod ||
        !isPeriodLockedBySubmission(
          requestedResumePeriod.year,
          requestedResumePeriod.quarter,
        ))
      ? requestedResumeRecord
      : !resumeDraftId
        ? findDraftForPeriod(targetInitYear, targetInitQuarter)
        : undefined

  const initialPeriod = requestedPeriod
    ? { quarter: requestedPeriod.quarter, year: requestedPeriod.year }
    : resumeRecord
      ? parseResumePeriod(resumeRecord.period, data.quarter, data.year)
      : { quarter: data.quarter, year: data.year }

  const [quarter, setQuarterState] = useState<string>(initialPeriod.quarter)
  const [year, setYearState] = useState<string>(initialPeriod.year)
  const [activeDraftId, setActiveDraftId] = useState<string | null>(
    () => resumeRecord?.id ?? null,
  )
  const [lastSavedAt, setLastSavedAt] = useState<string>(
    () => resumeRecord?.updatedAt ?? "",
  )
  const [lastModifiedAt, setLastModifiedAt] = useState<string>(
    () => resumeRecord?.updatedAt ?? "",
  )

  const prereq = getUnitAnnualPrerequisiteState(data.records, year, subUnit)

  const [programs, setProgramsState] = useState<TriwulanProgramItem[]>(() => {
    const initialRevision = !resumeRecord
      ? findRevisionForPeriod(initialPeriod.year, initialPeriod.quarter)
      : undefined
    const baseSource = resumeRecord ?? initialRevision
    const base = baseSource?.triwulanPrograms?.length
      ? normalizeTriwulanPrograms(baseSource.triwulanPrograms)
      : []
    const initPrereq = getUnitAnnualPrerequisiteState(
      data.records,
      initialPeriod.year,
      subUnit,
    )
    if (initPrereq.approvedRecord) {
      return syncTriwulanFromApprovedAnnual({
        existingPrograms: base,
        approvedRecord: initPrereq.approvedRecord,
        allRecords: data.records,
        year: initialPeriod.year,
        quarter: initialPeriod.quarter,
        unitCode: subUnit,
        periods: data.periods,
        nowMs,
      })
    }
    return base
  })

  const [gridFilter, setGridFilter] = useState<GridFilterMode>("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [modalState, setModalState] = useState<RowModalState | null>(null)
  const [modalError, setModalError] = useState("")
  const [uploadingEvidence, setUploadingEvidence] = useState(false)
  const [pendingRemovedEvidenceIds, setPendingRemovedEvidenceIds] = useState<
    string[]
  >([])
  const [confirmClearObstaclesAt100, setConfirmClearObstaclesAt100] =
    useState(false)
  const [confirmRemoveEvidence, setConfirmRemoveEvidence] = useState(false)
  const [evidencePreview, setEvidencePreview] =
    useState<EvidencePreviewTarget | null>(null)
  const [detailRow, setDetailRow] = useState<FlatTriwulanRow | null>(null)
  const [dirtyWithoutDraft, setDirtyWithoutDraft] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [printPreviewRecord, setPrintPreviewRecord] =
    useState<HistoryRecord | null>(null)
  const [confirmInfo, setConfirmInfo] = useState<SubmitConfirmInfo | null>(null)
  const [successInfo, setSuccessInfo] = useState<SubmitSuccessInfo | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const [savingRow, setSavingRow] = useState(false)
  const savingRowRef = useRef(false)
  const modalBodyRef = useRef<HTMLDivElement | null>(null)

  const showModalError = (msg: string) => {
    setModalError(msg)
    if (modalBodyRef.current) {
      modalBodyRef.current.scrollTop = 0
    }
  }

  const closeRowModal = (force = false) => {
    if (!force && (savingRowRef.current || uploadingEvidence)) return
    setModalState(null)
    setModalError("")
    setPendingRemovedEvidenceIds([])
    setConfirmClearObstaclesAt100(false)
    setConfirmRemoveEvidence(false)
  }

  useDialog(
    Boolean(modalState),
    () => {
      if (!evidencePreview && !confirmRemoveEvidence && !savingRowRef.current) {
        closeRowModal()
      }
    },
    ".triwulan-row-modal-overlay",
    { animate: false },
  )

  useDialog(
    confirmRemoveEvidence,
    () => setConfirmRemoveEvidence(false),
    ".tw-evidence-delete-overlay",
  )

  const quarterDescriptions: Record<string, string> = {
    I: "Jan - Mar",
    II: "Apr - Jun",
    III: "Jul - Sep",
    IV: "Okt - Des",
  }

  const key = `${year}-${quarter}`
  const currentPeriod = data.periods[key]
  const periodState = getPeriodState(currentPeriod, nowMs)
  const isPeriodLocked = !periodState.canSubmit
  const isLockedForNewInput = isPeriodLocked
  const lockReason = describePeriodLockReason(
    currentPeriod,
    `Triwulan ${quarter} Tahun ${year}`,
    nowMs,
  )
  const updatedLabel = formatUpdatedAtLabel(lastSavedAt)

  const stateRef = useRef({ programs, quarter, year, activeDraftId })
  stateRef.current = { programs, quarter, year, activeDraftId }

  // Real-time reactive sync whenever Admin approves Sasaran Kinerja or prior quarters update
  // Deliberately omits nowMs so 15-second ticks never clobber an active edit or modal.
  const latestNowMsRef = useRef(nowMs)
  latestNowMsRef.current = nowMs
  useEffect(() => {
    if (!prereq.approvedRecord || savingRowRef.current) return
    setProgramsState((prev) => {
      const synced = syncTriwulanFromApprovedAnnual({
        existingPrograms: prev,
        approvedRecord: prereq.approvedRecord!,
        allRecords: data.records,
        year,
        quarter,
        unitCode: subUnit,
        periods: data.periods,
        nowMs: latestNowMsRef.current,
      })
      stateRef.current.programs = synced
      return synced
    })
  }, [prereq.approvedRecord, data.records, data.periods, year, quarter, subUnit])

  const priorTimeline = useMemo(
    () => collectPriorQuarterTimeline(data.records, year, subUnit, quarter),
    [data.records, year, subUnit, quarter],
  )

  // Any edit inside the form dismisses the previous validation message.
  useEffect(() => {
    setModalError("")
  }, [modalState])

  const isRowFullyDone = (s: TriwulanSasaranItem) =>
    Boolean(s.isLockedCompleted) || (parsePercentValue(s.percentage) ?? 0) >= 100

  const describeRowGap = (
    s: TriwulanSasaranItem,
    currentQuarter: string,
  ): string | null => {
    if (s.isLockedCompleted) return null
    const startQ = s.startQuarter || quarterFromMonth(s.monthStart) || "I"
    const isFuture = compareQuarters(startQ, currentQuarter) > 0
    const pct = parsePercentValue(s.percentage)
    const hasStartedEarly = Boolean(
      s.stage.trim() || s.realization.trim() || (pct !== null && pct > 0),
    )
    if (isFuture && !hasStartedEarly) return null
    if (!s.stage.trim()) return "Tahap Pelaksanaan (Uraian)"
    if (!s.realization.trim()) return "Realisasi Pelaksanaan (Uraian)"
    if (pct === null) return "Realisasi Pelaksanaan (%)"
    if (pct < 100) {
      if (!s.obstacle.trim()) return "Kendala"
      if (!s.solution.trim()) return "Rencana Penyelesaian Kendala"
      if (!s.solutionTime.trim()) return "Waktu Penyelesaian Kendala"
    }
    if (!isValidEvidenceLink(s.evidence, s.evidenceFile)) {
      return "Bukti Evidence (Tautan atau Berkas)"
    }
    return null
  }

  const isRowSasaranComplete = (
    s: TriwulanSasaranItem,
    currentQuarter: string,
  ): boolean => describeRowGap(s, currentQuarter) === null

  const computeCompleteness = (
    list: TriwulanProgramItem[],
    currentQuarter = quarter,
  ) => {
    const allSas = list.flatMap((p) => p.sasaranList)
    if (allSas.length === 0) return 0
    const done = allSas.filter((s) =>
      isRowSasaranComplete(s, currentQuarter),
    ).length
    return Math.round((done / allSas.length) * 100)
  }

  const prepareProgramsForRecord = (
    list: TriwulanProgramItem[],
    currentQuarter: string,
    targetYear = year,
    evalNowMs = nowMs,
    periodsMap: Record<string, (typeof data.periods)[string]> = data.periods,
    isSubmitting = false,
  ): TriwulanProgramItem[] =>
    list.map((prog) => ({
      ...prog,
      sasaranList: prog.sasaranList.map((sas) => {
        const startQ = sas.startQuarter || quarterFromMonth(sas.monthStart) || "I"
        const targetQ =
          sas.targetQuarter ||
          quarterFromMonth(sas.monthEnd || sas.monthStart) ||
          startQ
        const isFuture = compareQuarters(startQ, currentQuarter) > 0
        const hasStartedEarly = Boolean(
          sas.stage.trim() ||
          sas.realization.trim() ||
          (sas.percentage.trim() && (parsePercentValue(sas.percentage) ?? 0) > 0),
        )
        if (isFuture && !hasStartedEarly && !sas.isLockedCompleted) {
          return {
            ...sas,
            percentage: sas.percentage.trim() || "0",
            notes:
              sas.notes.trim() ||
              `Jadwal pelaksanaan mulai Triwulan ${startQ}`,
            lateStatus: "Tepat Waktu",
          }
        }
        const pctNum = parsePercentValue(sas.percentage) ?? 0
        const targetPeriod = periodsMap[`${targetYear}-${targetQ}`]
        const reportingPeriod = periodsMap[`${targetYear}-${currentQuarter}`]
        const isActiveInQuarter = !isFuture || hasStartedEarly
        const manualPrior =
          latestSubmittedPeriodRecord &&
          !latestSubmittedPeriodRecord.unsubmittedClosed &&
          latestSubmittedPeriodRecord.period ===
            `Triwulan ${currentQuarter} · ${targetYear}`
            ? latestSubmittedPeriodRecord
            : null
        const hasExplicitAdmin = Boolean(
          sas.adminLateNote?.startsWith("Ditetapkan Admin:"),
        )
        const priorDoneSubmittedMs =
          sas.isLockedCompleted && sas.completedInQuarter
            ? findUnitQuarterSubmittedTimestamp(
                data.records,
                targetYear,
                sas.completedInQuarter,
                subUnit,
              )
            : null
        const doneReportingPeriod =
          sas.isLockedCompleted && sas.completedInQuarter
            ? periodsMap[`${targetYear}-${sas.completedInQuarter}`]
            : reportingPeriod
        const lateStatus = computeLateStatus({
          currentQuarter,
          targetQuarter: targetQ,
          percentage: pctNum,
          completedInQuarter: sas.completedInQuarter,
          explicitOverride: hasExplicitAdmin ? sas.lateStatus : undefined,
          hasRealInput: true,
          isSubmitted: isSubmitting || Boolean(manualPrior) || Boolean(sas.isLockedCompleted),
          isActiveInQuarter,
          originalDeadline: resolveEffectiveOriginalDeadline(targetPeriod),
          reportingOriginalDeadline: resolveEffectiveOriginalDeadline(
            doneReportingPeriod,
          ),
          submittedAtMs: sas.isLockedCompleted
            ? priorDoneSubmittedMs
            : (resolveRecordSubmittedTimestamp(manualPrior) ?? evalNowMs),
          nowMs: evalNowMs,
          isTargetPeriodClosed:
            Boolean(targetPeriod) &&
            isPeriodClosedForOverdue(targetPeriod, evalNowMs),
        })
        return {
          ...sas,
          lateStatus,
        }
      }),
    }))

  const buildDraft = (
    draftId: string,
    snapshot: {
      programs: TriwulanProgramItem[]
      quarter: string
      year: string
    },
    nowIso: string,
  ): HistoryRecord => {
    const normalizedPrograms = prepareProgramsForRecord(
      snapshot.programs,
      snapshot.quarter,
      snapshot.year,
    )
    return {
      id: draftId,
      author: session?.displayName || "Staf Unit",
      type: "Laporan Triwulan",
      title: `Laporan Realisasi Triwulan ${snapshot.quarter}`,
      period: `Triwulan ${snapshot.quarter} · ${snapshot.year}`,
      unit: subUnit || unit,
      parentUnit: unit,
      subUnit: subUnit || unit,
      sentAt: "Belum dikirim",
      updatedAt: nowIso,
      status: "Draf",
      progress: computeCompleteness(snapshot.programs, snapshot.quarter),
      items: buildTriwulanItems(normalizedPrograms),
      triwulanPrograms: normalizedPrograms,
    }
  }

  const persistDraftImmediate = async (
    nextPrograms: TriwulanProgramItem[],
    targetYear = stateRef.current.year,
    targetQuarter = stateRef.current.quarter,
    toastMessage?: string,
  ): Promise<boolean> => {
    const nowIso = new Date().toISOString()
    const draftId =
      stateRef.current.activeDraftId ??
      buildTriwulanDocumentCode({
        quarter: targetQuarter,
        year: targetYear,
        subUnit: subUnit || unit,
        parentUnit: unit,
        isDraft: true,
      })
    const draftRecord = buildDraft(
      draftId,
      { programs: nextPrograms, quarter: targetQuarter, year: targetYear },
      nowIso,
    )
    if (toastMessage) {
      const saved = await saveStateNow((current) => {
        const nextDeleted = current.deletedRecordIds
          ? { ...current.deletedRecordIds }
          : undefined
        if (nextDeleted && draftId in nextDeleted) {
          delete nextDeleted[draftId]
        }
        return {
          ...current,
          records: upsertDraftRecord(current.records, draftRecord),
          ...(nextDeleted !== undefined ? { deletedRecordIds: nextDeleted } : {}),
        }
      })
      if (!saved.ok) {
        notify(
          saved.error || "Gagal menyimpan draf laporan triwulan ke server.",
          "error",
        )
        return false
      }
      if (
        stateRef.current.year === targetYear &&
        stateRef.current.quarter === targetQuarter
      ) {
        stateRef.current.activeDraftId = draftId
        setActiveDraftId(draftId)
        setLastSavedAt(nowIso)
        setLastModifiedAt(nowIso)
        setDirtyWithoutDraft(false)
      }
      notify(toastMessage)
      return true
    }
    setData((current) => ({
      ...current,
      records: upsertDraftRecord(current.records, draftRecord),
    }))
    stateRef.current.activeDraftId = draftId
    setActiveDraftId(draftId)
    setLastSavedAt(nowIso)
    setLastModifiedAt(nowIso)
    setDirtyWithoutDraft(false)
    return true
  }

  const setPrograms = (update: SetStateAction<TriwulanProgramItem[]>) => {
    const prev = stateRef.current
    const nextPrograms =
      typeof update === "function" ? update(prev.programs) : update
    stateRef.current = { ...prev, programs: nextPrograms }
    setProgramsState(nextPrograms)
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
            {
              programs: nextPrograms,
              quarter: prev.quarter,
              year: prev.year,
            },
            nowIso,
          ),
        ),
      }))
    } else {
      setDirtyWithoutDraft(true)
    }
  }

  const switchPeriod = (nextYear: string, nextQuarter: string) => {
    if (savingRowRef.current) return
    closeRowModal(true)
    setDetailRow(null)
    setPreviewOpen(false)
    const existingDraft = findDraftForPeriod(nextYear, nextQuarter)
    const existingRevision = !existingDraft
      ? findRevisionForPeriod(nextYear, nextQuarter)
      : undefined
    const nextPrereq = getUnitAnnualPrerequisiteState(
      data.records,
      nextYear,
      subUnit,
    )
    const baseSource = existingDraft ?? existingRevision
    const basePrograms = baseSource?.triwulanPrograms?.length
      ? normalizeTriwulanPrograms(baseSource.triwulanPrograms)
      : []
    const synced = nextPrereq.approvedRecord
      ? syncTriwulanFromApprovedAnnual({
        existingPrograms: basePrograms,
        approvedRecord: nextPrereq.approvedRecord,
        allRecords: data.records,
        year: nextYear,
        quarter: nextQuarter,
        unitCode: subUnit,
        periods: data.periods,
        nowMs,
      })
      : basePrograms

    setYearState(nextYear)
    setQuarterState(nextQuarter)
    setProgramsState(synced)
    setActiveDraftId(existingDraft?.id ?? null)
    setLastSavedAt(existingDraft?.updatedAt ?? "")
    setLastModifiedAt(existingDraft?.updatedAt ?? "")
    setDirtyWithoutDraft(false)
    setAttempted(false)
    stateRef.current = {
      programs: synced,
      quarter: nextQuarter,
      year: nextYear,
      activeDraftId: existingDraft?.id ?? null,
    }
  }

  const yearOptions = collectReportingYears(data)

  const handleSelectPeriod = (nextYear: string, nextQuarter: string) => {
    if (nextYear === year && nextQuarter === quarter) return
    if (activeDraftId === null && dirtyWithoutDraft && !confirmNavigation()) {
      return
    }
    switchPeriod(nextYear, nextQuarter)
  }

  useConfirmableUnsavedChanges(
    activeDraftId === null && dirtyWithoutDraft,
    "Perubahan progres triwulan belum disimpan sebagai draf. Tetap tinggalkan halaman?",
  )

  const lastRequestedSeqRef = useRef<number>(requestedPeriod?.seq ?? 0)
  useEffect(() => {
    if (!requestedPeriod || requestedPeriod.seq === lastRequestedSeqRef.current) {
      return
    }
    lastRequestedSeqRef.current = requestedPeriod.seq
    if (requestedPeriod.year !== year || requestedPeriod.quarter !== quarter) {
      switchPeriod(requestedPeriod.year, requestedPeriod.quarter)
    }
  }, [requestedPeriod, year, quarter])

  // The worked period follows the active period set by Admin live.
  // Unsaved edits or an open form are never discarded.
  const activePeriodKey = `${data.year}-${data.quarter}`
  const lastActivePeriodKeyRef = useRef(activePeriodKey)
  useEffect(() => {
    if (lastActivePeriodKeyRef.current === activePeriodKey) return
    if (
      modalState ||
      confirmInfo ||
      submitting ||
      savingRow ||
      (activeDraftId === null && dirtyWithoutDraft)
    ) {
      return
    }
    lastActivePeriodKeyRef.current = activePeriodKey
    if (data.year === year && data.quarter === quarter) return
    // Item 17: Hanya otomatis berpindah jika periode tujuan benar-benar terbuka untuk pelaporan TW
    if (!getPeriodState(data.periods[activePeriodKey], nowMs).canSubmit) return
    switchPeriod(data.year, data.quarter)
    notify(
      `Admin mengaktifkan Triwulan ${data.quarter} Tahun ${data.year}. Lembar kerja disesuaikan otomatis.`,
      "info",
    )
  }, [activePeriodKey, modalState, confirmInfo, submitting, savingRow, dirtyWithoutDraft, activeDraftId, data.periods, nowMs])

  const latestSubmittedPeriodRecord = useMemo(() => {
    const matches = data.records.filter(
      (record) =>
        record.type === "Laporan Triwulan" &&
        record.status !== "Draf" &&
        record.period === `Triwulan ${quarter} · ${year}` &&
        recordMatchesUnitCode(record, subUnit),
    )
    if (matches.length <= 1) return matches[0] ?? null
    return [...matches].sort((a, b) => {
      const aTs =
        (a.updatedAt ? Date.parse(a.updatedAt) : 0) ||
        parseSentAtTimestamp(a.sentAt)
      const bTs =
        (b.updatedAt ? Date.parse(b.updatedAt) : 0) ||
        parseSentAtTimestamp(b.sentAt)
      return bTs - aTs
    })[0]
  }, [data.records, quarter, year, subUnit])

  const hasManualSubmission =
    latestSubmittedPeriodRecord !== null &&
    !latestSubmittedPeriodRecord.unsubmittedClosed

  const hasValidatedUnsubmittedClosed = Boolean(
    latestSubmittedPeriodRecord?.unsubmittedClosed &&
    latestSubmittedPeriodRecord.status === "Disetujui",
  )

  const isPeriodSubmittedReadonly = Boolean(
    prereq.canAccessTriwulan &&
    hasManualSubmission &&
    (latestSubmittedPeriodRecord!.status === "Menunggu" ||
      latestSubmittedPeriodRecord!.status === "Disetujui"),
  )

  const isClosedWithoutSubmission = Boolean(
    prereq.canAccessTriwulan &&
    !hasManualSubmission &&
    (hasValidatedUnsubmittedClosed ||
      (isPeriodLocked && isPeriodClosedForOverdue(currentPeriod, nowMs))),
  )

  const isValidationCancelledRevision = Boolean(
    latestSubmittedPeriodRecord?.status === "Revisi" &&
      latestSubmittedPeriodRecord.reviews?.length &&
      latestSubmittedPeriodRecord.reviews[
        latestSubmittedPeriodRecord.reviews.length - 1
      ]?.actor?.includes("Batal Validasi"),
  )

  const isPeriodPermanentlyClosed =
    !isValidationCancelledRevision &&
    (isPeriodLocked || hasValidatedUnsubmittedClosed)

  const hydratedRevisionSigRef = useRef<string>(
    latestSubmittedPeriodRecord?.status === "Revisi"
      ? `${latestSubmittedPeriodRecord.id}:${latestSubmittedPeriodRecord.updatedAt ?? latestSubmittedPeriodRecord.sentAt}`
      : "",
  )

  useEffect(() => {
    if (
      latestSubmittedPeriodRecord?.status !== "Revisi" ||
      !latestSubmittedPeriodRecord.triwulanPrograms?.length
    ) {
      return
    }
    const sig = `${latestSubmittedPeriodRecord.id}:${latestSubmittedPeriodRecord.updatedAt ?? latestSubmittedPeriodRecord.sentAt}`
    if (hydratedRevisionSigRef.current === sig) return
    if (activeDraftId !== null || dirtyWithoutDraft) return
    hydratedRevisionSigRef.current = sig

    const revPrograms = normalizeTriwulanPrograms(
      latestSubmittedPeriodRecord.triwulanPrograms,
    )
    const synced = prereq.approvedRecord
      ? syncTriwulanFromApprovedAnnual({
        existingPrograms: revPrograms,
        approvedRecord: prereq.approvedRecord,
        allRecords: data.records,
        year,
        quarter,
        unitCode: subUnit,
        periods: data.periods,
        nowMs,
      })
      : revPrograms
    setProgramsState(synced)
    stateRef.current.programs = synced
  }, [
    latestSubmittedPeriodRecord,
    activeDraftId,
    dirtyWithoutDraft,
    prereq.approvedRecord,
    data.records,
    year,
    quarter,
    subUnit,
  ])

  const activeRevisionInfo = useMemo(() => {
    if (
      !latestSubmittedPeriodRecord ||
      latestSubmittedPeriodRecord.status !== "Revisi"
    ) {
      return null
    }
    const rowTargets = getReviewRowTargets(latestSubmittedPeriodRecord)
    const rowNotes = new Map<number, string[]>()
    const allNotes: string[] = []
    const entries: Array<{ rowNumber?: number; label: string; note: string }> =
      []
    const seenAll = new Set<string>()
    const seenRowNote = new Set<string>()

    const pushNote = (
      raw: string | undefined,
      rowNumber: number | undefined,
      label: string,
      onlyIfNewText = false,
    ) => {
      const n = (raw ?? "").trim().replace(/\s+/g, " ")
      if (!n) return
      const lower = n.toLowerCase()
      if (onlyIfNewText && seenAll.has(lower)) return
      const rKey = `${rowNumber ?? 0}||${lower}`
      if (seenRowNote.has(rKey)) return
      seenRowNote.add(rKey)
      if (rowNumber !== undefined) {
        const list = rowNotes.get(rowNumber) ?? []
        if (!list.includes(n)) {
          list.push(n)
          rowNotes.set(rowNumber, list)
        }
      }
      entries.push({ rowNumber, label, note: n })
      if (!seenAll.has(n.toLowerCase())) {
        seenAll.add(n.toLowerCase())
        allNotes.push(n)
      }
    }

    for (const target of rowTargets) {
      for (const idx of target.allItemIndexes) {
        pushNote(
          latestSubmittedPeriodRecord.items[idx]?.note,
          target.rowNumber,
          `Baris #${target.rowNumber}${target.programName ? ` · ${target.programName}` : ""}`,
        )
      }
    }

    const latestReview = [...(latestSubmittedPeriodRecord.reviews ?? [])]
      .reverse()
      .find((r) => r.action === "Revisi")

    if (latestReview?.notes) {
      for (const [k, val] of Object.entries(latestReview.notes)) {
        const numMatch = k.match(/\d+/)
        const idx = numMatch ? Number(numMatch[0]) : Number.NaN
        const matchedTarget = Number.isFinite(idx)
          ? rowTargets.find((t) => t.allItemIndexes.includes(idx))
          : undefined
        pushNote(
          val,
          matchedTarget?.rowNumber,
          matchedTarget
            ? `Baris #${matchedTarget.rowNumber}${matchedTarget.programName ? ` · ${matchedTarget.programName}` : ""}`
            : "Catatan Umum",
        )
      }
    }

    for (const item of latestSubmittedPeriodRecord.items) {
      pushNote(item.note, undefined, item.label || "Catatan Umum", true)
    }

    return {
      recordId: latestSubmittedPeriodRecord.id,
      actor: (latestReview?.actor || "Admin").replace(/\s*\(admin\)\s*/i, ""),
      allNotes,
      entries,
      rowNotes,
    }
  }, [latestSubmittedPeriodRecord])

  const hasSubmittedPeriodOnly =
    isPeriodSubmittedReadonly ||
    (prereq.canAccessTriwulan &&
      activeDraftId === null &&
      !dirtyWithoutDraft &&
      hasManualSubmission)

  const displayPrograms = useMemo<TriwulanProgramItem[]>(() => {
    if (isClosedWithoutSubmission) {
      return programs.map((prog) => ({
        ...prog,
        sasaranList: prog.sasaranList.map((sas) => ({
          ...sas,
          stage: "",
          stageTargetTime: "",
          realization: "",
          percentage: "0",
          isLockedCompleted: false,
          completedInQuarter: undefined,
          obstacle: "",
          solution: "",
          solutionTime: "",
          notes: "",
          evidence: "",
          lateStatus:
            quarter.trim().toUpperCase() === "IV"
              ? "Tidak Terselesaikan"
              : "Terlambat",
        })),
      }))
    }
    if (
      isPeriodSubmittedReadonly &&
      latestSubmittedPeriodRecord &&
      (latestSubmittedPeriodRecord.triwulanPrograms?.length ||
        latestSubmittedPeriodRecord.items?.length)
    ) {
      const normalized = latestSubmittedPeriodRecord.triwulanPrograms?.length
        ? normalizeTriwulanPrograms(
            latestSubmittedPeriodRecord.triwulanPrograms,
          )
        : reconstructTriwulanProgramsFromItems(
            latestSubmittedPeriodRecord,
            year,
            quarter,
          )
      const submittedMs = resolveRecordSubmittedTimestamp(
        latestSubmittedPeriodRecord,
      )
      return normalized.map((prog) => ({
        ...prog,
        sasaranList: prog.sasaranList.map((sas) => {
          const startQ = sas.startQuarter || quarterFromMonth(sas.monthStart) || "I"
          const isFuture = compareQuarters(startQ, quarter) > 0
          const hasStartedEarly = Boolean(
            sas.stage.trim() ||
              sas.realization.trim() ||
              (sas.percentage.trim() && (parsePercentValue(sas.percentage) ?? 0) > 0),
          )
          const targetQ =
            sas.targetQuarter ||
            quarterFromMonth(sas.monthEnd || sas.monthStart) ||
            quarter
          const targetPeriod = data.periods[`${year}-${targetQ}`]
          const donePeriod =
            sas.isLockedCompleted && sas.completedInQuarter
              ? data.periods[`${year}-${sas.completedInQuarter}`]
              : data.periods[`${year}-${quarter}`]
          const doneSubmittedMs =
            sas.isLockedCompleted && sas.completedInQuarter
              ? findUnitQuarterSubmittedTimestamp(
                  data.records,
                  year,
                  sas.completedInQuarter,
                  subUnit,
                )
              : submittedMs
          const hasExplicitAdmin = Boolean(
            sas.adminLateNote?.startsWith("Ditetapkan Admin:"),
          )
          return {
            ...sas,
            lateStatus: resolveEffectiveTriwulanLateStatus(sas, quarter, {
              explicitOverride: hasExplicitAdmin
                ? latestSubmittedPeriodRecord.lateNotes?.[sas.id] ?? sas.lateStatus
                : undefined,
              hasExplicitAdminOverride: hasExplicitAdmin,
              isSubmitted: true,
              isActiveInQuarter: !isFuture || hasStartedEarly,
              originalDeadline: resolveEffectiveOriginalDeadline(targetPeriod),
              reportingOriginalDeadline: resolveEffectiveOriginalDeadline(donePeriod),
              submittedAtMs: doneSubmittedMs,
              nowMs,
              isTargetPeriodClosed:
                Boolean(targetPeriod) &&
                isPeriodClosedForOverdue(targetPeriod, nowMs),
            }),
          }
        }),
      }))
    }
    return programs.map((prog) => ({
      ...prog,
      sasaranList: prog.sasaranList.map((sas) => {
        const startQ = sas.startQuarter || quarterFromMonth(sas.monthStart) || "I"
        const isFuture = compareQuarters(startQ, quarter) > 0
        const hasStartedEarly = Boolean(
          sas.stage.trim() ||
            sas.realization.trim() ||
            (sas.percentage.trim() && (parsePercentValue(sas.percentage) ?? 0) > 0),
        )
        const targetQ =
          sas.targetQuarter ||
          quarterFromMonth(sas.monthEnd || sas.monthStart) ||
          quarter
        const targetPeriod = data.periods[`${year}-${targetQ}`]
        const donePeriod =
          sas.isLockedCompleted && sas.completedInQuarter
            ? data.periods[`${year}-${sas.completedInQuarter}`]
            : data.periods[`${year}-${quarter}`]
        const doneSubmittedMs =
          sas.isLockedCompleted && sas.completedInQuarter
            ? findUnitQuarterSubmittedTimestamp(
                data.records,
                year,
                sas.completedInQuarter,
                subUnit,
              )
            : (resolveRecordSubmittedTimestamp(
                hasManualSubmission ? latestSubmittedPeriodRecord : null,
              ) ?? nowMs)
        return {
          ...sas,
          lateStatus: resolveEffectiveTriwulanLateStatus(sas, quarter, {
            isSubmitted: Boolean(sas.isLockedCompleted),
            isActiveInQuarter: !isFuture || hasStartedEarly,
            originalDeadline: resolveEffectiveOriginalDeadline(targetPeriod),
            reportingOriginalDeadline: resolveEffectiveOriginalDeadline(donePeriod),
            submittedAtMs: doneSubmittedMs,
            nowMs,
            isTargetPeriodClosed:
              Boolean(targetPeriod) &&
              isPeriodClosedForOverdue(targetPeriod, nowMs),
          }),
        }
      }),
    }))
  }, [
    isClosedWithoutSubmission,
    isPeriodSubmittedReadonly,
    latestSubmittedPeriodRecord,
    hasManualSubmission,
    programs,
    quarter,
    year,
    subUnit,
    data.periods,
    data.records,
    nowMs,
  ])

  const flatRows = useMemo<FlatTriwulanRow[]>(() => {
    const rows: FlatTriwulanRow[] = []
    let counter = 0
    displayPrograms.forEach((prog, pIdx) => {
      prog.sasaranList.forEach((sas, sIdx) => {
        counter += 1
        const startQ =
          sas.startQuarter || quarterFromMonth(sas.monthStart) || "I"
        const targetQ =
          sas.targetQuarter ||
          quarterFromMonth(sas.monthEnd || sas.monthStart) ||
          startQ
        const isFutureScheduled =
          compareQuarters(startQ, quarter) > 0 &&
          !sas.stage.trim() &&
          !sas.realization.trim() &&
          !(sas.percentage.trim() && Number(sas.percentage) > 0)
        rows.push({
          rowNumber: counter,
          pIdx,
          sIdx,
          programId: prog.id,
          sasaranId: sas.id,
          strategicGoal:
            sas.strategicGoal ||
            prog.strategicGoal ||
            sas.annualSource?.strategicGoal ||
            "-",
          programName: prog.program || "-",
          sasaran: sas,
          startQuarter: startQ,
          targetQuarter: targetQ,
          isFutureScheduled,
          isComplete: isRowSasaranComplete(sas, quarter),
        })
      })
    })
    return rows
  }, [displayPrograms, quarter])

  const filteredRows = useMemo(() => {
    const qLower = searchQuery.trim().toLowerCase()
    return flatRows.filter((row) => {
      if (gridFilter === "active") {
        if (row.sasaran.isLockedCompleted || row.isFutureScheduled) return false
      } else if (gridFilter === "late") {
        if (
          isRowFullyDone(row.sasaran) ||
          (row.sasaran.lateStatus !== "Terlambat" &&
            row.sasaran.lateStatus !== "Tidak Terselesaikan")
        ) {
          return false
        }
      } else if (gridFilter === "locked") {
        if (!isRowFullyDone(row.sasaran)) return false
      }

      if (qLower) {
        const hay = [
          row.strategicGoal,
          row.programName,
          row.sasaran.target,
          row.sasaran.stage,
          row.sasaran.realization,
          row.sasaran.obstacle,
        ]
          .join(" ")
          .toLowerCase()
        if (!hay.includes(qLower)) return false
      }
      return true
    })
  }, [flatRows, gridFilter, searchQuery])

  const filteredMergeSpans = useMemo(
    () => computeTableMergeSpans(filteredRows),
    [filteredRows],
  )

  const counts = useMemo(() => {
    const locked = flatRows.filter((r) => isRowFullyDone(r.sasaran)).length
    // Item 4: Samakan hitungan Pekerjaan Tidak Terselesaikan (hanya pekerjaan belum selesai yg terlewat/tidak terselesaikan)
    const late = flatRows.filter(
      (r) =>
        !isRowFullyDone(r.sasaran) &&
        (r.sasaran.lateStatus === "Terlambat" ||
          r.sasaran.lateStatus === "Tidak Terselesaikan"),
    ).length
    const carryOver = flatRows.filter(
      (r) => Boolean(r.sasaran.carryOverFromQuarter) && !r.sasaran.isLockedCompleted,
    ).length
    const active = flatRows.filter(
      (r) => !r.sasaran.isLockedCompleted && !r.isFutureScheduled,
    ).length
    return { locked, late, carryOver, active }
  }, [flatRows])

  const openRowModal = (row: FlatTriwulanRow) => {
    if (isPeriodPermanentlyClosed) {
      setDetailRow(row)
      return
    }
    const s = row.sasaran
    setModalError("")
    setPendingRemovedEvidenceIds([])
    setConfirmClearObstaclesAt100(false)
    setConfirmRemoveEvidence(false)
    setModalState({
      rowNumber: row.rowNumber,
      pIdx: row.pIdx,
      sIdx: row.sIdx,
      sasaranId: s.id,
      rowKey: triwulanRowKey(s, {
        program: displayPrograms[row.pIdx]?.program ?? row.programName,
        strategicGoal: displayPrograms[row.pIdx]?.strategicGoal,
      }),
      strategicGoal: row.strategicGoal,
      programName: row.programName,
      target: s.target,
      monthStart: s.monthStart,
      monthEnd: s.monthEnd ?? "",
      startQuarter: row.startQuarter,
      targetQuarter: row.targetQuarter,
      priorPercentage: s.priorPercentage ?? 0,
      carryOverFromQuarter: s.carryOverFromQuarter,
      isLockedCompleted: Boolean(s.isLockedCompleted),
      completedInQuarter: s.completedInQuarter,
      stage: s.stage,
      realization: s.realization,
      percentage: s.percentage,
      obstacle: s.obstacle,
      solution: s.solution,
      solutionTime: s.solutionTime,
      notes: s.notes,
      evidence: s.evidence,
      evidenceFile: s.evidenceFile,
    })
  }

  const handleUploadEvidenceFile = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file || !modalState) return
    const maxBytes = 2 * 1024 * 1024
    if (file.size > maxBytes) {
      setModalError(
        "Ukuran berkas bukti melebihi batas maksimum 2 MB. Kompres berkas atau gunakan tautan Cloud Storage.",
      )
      return
    }
    setUploadingEvidence(true)
    setModalError("")
    try {
      const rawDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ""))
        reader.onerror = () =>
          reject(new Error("Gagal membaca berkas dari perangkat Anda."))
        reader.readAsDataURL(file)
      })
      const dataBase64 = rawDataUrl.replace(/^data:[^;]*;base64,/i, "")
      const res = await fetch("/api/evidence", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          mimeType: inferEvidenceMimeType(file),
          dataBase64,
        }),
      })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        attachment?: EvidenceAttachment
        error?: string
      } | null
      if (!res.ok || !body?.ok || !body.attachment) {
        setModalError(
          body?.error || "Gagal mengunggah berkas bukti ke server.",
        )
        return
      }
      const replacedId = modalState.evidenceFile?.id
      if (replacedId && replacedId !== body.attachment.id) {
        setPendingRemovedEvidenceIds((prev) =>
          prev.includes(replacedId) ? prev : [...prev, replacedId],
        )
      }
      setModalState((prev) =>
        prev
          ? {
              ...prev,
              evidenceFile: body.attachment,
              evidence: body.attachment!.url,
            }
          : prev,
      )
    } catch (err: unknown) {
      setModalError(
        err instanceof Error
          ? err.message
          : "Gagal mengunggah berkas bukti. Periksa koneksi Anda.",
      )
    } finally {
      setUploadingEvidence(false)
    }
  }

  const handleRemoveEvidenceFile = async () => {
    if (!modalState?.evidenceFile) return
    const fileId = modalState.evidenceFile.id
    // Item 27: Jangan langsung hapus di server sebelum klik Simpan Baris agar pembatalan modal tidak merusak berkas
    setPendingRemovedEvidenceIds((prev) =>
      prev.includes(fileId) ? prev : [...prev, fileId],
    )
    setModalState((prev) =>
      prev
        ? {
            ...prev,
            evidenceFile: undefined,
            evidence: isUploadedEvidenceUrl(prev.evidence) ? "" : prev.evidence,
          }
        : prev,
    )
  }

  const applyRowModal = async (action: "saveDraft" | "apply") => {
    if (!modalState || uploadingEvidence || savingRowRef.current) return
    if (isPeriodPermanentlyClosed) {
      notify(
        `${lockReason} Pilih periode yang sedang dibuka untuk memperbarui progres.`,
        "error",
      )
      setModalState(null)
      setModalError("")
      return
    }
    if (modalState.isLockedCompleted) {
      setModalState(null)
      return
    }

    const pctTrimmed = modalState.percentage.trim()
    const pctError = describePercentValidationError(pctTrimmed)
    const parsedPct = parsePercentValue(pctTrimmed)
    if (pctTrimmed !== "" && (pctError || parsedPct === null)) {
      showModalError(
        pctError || "Realisasi Pelaksanaan (%) harus berupa angka 0 sampai 100.",
      )
      return
    }
    const evidenceTrimmed = modalState.evidence.trim()
    if (evidenceTrimmed !== "" || modalState.evidenceFile) {
      const evidenceCheck = checkEvidenceLink(
        evidenceTrimmed,
        modalState.evidenceFile,
      )
      if (!evidenceCheck.ok) {
        showModalError(evidenceCheck.message)
        return
      }
    }

    if (action !== "saveDraft") {
      if (!modalState.stage.trim()) {
        showModalError("Tahap Pelaksanaan (Uraian) wajib diisi.")
        return
      }
      if (!modalState.realization.trim()) {
        showModalError("Realisasi Pelaksanaan (Uraian) wajib diisi.")
        return
      }
      if (parsedPct === null) {
        showModalError("Realisasi Pelaksanaan (%) wajib diisi (0 sampai 100).")
        return
      }
      if (
        parsedPct < 100 &&
        (!modalState.obstacle.trim() ||
          !modalState.solution.trim() ||
          !modalState.solutionTime.trim())
      ) {
        showModalError(
          "Capaian di bawah 100% wajib melengkapi Kendala, Rencana Penyelesaian, dan Waktu Penyelesaian Kendala.",
        )
        return
      }
      if (!evidenceTrimmed && !modalState.evidenceFile) {
        showModalError(
          "Bukti dokumen (tautan Cloud atau unggah berkas) wajib dilampirkan untuk setiap progres capaian.",
        )
        return
      }
    }

    const numericPct = parsedPct ?? modalState.priorPercentage
    const isFull = parsedPct !== null && parsedPct >= 100
    const hasExistingObstacleNotes = Boolean(
      modalState.obstacle.trim() ||
        modalState.solution.trim() ||
        modalState.solutionTime.trim(),
    )
    // Item 15: Jangan diam-diam menghapus Kendala/Rencana/Waktu saat capaian diubah ke 100% tanpa peringatan
    if (isFull && hasExistingObstacleNotes && !confirmClearObstaclesAt100) {
      showModalError(
        "Baris ini masih memiliki catatan Kendala, Rencana Penyelesaian, atau Waktu Penyelesaian. Centang konfirmasi penghapusan catatan kendala di bawah (atau turunkan capaian di bawah 100%) sebelum menyimpan.",
      )
      return
    }

    const modalTargetPeriod = data.periods[`${year}-${modalState.targetQuarter}`]
    const modalReportingPeriod = data.periods[`${year}-${quarter}`]
    const modalStartQ = quarterFromMonth(modalState.monthStart) || "I"
    const computedLate = computeLateStatus({
      currentQuarter: quarter,
      targetQuarter: modalState.targetQuarter,
      percentage: numericPct,
      hasRealInput: action !== "saveDraft",
      isSubmitted: false,
      isActiveInQuarter: compareQuarters(modalStartQ, quarter) <= 0 || numericPct > 0 || Boolean(modalState.stage.trim() || modalState.realization.trim()),
      originalDeadline: resolveEffectiveOriginalDeadline(modalTargetPeriod),
      reportingOriginalDeadline: resolveEffectiveOriginalDeadline(modalReportingPeriod),
      submittedAtMs:
        resolveRecordSubmittedTimestamp(
          hasManualSubmission ? latestSubmittedPeriodRecord : null,
        ) ?? nowMs,
      nowMs,
      isTargetPeriodClosed:
        Boolean(modalTargetPeriod) &&
        isPeriodClosedForOverdue(modalTargetPeriod, nowMs),
    })

    const nowIso = new Date().toISOString()
    const basePrograms = stateRef.current.programs
    const hasSasaranIdMatch =
      Boolean(modalState.sasaranId) &&
      basePrograms.some((p) =>
        p.sasaranList.some((s) => s.id === modalState.sasaranId),
      )
    const nextPrograms = basePrograms.map((prog, pIdx) => {
      if (!hasSasaranIdMatch && pIdx !== modalState.pIdx) return prog
      return {
        ...prog,
        sasaranList: prog.sasaranList.map((sas, sIdx) => {
          const isMatch = hasSasaranIdMatch
            ? sas.id === modalState.sasaranId
            : pIdx === modalState.pIdx && sIdx === modalState.sIdx
          if (!isMatch) return sas
          return {
            ...sas,
            stage: modalState.stage.trim(),
            stageTargetTime: "",
            realization: modalState.realization.trim(),
            percentage: pctTrimmed === "" ? "" : normalizePercentString(pctTrimmed),
            obstacle: isFull ? "" : modalState.obstacle.trim(),
            solution: isFull ? "" : modalState.solution.trim(),
            solutionTime: isFull ? "" : modalState.solutionTime.trim(),
            notes: modalState.notes.trim(),
            evidence: modalState.evidenceFile?.url || evidenceTrimmed,
            evidenceFile: modalState.evidenceFile,
            lateStatus: computedLate,
            draftSavedAt: nowIso,
          }
        }),
      }
    })

    const idsToDelete = pendingRemovedEvidenceIds.filter(
      (id) => id && id !== modalState.evidenceFile?.id,
    )
    const isEditingRevision = latestSubmittedPeriodRecord?.status === "Revisi"
    const targetYear = stateRef.current.year
    const targetQuarter = stateRef.current.quarter
    savingRowRef.current = true
    setSavingRow(true)
    let ok = false
    try {
      ok = await persistDraftImmediate(
        nextPrograms,
        targetYear,
        targetQuarter,
        action === "saveDraft"
          ? "Draf progres baris berhasil disimpan."
          : isEditingRevision
            ? "Perubahan baris tersimpan. Klik Kirim Ulang Laporan untuk masuk ke antrean Admin."
            : "Progres baris berhasil disimpan ke draf.",
      )
    } finally {
      savingRowRef.current = false
      setSavingRow(false)
    }
    if (!ok) {
      showModalError(
        "Gagal menyimpan perubahan baris ke server. Periksa koneksi lalu coba lagi.",
      )
      return
    }
    if (
      stateRef.current.year === targetYear &&
      stateRef.current.quarter === targetQuarter
    ) {
      stateRef.current = { ...stateRef.current, programs: nextPrograms }
      setProgramsState(nextPrograms)
    }
    for (const removedId of idsToDelete) {
      fetch(`/api/evidence/${encodeURIComponent(removedId)}`, {
        method: "DELETE",
        credentials: "include",
      }).catch(() => {})
    }
    closeRowModal(true)
  }

  const completeness = computeCompleteness(programs, quarter)

  const saveDraft = () => {
    if (!prereq.canAccessTriwulan || savingRowRef.current) return
    if (isPeriodPermanentlyClosed) {
      notify(
        `${lockReason} Pilih periode yang sedang dibuka untuk menyimpan laporan.`,
        "error",
      )
      return
    }
    void persistDraftImmediate(
      stateRef.current.programs,
      stateRef.current.year,
      stateRef.current.quarter,
      activeDraftId
        ? "Draf laporan triwulan berhasil diperbarui."
        : "Draf laporan triwulan disimpan. Simpan otomatis kini aktif.",
    )
  }

  const requestSubmit = (): boolean => {
    setAttempted(true)
    if (!prereq.canAccessTriwulan) {
      notify(
        `Laporan Triwulan terkunci karena Sasaran Kinerja Tahun ${year} belum berstatus Sudah Dilaporkan dari Admin.`,
        "error",
      )
      return false
    }
    if (isPeriodPermanentlyClosed) {
      setPreviewOpen(false)
      setPrintPreviewRecord(null)
      notify(
        hasValidatedUnsubmittedClosed
          ? "Periode sudah tutup dan berstatus Tidak Terlaporkan. Laporan tidak dapat diterima lagi."
          : isClosedWithoutSubmission
            ? "Periode sudah tutup."
            : lockReason,
        "error",
      )
      window.scrollTo({ top: 0, behavior: "smooth" })
      return false
    }

    const incompleteRows = flatRows.filter((row) => !row.isComplete)
    if (flatRows.length === 0 || incompleteRows.length > 0) {
      setPreviewOpen(false)
      setPrintPreviewRecord(null)
      const firstBad = incompleteRows[0]
      const gap = firstBad ? describeRowGap(firstBad.sasaran, quarter) : null

      notify(
        firstBad
          ? `Baris #${firstBad.rowNumber} (${firstBad.programName}) belum lengkap: ${gap ?? "progres"} wajib diisi sebelum laporan dikirim.`
          : "Tidak ada program kerja yang dapat dikirim.",
        "error",
      )
      window.scrollTo({ top: 0, behavior: "smooth" })
      return false
    }

    setConfirmInfo({
      title: "Konfirmasi Pengiriman Laporan Triwulan",
      description:
        "Pastikan tahapan, capaian riil terakhir (%), kendala, dan tautan bukti dokumen sudah benar.",
      documentTitle: `Laporan Realisasi Triwulan ${quarter}`,
      period: `Triwulan ${quarter} · ${year}`,
      unit: lockedOrg.unitLabel,
      summary: `${programs.length} program kerja · ${flatRows.length} sasaran`,
      cancelLabel: "Cek Kembali",
      confirmLabel: "Ya, Kirim Laporan",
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
    const finalPrograms = prepareProgramsForRecord(
      stateRef.current.programs,
      quarter,
      year,
      nowDate.getTime(),
    )
    const lateNotesMap: Record<string, NonNullable<TriwulanSasaranItem["lateStatus"]>> = {}
    for (const p of finalPrograms) {
      for (const s of p.sasaranList) {
        if (
          s.lateStatus &&
          s.adminLateNote?.startsWith("Ditetapkan Admin:")
        ) {
          lateNotesMap[s.id] = s.lateStatus
        }
      }
    }

    const standardizedId = buildTriwulanDocumentCode({
      quarter,
      year,
      subUnit: subUnit || unit,
      parentUnit: unit,
    })
    const priorRevisionRecord = data.records.find(
      (r) =>
        r.type === "Laporan Triwulan" &&
        r.status === "Revisi" &&
        r.period === `Triwulan ${quarter} · ${year}` &&
        recordMatchesUnitCode(r, subUnit),
    )

    const submittedRecord: HistoryRecord = {
      id: standardizedId,
      author: session?.displayName || "Staf Unit",
      type: "Laporan Triwulan",
      title: `Laporan Realisasi Triwulan ${quarter}`,
      period: `Triwulan ${quarter} · ${year}`,
      unit: subUnit || unit,
      parentUnit: unit,
      subUnit: subUnit || unit,
      sentAt,
      submittedAt: nowIso,
      firstSubmittedAt:
        priorRevisionRecord?.firstSubmittedAt ||
        priorRevisionRecord?.submittedAt ||
        (priorRevisionRecord?.sentAt &&
        parseSentAtTimestamp(priorRevisionRecord.sentAt) > 0
          ? new Date(
              parseSentAtTimestamp(priorRevisionRecord.sentAt),
            ).toISOString()
          : nowIso),
      updatedAt: nowIso,
      status: "Menunggu",
      progress: 100,
      items: buildTriwulanItems(finalPrograms),
      triwulanPrograms: finalPrograms,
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
      ...(Object.keys(lateNotesMap).length > 0 ? { lateNotes: lateNotesMap } : {}),
    }

    const unitLabel = formatRecordUnitLabel(submittedRecord)
    const adminNotif = createAppNotification({
      recipient: "admin",
      category: priorRevisionRecord ? "revision_resubmitted" : "document_submitted",
      title: submittedRecord.title,
      message: priorRevisionRecord
        ? `${unitLabel} · ${submittedRecord.period} (hasil perbaikan revisi) siap diverifikasi kembali.`
        : `${unitLabel} · ${submittedRecord.period} menunggu verifikasi.`,
      actor: `${submittedRecord.author || "Staf Unit"} (${unitLabel})`,
      targetMenu: "Verifikasi Laporan Triwulan",
      recordId: submittedRecord.id,
      unitLabel,
      periodLabel: submittedRecord.period,
    })

    let saved: { ok: boolean; error?: string }
    let blockError = ""
    try {
      saved = await saveStateNow(
        (current) => {
          blockError = ""
          const livePeriod = current.periods[`${year}-${quarter}`]
          const livePeriodState = getPeriodState(livePeriod, nowDate.getTime())
          const liveRevision = current.records.find(
            (r) =>
              r.type === "Laporan Triwulan" &&
              r.status === "Revisi" &&
              r.period === submittedRecord.period &&
              recordMatchesUnitCode(r, subUnit),
          )
          const liveIsCancelledValidation = Boolean(
            liveRevision?.reviews?.length &&
              liveRevision.reviews[liveRevision.reviews.length - 1]?.actor?.includes(
                "Batal Validasi",
              ),
          )
          if (!livePeriodState.canSubmit && !liveIsCancelledValidation) {
            blockError = `${describePeriodLockReason(
              livePeriod,
              `Triwulan ${quarter} Tahun ${year}`,
              nowDate.getTime(),
            )} Hubungi Admin untuk membuka periode.`
            return current
          }
          const blockingExisting = current.records.find(
            (r) =>
              r.type === "Laporan Triwulan" &&
              r.period === submittedRecord.period &&
              recordMatchesUnitCode(r, subUnit) &&
              ((r.unsubmittedClosed && r.status === "Disetujui") ||
                (!r.unsubmittedClosed &&
                  (r.status === "Menunggu" || r.status === "Disetujui"))),
          )
          if (blockingExisting) {
            blockError = blockingExisting.unsubmittedClosed
              ? `Triwulan ${quarter} Tahun ${year} sudah ditetapkan Tidak Terlaporkan dan disahkan.`
              : blockingExisting.status === "Disetujui"
                ? `Laporan Triwulan ${quarter} Tahun ${year} sudah berstatus Sudah Dilaporkan.`
                : `Laporan Triwulan ${quarter} Tahun ${year} sudah terkirim dan sedang menunggu verifikasi Admin.`
            return current
          }
          const droppedIds: Record<string, string> = {}
          const remaining = current.records.filter((r) => {
            const shouldDrop =
              r.type === "Laporan Triwulan" &&
              (r.status === "Draf" ||
                r.status === "Revisi" ||
                r.unsubmittedClosed ||
                r.id === standardizedId) &&
              r.period === submittedRecord.period &&
              recordMatchesUnitCode(r, subUnit)
            if (shouldDrop && r.id !== standardizedId) {
              droppedIds[r.id] = nowIso
            }
            return !shouldDrop
          })
          if (activeDraftId && activeDraftId !== standardizedId) {
            droppedIds[activeDraftId] = nowIso
          }
          const nextDeleted = {
            ...(current.deletedRecordIds ?? {}),
            ...droppedIds,
          }
          delete nextDeleted[standardizedId]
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
          const liveFinalPrograms = prepareProgramsForRecord(
            stateRef.current.programs,
            quarter,
            year,
            nowDate.getTime(),
            current.periods,
            true,
          )
          const liveLateNotes: Record<string, NonNullable<TriwulanSasaranItem["lateStatus"]>> = {}
          for (const p of liveFinalPrograms) {
            for (const s of p.sasaranList) {
              if (s.lateStatus && s.adminLateNote?.startsWith("Ditetapkan Admin:")) {
                liveLateNotes[s.id] = s.lateStatus
              }
            }
          }
          const liveSubmittedRecord: HistoryRecord = {
            ...submittedRecord,
            items: buildTriwulanItems(liveFinalPrograms),
            triwulanPrograms: liveFinalPrograms,
            ...(Object.keys(liveLateNotes).length > 0 ? { lateNotes: liveLateNotes } : {}),
          }
          return {
            ...current,
            records: promoteDraftToSubmitted(
              remaining,
              activeDraftId,
              liveSubmittedRecord,
            ),
            deletedRecordIds: nextDeleted,
            notifications: appendNotifications(clearedNotifs, adminNotif),
          }
        },
        {
          action: priorRevisionRecord ? "tw_resubmitted" : "tw_submitted",
          entityType: "document",
          entityId: standardizedId,
          summary: `${unitLabel} ${priorRevisionRecord ? "mengirim ulang perbaikan" : "mengirim"} ${submittedRecord.title} (${submittedRecord.period}) ke antrean verifikasi Admin.`,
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
          "Gagal mengirim Laporan Triwulan ke server. Periksa input atau koneksi lalu coba lagi.",
        "error",
      )
      return false
    }

    stateRef.current.activeDraftId = null
    setActiveDraftId(null)
    setLastSavedAt("")
    setLastModifiedAt("")
    setDirtyWithoutDraft(false)
    setAttempted(false)
    setSuccessInfo({
      title: priorRevisionRecord
        ? "Perbaikan Laporan Triwulan Berhasil Dikirim"
        : "Laporan Triwulan Berhasil Dikirim",
      subtitle:
        "Laporan telah tersimpan di database server dan masuk ke antrean verifikasi Admin.",
      documentTitle: submittedRecord.title,
      period: submittedRecord.period,
      unit: lockedOrg.unitLabel,
      sentAt,
      statusLabel: "Menunggu Verifikasi",
    })
    return true
  }

  const { primaryUnit, hierarchySubtitle } = formatUnitHierarchyDisplay(
    unit,
    subUnit,
    session,
  )
  const strategicGoals = data.strategicGoals ?? []
  const goalCodeMap = useMemo(
    () => buildGoalCodeLookup(strategicGoals),
    [strategicGoals],
  )

  const displayCompleteness = isPeriodSubmittedReadonly
    ? computeCompleteness(displayPrograms, quarter)
    : completeness

  const statusTone: WorkflowStatusTone = !prereq.canAccessTriwulan
    ? prereq.status === "revision"
      ? "revision"
      : prereq.status === "waiting"
        ? "waiting"
        : "idle"
    : isClosedWithoutSubmission
      ? "error"
      : isPeriodSubmittedReadonly
        ? latestSubmittedPeriodRecord?.status === "Disetujui"
          ? "approved"
          : "sent"
        : latestSubmittedPeriodRecord?.status === "Revisi"
          ? "revision"
          : activeDraftId !== null
            ? storageError
              ? "error"
              : "draft"
            : "idle"

  const statusText = !prereq.canAccessTriwulan
    ? prereq.status === "revision"
      ? "Sasaran Perlu Revisi"
      : prereq.status === "waiting"
        ? "Menunggu Verifikasi Sasaran"
        : prereq.status === "incomplete"
          ? "Sasaran Belum Lengkap"
          : "Menunggu Sasaran Sudah Dilaporkan"
    : isClosedWithoutSubmission
      ? "Tidak Terlaporkan"
      : isPeriodSubmittedReadonly
        ? latestSubmittedPeriodRecord?.status === "Disetujui"
          ? "Sudah Dilaporkan"
          : "Laporan Terkirim"
        : latestSubmittedPeriodRecord?.status === "Revisi"
          ? activeDraftId !== null
            ? storageError
              ? "Perlu Revisi · Gagal Simpan"
              : "Perlu Revisi · Draf Tersimpan"
            : dirtyWithoutDraft
              ? "Perlu Revisi · Belum Disimpan"
              : "Perlu Revisi"
          : activeDraftId !== null
            ? storageError
              ? "Draf Belum Tersimpan"
              : "Draf Tersimpan"
            : "Belum Disimpan"

  const workflowSteps: WorkflowStepItem[] = [
    {
      stepNumber: 1,
      label: "Sasaran Sudah Dilaporkan",
      state: prereq.canAccessTriwulan
        ? "done"
        : prereq.status === "revision"
          ? "warning"
          : "active",
    },
    {
      stepNumber: 2,
      label: "Pengisian Realisasi",
      state: !prereq.canAccessTriwulan
        ? "upcoming"
        : isPeriodSubmittedReadonly
          ? "done"
          : "active",
    },
    {
      stepNumber: 3,
      label: "Verifikasi Admin",
      state: !hasSubmittedPeriodOnly || !latestSubmittedPeriodRecord
        ? "upcoming"
        : latestSubmittedPeriodRecord.status === "Disetujui"
          ? "done"
          : latestSubmittedPeriodRecord.status === "Menunggu"
            ? "active"
            : latestSubmittedPeriodRecord.status === "Revisi"
              ? "warning"
              : "upcoming",
    },
    {
      stepNumber: 4,
      label: "Laporan Sudah Dilaporkan",
      state:
        hasSubmittedPeriodOnly &&
          latestSubmittedPeriodRecord?.status === "Disetujui"
          ? "done"
          : "upcoming",
    },
  ]

  const readyRowsCount = flatRows.filter((r) => r.isComplete).length

  const previewRecord = previewOpen
    ? isPeriodSubmittedReadonly && latestSubmittedPeriodRecord
      ? latestSubmittedPeriodRecord
      : {
          ...buildDraft(
            activeDraftId ?? "PRATINJAU-SEMENTARA",
            { programs: displayPrograms, quarter, year },
            lastModifiedAt,
          ),
          ...(isClosedWithoutSubmission ? { unsubmittedClosed: true } : {}),
        }
    : null

  return (
    <div className="report-page">
      <WorkflowHeroCard
        title={
          <>
            Laporan Realisasi Triwulan {quarter}{" "}
            <span className="report-title-year">{year}</span>
          </>
        }
        statusLabel={statusText}
        statusTone={statusTone}
        unitLabel={primaryUnit}
        hierarchyLabel={hierarchySubtitle}
        session={session}
        stepperAriaLabel="Tahapan pelaporan realisasi triwulan"
        steps={workflowSteps}
        controls={
          <div className="workflow-select-group">
            <label
              className="workflow-select-control"
              htmlFor="triwulan-quarter"
            >
              <Icon name="calendar" size={14} />
              <span className="sr-only">Triwulan pelaporan</span>
              <select
                id="triwulan-quarter"
                name="quarter"
                aria-label="Triwulan pelaporan"
                value={quarter}
                onChange={(e) => handleSelectPeriod(year, e.target.value)}
              >
                {(["I", "II", "III", "IV"] as const).map((q) => {
                  const qState = getPeriodState(
                    data.periods[`${year}-${q}`],
                    nowMs,
                  )
                  const tag = formatPeriodStatusTag(qState.status)
                  return (
                    <option key={q} value={q}>
                      Triwulan {q} ({quarterDescriptions[q]}) · {tag}
                    </option>
                  )
                })}
              </select>
            </label>
            <label
              className="workflow-select-control is-year"
              htmlFor="triwulan-year"
            >
              <span className="sr-only">Tahun pelaporan</span>
              <select
                id="triwulan-year"
                name="year"
                aria-label="Tahun pelaporan"
                value={year}
                onChange={(e) => handleSelectPeriod(e.target.value, quarter)}
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
          </div>
        }
        metaExtraLeft={
          prereq.canAccessTriwulan ? (
            <>
              <span className="workflow-meta-sep" aria-hidden="true" />
              <span className="workflow-meta-item is-source">
                <Icon name="checkCircle" size={15} />
                <span>
                  Sumber RKA:{" "}
                  <strong className="workflow-source-text">
                    {prereq.approvedRecord
                      ? formatDisplayDocumentCode(prereq.approvedRecord)
                      : "-"}
                  </strong>
                </span>
              </span>
            </>
          ) : undefined
        }
        metaRight={
          <>
            <span className="workflow-meta-item">
              <Icon name="clock" size={14} />
              <span>
                Batas:{" "}
                <strong>{formatDeadlineSummary(currentPeriod, nowMs)}</strong>
              </span>
            </span>
            {prereq.canAccessTriwulan && (
              <>
                <span className="workflow-meta-sep" aria-hidden="true" />
                <span className="workflow-meta-item workflow-completeness-meta">
                  <span>Kelengkapan:</span>
                  <span className="hero-progress-pill">
                    <span className="hero-progress-track" aria-hidden="true">
                      <span
                        className="hero-progress-fill"
                        style={{ width: `${displayCompleteness}%` }}
                      />
                    </span>
                    <strong>{displayCompleteness}%</strong>
                  </span>
                </span>
              </>
            )}
          </>
        }
      />

      {!prereq.canAccessTriwulan ? (
        <section
          className="panel prerequisite-locked-panel"
          aria-label="Prasyarat Sasaran Kinerja belum terpenuhi"
        >
          <div className="prerequisite-locked-icon" aria-hidden="true">
            <Icon name="lock" size={28} />
          </div>
          <h2>Modul Laporan Triwulan Terkunci (Prasyarat Sasaran Kinerja)</h2>
          <p>
            {prereq.status === "missing"
              ? session?.role === "pimpinan"
                ? `${lockedOrg.subUnit || lockedOrg.unitLabel} belum menginput Sasaran Kinerja Tahun ${year}. Sesuai aturan sistem, Sasaran Kinerja wajib diselesaikan terlebih dahulu.`
                : `Unit ${lockedOrg.unitLabel} belum menginput Sasaran Kinerja Tahun ${year}. Sesuai aturan sistem, unit wajib menyelesaikan pemilihan sasaran strategis dan program kerja terlebih dahulu.`
              : prereq.status === "incomplete"
                ? `Sasaran Kinerja Tahun ${year} ${session?.role === "pimpinan" ? lockedOrg.subUnit || lockedOrg.unitLabel : `unit ${lockedOrg.unitLabel}`} belum melengkapi Sasaran Strategis dan Program Kerja. Lengkapi dokumen tersebut hingga berstatus Sudah Dilaporkan dari Admin.`
                : prereq.status === "draft"
                  ? `Sasaran Kinerja Tahun ${year} ${session?.role === "pimpinan" ? lockedOrg.subUnit || lockedOrg.unitLabel : `unit ${lockedOrg.unitLabel}`} masih berstatus Draf dan belum dikirim untuk verifikasi Admin.`
                  : prereq.status === "waiting"
                    ? `Sasaran Kinerja Tahun ${year} (${prereq.latestRecord?.id}) sedang menunggu verifikasi dari Admin. Begitu berstatus Sudah Dilaporkan, seluruh sasaran strategis, program kerja, dan sasaran otomatis tertarik ke halaman ini.`
                    : `Sasaran Kinerja Tahun ${year} (${prereq.latestRecord?.id}) dikembalikan dengan status Revisi oleh Admin. Tuntaskan perbaikan revisi hingga berstatus Sudah Dilaporkan agar lembar kerja Triwulan terbuka otomatis.`}
          </p>
          <div className="prerequisite-locked-actions">
            {(prereq.status === "missing" || prereq.status === "draft") &&
              onOpenSasaranKinerja && (
                <button
                  type="button"
                  className="primary-button"
                  onClick={onOpenSasaranKinerja}
                >
                  <Icon name="target" size={16} />
                  <span>
                    {prereq.status === "draft"
                      ? "Lanjutkan Draf Sasaran Kinerja"
                      : "Isi Sasaran Kinerja Sekarang"}
                  </span>
                </button>
              )}
            {onViewHistory && (
              <button
                type="button"
                className="secondary-button"
                onClick={onViewHistory}
              >
                <Icon name="history" size={15} />
                <span>Buka Riwayat Dokumen</span>
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          {activeRevisionInfo && (
            <div className="revision-alert triwulan-revision-banner" role="alert">
              <span>!</span>
              <div>
                <strong>
                  Laporan dikembalikan untuk perbaikan ({activeRevisionInfo.actor})
                </strong>
                {activeRevisionInfo.entries.length > 0 ? (
                  <ul className="sk-revision-note-list">
                    {activeRevisionInfo.entries.map((entry, i) => (
                      <li key={`${entry.rowNumber ?? "g"}-${i}`}>
                        <strong>{entry.label}:</strong> {entry.note}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    Data sebelumnya telah dimuat ulang. Perbaiki baris terkait
                    lalu kirim ulang laporan.
                  </p>
                )}
              </div>
            </div>
          )}

          {counts.late > 0 && !isClosedWithoutSubmission && (
            <div className="carryover-alert-banner" role="status">
              <Icon name="alert" size={18} />
              <div className="carryover-alert-copy">
                <strong>
                  {counts.late} sasaran melewati target waktu dari triwulan
                  sebelumnya
                </strong>
                <span>
                  Program yang belum mencapai 100% tetap terbuka. Isi capaian
                  riil terakhir pada triwulan ini; riwayat triwulan sebelumnya
                  tampil di jendela pengisian sebagai acuan.
                </span>
              </div>
            </div>
          )}

          {quarter === "IV" && (
            <div className="annual-closing-banner" role="note">
              <Icon name="archive" size={18} />
              <div>
                <strong>Triwulan IV adalah laporan akhir tahun {year}</strong>
                <span>
                  Pratinjau dan cetak TW IV memuat seluruh program kerja, baik
                  yang selesai lebih awal maupun yang baru selesai di TW IV.
                </span>
              </div>
            </div>
          )}

          {isPeriodPermanentlyClosed && (
            <div className="period-lock-banner" role="status">
              <Icon name="clock" size={18} />
              <div>
                <strong>
                  {isClosedWithoutSubmission
                    ? "Periode sudah tutup"
                    : "Periode Pelaporan Terkunci"}
                </strong>
                <span>
                  {hasValidatedUnsubmittedClosed
                    ? `Laporan Triwulan ${quarter} Tahun ${year} telah ditetapkan Admin sebagai Tidak Terlaporkan dan laporan tidak dapat diterima lagi.`
                    : isClosedWithoutSubmission
                      ? `Laporan Triwulan ${quarter} Tahun ${year} berstatus Tidak Terlaporkan. Tabel isian dikosongkan otomatis dengan capaian 0%.`
                      : lockReason}
                </span>
              </div>
            </div>
          )}

          <section className="panel matrix-grid-panel">
            <div className="matrix-grid-toolbar">
              <div className="matrix-grid-toolbar-copy">
                <h2>
                  Lembar Kerja Laporan Triwulan {quarter}{" "}
                  <span className="toolbar-mode-note">13 Kolom Resmi</span>
                </h2>
                <p>
                  {isClosedWithoutSubmission
                    ? "Periode sudah tutup (Tidak Terlaporkan · capaian 0%)."
                    : isLockedForNewInput
                      ? "Periode ini sedang terkunci (mode baca-saja). Klik baris untuk melihat detail progres."
                      : "Klik baris untuk mengisi progres. Program yang sudah 100% di triwulan sebelumnya terkunci otomatis."}
                </p>
              </div>
              <div className="matrix-filter-bar">
                <div
                  className="matrix-filter-pills"
                  role="tablist"
                  aria-label="Filter baris laporan triwulan"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={gridFilter === "all"}
                    className={gridFilter === "all" ? "is-active" : ""}
                    onClick={() => setGridFilter("all")}
                  >
                    Semua ({flatRows.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={gridFilter === "active"}
                    className={gridFilter === "active" ? "is-active" : ""}
                    onClick={() => setGridFilter("active")}
                  >
                    Aktif & Carry-Over ({counts.active})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={gridFilter === "late"}
                    className={gridFilter === "late" ? "is-active" : ""}
                    onClick={() => setGridFilter("late")}
                  >
                    Terlambat ({counts.late})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={gridFilter === "locked"}
                    className={gridFilter === "locked" ? "is-active" : ""}
                    onClick={() => setGridFilter("locked")}
                  >
                    Selesai 100% ({counts.locked})
                  </button>
                </div>
                <label
                  className="matrix-search-input"
                  htmlFor="triwulan-grid-search"
                >
                  <Icon name="search" size={15} />
                  <input
                    id="triwulan-grid-search"
                    name="triwulanGridSearch"
                    type="search"
                    placeholder="Cari sasaran, program, atau kendala..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </label>
              </div>
            </div>

            <div className="official-grid-scroll" data-lenis-prevent>
              {(() => {
                const cols = getTriwulanColumnHeaders(year)
                return (
                  <table className="triwulan-grid-table">
                    <thead>
                      <tr>
                        <th className="th-blue col-no">{cols.no.label}</th>
                        <th className="th-blue col-goal">{cols.goal.label}</th>
                        <th className="th-blue col-program">
                          {cols.program.label}
                        </th>
                        <th className="th-blue col-sasaran">
                          {cols.sasaran.label}
                        </th>
                        <th className="th-blue col-months">
                          {cols.months.label}
                        </th>
                        <th className="th-blue col-stage">
                          {cols.stage.label}
                        </th>
                        <th className="th-blue col-realization">
                          {cols.realization.label}
                        </th>
                        <th className="th-blue col-pct">
                          {cols.percentage.label}
                        </th>
                        <th
                          className="th-pink col-obstacle"
                          title={cols.obstacle.title}
                        >
                          {cols.obstacle.label}
                        </th>
                        <th
                          className="th-pink col-solution"
                          title={cols.solution.title}
                        >
                          {cols.solution.label}
                        </th>
                        <th
                          className="th-pink col-soltime"
                          title={cols.solutionTime.title}
                        >
                          {cols.solutionTime.label}
                        </th>
                        <th className="th-green col-notes">
                          {cols.notes.label}
                        </th>
                        <th className="th-yellow col-evidence">
                          {cols.evidence.label}
                        </th>
                        <th className="th-action col-sticky-action">
                          {cols.action.label}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td colSpan={14} className="matrix-empty-cell is-compact-empty">
                            <div className="matrix-empty-state is-compact">
                              <p>
                                Tidak ada baris program kerja yang sesuai dengan
                                filter atau pencarian Anda.
                              </p>
                              <button
                                type="button"
                                className="secondary-button"
                                onClick={() => {
                                  setGridFilter("all")
                                  setSearchQuery("")
                                }}
                              >
                                Tampilkan Semua Baris
                              </button>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((row, idx) => {
                          const span = filteredMergeSpans[idx]
                          const s = row.sasaran
                          const isLocked = Boolean(s.isLockedCompleted)
                          const isRowReadonly =
                            isLocked ||
                            isPeriodSubmittedReadonly ||
                            isPeriodPermanentlyClosed
                          const rowInvalid =
                            !isPeriodSubmittedReadonly &&
                            attempted &&
                            !row.isComplete
                          const goalCode = resolveGoalCode(
                            goalCodeMap,
                            s.strategicGoalId,
                            row.strategicGoal,
                          )
                          const hasPartialInput = Boolean(
                            s.stage.trim() ||
                            s.realization.trim() ||
                            (s.percentage.trim() && Number(s.percentage) > 0),
                          )
                          const hasPctValue =
                            isClosedWithoutSubmission ||
                            s.percentage.trim() !== "" ||
                            row.isFutureScheduled
                          const numericPct = isClosedWithoutSubmission
                            ? 0
                            : Math.max(
                              0,
                              Math.min(100, parsePercentValue(s.percentage) ?? 0),
                            )
                          const pctText = isClosedWithoutSubmission
                            ? "0%"
                            : s.percentage.trim()
                              ? `${numericPct}%`
                              : row.isFutureScheduled
                                ? "0%"
                                : "Belum diisi"
                          const completionLabel = isClosedWithoutSubmission
                            ? undefined
                            : resolveCompletionLabel(s, quarter)

                          return (
                            <tr
                              key={`${row.programId}-${row.sasaranId}`}
                              className={[
                                !isClosedWithoutSubmission &&
                                "matrix-clickable-row",
                                isLocked && "is-locked-completed",
                                !isClosedWithoutSubmission &&
                                (s.lateStatus === "Terlambat" ||
                                  s.lateStatus === "Tidak Terselesaikan") &&
                                "is-late-row",
                                !isClosedWithoutSubmission &&
                                s.lateStatus === "Pencapaian Terlambat" &&
                                "is-late-achieved-row",
                                rowInvalid && "is-row-invalid",
                              ]
                                .filter(Boolean)
                                .join(" ")}
                              onClick={() => {
                                if (isClosedWithoutSubmission) return
                                if (isRowReadonly) {
                                  setDetailRow(row)
                                } else {
                                  openRowModal(row)
                                }
                              }}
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
                                    <span className="cell-goal-code">
                                      {goalCode}
                                    </span>
                                  )}
                                  <strong>{row.strategicGoal}</strong>
                                </td>
                              )}
                              {span.programSpan > 0 && (
                                <td
                                  className="col-program is-merged-cell"
                                  rowSpan={span.programSpan}
                                >
                                  <strong>{row.programName}</strong>
                                </td>
                              )}
                              <td className="col-sasaran">
                                <span>{s.target || "-"}</span>
                              </td>
                              <td className="col-months">
                                <span className="month-range-text">
                                  {formatBulanPelaksanaan(
                                    s.monthStart,
                                    s.monthEnd,
                                  )}
                                </span>
                              </td>
                              <td className="col-stage">
                                <span
                                  className={
                                    !isClosedWithoutSubmission &&
                                      !s.stage &&
                                      !row.isFutureScheduled
                                      ? "cell-placeholder-text"
                                      : undefined
                                  }
                                >
                                  {isClosedWithoutSubmission
                                    ? ""
                                    : s.stage ||
                                    (row.isFutureScheduled
                                      ? "-"
                                      : "Klik untuk isi...")}
                                </span>
                              </td>
                              <td className="col-realization">
                                <span>
                                  {isClosedWithoutSubmission
                                    ? ""
                                    : s.realization || "-"}
                                </span>
                              </td>
                              <td className="col-pct">
                                {hasPctValue ? (
                                  <div className="cell-pct-meter">
                                    <strong
                                      className={
                                        numericPct >= 100
                                          ? "pct-status-text is-full"
                                          : "pct-status-text is-progress"
                                      }
                                    >
                                      {pctText}
                                    </strong>
                                    <div
                                      className="cell-pct-bar"
                                      aria-hidden="true"
                                    >
                                      <span
                                        className={
                                          numericPct >= 100
                                            ? "is-full"
                                            : "is-progress"
                                        }
                                        style={{ width: `${numericPct}%` }}
                                      />
                                    </div>
                                  </div>
                                ) : (
                                  <span className="pct-status-text is-empty">
                                    Belum diisi
                                  </span>
                                )}
                              </td>
                              <td className="col-obstacle">
                                <span>
                                  {isClosedWithoutSubmission
                                    ? ""
                                    : s.obstacle || "-"}
                                </span>
                              </td>
                              <td className="col-solution">
                                <span>
                                  {isClosedWithoutSubmission
                                    ? ""
                                    : s.solution || "-"}
                                </span>
                              </td>
                              <td className="col-soltime">
                                <span>
                                  {isClosedWithoutSubmission
                                    ? ""
                                    : s.solutionTime || "-"}
                                </span>
                              </td>
                              <td className="col-notes">
                                <div className="notes-stack">
                                  {isClosedWithoutSubmission ? (
                                    <span className="late-status-text is-overdue">
                                      Tidak Terlaporkan
                                    </span>
                                  ) : (
                                    <>
                                      {s.lateStatus === "Tidak Terselesaikan" && (
                                        <span className="late-status-text is-overdue">
                                          Tidak Terselesaikan
                                        </span>
                                      )}
                                      {s.lateStatus === "Terlambat" && (
                                        <span className="late-status-text is-overdue">
                                          Terlambat
                                        </span>
                                      )}
                                      {s.lateStatus ===
                                        "Pencapaian Terlambat" && (
                                        <span className="late-status-text is-late-done">
                                          Pencapaian Terlambat
                                        </span>
                                      )}
                                      {completionLabel && (
                                        <span className="late-status-text is-closed-100">
                                          {completionLabel}
                                        </span>
                                      )}
                                      {(() => {
                                        const cleanNote =
                                          stripLegacyCompletionNote(s.notes)
                                        const hasLateLabel =
                                          s.lateStatus ===
                                            "Tidak Terselesaikan" ||
                                          s.lateStatus === "Terlambat" ||
                                          s.lateStatus ===
                                            "Pencapaian Terlambat"
                                        const fallbackText =
                                          cleanNote ||
                                          (row.isFutureScheduled
                                            ? `Mulai TW ${row.startQuarter}`
                                            : completionLabel || hasLateLabel
                                              ? ""
                                              : "-")
                                        return fallbackText ? (
                                          <span>{fallbackText}</span>
                                        ) : null
                                      })()}
                                      {(() => {
                                        const rowRevNotes =
                                          activeRevisionInfo?.rowNotes.get(
                                            row.rowNumber,
                                          ) ?? []
                                        if (rowRevNotes.length === 0) return null
                                        return (
                                          <div
                                            className="tw-inline-revision-note"
                                            role="note"
                                          >
                                            <strong>Revisi:</strong>{" "}
                                            <span>{rowRevNotes.join(" · ")}</span>
                                          </div>
                                        )
                                      })()}
                                    </>
                                  )}
                                </div>
                              </td>
                              <td
                                className="col-evidence"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {isClosedWithoutSubmission ? null : s.evidenceFile ||
                                  (s.evidence &&
                                    (isUploadedEvidenceUrl(s.evidence.trim()) ||
                                      /^https?:\/\/\S+$/i.test(
                                        s.evidence.trim(),
                                      ))) ? (
                                  <button
                                    type="button"
                                    className="grid-evidence-link"
                                    onClick={() =>
                                      setEvidencePreview({
                                        title: row.programName,
                                        subtitle: s.target,
                                        url: (
                                          s.evidenceFile?.url || s.evidence
                                        ).trim(),
                                        attachment: s.evidenceFile,
                                      })
                                    }
                                  >
                                    <Icon
                                      name={
                                        s.evidenceFile ||
                                        isUploadedEvidenceUrl(s.evidence)
                                          ? "file"
                                          : "download"
                                      }
                                      size={13}
                                    />
                                    <span>
                                      {s.evidenceFile
                                        ? "Berkas"
                                        : isUploadedEvidenceUrl(s.evidence)
                                          ? "Berkas"
                                          : "Lihat Bukti"}
                                    </span>
                                  </button>
                                ) : (
                                  <span className="cell-placeholder-text">
                                    Belum ada bukti
                                  </span>
                                )}
                              </td>
                              <td
                                className="col-sticky-action"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {isClosedWithoutSubmission ? null : (
                                  <div className="sticky-action-stack">
                                    {isRowReadonly ? (
                                      <>
                                        <span
                                          className={`row-status-text ${isLocked || numericPct >= 100
                                            ? "is-closed"
                                            : "is-ready"
                                            }`}
                                        >
                                          <span
                                            className="row-status-dot"
                                            aria-hidden="true"
                                          />
                                          <span>
                                            {isLocked
                                              ? `Selesai TW ${s.completedInQuarter ?? ""}`.trim()
                                              : numericPct >= 100
                                                ? "Selesai 100%"
                                                : latestSubmittedPeriodRecord?.status ===
                                                  "Disetujui"
                                                  ? "Sudah Dilaporkan"
                                                  : hasManualSubmission
                                                    ? "Terkirim"
                                                    : "Terkunci"}
                                          </span>
                                        </span>
                                        <div className="sticky-action-buttons">
                                          <button
                                            type="button"
                                            className="matrix-icon-btn is-locked"
                                            title="Lihat Detail Baris"
                                            aria-label={`Lihat detail baris ${row.rowNumber} (${row.programName})`}
                                            onClick={() => setDetailRow(row)}
                                          >
                                            <Icon name="eye" size={15} />
                                          </button>
                                          <span
                                            className="row-lock-glyph"
                                            title={
                                              latestSubmittedPeriodRecord?.status ===
                                                "Disetujui"
                                                ? "Laporan Sudah Dilaporkan · Terkunci"
                                                : isPeriodSubmittedReadonly
                                                  ? "Laporan Terkirim · Terkunci"
                                                  : "Periode Terkunci"
                                            }
                                            aria-label="Terkunci dan tidak dapat diedit"
                                          >
                                            <Icon name="lock" size={14} />
                                          </span>
                                        </div>
                                      </>
                                    ) : (
                                    <>
                                      <span
                                        className={`row-status-text ${row.isComplete
                                          ? "is-ready"
                                          : hasPartialInput
                                            ? "is-progress"
                                            : "is-empty"
                                          }`}
                                      >
                                        <span
                                          className="row-status-dot"
                                          aria-hidden="true"
                                        />
                                        <span>
                                          {row.isComplete
                                            ? numericPct >= 100
                                              ? "Selesai 100%"
                                              : "Terisi"
                                            : hasPartialInput
                                              ? "Progres"
                                              : "Belum Diisi"}
                                        </span>
                                      </span>
                                      <div className="sticky-action-buttons">
                                        <button
                                          type="button"
                                          className="matrix-icon-btn"
                                          title={
                                            row.isComplete
                                              ? `Perbarui progres baris ${row.rowNumber}`
                                              : `Isi progres baris ${row.rowNumber}`
                                          }
                                          aria-label={
                                            row.isComplete
                                              ? `Perbarui progres baris ${row.rowNumber} (${row.programName})`
                                              : `Isi progres baris ${row.rowNumber} (${row.programName})`
                                          }
                                          disabled={isPeriodPermanentlyClosed}
                                          onClick={() => openRowModal(row)}
                                        >
                                          <Icon name="note" size={15} />
                                        </button>
                                        <button
                                          type="button"
                                          className="matrix-icon-btn"
                                          title="Lihat Detail Baris"
                                          aria-label={`Lihat detail baris ${row.rowNumber} (${row.programName})`}
                                          onClick={() => setDetailRow(row)}
                                        >
                                          <Icon name="eye" size={15} />
                                        </button>
                                      </div>
                                    </>
                                  )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                )
              })()}
            </div>
          </section>

          <div className="report-actions">
            <span className="report-actions-status">
              <span className="actions-progress-track" aria-hidden="true">
                <span
                  className="actions-progress-fill"
                  style={{ width: `${displayCompleteness}%` }}
                />
              </span>
              <span>
                {readyRowsCount}/{flatRows.length} baris siap · Kelengkapan{" "}
                <strong>{displayCompleteness}%</strong>
                {activeDraftId !== null && !isPeriodSubmittedReadonly && (
                  <>
                    {" "}
                    ·{" "}
                    {storageError ? (
                      <span className="workflow-error-text">
                        Gagal menyimpan draf
                      </span>
                    ) : updatedLabel ? (
                      `Diperbarui ${updatedLabel}`
                    ) : (
                      "Simpan otomatis aktif"
                    )}
                  </>
                )}
              </span>
            </span>
            <div>
              <button
                type="button"
                className="secondary-button preview-button"
                disabled={flatRows.length === 0}
                onClick={() =>
                  setPrintPreviewRecord(
                    isPeriodSubmittedReadonly && latestSubmittedPeriodRecord
                      ? latestSubmittedPeriodRecord
                      : buildDraft(
                        activeDraftId ?? "PRATINJAU-SEMENTARA",
                        { programs, quarter, year },
                        lastModifiedAt,
                      ),
                  )
                }
              >
                <Icon name="eye" size={15} /> Pratinjau
              </button>
              {!isPeriodSubmittedReadonly && !isClosedWithoutSubmission && (
                <>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={
                      isPeriodPermanentlyClosed ||
                      flatRows.length === 0
                    }
                    onClick={saveDraft}
                  >
                    Simpan Draf
                  </button>
                  {readyRowsCount > 0 && (
                    <button
                      type="button"
                      className="primary-button"
                      disabled={
                        isPeriodPermanentlyClosed ||
                        flatRows.length === 0 ||
                        readyRowsCount < flatRows.length
                      }
                      title={
                        readyRowsCount < flatRows.length
                          ? `Lengkapi seluruh baris (${readyRowsCount}/${flatRows.length}) sebelum mengirim laporan`
                          : undefined
                      }
                      onClick={requestSubmit}
                    >
                      {latestSubmittedPeriodRecord?.status === "Revisi"
                        ? "Kirim Ulang Laporan"
                        : "Kirim Laporan"}{" "}
                      <Icon name="send" size={14} />
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}

      <AnimatePresence>
        {modalState && (
          <motion.div
            className="submit-success-overlay triwulan-row-modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="triwulan-modal-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <motion.div
              className="triwulan-row-modal is-wide"
              initial={{ opacity: 0, y: 18, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              <header className="triwulan-row-modal-head">
                <div>
                  <span className="triwulan-modal-kicker">
                    TRIWULAN {quarter} · {year} ·{" "}
                    {lockedOrg.unitLabel.toUpperCase()}
                  </span>
                  <h2 id="triwulan-modal-title">
                    {modalState.isLockedCompleted
                      ? "Detail Program Terkunci (Selesai 100%)"
                      : "Pengisian Progres & Realisasi Program Kerja"}
                  </h2>
                </div>
                <button
                  type="button"
                  className="triwulan-modal-close"
                  aria-label="Tutup jendela pengisian"
                  disabled={savingRow || uploadingEvidence}
                  onClick={() => closeRowModal()}
                >
                  ×
                </button>
              </header>

              <div
                ref={modalBodyRef}
                className="triwulan-row-modal-body"
                data-lenis-prevent
              >
                <div className="inherited-rka-summary">
                  <div>
                    <span>Sasaran Strategis</span>
                    <strong>{modalState.strategicGoal}</strong>
                  </div>
                  <div>
                    <span>Program Kerja {year}</span>
                    <strong>{modalState.programName}</strong>
                  </div>
                  <div>
                    <span>Sasaran Kinerja</span>
                    <strong>{modalState.target}</strong>
                  </div>
                  <div>
                    <span>Bulan Pelaksanaan Program Kerja</span>
                    <strong>
                      {formatBulanPelaksanaan(
                        modalState.monthStart,
                        modalState.monthEnd,
                      )}
                    </strong>
                  </div>
                </div>

                {activeRevisionInfo &&
                  (() => {
                    const specificNotes =
                      activeRevisionInfo.rowNotes.get(modalState.rowNumber) ?? []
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

                {modalState.isLockedCompleted && (
                  <div className="locked-100-callout" role="status">
                    <Icon name="lock" size={18} />
                    <div>
                      <strong>
                        Selesai di Triwulan {modalState.completedInQuarter}
                      </strong>
                      <span>
                        Program ini sudah mencapai 100% sehingga terkunci dan
                        tidak dapat diubah pada triwulan berikutnya.
                      </span>
                    </div>
                  </div>
                )}

                {(() => {
                  const history = priorTimeline.get(modalState.rowKey) ?? []
                  const statusSlug = (status: string) =>
                    status === "Disetujui"
                      ? "approved"
                      : status === "Menunggu"
                        ? "waiting"
                        : "revision"
                  return (
                    <section
                      className="tw-history-panel"
                      aria-labelledby="tw-history-title"
                    >
                      <div className="tw-history-head">
                        <h3 id="tw-history-title">
                          Riwayat capaian triwulan sebelumnya
                        </h3>
                        <span>
                          Hanya acuan. Isian Triwulan {quarter} dimulai dari
                          kosong.
                        </span>
                      </div>
                      {history.length === 0 ? (
                        <p className="tw-history-empty">
                          {quarter === "I"
                            ? "Triwulan I adalah periode pertama, belum ada riwayat."
                            : "Belum ada laporan terkirim untuk program ini pada triwulan sebelumnya."}
                        </p>
                      ) : (
                        <ol className="tw-history-list">
                          {history.map((entry) => {
                            const pct = entry.percentage
                            const ev = entry.sasaran.evidence?.trim() ?? ""
                            return (
                              <li
                                key={`${entry.recordId}-${entry.quarter}`}
                                className="tw-history-item"
                              >
                                <div className="tw-history-item-head">
                                  <strong>Triwulan {entry.quarter}</strong>
                                  <span
                                    className={`tw-history-status is-${statusSlug(entry.recordStatus)}`}
                                  >
                                    {formatStatusLabel(entry.recordStatus)}
                                  </span>
                                  <span
                                    className={`tw-history-pct${pct !== null && pct >= 100 ? " is-full" : ""}`}
                                  >
                                    {pct === null ? "-" : `${pct}%`}
                                  </span>
                                </div>
                                <dl className="tw-history-fields">
                                  <div>
                                    <dt>Tahap</dt>
                                    <dd>{entry.sasaran.stage || "-"}</dd>
                                  </div>
                                  <div>
                                    <dt>Realisasi</dt>
                                    <dd>{entry.sasaran.realization || "-"}</dd>
                                  </div>
                                  {entry.sasaran.obstacle && (
                                    <div>
                                      <dt>Kendala</dt>
                                      <dd>
                                        {entry.sasaran.obstacle}
                                        {entry.sasaran.solution &&
                                          `. Rencana: ${entry.sasaran.solution}`}
                                        {entry.sasaran.solutionTime &&
                                          ` (${entry.sasaran.solutionTime})`}
                                      </dd>
                                    </div>
                                  )}
                                  <div>
                                    <dt>Bukti</dt>
                                    <dd>
                                      {entry.sasaran.evidenceFile ||
                                      isUploadedEvidenceUrl(ev) ? (
                                        <button
                                          type="button"
                                          className="grid-evidence-link is-btn"
                                          onClick={() =>
                                            setEvidencePreview({
                                              title: `Eviden Triwulan ${entry.quarter} · ${modalState.programName}`,
                                              subtitle: modalState.target,
                                              url:
                                                entry.sasaran.evidenceFile?.url ||
                                                ev,
                                              attachment:
                                                entry.sasaran.evidenceFile,
                                            })
                                          }
                                        >
                                          <Icon name="eye" size={13} />
                                          <span>
                                            {entry.sasaran.evidenceFile?.name ||
                                              "Lihat / Unduh Berkas"}
                                          </span>
                                        </button>
                                      ) : isValidEvidenceLink(ev) ? (
                                        <a
                                          href={ev}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="grid-evidence-link"
                                        >
                                          Buka tautan
                                          <span aria-hidden="true"> ↗</span>
                                        </a>
                                      ) : (
                                        ev || "-"
                                      )}
                                    </dd>
                                  </div>
                                </dl>
                              </li>
                            )
                          })}
                        </ol>
                      )}
                    </section>
                  )
                })()}

                {!modalState.isLockedCompleted &&
                  (() => {
                    const cmp = compareQuarters(quarter, modalState.targetQuarter)
                    const origDeadline = resolveEffectiveOriginalDeadline(
                      data.periods[`${year}-${modalState.targetQuarter}`],
                    )
                    const reportingOrigDeadline = resolveEffectiveOriginalDeadline(
                      data.periods[`${year}-${quarter}`],
                    )
                    const startQ = quarterFromMonth(modalState.monthStart) || "I"
                    const isActive = compareQuarters(startQ, quarter) <= 0
                    const pastSameQuarterOrig =
                      cmp === 0 &&
                      Boolean(origDeadline) &&
                      nowMs > deadlineCutoff(origDeadline)
                    const pastReportingOrig =
                      isActive &&
                      Boolean(reportingOrigDeadline) &&
                      nowMs > deadlineCutoff(reportingOrigDeadline)
                    return cmp > 0 || pastSameQuarterOrig || pastReportingOrig
                  })() && (
                    <div className="carryover-modal-callout" role="status">
                      <Icon name="alert" size={17} />
                      <div>
                        <strong>Program melewati jadwal pelaksanaan</strong>
                        <span>
                          {quarter === "IV"
                            ? "Apabila hingga akhir Triwulan IV capaian belum mencapai 100%, status menjadi Tidak Terselesaikan. Jika mencapai 100% di TW IV, status tercatat Pencapaian Terlambat."
                            : "Status Terlambat tercatat sampai program mencapai 100%. Setelah selesai, status berubah menjadi Pencapaian Terlambat."}
                        </span>
                      </div>
                    </div>
                  )}

                {modalError && (
                  <div className="login-error" role="alert">
                    <span aria-hidden="true">!</span>
                    <span>{modalError}</span>
                  </div>
                )}

                <div className="modal-form-two-col">
                  <label className="modal-form-field" htmlFor="tw-modal-stage">
                    <div className="field-label-with-counter">
                      <span>
                        Tahap Pelaksanaan (Uraian) <b>*</b>
                      </span>
                      <small className="char-counter">
                        {modalState.stage.length}/600
                      </small>
                    </div>
                    <textarea
                      id="tw-modal-stage"
                      name="stage"
                      rows={3}
                      maxLength={600}
                      readOnly={modalState.isLockedCompleted}
                      placeholder="Uraikan tahapan yang dikerjakan pada triwulan ini"
                      value={modalState.stage}
                      onChange={(e) =>
                        setModalState((prev) =>
                          prev ? { ...prev, stage: e.target.value } : prev,
                        )
                      }
                    />
                  </label>

                  <label
                    className="modal-form-field"
                    htmlFor="tw-modal-realization"
                  >
                    <div className="field-label-with-counter">
                      <span>
                        Realisasi Pelaksanaan (Uraian) <b>*</b>
                      </span>
                      <small className="char-counter">
                        {modalState.realization.length}/600
                      </small>
                    </div>
                    <textarea
                      id="tw-modal-realization"
                      name="realization"
                      rows={3}
                      maxLength={600}
                      readOnly={modalState.isLockedCompleted}
                      placeholder="Uraikan hasil yang sudah terealisasi"
                      value={modalState.realization}
                      onChange={(e) =>
                        setModalState((prev) =>
                          prev ? { ...prev, realization: e.target.value } : prev,
                        )
                      }
                    />
                  </label>
                </div>

                {(() => {
                  const pctRaw = modalState.percentage.trim()
                  const pctError = describePercentValidationError(pctRaw)
                  const parsedPct = parsePercentValue(pctRaw)
                  const pctInvalid = Boolean(pctRaw !== "" && (pctError || parsedPct === null))
                  const isBelowPrior =
                    parsedPct !== null &&
                    modalState.priorPercentage > 0 &&
                    parsedPct < modalState.priorPercentage
                  return (
                    <div className="modal-form-two-col is-pct-time">
                      <label
                        className="modal-form-field"
                        htmlFor="tw-modal-percentage"
                      >
                        <span>
                          Realisasi Pelaksanaan (%) <b>*</b>
                        </span>
                        <div
                          className={`pct-input-shell${pctInvalid ? " is-invalid" : ""}`}
                        >
                          <input
                            id="tw-modal-percentage"
                            name="percentage"
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            maxLength={7}
                            readOnly={modalState.isLockedCompleted}
                            placeholder="Contoh: 70"
                            aria-invalid={pctInvalid}
                            aria-describedby={
                              pctInvalid || isBelowPrior
                                ? "tw-modal-percentage-hint"
                                : undefined
                            }
                            value={modalState.percentage}
                            onChange={(e) => {
                              const next = sanitizePercentInput(e.target.value)
                              setModalState((prev) =>
                                prev ? { ...prev, percentage: next } : prev,
                              )
                            }}
                          />
                          <em className="pct-input-suffix" aria-hidden="true">
                            %
                          </em>
                        </div>
                        {pctInvalid && (
                          <small
                            id="tw-modal-percentage-hint"
                            className="modal-field-hint is-error"
                          >
                            {pctError || "Masukkan angka 0 sampai 100."}
                          </small>
                        )}
                        {!pctInvalid && isBelowPrior && (
                          <small
                            id="tw-modal-percentage-hint"
                            className="modal-field-hint is-warn"
                          >
                            Lebih rendah dari capaian terakhir (
                            {modalState.priorPercentage}%).
                          </small>
                        )}
                      </label>

                      <label
                        className="modal-form-field"
                        htmlFor="tw-modal-notes"
                      >
                        <div className="field-label-with-counter">
                          <span>Keterangan</span>
                          <small className="char-counter">
                            {modalState.notes.length}/300
                          </small>
                        </div>
                        <input
                          id="tw-modal-notes"
                          name="notes"
                          type="text"
                          maxLength={300}
                          autoComplete="off"
                          readOnly={modalState.isLockedCompleted}
                          placeholder="Catatan tambahan (opsional)"
                          value={modalState.notes}
                          onChange={(e) =>
                            setModalState((prev) =>
                              prev ? { ...prev, notes: e.target.value } : prev,
                            )
                          }
                        />
                      </label>
                    </div>
                  )
                })()}

                {!modalState.isLockedCompleted &&
                  (() => {
                    const parsedPct = parsePercentValue(modalState.percentage)
                    if (parsedPct !== null && parsedPct >= 100) {
                      const hasExistingObstacles = Boolean(
                        modalState.obstacle.trim() ||
                          modalState.solution.trim() ||
                          modalState.solutionTime.trim(),
                      )
                      return (
                        <div
                          className={`obstacle-cleared-note${hasExistingObstacles && !confirmClearObstaclesAt100 ? " is-warn" : ""}`}
                          role="status"
                        >
                          <Icon
                            name={hasExistingObstacles ? "alert" : "checkCircle"}
                            size={16}
                          />
                          <div style={{ display: "grid", gap: "6px" }}>
                            <span>
                              {hasExistingObstacles
                                ? "Perhatian: baris ini masih memiliki catatan Kendala, Rencana Penyelesaian, atau Waktu Penyelesaian. Menyimpan capaian 100% akan menghapus ketiga catatan tersebut."
                                : "Capaian 100%. Kolom kendala tidak perlu diisi."}
                            </span>
                            {hasExistingObstacles && (
                              <label
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "8px",
                                  fontWeight: 600,
                                  cursor: "pointer",
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={confirmClearObstaclesAt100}
                                  onChange={(e) =>
                                    setConfirmClearObstaclesAt100(e.target.checked)
                                  }
                                />
                                <span>
                                  Saya setuju menghapus catatan kendala karena
                                  capaian sudah 100% selesai
                                </span>
                              </label>
                            )}
                          </div>
                        </div>
                      )
                    }
                    return (
                      <div className="modal-obstacle-box">
                        <div className="modal-obstacle-head">
                          <strong>Penanganan kendala</strong>
                          <span>
                            Wajib diisi selama capaian belum 100% (cukup isi tanda
                            strip - jika belum ada kendala).
                          </span>
                        </div>
                        <div className="modal-form-three-col">
                          <label
                            className="modal-form-field"
                            htmlFor="tw-modal-obstacle"
                          >
                            <div className="field-label-with-counter">
                              <span>
                                Kendala <b>*</b>
                              </span>
                              <small className="char-counter">
                                {modalState.obstacle.length}/400
                              </small>
                            </div>
                            <textarea
                              id="tw-modal-obstacle"
                              name="obstacle"
                              rows={2}
                              maxLength={400}
                              placeholder="Apa yang membuat program belum 100%?"
                              value={modalState.obstacle}
                              onChange={(e) =>
                                setModalState((prev) =>
                                  prev
                                    ? { ...prev, obstacle: e.target.value }
                                    : prev,
                                )
                              }
                            />
                          </label>
                          <label
                            className="modal-form-field"
                            htmlFor="tw-modal-solution"
                          >
                            <div className="field-label-with-counter">
                              <span>
                                Rencana Penyelesaian Kendala <b>*</b>
                              </span>
                              <small className="char-counter">
                                {modalState.solution.length}/400
                              </small>
                            </div>
                            <textarea
                              id="tw-modal-solution"
                              name="solution"
                              rows={2}
                              maxLength={400}
                              placeholder="Langkah tindak lanjut sampai 100%"
                              value={modalState.solution}
                              onChange={(e) =>
                                setModalState((prev) =>
                                  prev
                                    ? { ...prev, solution: e.target.value }
                                    : prev,
                                )
                              }
                            />
                          </label>
                          <label
                            className="modal-form-field"
                            htmlFor="tw-modal-soltime"
                          >
                            <span>
                              Waktu Penyelesaian Kendala <b>*</b>
                            </span>
                            <input
                              id="tw-modal-soltime"
                              name="solutionTime"
                              type="text"
                              maxLength={120}
                              placeholder="Contoh: Akhir Oktober 2026"
                              value={modalState.solutionTime}
                              onChange={(e) =>
                                setModalState((prev) =>
                                  prev
                                    ? { ...prev, solutionTime: e.target.value }
                                    : prev,
                                )
                              }
                            />
                          </label>
                        </div>
                      </div>
                    )
                  })()}

                {(() => {
                  const evidenceRaw = modalState.evidence.trim()
                  const check =
                    evidenceRaw || modalState.evidenceFile
                      ? checkEvidenceLink(evidenceRaw, modalState.evidenceFile)
                      : null
                  const isEvidenceError = Boolean(check && !check.ok)
                  return (
                    <div className="modal-form-field">
                      <span>
                        Bukti Evidence (Tautan Cloud atau Unggah Berkas) <b>*</b>
                      </span>
                      <div className="evidence-upload-row">
                        <input
                          id="tw-modal-evidence"
                          name="evidence"
                          type="url"
                          inputMode="url"
                          autoComplete="off"
                          readOnly={
                            modalState.isLockedCompleted ||
                            Boolean(modalState.evidenceFile)
                          }
                          placeholder="https://drive.google.com/... atau unggah berkas"
                          aria-invalid={isEvidenceError}
                          aria-describedby={
                            isEvidenceError
                              ? "tw-modal-evidence-hint"
                              : undefined
                          }
                          value={
                            modalState.evidenceFile
                              ? modalState.evidenceFile.name
                              : modalState.evidence
                          }
                          onChange={(e) =>
                            setModalState((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    evidence: e.target.value,
                                    evidenceFile: undefined,
                                  }
                                : prev,
                            )
                          }
                        />
                        {!modalState.isLockedCompleted && (
                          <label
                            className="secondary-button evidence-upload-btn"
                            htmlFor="tw-modal-evidence-file"
                          >
                            <Icon name="upload" size={14} />
                            <span>
                              {uploadingEvidence
                                ? "Mengunggah..."
                                : modalState.evidenceFile
                                  ? "Ganti Berkas"
                                  : "Unggah Berkas"}
                            </span>
                            <input
                              id="tw-modal-evidence-file"
                              name="evidenceFile"
                              type="file"
                              accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx"
                              disabled={uploadingEvidence}
                              className="sr-only"
                              onChange={(e) => void handleUploadEvidenceFile(e)}
                            />
                          </label>
                        )}
                      </div>
                      {modalState.evidenceFile && (
                        <div className="evidence-attached-chip">
                          <span className="evidence-attached-name">
                            <Icon name="file" size={14} />
                            <strong>{modalState.evidenceFile.name}</strong>
                            <small>
                              ({Math.max(1, Math.round(modalState.evidenceFile.size / 1024))} KB)
                            </small>
                          </span>
                          <div className="evidence-attached-actions">
                            <button
                              type="button"
                              className="text-button"
                              onClick={() =>
                                setEvidencePreview({
                                  title: modalState.programName,
                                  subtitle: modalState.target,
                                  url: modalState.evidenceFile!.url,
                                  attachment: modalState.evidenceFile,
                                })
                              }
                            >
                              Pratinjau
                            </button>
                            {!modalState.isLockedCompleted && (
                              <button
                                type="button"
                                className="text-button is-danger-inline"
                                onClick={() => setConfirmRemoveEvidence(true)}
                              >
                                Hapus
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                      <small className="modal-field-hint">
                        Format unggahan: PDF, PNG, JPG, WEBP, DOC/DOCX, XLS/XLSX (maks. 2 MB), atau tempel tautan Google Drive / OneDrive.
                      </small>
                      {isEvidenceError && check && (
                        <small
                          id="tw-modal-evidence-hint"
                          className="modal-field-hint is-error"
                        >
                          {check.message}
                        </small>
                      )}
                    </div>
                  )
                })()}
              </div>

              <footer className="triwulan-row-modal-foot">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={savingRow || uploadingEvidence}
                  onClick={() => closeRowModal()}
                >
                  {modalState.isLockedCompleted ? "Tutup" : "Batal"}
                </button>
                {!modalState.isLockedCompleted && (
                  <div className="triwulan-modal-foot-right">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={savingRow || uploadingEvidence}
                      onClick={() => void applyRowModal("saveDraft")}
                    >
                      {savingRow ? "Menyimpan..." : "Simpan Draf"}
                    </button>
                    <button
                      type="button"
                      className="primary-button"
                      disabled={savingRow || uploadingEvidence}
                      onClick={() => void applyRowModal("apply")}
                    >
                      <Icon name="check" size={15} />
                      <span>{savingRow ? "Menyimpan..." : "Simpan Baris"}</span>
                    </button>
                  </div>
                )}
              </footer>
            </motion.div>
            <button
              type="button"
              className="overlay-close"
              aria-label="Tutup jendela pengisian"
              disabled={savingRow || uploadingEvidence}
              onClick={() => closeRowModal()}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <RowDetailModal
        open={Boolean(detailRow)}
        title="Detail Realisasi Triwulan"
        wide
        {...(() => {
          if (!detailRow) return {}
          const s = detailRow.sasaran
          const pct = parsePercentValue(s.percentage) ?? 0
          const hasPartial = Boolean(
            s.stage.trim() || s.realization.trim() || pct > 0,
          )
          let label = "Belum Diisi"
          let tone: RowDetailStatusTone = "idle"
          if (isClosedWithoutSubmission) {
            label = "Tidak Terlaporkan"
            tone = "late"
          } else if (s.isLockedCompleted) {
            label =
              s.lateStatus === "Pencapaian Terlambat"
                ? `Selesai Terlambat di Triwulan ${s.completedInQuarter ?? ""}`.trim()
                : `Selesai di Triwulan ${s.completedInQuarter ?? ""}`.trim()
            tone =
              s.lateStatus === "Pencapaian Terlambat" ? "late" : "approved"
          } else if (pct >= 100 && s.lateStatus === "Pencapaian Terlambat") {
            label = "Selesai Terlambat (100%)"
            tone = "late"
          } else if (pct >= 100) {
            label = "Selesai 100%"
            tone = "approved"
          } else if (s.lateStatus === "Tidak Terselesaikan") {
            label = `Tidak Terselesaikan (${pct}%)`
            tone = "late"
          } else if (s.lateStatus === "Terlambat") {
            label = `Terlambat (${pct}%)`
            tone = "late"
          } else if (detailRow.isComplete) {
            label = `Terisi (${pct}%)`
            tone = "approved"
          } else if (hasPartial) {
            label = `Progres (${pct}%)`
            tone = "progress"
          }
          return { statusText: label, statusTone: tone }
        })()}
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
                    detailRow.sasaran.strategicGoalId,
                    detailRow.strategicGoal,
                  )
                  return code ? (
                    <span className="cell-goal-code is-inline">{code}</span>
                  ) : null
                })()}
                <strong>{detailRow.strategicGoal}</strong>
              </div>
            </div>
            <div className="row-detail-field">
              <span className="row-detail-label">Program Kerja</span>
              <strong>{detailRow.programName}</strong>
            </div>
            <div className="row-detail-field">
              <span className="row-detail-label">Sasaran</span>
              <p>{detailRow.sasaran.target || "-"}</p>
            </div>
            <div className="row-detail-divider" />
            <div className="row-detail-grid">
              <div className="row-detail-field">
                <span className="row-detail-label">Tahap Pelaksanaan</span>
                <p>{detailRow.sasaran.stage || "-"}</p>
              </div>
              <div className="row-detail-field">
                <span className="row-detail-label">Realisasi Pelaksanaan</span>
                <p>{detailRow.sasaran.realization || "-"}</p>
                {detailRow.sasaran.percentage.trim() && (
                  <small className="row-detail-sub">
                    Capaian: {detailRow.sasaran.percentage.replace("%", "")}%
                  </small>
                )}
              </div>
              <div className="row-detail-field">
                <span className="row-detail-label">Kendala</span>
                <p>{detailRow.sasaran.obstacle || "-"}</p>
              </div>
              <div className="row-detail-field">
                <span className="row-detail-label">Rencana Tindak Lanjut</span>
                <p>{detailRow.sasaran.solution || "-"}</p>
                {detailRow.sasaran.solutionTime && (
                  <small className="row-detail-sub">
                    Waktu: {detailRow.sasaran.solutionTime}
                  </small>
                )}
              </div>
              <div className="row-detail-field">
                <span className="row-detail-label">Bukti Pendukung</span>
                {detailRow.sasaran.evidenceFile ||
                (detailRow.sasaran.evidence &&
                  (isUploadedEvidenceUrl(detailRow.sasaran.evidence.trim()) ||
                    /^https?:\/\/\S+$/i.test(
                      detailRow.sasaran.evidence.trim(),
                    ))) ? (
                  <button
                    type="button"
                    className="grid-evidence-link"
                    onClick={() =>
                      setEvidencePreview({
                        title: detailRow.programName,
                        subtitle: detailRow.sasaran.target,
                        url: (
                          detailRow.sasaran.evidenceFile?.url ||
                          detailRow.sasaran.evidence
                        ).trim(),
                        attachment: detailRow.sasaran.evidenceFile,
                      })
                    }
                  >
                    <Icon
                      name={
                        detailRow.sasaran.evidenceFile ||
                        isUploadedEvidenceUrl(detailRow.sasaran.evidence)
                          ? "file"
                          : "download"
                      }
                      size={14}
                    />
                    <span>
                      {detailRow.sasaran.evidenceFile
                        ? `Pratinjau Berkas (${detailRow.sasaran.evidenceFile.name})`
                        : "Lihat Bukti"}
                    </span>
                  </button>
                ) : (
                  <p>Belum ada bukti</p>
                )}
              </div>
              <div className="row-detail-field">
                <span className="row-detail-label">Keterangan</span>
                <p>
                  {[
                    detailRow.sasaran.lateStatus &&
                    detailRow.sasaran.lateStatus !== "Tepat Waktu"
                      ? detailRow.sasaran.lateStatus
                      : "",
                    resolveCompletionLabel(detailRow.sasaran, quarter),
                    stripLegacyCompletionNote(detailRow.sasaran.notes),
                  ]
                    .filter(Boolean)
                    .join(" · ") || "-"}
                </p>
              </div>
            </div>
          </>
        )}
      </RowDetailModal>

      <DetailModal
        record={previewRecord}
        isDraftPreview={!isPeriodSubmittedReadonly}
        onClose={() => setPreviewOpen(false)}
        onExportExcel={(rec) =>
          notify(exportRecordExcel(rec, { periods: data.periods, nowMs }))
        }
        onPrintPreview={(rec) => {
          setPreviewOpen(false)
          setPrintPreviewRecord(rec)
        }}
      />
      <PrintPreviewModal
        record={printPreviewRecord}
        variant="modal"
        onClose={() => setPrintPreviewRecord(null)}
        headerTitle={`Pratinjau Cetak - Laporan Triwulan ${quarter} ${year}`}
      />
      {confirmRemoveEvidence && modalState?.evidenceFile && (
        <div
          className="submit-success-overlay tw-evidence-delete-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tw-evidence-delete-title"
        >
          <div className="admin-undo-dialog">
            <header className="admin-undo-head">
              <span className="admin-undo-icon" aria-hidden="true">
                <Icon name="trash" size={20} />
              </span>
              <div>
                <h2 id="tw-evidence-delete-title">Hapus Berkas Eviden?</h2>
                <p>{modalState.evidenceFile.name}</p>
              </div>
            </header>
            <p className="admin-undo-copy">
              Berkas bukti{" "}
              <strong>&quot;{modalState.evidenceFile.name}&quot;</strong> akan
              dilepas dari baris ini dan dihapus dari server setelah Anda
              menekan tombol <strong>Simpan Baris</strong> atau{" "}
              <strong>Simpan Draf</strong>. Jika Anda membatalkan jendela isian,
              berkas lama tetap aman.
            </p>
            <footer className="admin-undo-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setConfirmRemoveEvidence(false)}
              >
                Batal
              </button>
              <button
                type="button"
                className="admin-undo-confirm-btn"
                onClick={() => {
                  setConfirmRemoveEvidence(false)
                  void handleRemoveEvidenceFile()
                }}
              >
                <Icon name="trash" size={15} />
                <span>Ya, Hapus Bukti</span>
              </button>
            </footer>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup konfirmasi hapus berkas eviden"
            onClick={() => setConfirmRemoveEvidence(false)}
          />
        </div>
      )}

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
        onClose={() => {
          setSuccessInfo(null)
          onViewHistory?.()
        }}
      />
      <EvidencePreviewModal
        target={evidencePreview}
        onClose={() => setEvidencePreview(null)}
      />
    </div>
  )
}
export default InputLaporanTriwulan

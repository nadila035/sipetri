import { useEffect, useMemo, useRef, useState } from "react"
import type { SetStateAction } from "react"
import { AnimatePresence, motion } from "motion/react"
import {
  compareQuarters,
  describePeriodLockReason,
  formatDeadlineSummary,
  formatPeriodStatusTag,
  getPeriodState,
  quarterFromMonth,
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
import { useConfirmableUnsavedChanges } from "../utils/useUnsavedChanges"
import {
  buildTriwulanItems,
  formatUpdatedAtLabel,
  normalizeTriwulanPrograms,
  promoteDraftToSubmitted,
  upsertDraftRecord,
} from "../utils/drafts"
import {
  computeTableMergeSpans,
  formatBulanPelaksanaan,
} from "../utils/format"
import { getTriwulanColumnHeaders } from "../utils/tableColumns"
import { exportRecordExcel } from "../utils/exportExcel"
import {
  computeLateStatus,
  getUnitAnnualPrerequisiteState,
  recordMatchesUnitCode,
  syncTriwulanFromApprovedAnnual,
} from "../utils/annualSources"
import {
  getSessionLockedOrganization,
  recordBelongsToSession,
} from "../utils/auth"
import { useAuth } from "../AuthContext"
import {
  appendNotifications,
  createAppNotification,
  formatRecordUnitLabel,
} from "../utils/notifications"
import { parseSentAtTimestamp } from "../utils/organizations"
import type {
  HistoryRecord,
  NotifyFn,
  TriwulanProgramItem,
  TriwulanSasaranItem,
} from "../types"

type InputLaporanTriwulanProps = {
  notify: NotifyFn
  resumeDraftId?: string | null
  onViewHistory?: () => void
  onOpenSasaranKinerja?: () => void
  onOpenLateMonitoring?: () => void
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
  pIdx: number
  sIdx: number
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
  stageTargetTime: string
  realization: string
  percentage: string
  obstacle: string
  solution: string
  solutionTime: string
  notes: string
  evidence: string
}

export function InputLaporanTriwulan({
  notify,
  resumeDraftId = null,
  onViewHistory,
  onOpenSasaranKinerja,
  onOpenLateMonitoring,
}: InputLaporanTriwulanProps) {
  const { data, setData, storageError, nowMs } = useReporting()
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
        (record.status === "Menunggu" || record.status === "Disetujui") &&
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

  const resumeRecord =
    requestedResumeRecord &&
    (!requestedResumePeriod ||
      !isPeriodLockedBySubmission(
        requestedResumePeriod.year,
        requestedResumePeriod.quarter,
      ))
      ? requestedResumeRecord
      : !resumeDraftId
        ? findDraftForPeriod(data.year, data.quarter)
        : undefined

  const initialPeriod = resumeRecord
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
    const base = resumeRecord?.triwulanPrograms?.length
      ? normalizeTriwulanPrograms(resumeRecord.triwulanPrograms)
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
      })
    }
    return base
  })

  const [gridFilter, setGridFilter] = useState<GridFilterMode>("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [modalState, setModalState] = useState<RowModalState | null>(null)
  const [modalError, setModalError] = useState("")
  const [detailRow, setDetailRow] = useState<FlatTriwulanRow | null>(null)
  const [dirtyWithoutDraft, setDirtyWithoutDraft] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [printPreviewRecord, setPrintPreviewRecord] =
    useState<HistoryRecord | null>(null)
  const [confirmInfo, setConfirmInfo] = useState<SubmitConfirmInfo | null>(null)
  const [successInfo, setSuccessInfo] = useState<SubmitSuccessInfo | null>(null)

  useDialog(Boolean(modalState), () => {
    setModalState(null)
    setModalError("")
  }, ".triwulan-row-modal-overlay")

  const quarterDescriptions: Record<string, string> = {
    I: "Jan - Mar",
    II: "Apr - Jun",
    III: "Jul - Sep",
    IV: "Okt - Des",
  }

  const key = `${year}-${quarter}`
  const yearOptions = Array.from(new Set([...collectReportingYears(data), year]))
  const currentPeriod = data.periods[key]
  const periodState = getPeriodState(currentPeriod, nowMs)
  const isPeriodLocked = !periodState.canSubmit
  const isLockedForNewInput = isPeriodLocked && activeDraftId === null
  const lockReason = describePeriodLockReason(
    currentPeriod,
    `Triwulan ${quarter} Tahun ${year}`,
    nowMs,
  )
  const updatedLabel = formatUpdatedAtLabel(lastSavedAt)

  const stateRef = useRef({ programs, quarter, year, activeDraftId })
  stateRef.current = { programs, quarter, year, activeDraftId }

  // Real-time reactive sync whenever Admin approves Sasaran Kinerja or prior quarters update
  useEffect(() => {
    if (!prereq.approvedRecord) return
    setProgramsState((prev) => {
      const synced = syncTriwulanFromApprovedAnnual({
        existingPrograms: prev,
        approvedRecord: prereq.approvedRecord!,
        allRecords: data.records,
        year,
        quarter,
        unitCode: subUnit,
      })
      stateRef.current.programs = synced
      return synced
    })
  }, [prereq.approvedRecord, data.records, year, quarter, subUnit])

  const isValidPercentage = (raw: string, minPct = 0) => {
    const trimmed = raw.trim()
    if (trimmed === "") return false
    const val = Number(trimmed)
    return !Number.isNaN(val) && val >= minPct && val <= 100
  }

  const needsFollowUp = (pctRaw: string) => {
    if (pctRaw.trim() === "") return false
    const val = Number(pctRaw)
    return Number.isNaN(val) || val < 100
  }

  const isRowSasaranComplete = (
    s: TriwulanSasaranItem,
    currentQuarter: string,
  ): boolean => {
    if (s.isLockedCompleted) return true
    const startQ = s.startQuarter || quarterFromMonth(s.monthStart) || "I"
    const isFuture = compareQuarters(startQ, currentQuarter) > 0
    const hasStartedEarly = Boolean(
      s.stage.trim() || s.realization.trim() || (s.percentage.trim() && Number(s.percentage) > 0),
    )
    if (isFuture && !hasStartedEarly) {
      return true
    }
    const minPct = s.priorPercentage ?? 0
    if (!s.stage.trim() || !s.realization.trim()) return false
    if (!isValidPercentage(s.percentage, minPct)) return false
    if (
      needsFollowUp(s.percentage) &&
      (!s.obstacle.trim() || !s.solution.trim() || !s.solutionTime.trim())
    ) {
      return false
    }
    return true
  }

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
          (sas.percentage.trim() && Number(sas.percentage) > 0),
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
        const pctNum = Number.parseFloat(sas.percentage || "0") || 0
        const lateStatus = computeLateStatus({
          currentQuarter,
          targetQuarter: targetQ,
          percentage: pctNum,
          completedInQuarter: sas.completedInQuarter,
          explicitOverride: sas.adminLateNote ? sas.lateStatus : undefined,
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

  const persistDraftImmediate = (
    nextPrograms: TriwulanProgramItem[],
    targetYear = stateRef.current.year,
    targetQuarter = stateRef.current.quarter,
    toastMessage?: string,
  ) => {
    const nowIso = new Date().toISOString()
    const draftId =
      stateRef.current.activeDraftId ??
      `DRAF-LTR-${targetYear}-${targetQuarter}-${subUnit.toLowerCase()}-${crypto.randomUUID().slice(0, 6)}`
    const draftRecord = buildDraft(
      draftId,
      { programs: nextPrograms, quarter: targetQuarter, year: targetYear },
      nowIso,
    )
    setData((current) => ({
      ...current,
      records: upsertDraftRecord(current.records, draftRecord),
    }))
    stateRef.current.activeDraftId = draftId
    setActiveDraftId(draftId)
    setLastSavedAt(nowIso)
    setLastModifiedAt(nowIso)
    setDirtyWithoutDraft(false)
    if (toastMessage) {
      notify(toastMessage)
    }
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
    const existingDraft = findDraftForPeriod(nextYear, nextQuarter)
    const nextPrereq = getUnitAnnualPrerequisiteState(
      data.records,
      nextYear,
      subUnit,
    )
    const basePrograms = existingDraft?.triwulanPrograms?.length
      ? normalizeTriwulanPrograms(existingDraft.triwulanPrograms)
      : []
    const synced = nextPrereq.approvedRecord
      ? syncTriwulanFromApprovedAnnual({
        existingPrograms: basePrograms,
        approvedRecord: nextPrereq.approvedRecord,
        allRecords: data.records,
        year: nextYear,
        quarter: nextQuarter,
        unitCode: subUnit,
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

  useConfirmableUnsavedChanges(
    activeDraftId === null && dirtyWithoutDraft,
    "Perubahan progres triwulan belum disimpan sebagai draf. Tetap tinggalkan halaman?",
  )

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

  const isPeriodSubmittedReadonly = Boolean(
    prereq.canAccessTriwulan &&
      latestSubmittedPeriodRecord !== null &&
      (latestSubmittedPeriodRecord.status === "Menunggu" ||
        latestSubmittedPeriodRecord.status === "Disetujui"),
  )

  const hasSubmittedPeriodOnly =
    isPeriodSubmittedReadonly ||
    (prereq.canAccessTriwulan &&
      activeDraftId === null &&
      !dirtyWithoutDraft &&
      latestSubmittedPeriodRecord !== null)

  const displayPrograms = useMemo(() => {
    if (
      isPeriodSubmittedReadonly &&
      latestSubmittedPeriodRecord?.triwulanPrograms?.length
    ) {
      return normalizeTriwulanPrograms(
        latestSubmittedPeriodRecord.triwulanPrograms,
      )
    }
    return programs
  }, [isPeriodSubmittedReadonly, latestSubmittedPeriodRecord, programs])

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
          row.sasaran.lateStatus !== "Terlambat" &&
          row.sasaran.lateStatus !== "Pencapaian Terlambat"
        ) {
          return false
        }
      } else if (gridFilter === "locked") {
        if (!row.sasaran.isLockedCompleted) return false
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
    const locked = flatRows.filter((r) => r.sasaran.isLockedCompleted).length
    const late = flatRows.filter(
      (r) =>
        r.sasaran.lateStatus === "Terlambat" ||
        r.sasaran.lateStatus === "Pencapaian Terlambat",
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
    const s = row.sasaran
    setModalError("")
    setModalState({
      pIdx: row.pIdx,
      sIdx: row.sIdx,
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
      stageTargetTime: s.stageTargetTime ?? "",
      realization: s.realization,
      percentage:
        s.percentage !== ""
          ? s.percentage
          : (s.priorPercentage ?? 0) > 0
            ? String(s.priorPercentage)
            : "",
      obstacle: s.obstacle,
      solution: s.solution,
      solutionTime: s.solutionTime,
      notes: s.notes,
      evidence: s.evidence,
    })
  }

  const applyRowModal = (action: "saveDraft" | "apply" | "nextRow") => {
    if (!modalState) return
    if (modalState.isLockedCompleted) {
      setModalState(null)
      return
    }

    const pctTrimmed = modalState.percentage.trim()
    const minPct = modalState.priorPercentage
    if (pctTrimmed !== "") {
      const pctVal = Number(pctTrimmed)
      if (Number.isNaN(pctVal) || pctVal < 0 || pctVal > 100) {
        setModalError("Persentase realisasi harus berupa angka antara 0 sampai 100.")
        return
      }
      if (pctVal < minPct) {
        setModalError(
          `Realisasi bersifat akumulatif dan tidak boleh turun di bawah capaian sebelumnya (${minPct}%).`,
        )
        return
      }
    }

    if (action !== "saveDraft") {
      if (!modalState.stage.trim()) {
        setModalError("Tahap Pelaksanaan (Uraian) wajib diisi.")
        return
      }
      if (!modalState.realization.trim()) {
        setModalError("Realisasi Pelaksanaan (Uraian) wajib diisi.")
        return
      }
      if (pctTrimmed === "") {
        setModalError("Realisasi Pelaksanaan (%) wajib diisi.")
        return
      }
      if (
        Number(pctTrimmed) < 100 &&
        (!modalState.obstacle.trim() ||
          !modalState.solution.trim() ||
          !modalState.solutionTime.trim())
      ) {
        setModalError(
          "Capaian di bawah 100% wajib melengkapi Kendala, Rencana Penyelesaian, dan Waktu Penyelesaian.",
        )
        return
      }
    }

    const numericPct =
      pctTrimmed !== "" ? Number(pctTrimmed) : modalState.priorPercentage
    const computedLate = computeLateStatus({
      currentQuarter: quarter,
      targetQuarter: modalState.targetQuarter,
      percentage: numericPct,
    })

    const nowIso = new Date().toISOString()
    const nextPrograms = programs.map((prog, pIdx) => {
      if (pIdx !== modalState.pIdx) return prog
      return {
        ...prog,
        sasaranList: prog.sasaranList.map((sas, sIdx) => {
          if (sIdx !== modalState.sIdx) return sas
          return {
            ...sas,
            stage: modalState.stage,
            stageTargetTime: modalState.stageTargetTime,
            realization: modalState.realization,
            percentage: pctTrimmed,
            obstacle: numericPct >= 100 ? "" : modalState.obstacle,
            solution: numericPct >= 100 ? "" : modalState.solution,
            solutionTime: numericPct >= 100 ? "" : modalState.solutionTime,
            notes: modalState.notes,
            evidence: modalState.evidence,
            lateStatus: computedLate,
            draftSavedAt: nowIso,
          }
        }),
      }
    })

    setPrograms(nextPrograms)

    if (action === "saveDraft") {
      persistDraftImmediate(
        nextPrograms,
        year,
        quarter,
        "Draf progres baris berhasil disimpan.",
      )
      setModalState(null)
      setModalError("")
      return
    }

    if (action === "nextRow") {
      persistDraftImmediate(nextPrograms, year, quarter)
      const currentFlatIndex = flatRows.findIndex(
        (r) => r.pIdx === modalState.pIdx && r.sIdx === modalState.sIdx,
      )
      const nextEditable = flatRows
        .slice(currentFlatIndex + 1)
        .find((r) => !r.sasaran.isLockedCompleted)
      if (nextEditable) {
        const updatedSas =
          nextPrograms[nextEditable.pIdx]?.sasaranList[nextEditable.sIdx] ??
          nextEditable.sasaran
        openRowModal({ ...nextEditable, sasaran: updatedSas })
        notify("Baris disimpan ke draf. Melanjutkan ke baris berikutnya.")
        return
      }
      notify("Seluruh baris aktif telah selesai diperbarui dan disimpan ke draf.")
    }

    setModalState(null)
    setModalError("")
  }

  const completeness = computeCompleteness(programs, quarter)

  const saveDraft = () => {
    if (!prereq.canAccessTriwulan) return
    if (isLockedForNewInput) {
      notify(
        `${lockReason} Pilih periode yang sedang dibuka untuk menyimpan laporan.`,
        "error",
      )
      return
    }
    persistDraftImmediate(
      programs,
      year,
      quarter,
      activeDraftId
        ? "Draf laporan triwulan berhasil diperbarui."
        : "Draf laporan triwulan disimpan. Simpan otomatis kini aktif.",
    )
  }

  const requestSubmit = (): boolean => {
    setAttempted(true)
    if (!prereq.canAccessTriwulan) {
      notify(
        `Laporan Triwulan terkunci karena Sasaran Kinerja Tahun ${year} belum disetujui (ACC) Admin PRP.`,
        "error",
      )
      return false
    }
    if (isPeriodLocked) {
      setPreviewOpen(false)
      setPrintPreviewRecord(null)
      notify(
        `${lockReason} Perbaikan revisi tetap dapat dikirim melalui menu Riwayat.`,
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
      const missingObstacle =
        firstBad &&
        firstBad.sasaran.percentage.trim() !== "" &&
        Number(firstBad.sasaran.percentage) < 100 &&
        (!firstBad.sasaran.obstacle.trim() ||
          !firstBad.sasaran.solution.trim() ||
          !firstBad.sasaran.solutionTime.trim())

      notify(
        missingObstacle
          ? `Baris #${firstBad.rowNumber} memiliki realisasi di bawah 100% sehingga wajib mengisi Kendala, Rencana Penyelesaian, dan Waktu Penyelesaian.`
          : firstBad
            ? `Lengkapi progres pada Baris #${firstBad.rowNumber} (${firstBad.programName}) terlebih dahulu sebelum mengirim laporan.`
            : "Tidak ada program kerja yang dapat dikirim.",
        "error",
      )
      window.scrollTo({ top: 0, behavior: "smooth" })
      return false
    }

    setConfirmInfo({
      title: "Konfirmasi Pengiriman Laporan Triwulan",
      description:
        "Pastikan progres tahapan, persentase realisasi akumulatif, kendala, serta tautan dokumen bukti (evidence) telah akurat.",
      documentTitle: `Laporan Realisasi Triwulan ${quarter}`,
      period: `Triwulan ${quarter} · ${year}`,
      unit: lockedOrg.unitLabel,
      summary: `${programs.length} program kerja · ${flatRows.length} sasaran`,
      cancelLabel: "Cek Kembali",
      confirmLabel: "Ya, Kirim Laporan",
    })
    return true
  }

  const commitSubmit = () => {
    setConfirmInfo(null)
    setPreviewOpen(false)
    setPrintPreviewRecord(null)

    const sentAt = new Date().toLocaleString("id-ID")
    const finalPrograms = prepareProgramsForRecord(programs, quarter)
    const lateNotesMap: Record<string, NonNullable<TriwulanSasaranItem["lateStatus"]>> = {}
    for (const p of finalPrograms) {
      for (const s of p.sasaranList) {
        if (s.lateStatus && s.lateStatus !== "Tepat Waktu") {
          lateNotesMap[s.id] = s.lateStatus
        }
      }
    }

    const submittedRecord: HistoryRecord = {
      id: `LTR-${year}-${quarter}-${subUnit}-${crypto.randomUUID().slice(0, 6)}`,
      author: session?.displayName || "Staf Unit",
      type: "Laporan Triwulan",
      title: `Laporan Realisasi Triwulan ${quarter}`,
      period: `Triwulan ${quarter} · ${year}`,
      unit: subUnit || unit,
      parentUnit: unit,
      subUnit: subUnit || unit,
      sentAt,
      status: "Menunggu",
      progress: 100,
      items: buildTriwulanItems(finalPrograms),
      triwulanPrograms: finalPrograms,
      ...(Object.keys(lateNotesMap).length > 0 ? { lateNotes: lateNotesMap } : {}),
    }

    const unitLabel = formatRecordUnitLabel(submittedRecord)
    const adminNotif = createAppNotification({
      recipient: "admin",
      category: "document_submitted",
      title: submittedRecord.title,
      message: `${unitLabel} · ${submittedRecord.period} menunggu verifikasi.`,
      actor: `${submittedRecord.author || "Staf Unit"} (${unitLabel})`,
      targetMenu: "Verifikasi Laporan Triwulan",
      recordId: submittedRecord.id,
      unitLabel,
      periodLabel: submittedRecord.period,
    })

    setData((current) => ({
      ...current,
      records: promoteDraftToSubmitted(
        current.records.filter(
          (r) =>
            !(
              r.type === "Laporan Triwulan" &&
              r.status === "Draf" &&
              r.period === submittedRecord.period &&
              recordMatchesUnitCode(r, subUnit)
            ),
        ),
        activeDraftId,
        submittedRecord,
      ),
      notifications: appendNotifications(current.notifications, adminNotif),
    }))

    stateRef.current.activeDraftId = null
    setActiveDraftId(null)
    setLastSavedAt("")
    setLastModifiedAt("")
    setDirtyWithoutDraft(false)
    setAttempted(false)
    setSuccessInfo({
      title: "Laporan Triwulan Berhasil Dikirim",
      subtitle:
        "Laporan telah tersimpan dan masuk ke antrean verifikasi Admin PRP.",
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
    : isPeriodSubmittedReadonly
      ? latestSubmittedPeriodRecord?.status === "Disetujui"
        ? "approved"
        : "sent"
      : activeDraftId !== null
        ? storageError
          ? "error"
          : "draft"
        : dirtyWithoutDraft
          ? "idle"
          : latestSubmittedPeriodRecord?.status === "Revisi"
            ? "revision"
            : "idle"

  const statusText = !prereq.canAccessTriwulan
    ? prereq.status === "revision"
      ? "Sasaran Perlu Revisi"
      : prereq.status === "waiting"
        ? "Menunggu ACC Sasaran"
        : "Menunggu Sasaran ACC"
    : isPeriodSubmittedReadonly
      ? latestSubmittedPeriodRecord?.status === "Disetujui"
        ? "Disetujui (ACC)"
        : "Laporan Terkirim"
      : activeDraftId !== null
        ? storageError
          ? "Draf Belum Tersimpan"
          : "Draf Tersimpan"
        : dirtyWithoutDraft
          ? "Belum Disimpan"
          : latestSubmittedPeriodRecord?.status === "Revisi"
            ? "Perlu Revisi"
            : "Belum Disimpan"

  const workflowSteps: WorkflowStepItem[] = [
    {
      stepNumber: 1,
      label: "Sasaran Kinerja ACC",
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
      label: "Verifikasi PRP",
      state: !hasSubmittedPeriodOnly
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
      label: "Laporan Disetujui",
      state:
        hasSubmittedPeriodOnly &&
        latestSubmittedPeriodRecord.status === "Disetujui"
          ? "done"
          : "upcoming",
    },
  ]

  const readyRowsCount = flatRows.filter((r) => r.isComplete).length

  const previewRecord = previewOpen
    ? isPeriodSubmittedReadonly && latestSubmittedPeriodRecord
      ? latestSubmittedPeriodRecord
      : buildDraft(
          activeDraftId ?? "PRATINJAU-SEMENTARA",
          { programs, quarter, year },
          lastModifiedAt,
        )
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
        stepperAriaLabel="Tahapan pelaporan realisasi triwulan"
        steps={workflowSteps}
        controls={
          <div className="workflow-select-group">
            <label
              className="workflow-select-control"
              htmlFor="triwulan-quarter"
            >
              <Icon name="calendar" size={14} />
              <span className="sr-only">Triwulan</span>
              <select
                id="triwulan-quarter"
                name="quarter"
                aria-label="Triwulan"
                value={quarter}
                onChange={(e) => switchPeriod(year, e.target.value)}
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
                onChange={(e) => switchPeriod(e.target.value, quarter)}
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            {(quarter !== data.quarter || year !== data.year) && (
              <button
                type="button"
                className="selection-reset-btn"
                onClick={() => switchPeriod(data.year, data.quarter)}
              >
                Gunakan periode aktif
              </button>
            )}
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
                    {prereq.approvedRecord?.id ?? "-"}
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
              ? `Unit ${lockedOrg.unitLabel} belum menginput Sasaran Kinerja Tahun ${year}. Sesuai alur hierarkis sistem, unit wajib mengisi dan merampungkan Sasaran Kinerja terlebih dahulu.`
              : prereq.status === "draft"
                ? `Sasaran Kinerja Tahun ${year} unit ${lockedOrg.unitLabel} masih berstatus Draf dan belum dikirim untuk verifikasi Admin PRP.`
                : prereq.status === "waiting"
                  ? `Sasaran Kinerja Tahun ${year} (${prereq.latestRecord?.id}) sedang menunggu persetujuan (ACC) dari Admin PRP. Begitu disetujui, seluruh sasaran strategis, program kerja, dan target otomatis tertarik ke halaman ini.`
                  : `Sasaran Kinerja Tahun ${year} (${prereq.latestRecord?.id}) dikembalikan dengan status Revisi oleh Admin PRP. Tuntaskan perbaikan revisi agar lembar kerja Triwulan terbuka otomatis.`}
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
          {counts.late > 0 && (
            <div className="carryover-alert-banner" role="status">
              <Icon name="alert" size={18} />
              <div className="carryover-alert-copy">
                <strong>
                  Terdapat {counts.late} sasaran berstatus Terlambat / Carry-Over
                  dari Triwulan sebelumnya
                </strong>
                <span>
                  Item yang belum mencapai 100% pada triwulan targetnya otomatis
                  terbuka kembali untuk dikejar hingga 100% (melanjutkan capaian
                  akumulatif terakhir).
                </span>
              </div>
              {onOpenLateMonitoring && (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={onOpenLateMonitoring}
                >
                  Monitoring Keterlambatan
                </button>
              )}
            </div>
          )}

          {isPeriodLocked && (
            <div className="period-lock-banner" role="status">
              <Icon name="clock" size={18} />
              <div>
                <strong>
                  {activeDraftId !== null
                    ? "Periode Terkunci untuk Pengiriman Baru"
                    : "Periode Pelaporan Terkunci"}
                </strong>
                <span>
                  {lockReason}{" "}
                  {activeDraftId !== null
                    ? "Draf tersimpan tetap dapat ditinjau, namun pengiriman baru menunggu pembukaan waktu dari Admin PRP."
                    : "Pilih periode lain yang berstatus Dibuka, atau hubungi Admin PRP."}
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
                  Klik baris atau ikon aksi pada program untuk mengisi atau
                  memperbarui progres realisasi.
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
                    Close 100% ({counts.locked})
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
                            isLocked || isPeriodSubmittedReadonly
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
                            s.percentage.trim() !== "" || row.isFutureScheduled
                          const numericPct = Math.max(
                            0,
                            Math.min(
                              100,
                              Number(
                                s.percentage.trim()
                                  ? s.percentage.replace("%", "")
                                  : "0",
                              ) || 0,
                            ),
                          )
                          const pctText = s.percentage.trim()
                            ? `${numericPct}%`
                            : row.isFutureScheduled
                              ? "0%"
                              : "Belum diisi"

                          return (
                            <tr
                              key={`${row.programId}-${row.sasaranId}`}
                              className={[
                                "matrix-clickable-row",
                                isLocked && "is-locked-completed",
                                s.lateStatus === "Terlambat" && "is-late-row",
                                s.lateStatus === "Pencapaian Terlambat" &&
                                  "is-late-achieved-row",
                                rowInvalid && "is-row-invalid",
                              ]
                                .filter(Boolean)
                                .join(" ")}
                              onClick={() =>
                                isRowReadonly
                                  ? setDetailRow(row)
                                  : openRowModal(row)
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
                                <small className="cell-sub-meta cell-target-quarter">
                                  Target TW {row.targetQuarter}
                                </small>
                              </td>
                              <td className="col-stage">
                                <span
                                  className={
                                    !s.stage && !row.isFutureScheduled
                                      ? "cell-placeholder-text"
                                      : undefined
                                  }
                                >
                                  {s.stage ||
                                    (row.isFutureScheduled
                                      ? "-"
                                      : "Klik untuk isi...")}
                                </span>
                                {s.stageTargetTime && (
                                  <small className="cell-sub-meta">
                                    Target: {s.stageTargetTime}
                                  </small>
                                )}
                              </td>
                              <td className="col-realization">
                                <span>{s.realization || "-"}</span>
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
                                {(s.priorPercentage ?? 0) > 0 && !isLocked && (
                                  <small className="cell-sub-meta">
                                    Awal: {s.priorPercentage}%
                                  </small>
                                )}
                              </td>
                              <td className="col-obstacle">
                                <span>{s.obstacle || "-"}</span>
                              </td>
                              <td className="col-solution">
                                <span>{s.solution || "-"}</span>
                              </td>
                              <td className="col-soltime">
                                <span>{s.solutionTime || "-"}</span>
                              </td>
                              <td className="col-notes">
                                <div className="notes-stack">
                                  {s.lateStatus === "Terlambat" && (
                                    <span className="late-status-text is-overdue">
                                      Terlambat (Target TW {row.targetQuarter})
                                    </span>
                                  )}
                                  {s.lateStatus === "Pencapaian Terlambat" && (
                                    <span className="late-status-text is-late-done">
                                      Pencapaian Terlambat
                                    </span>
                                  )}
                                  {isLocked && (
                                    <span className="late-status-text is-closed-100">
                                      Close 100% (TW {s.completedInQuarter})
                                    </span>
                                  )}
                                  <span>
                                    {s.notes ||
                                      (row.isFutureScheduled
                                        ? `Mulai TW ${row.startQuarter}`
                                        : "-")}
                                  </span>
                                </div>
                              </td>
                              <td
                                className="col-evidence"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {s.evidence &&
                                /^https?:\/\/\S+$/i.test(s.evidence.trim()) ? (
                                  <a
                                    href={s.evidence.trim()}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="grid-evidence-link"
                                  >
                                    <span>Lihat Bukti</span>
                                    <span aria-hidden="true">↗</span>
                                  </a>
                                ) : (
                                  <span className="cell-placeholder-text">
                                    {s.evidence || "Belum diunggah"}
                                  </span>
                                )}
                              </td>
                              <td
                                className="col-sticky-action"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="sticky-action-stack">
                                  {isRowReadonly ? (
                                    <>
                                      <span
                                        className={`row-status-text ${
                                          isLocked || numericPct >= 100
                                            ? "is-closed"
                                            : "is-ready"
                                        }`}
                                      >
                                        <span
                                          className="row-status-dot"
                                          aria-hidden="true"
                                        />
                                          <span>
                                            {isLocked || numericPct >= 100
                                              ? "Close 100%"
                                              : latestSubmittedPeriodRecord?.status ===
                                                  "Disetujui"
                                                ? "Disetujui"
                                                : "Terkirim"}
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
                                                ? "Laporan Disetujui (ACC) · Terkunci"
                                                : isPeriodSubmittedReadonly
                                                  ? "Laporan Terkirim · Terkunci"
                                                  : "Close 100% · Terkunci"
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
                                        className={`row-status-text ${
                                          row.isComplete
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
                                              ? "Close 100%"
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
                                          disabled={isLockedForNewInput}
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
              {!isPeriodSubmittedReadonly && (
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
                    Kirim Laporan <Icon name="send" size={14} />
                  </button>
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
                  onClick={() => {
                    setModalState(null)
                    setModalError("")
                  }}
                >
                  ×
                </button>
              </header>

              <div className="triwulan-row-modal-body" data-lenis-prevent>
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
                    <span>Jadwal Pelaksanaan</span>
                    <strong>
                      {formatBulanPelaksanaan(
                        modalState.monthStart,
                        modalState.monthEnd,
                      )}{" "}
                      (Target TW {modalState.targetQuarter})
                    </strong>
                  </div>
                </div>

                {modalState.isLockedCompleted && (
                  <div className="locked-100-callout" role="status">
                    <Icon name="lock" size={18} />
                    <div>
                      <strong>
                        Status Close / Terkunci Otomatis (Tervalidasi 100% di
                        Triwulan {modalState.completedInQuarter})
                      </strong>
                      <span>
                        Program ini sudah mencapai realisasi 100% dan disetujui
                        Admin PRP pada triwulan sebelumnya sehingga bersifat
                        read-only pada periode berikutnya.
                      </span>
                    </div>
                  </div>
                )}

                {!modalState.isLockedCompleted &&
                  modalState.carryOverFromQuarter && (
                    <div className="carryover-modal-callout" role="status">
                      <Icon name="alert" size={17} />
                      <div>
                        <strong>
                          Carry-Over Akumulatif dari Triwulan{" "}
                          {modalState.carryOverFromQuarter} (Capaian Terakhir:{" "}
                          {modalState.priorPercentage}%)
                        </strong>
                        <span>
                          Lanjutkan pengisian progres mulai dari{" "}
                          {modalState.priorPercentage}% hingga mencapai 100%.
                          {compareQuarters(quarter, modalState.targetQuarter) >
                            0 &&
                            " Karena melewati periode target awal, sistem menandai catatan keterlambatan secara otomatis."}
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
                    <span>
                      Tahap Pelaksanaan (Uraian) <b>*</b>
                    </span>
                    <textarea
                      id="tw-modal-stage"
                      name="stage"
                      rows={3}
                      readOnly={modalState.isLockedCompleted}
                      placeholder="Uraikan tahapan pelaksanaan kegiatan pada triwulan ini..."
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
                    <span>
                      Realisasi Pelaksanaan (Uraian) <b>*</b>
                    </span>
                    <textarea
                      id="tw-modal-realization"
                      name="realization"
                      rows={3}
                      readOnly={modalState.isLockedCompleted}
                      placeholder="Uraikan hasil capaian konkret yang telah terealisasi..."
                      value={modalState.realization}
                      onChange={(e) =>
                        setModalState((prev) =>
                          prev ? { ...prev, realization: e.target.value } : prev,
                        )
                      }
                    />
                  </label>
                </div>

                <div className="modal-form-two-col">
                  <div className="modal-form-field">
                    <label htmlFor="tw-modal-percentage">
                      <span>
                        Realisasi Pelaksanaan (%) Akumulatif <b>*</b>{" "}
                        {modalState.priorPercentage > 0 && (
                          <small>(Min. {modalState.priorPercentage}%)</small>
                        )}
                      </span>
                    </label>
                    <div className="pct-input-row">
                      <input
                        id="tw-modal-percentage"
                        name="percentage"
                        type="number"
                        min={modalState.priorPercentage}
                        max={100}
                        readOnly={modalState.isLockedCompleted}
                        placeholder={`${modalState.priorPercentage} - 100`}
                        value={modalState.percentage}
                        onChange={(e) =>
                          setModalState((prev) =>
                            prev ? { ...prev, percentage: e.target.value } : prev,
                          )
                        }
                      />
                      {!modalState.isLockedCompleted && (
                        <div className="pct-quick-btns">
                          {[
                            Math.min(100, Math.max(25, modalState.priorPercentage + 15)),
                            Math.min(100, Math.max(50, modalState.priorPercentage + 25)),
                            100,
                          ]
                            .filter((v, i, arr) => arr.indexOf(v) === i && v >= modalState.priorPercentage)
                            .map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() =>
                                  setModalState((prev) =>
                                    prev
                                      ? { ...prev, percentage: String(preset) }
                                      : prev,
                                  )
                                }
                              >
                                {preset}%
                              </button>
                            ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <label
                    className="modal-form-field"
                    htmlFor="tw-modal-stage-time"
                  >
                    <span>
                      Target Waktu Tahap <small>(Opsional)</small>
                    </span>
                    <input
                      id="tw-modal-stage-time"
                      name="stageTargetTime"
                      type="text"
                      readOnly={modalState.isLockedCompleted}
                      placeholder="Contoh: Minggu ke-3 Agustus 2026"
                      value={modalState.stageTargetTime}
                      onChange={(e) =>
                        setModalState((prev) =>
                          prev
                            ? { ...prev, stageTargetTime: e.target.value }
                            : prev,
                        )
                      }
                    />
                  </label>
                </div>

                {(modalState.percentage.trim() === "" ||
                  Number(modalState.percentage) < 100) &&
                  !modalState.isLockedCompleted && (
                    <div className="modal-obstacle-box">
                      <div className="modal-obstacle-head">
                        <strong>
                          Penanganan Kendala (Wajib diisi jika capaian di bawah
                          100%)
                        </strong>
                        <span>
                          Sesuai kolom merah muda pada tabel resmi Laporan
                          Triwulan.
                        </span>
                      </div>
                      <div className="modal-form-three-col">
                        <label
                          className="modal-form-field"
                          htmlFor="tw-modal-obstacle"
                        >
                          <span>
                            Kendala <b>*</b>
                          </span>
                          <textarea
                            id="tw-modal-obstacle"
                            name="obstacle"
                            rows={2}
                            placeholder="Jelaskan kendala penyebab program belum 100%..."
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
                          <span>
                            Rencana Penyelesaian Kendala <b>*</b>
                          </span>
                          <textarea
                            id="tw-modal-solution"
                            name="solution"
                            rows={2}
                            placeholder="Langkah tindak lanjut untuk mencapai 100%..."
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
                  )}

                <div className="modal-form-two-col">
                  <label className="modal-form-field" htmlFor="tw-modal-notes">
                    <span>Keterangan</span>
                    <textarea
                      id="tw-modal-notes"
                      name="notes"
                      rows={2}
                      readOnly={modalState.isLockedCompleted}
                      placeholder="Catatan tambahan pelaksanaan..."
                      value={modalState.notes}
                      onChange={(e) =>
                        setModalState((prev) =>
                          prev ? { ...prev, notes: e.target.value } : prev,
                        )
                      }
                    />
                  </label>

                  <label className="modal-form-field" htmlFor="tw-modal-evidence">
                    <span>Link Evidence (Tautan Bukti Dokumen)</span>
                    <input
                      id="tw-modal-evidence"
                      name="evidence"
                      type="url"
                      readOnly={modalState.isLockedCompleted}
                      placeholder="https://drive.google.com/..."
                      value={modalState.evidence}
                      onChange={(e) =>
                        setModalState((prev) =>
                          prev ? { ...prev, evidence: e.target.value } : prev,
                        )
                      }
                    />
                  </label>
                </div>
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
                  {modalState.isLockedCompleted ? "Tutup" : "Batal"}
                </button>
                {!modalState.isLockedCompleted && (
                  <div className="triwulan-modal-foot-right">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => applyRowModal("saveDraft")}
                    >
                      Simpan Draf
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => applyRowModal("nextRow")}
                    >
                      Simpan & Baris Berikutnya
                    </button>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => applyRowModal("apply")}
                    >
                      <Icon name="check" size={15} />
                      <span>Simpan Baris</span>
                    </button>
                  </div>
                )}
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
        title="Detail Realisasi Triwulan"
        wide
        {...(() => {
          if (!detailRow) return {}
          const s = detailRow.sasaran
          const pct = Number(s.percentage.replace("%", "")) || 0
          const hasPartial = Boolean(
            s.stage.trim() || s.realization.trim() || pct > 0,
          )
          let label = "Belum Diisi"
          let tone: RowDetailStatusTone = "idle"
          if (s.isLockedCompleted || pct >= 100) {
            label = "Close 100%"
            tone = "approved"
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
                {detailRow.sasaran.stageTargetTime && (
                  <small className="row-detail-sub">
                    Target: {detailRow.sasaran.stageTargetTime}
                  </small>
                )}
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
                {detailRow.sasaran.evidence &&
                /^https?:\/\/\S+$/i.test(detailRow.sasaran.evidence.trim()) ? (
                  <a
                    href={detailRow.sasaran.evidence.trim()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="grid-evidence-link"
                  >
                    Lihat Bukti ↗
                  </a>
                ) : (
                  <p>{detailRow.sasaran.evidence || "Belum diunggah"}</p>
                )}
              </div>
              <div className="row-detail-field">
                <span className="row-detail-label">Keterangan</span>
                <p>{detailRow.sasaran.notes || "-"}</p>
              </div>
            </div>
          </>
        )}
      </RowDetailModal>

      <DetailModal
        record={previewRecord}
        isDraftPreview={!isPeriodSubmittedReadonly}
        onClose={() => setPreviewOpen(false)}
        onExportExcel={(rec) => notify(exportRecordExcel(rec))}
        onPrintPreview={(rec) => {
          setPreviewOpen(false)
          setPrintPreviewRecord(rec)
        }}
      />
      <PrintPreviewModal
        record={printPreviewRecord}
        variant="officialModal"
        onClose={() => setPrintPreviewRecord(null)}
        headerTitle={`Pratinjau Cetak - Laporan Triwulan ${quarter} ${year}`}
        annualSourceId={prereq.approvedRecord?.id}
        unitHierarchyLabel={`${primaryUnit} (${hierarchySubtitle})`}
        strategicGoals={strategicGoals}
        confirmSubmitLabel="Kirim Laporan"
        confirmSubmitDisabled={isPeriodLocked}
        onConfirmSubmit={requestSubmit}
      />
      <SubmitConfirmModal
        info={confirmInfo}
        onCancel={() => setConfirmInfo(null)}
        onConfirm={commitSubmit}
      />
      <SubmitSuccessModal
        info={successInfo}
        onClose={() => {
          setSuccessInfo(null)
          onViewHistory?.()
        }}
      />
    </div>
  )
}
export default InputLaporanTriwulan

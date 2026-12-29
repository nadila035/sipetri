import { useEffect, useMemo, useRef, useState } from "react"
import { Icon } from "../components/Icon"
import { IndukUnitReportingChart } from "../components/MonitoringOverview"
import {
  formatStatusLabel,
  getDeadlineCardModel,
  getPeriodState,
} from "../utils/workflow"
import {
  aggregateQuarterRealCondition,
  formatQuarterStepCondition,
  realStatusCssTone,
  summarizeQuarterRealCondition,
  type QuarterStepConditionTone,
} from "../utils/statusRules"
import { extractDashboardAnnualMetrics } from "../utils/drafts"
import {
  computeUnitQuarterAchievement,
  formatCapaianPercent,
  resolveLatestOpenedQuarter,
} from "../utils/dashboardMetrics"
import {
  filterRecordsForSession,
  filterVisibleRecordsForSession,
  getSessionLockedOrganization,
  recordBelongsToMonitoredChild,
} from "../utils/auth"
import { getUnitAnnualPrerequisiteState } from "../utils/annualSources"
import {
  getGroupedMonitoredUnitOptions,
  getOrganizationNode,
  parseSentAtTimestamp,
} from "../utils/organizations"
import {
  buildLeaderMonitoringCsv,
  buildLeaderMonitorRows,
  computeLeaderMonitoringSummary,
  filterLeaderMonitorRows,
  type LeaderMonitorStatusFilter,
} from "../utils/leaderMonitor"
import {
  collectLateTriwulanItems,
  computeMonitoringSummaryCounts,
  isQuarterClosedForUnsubmittedTrigger,
} from "../utils/lateMonitoring"
import { refreshScrollLayout } from "../utils/useMotion"
import { useAuth } from "../AuthContext"
import { collectReportingYears, useReporting } from "../ReportingContext"
import type { NotifyFn } from "../types"
import "../dashboard.css"

type DashboardProps = {
  notify?: NotifyFn
  onSelectMenu: (label: string) => void
  onOpenRevisions: () => void
  onOpenWaitingHistory?: (scope: "all" | "children") => void
  onOpenDocument?: (recordId: string) => void
  onOpenTriwulanPeriod?: (year: string, quarter: string) => void
}

export function Dashboard({
  notify,
  onSelectMenu,
  onOpenRevisions,
  onOpenWaitingHistory,
  onOpenDocument,
  onOpenTriwulanPeriod,
}: DashboardProps) {
  const { data, nowMs, directoryVersion, initialStateLoaded } = useReporting()
  const { session } = useAuth()
  const isPimpinan = session?.role === "pimpinan"
  const lockedOrg = getSessionLockedOrganization(session)
  const unitRecords = filterRecordsForSession(data.records, session)
  const monitoredSubUnits = session?.monitoredSubUnits ?? []
  const hasLeaderMonitoring = isPimpinan && monitoredSubUnits.length > 0
  const monitoredChildRecords = hasLeaderMonitoring
    ? filterVisibleRecordsForSession(data.records, session).filter((record) =>
      recordBelongsToMonitoredChild(record, session),
    )
    : []
  const { year, quarter } = data
  const allYears = collectReportingYears(data)
  const [leaderViewTab, setLeaderViewTab] = useState<"own" | "monitoring">("own")
  const [monitoringYearInput, setMonitoringYearInput] = useState("")
  const [monitoringQuarterInput, setMonitoringQuarterInput] = useState("")
  const monitoringYear = monitoringYearInput || year
  const monitoringQuarter = monitoringQuarterInput || quarter
  const ownTabRef = useRef<HTMLButtonElement>(null)
  const monitoringTabRef = useRef<HTMLButtonElement>(null)
  const [monitorQuery, setMonitorQuery] = useState("")
  const [monitorStatusFilter, setMonitorStatusFilter] =
    useState<LeaderMonitorStatusFilter>("Semua")
  const [monitorGroupFilter, setMonitorGroupFilter] = useState("Semua")
  const [selectedBarKey, setSelectedBarKey] = useState("")

  useEffect(() => {
    if (!hasLeaderMonitoring) return
    const rafId = window.requestAnimationFrame(() => {
      refreshScrollLayout()
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [hasLeaderMonitoring, leaderViewTab])

  useEffect(() => {
    if (!initialStateLoaded) return
    if (monitoringYearInput && !allYears.includes(monitoringYearInput)) {
      setMonitoringYearInput("")
    }
  }, [initialStateLoaded, monitoringYearInput, allYears])

  const canonicalOwnSubUnit =
    getOrganizationNode(lockedOrg.subUnit)?.id ?? lockedOrg.subUnit
  const leaderMonitoringSummary = useMemo(
    () =>
      hasLeaderMonitoring
        ? computeLeaderMonitoringSummary({
          records: data.records,
          periods: data.periods,
          year: monitoringYear,
          quarter: monitoringQuarter,
          ownerSubUnit: canonicalOwnSubUnit,
          monitoredSubUnits,
          activeYear: year,
          activeQuarter: quarter,
          deletedYears: data.deletedYears,
          nowMs,
        })
        : null,
    [
      hasLeaderMonitoring,
      data.records,
      data.periods,
      data.deletedYears,
      monitoringYear,
      monitoringQuarter,
      year,
      quarter,
      canonicalOwnSubUnit,
      monitoredSubUnits,
      directoryVersion,
      nowMs,
    ],
  )
  const leaderConditionSummary = useMemo(
    () =>
      hasLeaderMonitoring && leaderMonitoringSummary
        ? aggregateQuarterRealCondition({
            records: data.records,
            quarter: monitoringQuarter,
            year: monitoringYear,
            periods: data.periods,
            strategicGoals: data.strategicGoals ?? [],
            allowedSubUnits: leaderMonitoringSummary.scopedUnits.map(
              (u) => u.subUnit,
            ),
            nowMs,
          })
        : null,
    [
      hasLeaderMonitoring,
      leaderMonitoringSummary,
      data.records,
      monitoringQuarter,
      monitoringYear,
      data.periods,
      data.strategicGoals,
      nowMs,
    ],
  )
  const monitoredGroups = useMemo(
    () =>
      hasLeaderMonitoring
        ? getGroupedMonitoredUnitOptions(
          canonicalOwnSubUnit,
          monitoredSubUnits,
        )
        : [],
    [hasLeaderMonitoring, canonicalOwnSubUnit, monitoredSubUnits, directoryVersion],
  )
  useEffect(() => {
    if (!hasLeaderMonitoring || monitorGroupFilter === "Semua") return
    const valid = new Set(monitoredGroups.map((g) => g.filterValue))
    if (!valid.has(monitorGroupFilter)) {
      setMonitorGroupFilter("Semua")
    }
  }, [hasLeaderMonitoring, monitorGroupFilter, monitoredGroups])
  const monitoredRows = useMemo(
    () =>
      hasLeaderMonitoring
        ? buildLeaderMonitorRows({
          monitoredSubUnits,
          monitoredChildRecords,
          year: monitoringYear,
          quarter: monitoringQuarter,
          ownerSubUnit: canonicalOwnSubUnit,
          periods: data.periods,
          nowMs,
        })
        : [],
    [
      hasLeaderMonitoring,
      monitoredSubUnits,
      monitoredChildRecords,
      monitoringYear,
      monitoringQuarter,
      canonicalOwnSubUnit,
      data.periods,
      directoryVersion,
      nowMs,
    ],
  )
  const filteredMonitoredRows = useMemo(
    () =>
      filterLeaderMonitorRows(monitoredRows, {
        statusFilter: monitorStatusFilter,
        groupFilter: monitorGroupFilter,
        query: monitorQuery,
      }),
    [monitoredRows, monitorStatusFilter, monitorGroupFilter, monitorQuery],
  )
  const hasActiveMonitorFilters = Boolean(
    monitorQuery.trim() ||
    monitorStatusFilter !== "Semua" ||
    monitorGroupFilter !== "Semua",
  )
  const childAnnualSubmittedUnits = new Set(
    monitoredChildRecords
      .filter(
        (r) =>
          r.type === "Sasaran Kinerja" &&
          r.period === `Tahun ${monitoringYear}`,
      )
      .map((r) => {
        const raw = (r.subUnit || r.unit).trim()
        return (getOrganizationNode(raw)?.id ?? raw).toLowerCase()
      }),
  ).size
  const childQuarterSubmittedUnits = new Set(
    monitoredChildRecords
      .filter(
        (r) =>
          r.type === "Laporan Triwulan" &&
          !r.unsubmittedClosed &&
          r.period === `Triwulan ${monitoringQuarter} · ${monitoringYear}`,
      )
      .map((r) => {
        const raw = (r.subUnit || r.unit).trim()
        return (getOrganizationNode(raw)?.id ?? raw).toLowerCase()
      }),
  ).size

  const handleDownloadLeaderMonitoringCsv = () => {
    if (!leaderMonitoringSummary) return
    const { csvContent, filename, unitCount } = buildLeaderMonitoringCsv({
      scopedUnits: leaderMonitoringSummary.scopedUnits,
      yearDocs: leaderMonitoringSummary.yearDocs,
      year: monitoringYear,
      quarter: monitoringQuarter,
      ownerSubUnit: canonicalOwnSubUnit || lockedOrg.subUnit || "Pimpinan",
      periods: data.periods,
      nowMs,
    })
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
    notify?.(
      `Ringkasan monitoring Triwulan ${monitoringQuarter} ${monitoringYear} (${unitCount} unit, .csv) berhasil diunduh.`,
    )
  }

  const handleOpenLeaderWaitingDocs = () => {
    if (!leaderMonitoringSummary) return
    if (onOpenWaitingHistory) {
      onOpenWaitingHistory(
        leaderMonitoringSummary.isInstitutionWide ? "all" : "children",
      )
      return
    }
    onSelectMenu("Riwayat")
  }

  const handleLeaderTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    current: "own" | "monitoring",
  ) => {
    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return
    }
    event.preventDefault()
    const next: "own" | "monitoring" =
      event.key === "Home"
        ? "own"
        : event.key === "End"
          ? "monitoring"
          : current === "own"
            ? "monitoring"
            : "own"
    setLeaderViewTab(next)
    window.requestAnimationFrame(() => {
      if (next === "own") {
        ownTabRef.current?.focus()
      } else {
        monitoringTabRef.current?.focus()
      }
    })
  }

  const quarters = ["I", "II", "III", "IV"]
  const { currentPrograms } = extractDashboardAnnualMetrics(unitRecords, year)

  const prereq = getUnitAnnualPrerequisiteState(
    data.records,
    year,
    lockedOrg.subUnit,
  )
  const triwulanUnlocked = prereq.canAccessTriwulan

  const lateItems = collectLateTriwulanItems({
    records: data.records,
    periods: data.periods,
    year,
    activeYear: data.year,
    activeQuarter: quarter,
    deletedYears: data.deletedYears,
    sessionSubUnit: lockedOrg.subUnit,
    nowMs,
  })
  const lateCounts = computeMonitoringSummaryCounts(lateItems)
  const overduePendingCount = lateCounts.attentionCount
  const incompleteTargetCount = lateCounts.incompleteCount
  const unsubmittedPeriodCount = lateCounts.unsubmittedCount
  const completedLateCount = lateCounts.completedLateCount

  const annualRecord = unitRecords.find(
    (record) =>
      record.type === "Sasaran Kinerja" &&
      record.period === `Tahun ${year}` &&
      record.status !== "Draf",
  )
  const annualDraftRecord = unitRecords.find(
    (record) =>
      record.type === "Sasaran Kinerja" &&
      record.period === `Tahun ${year}` &&
      record.status === "Draf",
  )
  const isAnnualSubmittedLocked =
    prereq.status === "approved" || prereq.status === "waiting"

  const activeQuarterSubmitted = useMemo(() => {
    const matches = unitRecords.filter(
      (record) =>
        record.type === "Laporan Triwulan" &&
        !record.unsubmittedClosed &&
        record.period === `Triwulan ${quarter} · ${year}` &&
        record.status !== "Draf",
    )
    if (matches.length <= 1) return matches[0]
    const rank = (s: string) =>
      s === "Disetujui" ? 3 : s === "Menunggu" ? 2 : s === "Revisi" ? 1 : 0
    return [...matches].sort((a, b) => {
      const rDiff = rank(b.status) - rank(a.status)
      if (rDiff !== 0) return rDiff
      const tB =
        Date.parse(b.updatedAt || b.submittedAt || "") ||
        parseSentAtTimestamp(b.sentAt) ||
        0
      const tA =
        Date.parse(a.updatedAt || a.submittedAt || "") ||
        parseSentAtTimestamp(a.sentAt) ||
        0
      return tB - tA
    })[0]
  }, [unitRecords, quarter, year])
  const activeQuarterDraft = unitRecords.find(
    (record) =>
      record.type === "Laporan Triwulan" &&
      !record.unsubmittedClosed &&
      record.period === `Triwulan ${quarter} · ${year}` &&
      record.status === "Draf",
  )

  const activeAchievement = useMemo(
    () =>
      computeUnitQuarterAchievement({
        records: data.records,
        year,
        quarter,
        unitCode: lockedOrg.subUnit,
        strategicGoals: data.strategicGoals ?? [],
        periods: data.periods,
        nowMs,
      }),
    [data.records, data.periods, year, quarter, lockedOrg.subUnit, data.strategicGoals, nowMs],
  )

  const latestOpenedQuarter = useMemo(
    () =>
      resolveLatestOpenedQuarter({
        periods: data.periods,
        records: data.records,
        year,
        unitCode: lockedOrg.subUnit,
        fallbackQuarter: quarter,
        now: nowMs,
      }),
    [data.periods, data.records, year, lockedOrg.subUnit, quarter, nowMs],
  )

  const annualDynamicAchievement = useMemo(
    () =>
      latestOpenedQuarter === quarter
        ? activeAchievement
        : computeUnitQuarterAchievement({
          records: data.records,
          year,
          quarter: latestOpenedQuarter,
          unitCode: lockedOrg.subUnit,
          strategicGoals: data.strategicGoals ?? [],
          periods: data.periods,
          nowMs,
        }),
    [
      latestOpenedQuarter,
      quarter,
      activeAchievement,
      data.records,
      data.periods,
      year,
      lockedOrg.subUnit,
      data.strategicGoals,
      nowMs,
    ],
  )

  const activeQuarterTotalRows = activeAchievement.totalSasaran
  const activeQuarterFilledRows = activeAchievement.filledSasaran

  const annualRkaStatusLabel =
    prereq.status === "approved"
      ? "Status RKA: Sudah Dilaporkan"
      : prereq.status === "waiting"
        ? "Status RKA: Menunggu Verifikasi"
        : prereq.status === "revision"
          ? "Status RKA: Perlu Revisi"
          : prereq.status === "incomplete"
            ? "Status RKA: Belum Lengkap"
            : annualDraftRecord
              ? "Status RKA: Draf Tersimpan"
              : "Status RKA: Belum Diajukan"

  const yearUnitRecords = useMemo(
    () =>
      unitRecords.filter((r) => {
        if (!r.period.includes(year)) return false
        if (r.status !== "Draf") return true
        const hasTriwulanContent = Boolean(
          r.triwulanPrograms?.some((p) =>
            p.sasaranList.some(
              (s) =>
                Boolean(s.draftSavedAt) ||
                Boolean(s.stage.trim()) ||
                Boolean(s.realization.trim()) ||
                (Boolean(s.percentage.trim()) && Number(s.percentage) > 0),
            ),
          ),
        )
        const hasAnnualContent = Boolean(
          r.criteriaData?.some((c) => {
            const strategies = c.strategies?.length ? c.strategies : [c.strategy]
            return strategies.some((st) =>
              st.programs.some(
                (p) =>
                  p.name.trim() ||
                  (p.sasaranList ?? []).some((s) => s.sasaran.trim()),
              ),
            )
          }),
        )
        return hasTriwulanContent || hasAnnualContent
      }),
    [unitRecords, year],
  )

  const approvedDocCount = yearUnitRecords.filter(
    (r) => r.status === "Disetujui" && !r.unsubmittedClosed,
  ).length
  const waitingDocCount = yearUnitRecords.filter(
    (r) => r.status === "Menunggu" && !r.unsubmittedClosed,
  ).length
  const revisionDocCount = yearUnitRecords.filter(
    (r) => r.status === "Revisi" && !r.unsubmittedClosed,
  ).length
  const draftDocCount = yearUnitRecords.filter((r) => r.status === "Draf").length

  const archiveSummaryParts: string[] = []
  if (approvedDocCount > 0 || yearUnitRecords.length === 0) {
    archiveSummaryParts.push(`${approvedDocCount} sudah dilaporkan`)
  }
  if (waitingDocCount > 0) {
    archiveSummaryParts.push(`${waitingDocCount} menunggu`)
  }
  if (revisionDocCount > 0) {
    archiveSummaryParts.push(`${revisionDocCount} revisi`)
  }
  if (draftDocCount > 0) {
    archiveSummaryParts.push(`${draftDocCount} draf`)
  }
  const archiveSummaryText = archiveSummaryParts.join(" · ")

  const activeQuarterPeriod = data.periods[`${year}-${quarter}`]
  const isActiveQuarterClosedWithoutSubmission = Boolean(
    !activeQuarterSubmitted &&
      isQuarterClosedForUnsubmittedTrigger({
        period: activeQuarterPeriod,
        quarter,
        activeQuarter: quarter,
        nowMs,
      }),
  )
  const activeConditionRecord = activeQuarterSubmitted
    ? activeQuarterSubmitted
    : isActiveQuarterClosedWithoutSubmission
      ? unitRecords.find(
          (r) =>
            r.type === "Laporan Triwulan" &&
            r.unsubmittedClosed &&
            r.period === `Triwulan ${quarter} · ${year}`,
        ) ?? null
      : activeQuarterDraft
  const activeConditionSummary = useMemo(
    () =>
      summarizeQuarterRealCondition({
        record: activeConditionRecord,
        programs:
          !activeQuarterSubmitted &&
          !isActiveQuarterClosedWithoutSubmission &&
          prereq.approvedRecord &&
          activeAchievement.programs?.length
            ? activeAchievement.programs
            : undefined,
        quarter,
        year,
        periods: data.periods,
        strategicGoals: data.strategicGoals ?? [],
        allRecords: data.records,
        nowMs,
      }),
    [
      activeConditionRecord,
      activeQuarterSubmitted,
      isActiveQuarterClosedWithoutSubmission,
      prereq.approvedRecord,
      activeAchievement.programs,
      quarter,
      year,
      data.periods,
      data.strategicGoals,
      data.records,
      nowMs,
    ],
  )

  const annualRawStatus =
    prereq.approvedRecord?.status ??
    (isAnnualSubmittedLocked
      ? (annualRecord?.status ?? "Menunggu")
      : annualDraftRecord
        ? "Draf / Aktif"
        : (annualRecord?.status ?? "Belum Dimulai"))

  const documents: Array<{
    title: string
    quarterCode?: string
    status: string
    displayStatus: string
    conditionNote: string
    conditionTone: QuarterStepConditionTone
  }> = [
    {
      title: "Sasaran Kinerja",
      status: annualRawStatus,
      displayStatus:
        annualRawStatus === "Disetujui"
          ? "Sudah Dilaporkan"
          : formatStatusLabel(annualRawStatus),
      conditionNote: "",
      conditionTone: "neutral",
    },
    ...quarters.map((q) => {
      const submitted = unitRecords.find(
        (record) =>
          record.type === "Laporan Triwulan" &&
          !record.unsubmittedClosed &&
          record.period === `Triwulan ${q} · ${year}` &&
          record.status !== "Draf",
      )
      const hasAutoClosed = unitRecords.some(
        (record) =>
          record.type === "Laporan Triwulan" &&
          Boolean(record.unsubmittedClosed) &&
          record.period === `Triwulan ${q} · ${year}`,
      )
      const draftRecord = yearUnitRecords.find(
        (record) =>
          record.type === "Laporan Triwulan" &&
          record.period === `Triwulan ${q} · ${year}` &&
          record.status === "Draf",
      )
      const hasDraft = Boolean(draftRecord)
      const qPeriod = data.periods[`${year}-${q}`]
      const qPeriodState = getPeriodState(qPeriod, nowMs)
      const isClosedUnsubmitted =
        !submitted &&
        (hasAutoClosed ||
          isQuarterClosedForUnsubmittedTrigger({
            period: qPeriod,
            quarter: q,
            activeQuarter: quarter,
            nowMs,
            hasApprovedAnnual: prereq.status === "approved",
          }))

      const isQuarterLocked =
        submitted?.status === "Disetujui" || submitted?.status === "Menunggu"

      const rawStatus = isQuarterLocked
        ? submitted!.status
        : submitted?.status === "Revisi"
          ? "Revisi"
          : isClosedUnsubmitted
            ? "Tidak Terlaporkan"
            : (hasDraft && qPeriodState.canSubmit) ||
              (q === quarter && prereq.canAccessTriwulan && qPeriodState.canSubmit)
              ? hasDraft
                ? "Draf / Aktif"
                : submitted?.status ?? "Siap Diisi"
              : (submitted?.status ??
                (prereq.canAccessTriwulan
                  ? qPeriodState.canSubmit
                    ? "Siap Diisi"
                    : qPeriodState.status === "unscheduled" ||
                        qPeriodState.status === "upcoming"
                      ? "Belum Dibuka"
                      : "Terkunci"
                  : "Terkunci"))

      const displayStatus =
        rawStatus === "Disetujui"
          ? "Sudah Dilaporkan"
          : formatStatusLabel(rawStatus)

      const conditionRecord = submitted ?? draftRecord
      const conditionDisplay = isClosedUnsubmitted
        ? { text: "Periode sudah tutup", tone: "warn" as QuarterStepConditionTone }
        : conditionRecord
          ? formatQuarterStepCondition(
              summarizeQuarterRealCondition({
                record: conditionRecord,
                quarter: q,
                year,
                periods: data.periods,
                strategicGoals: data.strategicGoals ?? [],
                allRecords: data.records,
                nowMs,
              }),
            )
          : { text: "", tone: "neutral" as QuarterStepConditionTone }

      return {
        title: `Triwulan ${q}`,
        quarterCode: q,
        status: rawStatus,
        displayStatus,
        conditionNote: conditionDisplay.text,
        conditionTone: conditionDisplay.tone,
      }
    }),
  ]

  const period = data.periods[`${year}-${quarter}`]
  const periodState = getPeriodState(period, nowMs)
  const deadlineCard = getDeadlineCardModel(period, nowMs)

  const ownTargetPhrase = isPimpinan
    ? lockedOrg.subUnit || lockedOrg.unitLabel
    : `unit ${lockedOrg.unitLabel}`

  const welcomeDisplayName = (
    session?.displayName ||
    lockedOrg.subUnit ||
    lockedOrg.unitLabel ||
    "Unit Kerja"
  ).trim()

  const chartUnitSubtitle =
    lockedOrg.unit &&
    lockedOrg.subUnit &&
    lockedOrg.unit.toLowerCase() !== lockedOrg.subUnit.toLowerCase()
      ? `${lockedOrg.unit} > ${lockedOrg.subUnit}`
      : lockedOrg.subUnit || lockedOrg.unitLabel

  const hasTriwulanRevision =
    activeQuarterSubmitted?.status === "Revisi" ||
    yearUnitRecords.some(
      (record) =>
        record.type === "Laporan Triwulan" &&
        !record.unsubmittedClosed &&
        record.status === "Revisi",
    )

  const welcomeStatusNote = !prereq.canAccessTriwulan
    ? prereq.status === "waiting"
      ? `Sasaran Kinerja ${year} sedang menunggu verifikasi Admin. Laporan Triwulan terbuka setelah disetujui.`
      : prereq.status === "revision"
        ? "Ada Sasaran Kinerja yang perlu direvisi. Perbaiki lalu kirim ulang untuk diverifikasi Admin."
        : isActiveQuarterClosedWithoutSubmission ||
            periodState.status === "expired" ||
            periodState.status === "closed"
          ? `Periode Triwulan ${quarter} ${year} sudah ditutup. Laporan unit Anda tercatat Tidak Terlaporkan.`
          : `Triwulan ${quarter} ${year} sedang berjalan. Susun Sasaran Kinerja ${year} untuk membuka Laporan Triwulan.`
    : activeQuarterSubmitted?.status === "Revisi"
      ? "Ada Laporan Triwulan yang perlu direvisi. Perbaiki lalu kirim ulang sebelum batas pengumpulan."
      : activeQuarterSubmitted?.status === "Menunggu"
        ? `Laporan Triwulan ${quarter} ${year} sedang menunggu verifikasi Admin. Pantau statusnya di Riwayat.`
        : activeQuarterSubmitted?.status === "Disetujui"
          ? `Laporan Triwulan ${quarter} ${year} sudah dilaporkan. Terima kasih, pantau capaian unit Anda di dashboard.`
          : isActiveQuarterClosedWithoutSubmission ||
              periodState.status === "expired" ||
              periodState.status === "closed"
            ? `Periode Triwulan ${quarter} ${year} sudah ditutup. Laporan unit Anda tercatat Tidak Terlaporkan.`
            : hasTriwulanRevision
              ? "Ada Laporan Triwulan yang perlu direvisi. Perbaiki lalu kirim ulang sebelum batas pengumpulan."
              : periodState.status === "unscheduled" ||
                  periodState.status === "upcoming"
                ? `Sasaran Kinerja sudah disetujui. Pengisian Laporan Triwulan ${quarter} ${year} menunggu jadwal dibuka Admin.`
                : periodState.status === "invalid"
                  ? "Rentang tanggal periode belum valid. Hubungi Admin."
                  : `Sasaran Kinerja sudah disetujui. Lanjutkan pengisian Laporan Triwulan ${quarter} ${year}.`

  const revisionRecords = yearUnitRecords.filter(
    (record) => record.status === "Revisi",
  )
  const revisionCount = revisionRecords.length
  const firstRevision = revisionRecords[0]
  const firstRevisionNotesCount = firstRevision
    ? (() => {
      const explicitNotes = firstRevision.items.filter((item) =>
        Boolean(item.note?.trim()),
      ).length
      return explicitNotes > 0
        ? explicitNotes
        : firstRevision.items.filter((item) => item.needsRevision).length
    })()
    : 0
  const revisionNoun = revisionRecords.every(
    (record) => record.type === "Laporan Triwulan",
  )
    ? "laporan"
    : "dokumen"
  const revisionSummary =
    revisionCount === 1 && firstRevision
      ? `${firstRevision.title} (${firstRevision.period})${firstRevisionNotesCount > 0
        ? ` memiliki ${firstRevisionNotesCount} catatan verifikator untuk diperbaiki.`
        : " menunggu perbaikan sebelum dikirim ulang."
      }`
      : `${revisionRecords
        .slice(0, 2)
        .map((record) => `${record.title} (${record.period})`)
        .join(", ")}${revisionCount > 2 ? `, dan ${revisionCount - 2} dokumen lainnya` : ""
      } menunggu perbaikan.`

  const primaryCtaLabel = !prereq.canAccessTriwulan
    ? prereq.status === "waiting" || prereq.status === "revision"
      ? "Pantau Sasaran Kinerja di Riwayat"
      : "Susun Sasaran Kinerja Tahunan"
    : "Buka Laporan Triwulan"

  const handlePrimaryCta = () => {
    if (!prereq.canAccessTriwulan) {
      if (prereq.status === "revision") {
        onOpenRevisions()
      } else if (prereq.status === "waiting") {
        onSelectMenu("Riwayat")
      } else {
        onSelectMenu("Isi Sasaran Kinerja")
      }
      return
    }
    onSelectMenu("Isi Laporan Triwulan")
  }

  return (
    <>
      {hasLeaderMonitoring && leaderMonitoringSummary && (
        <section
          className="leader-dashboard-mode-bar"
          aria-label="Mode tampilan dashboard pimpinan"
        >
          <div
            className="leader-dashboard-tabs"
            role="tablist"
            aria-label="Pilih tampilan dashboard pimpinan"
          >
            <button
              ref={ownTabRef}
              id="leader-tab-own"
              type="button"
              role="tab"
              aria-selected={leaderViewTab === "own"}
              aria-controls="leader-panel-own"
              tabIndex={leaderViewTab === "own" ? 0 : -1}
              className={leaderViewTab === "own" ? "is-active" : ""}
              onClick={() => setLeaderViewTab("own")}
              onKeyDown={(e) => handleLeaderTabKeyDown(e, "own")}
            >
              <Icon name="grid" size={15} />
              <span>Kinerja Saya</span>
              <span className="leader-tab-meta">
                {lockedOrg.subUnit || lockedOrg.unitLabel}
              </span>
            </button>
            <button
              ref={monitoringTabRef}
              id="leader-tab-monitoring"
              type="button"
              role="tab"
              aria-selected={leaderViewTab === "monitoring"}
              aria-controls="leader-panel-monitoring"
              tabIndex={leaderViewTab === "monitoring" ? 0 : -1}
              className={leaderViewTab === "monitoring" ? "is-active" : ""}
              onClick={() => setLeaderViewTab("monitoring")}
              onKeyDown={(e) => handleLeaderTabKeyDown(e, "monitoring")}
            >
              <Icon name="chart" size={15} />
              <span>Pantauan Unit Naungan</span>
              <span className="leader-tab-meta">
                {leaderMonitoringSummary.coverage.expected} unit
              </span>
            </button>
          </div>
          <p className="leader-dashboard-mode-hint">
            {leaderViewTab === "own"
              ? `Pengisian dan progres laporan ${lockedOrg.subUnit || lockedOrg.unitLabel} (Triwulan ${quarter} ${year}).`
              : leaderMonitoringSummary.isInstitutionWide
                ? `Pantauan ringkas seluruh ${leaderMonitoringSummary.coverage.expected} unit pelapor ITPLN.`
                : `Mode hanya lihat untuk ${leaderMonitoringSummary.coverage.expected} unit di bawah naungan ${canonicalOwnSubUnit}.`}
          </p>
        </section>
      )}

      {(!hasLeaderMonitoring || leaderViewTab === "own") && (
        <div
          id={hasLeaderMonitoring ? "leader-panel-own" : undefined}
          role={hasLeaderMonitoring ? "tabpanel" : undefined}
          aria-labelledby={hasLeaderMonitoring ? "leader-tab-own" : undefined}
        >
      <section className="welcome">
        <div className="welcome-copy">
          <div className="welcome-eyebrow">SELAMAT DATANG KEMBALI</div>
          <h1 className="welcome-title">
            Halo, {welcomeDisplayName}. Mari tuntaskan laporan{" "}
            {isPimpinan ? "unit" : "bagian"} Anda.
          </h1>
          <p>{welcomeStatusNote}</p>
          <div className="welcome-cta-row">
            <button
              type="button"
              className="welcome-primary-cta"
              title={primaryCtaLabel}
              onClick={handlePrimaryCta}
            >
              <span>Lanjutkan pengisian</span>
              <Icon name="arrow" size={16} />
            </button>
          </div>
        </div>
        <div className="deadline-card">
          <div className="deadline-top">
            <span className="deadline-icon">
              <Icon name="clock" size={16} />
            </span>
            <span>{deadlineCard.title}</span>
          </div>
          <strong>{deadlineCard.headline}</strong>
          <div className="countdown">
            {deadlineCard.countdownHighlight ? (
              <>
                <span>{deadlineCard.countdownHighlight}</span>{" "}
                {deadlineCard.countdownSuffix}
              </>
            ) : (
              deadlineCard.countdownSuffix
            )}
          </div>
          <div
            className={`mini-progress${deadlineCard.tone === "expired" ? " is-expired" : ""
              }`}
            aria-hidden="true"
          >
            <i style={{ width: `${deadlineCard.progressPercent}%` }} />
          </div>
        </div>
        <div className="welcome-pattern" aria-hidden="true" />
      </section>

      <section className="kpi-grid unit-dash-kpis" aria-label="Ringkasan capaian unit">
        <article className="panel kpi-card unit-kpi-card">
          <div className="unit-kpi-head">
            <span className="kpi-label">Program Kerja RKA</span>
            <span className="action-icon blue">
              <Icon name="target" size={16} />
            </span>
          </div>
          <strong>{currentPrograms.length}</strong>
          <small
            className={
              prereq.status === "approved" ? "kpi-note-approved" : undefined
            }
          >
            {annualRkaStatusLabel}
          </small>
        </article>

        <article className="panel kpi-card unit-kpi-card">
          <div className="unit-kpi-head">
            <span className="kpi-label">Capaian TW {quarter}</span>
            <span className="action-icon blue">
              <Icon name="report" size={16} />
            </span>
          </div>
          <strong className="kpi-value-blue">
            {formatCapaianPercent(activeAchievement.capaianPercent)}
          </strong>
          <small>
            {isActiveQuarterClosedWithoutSubmission
              ? "Tidak Terlaporkan (periode tutup)"
              : activeConditionSummary.summaryText
                ? `${activeConditionSummary.summaryText} (dari ${activeConditionSummary.total} sasaran)`
                : activeAchievement.totalSasaran > 0
                  ? `${activeAchievement.totalSasaran} sasaran belum dilaporkan`
                  : "Belum ada sasaran aktif"}
          </small>
        </article>

        <article className="panel kpi-card unit-kpi-card">
          <div className="unit-kpi-head">
            <span className="kpi-label">Pekerjaan Tidak Terselesaikan</span>
            <span
              className={`action-icon ${overduePendingCount === 0 && unsubmittedPeriodCount === 0 ? "teal" : "amber"}`}
            >
              <Icon
                name={
                  overduePendingCount === 0 && unsubmittedPeriodCount === 0
                    ? "check"
                    : "alert"
                }
                size={16}
              />
            </span>
          </div>
          <strong>{overduePendingCount}</strong>
          <small
            className={
              overduePendingCount === 0 && unsubmittedPeriodCount === 0
                ? "kpi-note-approved"
                : "kpi-note-late"
            }
          >
            {overduePendingCount > 0
              ? `${incompleteTargetCount} tidak terselesaikan${unsubmittedPeriodCount > 0 ? ` · ${unsubmittedPeriodCount} tidak terlaporkan` : ""}`
              : completedLateCount > 0
                ? `${completedLateCount} selesai terlambat`
                : "Semua sasaran sesuai jadwal"}
          </small>
        </article>

        <article className="panel kpi-card unit-kpi-card">
          <div className="unit-kpi-head">
            <span className="kpi-label">Arsip Dokumen {year}</span>
            <span className="action-icon amber">
              <Icon name="history" size={16} />
            </span>
          </div>
          <strong>{yearUnitRecords.length}</strong>
          <small>{archiveSummaryText}</small>
        </article>
      </section>

      {revisionCount > 0 && (
        <section
          className="revision-reminder"
          aria-label="Pengingat dokumen perlu revisi"
        >
          <span className="revision-reminder-icon" aria-hidden="true">
            !
          </span>
          <div className="revision-reminder-copy">
            <strong>
              {revisionCount} {revisionNoun} perlu direvisi
            </strong>
            <p>
              {revisionSummary}{" "}
              <button
                type="button"
                className="revision-reminder-action"
                onClick={onOpenRevisions}
              >
                Periksa riwayat
              </button>
            </p>
          </div>
        </section>
      )}

      <section
        className="panel unit-steps-panel"
        aria-label={`Alur dan Status Dokumen ${year}`}
      >
        <div className="panel-heading">
          <div>
            <div className="section-title">Alur & Status Dokumen {year}</div>
            <p>Klik tahapan untuk langsung membuka formulir terkait.</p>
          </div>
          <button
            type="button"
            className="text-button"
            onClick={() =>
              onSelectMenu(
                triwulanUnlocked
                  ? "Isi Laporan Triwulan"
                  : "Isi Sasaran Kinerja",
              )
            }
          >
            {triwulanUnlocked ? "Isi Laporan" : "Isi Sasaran"}{" "}
            <Icon name="arrow" size={15} />
          </button>
        </div>

        <ol className="unit-horizontal-steps">
          {documents.map((document, index) => {
            const isAnnual = index === 0
            const stepDisabled = !isAnnual && !triwulanUnlocked
            const statusToneClass =
              document.status === "Disetujui"
                ? "is-approved"
                : document.status === "Belum Dimulai" ||
                  document.status === "Belum Dibuka" ||
                  document.status === "Terkunci"
                  ? "is-not-started"
                  : document.status === "Revisi" ||
                    document.status === "Tidak Terlaporkan"
                    ? "is-revision"
                    : document.status === "Menunggu"
                      ? "is-waiting"
                      : "is-ongoing"
            return (
              <li key={document.title}>
                <button
                  type="button"
                  className={`unit-step-card ${statusToneClass}`}
                  disabled={stepDisabled}
                  onClick={() => {
                    if (isAnnual) {
                      onSelectMenu("Isi Sasaran Kinerja")
                    } else if (document.quarterCode && onOpenTriwulanPeriod) {
                      onOpenTriwulanPeriod(year, document.quarterCode)
                    } else {
                      onSelectMenu("Isi Laporan Triwulan")
                    }
                  }}
                >
                  <div className="unit-step-card-top">
                    <span
                      className={`timeline-step ${document.status === "Disetujui" ? "approved" : ""
                        }`}
                    >
                      {document.status === "Disetujui" ? (
                        <Icon name="check" size={13} />
                      ) : (
                        index + 1
                      )}
                    </span>
                    <span
                      className={`unit-step-status-text ${statusToneClass}`}
                    >
                      {document.displayStatus}
                    </span>
                  </div>
                  <strong className="unit-step-card-title">
                    {document.title}
                  </strong>
                  {document.conditionNote && (
                    <small
                      className={`unit-step-condition-note is-${document.conditionTone}`}
                    >
                      {document.conditionNote}
                    </small>
                  )}
                </button>
              </li>
            )
          })}
        </ol>
      </section>

      <div className="dashboard-grid unit-analytics-grid">
        <section className="panel realization-panel-card">
          <div className="panel-heading is-capaian-head">
            <div className="capaian-head-copy">
              <div className="section-title">
                Capaian Program Kerja (Triwulan {latestOpenedQuarter} {year})
              </div>
              <p className="capaian-unit-subtitle">{chartUnitSubtitle}</p>
            </div>
          </div>

          {(() => {
            const chartBars = annualDynamicAchievement.bars
            const activeBar =
              chartBars.find((bar) => bar.key === selectedBarKey) ??
              chartBars[0] ??
              null
            const getBarStatusMeta = (pct: number) => {
              if (pct >= 100) return { label: "Tuntas", tone: "done" as const }
              if (pct > 0) return { label: "Berjalan", tone: "progress" as const }
              return {
                label: "Belum tercapai / belum diisi",
                tone: "zero" as const,
              }
            }

            const clampedAnnual = Math.min(
              100,
              Math.max(0, annualDynamicAchievement.capaianPercent),
            )
            const isAnnualFull = clampedAnnual >= 100
            const isAnnualZero = clampedAnnual === 0
            const ringRadius = 60
            const ringCircumference = 2 * Math.PI * ringRadius
            const ringOffset = ringCircumference * (1 - clampedAnnual / 100)
            const barCount = chartBars.length
            const barLayoutClass =
              barCount > 5
                ? " is-scrollable"
                : barCount >= 4
                  ? " is-medium"
                  : ""

            return (
              <>
                <div className="realization-content is-ss-bar-layout">
                  <div
                    className="quarter-chart ss-bar-chart"
                    role="region"
                    aria-label={
                      chartBars.length > 0
                        ? `Grafik batang capaian program kerja: ${chartBars
                            .map(
                              (bar) =>
                                `${bar.xLabel} (${bar.programName}) ${formatCapaianPercent(bar.percentage)}`,
                            )
                            .join("; ")}`
                        : "Belum ada data capaian program kerja"
                    }
                  >
                    {chartBars.length > 0 ? (
                      <div className="ss-chart-frame">
                        <div className="ss-y-axis" aria-hidden="true">
                          <span className="is-top">100%</span>
                          <span className="is-mid">50%</span>
                          <span className="is-base">0%</span>
                        </div>
                        <div className="ss-chart-scroll" data-lenis-prevent>
                          <div className={`ss-chart-stage${barLayoutClass}`}>
                            <div className="ss-chart-gridlines" aria-hidden="true">
                              <i className="is-top" />
                              <i className="is-mid" />
                              <i className="is-base" />
                            </div>
                            <div className="ss-bar-columns">
                              {chartBars.map((bar) => {
                                const clampedPct = Math.min(
                                  100,
                                  Math.max(0, bar.percentage),
                                )
                                const statusMeta = getBarStatusMeta(clampedPct)
                                const isSelected = activeBar?.key === bar.key
                                const barHeight =
                                  clampedPct > 0
                                    ? Math.max(
                                        8,
                                        Math.round((clampedPct / 100) * 168),
                                      )
                                    : 4
                                return (
                                  <button
                                    type="button"
                                    className={`ss-bar-column is-${statusMeta.tone}${isSelected ? " is-selected" : ""}`}
                                    key={bar.key}
                                    aria-pressed={isSelected}
                                    title={`${bar.xLabel} · ${bar.programName} (${bar.strategicGoal}) : ${formatCapaianPercent(bar.percentage)}`}
                                    onClick={() => setSelectedBarKey(bar.key)}
                                    onMouseEnter={() => setSelectedBarKey(bar.key)}
                                  >
                                    <span className="ss-bar-slot">
                                      <span
                                        className={`ss-bar-fill is-${statusMeta.tone}`}
                                        style={{ height: `${barHeight}px` }}
                                      >
                                        <b className={`ss-bar-pct is-${statusMeta.tone}`}>
                                          {formatCapaianPercent(bar.percentage)}
                                        </b>
                                      </span>
                                    </span>
                                    <span className="ss-bar-x-label">
                                      {bar.xLabel}
                                    </span>
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="chart-note is-boxed">
                        Belum ada program kerja Sasaran Kinerja berstatus Sudah
                        Dilaporkan untuk {lockedOrg.subUnit || lockedOrg.unitLabel}{" "}
                        pada tahun {year}.
                      </p>
                    )}
                  </div>

                  <div className="annual-realization is-figma-donut">
                    <div
                      className="annual-donut-visual"
                      role="img"
                      aria-label={`Realisasi Tahunan Triwulan ${latestOpenedQuarter} ${year}: ${formatCapaianPercent(annualDynamicAchievement.capaianPercent)}`}
                    >
                      <svg
                        className="annual-donut-svg"
                        viewBox="0 0 148 148"
                        aria-hidden="true"
                      >
                        <circle
                          className="annual-donut-track"
                          cx="74"
                          cy="74"
                          r={ringRadius}
                        />
                        <circle
                          className={`annual-donut-arc${isAnnualFull ? " is-full" : ""}${isAnnualZero ? " is-zero" : ""}`}
                          cx="74"
                          cy="74"
                          r={ringRadius}
                          strokeDasharray={ringCircumference}
                          strokeDashoffset={ringOffset}
                        />
                      </svg>
                      <div className="annual-donut-center">
                        <strong
                          className={`annual-donut-pct${isAnnualFull ? " is-full" : ""}${isAnnualZero ? " is-zero" : ""}`}
                        >
                          {formatCapaianPercent(
                            annualDynamicAchievement.capaianPercent,
                          )}
                        </strong>
                        <span className="annual-donut-inner-label">
                          Realisasi Tahunan
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {activeBar && (() => {
                  const detailStatus = getBarStatusMeta(activeBar.percentage)
                  return (
                    <div className="ss-selected-detail-strip">
                      <div className="ss-selected-detail-left">
                        <strong>
                          {activeBar.xLabel} · {activeBar.programName}
                        </strong>
                        <small title={activeBar.strategicGoal}>
                          Sasaran Strategis: {activeBar.strategicGoal}
                        </small>
                      </div>
                      <div className="ss-selected-detail-right">
                        <span className={`ss-detail-status is-${detailStatus.tone}`}>
                          {formatCapaianPercent(activeBar.percentage)} ·{" "}
                          {detailStatus.label}
                        </span>
                        <small>
                          {activeBar.completedCount}/{activeBar.sasaranCount}{" "}
                          sasaran tuntas
                        </small>
                      </div>
                    </div>
                  )
                })()}

                {chartBars.length > 0 && (
                  <ul
                    className="ss-figma-list"
                    aria-label="Rincian capaian per sasaran dan program kerja"
                    data-lenis-prevent
                  >
                    {chartBars.map((bar) => {
                      const rowStatus = getBarStatusMeta(bar.percentage)
                      const isSelected = activeBar?.key === bar.key
                      return (
                        <li
                          key={`cap-${bar.key}`}
                          className={isSelected ? "is-selected" : undefined}
                        >
                          <button
                            type="button"
                            className="ss-figma-list-btn"
                            title={`${bar.xLabel} · ${bar.programName} (${bar.strategicGoal})`}
                            onClick={() => setSelectedBarKey(bar.key)}
                          >
                            <span
                              className={`ss-figma-dot is-${rowStatus.tone}`}
                              aria-hidden="true"
                            />
                            <span className="ss-figma-row-copy">
                              <strong>
                                {bar.xLabel} · {bar.programName}
                              </strong>
                              <small>{rowStatus.label}</small>
                            </span>
                            <b className={`ss-figma-row-pct is-${rowStatus.tone}`}>
                              {formatCapaianPercent(bar.percentage)}
                            </b>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}

                <div className="ss-figma-footer">
                  <div className="ss-figma-legend" aria-label="Legenda status capaian">
                    <span>
                      <i className="is-done" aria-hidden="true" />
                      Tuntas
                    </span>
                    <span>
                      <i className="is-progress" aria-hidden="true" />
                      Berjalan
                    </span>
                    <span>
                      <i className="is-zero" aria-hidden="true" />
                      Belum tercapai / belum diisi
                    </span>
                  </div>
                  <p className="ss-figma-footnote">
                    Realisasi tahunan memakai nilai terbaru tiap sasaran hingga
                    triwulan ini. Sasaran yang belum diisi dihitung 0%.
                  </p>
                </div>
              </>
            )
          })()}

          {activeConditionSummary.perSs.length > 0 && (
            <div className="dash-real-condition-box" aria-label="Kondisi nyata per Sasaran Strategis dan Sasaran">
              <div className="dash-real-condition-head">
                <strong>Kondisi Nyata TW {quarter} ({activeConditionSummary.total} sasaran)</strong>
                <span>{activeConditionSummary.summaryText}</span>
              </div>
              <div className="dash-ss-condition-grid">
                {activeConditionSummary.perSs.map((ss) => (
                  <div className="dash-ss-condition-card" key={`${ss.ssCode}-${ss.strategicGoal}`}>
                    <div className="dash-ss-condition-top">
                      <code>{ss.ssCode}</code>
                      <b>
                        {ss.selesai + ss.selesaiTerlambat}/{ss.total} sasaran
                        tuntas 100%
                        {ss.selesaiTerlambat > 0
                          ? ` (termasuk ${ss.selesaiTerlambat} terlambat)`
                          : ""}
                      </b>
                    </div>
                    <p title={ss.strategicGoal}>{ss.strategicGoal}</p>
                    <small>{ss.summaryText || `${ss.total} sasaran`}</small>
                  </div>
                ))}
              </div>
              {activeConditionSummary.perSasaran.length > 0 && (
                <ul className="dash-sasaran-condition-list">
                  {activeConditionSummary.perSasaran.map((item) => (
                    <li key={item.id}>
                      <code>{item.ssCode}</code>
                      <div className="dash-sasaran-condition-copy">
                        <strong>{item.target}</strong>
                        <small>{item.program} · Target TW {item.targetQuarter}</small>
                      </div>
                      <span className="dash-sasaran-condition-pct">
                        {formatCapaianPercent(item.percentage)}
                      </span>
                      <span className={`dash-real-status-pill is-${realStatusCssTone(item.realStatus)}`}>
                        {item.realStatus}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        <div className="unit-side-stack">
          <section className="panel focus-action-panel">
            <div className="section-title">Fokus Tindakan</div>
            <div
              className={`focus-callout ${revisionCount > 0 ? "is-revision" : ""}`}
            >
              <strong>
                {revisionCount > 0
                  ? `Tindak Lanjuti ${revisionCount} Revisi`
                  : !prereq.canAccessTriwulan
                    ? prereq.status === "waiting"
                      ? `Pantau Verifikasi Sasaran ${year}`
                      : `Susun Sasaran Kinerja ${year}`
                    : activeQuarterSubmitted &&
                      (activeQuarterSubmitted.status === "Menunggu" ||
                        activeQuarterSubmitted.status === "Disetujui")
                      ? `Pantau Status Triwulan ${quarter}`
                      : `Lengkapi Realisasi Triwulan ${quarter}`}
              </strong>
              <p>
                {revisionCount > 0
                  ? revisionSummary
                  : !prereq.canAccessTriwulan
                    ? prereq.status === "waiting"
                      ? "Sasaran Kinerja telah dikirim dan menunggu persetujuan Admin."
                      : "Tambahkan program kerja dan sasaran tahunan agar Laporan Triwulan terbuka."
                    : activeQuarterSubmitted &&
                      (activeQuarterSubmitted.status === "Menunggu" ||
                        activeQuarterSubmitted.status === "Disetujui")
                      ? `Laporan Triwulan ${quarter} berstatus ${activeQuarterSubmitted.status === "Disetujui" ? "Sudah Dilaporkan" : formatStatusLabel(activeQuarterSubmitted.status)}.`
                      : `Masih terdapat ${Math.max(0, activeQuarterTotalRows - activeQuarterFilledRows)} baris sasaran yang belum diisi progresnya.`}
              </p>
              <button
                type="button"
                className="focus-callout-btn"
                onClick={() => {
                  if (revisionCount > 0) {
                    onOpenRevisions()
                  } else if (!prereq.canAccessTriwulan) {
                    onSelectMenu(
                      prereq.status === "waiting"
                        ? "Riwayat"
                        : "Isi Sasaran Kinerja",
                    )
                  } else {
                    onSelectMenu("Isi Laporan Triwulan")
                  }
                }}
              >
                <span>
                  {revisionCount > 0
                    ? "Periksa Revisi"
                    : !prereq.canAccessTriwulan
                      ? prereq.status === "waiting"
                        ? "Lihat Riwayat"
                        : "Susun Sasaran"
                      : activeQuarterSubmitted &&
                        (activeQuarterSubmitted.status === "Menunggu" ||
                          activeQuarterSubmitted.status === "Disetujui")
                        ? "Lihat Laporan"
                        : "Lanjut Isi"}
                </span>
                <Icon name="arrow" size={14} />
              </button>
            </div>
          </section>

          <section className="panel activity-panel">
            <div className="panel-heading">
              <div className="section-title">Aktivitas Terbaru</div>
              <button
                type="button"
                className="text-button"
                onClick={() => onSelectMenu("Riwayat")}
              >
                Semua
              </button>
            </div>
            <div className="activity-list">
              {yearUnitRecords
                .filter((record) => record.status !== "Draf")
                .slice(0, 4)
                .map((record) => (
                  <div className="activity-item" key={record.id}>
                    <span
                      className={`activity-icon ${
                        record.unsubmittedClosed
                          ? "amber"
                          : record.status === "Disetujui"
                            ? "teal"
                            : "blue"
                      }`}
                    >
                      <Icon
                        name={
                          record.unsubmittedClosed
                            ? "alert"
                            : record.status === "Disetujui"
                              ? "check"
                              : "history"
                        }
                        size={15}
                      />
                    </span>
                    <div>
                      <strong>{record.title}</strong>
                      <p>
                        {record.unsubmittedClosed
                          ? "Tidak Terlaporkan"
                          : record.status === "Disetujui"
                            ? "Sudah Dilaporkan"
                            : formatStatusLabel(record.status)}{" "}
                        · {record.sentAt}
                      </p>
                    </div>
                  </div>
                ))}
              {!yearUnitRecords.some((record) => record.status !== "Draf") && (
                <div className="dashboard-empty-activity">
                  <p>
                    Belum ada dokumen terkirim untuk {ownTargetPhrase}. Mulai
                    dari menu Isi Sasaran Kinerja untuk membuka siklus pelaporan
                    tahunan.
                  </p>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
        </div>
      )}

      {hasLeaderMonitoring &&
        leaderViewTab === "monitoring" &&
        leaderMonitoringSummary && (
        <div
          className="leader-monitoring-view"
          id="leader-panel-monitoring"
          role="tabpanel"
          aria-labelledby="leader-tab-monitoring"
        >
          <div className="admin-monitoring-toolbar">
            <div className="admin-monitoring-selects">
              <select
                id="leader-monitoring-year"
                name="leaderMonitoringYear"
                aria-label="Pilih tahun monitoring"
                value={monitoringYear}
                onChange={(e) => setMonitoringYearInput(e.target.value)}
              >
                {allYears.map((y) => (
                  <option key={y} value={y}>
                    Tahun {y}
                  </option>
                ))}
              </select>
              <select
                id="leader-monitoring-quarter"
                name="leaderMonitoringQuarter"
                aria-label="Pilih triwulan monitoring"
                value={monitoringQuarter}
                onChange={(e) => setMonitoringQuarterInput(e.target.value)}
              >
                {quarters.map((q) => (
                  <option key={q} value={q}>
                    Monitoring: Triwulan {q}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="admin-csv-summary-btn"
              title={`Unduh ringkasan kepatuhan ${leaderMonitoringSummary.scopedUnits.length} unit naungan untuk Triwulan ${monitoringQuarter} ${monitoringYear} dalam format CSV`}
              onClick={handleDownloadLeaderMonitoringCsv}
            >
              <Icon name="download" size={15} />
              <span>
                Unduh CSV (TW {monitoringQuarter} {monitoringYear})
              </span>
            </button>
          </div>

          <div
            className="admin-dash-kpi-grid"
            aria-label="Ringkasan monitoring unit naungan"
          >
            <article className="panel admin-dash-kpi-card">
              <div className="admin-dash-kpi-head">
                <span className="admin-kpi-label">Cakupan Pelaporan Unit</span>
                <span className="admin-kpi-icon admin-kpi-icon-blue">
                  <Icon name="users" size={17} />
                </span>
              </div>
              <strong className="admin-dash-kpi-value is-fraction">
                <span>{leaderMonitoringSummary.coverage.submitted}</span>
                <small>/ {leaderMonitoringSummary.coverage.expected}</small>
              </strong>
              <div className="admin-dash-kpi-progress" aria-hidden="true">
                <i
                  style={{
                    width: `${Math.min(100, Math.max(0, leaderMonitoringSummary.coverage.percent))}%`,
                  }}
                />
              </div>
              <small className="admin-dash-kpi-note">
                {Math.round(leaderMonitoringSummary.coverage.percent)}% dari{" "}
                {leaderMonitoringSummary.coverage.expected}{" "}
                {leaderMonitoringSummary.isInstitutionWide
                  ? "unit pelapor"
                  : "unit naungan"}{" "}
                · TW {monitoringQuarter} {monitoringYear}
                {leaderMonitoringSummary.coverage.unmapped > 0
                  ? ` · ${leaderMonitoringSummary.coverage.unmapped} belum terpetakan`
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
                {leaderMonitoringSummary.waitingCount}
              </strong>
              <button
                type="button"
                className="admin-dash-kpi-link"
                onClick={handleOpenLeaderWaitingDocs}
              >
                <span>
                  Menunggu tinjauan SK &amp; TW I-IV · Tahun {monitoringYear}
                </span>
                <Icon name="arrow" size={13} />
              </button>
            </article>

            <article className="panel admin-dash-kpi-card">
              <div className="admin-dash-kpi-head">
                <span className="admin-kpi-label">Dokumen Sudah Dilaporkan</span>
                <span className="admin-kpi-icon admin-kpi-icon-green">
                  <Icon name="check" size={17} />
                </span>
              </div>
              <strong className="admin-dash-kpi-value is-green">
                {leaderMonitoringSummary.approvedCount}
              </strong>
              <small className="admin-dash-kpi-note is-green">
                {leaderMonitoringSummary.approvedPct}% dari{" "}
                {leaderMonitoringSummary.yearDocs.length} dokumen masuk (SK &amp;
                TW I-IV · {monitoringYear})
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
                {leaderMonitoringSummary.revisionCount +
                  leaderMonitoringSummary.activeCarryOverCount}
              </strong>
              <small className="admin-dash-kpi-note">
                {leaderMonitoringSummary.revisionCount} revisi ·{" "}
                {leaderMonitoringSummary.activeCarryOverCount} perlu tindak
                lanjut (SK &amp; TW I-IV · {monitoringYear})
              </small>
            </article>
          </div>

          <IndukUnitReportingChart
            records={data.records}
            year={monitoringYear}
            quarter={monitoringQuarter}
            leaderUnitId={canonicalOwnSubUnit}
            periods={data.periods}
            approvedLabel="Sudah Dilaporkan"
          />

          {leaderConditionSummary && (
            <section
              className="panel admin-panel admin-ss-condition-panel"
              aria-label={`Kondisi nyata per Sasaran Strategis unit naungan Triwulan ${monitoringQuarter} ${monitoringYear}`}
            >
              <div className="panel-heading">
                <div>
                  <div className="section-title">
                    Kondisi Nyata per Sasaran Strategis · TW {monitoringQuarter}{" "}
                    {monitoringYear}
                  </div>
                  <p>
                    {leaderConditionSummary.total > 0
                      ? `Agregasi ${leaderConditionSummary.total} sasaran dari ${leaderConditionSummary.unitCount} dari ${leaderMonitoringSummary.coverage.expected} ${leaderMonitoringSummary.isInstitutionWide ? "unit pelapor" : "unit naungan"} · Ketuntasan 100%: ${formatCapaianPercent(leaderConditionSummary.completionPercent)} (${leaderConditionSummary.selesai + leaderConditionSummary.selesaiTerlambat}/${leaderConditionSummary.total} sasaran) · Rata-rata capaian: ${formatCapaianPercent(leaderConditionSummary.averagePercent)} (dari ${leaderConditionSummary.total} sasaran)${leaderConditionSummary.unreportedUnitCount > 0 ? ` · ${leaderConditionSummary.unreportedUnitCount} unit tidak terlaporkan` : ""}`
                      : `Belum ada laporan realisasi Triwulan ${monitoringQuarter} ${monitoringYear} pada ${leaderMonitoringSummary.isInstitutionWide ? "unit pelapor" : "unit naungan"}.`}
                  </p>
                </div>
              </div>
              {leaderConditionSummary.total > 0 ? (
                <>
                  <div className="admin-ss-status-strip">
                    <span className="dash-real-status-pill is-done">
                      Selesai: {leaderConditionSummary.selesai}
                    </span>
                    <span className="dash-real-status-pill is-late-done">
                      Selesai Terlambat:{" "}
                      {leaderConditionSummary.selesaiTerlambat}
                    </span>
                    <span className="dash-real-status-pill is-progress">
                      Belum Selesai: {leaderConditionSummary.belumSelesai}
                    </span>
                    <span className="dash-real-status-pill is-overdue">
                      Terlewat: {leaderConditionSummary.belumSelesaiTerlewat}
                    </span>
                    <span className="dash-real-status-pill is-unresolved">
                      Tidak Terselesaikan:{" "}
                      {leaderConditionSummary.tidakTerselesaikan}
                    </span>
                    <span className="dash-real-status-pill is-unreported">
                      Tidak Terlaporkan:{" "}
                      {leaderConditionSummary.tidakTerlaporkan}
                    </span>
                  </div>
                  <div className="dash-ss-condition-grid">
                    {leaderConditionSummary.perSs.map((ss) => (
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
                              : ""}
                          </b>
                        </div>
                        <p title={ss.strategicGoal}>{ss.strategicGoal}</p>
                        <div className="admin-ss-card-meta">
                          <span>
                            {ss.unitCount} dari {leaderConditionSummary.unitCount}{" "}
                            unit pelapor
                          </span>
                          <span>
                            Rata-rata capaian{" "}
                            {formatCapaianPercent(ss.averagePercent)} ({ss.total}{" "}
                            sasaran)
                          </span>
                        </div>
                        <small>{ss.summaryText || `${ss.total} sasaran`}</small>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="chart-note is-boxed">
                  Ringkasan per Sasaran Strategis akan tampil otomatis setelah
                  unit naungan mengirimkan Laporan Triwulan {monitoringQuarter}{" "}
                  {monitoringYear}.
                </p>
              )}
            </section>
          )}

          <section
            className="panel leader-monitor-panel"
            aria-label="Ringkasan pantauan unit naungan"
          >
          <div className="panel-heading">
            <div>
              <div className="leader-monitor-title-row">
                <div className="section-title">Pantauan Unit Naungan</div>
                <span className="leader-mode-badge">
                  <Icon name="eye" size={13} />
                  <span>Mode Pantau</span>
                </span>
              </div>
              <p>
                Ringkasan progres{" "}
                {leaderMonitoringSummary.isInstitutionWide
                  ? `${monitoredSubUnits.length} unit di bawah naungan ${session?.subUnit} (cakupan total ${leaderMonitoringSummary.coverage.expected} unit pelapor termasuk ${session?.subUnit})`
                  : `${monitoredSubUnits.length} unit di bawah naungan ${session?.subUnit}`}{" "}
                · SK {monitoringYear} (naungan):{" "}
                <strong>
                  {childAnnualSubmittedUnits}/{monitoredSubUnits.length}
                </strong>{" "}
                · TW {monitoringQuarter} (naungan):{" "}
                <strong>
                  {childQuarterSubmittedUnits}/{monitoredSubUnits.length}
                </strong>
                .
              </p>
            </div>
            <button
              type="button"
              className="text-button"
              onClick={() => onSelectMenu("Riwayat")}
            >
              Lihat Semua di Riwayat <Icon name="arrow" size={15} />
            </button>
          </div>

          <div className="leader-monitor-toolbar">
            <span className="leader-monitor-count">
              Menampilkan <strong>{filteredMonitoredRows.length}</strong> dari{" "}
              {monitoredRows.length} unit
            </span>
            <div className="leader-monitor-filters">
              <label
                className="leader-monitor-search"
                htmlFor="dashboard-leader-search"
              >
                <Icon name="search" size={15} />
                <input
                  id="dashboard-leader-search"
                  type="search"
                  aria-label="Cari kode atau nama unit naungan"
                  placeholder="Cari kode atau nama unit..."
                  value={monitorQuery}
                  onChange={(e) => setMonitorQuery(e.target.value)}
                />
              </label>
              <select
                id="dashboard-leader-status"
                aria-label="Filter status unit naungan"
                value={monitorStatusFilter}
                onChange={(e) =>
                  setMonitorStatusFilter(
                    e.target.value as LeaderMonitorStatusFilter,
                  )
                }
              >
                <option value="Semua">Semua Status</option>
                <option value="not-started">Belum Diajukan</option>
                <option value="waiting">Menunggu Verifikasi</option>
                <option value="revision">Perlu Revisi</option>
                <option value="approved">Sasaran Sudah Dilaporkan</option>
                <option value="quarter-missing">
                  Triwulan {monitoringQuarter} Belum Dikirim
                </option>
              </select>
              {monitoredGroups.length > 1 && (
                <select
                  id="dashboard-leader-group"
                  aria-label="Filter induk unit naungan"
                  value={monitorGroupFilter}
                  onChange={(e) => setMonitorGroupFilter(e.target.value)}
                >
                  <option value="Semua">
                    Semua Induk ({monitoredRows.length})
                  </option>
                  {monitoredGroups.map((group) => (
                    <option key={group.filterValue} value={group.filterValue}>
                      {group.label}
                    </option>
                  ))}
                </select>
              )}
              {hasActiveMonitorFilters && (
                <button
                  type="button"
                  className="text-button leader-monitor-reset-btn"
                  onClick={() => {
                    setMonitorQuery("")
                    setMonitorStatusFilter("Semua")
                    setMonitorGroupFilter("Semua")
                  }}
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="leader-monitor-table-wrap" data-lenis-prevent>
            <table className="leader-monitor-table">
              <thead>
                <tr>
                  <th>UNIT NAUNGAN</th>
                  <th>SASARAN KINERJA {monitoringYear}</th>
                  <th>LAPORAN TRIWULAN {monitoringQuarter}</th>
                  <th>TERAKHIR DIPERBARUI</th>
                  <th style={{ textAlign: "center" }}>AKSI</th>
                </tr>
              </thead>
              <tbody>
                {filteredMonitoredRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="leader-monitor-empty-cell">
                      <div className="leader-monitor-empty">
                        <strong>
                          Tidak ada unit naungan yang sesuai dengan filter
                        </strong>
                        <span>
                          Ubah kata kunci pencarian, status pelaporan, atau
                          pilihan induk unit untuk melihat daftar lainnya.
                        </span>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => {
                            setMonitorQuery("")
                            setMonitorStatusFilter("Semua")
                            setMonitorGroupFilter("Semua")
                          }}
                        >
                          Tampilkan Semua Unit ({monitoredRows.length})
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredMonitoredRows.map((row) => (
                    <tr key={row.unitId}>
                      <td>
                        <div className="leader-unit-cell">
                          <strong>{row.unitId}</strong>
                          <span>{row.subtitle}</span>
                        </div>
                      </td>
                      <td>
                        <span
                          className={`document-badge ${row.annualBadgeClass}`}
                        >
                          {row.annualBadgeText}
                        </span>
                      </td>
                      <td>
                        {row.quarterLocked ? (
                          <span className="leader-locked-label">
                            <Icon name="lock" size={13} />
                            <span>Terkunci</span>
                          </span>
                        ) : (
                          <span
                            className={`document-badge ${row.quarterBadgeClass}`}
                          >
                            {row.quarterBadgeText}
                          </span>
                        )}
                      </td>
                      <td className="leader-updated-cell">
                        {row.lastUpdatedText}
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {row.latestRecordId ? (
                          <button
                            type="button"
                            className="leader-eye-btn"
                            title={`Lihat dokumen ${row.unitId}`}
                            aria-label={`Lihat dokumen ${row.unitId}`}
                            onClick={() =>
                              onOpenDocument
                                ? onOpenDocument(row.latestRecordId!)
                                : onSelectMenu("Riwayat")
                            }
                          >
                            <Icon name="eye" size={16} />
                          </button>
                        ) : (
                          <span className="leader-dash-empty">-</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          </section>
        </div>
      )}
    </>
  )
}
export default Dashboard

import { useEffect, useMemo, useRef, useState } from "react"
import { useAuth } from "../AuthContext"
import { collectReportingYears, useReporting } from "../ReportingContext"
import type {
  BroadcastPresetOptions,
  NotificationTargetScope,
  NotifyFn,
  UserRole,
} from "../types"
import { getSessionLockedOrganization } from "../utils/auth"
import {
  collectLateTriwulanItems,
  computeMonitoringSummaryCounts,
  computeOverallCompletionSummary,
  filterLateMonitoringEntries,
  type LateMonitoringEntry,
} from "../utils/lateMonitoring"
import { formatCapaianPercent } from "../utils/dashboardMetrics"
import { localNotificationTransport } from "../utils/notificationTransport"
import {
  appendNotifications,
  createAdminReminderNotification,
} from "../utils/notifications"
import {
  getGroupedMonitoredUnitOptions,
  getOrganizationNode,
  getUniqueUnitFilterGroups,
  reportingUnits,
} from "../utils/organizations"
import { Icon } from "./Icon"
import {
  formatUnitHierarchyDisplay,
  UnitIdentityMeta,
} from "./LockedUnitIdentityCard"
import { buildGoalCodeLookup, resolveGoalCode } from "./WorkflowHeroCard"

type LateMonitoringPageProps = {
  role: UserRole
  notify: NotifyFn
  extraUnits?: Array<{
    unit: string
    parentUnit: string
    subUnit: string
    name?: string
  }>
  totalActiveUnits?: number
  onOpenTriwulan?: (year: string, quarter: string) => void
  onOpenDocument?: (recordId: string) => void
  onOpenBroadcast?: (
    preset?: NotificationTargetScope | BroadcastPresetOptions,
  ) => void
}

type PersistedLateFilters = {
  baseActiveYear?: string
  selectedYear?: string
  scope?: "all" | "own" | "children"
  overdueQuarter?: string
  lateStatusFilter?: string
  unitFilter?: string
  query?: string
}

function readPersistedLateFilters(storageKey: string): PersistedLateFilters {
  if (typeof window === "undefined") return {}
  try {
    const raw = window.sessionStorage.getItem(storageKey)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as PersistedLateFilters
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

export function LateMonitoringPage({
  role,
  notify,
  extraUnits,
  totalActiveUnits,
  onOpenTriwulan,
  onOpenDocument,
  onOpenBroadcast,
}: LateMonitoringPageProps) {
  const { data, saveStateNow, nowMs, directoryVersion, initialStateLoaded } =
    useReporting()
  const { session } = useAuth()
  const lockedOrg = getSessionLockedOrganization(session)
  const filterStorageKey = `sipetri_late_filters_${role}_${(session?.username || lockedOrg.subUnit || "all").toLowerCase()}`
  const persisted = useMemo(
    () => readPersistedLateFilters(filterStorageKey),
    [filterStorageKey],
  )

  const yearOptions = collectReportingYears(data)
  const matchesPersistedBaseYear =
    !persisted.baseActiveYear || persisted.baseActiveYear === data.year
  const initialYear =
    matchesPersistedBaseYear &&
    persisted.selectedYear &&
    (persisted.selectedYear === "Semua" ||
      yearOptions.includes(persisted.selectedYear))
      ? persisted.selectedYear
      : data.year

  const [selectedYear, setSelectedYear] = useState<string>(initialYear)
  const [scope, setScope] = useState<"all" | "own" | "children">(
    persisted.scope === "own" || persisted.scope === "children"
      ? persisted.scope
      : "all",
  )
  const [overdueQuarter, setOverdueQuarter] = useState<string>(
    persisted.overdueQuarter || "Semua",
  )
  const [lateStatusFilter, setLateStatusFilter] = useState<string>(
    persisted.lateStatusFilter || "Semua",
  )
  const [unitFilter, setUnitFilter] = useState<string>(
    persisted.unitFilter || "Semua",
  )
  const [query, setQuery] = useState<string>(persisted.query || "")

  const lastActiveYearRef = useRef<string>(data.year)

  useEffect(() => {
    if (lastActiveYearRef.current !== data.year) {
      lastActiveYearRef.current = data.year
      setSelectedYear(data.year)
      return
    }
    if (selectedYear !== "Semua" && !yearOptions.includes(selectedYear)) {
      setSelectedYear(data.year)
    }
  }, [selectedYear, yearOptions, data.year])

  useEffect(() => {
    if (typeof window === "undefined" || !initialStateLoaded) return
    try {
      window.sessionStorage.setItem(
        filterStorageKey,
        JSON.stringify({
          baseActiveYear: data.year,
          selectedYear,
          scope,
          overdueQuarter,
          lateStatusFilter,
          unitFilter,
          query,
        }),
      )
    } catch {
      // Ignore storage quota errors
    }
  }, [
    filterStorageKey,
    initialStateLoaded,
    data.year,
    selectedYear,
    scope,
    overdueQuarter,
    lateStatusFilter,
    unitFilter,
    query,
  ])

  const isPimpinan = role === "pimpinan"
  const monitoredSubUnits = session?.monitoredSubUnits ?? []
  const hasMonitoredUnits = isPimpinan && monitoredSubUnits.length > 0
  const canonicalOwnSubUnit =
    getOrganizationNode(lockedOrg.subUnit)?.id ?? lockedOrg.subUnit

  const monitoredGroups = useMemo(() => {
    void directoryVersion
    return hasMonitoredUnits
      ? getGroupedMonitoredUnitOptions(canonicalOwnSubUnit, monitoredSubUnits)
      : []
  }, [hasMonitoredUnits, canonicalOwnSubUnit, monitoredSubUnits, directoryVersion])
  const useMonitoredOptgroup =
    monitoredGroups.length > 1 ||
    (monitoredGroups.length === 1 &&
      monitoredGroups[0].label !== canonicalOwnSubUnit)

  const allEntries = useMemo(
    () =>
      collectLateTriwulanItems({
        records: data.records,
        periods: data.periods,
        year: selectedYear,
        years: yearOptions,
        deletedYears: data.deletedYears,
        activeYear: data.year,
        activeQuarter: data.quarter,
        sessionSubUnit:
          role === "admin" || hasMonitoredUnits ? undefined : lockedOrg.subUnit,
        sessionSubUnits: hasMonitoredUnits
          ? [canonicalOwnSubUnit, ...monitoredSubUnits]
          : undefined,
        excludeDraftForSubUnits: hasMonitoredUnits
          ? monitoredSubUnits
          : undefined,
        extraUnits,
        nowMs,
      }),
    [
      data.records,
      data.periods,
      data.deletedYears,
      data.year,
      selectedYear,
      yearOptions,
      data.quarter,
      role,
      hasMonitoredUnits,
      lockedOrg.subUnit,
      canonicalOwnSubUnit,
      monitoredSubUnits,
      extraUnits,
      nowMs,
      directoryVersion,
    ],
  )

  const ownEntries = useMemo(
    () =>
      allEntries.filter(
        (entry) =>
          entry.subUnit.toLowerCase() === canonicalOwnSubUnit.toLowerCase(),
      ),
    [allEntries, canonicalOwnSubUnit],
  )

  const childEntries = useMemo(
    () =>
      allEntries.filter(
        (entry) =>
          entry.subUnit.toLowerCase() !== canonicalOwnSubUnit.toLowerCase(),
      ),
    [allEntries, canonicalOwnSubUnit],
  )

  const rawEntries = useMemo(() => {
    if (!hasMonitoredUnits) return allEntries
    if (scope === "own") return ownEntries
    if (scope === "children") return childEntries
    return allEntries
  }, [hasMonitoredUnits, scope, allEntries, ownEntries, childEntries])

  const filteredEntries = useMemo(
    () =>
      filterLateMonitoringEntries(rawEntries, {
        overdueQuarter,
        lateStatus: lateStatusFilter,
        unitFilter:
          role === "admin" || (hasMonitoredUnits && scope !== "own")
            ? unitFilter
            : "Semua",
        query,
      }),
    [
      rawEntries,
      overdueQuarter,
      lateStatusFilter,
      role,
      hasMonitoredUnits,
      scope,
      unitFilter,
      query,
    ],
  )

  const quarterCounts = useMemo(() => {
    const baseForQuarter = filterLateMonitoringEntries(rawEntries, {
      overdueQuarter: "Semua",
      lateStatus: lateStatusFilter,
      unitFilter:
        role === "admin" || (hasMonitoredUnits && scope !== "own")
          ? unitFilter
          : "Semua",
      query,
    })
    const counts: Record<string, number> = {
      Semua: baseForQuarter.length,
      I: 0,
      II: 0,
      III: 0,
      IV: 0,
    }
    for (const item of baseForQuarter) {
      counts[item.targetQuarter] = (counts[item.targetQuarter] ?? 0) + 1
    }
    return counts
  }, [rawEntries, lateStatusFilter, role, hasMonitoredUnits, scope, unitFilter, query])

  const summaryCounts = useMemo(
    () => computeMonitoringSummaryCounts(filteredEntries),
    [filteredEntries],
  )
  const {
    unsubmittedCount,
    incompleteCount,
    completedLateCount,
    unmappedCount,
    attentionCount,
  } = summaryCounts
  const uniqueAdminUnitGroups = useMemo(() => {
    void directoryVersion
    return getUniqueUnitFilterGroups()
  }, [directoryVersion])
  const isAdminView = role === "admin"
  const showUnitCol = isAdminView || hasMonitoredUnits
  useEffect(() => {
    if (!unitFilter || unitFilter === "Semua") return
    if (!initialStateLoaded) return
    if (isAdminView) {
      if (directoryVersion === 0) return
      const valid = new Set<string>(["Semua"])
      for (const grp of uniqueAdminUnitGroups) {
        valid.add(grp.label)
        for (const opt of grp.options) valid.add(opt.value)
      }
      if (!valid.has(unitFilter)) setUnitFilter("Semua")
    } else if (hasMonitoredUnits) {
      const valid = new Set<string>(["Semua", canonicalOwnSubUnit, `unit:${canonicalOwnSubUnit}`])
      for (const grp of monitoredGroups) {
        if (grp.filterValue) valid.add(grp.filterValue)
        valid.add(grp.label)
        for (const opt of grp.options) valid.add(opt.value)
      }
      if (!valid.has(unitFilter)) setUnitFilter("Semua")
    }
  }, [
    unitFilter,
    initialStateLoaded,
    directoryVersion,
    isAdminView,
    hasMonitoredUnits,
    uniqueAdminUnitGroups,
    monitoredGroups,
    canonicalOwnSubUnit,
  ])
  const hasActiveFilters = Boolean(
    selectedYear !== data.year ||
      (hasMonitoredUnits && scope !== "all") ||
      overdueQuarter !== "Semua" ||
      lateStatusFilter !== "Semua" ||
      query.trim() ||
      ((isAdminView || (hasMonitoredUnits && scope !== "own")) &&
        unitFilter !== "Semua"),
  )

  const overallCompletion = useMemo(
    () =>
      computeOverallCompletionSummary({
        records: data.records,
        year: selectedYear,
        activeYear: data.year,
        deletedYears: data.deletedYears,
        activeQuarter: data.quarter,
        overdueQuarter,
        allowedSubUnits: isAdminView
          ? undefined
          : hasMonitoredUnits
            ? scope === "own"
              ? [canonicalOwnSubUnit]
              : scope === "children"
                ? monitoredSubUnits
                : [canonicalOwnSubUnit, ...monitoredSubUnits]
            : [canonicalOwnSubUnit],
        unitFilter:
          isAdminView || (hasMonitoredUnits && scope !== "own")
            ? unitFilter
            : "Semua",
        excludeDrafts: isAdminView || (hasMonitoredUnits && scope === "children"),
        extraUnits,
      }),
    [
      data.records,
      data.year,
      data.deletedYears,
      selectedYear,
      data.quarter,
      overdueQuarter,
      isAdminView,
      hasMonitoredUnits,
      scope,
      canonicalOwnSubUnit,
      monitoredSubUnits,
      unitFilter,
      extraUnits,
    ],
  )

  const followUpNarration = useMemo(() => {
    const segments: string[] = []
    if (incompleteCount > 0) {
      segments.push(
        `${incompleteCount} item tidak terselesaikan butuh tindak lanjut`,
      )
    }
    if (unsubmittedCount > 0) {
      segments.push(`${unsubmittedCount} periode tidak terlaporkan`)
    }
    if (completedLateCount > 0) {
      segments.push(
        `${completedLateCount} item terlambat (selesai 100% melewati batas waktu)`,
      )
    }
    if (segments.length === 0) return ""
    return `${segments.join(" · ")}.`
  }, [incompleteCount, unsubmittedCount, completedLateCount])

  const { primaryUnit, hierarchySubtitle } = formatUnitHierarchyDisplay(
    lockedOrg.unit,
    lockedOrg.subUnit,
    session,
  )
  const goalCodeMap = useMemo(
    () => buildGoalCodeLookup(data.strategicGoals ?? []),
    [data.strategicGoals],
  )

  const quickRemindBusyRef = useRef(false)
  const handleSendQuickReminder = async (entry: LateMonitoringEntry) => {
    if (quickRemindBusyRef.current) return
    quickRemindBusyRef.current = true
    try {
    const targetQ =
      overdueQuarter !== "Semua" ? overdueQuarter : entry.targetQuarter
    const res = createAdminReminderNotification({
      title: `Tindak Lanjut Kinerja Triwulan ${targetQ} (${entry.year})`,
      message:
        entry.lateTrigger === "unsubmitted_period"
          ? `Laporan Triwulan ${targetQ} (${entry.year}) tercatat Tidak Terlaporkan saat periode ditutup.`
          : `Program "${entry.program}" (${entry.target}) pada Triwulan ${targetQ} berada pada capaian ${entry.percentage}%. Mohon menindaklanjuti pada periode berjalan.`,
      actor: session?.displayName || "Admin",
      priority: "urgent",
      targetScope: "specific_units",
      targetUnits: [entry.subUnit],
      targetMenu: "Isi Laporan Triwulan",
      periodLabel: `TW ${targetQ} · ${entry.year}`,
    })
    if (!res.ok) {
      notify(res.error, "error")
      return
    }
    const saved = await saveStateNow(
      (current) => ({
        ...current,
        notifications: appendNotifications(
          current.notifications,
          res.notification,
        ),
      }),
      {
        action: "reminder_broadcast",
        entityType: "notification",
        entityId: res.notification.id,
        summary: `Pengingat cepat keterlambatan ke ${entry.subUnit} (TW ${targetQ} ${entry.year})`,
      },
    )
    if (!saved.ok) {
      notify(
        saved.error || "Gagal mengirim pengingat ke server. Silakan coba lagi.",
        "error",
      )
      return
    }
    localNotificationTransport.publishEvent({
      type: "reminder_created",
      notification: res.notification,
      sentAt: res.notification.createdAt,
    })
    notify(
      `Pengingat keterlambatan berhasil dikirim dan tersimpan untuk unit ${entry.unitLabel}.`,
    )
    } finally {
      quickRemindBusyRef.current = false
    }
  }

  const handleRemindOverdueUnits = () => {
    if (onOpenBroadcast) {
      onOpenBroadcast({
        scope: "overdue_units",
        year: selectedYear === "Semua" ? data.year : selectedYear,
        quarter: overdueQuarter !== "Semua" ? overdueQuarter : data.quarter,
        priority: "urgent",
        targetMenu: "Isi Laporan Triwulan",
      })
      return
    }
    notify("Buka Siaran Pengingat pada header atas untuk mengirim pengingat.")
  }

  const handleRemindRowUnit = (entry: LateMonitoringEntry) => {
    const targetQ =
      overdueQuarter !== "Semua" ? overdueQuarter : entry.targetQuarter
    if (onOpenBroadcast) {
      onOpenBroadcast({
        scope: "specific_units",
        targetUnit: entry.subUnit,
        year: entry.year,
        quarter: targetQ,
        priority: "urgent",
        targetMenu: "Isi Laporan Triwulan",
        title: `Tindak Lanjut Triwulan ${targetQ} (${entry.year})`,
        message:
          entry.lateTrigger === "unsubmitted_period"
            ? `Laporan Realisasi Triwulan ${targetQ} Tahun ${entry.year} tercatat Tidak Terlaporkan karena belum disubmit hingga periode ditutup.`
            : `Program "${entry.program}" pada Triwulan ${targetQ} (${entry.year}) masih berada pada capaian ${entry.percentage}%. Mohon segera ditindaklanjuti.`,
      })
      return
    }
    handleSendQuickReminder(entry)
  }

  const exportScopeTag = [
    selectedYear === "Semua" ? "Semua Tahun" : `Tahun ${selectedYear}`,
    overdueQuarter === "Semua" ? "Semua TW" : `TW ${overdueQuarter}`,
    lateStatusFilter === "Semua" ? "Semua Status" : lateStatusFilter,
    unitFilter !== "Semua" ? `Unit ${unitFilter}` : "",
  ]
    .filter(Boolean)
    .join(" · ")

  const handleExportLateCsv = () => {
    const csvEscape = (val: string | number) => {
      let str = String(val ?? "")
      if (/^[=+\-@\t\r]/.test(str)) {
        str = `'${str}`
      }
      return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
    }
    const metaRows: (string | number)[][] = [
      ["LAPORAN MONITORING KETERLAMBATAN SIPETRI ITPLN"],
      ["Cakupan Ekspor", exportScopeTag],
      ["Total Baris", filteredEntries.length],
      ["Tidak Terlaporkan", unsubmittedCount],
      ["Tidak Terselesaikan", incompleteCount],
      ["Selesai Terlambat", completedLateCount],
      ["Perlu Tindak Lanjut (Badge/Dashboard)", attentionCount],
      [],
    ]
    const header = [
      "No",
      "Tahun",
      "Unit Kerja",
      "Induk Unit",
      "Pemetaan Organisasi",
      "Periode",
      "Sasaran Strategis",
      "Program Kerja",
      "Sasaran Kinerja",
      "Capaian (%)",
      "Sisa Target (%)",
      "Kendala",
      "Rencana Tindak Lanjut",
      "Status Nyata",
    ]
    const rows = filteredEntries.map((entry, idx) => [
      idx + 1,
      entry.year,
      entry.subUnit,
      entry.parentUnit,
      entry.unmappedOrg ? "Belum dipetakan" : "Terpetakan",
      `TW ${overdueQuarter !== "Semua" ? overdueQuarter : entry.targetQuarter}`,
      entry.strategicGoal,
      entry.program,
      entry.target,
      entry.percentage,
      entry.remainingPercentage,
      entry.obstacle || "-",
      entry.solution || "-",
      entry.realStatus,
    ])
    const csvContent =
      "\uFEFF" +
      [...metaRows, header, ...rows]
        .map((row) => row.map(csvEscape).join(","))
        .join("\r\n")
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    const fileYearTag = selectedYear === "Semua" ? "Semua_Tahun" : selectedYear
    const fileQuarterTag =
      overdueQuarter !== "Semua" ? `_TW_${overdueQuarter}` : ""
    link.download = `Monitoring_Keterlambatan_SIPETRI_${fileYearTag}${fileQuarterTag}.csv`
    link.click()
    URL.revokeObjectURL(url)
    notify(
      `Data monitoring keterlambatan (${exportScopeTag}, ${filteredEntries.length} baris, .csv) berhasil diunduh.`,
    )
  }

  return (
    <div
      className={`late-monitoring-page${!isAdminView ? " is-unit-view" : " is-admin-view"}`}
    >
      {!isAdminView ? (
        <header className="unit-page-hero-card">
          <div className="unit-page-hero-top">
            <div className="unit-page-hero-title">
              <h1 className="report-title">
                Monitoring Keterlambatan{" "}
                <span className="report-title-year">
                  {selectedYear === "Semua" ? "Semua Periode" : selectedYear}
                </span>
              </h1>
            </div>
            <div className="unit-page-hero-controls">
              <label
                className="overdue-year-select is-compact"
                htmlFor="late-unit-filter-year"
              >
                <span>Tahun</span>
                <select
                  id="late-unit-filter-year"
                  name="lateFilterYear"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(e.target.value)}
                >
                  <option value="Semua">Semua Periode</option>
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </label>
            </div>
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
                ? `Pantau keterlambatan ${lockedOrg.subUnit} & ${monitoredSubUnits.length} unit naungan`
                : "Pemantauan otomatis sisa target carry-over per periode triwulan"}
            </span>
          </div>
          {hasMonitoredUnits && (
            <div
              className="unit-page-hero-scope leader-scope-bar"
              role="region"
              aria-label="Cakupan pantauan keterlambatan pimpinan"
            >
              <div
                className="leader-scope-tabs"
                role="tablist"
                aria-label="Cakupan unit keterlambatan"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === "all"}
                  className={scope === "all" ? "is-active" : ""}
                  onClick={() => setScope("all")}
                >
                  Semua ({allEntries.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === "own"}
                  className={scope === "own" ? "is-active" : ""}
                  onClick={() => {
                    setScope("own")
                    setUnitFilter("Semua")
                  }}
                >
                  Milik Saya · {lockedOrg.subUnit} ({ownEntries.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === "children"}
                  className={scope === "children" ? "is-active" : ""}
                  onClick={() => {
                    setScope("children")
                    if (unitFilter === `unit:${canonicalOwnSubUnit}`) {
                      setUnitFilter("Semua")
                    }
                  }}
                >
                  Unit Naungan ({childEntries.length})
                </button>
              </div>
              {scope !== "own" && (
                <select
                  id="late-pimpinan-unit-select"
                  aria-label="Filter unit keterlambatan"
                  value={unitFilter}
                  onChange={(e) => setUnitFilter(e.target.value)}
                >
                  <option value="Semua">
                    {scope === "all"
                      ? `Semua Unit (${monitoredSubUnits.length + 1})`
                      : `Semua Unit Naungan (${monitoredSubUnits.length})`}
                  </option>
                  {scope === "all" && (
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
      ) : (
        <header className="unit-page-hero-card is-admin-late-hero">
          <div className="unit-page-hero-top">
            <div className="unit-page-hero-title">
              <h1 className="report-title">
                Monitoring Keterlambatan{" "}
                <span className="report-title-year">
                  {selectedYear === "Semua" ? "Semua Periode" : selectedYear}
                </span>
              </h1>
            </div>
            <div className="unit-page-hero-controls">
              <select
                id="late-filter-year"
                name="lateFilterYear"
                className="admin-late-year-select"
                aria-label="Pilih tahun monitoring keterlambatan"
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
              >
                <option value="Semua">Semua Periode</option>
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="admin-late-csv-btn"
                title={`Ekspor CSV sesuai filter aktif (${exportScopeTag}, ${filteredEntries.length} baris)`}
                onClick={handleExportLateCsv}
              >
                Unduh CSV ({filteredEntries.length})
              </button>
              <button
                type="button"
                className="primary-button admin-late-remind-btn"
                onClick={handleRemindOverdueUnits}
              >
                Ingatkan Unit Belum Selesai
              </button>
            </div>
          </div>
          <div className="unit-page-hero-meta">
            <div className="unit-page-meta-left">
              <span className="workflow-meta-item">
                <span>Cakupan:</span>
                <span className="workflow-hierarchy-text is-strong-chip">
                  {totalActiveUnits ?? reportingUnits.length} Unit Pelapor ITPLN
                </span>
              </span>
              <span className="workflow-meta-item">
                <span>Periode Aktif:</span>
                <span className="workflow-hierarchy-text">
                  Triwulan {data.quarter} - {data.year}
                </span>
              </span>
              {unmappedCount > 0 && (
                <span className="workflow-meta-item">
                  <span className="workflow-hierarchy-text is-unmapped-chip">
                    {unmappedCount} item dari akun belum dipetakan
                  </span>
                </span>
              )}
            </div>
            <span className="unit-page-meta-right">
              Ekspor CSV mengikuti filter aktif ({exportScopeTag})
            </span>
          </div>
        </header>
      )}

      <div className="admin-kpis late-kpi-grid is-unit-strip is-five-cards">
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">Tidak Terlaporkan</span>
            <strong className="kpi-num-red">{unsubmittedCount}</strong>
            <small className="admin-kpi-note-red">
              Periode tutup tanpa kiriman laporan
            </small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              Tidak Terselesaikan
            </span>
            <strong className="kpi-num-orange">{incompleteCount}</strong>
            <small className="admin-kpi-note-orange">
              Belum selesai / lewat tenggat (&lt; 100%)
            </small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">Terlambat</span>
            <strong className="kpi-num-amber">{completedLateCount}</strong>
            <small className="admin-kpi-note-amber">
              Selesai 100% melewati tenggat asli
            </small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              Ketuntasan (100%)
            </span>
            <strong className="kpi-num-green">
              {overallCompletion.completedSasaran}/{overallCompletion.totalSasaran}
            </strong>
            <small className="admin-kpi-note-green">
              {formatCapaianPercent(overallCompletion.completionPercent)} dari{" "}
              {overallCompletion.totalSasaran} sasaran tuntas 100%
            </small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">Rata-rata Capaian</span>
            <strong className="stat-num-blue">
              {formatCapaianPercent(overallCompletion.capaianPercent)}
            </strong>
            <small>
              Dari {overallCompletion.totalSasaran} sasaran ({overallCompletion.evaluatedUnits} unit ber-SK disetujui)
            </small>
          </div>
        </article>
      </div>

      {followUpNarration && (
        <div className="late-followup-narration" role="status">
          <Icon name="alert" size={16} />
          <span>{followUpNarration}</span>
        </div>
      )}

      <section className="history-panel late-table-panel">
        <div className="history-toolbar">
          <div className="late-unit-toolbar">
            <div className="late-toolbar-meta">
              <span className="late-toolbar-count">
                Menampilkan <strong>{filteredEntries.length}</strong> dari{" "}
                {rawEntries.length} item ({attentionCount} perlu tindak lanjut)
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="text-button late-reset-btn"
                  onClick={() => {
                    setSelectedYear(data.year)
                    if (hasMonitoredUnits) setScope("all")
                    setOverdueQuarter("Semua")
                    setLateStatusFilter("Semua")
                    setUnitFilter("Semua")
                    setQuery("")
                  }}
                >
                  Reset
                </button>
              )}
            </div>
            <div className="late-unit-filters">
              <label className="late-unit-search" htmlFor="late-search-query">
                <Icon name="search" size={15} />
                <input
                  id="late-search-query"
                  name="lateSearchQuery"
                  type="search"
                  aria-label={
                    isAdminView || (hasMonitoredUnits && scope !== "own")
                      ? "Cari program, sasaran, atau unit"
                      : "Cari program atau sasaran"
                  }
                  placeholder={
                    isAdminView || (hasMonitoredUnits && scope !== "own")
                      ? "Cari program, sasaran, unit..."
                      : "Cari program atau sasaran..."
                  }
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <select
                id="late-quarter-select"
                name="lateQuarterFilter"
                aria-label="Filter Triwulan"
                value={overdueQuarter}
                onChange={(e) => setOverdueQuarter(e.target.value)}
              >
                <option value="Semua">
                  Semua Triwulan ({quarterCounts.Semua})
                </option>
                {(["I", "II", "III", "IV"] as const).map((q) => (
                  <option key={q} value={q}>
                    Triwulan {q} ({quarterCounts[q] ?? 0})
                  </option>
                ))}
              </select>
              <select
                id="late-status-select"
                name="lateStatusFilter"
                aria-label="Filter Status Keterlambatan"
                value={lateStatusFilter}
                onChange={(e) => setLateStatusFilter(e.target.value)}
              >
                <option value="Semua">Semua Status</option>
                <option value="Tidak Terlaporkan">Tidak Terlaporkan</option>
                <option value="Belum Selesai dan Terlewat">
                  Belum Selesai dan Terlewat
                </option>
                <option value="Tidak Terselesaikan">Tidak Terselesaikan</option>
                <option value="Selesai Terlambat">Selesai Terlambat</option>
              </select>
              {isAdminView && (
                <select
                  id="late-unit-select"
                  name="lateUnitFilter"
                  aria-label="Filter Unit Kerja"
                  value={unitFilter}
                  onChange={(e) => setUnitFilter(e.target.value)}
                >
                  <option value="Semua">Semua Unit</option>
                  {uniqueAdminUnitGroups.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.options.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              )}
            </div>
          </div>
        </div>

        <div
          className="admin-table-wrap late-table-wrap"
          data-lenis-prevent
        >
          <table>
            <thead>
              <tr>
                {showUnitCol && <th>{isAdminView ? "UNIT KERJA" : "UNIT"}</th>}
                <th>PERIODE</th>
                <th>PROGRAM &amp; SASARAN</th>
                <th>CAPAIAN</th>
                <th>STATUS</th>
                <th>AKSI</th>
              </tr>
            </thead>
            <tbody>
              {filteredEntries.length === 0 ? (
                <tr className="late-empty-row">
                  <td
                    colSpan={showUnitCol ? 6 : 5}
                    className="late-empty-cell"
                  >
                    <div className="empty-history">
                      <span
                        className={
                          !hasActiveFilters && rawEntries.length === 0
                            ? "late-empty-check-circle"
                            : undefined
                        }
                        aria-hidden="true"
                      >
                        <Icon
                          name={
                            !hasActiveFilters && rawEntries.length === 0
                              ? "check"
                              : "search"
                          }
                          size={
                            !hasActiveFilters && rawEntries.length === 0
                              ? 18
                              : 25
                          }
                        />
                      </span>
                      <strong>
                        {query.trim()
                          ? `Tidak ada hasil pencarian untuk "${query.trim()}"`
                          : hasActiveFilters
                            ? "Tidak ada item keterlambatan yang sesuai dengan filter"
                            : hasMonitoredUnits && scope === "children"
                              ? `Tidak ada pekerjaan triwulan terlambat pada unit naungan untuk ${selectedYear === "Semua" ? "semua periode" : `Tahun ${selectedYear}`}`
                              : hasMonitoredUnits && scope === "own"
                                ? `Tidak ada pekerjaan triwulan terlambat pada ${lockedOrg.subUnit} untuk ${selectedYear === "Semua" ? "semua periode" : `Tahun ${selectedYear}`}`
                                : `Tidak ada pekerjaan triwulan terlambat pada ${selectedYear === "Semua" ? "semua periode" : `Tahun ${selectedYear}`}`}
                      </strong>
                      <span>
                        {hasActiveFilters
                          ? "Ubah kata kunci pencarian, pilihan periode triwulan, unit, atau status keterlambatan untuk melihat data lainnya."
                          : "Seluruh sasaran kinerja yang telah berjalan berada dalam jadwal targetnya."}
                      </span>
                      {hasActiveFilters && (
                        <div className="history-empty-actions">
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => {
                              setSelectedYear(data.year)
                              if (hasMonitoredUnits) setScope("all")
                              setOverdueQuarter("Semua")
                              setLateStatusFilter("Semua")
                              setUnitFilter("Semua")
                              setQuery("")
                            }}
                          >
                            Reset Pencarian &amp; Filter
                          </button>
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredEntries.map((entry) => {
                  const goalCode = resolveGoalCode(
                    goalCodeMap,
                    undefined,
                    entry.strategicGoal,
                  )
                  const isChildEntry =
                    hasMonitoredUnits &&
                    entry.subUnit.toLowerCase() !==
                    canonicalOwnSubUnit.toLowerCase()
                  const isUnsubmitted =
                    entry.lateTrigger === "unsubmitted_period"
                  const rowQuarter =
                    overdueQuarter !== "Semua"
                      ? overdueQuarter
                      : entry.targetQuarter
                  const rowDocId =
                    overdueQuarter !== "Semua"
                      ? entry.quarterSnapshots?.[overdueQuarter]?.recordId ??
                        entry.targetRecordId ??
                        entry.latestRecordId
                      : entry.lateStatus === "Pencapaian Terlambat"
                        ? entry.latestRecordId ?? entry.targetRecordId
                        : entry.targetRecordId ?? entry.latestRecordId
                  return (
                    <tr key={entry.id}>
                      {showUnitCol && (
                        <td
                          className={
                            isAdminView ? "late-admin-unit-cell" : undefined
                          }
                        >
                          {isAdminView ? (
                            <div className="history-unit-cell">
                              <strong>{entry.subUnit}</strong>
                              {entry.unmappedOrg && (
                                <span className="late-unmapped-badge">
                                  Belum dipetakan
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="history-unit-cell">
                              {isChildEntry ? (
                                <>
                                  <div className="history-unit-child-line">
                                    <strong>{entry.subUnit}</strong>
                                    <span
                                      className="history-unit-view-badge"
                                      title="Unit Naungan - Hanya Lihat"
                                      aria-label="Hanya lihat"
                                    >
                                      <Icon name="eye" size={12} />
                                    </span>
                                  </div>
                                  <span>
                                    {entry.parentUnit &&
                                      entry.parentUnit !== entry.subUnit
                                      ? `${entry.parentUnit} · Hanya lihat`
                                      : "Unit Naungan · Hanya lihat"}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <strong>{entry.subUnit}</strong>
                                  <span>Milik Saya</span>
                                </>
                              )}
                            </div>
                          )}
                        </td>
                      )}
                      <td>
                        <span className="overdue-quarter-chip">
                          {isAdminView
                            ? `TW ${rowQuarter}${selectedYear === "Semua" ? ` · ${entry.year}` : ""}`
                            : `Triwulan ${rowQuarter}${selectedYear === "Semua" ? ` · ${entry.year}` : ""}`}
                        </span>
                      </td>
                      <td className="late-program-cell">
                        {isUnsubmitted ? (
                          <>
                            <strong>
                              Laporan Triwulan {rowQuarter} {entry.year} tidak
                              dikirim
                            </strong>
                            <span className="late-target-sub">
                              Tidak ada kiriman masuk hingga periode ditutup
                            </span>
                          </>
                        ) : (
                          <>
                            {goalCode ? (
                              <span className="cell-goal-code">{goalCode}</span>
                            ) : (
                              <small className="cell-goal-tag">
                                {entry.strategicGoal}
                              </small>
                            )}
                            <strong>{entry.program}</strong>
                            {entry.target && entry.target !== "-" && (
                              <span className="late-target-sub">
                                {entry.target}
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      <td>
                        {isUnsubmitted ? (
                          <span className="late-pct-zero">0%</span>
                        ) : isAdminView ? (
                          <div className="late-admin-capaian">
                            <div className="late-admin-capaian-top">
                              <strong
                                className={
                                  entry.percentage >= 100
                                    ? "is-full"
                                    : "is-progress"
                                }
                              >
                                {entry.percentage}%
                              </strong>
                            </div>
                            <div className="cell-pct-bar" aria-hidden="true">
                              <span
                                className={
                                  entry.percentage >= 100
                                    ? "is-full"
                                    : "is-progress"
                                }
                                style={{
                                  width: `${Math.min(100, Math.max(0, entry.percentage))}%`,
                                }}
                              />
                            </div>
                          </div>
                        ) : (
                          <strong
                            className={
                              entry.percentage >= 100
                                ? "pct-pill is-full"
                                : "pct-pill is-progress"
                            }
                          >
                            {entry.percentage}%
                          </strong>
                        )}
                      </td>
                      <td>
                        <div className="late-status-cell-stack">
                          <span
                            className={
                              entry.realStatus === "Selesai Terlambat" ||
                              entry.lateStatus === "Pencapaian Terlambat"
                                ? "late-badge is-late-done"
                                : "late-badge is-overdue"
                            }
                          >
                            {entry.realStatus}
                          </span>
                          <small className="late-trigger-caption">
                            {isUnsubmitted
                              ? "Periode sudah tutup"
                              : entry.realStatus === "Selesai Terlambat"
                                ? `Selesai 100% pada TW ${entry.completedInQuarter ?? rowQuarter}`
                                : entry.realStatus === "Tidak Terselesaikan"
                                  ? "Belum tuntas hingga akhir TW IV"
                                  : `Capaian belum 100% melewati TW ${entry.targetQuarter}`}
                          </small>
                        </div>
                      </td>
                      <td>
                        <div className="history-actions">
                          {!isAdminView ? (
                            isChildEntry ? (
                              <button
                                type="button"
                                className="leader-eye-btn"
                                disabled={!rowDocId || !onOpenDocument}
                                title={
                                  rowDocId
                                    ? `Lihat dokumen TW ${rowQuarter} ${entry.subUnit}`
                                    : `Belum ada dokumen TW ${rowQuarter} terkirim`
                                }
                                aria-label={`Lihat dokumen TW ${rowQuarter} ${entry.subUnit}`}
                                onClick={() => {
                                  if (rowDocId && onOpenDocument) {
                                    onOpenDocument(rowDocId)
                                  }
                                }}
                              >
                                <Icon name="eye" size={16} />
                              </button>
                            ) : isUnsubmitted ? (
                              rowDocId && onOpenDocument ? (
                                <button
                                  type="button"
                                  className="late-unit-row-arrow"
                                  title={`Lihat catatan Tidak Terlaporkan Triwulan ${rowQuarter}`}
                                  aria-label={`Lihat catatan Tidak Terlaporkan Triwulan ${rowQuarter}`}
                                  onClick={() => onOpenDocument(rowDocId)}
                                >
                                  <Icon name="eye" size={16} />
                                </button>
                              ) : (
                                <span className="late-closed-action-note">
                                  Tutup
                                </span>
                              )
                            ) : entry.lateStatus !== "Pencapaian Terlambat" &&
                              onOpenTriwulan ? (
                              <button
                                type="button"
                                className="late-unit-row-arrow"
                                title={`Buka Laporan Triwulan ${rowQuarter} (${entry.year})`}
                                aria-label={`Buka Triwulan ${rowQuarter} ${entry.program}`}
                                onClick={() =>
                                  onOpenTriwulan(entry.year, rowQuarter)
                                }
                              >
                                <Icon name="arrow" size={15} />
                              </button>
                            ) : rowDocId && onOpenDocument ? (
                              <button
                                type="button"
                                className="late-unit-row-arrow"
                                title={`Lihat dokumen Triwulan ${entry.completedInQuarter ?? rowQuarter}`}
                                aria-label={`Lihat dokumen ${entry.program}`}
                                onClick={() => onOpenDocument(rowDocId)}
                              >
                                <Icon name="eye" size={16} />
                              </button>
                            ) : (
                              <span className="cell-sub-meta">-</span>
                            )
                          ) : (
                            <div className="late-admin-row-actions">
                              <button
                                type="button"
                                className="late-admin-icon-btn"
                                title={
                                  rowDocId
                                    ? `Lihat Dokumen TW ${rowQuarter}`
                                    : `Belum ada dokumen TW ${rowQuarter} terkirim`
                                }
                                aria-label={`Lihat dokumen TW ${rowQuarter} ${entry.subUnit}`}
                                disabled={!rowDocId || !onOpenDocument}
                                onClick={() => {
                                  if (rowDocId && onOpenDocument) {
                                    onOpenDocument(rowDocId)
                                  }
                                }}
                              >
                                <Icon name="eye" size={16} />
                              </button>
                              <button
                                type="button"
                                className="late-admin-icon-btn"
                                title={`Kirim Pengingat TW ${rowQuarter} ke ${entry.subUnit}`}
                                aria-label={`Kirim pengingat TW ${rowQuarter} ke ${entry.subUnit}`}
                                onClick={() => handleRemindRowUnit(entry)}
                              >
                                <Icon name="broadcast" size={16} />
                              </button>
                            </div>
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
    </div>
  )
}

export default LateMonitoringPage

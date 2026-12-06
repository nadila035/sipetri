import { useMemo, useState } from "react"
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
  filterLateMonitoringEntries,
  type LateMonitoringEntry,
} from "../utils/lateMonitoring"
import { localNotificationTransport } from "../utils/notificationTransport"
import {
  appendNotifications,
  createAdminReminderNotification,
} from "../utils/notifications"
import {
  getGroupedMonitoredUnitOptions,
  getOrganizationNode,
  reportingUnits,
  unitOptions,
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
  onOpenTriwulan?: () => void
  onOpenDocument?: (recordId: string) => void
  onOpenBroadcast?: (
    preset?: NotificationTargetScope | BroadcastPresetOptions,
  ) => void
}

export function LateMonitoringPage({
  role,
  notify,
  onOpenTriwulan,
  onOpenDocument,
  onOpenBroadcast,
}: LateMonitoringPageProps) {
  const { data, setData, nowMs } = useReporting()
  const { session } = useAuth()
  const lockedOrg = getSessionLockedOrganization(session)

  const [selectedYear, setSelectedYear] = useState<string>(data.year)
  const [scope, setScope] = useState<"all" | "own" | "children">("all")
  const [overdueQuarter, setOverdueQuarter] = useState<string>("Semua")
  const [lateStatusFilter, setLateStatusFilter] = useState<string>("Semua")
  const [triggerFilter, setTriggerFilter] = useState<string>("Semua")
  const [unitFilter, setUnitFilter] = useState<string>("Semua")
  const [query, setQuery] = useState<string>("")

  const yearOptions = collectReportingYears(data)
  const isPimpinan = role === "pimpinan"
  const monitoredSubUnits = session?.monitoredSubUnits ?? []
  const hasMonitoredUnits = isPimpinan && monitoredSubUnits.length > 0
  const canonicalOwnSubUnit =
    getOrganizationNode(lockedOrg.subUnit)?.id ?? lockedOrg.subUnit

  const monitoredGroups = useMemo(
    () =>
      hasMonitoredUnits
        ? getGroupedMonitoredUnitOptions(canonicalOwnSubUnit, monitoredSubUnits)
        : [],
    [hasMonitoredUnits, canonicalOwnSubUnit, monitoredSubUnits],
  )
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
        activeQuarter: data.quarter,
        sessionSubUnit:
          role === "admin" || hasMonitoredUnits ? undefined : lockedOrg.subUnit,
        sessionSubUnits: hasMonitoredUnits
          ? [canonicalOwnSubUnit, ...monitoredSubUnits]
          : undefined,
        excludeDraftForSubUnits: hasMonitoredUnits
          ? monitoredSubUnits
          : undefined,
        nowMs,
      }),
    [
      data.records,
      data.periods,
      selectedYear,
      data.quarter,
      role,
      hasMonitoredUnits,
      lockedOrg.subUnit,
      canonicalOwnSubUnit,
      monitoredSubUnits,
      nowMs,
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
        triggerFilter,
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
      triggerFilter,
      role,
      hasMonitoredUnits,
      scope,
      unitFilter,
      query,
    ],
  )

  const quarterCounts = useMemo(() => {
    const counts: Record<string, number> = {
      Semua: rawEntries.length,
      I: 0,
      II: 0,
      III: 0,
      IV: 0,
    }
    for (const item of rawEntries) {
      counts[item.targetQuarter] = (counts[item.targetQuarter] ?? 0) + 1
    }
    return counts
  }, [rawEntries])

  const stillOverdueCount = filteredEntries.filter(
    (e) => e.lateStatus === "Terlambat",
  ).length
  const completedLateCount = filteredEntries.filter(
    (e) => e.lateStatus === "Pencapaian Terlambat",
  ).length
  const affectedUnitsCount = new Set(filteredEntries.map((e) => e.subUnit)).size
  const lateResolutionRate =
    filteredEntries.length === 0
      ? 100
      : Math.round((completedLateCount / filteredEntries.length) * 100)
  const isAdminView = role === "admin"
  const showUnitCol = isAdminView || hasMonitoredUnits
  const showUnitScopeKpi =
    isAdminView || (hasMonitoredUnits && scope !== "own")
  const leaderMonitoredTotal =
    scope === "all" ? monitoredSubUnits.length + 1 : monitoredSubUnits.length
  const { primaryUnit, hierarchySubtitle } = formatUnitHierarchyDisplay(
    lockedOrg.unit,
    lockedOrg.subUnit,
    session,
  )
  const goalCodeMap = useMemo(
    () => buildGoalCodeLookup(data.strategicGoals ?? []),
    [data.strategicGoals],
  )

  const handleSendQuickReminder = (entry: LateMonitoringEntry) => {
    const res = createAdminReminderNotification({
      title: `Tindak Lanjut Tunggakan Triwulan ${entry.targetQuarter} (${entry.year})`,
      message: `Program "${entry.program}" (${entry.target}) masih berada pada capaian ${entry.percentage}%. Mohon segera menuntaskan progres carry-over hingga 100% pada periode berjalan.`,
      actor: session?.displayName || "Admin PRP",
      priority: "urgent",
      targetScope: "specific_units",
      targetUnits: [entry.subUnit],
      targetMenu: "Isi Laporan Triwulan",
      periodLabel: `Tertunggak TW ${entry.targetQuarter} · ${entry.year}`,
    })
    if (!res.ok) {
      notify(res.error, "error")
      return
    }
    setData((current) => ({
      ...current,
      notifications: appendNotifications(
        current.notifications,
        res.notification,
      ),
    }))
    localNotificationTransport.publishEvent({
      type: "reminder_created",
      notification: res.notification,
      sentAt: res.notification.createdAt,
    })
    notify(
      `Pengingat keterlambatan berhasil dikirim secara realtime ke unit ${entry.unitLabel}.`,
    )
  }

  const handleRemindOverdueUnits = () => {
    if (onOpenBroadcast) {
      onOpenBroadcast({
        scope: "overdue_units",
        year: selectedYear,
        priority: "urgent",
        targetMenu: "Isi Laporan Triwulan",
      })
      return
    }
    notify("Buka Siaran Pengingat pada header atas untuk mengirim pengingat.")
  }

  const handleRemindRowUnit = (entry: LateMonitoringEntry) => {
    if (onOpenBroadcast) {
      onOpenBroadcast({
        scope: "specific_units",
        targetUnit: entry.subUnit,
        year: entry.year,
        priority: "urgent",
        targetMenu: "Isi Laporan Triwulan",
        templateLabel: "Perbaikan Revisi",
      })
      return
    }
    handleSendQuickReminder(entry)
  }

  const handleExportLateCsv = () => {
    const csvEscape = (val: string | number) => {
      const str = String(val ?? "")
      return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
    }
    const header = [
      "No",
      "Unit Kerja",
      "Induk Unit",
      "Periode Tertunggak",
      "Sasaran Strategis",
      "Program Kerja",
      "Sasaran Kinerja",
      "Capaian (%)",
      "Sisa Target (%)",
      "Kendala",
      "Rencana Tindak Lanjut",
      "Pemicu Keterlambatan",
      "Status",
    ]
    const rows = filteredEntries.map((entry, idx) => [
      idx + 1,
      entry.subUnit,
      entry.parentUnit,
      `TW ${entry.targetQuarter}`,
      entry.strategicGoal,
      entry.program,
      entry.target,
      entry.percentage,
      entry.remainingPercentage,
      entry.obstacle || "-",
      entry.solution || "-",
      entry.triggerLabel,
      entry.lateStatus === "Terlambat" ? "Terlambat" : "Pencapaian Terlambat",
    ])
    const csvContent =
      "\uFEFF" +
      [header, ...rows].map((row) => row.map(csvEscape).join(",")).join("\r\n")
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `Monitoring_Keterlambatan_SIPETRI_${selectedYear}.csv`
    link.click()
    URL.revokeObjectURL(url)
    notify(
      `Data monitoring keterlambatan Tahun ${selectedYear} (${filteredEntries.length} baris, .csv) berhasil diunduh.`,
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
                <span className="report-title-year">{selectedYear}</span>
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
              <div className="leader-scope-tabs" role="tablist">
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
                  Unit Sendiri · {lockedOrg.subUnit} ({ownEntries.length})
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
                      {canonicalOwnSubUnit} (Unit Sendiri)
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
                <span className="report-title-year">{selectedYear}</span>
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
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="admin-late-csv-btn"
                onClick={handleExportLateCsv}
              >
                Unduh CSV
              </button>
              <button
                type="button"
                className="primary-button admin-late-remind-btn"
                onClick={handleRemindOverdueUnits}
              >
                Ingatkan Unit Tertunggak
              </button>
            </div>
          </div>
          <div className="unit-page-hero-meta">
            <div className="unit-page-meta-left">
              <span className="workflow-meta-item">
                <span>Cakupan:</span>
                <span className="workflow-hierarchy-text is-strong-chip">
                  {reportingUnits.length} Unit Pelapor ITPLN
                </span>
              </span>
              <span className="workflow-meta-item">
                <span>Periode Aktif:</span>
                <span className="workflow-hierarchy-text">
                  Triwulan {data.quarter} - {data.year}
                </span>
              </span>
            </div>
            <span className="unit-page-meta-right">
              Rekap pekerjaan melewati target triwulan (carry-over)
            </span>
          </div>
        </header>
      )}

      <div className="admin-kpis late-kpi-grid is-unit-strip">
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              Total Terlambat
            </span>
            <strong>{filteredEntries.length}</strong>
            <small>Sesuai filter periode</small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              Masih Tertunggak
            </span>
            <strong className="kpi-num-red">{stillOverdueCount}</strong>
            <small className="admin-kpi-note-red">
              Belum submit / capaian &lt; 100%
            </small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              Tuntas Terlambat
            </span>
            <strong className="kpi-num-amber">{completedLateCount}</strong>
            <small className="admin-kpi-note-amber">
              100% melewati target
            </small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              {showUnitScopeKpi ? "Unit Terdampak" : "Ketuntasan"}
            </span>
            <strong className="kpi-num-green">
              {showUnitScopeKpi ? affectedUnitsCount : `${lateResolutionRate}%`}
            </strong>
            <small className={!showUnitScopeKpi ? "kpi-note-green" : undefined}>
              {isAdminView
                ? `Dari ${reportingUnits.length} unit pelapor`
                : showUnitScopeKpi
                  ? `Dari ${leaderMonitoredTotal} unit pantauan`
                  : filteredEntries.length === 0
                    ? "Bebas tunggakan aktif"
                    : stillOverdueCount > 0
                      ? "Perlu percepatan"
                      : `${completedLateCount} dari ${filteredEntries.length} tuntas`}
            </small>
          </div>
        </article>
      </div>

      <section className="history-panel late-table-panel">
        <div className="history-toolbar">
          <div className="late-unit-toolbar">
            <div
              className="overdue-quarter-tabs"
              role="tablist"
              aria-label="Periode keterlambatan"
            >
              {(["Semua", "I", "II", "III", "IV"] as const).map((q) => {
                const count = quarterCounts[q] ?? 0
                return (
                  <button
                    key={q}
                    type="button"
                    role="tab"
                    aria-selected={overdueQuarter === q}
                    className={overdueQuarter === q ? "is-active" : ""}
                    onClick={() => setOverdueQuarter(q)}
                  >
                    {isAdminView ? (
                      <span>
                        {q === "Semua" ? `Semua (${count})` : `TW ${q} (${count})`}
                      </span>
                    ) : (
                      <>
                        <span>{q === "Semua" ? "Semua" : `Triwulan ${q}`}</span>
                        {count > 0 && <b>{count}</b>}
                      </>
                    )}
                  </button>
                )
              })}
            </div>
            <div className="late-unit-filters">
              <label className="late-unit-search" htmlFor="late-search-query">
                {!isAdminView && <Icon name="search" size={15} />}
                <input
                  id="late-search-query"
                  name="lateSearchQuery"
                  type="search"
                  aria-label={
                    isAdminView || (hasMonitoredUnits && scope !== "own")
                      ? "Cari program, unit, atau kendala"
                      : "Cari program atau kendala"
                  }
                  placeholder={
                    isAdminView || (hasMonitoredUnits && scope !== "own")
                      ? "Cari program, unit, kendala..."
                      : "Cari program atau kendala..."
                  }
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <select
                id="late-trigger-select"
                name="lateTriggerFilter"
                aria-label="Filter Pemicu Keterlambatan"
                value={triggerFilter}
                onChange={(e) => setTriggerFilter(e.target.value)}
              >
                <option value="Semua">Semua Pemicu</option>
                <option value="unsubmitted_period">
                  Belum Submit (Periode Ditutup)
                </option>
                <option value="incomplete_target">Capaian Target &lt; 100%</option>
              </select>
              <select
                id="late-status-select"
                name="lateStatusFilter"
                aria-label="Status Keterlambatan"
                value={lateStatusFilter}
                onChange={(e) => setLateStatusFilter(e.target.value)}
              >
                <option value="Semua">Semua Status</option>
                <option value="Terlambat">
                  Terlambat (Belum Submit / &lt;100%)
                </option>
                <option value="Pencapaian Terlambat">
                  Tuntas Terlambat (100%)
                </option>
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
                  {Object.entries(unitOptions).map(([parent, children]) => (
                    <optgroup key={parent} label={parent}>
                      <option value={parent}>
                        {parent}
                        {children.length ? " (Semua Subunit)" : ""}
                      </option>
                      {children.map((child) => (
                        <option key={child} value={child}>
                          {child}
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
                <th>{isAdminView ? "PERIODE" : "PERIODE TERTUNGGAK"}</th>
                <th>SASARAN STRATEGIS &amp; PROGRAM KERJA</th>
                <th>SASARAN KINERJA</th>
                <th>{isAdminView ? "CAPAIAN & SISA" : "CAPAIAN"}</th>
                <th>
                  {isAdminView ? "KENDALA & TINDAK LANJUT" : "KENDALA & RTL"}
                </th>
                <th>STATUS</th>
                <th>AKSI</th>
              </tr>
            </thead>
            <tbody>
              {filteredEntries.length === 0 ? (
                <tr className="late-empty-row">
                  <td
                    colSpan={showUnitCol ? 8 : 7}
                    className="late-empty-cell"
                  >
                    <div className="empty-history">
                      <span
                        className={
                          rawEntries.length === 0
                            ? "late-empty-check-circle"
                            : undefined
                        }
                        aria-hidden="true"
                      >
                        <Icon
                          name={rawEntries.length === 0 ? "check" : "search"}
                          size={rawEntries.length === 0 ? 18 : 25}
                        />
                      </span>
                      <strong>
                        {rawEntries.length === 0
                          ? hasMonitoredUnits && scope === "children"
                            ? `Tidak ada pekerjaan triwulan terlambat pada unit naungan untuk Tahun ${selectedYear}`
                            : hasMonitoredUnits && scope === "own"
                              ? `Tidak ada pekerjaan triwulan terlambat pada ${lockedOrg.subUnit} untuk Tahun ${selectedYear}`
                              : `Tidak ada pekerjaan triwulan terlambat pada Tahun ${selectedYear}`
                          : "Tidak ada item keterlambatan yang sesuai dengan filter"}
                      </strong>
                      <span>
                        {rawEntries.length === 0
                          ? "Seluruh sasaran kinerja yang telah berjalan berada dalam jadwal targetnya."
                          : "Ubah pilihan periode triwulan, status keterlambatan, atau kata kunci pencarian untuk melihat daftar lainnya."}
                      </span>
                      {rawEntries.length > 0 && (
                        <div className="history-empty-actions">
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => {
                              setOverdueQuarter("Semua")
                              setLateStatusFilter("Semua")
                              setTriggerFilter("Semua")
                              setUnitFilter("Semua")
                              setQuery("")
                            }}
                          >
                            Tampilkan Semua Riwayat Terlambat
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
                  return (
                    <tr key={entry.id}>
                      {showUnitCol && (
                        <td
                          className={
                            isAdminView ? "late-admin-unit-cell" : undefined
                          }
                        >
                          {isAdminView ? (
                            <strong>{entry.subUnit}</strong>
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
                                  <span>Unit Sendiri</span>
                                </>
                              )}
                            </div>
                          )}
                        </td>
                      )}
                      <td>
                        <span className="overdue-quarter-chip">
                          {isAdminView
                            ? `TW ${entry.targetQuarter}`
                            : `Triwulan ${entry.targetQuarter}`}
                        </span>
                      </td>
                      <td className="late-program-cell">
                        {goalCode ? (
                          <span className="cell-goal-code">{goalCode}</span>
                        ) : (
                          <small className="cell-goal-tag">
                            {entry.strategicGoal}
                          </small>
                        )}
                        <strong>{entry.program}</strong>
                      </td>
                      <td>
                        <span>{entry.target}</span>
                      </td>
                      <td>
                        {isAdminView ? (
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
                              <span>(Sisa {entry.remainingPercentage}%)</span>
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
                        <div className="late-kendala-stack">
                          <p>
                            <strong>Kendala:</strong> {entry.obstacle || "-"}
                          </p>
                          <p>
                            <strong>RTL:</strong> {entry.solution || "-"}
                          </p>
                        </div>
                      </td>
                      <td>
                        <div className="late-status-cell-stack">
                          <span
                            className={
                              entry.lateStatus === "Terlambat"
                                ? "late-badge is-overdue"
                                : "late-badge is-late-done"
                            }
                          >
                            {entry.lateStatus === "Terlambat"
                              ? entry.lateTrigger === "unsubmitted_period"
                                ? "Belum Submit"
                                : "Terlambat (<100%)"
                              : "Tuntas Terlambat"}
                          </span>
                          <small className="late-trigger-caption">
                            {entry.lateTrigger === "unsubmitted_period"
                              ? "Periode ditutup Admin"
                              : entry.lateStatus === "Terlambat"
                                ? "Target periode belum 100%"
                                : "Tuntas melewati periode target"}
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
                                disabled={
                                  !entry.latestRecordId || !onOpenDocument
                                }
                                title={
                                  entry.latestRecordId
                                    ? `Lihat dokumen ${entry.subUnit} (hanya lihat)`
                                    : "Belum ada dokumen triwulan terkirim"
                                }
                                aria-label={`Lihat dokumen ${entry.subUnit}`}
                                onClick={() => {
                                  if (entry.latestRecordId && onOpenDocument) {
                                    onOpenDocument(entry.latestRecordId)
                                  }
                                }}
                              >
                                <Icon name="eye" size={16} />
                              </button>
                            ) : (entry.lateStatus === "Terlambat" &&
                                onOpenTriwulan) ||
                              (entry.lateStatus !== "Terlambat" &&
                                entry.latestRecordId &&
                                onOpenDocument) ? (
                              <button
                                type="button"
                                className="late-unit-row-arrow"
                                title={
                                  entry.lateStatus === "Terlambat"
                                    ? "Tindak lanjuti di Laporan Triwulan"
                                    : "Lihat dokumen"
                                }
                                aria-label={`Buka ${entry.program}`}
                                onClick={() => {
                                  if (entry.lateStatus === "Terlambat") {
                                    onOpenTriwulan?.()
                                  } else if (entry.latestRecordId) {
                                    onOpenDocument?.(entry.latestRecordId)
                                  }
                                }}
                              >
                                <Icon name="arrow" size={15} />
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
                                  entry.latestRecordId
                                    ? "Lihat Dokumen"
                                    : "Belum ada dokumen triwulan terkirim"
                                }
                                aria-label={`Lihat dokumen ${entry.subUnit}`}
                                disabled={
                                  !entry.latestRecordId || !onOpenDocument
                                }
                                onClick={() => {
                                  if (entry.latestRecordId && onOpenDocument) {
                                    onOpenDocument(entry.latestRecordId)
                                  }
                                }}
                              >
                                <Icon name="eye" size={16} />
                              </button>
                              <button
                                type="button"
                                className="late-admin-icon-btn"
                                title={`Kirim Pengingat Khusus ke ${entry.subUnit}`}
                                aria-label={`Kirim pengingat khusus ke ${entry.subUnit}`}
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

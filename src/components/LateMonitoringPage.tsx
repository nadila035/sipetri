import { useMemo, useState } from "react"
import { useAuth } from "../AuthContext"
import { collectReportingYears, useReporting } from "../ReportingContext"
import type { NotifyFn, UserRole } from "../types"
import { getSessionLockedOrganization } from "../utils/auth"
import { formatBulanPelaksanaan } from "../utils/format"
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
import { unitOptions } from "../utils/organizations"
import { Icon } from "./Icon"
import { formatUnitHierarchyDisplay } from "./LockedUnitIdentityCard"
import { buildGoalCodeLookup, resolveGoalCode } from "./WorkflowHeroCard"

type LateMonitoringPageProps = {
  role: UserRole
  notify: NotifyFn
  onOpenTriwulan?: () => void
  onOpenDocument?: (recordId: string) => void
}

export function LateMonitoringPage({
  role,
  notify,
  onOpenTriwulan,
  onOpenDocument,
}: LateMonitoringPageProps) {
  const { data, setData, nowMs } = useReporting()
  const { session } = useAuth()
  const lockedOrg = getSessionLockedOrganization(session)

  const [selectedYear, setSelectedYear] = useState<string>(data.year)
  const [overdueQuarter, setOverdueQuarter] = useState<string>("Semua")
  const [lateStatusFilter, setLateStatusFilter] = useState<string>("Semua")
  const [unitFilter, setUnitFilter] = useState<string>("Semua")
  const [query, setQuery] = useState<string>("")

  const yearOptions = collectReportingYears(data)

  const rawEntries = useMemo(
    () =>
      collectLateTriwulanItems({
        records: data.records,
        periods: data.periods,
        year: selectedYear,
        activeQuarter: data.quarter,
        sessionSubUnit: role !== "admin" ? lockedOrg.subUnit : undefined,
        nowMs,
      }),
    [
      data.records,
      data.periods,
      selectedYear,
      data.quarter,
      role,
      lockedOrg.subUnit,
      nowMs,
    ],
  )

  const filteredEntries = useMemo(
    () =>
      filterLateMonitoringEntries(rawEntries, {
        overdueQuarter,
        lateStatus: lateStatusFilter,
        unitFilter: role === "admin" ? unitFilter : "Semua",
        query,
      }),
    [rawEntries, overdueQuarter, lateStatusFilter, role, unitFilter, query],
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

  return (
    <div
      className={`late-monitoring-page${!isAdminView ? " is-unit-view" : ""}`}
    >
      {!isAdminView && (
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
              {onOpenTriwulan && (
                <button
                  type="button"
                  className="primary-button"
                  onClick={onOpenTriwulan}
                >
                  <span>Kejar Progres di Laporan Triwulan</span>
                  <Icon name="arrow" size={15} />
                </button>
              )}
            </div>
          </div>
          <div className="unit-page-hero-meta">
            <div className="unit-page-meta-left">
              <span className="workflow-meta-item">
                <Icon name="lock" size={14} />
                <span>
                  Unit Pelapor: <strong>{primaryUnit}</strong>
                </span>
              </span>
              {hierarchySubtitle && (
                <span className="workflow-hierarchy-text">
                  {hierarchySubtitle}
                </span>
              )}
            </div>
            <span className="unit-page-meta-right">
              Pemantauan otomatis sisa target carry-over per periode triwulan
            </span>
          </div>
        </header>
      )}

      {isAdminView && (
        <section
          className="panel overdue-period-bar"
          aria-label="Filter periode triwulan tertunggak"
        >
          <div className="overdue-period-head">
            <div>
              <strong>Filter Periode Tertunggak</strong>
              <span>
                Pilih periode target awal program kerja (Triwulan I, II, III,
                atau IV) untuk memantau sisa target yang belum tuntas.
              </span>
            </div>
            <label className="overdue-year-select" htmlFor="late-filter-year">
              <span>Tahun</span>
              <select
                id="late-filter-year"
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

          <div
            className="overdue-quarter-tabs"
            role="tablist"
            aria-label="Periode keterlambatan"
          >
            {(["Semua", "I", "II", "III", "IV"] as const).map((q) => (
              <button
                key={q}
                type="button"
                role="tab"
                aria-selected={overdueQuarter === q}
                className={overdueQuarter === q ? "is-active" : ""}
                onClick={() => setOverdueQuarter(q)}
              >
                <span>{q === "Semua" ? "Semua" : `Triwulan ${q}`}</span>
                <b>{quarterCounts[q] ?? 0}</b>
              </button>
            ))}
          </div>
        </section>
      )}

      <div
        className={`admin-kpis late-kpi-grid${!isAdminView ? " is-unit-strip" : ""}`}
      >
        <article className="panel kpi-card admin-kpi-card">
          {isAdminView && (
            <span className="action-icon admin-kpi-icon admin-kpi-icon-blue">
              <Icon name="layers" size={18} />
            </span>
          )}
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              Total Terlambat
            </span>
            <strong>{filteredEntries.length}</strong>
            <small>Sesuai filter periode</small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          {isAdminView && (
            <span className="action-icon admin-kpi-icon admin-kpi-icon-red">
              <Icon name="alert" size={18} />
            </span>
          )}
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              Masih Tertunggak
            </span>
            <strong className={!isAdminView ? "kpi-num-red" : undefined}>
              {stillOverdueCount}
            </strong>
            <small className="admin-kpi-note-red">
              &lt;100% (Carry-Over)
            </small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          {isAdminView && (
            <span className="action-icon admin-kpi-icon admin-kpi-icon-amber">
              <Icon name="clock" size={18} />
            </span>
          )}
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              Tuntas Terlambat
            </span>
            <strong className={!isAdminView ? "kpi-num-amber" : undefined}>
              {completedLateCount}
            </strong>
            <small className="admin-kpi-note-amber">
              100% melewati target
            </small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          {isAdminView && (
            <span className="action-icon admin-kpi-icon admin-kpi-icon-green">
              <Icon name="grid" size={18} />
            </span>
          )}
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              {isAdminView ? "Unit Terdampak" : "Ketuntasan"}
            </span>
            <strong className={!isAdminView ? "kpi-num-green" : undefined}>
              {isAdminView ? affectedUnitsCount : `${lateResolutionRate}%`}
            </strong>
            <small className={!isAdminView ? "kpi-note-green" : undefined}>
              {isAdminView
                ? "Dari 42 unit pelapor"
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
          {!isAdminView ? (
            <div className="late-unit-toolbar">
              <div
                className="overdue-quarter-tabs"
                role="tablist"
                aria-label="Periode keterlambatan"
              >
                {(["Semua", "I", "II", "III", "IV"] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    role="tab"
                    aria-selected={overdueQuarter === q}
                    className={overdueQuarter === q ? "is-active" : ""}
                    onClick={() => setOverdueQuarter(q)}
                  >
                    <span>{q === "Semua" ? "Semua" : `Triwulan ${q}`}</span>
                    {(quarterCounts[q] ?? 0) > 0 && (
                      <b>{quarterCounts[q]}</b>
                    )}
                  </button>
                ))}
              </div>
              <div className="late-unit-filters">
                <label className="late-unit-search" htmlFor="late-search-query">
                  <Icon name="search" size={15} />
                  <input
                    id="late-search-query"
                    name="lateSearchQuery"
                    type="search"
                    aria-label="Cari program atau kendala"
                    placeholder="Cari program atau kendala..."
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <select
                  id="late-status-select"
                  name="lateStatusFilter"
                  aria-label="Status Keterlambatan"
                  value={lateStatusFilter}
                  onChange={(e) => setLateStatusFilter(e.target.value)}
                >
                  <option value="Semua">Semua Status</option>
                  <option value="Terlambat">Carry-Over (&lt;100%)</option>
                  <option value="Pencapaian Terlambat">
                    Tuntas Terlambat (100%)
                  </option>
                </select>
              </div>
            </div>
          ) : (
            <div className="history-filters late-toolbar-filters">
              <label htmlFor="late-search-query">
                <Icon name="search" size={16} />
                <input
                  id="late-search-query"
                  name="lateSearchQuery"
                  type="search"
                  aria-label="Cari program, sasaran, atau kendala"
                  placeholder="Ketik nama program, sasaran strategis, atau kendala..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <div className="late-toolbar-selects">
                <select
                  id="late-status-select"
                  name="lateStatusFilter"
                  aria-label="Status Keterlambatan"
                  value={lateStatusFilter}
                  onChange={(e) => setLateStatusFilter(e.target.value)}
                >
                  <option value="Semua">Semua Status Keterlambatan</option>
                  <option value="Terlambat">Masih Tertunggak (&lt;100%)</option>
                  <option value="Pencapaian Terlambat">
                    Pencapaian Terlambat (Selesai 100%)
                  </option>
                </select>
                <select
                  id="late-unit-select"
                  name="lateUnitFilter"
                  aria-label="Filter Unit Kerja"
                  value={unitFilter}
                  onChange={(e) => setUnitFilter(e.target.value)}
                >
                  <option value="Semua">Semua Unit (42 Unit)</option>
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
              </div>
            </div>
          )}
        </div>

        {filteredEntries.length === 0 ? (
          <>
            <div
              className={`late-table-head-bar${isAdminView ? " is-admin" : ""}`}
            >
              {isAdminView && <span>Unit Kerja</span>}
              <span>{isAdminView ? "Periode Tertunggak" : "PERIODE TERTUNGGAK"}</span>
              <span>
                {isAdminView
                  ? "Sasaran Strategis & Program Kerja"
                  : "SASARAN STRATEGIS & PROGRAM KERJA"}
              </span>
              <span>{isAdminView ? "Sasaran Kinerja" : "SASARAN KINERJA"}</span>
              <span>{isAdminView ? "Capaian & Sisa Target" : "CAPAIAN"}</span>
              <span>
                {isAdminView
                  ? "Kendala & Rencana Tindak Lanjut"
                  : "KENDALA & RTL"}
              </span>
              <span>{isAdminView ? "Status Catatan" : "STATUS"}</span>
              <span>{isAdminView ? "Aksi" : "AKSI"}</span>
            </div>
            <div className="empty-history">
              <span
                className={
                  !isAdminView && rawEntries.length === 0
                    ? "late-empty-check-circle"
                    : undefined
                }
                aria-hidden="true"
              >
                <Icon
                  name={rawEntries.length === 0 ? "check" : "search"}
                  size={!isAdminView && rawEntries.length === 0 ? 18 : 25}
                />
              </span>
              <strong>
                {rawEntries.length === 0
                  ? `Tidak ada pekerjaan triwulan terlambat pada Tahun ${selectedYear}`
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
                      setUnitFilter("Semua")
                      setQuery("")
                    }}
                  >
                    Tampilkan Semua Riwayat Terlambat
                  </button>
                </div>
              )}
            </div>
          </>
        ) : (
          <div
            className="admin-table-wrap late-table-wrap"
            data-lenis-prevent
          >
            <table>
              <thead>
                <tr>
                  {isAdminView && <th>Unit Kerja</th>}
                  <th>
                    {isAdminView ? "Periode Tertunggak" : "PERIODE TERTUNGGAK"}
                  </th>
                  <th>
                    {isAdminView
                      ? "Sasaran Strategis & Program Kerja"
                      : "SASARAN STRATEGIS & PROGRAM KERJA"}
                  </th>
                  <th>{isAdminView ? "Sasaran Kinerja" : "SASARAN KINERJA"}</th>
                  <th>
                    {isAdminView ? "Capaian & Sisa Target" : "CAPAIAN"}
                  </th>
                  <th>
                    {isAdminView
                      ? "Kendala & Rencana Tindak Lanjut"
                      : "KENDALA & RTL"}
                  </th>
                  <th>{isAdminView ? "Status Catatan" : "STATUS"}</th>
                  <th>{isAdminView ? "Aksi" : "AKSI"}</th>
                </tr>
              </thead>
              <tbody>
                {filteredEntries.map((entry) => {
                  const goalCode = resolveGoalCode(
                    goalCodeMap,
                    undefined,
                    entry.strategicGoal,
                  )
                  return (
                    <tr key={entry.id}>
                      {isAdminView && (
                        <td>
                          <strong>{entry.subUnit}</strong>
                          {entry.parentUnit !== entry.subUnit && (
                            <small className="admin-unit-parent">
                              {entry.parentUnit}
                            </small>
                          )}
                        </td>
                      )}
                      <td>
                        <span className="overdue-quarter-chip">
                          {isAdminView
                            ? `Tertunggak TW ${entry.targetQuarter}`
                            : `Triwulan ${entry.targetQuarter}`}
                        </span>
                        {isAdminView && (
                          <small className="cell-sub-meta">
                            {formatBulanPelaksanaan(
                              entry.monthStart,
                              entry.monthEnd,
                            )}
                          </small>
                        )}
                      </td>
                      <td>
                        {!isAdminView && goalCode ? (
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
                        <strong
                          className={
                            entry.percentage >= 100
                              ? "pct-pill is-full"
                              : isAdminView
                                ? "pct-pill is-partial"
                                : "pct-pill is-progress"
                          }
                        >
                          {entry.percentage}%
                        </strong>
                        {isAdminView && (
                          <small className="cell-sub-meta">
                            {entry.remainingPercentage > 0
                              ? `Sisa target: ${entry.remainingPercentage}%`
                              : `Tuntas di TW ${entry.completedInQuarter ?? entry.latestReportedQuarter}`}
                          </small>
                        )}
                      </td>
                      <td>
                        {!isAdminView ? (
                          <div className="late-kendala-stack">
                            <p>
                              <strong>Kendala:</strong>{" "}
                              {entry.obstacle || "-"}
                            </p>
                            <p>
                              <strong>RTL:</strong> {entry.solution || "-"}
                            </p>
                          </div>
                        ) : (
                          <>
                            <span>{entry.obstacle || "-"}</span>
                            {entry.solution && (
                              <small className="cell-sub-meta">
                                Rencana: {entry.solution}
                              </small>
                            )}
                          </>
                        )}
                      </td>
                      <td>
                        <span
                          className={
                            entry.lateStatus === "Terlambat"
                              ? "late-badge is-overdue"
                              : "late-badge is-late-done"
                          }
                        >
                          {!isAdminView
                            ? entry.lateStatus === "Terlambat"
                              ? "Carry-Over"
                              : "Tuntas Terlambat"
                            : entry.lateStatus}
                        </span>
                      </td>
                      <td>
                        <div className="history-actions">
                          {!isAdminView ? (
                            onOpenTriwulan ||
                            (entry.latestRecordId && onOpenDocument) ? (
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
                                  if (
                                    entry.lateStatus === "Terlambat" &&
                                    onOpenTriwulan
                                  ) {
                                    onOpenTriwulan()
                                  } else if (
                                    entry.latestRecordId &&
                                    onOpenDocument
                                  ) {
                                    onOpenDocument(entry.latestRecordId)
                                  } else {
                                    onOpenTriwulan?.()
                                  }
                                }}
                              >
                                <Icon name="arrow" size={15} />
                              </button>
                            ) : (
                              <span className="cell-sub-meta">-</span>
                            )
                          ) : (
                            <>
                              {entry.latestRecordId && onOpenDocument && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenDocument(entry.latestRecordId!)
                                  }
                                >
                                  Lihat Dokumen
                                </button>
                              )}
                              {entry.lateStatus === "Terlambat" && (
                                <button
                                  type="button"
                                  className="admin-action-primary"
                                  onClick={() => handleSendQuickReminder(entry)}
                                >
                                  Ingatkan Unit
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

export default LateMonitoringPage

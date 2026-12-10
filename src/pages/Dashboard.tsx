import { useMemo, useState } from "react"
import { Icon } from "../components/Icon"
import {
  formatStatusLabel,
  getDeadlineCardModel,
  getPeriodState,
} from "../utils/workflow"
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
} from "../utils/organizations"
import {
  buildLeaderMonitorRows,
  filterLeaderMonitorRows,
  type LeaderMonitorStatusFilter,
} from "../utils/leaderMonitor"
import { collectLateTriwulanItems } from "../utils/lateMonitoring"
import { useAuth } from "../AuthContext"
import { useReporting } from "../ReportingContext"
import "../dashboard.css"

type DashboardProps = {
  onSelectMenu: (label: string) => void
  onOpenRevisions: () => void
  onOpenDocument?: (recordId: string) => void
}

export function Dashboard({
  onSelectMenu,
  onOpenRevisions,
  onOpenDocument,
}: DashboardProps) {
  const { data, nowMs } = useReporting()
  const { session } = useAuth()
  const isPimpinan = session?.role === "pimpinan"
  const lockedOrg = getSessionLockedOrganization(session)
  const unitRecords = filterRecordsForSession(data.records, session)
  const monitoredSubUnits = session?.monitoredSubUnits ?? []
  const monitoredChildRecords = isPimpinan
    ? filterVisibleRecordsForSession(data.records, session).filter((record) =>
      recordBelongsToMonitoredChild(record, session),
    )
    : []
  const { year, quarter } = data
  const [monitorQuery, setMonitorQuery] = useState("")
  const [monitorStatusFilter, setMonitorStatusFilter] =
    useState<LeaderMonitorStatusFilter>("Semua")
  const [monitorGroupFilter, setMonitorGroupFilter] = useState("Semua")

  const canonicalOwnSubUnit =
    getOrganizationNode(lockedOrg.subUnit)?.id ?? lockedOrg.subUnit
  const monitoredGroups = useMemo(
    () =>
      isPimpinan && monitoredSubUnits.length > 0
        ? getGroupedMonitoredUnitOptions(
          canonicalOwnSubUnit,
          monitoredSubUnits,
        )
        : [],
    [isPimpinan, canonicalOwnSubUnit, monitoredSubUnits],
  )
  const monitoredRows = useMemo(
    () =>
      isPimpinan && monitoredSubUnits.length > 0
        ? buildLeaderMonitorRows({
          monitoredSubUnits,
          monitoredChildRecords,
          year,
          quarter,
          ownerSubUnit: canonicalOwnSubUnit,
        })
        : [],
    [
      isPimpinan,
      monitoredSubUnits,
      monitoredChildRecords,
      year,
      quarter,
      canonicalOwnSubUnit,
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
        (r) => r.type === "Sasaran Kinerja" && r.period === `Tahun ${year}`,
      )
      .map((r) => (r.subUnit || r.unit).toLowerCase()),
  ).size
  const childQuarterSubmittedUnits = new Set(
    monitoredChildRecords
      .filter(
        (r) =>
          r.type === "Laporan Triwulan" &&
          r.period === `Triwulan ${quarter} · ${year}`,
      )
      .map((r) => (r.subUnit || r.unit).toLowerCase()),
  ).size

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
    activeQuarter: quarter,
    sessionSubUnit: lockedOrg.subUnit,
    nowMs,
  })
  const overduePendingCount = lateItems.filter(
    (item) => item.lateStatus === "Terlambat",
  ).length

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

  const activeQuarterSubmitted = unitRecords.find(
    (record) =>
      record.type === "Laporan Triwulan" &&
      record.period === `Triwulan ${quarter} · ${year}` &&
      record.status !== "Draf",
  )

  const activeAchievement = useMemo(
    () =>
      computeUnitQuarterAchievement({
        records: data.records,
        year,
        quarter,
        unitCode: lockedOrg.subUnit,
        strategicGoals: data.strategicGoals ?? [],
      }),
    [data.records, year, quarter, lockedOrg.subUnit, data.strategicGoals],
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
        }),
    [
      latestOpenedQuarter,
      quarter,
      activeAchievement,
      data.records,
      year,
      lockedOrg.subUnit,
      data.strategicGoals,
    ],
  )

  const activeQuarterTotalRows = activeAchievement.totalSasaran
  const activeQuarterFilledRows = activeAchievement.filledSasaran

  const annualRkaStatusLabel =
    prereq.status === "approved"
      ? "Status RKA: Sudah Sesuai"
      : prereq.status === "waiting"
        ? "Status RKA: Menunggu Verifikasi"
        : prereq.status === "revision"
          ? "Status RKA: Perlu Revisi"
          : prereq.status === "incomplete"
            ? "Status RKA: Belum Lengkap"
            : annualDraftRecord
              ? "Status RKA: Draf Tersimpan"
              : "Status RKA: Belum Diajukan"

  const approvedDocCount = unitRecords.filter(
    (r) => r.status === "Disetujui",
  ).length
  const draftDocCount = unitRecords.filter((r) => r.status === "Draf").length

  const documents = [
    {
      title: "Sasaran Kinerja",
      status:
        prereq.approvedRecord?.status ??
        (isAnnualSubmittedLocked
          ? (annualRecord?.status ?? "Menunggu")
          : annualDraftRecord
            ? "Draf / Aktif"
            : (annualRecord?.status ?? "Belum Dimulai")),
    },
    ...quarters.map((q) => {
      const submitted = unitRecords.find(
        (record) =>
          record.type === "Laporan Triwulan" &&
          record.period === `Triwulan ${q} · ${year}` &&
          record.status !== "Draf",
      )
      const hasDraft = unitRecords.some(
        (record) =>
          record.type === "Laporan Triwulan" &&
          record.period === `Triwulan ${q} · ${year}` &&
          record.status === "Draf",
      )
      const isQuarterLocked =
        submitted?.status === "Disetujui" || submitted?.status === "Menunggu"
      return {
        title: `Triwulan ${q}`,
        status: isQuarterLocked
          ? submitted!.status
          : hasDraft || (q === quarter && prereq.canAccessTriwulan)
            ? hasDraft
              ? "Draf / Aktif"
              : submitted?.status ?? "Siap Diisi"
            : (submitted?.status ??
              (prereq.canAccessTriwulan ? "Siap Diisi" : "Terkunci")),
      }
    }),
  ]

  const period = data.periods[`${year}-${quarter}`]
  const periodState = getPeriodState(period, nowMs)
  const deadlineCard = getDeadlineCardModel(period, nowMs)

  const welcomeStatusNote = !prereq.canAccessTriwulan
    ? prereq.status === "waiting"
      ? `Sasaran Kinerja Tahun ${year} unit ${lockedOrg.unitLabel} sedang menunggu verifikasi Admin PRP. Modul Laporan Triwulan akan terbuka otomatis setelah berstatus Sudah Sesuai.`
      : prereq.status === "revision"
        ? `Sasaran Kinerja Tahun ${year} memerlukan perbaikan revisi. Tuntaskan revisi agar Laporan Triwulan dapat dibuka otomatis.`
        : prereq.status === "incomplete"
          ? `Sasaran Kinerja Tahun ${year} belum melengkapi pemilihan Sasaran Strategis dan Program Kerja. Lengkapi dokumen agar Laporan Triwulan terbuka.`
          : `Langkah wajib tahap pertama: susun dan kirim Sasaran Kinerja Tahun ${year} untuk unit ${lockedOrg.unitLabel}. Setelah berstatus Sudah Sesuai dari Admin PRP, data sasaran otomatis masuk ke Laporan Triwulan.`
    : periodState.status === "upcoming"
      ? "Pengisian baru belum dimulai. Gunakan Riwayat untuk melihat dokumen sebelumnya."
      : periodState.status === "expired"
        ? "Tenggat pengiriman baru berakhir. Draf dan revisi tetap dapat dibuka."
        : periodState.status === "closed" ||
          periodState.status === "unscheduled"
          ? "Pengiriman baru sedang ditutup oleh Admin PRP."
          : periodState.status === "invalid"
            ? "Rentang tanggal periode belum valid. Hubungi Admin PRP."
            : `Sasaran Kinerja ${year} telah berstatus Sudah Sesuai. Data program kerja siap dilaporkan pada Triwulan ${quarter}.`

  const revisionRecords = unitRecords.filter(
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
      <section className="welcome">
        <div className="welcome-copy">
          <div className="welcome-meta-line">
            <span>
              {isPimpinan
                ? `Pimpinan · ${lockedOrg.subUnit || lockedOrg.unitLabel}`
                : `${lockedOrg.unit} · ${lockedOrg.subUnit || lockedOrg.unitLabel}`}
            </span>
            <span className="welcome-meta-divider" aria-hidden="true">
              •
            </span>
            <span>
              Periode Aktif: Triwulan {quarter} {year}
            </span>
          </div>
          <div className="welcome-title">
            Selamat datang, {session?.displayName ?? "Unit Kerja"}
          </div>
          <p>{welcomeStatusNote}</p>
          <div className="welcome-cta-row">
            <button
              type="button"
              className="welcome-primary-cta"
              onClick={handlePrimaryCta}
            >
              {primaryCtaLabel} <Icon name="arrow" size={17} />
            </button>
            <button
              type="button"
              className="welcome-secondary-cta"
              onClick={() =>
                onSelectMenu(
                  prereq.canAccessTriwulan ? "Isi Sasaran Kinerja" : "Riwayat",
                )
              }
            >
              {prereq.canAccessTriwulan
                ? "Kelola Sasaran Kinerja"
                : "Lihat Riwayat Dokumen"}
            </button>
          </div>
        </div>
        <div className="deadline-card">
          <div className="deadline-top">
            <span className="deadline-icon">
              <Icon name="clock" />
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
        <div className="welcome-pattern" />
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
            Rata-rata {activeAchievement.totalSasaran} sasaran ·{" "}
            {activeAchievement.completedSasaran} tuntas 100%
          </small>
        </article>

        <article className="panel kpi-card unit-kpi-card">
          <div className="unit-kpi-head">
            <span className="kpi-label">Pekerjaan Tertunggak</span>
            <span
              className={`action-icon ${overduePendingCount === 0 ? "teal" : "amber"}`}
            >
              <Icon
                name={overduePendingCount === 0 ? "check" : "alert"}
                size={16}
              />
            </span>
          </div>
          <strong>{overduePendingCount}</strong>
          <small
            className={
              overduePendingCount === 0 ? "kpi-note-approved" : "kpi-note-late"
            }
          >
            {overduePendingCount === 0
              ? "Bebas keterlambatan aktif"
              : `${overduePendingCount} item perlu tindak lanjut`}
          </small>
        </article>

        <article className="panel kpi-card unit-kpi-card">
          <div className="unit-kpi-head">
            <span className="kpi-label">Arsip Dokumen</span>
            <span className="action-icon amber">
              <Icon name="history" size={16} />
            </span>
          </div>
          <strong>{unitRecords.length}</strong>
          <small>
            {approvedDocCount} sudah sesuai · {draftDocCount} draf
          </small>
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
                  document.status === "Terkunci"
                  ? "is-not-started"
                  : document.status === "Revisi"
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
                  onClick={() =>
                    onSelectMenu(
                      isAnnual ? "Isi Sasaran Kinerja" : "Isi Laporan Triwulan",
                    )
                  }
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
                      {formatStatusLabel(document.status)}
                    </span>
                  </div>
                  <strong className="unit-step-card-title">
                    {document.title}
                  </strong>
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
              <p>
                Diagram batang capaian riil (%) per program kerja{" "}
                {lockedOrg.subUnit || lockedOrg.unitLabel}.
              </p>
            </div>
            <div className="chart-legend is-capaian-legend">
              <span>
                <i className="reported-key" />
                Berjalan (&lt;100%)
              </span>
              <span>
                <i className="completed-key" />
                Tuntas 100%
              </span>
            </div>
          </div>

          <div className="realization-content is-ss-bar-layout">
            <div
              className="quarter-chart ss-bar-chart"
              role="img"
              aria-label={
                annualDynamicAchievement.bars.length > 0
                  ? annualDynamicAchievement.bars
                    .map(
                      (bar) =>
                        `${bar.xLabel} (${bar.programName}): ${formatCapaianPercent(bar.percentage)}`,
                    )
                    .join("; ")
                  : "Belum ada data capaian program kerja"
              }
            >
              {annualDynamicAchievement.bars.length > 0 ? (
                (() => {
                  const barCount = annualDynamicAchievement.bars.length
                  const densityClass =
                    barCount > 10
                      ? " is-dense"
                      : barCount > 5
                        ? " is-compact"
                        : ""
                  return (
                    <div className="ss-chart-scroll" data-lenis-prevent>
                      <div className={`ss-chart-stage${densityClass}`}>
                        <div className="ss-chart-gridlines" aria-hidden="true">
                          <div className="ss-grid-tick is-top">
                            <span>100%</span>
                            <i />
                          </div>
                          <div className="ss-grid-tick is-mid">
                            <span>50%</span>
                            <i />
                          </div>
                          <div className="ss-grid-tick is-base">
                            <span>0%</span>
                            <i />
                          </div>
                        </div>
                        <div className="ss-bar-columns">
                          {annualDynamicAchievement.bars.map((bar) => {
                            const clampedPct = Math.min(
                              100,
                              Math.max(0, bar.percentage),
                            )
                            const isFull = clampedPct >= 100
                            const isZero = clampedPct === 0
                            const barHeight =
                              clampedPct > 0
                                ? Math.max(
                                  6,
                                  Math.round((clampedPct / 100) * 148),
                                )
                                : 3
                            return (
                              <div
                                className="ss-bar-column"
                                key={bar.key}
                                title={`${bar.xLabel} · ${bar.programName} (${bar.strategicGoal}) : ${formatCapaianPercent(bar.percentage)}`}
                              >
                                <div className="ss-bar-slot">
                                  <div className="ss-bar-track">
                                    <div
                                      className={`ss-bar-fill${isFull ? " is-full" : ""}${isZero ? " is-zero" : ""}`}
                                      style={{ height: `${barHeight}px` }}
                                    >
                                      <b
                                        className={
                                          isFull
                                            ? "is-full"
                                            : isZero
                                              ? "is-zero"
                                              : undefined
                                        }
                                      >
                                        {formatCapaianPercent(bar.percentage)}
                                      </b>
                                    </div>
                                  </div>
                                </div>
                                <span className="ss-bar-x-label">
                                  {bar.xLabel}
                                </span>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  )
                })()
              ) : (
                <p className="chart-note is-boxed">
                  Belum ada program kerja Sasaran Kinerja berstatus Sudah Sesuai
                  untuk {lockedOrg.subUnit || lockedOrg.unitLabel} pada tahun{" "}
                  {year}.
                </p>
              )}
            </div>

            {(() => {
              const clampedAnnual = Math.min(
                100,
                Math.max(0, annualDynamicAchievement.capaianPercent),
              )
              const isAnnualFull = clampedAnnual >= 100
              const isAnnualZero = clampedAnnual === 0
              const ringRadius = 50
              const ringCircumference = 2 * Math.PI * ringRadius
              const ringOffset =
                ringCircumference * (1 - clampedAnnual / 100)
              return (
                <div className="annual-realization is-donut-card">
                  <div
                    className="annual-donut-visual"
                    role="img"
                    aria-label={`Realisasi Tahunan Triwulan ${latestOpenedQuarter} ${year}: ${formatCapaianPercent(annualDynamicAchievement.capaianPercent)}, ${annualDynamicAchievement.completedSasaran} dari ${annualDynamicAchievement.totalSasaran} sasaran tuntas`}
                  >
                    <svg
                      className="annual-donut-svg"
                      viewBox="0 0 120 120"
                      aria-hidden="true"
                    >
                      <circle
                        className="annual-donut-track"
                        cx="60"
                        cy="60"
                        r={ringRadius}
                      />
                      <circle
                        className={`annual-donut-arc${isAnnualFull ? " is-full" : ""}${isAnnualZero ? " is-zero" : ""}`}
                        cx="60"
                        cy="60"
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
                    </div>
                  </div>
                  <div className="annual-donut-caption">
                    <span className="annual-pure-kicker">
                      Realisasi Tahunan
                    </span>
                    <span className="annual-pure-meta">
                      {annualDynamicAchievement.completedSasaran} dari{" "}
                      {annualDynamicAchievement.totalSasaran} sasaran tuntas
                    </span>
                    <small className="annual-pure-sub">
                      Hasil TW {latestOpenedQuarter} · {year}
                      {annualDynamicAchievement.bars.length > 0
                        ? ` · ${annualDynamicAchievement.bars.length} program`
                        : ""}
                    </small>
                  </div>
                </div>
              )
            })()}
          </div>

          {annualDynamicAchievement.bars.length > 0 && (
            <ul
              className="ss-bar-caption-list"
              aria-label="Keterangan kode Sasaran Strategis dan Program Kerja"
              data-lenis-prevent
            >
              {annualDynamicAchievement.bars.map((bar) => (
                <li
                  key={`cap-${bar.key}`}
                  title={`${bar.xLabel} · ${bar.programName} (${bar.strategicGoal})`}
                >
                  <code>{bar.xLabel}</code>
                  <span>{bar.programName}</span>
                  <b className={bar.percentage >= 100 ? "is-full" : undefined}>
                    {formatCapaianPercent(bar.percentage)}
                  </b>
                </li>
              ))}
            </ul>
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
                      ? "Sasaran Kinerja telah dikirim dan menunggu persetujuan Admin PRP."
                      : "Tambahkan program kerja dan sasaran tahunan agar Laporan Triwulan terbuka."
                    : activeQuarterSubmitted &&
                      (activeQuarterSubmitted.status === "Menunggu" ||
                        activeQuarterSubmitted.status === "Disetujui")
                      ? `Laporan Triwulan ${quarter} berstatus ${formatStatusLabel(activeQuarterSubmitted.status)}.`
                      : `Masih terdapat ${Math.max(0, activeQuarterTotalRows - activeQuarterFilledRows)} baris program yang belum diisi progresnya.`}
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
              {unitRecords
                .filter((record) => record.status !== "Draf")
                .slice(0, 4)
                .map((record) => (
                  <div className="activity-item" key={record.id}>
                    <span
                      className={`activity-icon ${record.status === "Disetujui" ? "teal" : "blue"
                        }`}
                    >
                      <Icon
                        name={
                          record.status === "Disetujui" ? "check" : "history"
                        }
                        size={15}
                      />
                    </span>
                    <div>
                      <strong>{record.title}</strong>
                      <p>
                        {formatStatusLabel(record.status)} · {record.sentAt}
                      </p>
                    </div>
                  </div>
                ))}
              {!unitRecords.some((record) => record.status !== "Draf") && (
                <div className="dashboard-empty-activity">
                  <p>
                    Belum ada dokumen terkirim untuk unit {lockedOrg.unitLabel}.
                    Mulai dari menu Isi Sasaran Kinerja untuk membuka siklus
                    pelaporan tahunan.
                  </p>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {isPimpinan && monitoredSubUnits.length > 0 && (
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
                Ringkasan progres pelaporan {monitoredSubUnits.length} unit di
                bawah naungan {session?.subUnit}.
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

          <div className="leader-monitor-stats is-unified-strip">
            <div>
              <span>Unit Naungan Dipantau</span>
              <strong>{monitoredSubUnits.length}</strong>
            </div>
            <div>
              <span>Sasaran Kinerja {year} Terkirim</span>
              <div className="leader-stat-progress-row">
                <strong className="is-fraction">
                  <b className="fraction-accent">{childAnnualSubmittedUnits}</b>
                  <span className="fraction-muted">
                    /{monitoredSubUnits.length}
                  </span>
                </strong>
                <span className="leader-stat-track" aria-hidden="true">
                  <i
                    style={{
                      width: `${Math.round((childAnnualSubmittedUnits / Math.max(1, monitoredSubUnits.length)) * 100)}%`,
                    }}
                  />
                </span>
              </div>
            </div>
            <div>
              <span>Triwulan {quarter} · {year} Terkirim</span>
              <strong className="is-fraction">
                {childQuarterSubmittedUnits}
                <span className="fraction-muted">
                  /{monitoredSubUnits.length}
                </span>
              </strong>
            </div>
            <div>
              <span>Total Dokumen Terarsip</span>
              <strong>{monitoredChildRecords.length}</strong>
            </div>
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
                <option value="approved">Sasaran Sudah Sesuai</option>
                <option value="quarter-missing">
                  Triwulan {quarter} Belum Dikirim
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
                  <th>SASARAN KINERJA {year}</th>
                  <th>LAPORAN TRIWULAN {quarter}</th>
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
      )}
    </>
  )
}
export default Dashboard

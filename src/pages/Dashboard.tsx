import { Icon } from "../components/Icon"
import { getDeadlineCardModel, getPeriodState } from "../utils/workflow"
import { extractDashboardAnnualMetrics } from "../utils/drafts"
import {
  filterRecordsForSession,
  filterVisibleRecordsForSession,
  getSessionLockedOrganization,
  recordBelongsToMonitoredChild,
} from "../utils/auth"
import { getUnitAnnualPrerequisiteState } from "../utils/annualSources"
import { collectLateTriwulanItems } from "../utils/lateMonitoring"
import { useAuth } from "../AuthContext"
import { useReporting } from "../ReportingContext"
import "../dashboard.css"
import type { ActionCardItem } from "../types"

type DashboardProps = {
  onSelectMenu: (label: string) => void
  onOpenRevisions: () => void
}

export function Dashboard({ onSelectMenu, onOpenRevisions }: DashboardProps) {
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
  const hasAnyApprovedAnnual = unitRecords.some(
    (r) => r.type === "Sasaran Kinerja" && r.status === "Disetujui",
  )
  const triwulanUnlocked = prereq.canAccessTriwulan || hasAnyApprovedAnnual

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

  const actions: (ActionCardItem & {
    locked?: boolean
    targetMenu: string
  })[] = [
      {
        title: "Isi Sasaran Kinerja",
        description:
          prereq.status === "approved"
            ? `Sasaran Kinerja ${year} telah disetujui (ACC) Admin PRP.`
            : "Tahap 1 wajib: susun rencana kerja & sasaran tahunan unit.",
        icon: "target",
        tone: "teal",
        targetMenu: "Isi Sasaran Kinerja",
      },
      {
        title: "Isi Laporan Triwulan",
        description: triwulanUnlocked
          ? "Tahap 2: isi progres realisasi akumulatif, kendala, & evidence."
          : `Terkunci otomatis hingga Sasaran Kinerja Tahun ${year} disetujui (ACC).`,
        icon: triwulanUnlocked ? "report" : "lock",
        tone: "blue",
        locked: !triwulanUnlocked,
        targetMenu: "Isi Laporan Triwulan",
      },
      {
        title: "Monitoring Keterlambatan",
        description:
          overduePendingCount > 0
            ? `${overduePendingCount} sasaran triwulan sebelumnya masih tertunggak (<100%).`
            : "Pantau carry-over dan riwayat keterlambatan per periode triwulan.",
        icon: "clock",
        tone: "amber",
        targetMenu: "Monitoring Keterlambatan",
      },
      {
        title: "Riwayat Dokumen",
        description: "Pantau status verifikasi, perbaiki revisi, dan unduh arsip.",
        icon: "history",
        tone: "violet",
        targetMenu: "Riwayat",
      },
    ]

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
  const documents = [
    {
      title: "Sasaran Kinerja Tahunan",
      status:
        prereq.approvedRecord?.status ??
        (annualDraftRecord
          ? "Draf / Sedang Diisi"
          : (annualRecord?.status ?? "Belum Dimulai")),
    },
    ...quarters.map((q) => {
      const hasDraft = unitRecords.some(
        (record) =>
          record.type === "Laporan Triwulan" &&
          record.period === `Triwulan ${q} · ${year}` &&
          record.status === "Draf",
      )
      const submitted = unitRecords.find(
        (record) =>
          record.type === "Laporan Triwulan" &&
          record.period === `Triwulan ${q} · ${year}` &&
          record.status !== "Draf",
      )
      return {
        title: `Laporan Triwulan ${q}`,
        status: hasDraft
          ? "Draf / Sedang Diisi"
          : (submitted?.status ??
            (prereq.canAccessTriwulan ? "Siap Diisi" : "Terkunci Prasyarat")),
      }
    }),
  ]

  const chart = quarters.map((q, index) => {
    const start = `${year}-${String(index * 3 + 1).padStart(2, "0")}`
    const end = `${year}-${String(index * 3 + 3).padStart(2, "0")}`
    const planned = currentPrograms.filter(({ sasaranList }) =>
      sasaranList.some((target) => {
        const startTarget = target.bulan_mulai
        const endTarget = target.bulan_selesai || target.bulan_mulai
        return startTarget <= end && endTarget >= start
      }),
    )
    const reported = new Set(
      unitRecords
        .filter(
          (record) =>
            record.type === "Laporan Triwulan" &&
            record.period === `Triwulan ${q} · ${year}` &&
            ["Disetujui", "Menunggu", "Revisi"].includes(record.status),
        )
        .flatMap((record) =>
          record.items
            .filter((item) => item.label === "Program Kerja")
            .map((item) => item.value.trim().toLowerCase())
            .filter(Boolean),
        ),
    )
    return { quarter: q, target: planned.length, reported: reported.size }
  })
  const totalTarget = chart.reduce((total, item) => total + item.target, 0)
  const totalReported = chart.reduce((total, item) => total + item.reported, 0)
  const percentage = totalTarget
    ? Math.round((totalReported / totalTarget) * 100)
    : 0
  const maximum = Math.max(
    1,
    ...chart.flatMap((item) => [item.target, item.reported]),
  )
  const period = data.periods[`${year}-${quarter}`]
  const periodState = getPeriodState(period, nowMs)
  const deadlineCard = getDeadlineCardModel(period, nowMs)

  const welcomeStatusNote = !prereq.canAccessTriwulan
    ? prereq.status === "waiting"
      ? `Sasaran Kinerja Tahun ${year} unit ${lockedOrg.unitLabel} sedang menunggu persetujuan (ACC) Admin PRP. Modul Laporan Triwulan akan terbuka dan terisi otomatis segera setelah disetujui.`
      : prereq.status === "revision"
        ? `Sasaran Kinerja Tahun ${year} memerlukan perbaikan revisi. Tuntaskan revisi agar Laporan Triwulan dapat dibuka otomatis.`
        : `Langkah wajib tahap pertama: susun dan kirim Sasaran Kinerja Tahun ${year} untuk unit ${lockedOrg.unitLabel}. Setelah disetujui Admin PRP, data sasaran otomatis masuk ke Laporan Triwulan.`
    : periodState.status === "upcoming"
      ? "Pengisian baru belum dimulai. Gunakan Riwayat untuk melihat dokumen sebelumnya."
      : periodState.status === "expired"
        ? "Tenggat pengiriman baru berakhir. Draf dan revisi tetap dapat dibuka."
        : periodState.status === "closed" ||
          periodState.status === "unscheduled"
          ? "Pengiriman baru sedang ditutup oleh Admin PRP."
          : periodState.status === "invalid"
            ? "Rentang tanggal periode belum valid. Hubungi Admin PRP."
            : `Sasaran Kinerja ${year} telah disetujui (ACC). Data program kerja otomatis siap dilaporkan pada Triwulan ${quarter}.`

  const revisionRecords = unitRecords.filter(
    (record) => record.status === "Revisi",
  )
  const revisionCount = revisionRecords.length
  const firstRevision = revisionRecords[0]
  const firstRevisionNotesCount = firstRevision
    ? firstRevision.items.filter(
      (item) => item.needsRevision || item.note?.trim(),
    ).length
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
                : lockedOrg.unitLabel}
            </span>
            <span className="welcome-meta-divider" aria-hidden="true">
              ·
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

      <section className="section">
        <div className="section-heading">
          <div>
            <div className="section-title">Alur Kerja & Akses Cepat</div>
            <p>
              Urutan hierarkis: input Sasaran Kinerja terlebih dahulu, lalu
              monitoring Laporan Triwulan terbuka otomatis pasca ACC Admin PRP.
            </p>
          </div>
        </div>
        <div className="action-grid">
          {actions.map((action) => (
            <button
              type="button"
              disabled={action.locked}
              className={`action-card${action.locked ? " is-locked-card" : ""}`}
              key={action.title}
              onClick={() => {
                if (action.locked) return
                onSelectMenu(action.targetMenu)
              }}
            >
              <div className="action-card-top">
                <span className={`action-icon ${action.tone}`}>
                  <Icon name={action.icon} size={22} />
                </span>
                <span className="action-arrow">
                  <Icon name={action.locked ? "lock" : "arrow"} size={18} />
                </span>
              </div>
              <span className="action-copy">
                <strong>{action.title}</strong>
                <span>{action.description}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      <div className="dashboard-grid">
        <section className="panel progress-panel">
          <div className="panel-heading">
            <div>
              <div className="section-title">Alur & Status Dokumen {year}</div>
              <p>Klik tahapan di bawah untuk langsung membuka formulir terkait.</p>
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
              {triwulanUnlocked ? "Isi laporan" : "Isi sasaran"}{" "}
              <Icon name="arrow" size={15} />
            </button>
          </div>
          <ol
            className="document-timeline"
            aria-label={`Status dokumen tahun ${year}`}
          >
            {documents.map((document, index) => {
              const isAnnual = index === 0
              const stepDisabled = !isAnnual && !triwulanUnlocked
              return (
                <li key={document.title}>
                  <button
                    type="button"
                    className="timeline-row-btn"
                    disabled={stepDisabled}
                    onClick={() =>
                      onSelectMenu(
                        isAnnual
                          ? "Isi Sasaran Kinerja"
                          : "Isi Laporan Triwulan",
                      )
                    }
                  >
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
                    <span className="document-title">{document.title}</span>
                    <span
                      className={`document-badge ${document.status === "Disetujui"
                        ? "approved"
                        : document.status === "Belum Dimulai" ||
                          document.status === "Terkunci Prasyarat"
                          ? "not-started"
                          : document.status === "Revisi"
                            ? "revision"
                            : document.status === "Menunggu"
                              ? "waiting"
                              : "ongoing"
                        }`}
                    >
                      {document.status}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
          <div className="realization-heading">
            <h3>Realisasi Program Kerja per Triwulan</h3>
            <p>Perbandingan target RKA terhadap program yang telah dikirim.</p>
          </div>
          <div className="realization-content">
            <div
              className="quarter-chart"
              role="img"
              aria-label={chart
                .map(
                  (item) =>
                    `TW ${item.quarter}: target ${item.target}, dilaporkan ${item.reported}`,
                )
                .join("; ")}
            >
              <div className="chart-legend">
                <span>
                  <i className="target-key" />
                  Target
                </span>
                <span>
                  <i className="reported-key" />
                  Sudah dilaporkan
                </span>
              </div>
              <div className="chart-columns">
                {chart.map((item) => (
                  <div className="quarter-column" key={item.quarter}>
                    <div className="bar-pair">
                      <div className="bar-slot">
                        <b>{item.target}</b>
                        <div
                          className="quarter-bar target-bar"
                          style={{
                            height: `${(item.target / maximum) * 90}px`,
                          }}
                        />
                      </div>
                      <div className="bar-slot">
                        <b>{item.reported}</b>
                        <div
                          className="quarter-bar reported-bar"
                          style={{
                            height: `${(item.reported / maximum) * 90}px`,
                          }}
                        />
                      </div>
                    </div>
                    <span>TW {item.quarter}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="annual-realization">
              <div
                className="annual-ring"
                style={{
                  background: `conic-gradient(#2c67d3 ${percentage}%, #e9edf3 0)`,
                }}
              >
                <strong>{percentage}%</strong>
              </div>
              <strong>Realisasi tahunan</strong>
              <span>
                {totalReported} dari {totalTarget} target pelaporan
              </span>
            </div>
          </div>
          <p className="chart-note">
            Program berstatus Disetujui, Menunggu, atau Revisi dihitung sekali
            per triwulan, tanpa draf.
          </p>
          {totalTarget === 0 && (
            <p className="chart-note">
              Belum ada target program kerja terkirim untuk unit{" "}
              {lockedOrg.subUnit || lockedOrg.unitLabel} pada tahun {year}.
            </p>
          )}
        </section>

        <section className="panel activity-panel">
          <div className="panel-heading">
            <div>
              <div className="section-title">Aktivitas Terbaru</div>
              <p>Dokumen unit Anda yang baru saja dikirim</p>
            </div>
            <button
              type="button"
              className="text-button"
              onClick={() => onSelectMenu("Riwayat")}
            >
              Semua riwayat <Icon name="arrow" size={15} />
            </button>
          </div>
          <div className="activity-list">
            {unitRecords
              .filter((record) => record.status !== "Draf")
              .slice(0, 4)
              .map((record) => (
                <div className="activity-item" key={record.id}>
                  <span className="activity-icon blue">
                    <Icon name="history" size={16} />
                  </span>
                  <div>
                    <strong>{record.title}</strong>
                    <p>
                      {record.status} · {record.period}
                    </p>
                    <time>{record.sentAt}</time>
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
                <div>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => onSelectMenu("Isi Sasaran Kinerja")}
                  >
                    <Icon name="target" size={15} /> Isi Sasaran Kinerja
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {isPimpinan && monitoredSubUnits.length > 0 && (
        <section
          className="panel leader-monitor-panel"
          aria-label="Ringkasan pantauan unit bawahan"
        >
          <div className="panel-heading">
            <div>
              <div className="section-title">
                Pantauan Unit Bawahan (Hanya Lihat)
              </div>
              <p>
                Ringkasan pengiriman {monitoredSubUnits.length} unit di bawah{" "}
                {session?.subUnit}. Pimpinan tetap mengisi laporan unit sendiri
                dan memantau capaian unit bawahan secara read-only.
              </p>
            </div>
            <button
              type="button"
              className="text-button"
              onClick={() => onSelectMenu("Riwayat")}
            >
              Buka arsip bawahan <Icon name="arrow" size={15} />
            </button>
          </div>

          <div className="leader-monitor-stats">
            <div>
              <span>Unit Bawahan Dipantau</span>
              <strong>{monitoredSubUnits.length}</strong>
            </div>
            <div>
              <span>Sasaran Kinerja {year} Terkirim</span>
              <strong>
                {childAnnualSubmittedUnits}/{monitoredSubUnits.length}
              </strong>
            </div>
            <div>
              <span>Triwulan {quarter} · {year} Terkirim</span>
              <strong>
                {childQuarterSubmittedUnits}/{monitoredSubUnits.length}
              </strong>
            </div>
            <div>
              <span>Total Dokumen Bawahan</span>
              <strong>{monitoredChildRecords.length}</strong>
            </div>
          </div>

          {monitoredChildRecords.length > 0 ? (
            <div className="leader-monitor-list">
              {monitoredChildRecords.slice(0, 4).map((rec) => (
                <div className="leader-monitor-row" key={rec.id}>
                  <div>
                    <strong>
                      {rec.unit} · {rec.title}
                    </strong>
                    <span>
                      {rec.type} · {rec.period} · Dikirim {rec.sentAt}
                    </span>
                  </div>
                  <span className={`status-chip ${rec.status.toLowerCase()}`}>
                    {rec.status}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="leader-monitor-empty">
              Belum ada dokumen terkirim dari unit bawahan pada periode ini.
              Draf unit bawahan tetap bersifat privat hingga dikirim.
            </p>
          )}
        </section>
      )}
    </>
  )
}
export default Dashboard

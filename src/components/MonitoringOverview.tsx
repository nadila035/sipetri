import { useState } from "react"
import type { HistoryRecord } from "../types"
import {
  matchesOrganization,
  parseSentAtTimestamp,
  reportingCoverage,
  resolveOrganization,
} from "../utils/organizations"
import { deadlineCutoff, formatStatusLabel } from "../utils/workflow"
import { Icon } from "./Icon"
import "./monitoring-overview.css"

const quarters = ["I", "II", "III", "IV"]
const legendItems = [
  { label: "Sudah Sesuai", tone: "approved" },
  { label: "Menunggu", tone: "waiting" },
  { label: "Revisi", tone: "revision" },
  { label: "Belum", tone: "missing" },
] as const

const statusClass = (status: string) =>
  status === "Disetujui"
    ? "approved"
    : status === "Menunggu"
      ? "waiting"
      : status === "Revisi"
        ? "revision"
        : "missing"

type FollowUpTab = "Belum" | "Menunggu" | "Revisi"

export function MonitoringOverview({
  records,
  year,
  quarter,
  unit = "",
  periods,
  onReview,
  onRemindScope,
}: {
  records: HistoryRecord[]
  year: string
  quarter: string
  unit?: string
  periods: Record<string, { deadline: string; open: boolean }>
  onReview: (record: HistoryRecord) => void
  onRemindScope?: (scope: "missing_report" | "revision_only") => void
}) {
  const [activeTab, setActiveTab] = useState<FollowUpTab>("Belum")
  const [matrixQuery, setMatrixQuery] = useState("")
  const [matrixParent, setMatrixParent] = useState("")

  const coverage = reportingCoverage(records, year, quarter, unit)
  const period = periods[`${year}-${quarter}`]
  const cutoff = period?.deadline ? deadlineCutoff(period.deadline) : NaN
  const quarterStarted =
    Date.now() >=
    Date.UTC(Number(year), quarters.indexOf(quarter) * 3, 1) - 7 * 3600_000
  const overdue =
    quarterStarted && Number.isFinite(cutoff) && Date.now() > cutoff

  // Deduplicate non-draft documents in the selected year per (unit, type, period)
  const yearDocMap = new Map<string, HistoryRecord>()
  const annualByUnit = new Map<string, HistoryRecord>()
  for (const rec of records) {
    if (rec.status === "Draf" || !rec.period.includes(year)) continue
    if (unit && !matchesOrganization(rec, unit)) continue
    const org = resolveOrganization(rec)
    const unitCode = org?.subUnit ?? rec.subUnit ?? rec.unit
    const dedupeKey = `${unitCode}::${rec.type}::${rec.period}`
    const prev = yearDocMap.get(dedupeKey)
    if (
      !prev ||
      parseSentAtTimestamp(rec.sentAt) > parseSentAtTimestamp(prev.sentAt)
    ) {
      yearDocMap.set(dedupeKey, rec)
    }
    if (rec.type === "Sasaran Kinerja" && rec.period === `Tahun ${year}`) {
      const prevAnnual = annualByUnit.get(unitCode)
      if (
        !prevAnnual ||
        parseSentAtTimestamp(rec.sentAt) >
          parseSentAtTimestamp(prevAnnual.sentAt)
      ) {
        annualByUnit.set(unitCode, rec)
      }
    }
  }

  const yearDocs = Array.from(yearDocMap.values())
  const waitingDocs = yearDocs
    .filter((r) => r.status === "Menunggu")
    .sort((a, b) => parseSentAtTimestamp(b.sentAt) - parseSentAtTimestamp(a.sentAt))
  const revisionDocs = yearDocs
    .filter((r) => r.status === "Revisi")
    .sort((a, b) => parseSentAtTimestamp(b.sentAt) - parseSentAtTimestamp(a.sentAt))
  const missingRows = coverage.rows.filter((row) => !row.record)

  // Partition all mandatory reporting units cleanly into institutional Induk groups
  const groupDefs: Array<{
    key: string
    label: string
    match: (row: (typeof coverage.rows)[number]) => boolean
  }> = [
    {
      key: "FTEN",
      label: "FTEN (Fakultas Telematika Energi)",
      match: (r) => r.subUnit === "FTEN" || r.parentUnit === "FTEN",
    },
    {
      key: "FTBE",
      label: "FTBE (Fakultas Teknologi & Bisnis Energi)",
      match: (r) => r.subUnit === "FTBE" || r.parentUnit === "FTBE",
    },
    {
      key: "FTIK",
      label: "FTIK (Fakultas Teknologi Infrastruktur)",
      match: (r) => r.subUnit === "FTIK" || r.parentUnit === "FTIK",
    },
    {
      key: "FKET",
      label: "FKET (Fakultas Ketenagalistrikan)",
      match: (r) => r.subUnit === "FKET" || r.parentUnit === "FKET",
    },
    {
      key: "SPS_SVK",
      label: "SPS & SVK (Pascasarjana & Vokasi)",
      match: (r) =>
        r.subUnit === "SPS" ||
        r.parentUnit === "SPS" ||
        r.subUnit === "SVK" ||
        r.parentUnit === "SVK",
    },
    {
      key: "WR",
      label: "WR I-IV & Unit Bidang",
      match: (r) => ["WR I", "WR II", "WR III", "WR IV"].includes(r.bidangId),
    },
    {
      key: "REKTORAT",
      label: "Rektorat, Lembaga & Pusat",
      match: () => true,
    },
  ]

  const groupedBuckets = new Map<string, typeof coverage.rows>(
    groupDefs.map((g) => [g.key, []]),
  )
  for (const row of coverage.rows) {
    const target = groupDefs.find((g) => g.match(row))
    if (target) {
      groupedBuckets.get(target.key)!.push(row)
    }
  }
  const indukSummaries = groupDefs
    .map((g) => {
      const rows = groupedBuckets.get(g.key) ?? []
      const expected = rows.length
      const approved = rows.filter((r) => r.record?.status === "Disetujui").length
      const waiting = rows.filter((r) => r.record?.status === "Menunggu").length
      const revision = rows.filter((r) => r.record?.status === "Revisi").length
      const submitted = approved + waiting + revision
      const percent = expected ? (submitted / expected) * 100 : 0
      return {
        key: g.key,
        label: g.label,
        expected,
        approved,
        waiting,
        revision,
        submitted,
        percent,
      }
    })
    .filter((g) => g.expected > 0)

  const matrix = quarters.map((q) => reportingCoverage(records, year, q, unit))
  const parentOptions = Array.from(
    new Set(coverage.rows.map((row) => row.parentUnit)),
  )
  const normalizedQuery = matrixQuery.trim().toLowerCase()
  const filteredMatrixRows = coverage.rows.filter((row) => {
    if (
      matrixParent &&
      row.parentUnit !== matrixParent &&
      row.subUnit !== matrixParent
    ) {
      return false
    }
    if (!normalizedQuery) return true
    return `${row.parentUnit} ${row.subUnit} ${row.name}`
      .toLowerCase()
      .includes(normalizedQuery)
  })

  const renderMatrixStatusCell = (
    subUnit: string,
    periodLabel: string,
    record?: HistoryRecord,
  ) => {
    if (!record) {
      return (
        <span className="monitoring-status monitoring-missing">
          Belum Melapor
        </span>
      )
    }
    const cls = statusClass(record.status)
    const text =
      record.status === "Revisi"
        ? "Perlu Revisi"
        : formatStatusLabel(record.status)
    return (
      <button
        type="button"
        className={`monitoring-status monitoring-${cls}`}
        onClick={() => onReview(record)}
        aria-label={`${subUnit}, ${periodLabel}: ${text}, ${record.status === "Menunggu" ? "periksa dokumen" : "lihat detail dokumen"}`}
      >
        {text}
      </button>
    )
  }

  const isPeriodCompletelyEmpty =
    coverage.submitted === 0 && yearDocs.length === 0 && missingRows.length > 0

  return (
    <>
      <div className="admin-charts monitoring-overview">
        <section className="panel admin-panel monitoring-induk-panel">
          <div className="monitoring-card-head">
            <div>
              <h2 className="admin-card-title">
                Status Pelaporan per Induk Unit
              </h2>
              <p className="admin-card-subtitle">
                Triwulan {quarter} · {year}
              </p>
            </div>
            <ul
              className="monitoring-legend"
              aria-label="Legenda status pelaporan"
            >
              {legendItems.map((item) => (
                <li key={item.label}>
                  <i className={`monitoring-${item.tone}`} />
                  {item.label}
                </li>
              ))}
            </ul>
          </div>

          <div
            className="monitoring-unit-list"
            tabIndex={0}
            aria-label="Grafik status pelaporan per induk unit"
          >
            {indukSummaries.map((group) => (
              <div className="monitoring-unit-row" key={group.key}>
                <div className="monitoring-unit-heading">
                  <strong>{group.label}</strong>
                  <span>
                    {group.submitted}/{group.expected} mengirim ·{" "}
                    <b>{Math.round(group.percent)}%</b>
                  </span>
                </div>
                <div
                  className="monitoring-stacked-bar"
                  role="img"
                  aria-label={`${group.label}: Sudah Sesuai ${group.approved}, Menunggu ${group.waiting}, Revisi ${group.revision}, Belum ${group.expected - group.submitted}`}
                >
                  {group.approved > 0 && (
                    <span
                      className="monitoring-approved"
                      style={{
                        width: `${(group.approved / group.expected) * 100}%`,
                      }}
                      title={`Sudah Sesuai: ${group.approved}`}
                    />
                  )}
                  {group.waiting > 0 && (
                    <span
                      className="monitoring-waiting"
                      style={{
                        width: `${(group.waiting / group.expected) * 100}%`,
                      }}
                      title={`Menunggu: ${group.waiting}`}
                    />
                  )}
                  {group.revision > 0 && (
                    <span
                      className="monitoring-revision"
                      style={{
                        width: `${(group.revision / group.expected) * 100}%`,
                      }}
                      title={`Revisi: ${group.revision}`}
                    />
                  )}
                </div>
              </div>
            ))}
            {!coverage.expected && (
              <p className="monitoring-empty-text">
                Unit ini belum terdaftar sebagai pelapor wajib.
              </p>
            )}
          </div>
        </section>

        <section className="panel admin-panel monitoring-followup-panel">
          <div className="monitoring-followup-head">
            <div>
              <h2 className="admin-card-title">Perlu Tindak Lanjut</h2>
              <p className="admin-card-subtitle">
                Triwulan {quarter} · {year}
              </p>
            </div>
            {onRemindScope && (
              <button
                type="button"
                className="monitoring-remind-btn"
                onClick={() =>
                  onRemindScope(
                    activeTab === "Revisi" ? "revision_only" : "missing_report",
                  )
                }
              >
                Ingatkan
              </button>
            )}
          </div>

          <div
            className="monitoring-action-tabs is-three-col"
            role="tablist"
            aria-label="Jenis tindak lanjut"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "Belum"}
              aria-pressed={activeTab === "Belum"}
              onClick={() => setActiveTab("Belum")}
            >
              Belum ({missingRows.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "Menunggu"}
              aria-pressed={activeTab === "Menunggu"}
              onClick={() => setActiveTab("Menunggu")}
            >
              Menunggu ({waitingDocs.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "Revisi"}
              aria-pressed={activeTab === "Revisi"}
              onClick={() => setActiveTab("Revisi")}
            >
              Revisi ({revisionDocs.length})
            </button>
          </div>

          {activeTab === "Belum" &&
            (isPeriodCompletelyEmpty ? (
              <div className="monitoring-followup-empty">
                <p>{missingRows.length} unit belum melapor pada awal periode.</p>
              </div>
            ) : missingRows.length ? (
              <ul className="monitoring-follow-up">
                {missingRows.map((row) => (
                  <li key={row.subUnit}>
                    <div>
                      <strong>{row.subUnit}</strong>
                      <span>{row.parentUnit}</span>
                    </div>
                    <span
                      className={`monitoring-status monitoring-${overdue ? "revision" : "missing"}`}
                    >
                      {overdue ? "Lewat tenggat" : "Belum mengirim"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="monitoring-followup-empty">
                <p>
                  Seluruh {coverage.expected} unit wajib lapor telah mengirim
                  laporan Triwulan {quarter}.
                </p>
              </div>
            ))}

          {activeTab === "Menunggu" &&
            (waitingDocs.length ? (
              <ul className="monitoring-follow-up">
                {waitingDocs.map((doc) => {
                  const org = resolveOrganization(doc)
                  const unitCode = org?.subUnit ?? doc.subUnit ?? doc.unit
                  return (
                    <li key={doc.id}>
                      <div>
                        <strong>{unitCode}</strong>
                        <span>
                          {doc.title} · {doc.sentAt}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="monitoring-inspect-btn"
                        onClick={() => onReview(doc)}
                      >
                        <span>Periksa</span>
                        <Icon name="arrow" size={12} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <div className="monitoring-followup-empty">
                <p>
                  Tidak ada dokumen yang menunggu verifikasi pada tahun {year}.
                </p>
              </div>
            ))}

          {activeTab === "Revisi" &&
            (revisionDocs.length ? (
              <ul className="monitoring-follow-up">
                {revisionDocs.map((doc) => {
                  const org = resolveOrganization(doc)
                  const unitCode = org?.subUnit ?? doc.subUnit ?? doc.unit
                  return (
                    <li key={doc.id}>
                      <div>
                        <strong>{unitCode}</strong>
                        <span className="is-revision-sub">
                          {doc.title} · Menunggu perbaikan
                        </span>
                      </div>
                      <button
                        type="button"
                        className="monitoring-row-remind-btn"
                        onClick={() =>
                          onRemindScope
                            ? onRemindScope("revision_only")
                            : onReview(doc)
                        }
                      >
                        Ingatkan
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <div className="monitoring-followup-empty">
                <p>
                  Tidak ada dokumen berstatus perlu revisi pada tahun {year}.
                </p>
              </div>
            ))}
        </section>
      </div>

      <section className="panel admin-panel monitoring-matrix">
        <div className="monitoring-matrix-head">
          <div>
            <h2 className="admin-card-title">
              Matriks Kepatuhan Pelaporan Tahun {year}
            </h2>
            <p className="admin-card-subtitle">
              Pantauan ringkas status SK dan Triwulan I-IV per unit pelapor.
            </p>
          </div>
          <div className="monitoring-matrix-filters">
            <input
              id="monitoring-matrix-search"
              name="monitoringMatrixQuery"
              type="search"
              value={matrixQuery}
              onChange={(e) => setMatrixQuery(e.target.value)}
              placeholder="Cari unit pelapor..."
              aria-label="Cari unit pelapor"
            />
            <select
              id="monitoring-matrix-parent"
              name="monitoringMatrixParent"
              value={matrixParent}
              onChange={(e) => setMatrixParent(e.target.value)}
              aria-label="Filter induk unit"
            >
              <option value="">Semua Induk</option>
              {parentOptions.map((parent) => (
                <option key={parent} value={parent}>
                  {parent}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div
          className="admin-table-wrap"
          tabIndex={0}
          aria-label="Matriks kepatuhan pelaporan unit, dapat digulir"
        >
          <table>
            <thead>
              <tr>
                <th>INDUK UNIT</th>
                <th>UNIT PELAPOR</th>
                <th className="is-status-col">SK {year}</th>
                {quarters.map((q) => (
                  <th key={q} className="is-status-col">
                    TW {q}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredMatrixRows.length ? (
                filteredMatrixRows.map((row) => {
                  const skRecord = annualByUnit.get(row.subUnit)
                  return (
                    <tr key={row.subUnit}>
                      <td className="matrix-parent-cell">{row.parentUnit}</td>
                      <th scope="row" className="matrix-unit-cell">
                        {row.subUnit}
                      </th>
                      <td className="is-status-col">
                        {renderMatrixStatusCell(
                          row.subUnit,
                          `SK ${year}`,
                          skRecord,
                        )}
                      </td>
                      {matrix.map((result, index) => {
                        const qCode = quarters[index]
                        const twRecord = result.rows.find(
                          (item) => item.subUnit === row.subUnit,
                        )?.record
                        return (
                          <td key={qCode} className="is-status-col">
                            {renderMatrixStatusCell(
                              row.subUnit,
                              `TW ${qCode}`,
                              twRecord,
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={7} className="monitoring-matrix-empty">
                    Tidak ada unit pelapor yang cocok dengan pencarian atau
                    filter induk.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

import { useEffect, useState } from "react"
import { useReporting } from "../ReportingContext"
import type { HistoryRecord } from "../types"
import { refreshScrollLayout } from "../utils/useMotion"
import {
  computeIndukReportingSummaries,
  type IndukSummaryBucket,
} from "../utils/indukReporting"
import {
  matchesOrganization,
  parseSentAtTimestamp,
  reportingCoverage,
  resolveOrganization,
} from "../utils/organizations"
import {
  deadlineCutoff,
  formatStatusLabel,
  isPeriodClosedForOverdue,
  resolveEffectiveOriginalDeadline,
  type Period,
} from "../utils/workflow"
import { isQuarterClosedForUnsubmittedTrigger } from "../utils/lateMonitoring"
import { Icon } from "./Icon"
import "./monitoring-overview.css"

const quarters = ["I", "II", "III", "IV"]

export { computeIndukReportingSummaries, type IndukSummaryBucket }

export function IndukUnitReportingChart({
  records,
  year,
  quarter,
  unit = "",
  leaderUnitId,
  periods,
  approvedLabel = "Sudah Dilaporkan",
}: {
  records: HistoryRecord[]
  year: string
  quarter: string
  unit?: string
  leaderUnitId?: string
  periods?: Record<string, Period>
  approvedLabel?: string
}) {
  const { summaries, totalExpected } = computeIndukReportingSummaries({
    records,
    year,
    quarter,
    unit,
    leaderUnitId,
  })
  const { nowMs } = useReporting()
  const periodObj = periods?.[`${year}-${quarter}`]
  const isClosedPeriod = isPeriodClosedForOverdue(periodObj, nowMs)
  const missingLabel = isClosedPeriod ? "Tidak Terlaporkan" : "Belum"
  const dynamicLegend = [
    { label: approvedLabel, tone: "approved" },
    { label: "Menunggu", tone: "waiting" },
    { label: "Revisi", tone: "revision" },
    { label: missingLabel, tone: "missing" },
  ] as const

  const scopeSubtitle =
    leaderUnitId && leaderUnitId !== "Rektor"
      ? `Triwulan ${quarter} · ${year} · Koordinasi ${leaderUnitId} (${totalExpected} unit)`
      : `Triwulan ${quarter} · ${year}`

  return (
    <section className="panel admin-panel monitoring-induk-panel">
      <div className="monitoring-card-head">
        <div>
          <h2 className="admin-card-title">Status Pelaporan per Induk Unit</h2>
          <p className="admin-card-subtitle">{scopeSubtitle}</p>
        </div>
        <ul className="monitoring-legend" aria-label="Legenda status pelaporan">
          {dynamicLegend.map((item) => (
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
        {summaries.map((group) => (
          <div className="monitoring-unit-row" key={group.key}>
            <div className="monitoring-unit-heading">
              <strong>{group.label}</strong>
              <span>
                {group.submitted}/{group.expected} unit mengirim ·{" "}
                <b>{Math.round(group.percent)}%</b>
              </span>
            </div>
            <div
              className="monitoring-stacked-bar"
              role="img"
              aria-label={`${group.label}: ${approvedLabel} ${group.approved}, Menunggu ${group.waiting}, Revisi ${group.revision}, ${missingLabel} ${group.expected - group.submitted}`}
            >
              {group.approved > 0 && (
                <span
                  className="monitoring-approved"
                  style={{
                    width: `${(group.approved / group.expected) * 100}%`,
                  }}
                  title={`${approvedLabel}: ${group.approved}`}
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
        {!totalExpected && (
          <p className="monitoring-empty-text">
            Unit ini belum terdaftar sebagai pelapor wajib.
          </p>
        )}
      </div>
    </section>
  )
}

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
  periods: Record<string, Period>
  onReview: (record: HistoryRecord) => void
  onRemindScope?: (
    scope: "missing_report" | "revision_only",
    year?: string,
    quarter?: string,
  ) => void
}) {
  const [activeTab, setActiveTab] = useState<FollowUpTab>("Belum")
  const [matrixExpanded, setMatrixExpanded] = useState(false)
  const [matrixQuery, setMatrixQuery] = useState("")
  const [matrixParent, setMatrixParent] = useState("")

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => refreshScrollLayout())
    return () => window.cancelAnimationFrame(rafId)
  }, [matrixExpanded])

  const { nowMs } = useReporting()
  const coverage = reportingCoverage(records, year, quarter, unit)
  const period = periods[`${year}-${quarter}`]
  const origDeadline = resolveEffectiveOriginalDeadline(period)
  const cutoff = origDeadline ? deadlineCutoff(origDeadline) : NaN
  const isClosedPeriod = isPeriodClosedForOverdue(period, nowMs)
  const overdue =
    isClosedPeriod || (Number.isFinite(cutoff) && nowMs > cutoff)

  // Deduplicate non-draft documents in the selected year per (unit, type, period)
  const yearDocMap = new Map<string, HistoryRecord>()
  const annualByUnit = new Map<string, HistoryRecord>()
  for (const rec of records) {
    if (rec.status === "Draf" || rec.unsubmittedClosed || !rec.period.includes(year))
      continue
    if (unit && !matchesOrganization(rec, unit)) continue
    const org = resolveOrganization(rec)
    const unitCode = org?.subUnit ?? rec.subUnit ?? rec.unit
    const dedupeKey = `${unitCode.toLowerCase()}::${rec.type.toLowerCase()}::${rec.period.toLowerCase()}`
    const prev = yearDocMap.get(dedupeKey)
    const recTs =
      (rec.updatedAt ? Date.parse(rec.updatedAt) : 0) ||
      parseSentAtTimestamp(rec.sentAt)
    const prevTs = prev
      ? (prev.updatedAt ? Date.parse(prev.updatedAt) : 0) ||
        parseSentAtTimestamp(prev.sentAt)
      : -1
    if (!prev || recTs >= prevTs) {
      yearDocMap.set(dedupeKey, rec)
    }
    if (rec.type === "Sasaran Kinerja" && rec.period === `Tahun ${year}`) {
      const prevAnnual = annualByUnit.get(unitCode)
      const prevAnnualTs = prevAnnual
        ? (prevAnnual.updatedAt ? Date.parse(prevAnnual.updatedAt) : 0) ||
          parseSentAtTimestamp(prevAnnual.sentAt)
        : -1
      if (!prevAnnual || recTs >= prevAnnualTs) {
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

  const matrix = quarters.map((q) => reportingCoverage(records, year, q, unit))
  const parentOptions = Array.from(
    new Set(coverage.rows.map((row) => row.parentUnit)),
  )
  const parentOptionsKey = parentOptions.join("|")
  const subUnitOptionsKey = coverage.rows.map((row) => row.subUnit).join("|")
  useEffect(() => {
    if (!matrixParent) return
    const valid =
      parentOptions.includes(matrixParent) ||
      coverage.rows.some((row) => row.subUnit === matrixParent)
    if (!valid) setMatrixParent("")
  }, [matrixParent, parentOptionsKey, subUnitOptionsKey])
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
    quarterCode?: string,
  ) => {
    if (!record) {
      const isClosed =
        Boolean(quarterCode) &&
        isQuarterClosedForUnsubmittedTrigger({
          period: periods[`${year}-${quarterCode}`],
          quarter: quarterCode!,
          activeQuarter: quarter,
          nowMs,
          hasApprovedAnnual: annualByUnit.get(subUnit)?.status === "Disetujui",
        })
      return (
        <span
          className={`monitoring-status ${isClosed ? "monitoring-revision" : "monitoring-missing"}`}
        >
          {isClosed ? "Tidak Terlaporkan" : "Belum Melapor"}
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
        <IndukUnitReportingChart
          records={records}
          year={year}
          quarter={quarter}
          unit={unit}
          periods={periods}
          approvedLabel="Sudah Dilaporkan"
        />

        <section className="panel admin-panel monitoring-followup-panel">
          <div className="monitoring-followup-head">
            <div>
              <h2 className="admin-card-title">Perlu Tindak Lanjut</h2>
              <p className="admin-card-subtitle">
                {activeTab === "Belum"
                  ? `Cakupan unit · Triwulan ${quarter} ${year}`
                  : `Cakupan dokumen (SK & TW) · Tahun ${year}`}
              </p>
            </div>
            {onRemindScope && (
              <button
                type="button"
                className="monitoring-remind-btn"
                onClick={() =>
                  onRemindScope(
                    activeTab === "Revisi" ? "revision_only" : "missing_report",
                    year,
                    quarter,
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
              onClick={() => setActiveTab("Belum")}
            >
              {isClosedPeriod ? "Tidak Terlaporkan" : "Belum"} ({missingRows.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "Menunggu"}
              onClick={() => setActiveTab("Menunggu")}
            >
              Menunggu ({waitingDocs.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "Revisi"}
              onClick={() => setActiveTab("Revisi")}
            >
              Revisi ({revisionDocs.length})
            </button>
          </div>

          {activeTab === "Belum" &&
            (isPeriodCompletelyEmpty ? (
              <div className="monitoring-followup-empty">
                <p>
                  {isClosedPeriod
                    ? `${missingRows.length} unit tercatat Tidak Terlaporkan karena periode telah berakhir/ditutup tanpa kiriman.`
                    : `${missingRows.length} unit belum melapor pada Triwulan ${quarter} ${year}.`}
                </p>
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
                      {isClosedPeriod
                        ? "Tidak Terlaporkan"
                        : overdue
                          ? "Lewat Tenggat"
                          : "Belum Mengirim"}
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
                            ? onRemindScope("revision_only", year, quarter)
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
              Pantauan ringkas status SK dan Triwulan I-IV untuk{" "}
              {coverage.expected} unit pelapor ({coverage.submitted} telah
              melapor pada TW {quarter}
              {coverage.unmapped > 0
                ? ` · ${coverage.unmapped} kiriman akun belum dipetakan`
                : ""}
              ).
            </p>
          </div>
          <div className="monitoring-matrix-filters">
            {matrixExpanded && (
              <>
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
              </>
            )}
            <button
              type="button"
              className="monitoring-matrix-toggle-btn"
              aria-expanded={matrixExpanded}
              aria-controls="monitoring-matrix-table-panel"
              onClick={() => setMatrixExpanded((prev) => !prev)}
            >
              <span>
                {matrixExpanded
                  ? "Sembunyikan Matriks"
                  : `Lihat Matriks (${coverage.expected} Unit)`}
              </span>
              <Icon name="chevronDown" size={14} />
            </button>
          </div>
        </div>

        {matrixExpanded && (
          <div
            id="monitoring-matrix-table-panel"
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
                                qCode,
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
        )}
      </section>
    </>
  )
}

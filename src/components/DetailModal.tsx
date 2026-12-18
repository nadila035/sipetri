import { useEffect, useState } from "react"
import { AnnualSourceSummary } from "./AnnualSourceSummary"
import { useReporting } from "../ReportingContext"
import { formatUpdatedAtLabel } from "../utils/drafts"
import {
  computeTableMergeSpans,
  formatBulanPelaksanaan,
  formatDisplayDocumentCode,
  getSasaranKinerjaDisplayRows,
  getTriwulanDisplayRows,
  stripLegacyTriwulanNote,
} from "../utils/format"
import { realStatusCssTone } from "../utils/statusRules"
import { isUploadedEvidenceUrl } from "../utils/triwulanInput"
import { formatStatusLabel } from "../utils/workflow"
import {
  getTriwulanColumnHeaders,
  SASARAN_KINERJA_HEADERS,
} from "../utils/tableColumns"
import { useDialog } from "../utils/useDialog"
import {
  EvidencePreviewModal,
  type EvidencePreviewTarget,
} from "./EvidencePreviewModal"
import { Icon } from "./Icon"
import { buildGoalCodeLookup, resolveGoalCode } from "./WorkflowHeroCard"
import type { EvidenceAttachment, HistoryRecord } from "../types"

type DetailModalProps = {
  record: HistoryRecord | null
  editing?: boolean
  edits?: Record<number, string>
  revisionLocked?: boolean
  revisionLockReason?: string
  revisionError?: string
  isDraftPreview?: boolean
  isAdmin?: boolean
  canReview?: boolean
  onClose: () => void
  onCancelEditing?: () => void
  onUpdateEdit?: (index: number, value: string) => void
  onSaveRevision?: () => void
  onExportExcel?: (record: HistoryRecord) => void
  onPrintPreview: (record: HistoryRecord) => void
  onOpenReview?: (record: HistoryRecord) => void
  onUndoValidation?: (record: HistoryRecord) => void
}

export function DetailModal({
  record,
  editing = false,
  edits = {},
  revisionLocked = false,
  revisionLockReason = "",
  revisionError = "",
  isDraftPreview = false,
  isAdmin = false,
  canReview = true,
  onClose,
  onCancelEditing = () => { },
  onUpdateEdit = () => { },
  onSaveRevision = () => { },
  onExportExcel,
  onPrintPreview,
  onOpenReview,
  onUndoValidation,
}: DetailModalProps) {
  const { data, nowMs } = useReporting()
  const [evidencePreview, setEvidencePreview] =
    useState<EvidencePreviewTarget | null>(null)
  useEffect(() => {
    setEvidencePreview(null)
  }, [record?.id])
  useDialog(
    !!record,
    () => {
      if (!evidencePreview) onClose()
    },
    ".detail-overlay",
  )
  if (!record) return null
  const canEdit = editing && !revisionLocked && record.status === "Revisi"
  const isUnsavedTemp = isDraftPreview && record.id === "PRATINJAU-SEMENTARA"
  const updatedAtLabel = formatUpdatedAtLabel(record.updatedAt)
  const docYear = record.period.match(/\b(\d{4})\b/)?.[1] ?? data.year
  const displayCode = formatDisplayDocumentCode(record)
  const statusDisplay = isUnsavedTemp
    ? "Belum Disimpan"
    : record.unsubmittedClosed
      ? "Tidak Terlaporkan"
      : formatStatusLabel(record.status)
  const showRowNoteCol =
    record.status === "Revisi" ||
    record.items.some((item) => Boolean(item.note?.trim()))
  const collectRowNotes = (indexes: number[]) =>
    Array.from(
      new Set(
        indexes
          .filter((idx) => idx >= 0)
          .map((idx) => record.items[idx]?.note?.trim())
          .filter((v): v is string => Boolean(v)),
      ),
    )
  const strategicGoals = data.strategicGoals ?? []
  const goalCodeMap = buildGoalCodeLookup(strategicGoals)

  const renderEditableCell = (
    itemIndexes: number | number[],
    fallbackVal: string,
    ariaLabel: string,
    options?: {
      isStrategicGoal?: boolean
      goalCode?: string
      isLink?: boolean
      evidenceFile?: EvidenceAttachment
      evidenceTitle?: string
      centerText?: boolean
      boldText?: boolean
      formatMonthRange?: boolean
    },
  ) => {
    const idxList = (
      Array.isArray(itemIndexes) ? itemIndexes : [itemIndexes]
    ).filter((idx) => idx >= 0)
    const primaryIdx = idxList[0] ?? -1
    const flaggedIdx =
      idxList.find((idx) => Boolean(record.items[idx]?.needsRevision)) ?? -1
    const noteItem = idxList
      .map((idx) => record.items[idx])
      .find((it) => Boolean(it?.note))

    const primaryItem = primaryIdx >= 0 ? record.items[primaryIdx] : undefined
    const val =
      (primaryIdx >= 0 ? edits[primaryIdx] : undefined) ??
      primaryItem?.value ??
      fallbackVal

    const handleMultiUpdate = (nextValue: string) => {
      const uniqueIndexes = Array.from(new Set(idxList))
      for (const idx of uniqueIndexes) {
        onUpdateEdit(idx, nextValue)
      }
    }

    if (canEdit && flaggedIdx >= 0 && primaryIdx >= 0) {
      if (options?.isStrategicGoal && strategicGoals.length > 0) {
        return (
          <>
            <select
              id={`detail-edit-${primaryIdx}`}
              name={`detailEdit[${primaryIdx}]`}
              className="detail-revision-select"
              aria-label={ariaLabel}
              value={val}
              onChange={(e) => handleMultiUpdate(e.target.value)}
            >
              {strategicGoals
                .filter((g) => g.active !== false)
                .map((g) => (
                  <option key={g.id} value={g.name}>
                    [{g.code}] {g.name}
                  </option>
                ))}
              {val &&
                !strategicGoals.some(
                  (g) => g.active !== false && g.name === val,
                ) && (
                  <option value={val}>{val}</option>
                )}
            </select>
            {!showRowNoteCol && noteItem?.note && (
              <div className="cell-note">
                <strong>Catatan:</strong>
                {noteItem.note}
              </div>
            )}
          </>
        )
      }
      return (
        <>
          <textarea
            id={`detail-edit-${primaryIdx}`}
            name={`detailEdit[${primaryIdx}]`}
            aria-label={ariaLabel}
            maxLength={600}
            style={options?.centerText ? { textAlign: "center" } : undefined}
            value={val}
            onChange={(e) => handleMultiUpdate(e.target.value)}
          />
          <small className="char-counter">{val.length}/600</small>
          {!showRowNoteCol && noteItem?.note && (
            <div className="cell-note">
              <strong>Catatan:</strong>
              {noteItem.note}
            </div>
          )}
        </>
      )
    }

    const rawTrimmed = (val || "-").trim()
    const trimmed = (() => {
      if (!options?.formatMonthRange) return rawTrimmed
      const rangeMatch = rawTrimmed.match(
        /^(\d{4}-\d{2})\s*(?:-|s\.d\.)\s*(\d{4}-\d{2})$/i,
      )
      if (rangeMatch) return formatBulanPelaksanaan(rangeMatch[1], rangeMatch[2])
      if (/^\d{4}-\d{2}$/.test(rawTrimmed)) return formatBulanPelaksanaan(rawTrimmed)
      return rawTrimmed
    })()
    const resolvedCode =
      options?.goalCode ||
      (options?.isStrategicGoal
        ? resolveGoalCode(goalCodeMap, undefined, trimmed)
        : "")
    const isUploadedFileLink =
      Boolean(options?.evidenceFile) || isUploadedEvidenceUrl(trimmed)
    const isExternalHttpsLink = /^https:\/\/\S+$/i.test(trimmed)
    return (
      <>
        {options?.isLink && isUploadedFileLink ? (
          <div className="detail-evidence-cell-actions">
            <button
              type="button"
              className="secondary-button is-compact"
              onClick={() =>
                setEvidencePreview({
                  title:
                    options.evidenceTitle ||
                    options.evidenceFile?.name ||
                    "Berkas Eviden",
                  subtitle: `${record.subUnit || record.unit} · ${record.period}`,
                  url: options.evidenceFile?.url || trimmed,
                  attachment: options.evidenceFile,
                  canVerify: isAdmin,
                })
              }
            >
              <Icon name="eye" size={13} />
              <span>
                {options.evidenceFile?.name
                  ? `Lihat: ${options.evidenceFile.name}`
                  : "Pratinjau / Unduh Berkas"}
              </span>
            </button>
            <a
              href={`${options.evidenceFile?.url || trimmed}${(options.evidenceFile?.url || trimmed).includes("?") ? "&" : "?"}download=1`}
              download={options.evidenceFile?.name || true}
              className="detail-evidence-dl-link"
            >
              <Icon name="download" size={12} />
              <span>Unduh</span>
            </a>
          </div>
        ) : options?.isLink && isExternalHttpsLink ? (
          <a
            href={trimmed}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "#1d4ed8", textDecoration: "underline" }}
          >
            {trimmed}
          </a>
        ) : (
          <>
            {resolvedCode && (
              <span className="cell-goal-code">{resolvedCode}</span>
            )}
            <p
              style={{
                ...(options?.centerText ? { textAlign: "center" } : {}),
                ...(options?.boldText ? { fontWeight: 700 } : {}),
              }}
            >
              {trimmed || "-"}
            </p>
          </>
        )}
        {!showRowNoteCol && noteItem?.note && (
          <div className="cell-note">
            <strong>Catatan:</strong>
            {noteItem.note}
          </div>
        )}
      </>
    )
  }

  return (
    <>
    <div
      className="detail-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Detail laporan"
    >
      <button
        type="button"
        className="overlay-close"
        aria-label="Tutup detail"
        onClick={onClose}
      />
      <aside className="detail-drawer">
        <div className="detail-head">
          <div>
            <span className="detail-head-tag">
              {isDraftPreview ? "PRATINJAU SEMENTARA" : record.type}
            </span>
            <strong>{record.title}</strong>
            <p>
              {isUnsavedTemp
                ? record.period
                : `${displayCode} · ${record.period}`}
            </p>
          </div>
          <button
            type="button"
            className="detail-close-btn"
            aria-label="Tutup"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="detail-scroll-body" data-lenis-prevent>
          <div className="detail-meta">
            <div>
              <span>Status</span>
              <b
                className={`status-chip ${record.unsubmittedClosed ? "revisi" : record.status.toLowerCase()}`}
              >
                {statusDisplay}
              </b>
            </div>
            <div>
              {isDraftPreview ? (
                <>
                  <span>Kelengkapan</span>
                  <strong>{record.progress}%</strong>
                </>
              ) : (
                <>
                  <span>Tanggal Kirim</span>
                  <strong>{record.sentAt}</strong>
                </>
              )}
            </div>
            <div>
              <span>Unit / Bagian</span>
              <strong>{record.unit}</strong>
            </div>
          </div>

          <AnnualSourceSummary record={record} />
          {record.status === "Revisi" && (
            <div className="revision-alert">
              <span>!</span>
              <div>
                <strong>
                  {isAdmin
                    ? "Dokumen dikembalikan untuk revisi"
                    : "Dokumen perlu diperbaiki"}
                </strong>
                <p>
                  {isAdmin
                    ? "Menunggu unit pengirim memperbaiki indikator yang ditandai dan mengirim ulang dokumen."
                    : "Perbaiki indikator yang ditandai berdasarkan catatan verifikator, lalu kirim ulang."}
                </p>
              </div>
            </div>
          )}

          <div className="detail-section-title">
            <span>Rincian Tabel Dokumen</span>
            <b>
              {record.type === "Sasaran Kinerja"
                ? "6 kolom (Format Resmi Hijau · Merge Sel Otomatis)"
                : "13 kolom (Format Resmi Triwulan · Merge Sel Otomatis)"}
            </b>
          </div>

          {record.type === "Sasaran Kinerja" ? (
            (() => {
              const displayRows = getSasaranKinerjaDisplayRows(record)
              const spans = computeTableMergeSpans(displayRows)
              return (
                <div
                  className="detail-table-wrap target-table-wrap official-grid-scroll"
                  data-lenis-prevent
                >
                  <table className="detail-target-table sasaran-green-table">
                    <colgroup>
                      <col style={{ width: "48px" }} />
                      <col style={{ width: "23%" }} />
                      <col style={{ width: "21%" }} />
                      <col style={{ width: "24%" }} />
                      <col style={{ width: "16%" }} />
                      <col style={{ width: "16%" }} />
                      {showRowNoteCol && <col style={{ width: "180px" }} />}
                    </colgroup>
                    <thead>
                      <tr>
                        {SASARAN_KINERJA_HEADERS.slice(0, 6).map((col, idx) => (
                          <th
                            key={col.label}
                            style={
                              idx === 0 || idx === 4
                                ? { textAlign: "center" }
                                : undefined
                            }
                            title={col.title}
                          >
                            {col.label}
                          </th>
                        ))}
                        {showRowNoteCol && (
                          <th className="th-action">CATATAN REVISI</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {displayRows.map((row, idx) => {
                        const span = spans[idx]
                        const coveredGoalIndexes =
                          span.goalSpan > 0
                            ? displayRows
                              .slice(idx, span.goalEndIndex + 1)
                              .map((r) => r.stratItemIdx)
                            : []
                        const coveredProgIndexes =
                          span.programSpan > 0
                            ? displayRows
                              .slice(idx, span.programEndIndex + 1)
                              .map((r) => r.progItemIdx)
                            : []

                        return (
                          <tr key={row.key}>
                            {span.noSpan > 0 && (
                              <td
                                rowSpan={span.noSpan}
                                className="is-merged-cell"
                                style={{
                                  textAlign: "center",
                                  verticalAlign: "top",
                                  fontWeight: 700,
                                }}
                              >
                                {span.groupNumber}
                              </td>
                            )}
                            {span.goalSpan > 0 && (
                              <td
                                rowSpan={span.goalSpan}
                                className="is-merged-cell"
                                style={{ verticalAlign: "top" }}
                              >
                                {renderEditableCell(
                                  coveredGoalIndexes,
                                  row.strategicGoal,
                                  `Revisi Sasaran Strategis #${row.rowNumber}`,
                                  { isStrategicGoal: true, boldText: true },
                                )}
                              </td>
                            )}
                            {span.programSpan > 0 && (
                              <td
                                rowSpan={span.programSpan}
                                className="is-merged-cell"
                                style={{ verticalAlign: "top" }}
                              >
                                {renderEditableCell(
                                  coveredProgIndexes,
                                  row.programName,
                                  `Revisi Program Kerja #${row.rowNumber}`,
                                )}
                              </td>
                            )}
                            <td style={{ verticalAlign: "top" }}>
                              {renderEditableCell(
                                row.sasaranItemIdx,
                                row.sasaran,
                                `Revisi Sasaran Kinerja #${row.rowNumber}`,
                              )}
                            </td>
                            <td style={{ verticalAlign: "top" }}>
                              {renderEditableCell(
                                row.bulanItemIdx,
                                row.bulanFormatted,
                                `Revisi Bulan Pelaksanaan #${row.rowNumber}`,
                                { centerText: true, formatMonthRange: true },
                              )}
                            </td>
                            <td style={{ verticalAlign: "top" }}>
                              {renderEditableCell(
                                row.keteranganItemIdx,
                                row.keterangan,
                                `Revisi Keterangan #${row.rowNumber}`,
                              )}
                            </td>
                            {showRowNoteCol && (
                              <td
                                className="detail-row-note-cell"
                                style={{ verticalAlign: "top" }}
                              >
                                {(() => {
                                  const rowNotes = collectRowNotes([
                                    row.stratItemIdx,
                                    row.progItemIdx,
                                    row.sasaranItemIdx,
                                    row.bulanItemIdx,
                                    row.keteranganItemIdx,
                                  ])
                                  return rowNotes.length > 0 ? (
                                    <div className="cell-note">
                                      <strong>Catatan baris:</strong>
                                      <span>{rowNotes.join(" · ")}</span>
                                    </div>
                                  ) : (
                                    <span className="cell-sub-meta">-</span>
                                  )
                                })()}
                              </td>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )
            })()
          ) : (
            (() => {
              const displayRows = getTriwulanDisplayRows(record, {
                periods: data.periods,
                nowMs,
                allRecords: data.records,
              })
              const spans = computeTableMergeSpans(displayRows)
              const cols = getTriwulanColumnHeaders(docYear)
              return (
                <div
                  className="detail-table-wrap target-table-wrap official-grid-scroll"
                  data-lenis-prevent
                >
                  <table className="detail-triwulan-table triwulan-grid-table">
                    <thead>
                      <tr>
                        <th
                          className="th-blue"
                          style={{ width: "44px", textAlign: "center" }}
                        >
                          {cols.no.label}
                        </th>
                        <th className="th-blue">{cols.goal.label}</th>
                        <th className="th-blue">{cols.program.label}</th>
                        <th className="th-blue">{cols.sasaran.label}</th>
                        <th className="th-blue" style={{ textAlign: "center" }}>
                          {cols.months.label}
                        </th>
                        <th className="th-blue">{cols.stage.label}</th>
                        <th className="th-blue">{cols.realization.label}</th>
                        <th className="th-blue" style={{ textAlign: "center" }}>
                          {cols.percentage.label}
                        </th>
                        <th className="th-pink" title={cols.obstacle.title}>
                          {cols.obstacle.label}
                        </th>
                        <th className="th-pink" title={cols.solution.title}>
                          {cols.solution.label}
                        </th>
                        <th className="th-pink" title={cols.solutionTime.title}>
                          {cols.solutionTime.label}
                        </th>
                        <th className="th-green">{cols.notes.label}</th>
                        <th className="th-yellow">{cols.evidence.label}</th>
                        {showRowNoteCol && (
                          <th className="th-action col-sticky-action">
                            Catatan Revisi
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {displayRows.map((row, idx) => {
                        const span = spans[idx]
                        const sas = row.sasaran
                        const coveredGoalIndexes =
                          span.goalSpan > 0
                            ? displayRows
                              .slice(idx, span.goalEndIndex + 1)
                              .map((r) => r.goalItemIdx)
                            : []
                        const coveredProgIndexes =
                          span.programSpan > 0
                            ? displayRows
                              .slice(idx, span.programEndIndex + 1)
                              .map((r) => r.progItemIdx)
                            : []

                        return (
                          <tr key={row.key}>
                            {span.noSpan > 0 && (
                              <td
                                rowSpan={span.noSpan}
                                className="is-merged-cell"
                                style={{
                                  textAlign: "center",
                                  verticalAlign: "top",
                                  fontWeight: 700,
                                }}
                              >
                                {span.groupNumber}
                              </td>
                            )}
                            {span.goalSpan > 0 && (
                              <td
                                rowSpan={span.goalSpan}
                                className="is-merged-cell"
                                style={{ verticalAlign: "top" }}
                              >
                                {renderEditableCell(
                                  coveredGoalIndexes,
                                  row.strategicGoal,
                                  `Revisi Sasaran Strategis #${row.rowNumber}`,
                                  { isStrategicGoal: true, boldText: true },
                                )}
                              </td>
                            )}
                            {span.programSpan > 0 && (
                              <td
                                rowSpan={span.programSpan}
                                className="is-merged-cell"
                                style={{ verticalAlign: "top" }}
                              >
                                {renderEditableCell(
                                  coveredProgIndexes,
                                  row.programName,
                                  `Revisi Program Kerja #${row.rowNumber}`,
                                )}
                              </td>
                            )}
                            <td style={{ verticalAlign: "top" }}>
                              {renderEditableCell(
                                row.sasaranItemIdx,
                                sas.target,
                                `Revisi Sasaran #${row.rowNumber}`,
                              )}
                            </td>
                            <td style={{ verticalAlign: "top" }}>
                              {renderEditableCell(
                                row.monthItemIdx,
                                sas.month,
                                `Revisi Bulan Pelaksanaan #${row.rowNumber}`,
                                { centerText: true, formatMonthRange: true },
                              )}
                            </td>
                            <td style={{ verticalAlign: "top" }}>
                              {renderEditableCell(
                                row.stageItemIdx,
                                sas.stage,
                                `Revisi Tahap Pelaksanaan #${row.rowNumber}`,
                              )}
                            </td>
                            <td style={{ verticalAlign: "top" }}>
                              {renderEditableCell(
                                row.realizationItemIdx,
                                sas.realization,
                                `Revisi Realisasi Pelaksanaan #${row.rowNumber}`,
                              )}
                            </td>
                            <td
                              style={{
                                verticalAlign: "top",
                                fontWeight: 700,
                              }}
                            >
                              {renderEditableCell(
                                row.pctItemIdx,
                                sas.percentage,
                                `Revisi Realisasi Persen #${row.rowNumber}`,
                                { centerText: true },
                              )}
                            </td>
                            <td style={{ verticalAlign: "top" }}>
                              {renderEditableCell(
                                row.obstacleItemIdx,
                                sas.obstacle,
                                `Revisi Kendala #${row.rowNumber}`,
                              )}
                            </td>
                            <td style={{ verticalAlign: "top" }}>
                              {renderEditableCell(
                                row.solutionItemIdx,
                                sas.solution,
                                `Revisi Rencana Penyelesaian #${row.rowNumber}`,
                              )}
                            </td>
                            <td style={{ verticalAlign: "top" }}>
                              {renderEditableCell(
                                row.solutionTimeItemIdx,
                                sas.solutionTime,
                                `Revisi Waktu Penyelesaian #${row.rowNumber}`,
                                { centerText: true },
                              )}
                            </td>
                            <td style={{ verticalAlign: "top" }}>
                              {sas.completionLabel && (
                                <span className="late-badge is-closed-100">
                                  {sas.completionLabel}
                                </span>
                              )}
                              {((sas.realStatus &&
                                sas.realStatus !== "Selesai" &&
                                sas.realStatus !==
                                  "Belum Selesai dan Belum Terlewat") ||
                                (sas.lateStatus &&
                                  sas.lateStatus !== "Tepat Waktu")) && (
                                  <span
                                    className={`late-badge is-real-${realStatusCssTone(
                                      sas.realStatus ??
                                        (sas.lateStatus === "Tidak Terselesaikan"
                                          ? "Tidak Terselesaikan"
                                          : sas.lateStatus === "Terlambat"
                                            ? "Belum Selesai dan Terlewat"
                                            : "Selesai Terlambat"),
                                    )} ${
                                      sas.lateStatus === "Terlambat" ||
                                      sas.lateStatus === "Tidak Terselesaikan" ||
                                      sas.realStatus === "Tidak Terlaporkan"
                                        ? "is-overdue"
                                        : "is-late-done"
                                    }`}
                                  >
                                    {sas.realStatus || sas.lateStatus}
                                  </span>
                                )}
                              {renderEditableCell(
                                row.notesItemIdx,
                                canEdit
                                  ? sas.notes
                                  : stripLegacyTriwulanNote(sas.notes) || "-",
                                `Revisi Keterangan #${row.rowNumber}`,
                              )}
                            </td>
                            <td
                              style={{
                                verticalAlign: "top",
                                wordBreak: "break-word",
                              }}
                            >
                              {renderEditableCell(
                                row.evidenceItemIdx,
                                sas.evidence,
                                `Revisi Link Evidence #${row.rowNumber}`,
                                {
                                  isLink: true,
                                  evidenceFile: sas.evidenceFile,
                                  evidenceTitle: `${row.programName} · ${sas.target}`,
                                },
                              )}
                            </td>
                            {showRowNoteCol && (
                              <td
                                className="col-sticky-action detail-row-note-cell"
                                style={{ verticalAlign: "top" }}
                              >
                                {(() => {
                                  const rowNotes = collectRowNotes([
                                    row.goalItemIdx,
                                    row.progItemIdx,
                                    row.sasaranItemIdx,
                                    row.monthItemIdx,
                                    row.stageItemIdx,
                                    row.realizationItemIdx,
                                    row.pctItemIdx,
                                    row.obstacleItemIdx,
                                    row.solutionItemIdx,
                                    row.solutionTimeItemIdx,
                                    row.notesItemIdx,
                                    row.evidenceItemIdx,
                                  ])
                                  return rowNotes.length > 0 ? (
                                    <div className="cell-note">
                                      <strong>Catatan baris:</strong>
                                      <span>{rowNotes.join(" · ")}</span>
                                    </div>
                                  ) : (
                                    <span className="cell-sub-meta">-</span>
                                  )
                                })()}
                              </td>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )
            })()
          )}
        </div>

        {editing && revisionLocked && (
          <div
            className="period-lock-banner"
            role="status"
            style={{ margin: "0 20px 10px" }}
          >
            <Icon name="clock" size={18} />
            <div>
              <strong>Pengiriman Ulang Revisi Terkunci</strong>
              <span>{revisionLockReason}</span>
            </div>
          </div>
        )}

        {editing && !revisionLocked && revisionError && (
          <div
            className="notice is-error"
            role="alert"
            style={{ margin: "0 20px 10px" }}
          >
            <span aria-hidden="true">!</span>
            <p className="notice-text">{revisionError}</p>
          </div>
        )}

        <div
          className={`detail-actions${editing ? " is-editing" : isAdmin ? " is-admin" : ""}`}
        >
          {editing ? (
            <>
              <button
                type="button"
                className="secondary-button"
                onClick={onCancelEditing}
              >
                Batal
              </button>
              <div className="detail-actions-right">
                <button
                  type="button"
                  className="primary-button"
                  disabled={revisionLocked}
                  title={revisionLocked ? revisionLockReason : undefined}
                  onClick={onSaveRevision}
                >
                  Kirim Perbaikan <Icon name="send" size={14} />
                </button>
              </div>
            </>
          ) : isDraftPreview ? (
            <>
              <span className="detail-draft-note">
                {updatedAtLabel ? (
                  <>
                    Terakhir diubah:{" "}
                    <time dateTime={record.updatedAt}>{updatedAtLabel}</time>
                  </>
                ) : (
                  "Pratinjau draf sementara"
                )}
              </span>
              <div className="detail-actions-right">
                {onExportExcel && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => onExportExcel(record)}
                  >
                    Unduh Excel (.xlsx) <Icon name="download" size={15} />
                  </button>
                )}
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => onPrintPreview(record)}
                >
                  {record.type === "Sasaran Kinerja"
                    ? "Cetak Sasaran Kinerja (PDF)"
                    : "Cetak Laporan (PDF)"}{" "}
                  <Icon name="report" size={15} />
                </button>
              </div>
            </>
          ) : isAdmin ? (
            (() => {
              const hasPrimaryReview =
                record.status === "Menunggu" && Boolean(onOpenReview && canReview)
              return (
                <>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={onClose}
                  >
                    Tutup
                  </button>
                  <div className="detail-actions-right">
                    {onExportExcel && (
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => onExportExcel(record)}
                      >
                        Unduh Excel (.xlsx) <Icon name="download" size={15} />
                      </button>
                    )}
                    {record.status === "Disetujui" &&
                      !record.unsubmittedClosed &&
                      onUndoValidation && (
                      <button
                        type="button"
                        className="admin-undo-validation-btn"
                        onClick={() => onUndoValidation(record)}
                      >
                        <Icon name="rotateCcw" size={15} />
                        <span>Batal Validasi</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={
                        hasPrimaryReview ? "secondary-button" : "primary-button"
                      }
                      onClick={() => onPrintPreview(record)}
                    >
                      Cetak PDF <Icon name="report" size={15} />
                    </button>
                    {hasPrimaryReview && onOpenReview && (
                      <button
                        type="button"
                        className="primary-button"
                        onClick={() => onOpenReview(record)}
                      >
                        Periksa & Verifikasi <Icon name="check" size={15} />
                      </button>
                    )}
                  </div>
                </>
              )
            })()
          ) : (
            <>
              <button
                type="button"
                className="secondary-button"
                onClick={onClose}
              >
                Tutup
              </button>
              <div className="detail-actions-right">
                {onExportExcel && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => onExportExcel(record)}
                  >
                    Unduh Excel (.xlsx) <Icon name="download" size={15} />
                  </button>
                )}
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => onPrintPreview(record)}
                >
                  {record.type === "Sasaran Kinerja"
                    ? "Cetak Sasaran Kinerja (PDF)"
                    : "Cetak Laporan (PDF)"}{" "}
                  <Icon name="report" size={15} />
                </button>
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
    <EvidencePreviewModal
      target={evidencePreview}
      onClose={() => setEvidencePreview(null)}
    />
    </>
  )
}

export default DetailModal
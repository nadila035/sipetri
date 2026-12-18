import { useDialog } from "../utils/useDialog"
import { useReporting } from "../ReportingContext"
import { buildGoalCodeLookup, resolveGoalCode } from "./WorkflowHeroCard"
import { Icon } from "./Icon"
import type { HistoryRecord } from "../types"
import {
  buildTriwulanNotesText,
  computeTableMergeSpans,
  formatDisplayDocumentCode,
  getSasaranKinerjaDisplayRows,
  getTriwulanDisplayRows,
  isAnnualClosingQuarter,
} from "../utils/format"
import {
  formatPrintDateTime,
  printRecordPdf,
  resolveReportCreatorMeta,
  resolveUnitSuperiorLabel,
} from "../utils/exportPdf"
import { isUploadedEvidenceUrl, isValidEvidenceLink } from "../utils/triwulanInput"
import { deadlineTimezone, formatStatusLabel } from "../utils/workflow"

function formatPrintText(value?: string | null): string {
  const trimmed = value?.trim() ?? ""
  return trimmed.length > 0 ? trimmed : "-"
}

function textCellAlign(value?: string | null): "left" | "center" {
  return formatPrintText(value) === "-" ? "center" : "left"
}

type PrintPreviewModalProps = {
  record: HistoryRecord | null
  onClose: () => void
  variant?: "fullscreen" | "modal"
  headerTitle?: string
  headerSubtitle?: string
  confirmSubmitLabel?: string
  confirmSubmitDisabled?: boolean
  confirmSubmitTitle?: string
  onConfirmSubmit?: () => void
}

export function PrintPreviewModal({
  record,
  onClose,
  variant = "fullscreen",
  headerTitle,
  headerSubtitle,
  confirmSubmitLabel,
  confirmSubmitDisabled = false,
  confirmSubmitTitle,
  onConfirmSubmit,
}: PrintPreviewModalProps) {
  const { data, nowMs } = useReporting()
  useDialog(!!record, onClose, ".print-preview")
  if (!record) return null
  const goalCodeMap = buildGoalCodeLookup(data.strategicGoals ?? [])
  const formatGoalLabel = (raw?: string | null) => {
    const clean = formatPrintText(raw)
    if (clean === "-" || /^SS[\s_-]*0*\d+/i.test(clean)) return clean
    const code = resolveGoalCode(goalCodeMap, undefined, clean)
    return code ? `${code} - ${clean}` : clean
  }

  const docYear = record.period.match(/\b(\d{4})\b/)?.[1] ?? "2026"
  const quarterRoman =
    record.period.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]?.toUpperCase() ??
    "I"
  const footerDocId =
    record.id === "PRATINJAU-SEMENTARA"
      ? "Draf Pratinjau (Belum Dikirim)"
      : formatDisplayDocumentCode(record)
  const statusDisplay =
    record.id === "PRATINJAU-SEMENTARA"
      ? "Draf Pratinjau"
      : record.unsubmittedClosed
        ? "Tidak Terlaporkan"
        : formatStatusLabel(record.status)
  const modalHeaderTitle =
    headerTitle ??
    (record.type === "Sasaran Kinerja"
      ? `Pratinjau Cetak - Sasaran Kinerja Tahun ${docYear}`
      : `Pratinjau Cetak - Laporan Triwulan ${quarterRoman} ${docYear}`)

  const sheetContent = (
    <article className="print-sheet">
      <header className="letterhead">
        <div className="itpln-logo" aria-label="Logo Institut Teknologi PLN">
          <img
            src="/logo-itpln.png"
            alt="Logo ITPLN"
            style={{ width: "80px", height: "auto" }}
          />
        </div>
        <div className="letterhead-copy">
          <h1>Institut Teknologi Perusahaan Listrik Negara</h1>
          <p>Menara PLN Jalan Lingkar Luar Barat Duri Kosambi Cengkareng</p>
          <p>
            Website : www.itpln.ac.id / e-Mail : rektorat@itpln.ac.id / Telepon
            : 0215440342
          </p>
        </div>
        <div className="letterhead-spacer" />
      </header>
      <div className="letterhead-rule" />

      <section className="print-metadata">
        {record.type === "Sasaran Kinerja" ? (
          <>
            <div>
              <p>
                <b>NAMA UNIT / FAKULTAS</b>
                <span>:</span>
                <strong>{record.unit}</strong>
              </p>
              <p>
                <b>KODE DOKUMEN</b>
                <span>:</span>
                <strong>{footerDocId}</strong>
              </p>
            </div>
            <div>
              <p>
                <b>PERIODE / TAHUN SASARAN KINERJA</b>
                <span>:</span>
                <strong>{record.period}</strong>
              </p>
              <p>
                <b>STATUS VERIFIKASI</b>
                <span>:</span>
                <strong>{statusDisplay}</strong>
              </p>
            </div>
          </>
        ) : (
          <>
            <div>
              <p>
                <b>NAMA UNIT / FAKULTAS</b>
                <span>:</span>
                <strong>{record.unit}</strong>
              </p>
              <p>
                <b>PEMBUAT LAPORAN</b>
                <span>:</span>
                <strong>{record.author || "Belum dicatat"}</strong>
              </p>
              <p>
                <b>KODE DOKUMEN</b>
                <span>:</span>
                <strong>{footerDocId}</strong>
              </p>
            </div>
            <div>
              <p>
                <b>PERIODE LAPORAN</b>
                <span>:</span>
                <strong>{record.period.split("·")[0].trim()}</strong>
              </p>
              <p>
                <b>TAHUN ANGGARAN</b>
                <span>:</span>
                <strong>
                  {record.period.match(/\d{4}/)?.[0] ?? "Belum diisi"}
                </strong>
              </p>
              <p>
                <b>STATUS VERIFIKASI</b>
                <span>:</span>
                <strong>{statusDisplay}</strong>
              </p>
            </div>
          </>
        )}
      </section>

      <section className="print-document-title">
        <strong>
          {record.type === "Sasaran Kinerja"
            ? "SASARAN KINERJA INSTITUT TEKNOLOGI PLN"
            : isAnnualClosingQuarter(record)
              ? "LAPORAN KINERJA TRIWULAN IV (LAPORAN AKHIR TAHUN)"
              : "LAPORAN KINERJA TRIWULAN"}
        </strong>
        <span>
          {record.type === "Sasaran Kinerja"
            ? `PERIODE ${record.period.toUpperCase()}`
            : `PERIODE ${record.period.replace("·", "TAHUN").toUpperCase()}`}
        </span>
      </section>

      {record.type === "Sasaran Kinerja"
        ? (() => {
          const displayRows = getSasaranKinerjaDisplayRows(record)
          const spans = computeTableMergeSpans(displayRows)
          return (
            <table className="official-report-table target-official-table sasaran-green-print-table">
              <colgroup>
                <col style={{ width: "4.5%" }} />
                <col style={{ width: "22.5%" }} />
                <col style={{ width: "21%" }} />
                <col style={{ width: "24%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "14%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th style={{ textAlign: "center" }}>No</th>
                  <th>SASARAN STRATEGIS</th>
                  <th>PROGRAM KERJA</th>
                  <th>SASARAN KINERJA</th>
                  <th style={{ textAlign: "center" }}>
                    BULAN PELAKSANAAN PROGRAM KERJA
                  </th>
                  <th>KETERANGAN</th>
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row, idx) => {
                  const span = spans[idx]
                  const stratText = formatGoalLabel(row.strategicGoal)
                  const progText = formatPrintText(row.programName)
                  const sasText = formatPrintText(row.sasaran)
                  const bulanText = formatPrintText(row.bulanFormatted)
                  const notesText = formatPrintText(row.keterangan)

                  return (
                    <tr key={row.key}>
                      {span.noSpan > 0 && (
                        <td
                          rowSpan={span.noSpan}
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
                          style={{
                            textAlign: textCellAlign(stratText),
                            verticalAlign: "top",
                            fontWeight: stratText === "-" ? 400 : 700,
                          }}
                        >
                          {stratText}
                        </td>
                      )}
                      {span.programSpan > 0 && (
                        <td
                          rowSpan={span.programSpan}
                          style={{
                            textAlign: textCellAlign(progText),
                            verticalAlign: "top",
                          }}
                        >
                          {progText}
                        </td>
                      )}
                      <td
                        style={{
                          textAlign: textCellAlign(sasText),
                          verticalAlign: "top",
                        }}
                      >
                        {sasText}
                      </td>
                      <td
                        style={{
                          textAlign: "center",
                          verticalAlign: "top",
                        }}
                      >
                        {bulanText}
                      </td>
                      <td
                        style={{
                          textAlign: textCellAlign(notesText),
                          verticalAlign: "top",
                        }}
                      >
                        {notesText}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )
        })()
        : (() => {
          const displayRows = getTriwulanDisplayRows(record, {
            periods: data.periods,
            allRecords: data.records,
            nowMs,
          })
          const spans = computeTableMergeSpans(displayRows)
          return (
            <table className="official-report-table triwulan-official-table triwulan-color-print-table">
              <colgroup>
                <col style={{ width: "2.8%" }} />
                <col style={{ width: "9.2%" }} />
                <col style={{ width: "8.6%" }} />
                <col style={{ width: "8.6%" }} />
                <col style={{ width: "6.0%" }} />
                <col style={{ width: "8.4%" }} />
                <col style={{ width: "8.4%" }} />
                <col style={{ width: "5.2%" }} />
                <col style={{ width: "7.4%" }} />
                <col style={{ width: "7.6%" }} />
                <col style={{ width: "6.0%" }} />
                <col style={{ width: "10.0%" }} />
                <col style={{ width: "11.8%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th className="th-blue" style={{ textAlign: "center" }}>
                    No
                  </th>
                  <th className="th-blue">Sasaran Strategis</th>
                  <th className="th-blue">Program Kerja {docYear}</th>
                  <th className="th-blue">Sasaran</th>
                  <th className="th-blue" style={{ textAlign: "center" }}>
                    BULAN PELAKSANAAN PROGRAM KERJA
                  </th>
                  <th className="th-blue">Tahap Pelaksanaan (Uraian)</th>
                  <th className="th-blue">Realisasi Pelaksanaan (Uraian)</th>
                  <th className="th-blue" style={{ textAlign: "center" }}>
                    Realisasi Pelaksanaan (%)
                  </th>
                  <th className="th-pink">
                    Kendala (diisi jika program kerja belum terlaksana)
                  </th>
                  <th className="th-pink">
                    Rencana Penyelesaian Kendala (diisi jika pencapaian
                    program kerja tidak sesuai dengan rencana)
                  </th>
                  <th className="th-pink">
                    Waktu Penyelesaian kendala (diisi jika pencapaian program
                    kerja tidak sesuai dengan rencana)
                  </th>
                  <th className="th-green">KETERANGAN</th>
                  <th className="th-yellow">Link Evidence</th>
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row, idx) => {
                  const span = spans[idx]
                  const sas = row.sasaran
                  const goalText = formatGoalLabel(row.strategicGoal)
                  const programText = formatPrintText(row.programName)
                  const targetText = formatPrintText(sas.target)
                  const monthText = formatPrintText(sas.month)
                  const stageText = formatPrintText(sas.stage)
                  const realizationText = formatPrintText(sas.realization)
                  const percentageText = formatPrintText(sas.percentage)
                  const obstacleText = formatPrintText(sas.obstacle)
                  const solutionText = formatPrintText(sas.solution)
                  const solutionTimeText = formatPrintText(sas.solutionTime)
                  const notesText = buildTriwulanNotesText(sas)
                  const evidenceText = formatPrintText(sas.evidence)

                  return (
                    <tr key={row.key}>
                      {span.noSpan > 0 && (
                        <td
                          rowSpan={span.noSpan}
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
                          style={{
                            textAlign: textCellAlign(goalText),
                            verticalAlign: "top",
                            fontWeight: goalText === "-" ? 400 : 700,
                          }}
                        >
                          {goalText}
                        </td>
                      )}
                      {span.programSpan > 0 && (
                        <td
                          rowSpan={span.programSpan}
                          style={{
                            textAlign: textCellAlign(programText),
                            verticalAlign: "top",
                          }}
                        >
                          {programText}
                        </td>
                      )}
                      <td
                        style={{
                          textAlign: textCellAlign(targetText),
                          verticalAlign: "top",
                        }}
                      >
                        {targetText}
                      </td>
                      <td
                        style={{
                          textAlign: "center",
                          verticalAlign: "top",
                        }}
                      >
                        {monthText}
                      </td>
                      <td
                        style={{
                          textAlign: textCellAlign(stageText),
                          verticalAlign: "top",
                        }}
                      >
                        {stageText}
                      </td>
                      <td
                        style={{
                          textAlign: textCellAlign(realizationText),
                          verticalAlign: "top",
                        }}
                      >
                        {realizationText}
                      </td>
                      <td
                        style={{
                          textAlign: "center",
                          verticalAlign: "top",
                          fontWeight: 700,
                        }}
                      >
                        {percentageText}
                      </td>
                      <td
                        style={{
                          textAlign: textCellAlign(obstacleText),
                          verticalAlign: "top",
                        }}
                      >
                        {obstacleText}
                      </td>
                      <td
                        style={{
                          textAlign: textCellAlign(solutionText),
                          verticalAlign: "top",
                        }}
                      >
                        {solutionText}
                      </td>
                      <td
                        style={{
                          textAlign: "center",
                          verticalAlign: "top",
                        }}
                      >
                        {solutionTimeText}
                      </td>
                      <td
                        style={{
                          textAlign: textCellAlign(notesText),
                          verticalAlign: "top",
                          overflowWrap: "anywhere",
                          wordBreak: "break-word",
                        }}
                      >
                        {notesText}
                      </td>
                      <td
                        style={{
                          textAlign: textCellAlign(evidenceText),
                          verticalAlign: "top",
                          overflowWrap: "anywhere",
                          wordBreak: "break-word",
                        }}
                      >
                        {isValidEvidenceLink(evidenceText) ||
                        isUploadedEvidenceUrl(evidenceText) ? (
                          <a
                            href={evidenceText}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="print-evidence-link"
                          >
                            {isUploadedEvidenceUrl(evidenceText)
                              ? sas.evidenceFile?.name || "Berkas Bukti Terunggah"
                              : evidenceText}
                          </a>
                        ) : (
                          evidenceText
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )
        })()}

      {(() => {
        const now = new Date()
        const superiorLabel = resolveUnitSuperiorLabel(record)
        const creatorMeta = resolveReportCreatorMeta(record)
        const previewPrintedDate = new Intl.DateTimeFormat("id-ID", {
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: deadlineTimezone,
        }).format(now)
        const previewPrintedAt = formatPrintDateTime(now)
        return (
          <>
            <div className="print-signatures">
              <div>
                <span>Mengetahui,</span>
                <b>{superiorLabel}</b>
                <i />
                <strong>( ........................................ )</strong>
              </div>
              <div>
                <span>Jakarta, {previewPrintedDate}</span>
                <b>Pembuat Laporan</b>
                {creatorMeta.roleUnitLabel && (
                  <small>{creatorMeta.roleUnitLabel}</small>
                )}
                <i />
                <strong>
                  {creatorMeta.signatureName ||
                    "( ........................................ )"}
                </strong>
              </div>
            </div>
            <footer className="print-footer">
              <span>{footerDocId}</span>
              <span>
                Dicetak melalui Sistem Pelaporan Triwulan ITPLN ·{" "}
                {previewPrintedAt}
              </span>
            </footer>
          </>
        )
      })()}
    </article>
  )

  if (variant === "modal") {
    return (
      <div
        className="print-preview is-official-modal"
        role="dialog"
        aria-modal="true"
        aria-label={modalHeaderTitle}
      >
        <div className="print-modal-dialog">
          <div className="print-modal-header">
            <span className="print-modal-title">{modalHeaderTitle}</span>
            <div className="print-modal-actions">
              <button
                type="button"
                className="print-modal-print-btn"
                onClick={() => printRecordPdf(record, { periods: data.periods, nowMs, strategicGoals: data.strategicGoals })}
              >
                <Icon name="printer" size={15} />
                <span>Cetak / PDF</span>
              </button>
              <button
                type="button"
                className="row-detail-icon-close"
                aria-label="Tutup pratinjau cetak"
                onClick={onClose}
              >
                ×
              </button>
            </div>
          </div>
          <div className="print-canvas is-official-modal" data-lenis-prevent>
            {sheetContent}
          </div>
        </div>
        <button
          type="button"
          className="overlay-close"
          aria-label="Tutup pratinjau cetak"
          onClick={onClose}
        />
      </div>
    )
  }

  return (
    <div
      className="print-preview"
      role="dialog"
      aria-modal="true"
      aria-label="Pratinjau cetak laporan"
    >
      <div className="print-preview-bar">
        <div>
          <strong>{headerTitle ?? "Pratinjau Cetak"}</strong>
          <span>{headerSubtitle ?? "Dokumen A4 · Landscape"}</span>
        </div>
        <div>
          <button type="button" onClick={onClose}>
            Tutup
          </button>
          <button
            type="button"
            className={onConfirmSubmit ? undefined : "print-now"}
            onClick={() => printRecordPdf(record, { periods: data.periods, nowMs, strategicGoals: data.strategicGoals })}
          >
            <Icon name="report" size={16} /> Cetak / Simpan PDF
          </button>
          {onConfirmSubmit && (
            <button
              type="button"
              className="print-now"
              disabled={confirmSubmitDisabled}
              title={confirmSubmitTitle}
              onClick={onConfirmSubmit}
            >
              {confirmSubmitLabel ?? "Kirim Laporan"}{" "}
              <Icon name="arrow" size={15} />
            </button>
          )}
        </div>
      </div>
      <div className="print-canvas" data-lenis-prevent>
        {sheetContent}
      </div>
    </div>
  )
}
export default PrintPreviewModal

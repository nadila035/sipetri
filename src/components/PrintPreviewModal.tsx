import { useDialog } from "../utils/useDialog"
import { Icon } from "./Icon"
import type { HistoryRecord, MasterStrategicGoal } from "../types"
import {
  computeTableMergeSpans,
  getSasaranKinerjaDisplayRows,
  getTriwulanDisplayRows,
} from "../utils/format"
import { getOrganizationNode } from "../utils/organizations"
import { buildGoalCodeLookup, resolveGoalCode } from "./WorkflowHeroCard"

function formatPrintText(value?: string | null): string {
  const trimmed = value?.trim() ?? ""
  return trimmed.length > 0 ? trimmed : "-"
}

function textCellAlign(value?: string | null): "left" | "center" {
  return formatPrintText(value) === "-" ? "center" : "left"
}

function formatLeaderRole(nodeId?: string | null, fallbackLabel?: string) {
  const node = getOrganizationNode(nodeId)
  if (!node) return fallbackLabel || "Pimpinan Unit / Fakultas"
  const hasParen = /\([^)]+\)/.test(node.name)
  const suffix =
    !hasParen && node.id && node.id !== node.name && node.tier >= 2
      ? ` (${node.id})`
      : ""
  if (
    node.name.toLowerCase().startsWith(node.positionTitle.toLowerCase()) ||
    node.positionTitle === "Rektor" && node.id === "Rektor"
  ) {
    return `${node.name}${suffix}`
  }
  return `${node.positionTitle} ${node.name}${suffix}`
}

type PrintPreviewModalProps = {
  record: HistoryRecord | null
  onClose: () => void
  variant?: "fullscreen" | "officialModal"
  headerTitle?: string
  headerSubtitle?: string
  annualSourceId?: string
  unitHierarchyLabel?: string
  strategicGoals?: MasterStrategicGoal[]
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
  annualSourceId,
  unitHierarchyLabel,
  strategicGoals = [],
  confirmSubmitLabel,
  confirmSubmitDisabled = false,
  confirmSubmitTitle,
  onConfirmSubmit,
}: PrintPreviewModalProps) {
  useDialog(!!record, onClose, ".print-preview")
  if (!record) return null

  const docYear = record.period.match(/\b(\d{4})\b/)?.[1] ?? "2026"
  const quarterRoman =
    record.period.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]?.toUpperCase() ??
    "I"
  const formattedToday = new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(new Date())

  if (variant === "officialModal") {
    const goalLookup = buildGoalCodeLookup(strategicGoals)
    const unitCode = record.subUnit || record.unit
    const unitNode = getOrganizationNode(unitCode)
    const parentId = unitNode?.parentId || record.parentUnit
    const parentNode = getOrganizationNode(parentId)
    const hierarchyText =
      unitHierarchyLabel ||
      (parentNode && unitNode && parentNode.id !== unitNode.id
        ? `${unitNode.id} (${parentNode.parentId || "Rektor"} > ${parentNode.id})`
        : unitCode)

    const approverTitle = formatLeaderRole(
      parentId,
      record.parentUnit
        ? `Pimpinan ${record.parentUnit}`
        : "Pimpinan Unit / Fakultas",
    )
    const signerTitle = formatLeaderRole(
      unitCode,
      record.author || `Pimpinan ${record.unit}`,
    )

    return (
      <div
        className="print-preview is-official-modal"
        role="dialog"
        aria-modal="true"
        aria-label={headerTitle ?? "Pratinjau Cetak"}
      >
        <div className="print-modal-dialog">
          <div className="print-modal-header">
            <span className="print-modal-title">
              {headerTitle ??
                (record.type === "Sasaran Kinerja"
                  ? `Pratinjau Cetak - Sasaran Kinerja Tahun ${docYear}`
                  : `Pratinjau Cetak - Laporan Triwulan ${quarterRoman} ${docYear}`)}
            </span>
            <div className="print-modal-actions">
              <button
                type="button"
                className="print-modal-print-btn"
                onClick={() => window.print()}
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
            <article className="print-sheet is-official-sheet">
              <header className="official-sheet-header">
                <div className="official-sheet-inst">INSTITUT TEKNOLOGI PLN</div>
                <h2 className="official-sheet-title">
                  {record.type === "Sasaran Kinerja"
                    ? `FORMULIR SASARAN KINERJA UNIT KERJA TAHUN ${docYear}`
                    : `LAPORAN REALISASI PROGRAM KERJA TRIWULAN ${quarterRoman} TAHUN ${docYear}`}
                </h2>
                <div className="official-sheet-sub">
                  Sistem Pelaporan Triwulan (SIPETRI) · Unit Pelapor:{" "}
                  {hierarchyText}
                </div>
              </header>
              <div className="official-sheet-rule" />

              {record.type === "Laporan Triwulan" && (
                <div className="official-sheet-meta">
                  <span>
                    <strong>Sumber RKA:</strong>{" "}
                    {annualSourceId || record.id}
                  </span>
                  <span>
                    <strong>Tanggal Cetak:</strong> {formattedToday}
                  </span>
                </div>
              )}

              {record.type === "Sasaran Kinerja" ? (
                (() => {
                  const displayRows = getSasaranKinerjaDisplayRows(record)
                  return (
                    <table className="official-sheet-table is-sasaran">
                      <thead>
                        <tr>
                          <th style={{ width: "4%", textAlign: "center" }}>No</th>
                          <th style={{ width: "22%" }}>Sasaran Strategis</th>
                          <th style={{ width: "21%" }}>Program Kerja</th>
                          <th style={{ width: "24%" }}>Sasaran Kinerja</th>
                          <th style={{ width: "14%", textAlign: "center" }}>
                            Bulan Pelaksanaan Program Kerja
                          </th>
                          <th style={{ width: "15%" }}>Keterangan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayRows.map((row) => {
                          const code = resolveGoalCode(
                            goalLookup,
                            undefined,
                            row.strategicGoal,
                          )
                          const goalLabel = code
                            ? `[${code}] ${formatPrintText(row.strategicGoal)}`
                            : formatPrintText(row.strategicGoal)
                          return (
                            <tr key={row.key}>
                              <td style={{ textAlign: "center", fontWeight: 700 }}>
                                {row.rowNumber}
                              </td>
                              <td>{goalLabel}</td>
                              <td>{formatPrintText(row.programName)}</td>
                              <td>{formatPrintText(row.sasaran)}</td>
                              <td style={{ textAlign: "center" }}>
                                {formatPrintText(row.bulanFormatted)}
                              </td>
                              <td>{formatPrintText(row.keterangan)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )
                })()
              ) : (
                (() => {
                  const displayRows = getTriwulanDisplayRows(record)
                  return (
                    <table className="official-sheet-table is-triwulan">
                      <thead>
                        <tr>
                          <th style={{ width: "3%", textAlign: "center" }}>No</th>
                          <th style={{ width: "14%" }}>Sasaran Strategis</th>
                          <th style={{ width: "12%" }}>Program Kerja</th>
                          <th style={{ width: "14%" }}>Sasaran</th>
                          <th style={{ width: "9%" }}>Bulan Pelaksanaan</th>
                          <th style={{ width: "11%" }}>Tahap Pelaksanaan</th>
                          <th style={{ width: "10%" }}>Realisasi</th>
                          <th style={{ width: "4.5%", textAlign: "center" }}>%</th>
                          <th style={{ width: "7%" }}>Kendala</th>
                          <th style={{ width: "6%" }}>RTL</th>
                          <th style={{ width: "5.5%" }}>Bukti</th>
                          <th style={{ width: "4%" }}>Ket.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayRows.map((row) => {
                          const sas = row.sasaran
                          const code = resolveGoalCode(
                            goalLookup,
                            undefined,
                            row.strategicGoal,
                          )
                          const goalLabel = code
                            ? `[${code}] ${formatPrintText(row.strategicGoal)}`
                            : formatPrintText(row.strategicGoal)
                          const pctRaw = sas.percentage.trim()
                            ? `${sas.percentage.replace("%", "")}%`
                            : "0%"
                          return (
                            <tr key={row.key}>
                              <td style={{ textAlign: "center", fontWeight: 700 }}>
                                {row.rowNumber}
                              </td>
                              <td>{goalLabel}</td>
                              <td>{formatPrintText(row.programName)}</td>
                              <td>{formatPrintText(sas.target)}</td>
                              <td>{formatPrintText(sas.month)}</td>
                              <td>{formatPrintText(sas.stage)}</td>
                              <td>{formatPrintText(sas.realization)}</td>
                              <td style={{ textAlign: "center", fontWeight: 700 }}>
                                {pctRaw}
                              </td>
                              <td>{formatPrintText(sas.obstacle)}</td>
                              <td>{formatPrintText(sas.solution)}</td>
                              <td>{formatPrintText(sas.evidence)}</td>
                              <td>{formatPrintText(sas.notes)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )
                })()
              )}

              <div className="official-sheet-signatures">
                <div>
                  <span>Mengetahui,</span>
                  <strong>{approverTitle}</strong>
                  <i aria-hidden="true" />
                  <span>(........................................)</span>
                </div>
                <div>
                  <span>Jakarta, {formattedToday}</span>
                  <strong>{signerTitle}</strong>
                  <i aria-hidden="true" />
                  <span>(........................................)</span>
                </div>
              </div>
            </article>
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
            onClick={() => window.print()}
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
        <article className="print-sheet">
          <header className="letterhead">
            <div
              className="itpln-logo"
              aria-label="Logo Institut Teknologi PLN"
            >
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
                Website : www.itpln.ac.id / e-Mail : rektorat@itpln.ac.id /
                Telepon : 0215440342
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
                </div>
                <div>
                  <p>
                    <b>PERIODE / TAHUN SASARAN KINERJA</b>
                    <span>:</span>
                    <strong>{record.period}</strong>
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
                    <b>PENANGGUNG JAWAB</b>
                    <span>:</span>
                    <strong>{record.author || "Belum dicatat"}</strong>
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
                </div>
              </>
            )}
          </section>

          <section className="print-document-title">
            <strong>
              {record.type === "Sasaran Kinerja"
                ? "SASARAN KINERJA INSTITUT TEKNOLOGI PLN"
                : "LAPORAN KINERJA TRIWULAN"}
            </strong>
            <span>
              {record.type === "Sasaran Kinerja"
                ? `PERIODE ${record.period.toUpperCase()}`
                : `PERIODE ${record.period.replace("·", "TAHUN").toUpperCase()}`}
            </span>
          </section>

          {record.type === "Sasaran Kinerja" ? (
            (() => {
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
                      const stratText = formatPrintText(row.strategicGoal)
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
          ) : (
            (() => {
              const displayRows = getTriwulanDisplayRows(record)
              const spans = computeTableMergeSpans(displayRows)
              return (
                <table className="official-report-table triwulan-official-table triwulan-color-print-table">
                  <colgroup>
                    <col style={{ width: "3.2%" }} />
                    <col style={{ width: "10.3%" }} />
                    <col style={{ width: "9.5%" }} />
                    <col style={{ width: "9.5%" }} />
                    <col style={{ width: "7.5%" }} />
                    <col style={{ width: "9.5%" }} />
                    <col style={{ width: "9.5%" }} />
                    <col style={{ width: "5.5%" }} />
                    <col style={{ width: "8%" }} />
                    <col style={{ width: "8.5%" }} />
                    <col style={{ width: "6.5%" }} />
                    <col style={{ width: "6.5%" }} />
                    <col style={{ width: "6%" }} />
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
                      <th className="th-blue">
                        Realisasi Pelaksanaan (Uraian)
                      </th>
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
                        Waktu Penyelesaian kendala (diisi jika pencapaian
                        program kerja tidak sesuai dengan rencana)
                      </th>
                      <th className="th-green">KETERANGAN</th>
                      <th className="th-yellow">Link Evidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayRows.map((row, idx) => {
                      const span = spans[idx]
                      const sas = row.sasaran
                      const goalText = formatPrintText(row.strategicGoal)
                      const programText = formatPrintText(row.programName)
                      const targetText = formatPrintText(sas.target)
                      const monthText = formatPrintText(sas.month)
                      const stageText = formatPrintText(sas.stage)
                      const realizationText = formatPrintText(sas.realization)
                      const percentageText = formatPrintText(sas.percentage)
                      const obstacleText = formatPrintText(sas.obstacle)
                      const solutionText = formatPrintText(sas.solution)
                      const solutionTimeText = formatPrintText(sas.solutionTime)
                      const baseNotes = formatPrintText(sas.notes)
                      const notesText =
                        sas.lateStatus && sas.lateStatus !== "Tepat Waktu"
                          ? baseNotes === "-"
                            ? `[${sas.lateStatus}]`
                            : `[${sas.lateStatus}] ${baseNotes}`
                          : baseNotes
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
                            }}
                          >
                            {notesText}
                          </td>
                          <td
                            style={{
                              textAlign: textCellAlign(evidenceText),
                              verticalAlign: "top",
                              wordBreak: "break-all",
                            }}
                          >
                            {evidenceText}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )
            })()
          )}

          {record.type === "Sasaran Kinerja" ? (
            <div className="print-signatures approval-signatures">
              <div>
                <span>Menyetujui,</span>
                <b>REKTOR,</b>
                <i />
                <strong>................................</strong>
                <small>NIP/NIDN. ................................</small>
              </div>
              <div>
                <span>
                  Jakarta,{" "}
                  {new Intl.DateTimeFormat("id-ID", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  }).format(new Date())}
                </span>
                <b>PIMPINAN UNIT / FAKULTAS,</b>
                <i />
                <strong>
                  {record.author || "................................"}
                </strong>
                <small>NIP/NIDN. ................................</small>
              </div>
            </div>
          ) : (
            <div className="print-signatures">
              <div>
                <span>Mengetahui,</span>
                <span>Pimpinan Unit / Fakultas</span>
                <i />
                <strong>( ........................................ )</strong>
              </div>
              <div>
                <span>Jakarta, ................................</span>
                <span>Penanggung Jawab</span>
                <i />
                <strong>
                  {record.author || "................................"}
                </strong>
              </div>
            </div>
          )}
          <footer className="print-footer">
            <span>{record.id}</span>
            <span>Dicetak melalui Sistem Pelaporan Triwulan ITPLN</span>
          </footer>
        </article>
      </div>
    </div>
  )
}
export default PrintPreviewModal

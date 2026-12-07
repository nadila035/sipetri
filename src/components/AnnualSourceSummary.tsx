import type { HistoryRecord } from "../types"
import { formatDisplayDocumentCode } from "../utils/format"
import { formatStatusLabel } from "../utils/workflow"

export function AnnualSourceSummary({ record }: { record: HistoryRecord }) {
  const linked =
    record.triwulanPrograms?.flatMap((p) =>
      p.sasaranList.filter((s) => s.annualSource),
    ) ?? []

  if (!linked.length) return null

  return (
    <section
      className="annual-source-summary"
      aria-label="Keterkaitan sasaran tahunan"
    >
      <div className="annual-source-summary-head">
        <h3>Sumber Sasaran Tahunan</h3>
        <span>Salinan saat impor, bukan status verifikasi terkini.</span>
      </div>
      <div className="annual-source-summary-list">
        {linked.map((s) => {
          const src = s.annualSource!
          const sourceCode = formatDisplayDocumentCode({
            id: src.recordId,
            type: "Sasaran Kinerja",
            period: `Tahun ${src.year}`,
            unit: src.unit,
            subUnit: src.unit,
            parentUnit: record.parentUnit,
            status: src.status,
          })
          return (
            <p key={s.id}>
              <strong>{s.target}</strong>: {sourceCode}, {src.year}, {src.unit}.
              Status saat impor: {formatStatusLabel(src.status)}. Sasaran
              sumber: {src.target}. Catatan sumber: {src.notes || "Tidak ada"}.
            </p>
          )
        })}
      </div>
    </section>
  )
}

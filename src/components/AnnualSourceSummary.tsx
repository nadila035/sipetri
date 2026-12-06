import type { HistoryRecord } from "../types"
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
        {linked.map((s) => (
          <p key={s.id}>
            <strong>{s.target}</strong>: {s.annualSource!.recordId},{" "}
            {s.annualSource!.year}, {s.annualSource!.unit}. Status saat impor:{" "}
            {formatStatusLabel(s.annualSource!.status)}. Sasaran sumber:{" "}
            {s.annualSource!.target}. Catatan sumber:{" "}
            {s.annualSource!.notes || "Tidak ada"}.
          </p>
        ))}
      </div>
    </section>
  )
}

export type TableColumnHeaderMeta = {
  label: string
  title?: string
}

export const SASARAN_KINERJA_HEADERS: readonly TableColumnHeaderMeta[] = [
  { label: "No" },
  { label: "Sasaran Strategis" },
  { label: "Program Kerja" },
  { label: "Sasaran Kinerja" },
  { label: "Bulan Pelaksanaan Program Kerja" },
  { label: "Keterangan" },
  { label: "Aksi" },
]

export function getTriwulanColumnHeaders(year: string) {
  return {
    no: { label: "No" },
    goal: { label: "Sasaran Strategis" },
    program: { label: `Program Kerja ${year}` },
    sasaran: { label: "Sasaran" },
    months: { label: "Bulan Pelaksanaan Program Kerja" },
    stage: { label: "Tahap Pelaksanaan (Uraian)" },
    realization: { label: "Realisasi Pelaksanaan (Uraian)" },
    percentage: { label: "Realisasi Pelaksanaan (%)" },
    obstacle: {
      label: "Kendala",
      title: "Diisi jika program kerja belum terlaksana",
    },
    solution: {
      label: "Rencana Penyelesaian Kendala",
      title:
        "Diisi jika pencapaian program kerja tidak sesuai dengan rencana",
    },
    solutionTime: {
      label: "Waktu Penyelesaian Kendala",
      title:
        "Diisi jika pencapaian program kerja tidak sesuai dengan rencana",
    },
    notes: { label: "Keterangan" },
    evidence: { label: "Link Evidence" },
    action: { label: "Status & Aksi" },
  } as const
}

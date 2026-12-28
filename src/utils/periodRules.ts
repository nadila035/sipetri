import type {
  HistoryRecord,
  TriwulanProgramItem,
} from "../types/index.ts"
import {
  getUnitAnnualPrerequisiteState,
  syncTriwulanFromApprovedAnnual,
} from "./annualSources.ts"
import {
  getOrganizationNode,
  parseSentAtTimestamp,
  resolveOrganization,
} from "./organizations.ts"
import {
  getPeriodState,
  type Period,
  type QuarterCode,
} from "./workflow.ts"

const QUARTER_SLOT_RE = /^(\d{4})-(I|II|III|IV)$/
const QUARTER_PERIOD_RE = /^Triwulan\s+(I|II|III|IV)\s*[·-]\s*(\d{4})$/i
const QUARTER_ORDER: QuarterCode[] = ["I", "II", "III", "IV"]

export type QuarterOpenValidationResult =
  | { ok: true }
  | {
      ok: false
      reason: string
      code: "concurrent_open"
      activeQuarter: QuarterCode
      activeYear: string
      activeSlotKey: string
    }
  | {
      ok: false
      reason: string
      code: "pending_validation"
      pendingCount: number
      waitingCount: number
      revisionCount: number
      pendingQuarters: QuarterCode[]
      targetYear: string
    }

/**
 * Mengidentifikasi dokumen otomatis "Tidak Terlaporkan" versi lama (legacy)
 * yang belum disetujui agar tidak lagi ikut memblokir atau mengotori antrean.
 */
export function isLegacyPendingUnsubmittedRecord(
  record: Pick<HistoryRecord, "type" | "unsubmittedClosed" | "status">,
): boolean {
  return (
    record.type === "Laporan Triwulan" &&
    Boolean(record.unsubmittedClosed) &&
    record.status !== "Disetujui"
  )
}

export function stripLegacyPendingUnsubmittedRecords(
  records: HistoryRecord[],
): HistoryRecord[] {
  return records.filter((rec) => !isLegacyPendingUnsubmittedRecord(rec))
}

function getRecordTimestamp(record: HistoryRecord): number {
  const upd = record.updatedAt ? Date.parse(record.updatedAt) : NaN
  if (Number.isFinite(upd) && upd > 0) return upd
  return parseSentAtTimestamp(record.sentAt)
}

function canonicalUnitKeyForRecord(record: HistoryRecord): string {
  const org = resolveOrganization(record)
  if (org?.subUnit) return org.subUnit.toLowerCase()
  const raw = (record.subUnit || record.unit || "").trim()
  if (!raw) return record.id.toLowerCase()
  return (getOrganizationNode(raw)?.id ?? raw).toLowerCase()
}

/**
 * Mencari periode triwulan lain (lintas tahun/triwulan) yang sedang aktif dibuka.
 */
export function findOtherOpenQuarterSlot(
  periods: Record<string, Period>,
  excludeSlotKey: string,
  now = Date.now(),
): { slotKey: string; year: string; quarter: QuarterCode } | null {
  for (const [key, period] of Object.entries(periods)) {
    if (key === excludeSlotKey) continue
    const match = key.match(QUARTER_SLOT_RE)
    if (!match) continue
    if (getPeriodState(period, now).canSubmit) {
      return {
        slotKey: key,
        year: match[1],
        quarter: match[2] as QuarterCode,
      }
    }
  }
  return null
}

/**
 * Menutup flag `open` pada slot triwulan lain yang sudah lewat tenggat/tidak aktif
 * agar state hanya menyimpan maksimal 1 slot triwulan dengan `open: true`.
 */
export function closeOtherQuarterFlags(
  periods: Record<string, Period>,
  activeQuarterSlotKey: string,
  now = Date.now(),
): Record<string, Period> {
  const next: Record<string, Period> = { ...periods }
  for (const [key, period] of Object.entries(next)) {
    if (key === activeQuarterSlotKey) continue
    if (!QUARTER_SLOT_RE.test(key)) continue
    if (period?.open) {
      const state = getPeriodState(period, now)
      // Jaga jadwal terisolasi yang berstatus upcoming (terjadwal di masa depan) agar tidak ditimpa
      if (state.status === "upcoming") continue
      next[key] = {
        ...period,
        open: false,
        closedByAdmin: state.status === "expired" ? Boolean(period.closedByAdmin) : true,
      }
    }
  }
  return next
}

/**
 * Memeriksa aturan pembukaan periode Triwulan oleh Admin:
 * 1. Hanya boleh 1 periode Triwulan yang aktif dibuka dalam satu waktu.
 * 2. Unit yang sama sekali tidak melapor di triwulan lain TIDAK memblokir pembukaan
 *    (langsung berstatus Tidak Terlaporkan saat periode ditutup) dan Admin bebas
 *    membuka triwulan mana pun (tidak dipaksa berurutan I -> II -> III -> IV).
 * 3. Namun jika sudah ada laporan yang dikirim pelapor di triwulan lain pada tahun
 *    yang sama tetapi masih berstatus Menunggu atau Revisi (belum Disetujui),
 *    pembukaan periode tujuan diblokir sampai seluruh laporan terkirim diverifikasi.
 */
export function validateQuarterOpenRequest({
  targetSlotKey,
  nextPeriod,
  periods,
  records = [],
  now = Date.now(),
}: {
  targetSlotKey: string
  nextPeriod: Period
  periods: Record<string, Period>
  records?: HistoryRecord[]
  now?: number
}): QuarterOpenValidationResult {
  const match = targetSlotKey.match(QUARTER_SLOT_RE)
  if (!match) return { ok: true }

  const nextState = getPeriodState(nextPeriod, now)
  if (
    !nextPeriod.open ||
    (!nextState.canSubmit && nextState.status !== "upcoming")
  ) {
    return { ok: true }
  }

  const [, year, quarterRaw] = match
  const quarter = quarterRaw as QuarterCode

  const otherOpen = findOtherOpenQuarterSlot(periods, targetSlotKey, now)
  if (otherOpen) {
    return {
      ok: false,
      code: "concurrent_open",
      activeQuarter: otherOpen.quarter,
      activeYear: otherOpen.year,
      activeSlotKey: otherOpen.slotKey,
      reason: `Hanya 1 periode triwulan yang boleh dibuka. Matikan Triwulan ${otherOpen.quarter} (${otherOpen.year}) terlebih dahulu, lalu hidupkan Triwulan ${quarter} (${year}).`,
    }
  }

  // Ambil dokumen terbaru per (unit, triwulan lain) pada tahun yang sama;
  // abaikan Draf serta catatan otomatis unsubmittedClosed versi lama.
  const latestByUnitQuarter = new Map<
    string,
    { quarter: QuarterCode; record: HistoryRecord }
  >()
  for (const rec of records) {
    if (rec.type !== "Laporan Triwulan") continue
    if (rec.status === "Draf" || rec.unsubmittedClosed) continue
    const periodMatch = (rec.period ?? "").trim().match(QUARTER_PERIOD_RE)
    if (!periodMatch) continue
    const recQuarter = periodMatch[1].toUpperCase() as QuarterCode
    const recYear = periodMatch[2]
    if (recYear !== year || recQuarter === quarter) continue
    const key = `${recQuarter}::${canonicalUnitKeyForRecord(rec)}`
    const prev = latestByUnitQuarter.get(key)
    if (!prev || getRecordTimestamp(rec) > getRecordTimestamp(prev.record)) {
      latestByUnitQuarter.set(key, { quarter: recQuarter, record: rec })
    }
  }

  let waitingCount = 0
  let revisionCount = 0
  const pendingQuarterSet = new Set<QuarterCode>()

  for (const entry of latestByUnitQuarter.values()) {
    if (entry.record.status === "Menunggu") {
      waitingCount += 1
      pendingQuarterSet.add(entry.quarter)
    } else if (entry.record.status === "Revisi") {
      revisionCount += 1
      pendingQuarterSet.add(entry.quarter)
    }
  }

  const pendingCount = waitingCount + revisionCount
  if (pendingCount > 0) {
    const pendingQuarters = QUARTER_ORDER.filter((q) => pendingQuarterSet.has(q))
    const quarterListText =
      pendingQuarters.length === 1
        ? `Triwulan ${pendingQuarters[0]}`
        : `Triwulan ${pendingQuarters.join(", ")}`
    const statusParts: string[] = []
    if (waitingCount > 0) statusParts.push(`${waitingCount} Menunggu Verifikasi`)
    if (revisionCount > 0) statusParts.push(`${revisionCount} Revisi`)
    return {
      ok: false,
      code: "pending_validation",
      pendingCount,
      waitingCount,
      revisionCount,
      pendingQuarters,
      targetYear: year,
      reason: `Tidak dapat membuka Triwulan ${quarter} (${year}) karena masih ada ${pendingCount} laporan terkirim pada ${quarterListText} (${year}) yang belum selesai diverifikasi (${statusParts.join(" dan ")}). Selesaikan verifikasi hingga berstatus Sudah Dilaporkan terlebih dahulu.`,
    }
  }

  return { ok: true }
}

/**
 * Menghapus catatan otomatis Tidak Terlaporkan yang belum divalidasi pada
 * periode yang dibuka kembali oleh Admin agar tidak menyisakan antrean hantu.
 */
export function clearUnvalidatedClosedRecords(
  records: HistoryRecord[],
  year: string,
  quarter: string,
): HistoryRecord[] {
  const periodLabel = `Triwulan ${quarter} · ${year}`
  return records.filter(
    (r) =>
      !(
        r.type === "Laporan Triwulan" &&
        r.period === periodLabel &&
        Boolean(r.unsubmittedClosed) &&
        r.status !== "Disetujui"
      ),
  )
}

/**
 * Membuat program kerja kosong (capaian 0%, tanpa kendala/uraian/bukti)
 * untuk kebutuhan proyeksi/tampilan unit yang tidak melapor.
 */
export function buildZeroedUnsubmittedPrograms({
  records,
  year,
  quarter,
  unitCode,
}: {
  records: HistoryRecord[]
  year: string
  quarter: string
  unitCode: string
}): TriwulanProgramItem[] {
  const prereq = getUnitAnnualPrerequisiteState(records, year, unitCode)
  if (!prereq.approvedRecord) return []
  const synced = syncTriwulanFromApprovedAnnual({
    existingPrograms: [],
    approvedRecord: prereq.approvedRecord,
    allRecords: records,
    year,
    quarter,
    unitCode,
  })
  return synced.map((prog) => ({
    ...prog,
    sasaranList: prog.sasaranList.map((sas) => ({
      ...sas,
      stage: "",
      stageTargetTime: "",
      realization: "",
      percentage: "0",
      isLockedCompleted: false,
      completedInQuarter: undefined,
      obstacle: "",
      solution: "",
      solutionTime: "",
      notes: "",
      evidence: "",
      lateStatus: quarter.trim().toUpperCase() === "IV" ? "Tidak Terselesaikan" : "Terlambat",
    })),
  }))
}

/**
 * Saat sebuah periode Triwulan ditutup oleh Admin, sistem TIDAK lagi membuat
 * dokumen otomatis "Tidak Terlaporkan" (0%) berstatus Menunggu untuk unit yang
 * tidak melapor (unit langsung dihitung Tidak Terlaporkan dari status periode).
 * Hanya draf lokal dan catatan otomatis legacy yang belum disetujui pada periode
 * tersebut yang dibersihkan agar tidak membebani antrean verifikasi Admin.
 */
export function finalizeClosedQuarterRecords({
  records,
  year,
  quarter,
}: {
  records: HistoryRecord[]
  year: string
  quarter: string
  sentAtLabel?: string
  nowIso?: string
}): {
  nextRecords: HistoryRecord[]
  createdCount: number
  removedDraftCount: number
  removedLegacyCount: number
} {
  const periodLabel = `Triwulan ${quarter} · ${year}`
  let removedDraftCount = 0
  let removedLegacyCount = 0

  const nextRecords = records.filter((r) => {
    if (r.type !== "Laporan Triwulan" || r.period !== periodLabel) return true
    if (r.status === "Draf") {
      removedDraftCount += 1
      return false
    }
    if (isLegacyPendingUnsubmittedRecord(r)) {
      removedLegacyCount += 1
      return false
    }
    return true
  })

  return {
    nextRecords,
    createdCount: 0,
    removedDraftCount,
    removedLegacyCount,
  }
}

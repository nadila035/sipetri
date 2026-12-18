import type {
  HistoryRecord,
  TriwulanProgramItem,
} from "../types/index.ts"
import {
  getUnitAnnualPrerequisiteState,
  recordMatchesUnitCode,
  syncTriwulanFromApprovedAnnual,
} from "./annualSources.ts"
import { buildTriwulanItems } from "./drafts.ts"
import { buildTriwulanDocumentCode } from "./format.ts"
import {
  reportingUnits,
  resolveOrganization,
} from "./organizations.ts"
import {
  getPeriodState,
  type Period,
  type QuarterCode,
} from "./workflow.ts"

const QUARTER_SLOT_RE = /^(\d{4})-(I|II|III|IV)$/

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
 * Memeriksa aturan tunggal pembukaan periode Triwulan oleh Admin:
 * Hanya boleh 1 periode Triwulan yang aktif dibuka dalam satu waktu.
 * Untuk membuka Triwulan lain, Admin cukup mematikan (OFF) Triwulan yang sedang
 * aktif terlebih dahulu, lalu menghidupkan (ON) Triwulan tujuan.
 */
export function validateQuarterOpenRequest({
  targetSlotKey,
  nextPeriod,
  periods,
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
 * untuk unit yang tidak melakukan submit hingga batas periode ditutup (B4 & B5).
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
 * Saat sebuah periode Triwulan ditutup oleh Admin, seluruh unit aktif yang belum
 * submit otomatis dikosongkan drafnya (capaian 0%, kendala kosong) dan dibuatkan
 * dokumen berstatus Tidak Terlaporkan (`unsubmittedClosed: true`) untuk divalidasi
 * Admin sebelum membuka TW berikutnya (A3, B4, B5).
 */
export function finalizeClosedQuarterRecords({
  records,
  year,
  quarter,
  sentAtLabel,
  nowIso,
}: {
  records: HistoryRecord[]
  year: string
  quarter: string
  sentAtLabel: string
  nowIso: string
}): { nextRecords: HistoryRecord[]; createdCount: number } {
  const periodLabel = `Triwulan ${quarter} · ${year}`

  // Hapus draf lokal pada periode yang ditutup (tabel dikosongkan otomatis - B5)
  const cleanedRecords = records.filter(
    (r) =>
      !(
        r.type === "Laporan Triwulan" &&
        r.period === periodLabel &&
        r.status === "Draf"
      ),
  )

  const unitsWithDraftBeforeClose = new Set<string>()
  for (const r of records) {
    if (
      r.type === "Laporan Triwulan" &&
      r.period === periodLabel &&
      r.status === "Draf"
    ) {
      const org = resolveOrganization(r)
      const code = (org?.subUnit ?? r.subUnit ?? r.unit).trim()
      if (code) unitsWithDraftBeforeClose.add(code.toLowerCase())
    }
  }

  let createdCount = 0
  const additions: HistoryRecord[] = []

  for (const u of reportingUnits) {
    const hasSubmitted = cleanedRecords.some(
      (r) =>
        r.type === "Laporan Triwulan" &&
        r.period === periodLabel &&
        r.status !== "Draf" &&
        recordMatchesUnitCode(r, u.subUnit),
    )
    if (hasSubmitted) continue

    const prereq = getUnitAnnualPrerequisiteState(cleanedRecords, year, u.subUnit)
    const shouldCreateEmptyRecord =
      prereq.status === "approved" ||
      unitsWithDraftBeforeClose.has(u.subUnit.toLowerCase())

    if (!shouldCreateEmptyRecord) continue

    const emptyPrograms = buildZeroedUnsubmittedPrograms({
      records: cleanedRecords,
      year,
      quarter,
      unitCode: u.subUnit,
    })

    const docCode = buildTriwulanDocumentCode({
      year,
      quarter,
      subUnit: u.subUnit,
      parentUnit: u.parentUnit,
    })

    additions.push({
      id: docCode,
      type: "Laporan Triwulan",
      title: `Laporan Realisasi Triwulan ${quarter}`,
      period: periodLabel,
      unit: u.subUnit,
      parentUnit: u.parentUnit,
      subUnit: u.subUnit,
      sentAt: sentAtLabel,
      updatedAt: nowIso,
      status: "Menunggu",
      unsubmittedClosed: true,
      progress: 0,
      author: "Sistem (Periode Ditutup - Tidak Terlaporkan)",
      triwulanPrograms: emptyPrograms,
      items: buildTriwulanItems(emptyPrograms),
    })
    createdCount += 1
  }

  return {
    nextRecords: [...cleanedRecords, ...additions],
    createdCount,
  }
}

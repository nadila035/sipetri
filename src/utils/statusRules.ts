import type {
  HistoryRecord,
  LateStatus,
  ReportRealStatus,
} from "../types/index.ts"
import {
  compareQuarters,
  getPeriodState,
  quarterFromMonth,
  type Period,
} from "./workflow.ts"

export type TargetRealStatusInput = {
  percentage: number
  targetQuarter: string
  currentQuarter: string
  completedInQuarter?: string
  isTargetPeriodClosed?: boolean
  isTw4Ended?: boolean
  isUnsubmittedClosed?: boolean
  adminLateStatus?: LateStatus
}

export function isTw4PeriodFinalized(
  year: string,
  periods?: Record<string, Period>,
  nowMs = Date.now(),
): boolean {
  const tw4Period = periods?.[`${year}-IV`]
  if (!tw4Period) return false
  const tw4State = getPeriodState(tw4Period, nowMs)
  return (
    tw4State.status === "expired" ||
    Boolean(tw4State.status === "closed" && tw4Period.closedByAdmin)
  )
}

/**
 * 6 Aturan Baku Pengambilan Status Laporan Kinerja (Single Unified Status Engine):
 * 1. 100% & waktu belum lewat -> Selesai
 * 2. < 100% & waktu belum lewat -> Belum Selesai dan Belum Terlewat
 * 3. < 100% & waktu sudah lewat (bukan akhir TW IV) -> Belum Selesai dan Terlewat
 * 4. 100% & melewati batas waktu -> Selesai Terlambat (status terlambat didahulukan)
 * 5. Belum selesai (< 100%) hingga akhir TW IV (TW IV sudah berakhir/ditutup) -> Tidak Terselesaikan
 * 6. Unit tidak melapor sampai periode ditutup/berakhir -> Tidak Terlaporkan
 */
export function deriveTargetRealStatus(
  input: TargetRealStatusInput,
): ReportRealStatus {
  if (input.isUnsubmittedClosed) {
    return "Tidak Terlaporkan"
  }

  const pct = Number.isFinite(input.percentage) ? input.percentage : 0
  const targetQ = (input.targetQuarter || "I").toUpperCase()
  const currentQ = (input.currentQuarter || "I").toUpperCase()
  const completedQ = input.completedInQuarter?.trim().toUpperCase()

  const isPastTargetQuarter =
    compareQuarters(currentQ, targetQ) > 0 || Boolean(input.isTargetPeriodClosed)

  if (input.adminLateStatus === "Tidak Terselesaikan" && pct < 100) {
    return "Tidak Terselesaikan"
  }

  if (pct >= 100) {
    const completedLate =
      Boolean(completedQ && compareQuarters(completedQ, targetQ) > 0) ||
      isPastTargetQuarter ||
      input.adminLateStatus === "Pencapaian Terlambat" ||
      input.adminLateStatus === "Terlambat"

    // Status terlambat didahulukan walau capaian 100%
    if (completedLate) {
      return "Selesai Terlambat"
    }
    return "Selesai"
  }

  // Capaian < 100%: "Tidak Terselesaikan" hanya berlaku saat TW IV telah berakhir/ditutup
  if (input.isTw4Ended) {
    return "Tidak Terselesaikan"
  }

  if (isPastTargetQuarter || input.adminLateStatus === "Terlambat") {
    return "Belum Selesai dan Terlewat"
  }

  return "Belum Selesai dan Belum Terlewat"
}

export function isIncompleteWorkStatus(status: ReportRealStatus): boolean {
  return (
    status === "Belum Selesai dan Terlewat" ||
    status === "Tidak Terselesaikan"
  )
}

export function isAttentionRequiredStatus(status: ReportRealStatus): boolean {
  return (
    status === "Belum Selesai dan Terlewat" ||
    status === "Tidak Terselesaikan" ||
    status === "Tidak Terlaporkan"
  )
}

export function mapRealStatusToLegacyLateStatus(
  status: ReportRealStatus,
): LateStatus {
  switch (status) {
    case "Selesai":
    case "Belum Selesai dan Belum Terlewat":
      return "Tepat Waktu"
    case "Selesai Terlambat":
      return "Pencapaian Terlambat"
    case "Tidak Terselesaikan":
      return "Tidak Terselesaikan"
    case "Belum Selesai dan Terlewat":
    case "Tidak Terlaporkan":
      return "Terlambat"
  }
}

export function realStatusCssTone(
  status: ReportRealStatus,
): "done" | "late-done" | "progress" | "overdue" | "unresolved" | "unreported" {
  switch (status) {
    case "Selesai":
      return "done"
    case "Selesai Terlambat":
      return "late-done"
    case "Belum Selesai dan Belum Terlewat":
      return "progress"
    case "Belum Selesai dan Terlewat":
      return "overdue"
    case "Tidak Terselesaikan":
      return "unresolved"
    case "Tidak Terlaporkan":
      return "unreported"
  }
}

export type QuarterConditionBreakdown = {
  total: number
  selesai: number
  selesaiTerlambat: number
  belumSelesai: number
  belumSelesaiTerlewat: number
  tidakTerselesaikan: number
  tidakTerlaporkan: number
  summaryText: string
}

export function summarizeQuarterRealCondition({
  record,
  quarter,
  year,
  periods,
  nowMs = Date.now(),
}: {
  record?: HistoryRecord | null
  quarter: string
  year: string
  periods?: Record<string, Period>
  nowMs?: number
}): QuarterConditionBreakdown {
  const empty: QuarterConditionBreakdown = {
    total: 0,
    selesai: 0,
    selesaiTerlambat: 0,
    belumSelesai: 0,
    belumSelesaiTerlewat: 0,
    tidakTerselesaikan: 0,
    tidakTerlaporkan: 0,
    summaryText: "",
  }
  if (!record?.triwulanPrograms?.length) return empty

  const qCode = (quarter || "I").toUpperCase()
  const isTw4Ended = isTw4PeriodFinalized(year, periods, nowMs)

  let total = 0
  let selesai = 0
  let selesaiTerlambat = 0
  let belumSelesai = 0
  let belumSelesaiTerlewat = 0
  let tidakTerselesaikan = 0
  let tidakTerlaporkan = 0

  for (const prog of record.triwulanPrograms) {
    for (const sas of prog.sasaranList) {
      total += 1
      const startQ = sas.startQuarter || quarterFromMonth(sas.monthStart) || "I"
      const targetQ =
        sas.targetQuarter ||
        quarterFromMonth(sas.monthEnd || sas.monthStart) ||
        startQ
      const pct = sas.isLockedCompleted
        ? 100
        : Number.parseFloat((sas.percentage ?? "").replace("%", "")) || 0

      const targetPeriod = periods?.[`${year}-${targetQ}`]
      const targetPeriodState = targetPeriod
        ? getPeriodState(targetPeriod, nowMs)
        : null
      const isTargetPeriodClosed =
        targetPeriodState?.status === "expired" ||
        Boolean(
          targetPeriodState?.status === "closed" &&
            targetPeriod?.closedByAdmin &&
            compareQuarters(qCode, targetQ) >= 0,
        )

      const realStatus = deriveTargetRealStatus({
        percentage: pct,
        targetQuarter: targetQ,
        currentQuarter: qCode,
        completedInQuarter: sas.completedInQuarter,
        isTargetPeriodClosed,
        isTw4Ended,
        adminLateStatus: record.lateNotes?.[sas.id] ?? sas.lateStatus,
      })

      if (realStatus === "Selesai") selesai += 1
      else if (realStatus === "Selesai Terlambat") selesaiTerlambat += 1
      else if (realStatus === "Belum Selesai dan Belum Terlewat")
        belumSelesai += 1
      else if (realStatus === "Belum Selesai dan Terlewat")
        belumSelesaiTerlewat += 1
      else if (realStatus === "Tidak Terselesaikan") tidakTerselesaikan += 1
      else if (realStatus === "Tidak Terlaporkan") tidakTerlaporkan += 1
    }
  }

  if (total === 0) return empty

  const parts: string[] = []
  if (selesai > 0) parts.push(`${selesai} selesai`)
  if (selesaiTerlambat > 0) parts.push(`${selesaiTerlambat} selesai terlambat`)
  if (belumSelesai > 0) parts.push(`${belumSelesai} belum selesai`)
  if (belumSelesaiTerlewat > 0)
    parts.push(`${belumSelesaiTerlewat} belum selesai dan terlewat`)
  if (tidakTerselesaikan > 0)
    parts.push(`${tidakTerselesaikan} tidak terselesaikan`)
  if (tidakTerlaporkan > 0) parts.push(`${tidakTerlaporkan} tidak terlaporkan`)

  return {
    total,
    selesai,
    selesaiTerlambat,
    belumSelesai,
    belumSelesaiTerlewat,
    tidakTerselesaikan,
    tidakTerlaporkan,
    summaryText: parts.join(", "),
  }
}

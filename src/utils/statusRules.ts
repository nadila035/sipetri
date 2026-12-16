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

/**
 * 6 Aturan Baku Pengambilan Status Laporan Kinerja:
 * 1. 100% & waktu belum lewat -> Selesai
 * 2. < 100% & waktu belum lewat -> Belum Selesai dan Belum Terlewat
 * 3. < 100% & waktu sudah lewat -> Belum Selesai dan Terlewat
 * 4. 100% & melewati batas waktu -> Selesai Terlambat (status terlambat didahulukan)
 * 5. Belum selesai (< 100%) hingga akhir TW IV -> Tidak Terselesaikan
 * 6. Unit tidak melapor sampai periode ditutup -> Tidak Melaporkan
 */
export function deriveTargetRealStatus(
  input: TargetRealStatusInput,
): ReportRealStatus {
  if (input.isUnsubmittedClosed) {
    return "Tidak Melaporkan"
  }

  const pct = Number.isFinite(input.percentage) ? input.percentage : 0
  const targetQ = (input.targetQuarter || "I").toUpperCase()
  const currentQ = (input.currentQuarter || "I").toUpperCase()
  const completedQ = input.completedInQuarter?.trim().toUpperCase()

  const isPastTargetQuarter =
    compareQuarters(currentQ, targetQ) > 0 || Boolean(input.isTargetPeriodClosed)

  if (input.adminLateStatus === "Tidak Terselesaikan") {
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

  // Capaian < 100%
  if (input.isTw4Ended || currentQ === "IV") {
    return "Tidak Terselesaikan"
  }

  if (isPastTargetQuarter || input.adminLateStatus === "Terlambat") {
    return "Belum Selesai dan Terlewat"
  }

  return "Belum Selesai dan Belum Terlewat"
}

export type QuarterConditionBreakdown = {
  total: number
  selesai: number
  selesaiTerlambat: number
  belumSelesai: number
  belumSelesaiTerlewat: number
  tidakTerselesaikan: number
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
    summaryText: "",
  }
  if (!record?.triwulanPrograms?.length) return empty

  const qCode = (quarter || "I").toUpperCase()
  const tw4Period = periods?.[`${year}-IV`]
  const tw4State = tw4Period ? getPeriodState(tw4Period, nowMs) : null
  const isTw4Ended =
    qCode === "IV" ||
    tw4State?.status === "expired" ||
    Boolean(tw4State?.status === "closed" && tw4Period?.closedByAdmin)

  let total = 0
  let selesai = 0
  let selesaiTerlambat = 0
  let belumSelesai = 0
  let belumSelesaiTerlewat = 0
  let tidakTerselesaikan = 0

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
    }
  }

  if (total === 0) return empty

  const parts: string[] = []
  if (selesai > 0) parts.push(`${selesai} selesai`)
  if (selesaiTerlambat > 0) parts.push(`${selesaiTerlambat} terlambat`)
  if (belumSelesai > 0) parts.push(`${belumSelesai} belum selesai`)
  if (belumSelesaiTerlewat > 0)
    parts.push(`${belumSelesaiTerlewat} belum selesai dan terlewat`)
  if (tidakTerselesaikan > 0)
    parts.push(`${tidakTerselesaikan} tidak terselesaikan`)

  return {
    total,
    selesai,
    selesaiTerlambat,
    belumSelesai,
    belumSelesaiTerlewat,
    tidakTerselesaikan,
    summaryText: parts.join(", "),
  }
}

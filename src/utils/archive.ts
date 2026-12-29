import type { EvidenceAttachment, HistoryRecord, HistoryType } from "../types/index.ts"
import {
  formatDisplayDocumentCode,
  getTriwulanDisplayRows,
  resolveRecordQuarter,
} from "./format.ts"
import {
  matchesOrganization,
  parseSentAtTimestamp,
  resolveOrganization,
} from "./organizations.ts"
import { checkEvidenceLink, isUploadedEvidenceUrl } from "./triwulanInput.ts"
import { formatStatusLabel } from "./workflow.ts"

/**
 * Menentukan apakah sebuah dokumen termasuk arsip resmi final
 * (berstatus Sudah Dilaporkan / Disetujui dan bukan catatan kosong tutup periode).
 */
export function isOfficialArchivedRecord(record: HistoryRecord): boolean {
  return record.status === "Disetujui" && !record.unsubmittedClosed
}

/**
 * Menyaring dokumen arsip resmi (Sasaran Kinerja & Laporan Triwulan berstatus
 * Sudah Dilaporkan) sesuai filter tahun, triwulan, unit, jenis dokumen, dan pencarian.
 */
export function collectOfficialArchiveRecords(
  records: HistoryRecord[],
  filters?: {
    year?: string
    quarter?: string
    unit?: string
    query?: string
    type?: "Semua" | HistoryType
    deletedYears?: string[]
  },
): HistoryRecord[] {
  const yearFilter = filters?.year?.trim() ?? ""
  const quarterFilter = filters?.quarter?.trim().toUpperCase() ?? ""
  const unitFilter = filters?.unit?.trim() ?? ""
  const queryLower = filters?.query?.trim().toLowerCase() ?? ""
  const typeFilter = filters?.type ?? "Semua"
  const deletedYearsSet = new Set(filters?.deletedYears ?? [])
  const effectiveQuarter =
    typeFilter === "Sasaran Kinerja" ? "" : quarterFilter

  return records.filter((rec) => {
    if (!isOfficialArchivedRecord(rec)) return false
    const recYear = rec.period.match(/\b(\d{4})\b/)?.[1]
    if (recYear && deletedYearsSet.has(recYear)) return false
    if (typeFilter !== "Semua" && rec.type !== typeFilter) return false
    if (yearFilter && !rec.period.includes(yearFilter)) return false
    if (effectiveQuarter && resolveRecordQuarter(rec) !== effectiveQuarter) {
      return false
    }
    if (unitFilter && !matchesOrganization(rec, unitFilter)) return false
    if (queryLower) {
      const org = resolveOrganization(rec)
      const searchable =
        `${rec.title} ${rec.id} ${formatDisplayDocumentCode(rec)} ${rec.unit} ${org?.parentUnit ?? ""} ${org?.subUnit ?? ""} ${rec.author ?? ""}`.toLowerCase()
      if (!searchable.includes(queryLower)) return false
    }
    return true
  })
}

export type VerifiedEvidenceEntry = {
  id: string
  recordId: string
  documentCode: string
  year: string
  quarter: string
  period: string
  unit: string
  parentUnit: string
  subUnit: string
  strategicGoal: string
  program: string
  target: string
  percentage: string
  evidenceUrl: string
  evidenceKind: "file" | "link"
  evidenceFile?: EvidenceAttachment
  providerLabel: string
  recordStatus: HistoryRecord["status"]
  statusLabel: string
  approvedAt: string
  completionLabel?: string
}

export type EvidenceArchiveCounts = {
  total: number
  links: number
  files: number
  summaryLabel: string
}

export type EvidenceStatusFilter = "all" | "Disetujui" | "Menunggu" | "Revisi"

export type EvidenceCountsByStatus = {
  approved: EvidenceArchiveCounts
  waiting: EvidenceArchiveCounts
  revision: EvidenceArchiveCounts
  total: EvidenceArchiveCounts
}

export function summarizeEvidenceArchiveCounts(
  entries: VerifiedEvidenceEntry[],
): EvidenceArchiveCounts {
  let links = 0
  let files = 0
  for (const entry of entries) {
    if (entry.evidenceKind === "file") files += 1
    else links += 1
  }
  const total = entries.length
  const parts: string[] = []
  if (links > 0) parts.push(`${links} tautan`)
  if (files > 0) parts.push(`${files} berkas`)
  const summaryLabel =
    total === 0
      ? "0 bukti eviden"
      : parts.length > 0
        ? `${total} bukti (${parts.join(" · ")})`
        : `${total} bukti`
  return { total, links, files, summaryLabel }
}

/**
 * Mengumpulkan seluruh tautan dan berkas eviden dari Laporan Triwulan
 * sesuai filter status (Disetujui / Menunggu / Revisi / all).
 */
export function collectEvidenceArchiveByStatus(
  records: HistoryRecord[],
  filters?: {
    year?: string
    quarter?: string
    unit?: string
    query?: string
    status?: EvidenceStatusFilter
  },
): VerifiedEvidenceEntry[] {
  const yearFilter = filters?.year?.trim() ?? ""
  const quarterFilter = filters?.quarter?.trim().toUpperCase() ?? ""
  const unitFilter = filters?.unit?.trim() ?? ""
  const queryLower = filters?.query?.trim().toLowerCase() ?? ""
  const statusFilter: EvidenceStatusFilter = filters?.status ?? "Disetujui"
  const yearRe = yearFilter && /^\d{4}$/.test(yearFilter) ? new RegExp(`\\b${yearFilter}\\b`) : null

  const matchingTriwulan = records
    .filter((rec) => {
      if (rec.type !== "Laporan Triwulan" || rec.unsubmittedClosed) {
        return false
      }
      if (rec.status === "Draf") return false
      if (yearFilter) {
        if (yearRe ? !yearRe.test(rec.period) : !rec.period.includes(yearFilter)) {
          return false
        }
      }
      if (quarterFilter && resolveRecordQuarter(rec) !== quarterFilter) {
        return false
      }
      if (unitFilter && !matchesOrganization(rec, unitFilter)) return false
      return true
    })
    .sort((a, b) => {
      const aTs =
        (a.updatedAt ? Date.parse(a.updatedAt) : 0) ||
        parseSentAtTimestamp(a.sentAt ?? "")
      const bTs =
        (b.updatedAt ? Date.parse(b.updatedAt) : 0) ||
        parseSentAtTimestamp(b.sentAt ?? "")
      return bTs - aTs
    })

  // Simpan dokumen non-draf terbaru per (unit, periode) SEBELUM memfilter status
  // agar hitungan tab Semua/Sudah Dilaporkan/Menunggu/Revisi selalu sama persis dengan tabel.
  const latestPerUnitPeriod: HistoryRecord[] = []
  const seenPeriodUnit = new Set<string>()
  for (const rec of matchingTriwulan) {
    const org = resolveOrganization(rec)
    const subUnit = org?.subUnit ?? rec.subUnit ?? rec.unit
    const key = `${subUnit.toLowerCase()}::${rec.period.toLowerCase()}`
    if (seenPeriodUnit.has(key)) continue
    seenPeriodUnit.add(key)
    latestPerUnitPeriod.push(rec)
  }
  const dedupedRecords =
    statusFilter === "all"
      ? latestPerUnitPeriod
      : latestPerUnitPeriod.filter((rec) => rec.status === statusFilter)

  const entries: VerifiedEvidenceEntry[] = []

  for (const rec of dedupedRecords) {
    const org = resolveOrganization(rec)
    const subUnit = org?.subUnit ?? rec.subUnit ?? rec.unit
    const parentUnit = org?.parentUnit ?? rec.parentUnit ?? subUnit
    const recYear = rec.period.match(/\b(\d{4})\b/)?.[1] ?? ""
    const recQuarter = resolveRecordQuarter(rec)
    const docCode = formatDisplayDocumentCode(rec)
    const latestApproveReview = [...(rec.reviews ?? [])]
      .reverse()
      .find((rev) => rev.action === "Disetujui")
    const approvedAt = latestApproveReview?.at
      ? new Date(latestApproveReview.at).toLocaleString("id-ID", {
          timeZone: "Asia/Jakarta",
        })
      : rec.sentAt

    const rows = getTriwulanDisplayRows(rec)
    const rawAttachments = new Map<string, EvidenceAttachment>()
    for (const p of rec.triwulanPrograms ?? []) {
      for (const s of p.sasaranList) {
        if (s.evidenceFile) rawAttachments.set(s.id, s.evidenceFile)
      }
    }
    for (const row of rows) {
      // Avoid duplicating evidence carried over from an already-completed earlier quarter
      if (
        row.sasaran.completionLabel &&
        row.sasaran.completionLabel.includes("Selesai di Triwulan") &&
        !row.sasaran.completionLabel.endsWith(`Triwulan ${recQuarter}`)
      ) {
        continue
      }
      const attachment = row.sasaran.evidenceFile ?? rawAttachments.get(row.sasaranId)
      const attachmentUrl = (attachment?.url || "").trim()
      const url = (attachmentUrl || row.sasaran.evidence || "").trim()
      const linkCheck = checkEvidenceLink(url, attachmentUrl ? attachment : undefined)
      if (!linkCheck.ok) continue
      const isFile = Boolean(
        (attachmentUrl && isUploadedEvidenceUrl(attachmentUrl)) ||
          linkCheck.isUploadedFile ||
          isUploadedEvidenceUrl(url),
      )

      const entry: VerifiedEvidenceEntry = {
        id: `${rec.id}::${row.sasaranId || row.rowNumber}`,
        recordId: rec.id,
        documentCode: docCode,
        year: recYear,
        quarter: recQuarter,
        period: rec.period,
        unit: subUnit,
        parentUnit,
        subUnit,
        strategicGoal: row.strategicGoal,
        program: row.programName,
        target: row.sasaran.target,
        percentage: row.sasaran.percentage,
        evidenceUrl: url,
        evidenceKind: isFile ? "file" : "link",
        ...(attachment ? { evidenceFile: attachment } : {}),
        providerLabel: isFile
          ? attachment?.name || "Berkas Terunggah"
          : linkCheck.provider || "Tautan Cloud",
        recordStatus: rec.status,
        statusLabel: formatStatusLabel(rec.status),
        approvedAt,
        completionLabel: row.sasaran.completionLabel,
      }

      if (queryLower) {
        const hay = [
          entry.documentCode,
          entry.subUnit,
          entry.parentUnit,
          entry.strategicGoal,
          entry.program,
          entry.target,
          entry.evidenceUrl,
          entry.providerLabel,
        ]
          .join(" ")
          .toLowerCase()
        if (!hay.includes(queryLower)) continue
      }

      entries.push(entry)
    }
  }

  return entries
}

/**
 * Mengumpulkan seluruh tautan dan berkas eviden secara otomatis dari Laporan Triwulan
 * yang telah disahkan berstatus "Sudah Dilaporkan" (Disetujui) oleh Admin.
 */
export function collectVerifiedEvidenceArchive(
  records: HistoryRecord[],
  filters?: {
    year?: string
    quarter?: string
    unit?: string
    query?: string
  },
): VerifiedEvidenceEntry[] {
  return collectEvidenceArchiveByStatus(records, {
    ...filters,
    status: "Disetujui",
  })
}

export function summarizeEvidenceCountsByStatus(
  records: HistoryRecord[],
  filters?: {
    year?: string
    quarter?: string
    unit?: string
    query?: string
  },
): EvidenceCountsByStatus {
  const all = collectEvidenceArchiveByStatus(records, {
    ...filters,
    status: "all",
  })
  const approvedEntries = all.filter((e) => e.recordStatus === "Disetujui")
  const waitingEntries = all.filter((e) => e.recordStatus === "Menunggu")
  const revisionEntries = all.filter((e) => e.recordStatus === "Revisi")
  return {
    approved: summarizeEvidenceArchiveCounts(approvedEntries),
    waiting: summarizeEvidenceArchiveCounts(waitingEntries),
    revision: summarizeEvidenceArchiveCounts(revisionEntries),
    total: summarizeEvidenceArchiveCounts(all),
  }
}

export function exportVerifiedEvidenceCsv(
  entries: VerifiedEvidenceEntry[],
  yearFilter = "",
  quarterFilter = "",
): string {
  const csvEscape = (val: string | number) => {
    const str = String(val ?? "")
    return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
  }
  const header = [
    "No",
    "Kode Dokumen",
    "Periode",
    "Unit / Prodi",
    "Fakultas / Induk",
    "Sasaran Strategis",
    "Program Kerja",
    "Sasaran",
    "Capaian (%)",
    "Status",
    "Jenis Bukti",
    "Sumber / Nama Berkas",
    "Tautan / URL Eviden",
    "Waktu Status / Disahkan",
  ]
  const rows = entries.map((e, idx) => [
    idx + 1,
    e.documentCode,
    e.period,
    e.subUnit,
    e.parentUnit,
    e.strategicGoal,
    e.program,
    e.target,
    e.percentage,
    e.statusLabel,
    e.evidenceKind === "file" ? "Berkas Unggahan" : "Tautan Cloud",
    e.providerLabel,
    e.evidenceUrl,
    e.approvedAt,
  ])
  const content =
    "\uFEFF" +
    [header, ...rows].map((row) => row.map(csvEscape).join(",")).join("\r\n")

  if (typeof document !== "undefined") {
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    const suffix = [yearFilter || "Semua", quarterFilter ? `TW_${quarterFilter}` : ""]
      .filter(Boolean)
      .join("_")
    link.download = `Arsip_Eviden_Triwulan_SIPETRI_${suffix}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const summary = summarizeEvidenceArchiveCounts(entries)
  return `Arsip eviden resmi Sudah Dilaporkan sesuai filter aktif (${summary.summaryLabel}, .csv) berhasil diunduh.`
}

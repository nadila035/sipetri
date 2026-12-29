import type { AuthSession, HistoryRecord, IconName } from "../types/index.ts"
import { filterVisibleRecordsForSession } from "./auth.ts"
import { formatDisplayDocumentCode } from "./format.ts"
import {
  getOrganizationNode,
  ORGANIZATION_NODES,
  parseSentAtTimestamp,
  resolveOrganization,
} from "./organizations.ts"
import { formatStatusLabel } from "./workflow.ts"

export type CommandPaletteCategory = "menu" | "document" | "unit" | "action"

export type CommandPaletteItem = {
  id: string
  category: CommandPaletteCategory
  title: string
  subtitle: string
  badge?: string
  badgeTone?: "neutral" | "blue" | "green" | "amber" | "red"
  icon: IconName
  keywords: string
  payload:
    | { kind: "menu"; menu: string }
    | { kind: "action"; action: "broadcast" | "help" | "account" }
    | { kind: "document"; record: HistoryRecord }
    | { kind: "unit"; unitId: string; unitLabel: string }
}

const ADMIN_PALETTE_MENUS: Array<{
  label: string
  subtitle: string
  icon: IconName
  keywords: string
}> = [
  {
    label: "Dashboard Monitoring",
    subtitle: "Ringkasan kepatuhan dan grafik pelaporan institusi",
    icon: "chart",
    keywords: "beranda overview grafik kepatuhan monitoring",
  },
  {
    label: "Master Sasaran Strategis",
    subtitle: "Kelola daftar Master Sasaran Strategis institusi",
    icon: "layers",
    keywords: "ss master strategis indikator admin",
  },
  {
    label: "Verifikasi Sasaran Kinerja",
    subtitle: "Antrean pemeriksaan RKA / Sasaran Kinerja tahunan",
    icon: "target",
    keywords: "verifikasi acc rka sasaran kinerja sk",
  },
  {
    label: "Verifikasi Laporan Triwulan",
    subtitle: "Antrean verifikasi capaian Laporan Triwulan unit",
    icon: "report",
    keywords: "verifikasi acc triwulan ltw realisasi",
  },
  {
    label: "Monitoring Keterlambatan",
    subtitle: "Daftar pekerjaan tidak terselesaikan dan keterlambatan unit",
    icon: "clock",
    keywords: "terlambat overdue tidak terselesaikan carry over",
  },
  {
    label: "Arsip dan Rekapitulasi",
    subtitle: "Arsip resmi dokumen & eviden Sudah Dilaporkan serta ekspor rekap",
    icon: "archive",
    keywords: "arsip rekap excel zip csv dokumen eviden sudah dilaporkan",
  },
  {
    label: "Periode dan Tenggat Waktu",
    subtitle: "Buka/kunci jadwal pengisian dan periode aktif unit",
    icon: "calendar",
    keywords: "jadwal periode tenggat deadline buka kunci tahun",
  },
  {
    label: "Manajemen Akun",
    subtitle: "Kelola akun unit, pimpinan, admin, reset sandi, dan log audit",
    icon: "users",
    keywords: "akun user pengguna password sandi hapus buat audit log",
  },
  {
    label: "Integrasi API",
    subtitle: "Kelola API Sasaran Strategis & Sasaran Kinerja untuk Manajemen Risiko / BPTI",
    icon: "plug",
    keywords: "api integrasi manajemen risiko bpti webhook sse stream key token",
  },
]

const UNIT_PALETTE_MENUS: Array<{
  label: string
  subtitle: string
  icon: IconName
  keywords: string
}> = [
  {
    label: "Dashboard",
    subtitle: "Ringkasan progres capaian dan alur pelaporan unit",
    icon: "grid",
    keywords: "beranda ringkasan capaian grafik",
  },
  {
    label: "Isi Sasaran Kinerja",
    subtitle: "Susun dan kirim RKA / Sasaran Kinerja tahunan",
    icon: "target",
    keywords: "rka sasaran kinerja input sk tahunan",
  },
  {
    label: "Isi Laporan Triwulan",
    subtitle: "Isi realisasi, kendala, dan link eviden triwulan",
    icon: "report",
    keywords: "triwulan realisasi ltw input bukti",
  },
  {
    label: "Monitoring Keterlambatan",
    subtitle: "Pantau pekerjaan tidak terselesaikan dan status keterlambatan",
    icon: "clock",
    keywords: "terlambat overdue tidak terselesaikan carry over",
  },
  {
    label: "Riwayat",
    subtitle: "Riwayat dokumen Sasaran Kinerja, Laporan Triwulan, draf, dan revisi",
    icon: "history",
    keywords: "riwayat arsip dokumen revisi draf laporan triwulan sasaran kinerja",
  },
]

function statusTone(
  status: HistoryRecord["status"],
): CommandPaletteItem["badgeTone"] {
  if (status === "Disetujui") return "green"
  if (status === "Revisi") return "red"
  if (status === "Menunggu") return "amber"
  return "neutral"
}

export function buildCommandPaletteItems({
  session,
  records,
  activeMenu,
}: {
  session: AuthSession
  records: HistoryRecord[]
  activeMenu: string
}): CommandPaletteItem[] {
  const items: CommandPaletteItem[] = []
  const isAdmin = session.role === "admin"
  const isPimpinan = session.role === "pimpinan"

  const menus = isAdmin ? ADMIN_PALETTE_MENUS : UNIT_PALETTE_MENUS
  for (const menu of menus) {
    items.push({
      id: `menu:${menu.label}`,
      category: "menu",
      title: menu.label,
      subtitle: menu.subtitle,
      badge: activeMenu === menu.label ? "Aktif" : "Menu",
      badgeTone: activeMenu === menu.label ? "blue" : "neutral",
      icon: menu.icon,
      keywords: `${menu.label} ${menu.subtitle} ${menu.keywords}`,
      payload: { kind: "menu", menu: menu.label },
    })
  }

  if (isAdmin) {
    items.push({
      id: "action:broadcast",
      category: "action",
      title: "Kirim Pengingat Realtime",
      subtitle: "Kirim notifikasi pengingat ke unit belum melapor atau revisi",
      badge: "Aksi",
      badgeTone: "blue",
      icon: "broadcast",
      keywords: "pengingat broadcast notifikasi reminder pesan unit",
      payload: { kind: "action", action: "broadcast" },
    })
  }

  items.push(
    {
      id: "action:help",
      category: "action",
      title: "Panduan Pengguna & SOP",
      subtitle: "Buka panduan alur kerja SIPETRI sesuai peran aktif",
      badge: "Bantuan",
      badgeTone: "neutral",
      icon: "help",
      keywords: "sop panduan bantuan dokumentasi cara pakai",
      payload: { kind: "action", action: "help" },
    },
    {
      id: "action:account",
      category: "action",
      title: "Informasi Akun & Hierarki Unit",
      subtitle: `${session.displayName} · ${session.subUnit || session.parentUnit}`,
      badge: "Akun",
      badgeTone: "neutral",
      icon: "users",
      keywords: `akun profil ${session.displayName} ${session.username} ${session.subUnit}`,
      payload: { kind: "action", action: "account" },
    },
  )

  // Documents strictly isolated by active role and session scope
  const visibleRecords = isAdmin
    ? records.filter((rec) => rec.status !== "Draf")
    : filterVisibleRecordsForSession(records, session)

  const sortedRecords = [...visibleRecords].sort((a, b) => {
    const aTs =
      (a.updatedAt ? Date.parse(a.updatedAt) : 0) ||
      parseSentAtTimestamp(a.sentAt)
    const bTs =
      (b.updatedAt ? Date.parse(b.updatedAt) : 0) ||
      parseSentAtTimestamp(b.sentAt)
    return bTs - aTs
  })

  for (const rec of sortedRecords) {
    const displayCode = formatDisplayDocumentCode(rec)
    const org = resolveOrganization(rec)
    const unitName = org?.subUnit ?? rec.subUnit ?? rec.unit
    const parentName = org?.parentUnit ?? rec.parentUnit ?? ""
    const unitMeta =
      parentName && parentName !== unitName
        ? `${unitName} (${parentName})`
        : unitName
    items.push({
      id: `doc:${rec.id}`,
      category: "document",
      title: displayCode,
      subtitle: `${rec.title} · ${unitMeta} · ${rec.period}`,
      badge: formatStatusLabel(rec.status),
      badgeTone: statusTone(rec.status),
      icon: rec.type === "Sasaran Kinerja" ? "target" : "report",
      keywords: [
        displayCode,
        rec.id,
        rec.title,
        rec.type,
        rec.period,
        unitName,
        parentName,
        rec.author ?? "",
        rec.status,
        formatStatusLabel(rec.status),
      ].join(" "),
      payload: { kind: "document", record: rec },
    })
  }

  // Unit search: all 80 units for Admin, monitored subordinate units for Pimpinan
  if (isAdmin) {
    for (const node of ORGANIZATION_NODES) {
      const parentLabel = node.parentId ?? "Pimpinan Institusi"
      items.push({
        id: `unit:${node.id}`,
        category: "unit",
        title: node.id,
        subtitle: `${node.name} · ${parentLabel}`,
        badge: node.tierLabel,
        badgeTone: "neutral",
        icon: "building",
        keywords: [
          node.id,
          node.name,
          node.username,
          node.officialCode,
          parentLabel,
          node.bidangId,
          ...(node.aliases ?? []),
        ].join(" "),
        payload: { kind: "unit", unitId: node.id, unitLabel: node.name },
      })
    }
  } else if (isPimpinan && (session.monitoredSubUnits?.length ?? 0) > 0) {
    const seen = new Set<string>()
    for (const subId of session.monitoredSubUnits ?? []) {
      const node = getOrganizationNode(subId)
      const unitId = node?.id ?? subId
      if (seen.has(unitId)) continue
      seen.add(unitId)
      const parentLabel = node?.parentId ?? session.subUnit
      items.push({
        id: `unit:${unitId}`,
        category: "unit",
        title: unitId,
        subtitle: node ? `${node.name} · ${parentLabel}` : parentLabel,
        badge: node?.tierLabel ?? "Unit Pantauan",
        badgeTone: "neutral",
        icon: "building",
        keywords: [
          unitId,
          node?.name ?? "",
          node?.officialCode ?? "",
          parentLabel,
          ...(node?.aliases ?? []),
        ].join(" "),
        payload: {
          kind: "unit",
          unitId,
          unitLabel: node?.name ?? unitId,
        },
      })
    }
  }

  return items
}

export function filterCommandPaletteItems(
  items: CommandPaletteItem[],
  rawQuery: string,
): CommandPaletteItem[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) {
    const menus = items.filter(
      (i) => i.category === "menu" || i.category === "action",
    )
    const recentDocs = items
      .filter((i) => i.category === "document")
      .slice(0, 5)
    const sampleUnits = items.filter((i) => i.category === "unit").slice(0, 5)
    return [...menus, ...recentDocs, ...sampleUnits]
  }

  const tokens = query.split(/\s+/).filter(Boolean)
  const scored: Array<{ item: CommandPaletteItem; score: number }> = []

  for (const item of items) {
    const titleLower = item.title.toLowerCase()
    const subLower = item.subtitle.toLowerCase()
    const hay = `${titleLower} ${subLower} ${item.keywords.toLowerCase()} ${(item.badge ?? "").toLowerCase()}`
    if (!tokens.every((t) => hay.includes(t))) continue

    let score = 0
    if (titleLower === query) score += 120
    else if (titleLower.startsWith(query)) score += 80
    else if (titleLower.includes(query)) score += 50
    if (subLower.includes(query)) score += 20
    if (item.category === "menu" || item.category === "action") score += 12
    else if (item.category === "document") score += 8
    scored.push({ item, score })
  }

  scored.sort((a, b) => b.score - a.score)

  const buckets: Record<CommandPaletteCategory, CommandPaletteItem[]> = {
    menu: [],
    action: [],
    document: [],
    unit: [],
  }
  const caps: Record<CommandPaletteCategory, number> = {
    menu: 7,
    action: 3,
    document: 8,
    unit: 8,
  }
  for (const { item } of scored) {
    if (buckets[item.category].length < caps[item.category]) {
      buckets[item.category].push(item)
    }
  }
  return [
    ...buckets.menu,
    ...buckets.action,
    ...buckets.document,
    ...buckets.unit,
  ]
}

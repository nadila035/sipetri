import type { UserRole } from "../types/index.ts"

const STAFF_MENU_TO_PATH: Record<string, string> = {
  Dashboard: "/dashboard",
  "Isi Sasaran Kinerja": "/sasaran-kinerja",
  "Isi Laporan Triwulan": "/laporan-triwulan",
  "Monitoring Keterlambatan": "/monitoring-keterlambatan",
  Riwayat: "/riwayat",
}

const ADMIN_MENU_TO_PATH: Record<string, string> = {
  "Dashboard Monitoring": "/admin",
  "Master Sasaran Strategis": "/admin/master-sasaran",
  "Verifikasi Sasaran Kinerja": "/admin/verifikasi-sk",
  "Verifikasi Laporan Triwulan": "/admin/verifikasi-tw",
  "Monitoring Keterlambatan": "/admin/monitoring-keterlambatan",
  "Arsip dan Rekapitulasi": "/admin/arsip",
  "Periode dan Tenggat Waktu": "/admin/periode",
  "Manajemen Akun": "/admin/manajemen-akun",
  "Integrasi API": "/admin/integrasi-api",
}

export function menuToUrlPath(
  menuLabel: string,
  role: UserRole,
  docId?: string | null,
): string {
  const map = role === "admin" ? ADMIN_MENU_TO_PATH : STAFF_MENU_TO_PATH
  const basePath =
    map[menuLabel] ?? (role === "admin" ? "/admin" : "/dashboard")
  if (docId && docId.trim()) {
    return `${basePath}?doc=${encodeURIComponent(docId.trim())}`
  }
  return basePath
}

export function parseWorkspaceLocation(
  pathname: string,
  search: string,
  role: UserRole,
): { menu: string; docId: string | null } {
  const cleanPath = (pathname || "/").replace(/\/+$/, "") || "/"
  const params = new URLSearchParams(search || "")
  let docId = params.get("doc")?.trim() || null

  const docPathMatch = cleanPath.match(/^\/dokumen\/(.+)$/)
  if (docPathMatch) {
    docId = decodeURIComponent(docPathMatch[1]).trim() || docId
    return {
      menu: role === "admin" ? "Arsip dan Rekapitulasi" : "Riwayat",
      docId,
    }
  }

  const map = role === "admin" ? ADMIN_MENU_TO_PATH : STAFF_MENU_TO_PATH
  for (const [label, path] of Object.entries(map)) {
    if (path === cleanPath) {
      return { menu: label, docId }
    }
  }

  return {
    menu: role === "admin" ? "Dashboard Monitoring" : "Dashboard",
    docId,
  }
}

export function pushWorkspaceUrl(
  menuLabel: string,
  role: UserRole,
  options?: { docId?: string | null; replace?: boolean },
) {
  if (typeof window === "undefined") return
  try {
    const target = menuToUrlPath(menuLabel, role, options?.docId)
    const current = `${window.location.pathname}${window.location.search}`
    if (current === target) return
    if (options?.replace) {
      window.history.replaceState({ menu: menuLabel, docId: options?.docId ?? null }, "", target)
    } else {
      window.history.pushState({ menu: menuLabel, docId: options?.docId ?? null }, "", target)
    }
  } catch {
    // Abaikan jika History API dibatasi.
  }
}

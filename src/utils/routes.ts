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

export const PENDING_DEEP_LINK_KEY = "sipetri-pending-deep-link-v1"

export function savePendingDeepLink(pathname: string, search: string): void {
  if (typeof sessionStorage === "undefined") return
  try {
    const cleanPath = (pathname || "/").replace(/\/+$/, "") || "/"
    const params = new URLSearchParams(search || "")
    const hasDocParam = Boolean(params.get("doc")?.trim())
    const isDocPath = /^\/dokumen\/.+$/.test(cleanPath)
    const isWorkspacePath =
      cleanPath !== "/" && cleanPath !== "/login" && (isDocPath || hasDocParam || cleanPath.startsWith("/admin") || cleanPath.startsWith("/dashboard") || cleanPath.startsWith("/riwayat") || cleanPath.startsWith("/sasaran-kinerja") || cleanPath.startsWith("/laporan-triwulan") || cleanPath.startsWith("/monitoring-keterlambatan"))
    if (isWorkspacePath) {
      sessionStorage.setItem(
        PENDING_DEEP_LINK_KEY,
        `${cleanPath}${search || ""}`,
      )
    }
  } catch {
    // Abaikan jika sessionStorage dibatasi.
  }
}

export function consumePendingDeepLink(): {
  pathname: string
  search: string
} | null {
  if (typeof sessionStorage === "undefined") return null
  try {
    const raw = sessionStorage.getItem(PENDING_DEEP_LINK_KEY)
    if (!raw) return null
    sessionStorage.removeItem(PENDING_DEEP_LINK_KEY)
    const qIdx = raw.indexOf("?")
    if (qIdx >= 0) {
      return { pathname: raw.slice(0, qIdx), search: raw.slice(qIdx) }
    }
    return { pathname: raw, search: "" }
  } catch {
    return null
  }
}

export function parseWorkspaceLocation(
  pathname: string,
  search: string,
  role: UserRole,
): { menu: string; docId: string | null; unauthorizedRoute?: boolean } {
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

  // Staff / Pimpinan trying to access /admin/* routes
  if (role !== "admin" && (cleanPath === "/admin" || cleanPath.startsWith("/admin/"))) {
    return {
      menu: docId ? "Riwayat" : "Dashboard",
      docId,
      unauthorizedRoute: !docId,
    }
  }

  const map = role === "admin" ? ADMIN_MENU_TO_PATH : STAFF_MENU_TO_PATH
  for (const [label, path] of Object.entries(map)) {
    if (path === cleanPath) {
      return { menu: label, docId }
    }
  }

  return {
    menu: docId
      ? role === "admin"
        ? "Arsip dan Rekapitulasi"
        : "Riwayat"
      : role === "admin"
        ? "Dashboard Monitoring"
        : "Dashboard",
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

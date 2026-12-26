import type { AppNotification, AuthSession } from "../types"
import { AccountMenu } from "./AccountMenu"
import { AdminNotifications } from "./AdminNotifications"
import { Icon } from "./Icon"
import { StaffNotifications } from "./StaffNotifications"

type HeaderProps = {
  active: string
  session: AuthSession
  mobileMenuOpen?: boolean
  onToggleMobileMenu?: () => void
  onOpenCommandPalette?: () => void
  onOpenHistory: () => void
  onSelectStaffNotification?: (notification: AppNotification) => void
  onOpenAdminRecord?: (menu: string, recordId: string) => void
  onOpenBroadcast?: () => void
  onOpenAccountInfo: () => void
  onOpenHelp: () => void
  onLogout: () => void
}

export function Header({
  active,
  session,
  mobileMenuOpen = false,
  onToggleMobileMenu,
  onOpenCommandPalette,
  onOpenHistory,
  onSelectStaffNotification,
  onOpenAdminRecord,
  onOpenBroadcast,
  onOpenAccountInfo,
  onOpenHelp,
  onLogout,
}: HeaderProps) {
  const role = session.role
  const isUnitRole = role !== "admin"
  const hasMonitoredUnits =
    role === "pimpinan" && (session.monitoredSubUnits?.length ?? 0) > 0
  const title = isUnitRole && active === "Riwayat" ? "Riwayat Dokumen" : active
  const rolePrefix =
    role === "pimpinan"
      ? hasMonitoredUnits
        ? "Pimpinan · Pantauan Induk & Unit"
        : "Pimpinan · Ringkasan Kinerja & Progres Tahunan"
      : ""
  const staffBreadcrumb =
    active === "Dashboard"
      ? rolePrefix || "Ringkasan Kinerja & Progres Tahunan"
      : active === "Isi Laporan Triwulan"
        ? "Pelaporan Realisasi Berkala 3 Bulan"
        : active === "Isi Sasaran Kinerja"
          ? "Perencanaan Tahunan · RKA Unit"
          : active === "Monitoring Keterlambatan"
            ? hasMonitoredUnits
              ? "Pimpinan · Pantauan Keterlambatan Induk & Unit"
              : role === "pimpinan"
                ? "Pimpinan · Pemantauan Pekerjaan Tidak Terselesaikan & Keterlambatan"
                : "Pemantauan Pekerjaan Tidak Terselesaikan & Keterlambatan"
            : active === "Riwayat"
              ? hasMonitoredUnits
                ? "Pimpinan · Arsip Dokumen Induk & Unit"
                : role === "pimpinan"
                  ? "Pimpinan · Arsip & Status Verifikasi Dokumen"
                  : "Arsip & Status Verifikasi Dokumen"
              : `Beranda / ${title}`
  const adminBreadcrumb =
    active === "Dashboard Monitoring"
      ? "Ringkasan pemantauan institusi"
      : active === "Master Sasaran Strategis"
        ? "Master Data Sasaran Strategis"
        : active === "Verifikasi Laporan Triwulan"
          ? "Antrean Laporan Triwulan"
          : active === "Verifikasi Sasaran Kinerja"
            ? "Antrean Sasaran Kinerja Tahunan"
            : active === "Monitoring Keterlambatan"
              ? "Rekap Pekerjaan Tidak Terselesaikan & Terlambat"
              : active === "Arsip dan Rekapitulasi"
                ? "Arsip Dokumen, Eviden & Ekspor Rekapitulasi"
                : active === "Periode dan Tenggat Waktu"
                  ? "Pengaturan Periode Pelaporan"
                  : active === "Manajemen Akun"
                    ? "Kelola Akun Pengguna & Log Audit"
                    : active === "Integrasi API"
                      ? "API Realtime Manajemen Risiko & BPTI"
                      : `Beranda / ${title}`
  return (
    <header className="topbar">
      <div className="topbar-heading">
        {onToggleMobileMenu && (
          <button
            type="button"
            className="topbar-mobile-menu-btn"
            aria-controls="app-sidebar"
            aria-expanded={mobileMenuOpen}
            aria-label={mobileMenuOpen ? "Tutup menu navigasi" : "Buka menu navigasi"}
            onClick={onToggleMobileMenu}
          >
            <Icon name={mobileMenuOpen ? "x" : "sidebarOpen"} size={18} />
            <span>Menu</span>
          </button>
        )}
        <div className="topbar-heading-copy">
          <div className="page-title">{title}</div>
          <div className="breadcrumb">
            {isUnitRole ? staffBreadcrumb : adminBreadcrumb}
          </div>
        </div>
      </div>
      <div className="topbar-actions">
        {onOpenCommandPalette && (
          <button
            type="button"
            className="topbar-search-btn"
            aria-label="Pencarian cepat (Ctrl+K)"
            title="Pencarian cepat menu, unit, dan dokumen (Ctrl+K)"
            onClick={onOpenCommandPalette}
          >
            <Icon name="search" size={16} />
            <span className="topbar-search-label">Cari cepat...</span>
            <kbd className="topbar-search-kbd" aria-hidden="true">
              Ctrl K
            </kbd>
          </button>
        )}
        {role === "admin" && onOpenBroadcast && (
          <button
            type="button"
            className="topbar-broadcast-btn"
            aria-label="Kirim pengingat realtime"
            title="Kirim pengingat realtime ke unit"
            onClick={onOpenBroadcast}
          >
            <Icon name="broadcast" size={17} />
          </button>
        )}
        {role === "admin" ? (
          <AdminNotifications onSelectRecord={onOpenAdminRecord} />
        ) : (
          <StaffNotifications
            onSelectNotification={onSelectStaffNotification}
            onOpenHistory={onOpenHistory}
          />
        )}
        <AccountMenu
          session={session}
          variant="topbar"
          onOpenAccountInfo={onOpenAccountInfo}
          onOpenHelp={onOpenHelp}
          onLogout={onLogout}
        />
      </div>
    </header>
  )
}
export default Header

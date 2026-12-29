import type { AppNotification, AuthSession } from "../types"
import { useReporting } from "../ReportingContext"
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
  const { data } = useReporting()
  const role = session.role
  const isUnitRole = role !== "admin"
  const title = isUnitRole && active === "Riwayat" ? "Riwayat Dokumen" : active
  const breadcrumbRoot = isUnitRole ? "Beranda" : "Panel Admin"
  const activePeriodLabel = `Triwulan ${data.quarter} · ${data.year}`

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
          <nav className="breadcrumb" aria-label="Lokasi halaman">
            <span>{breadcrumbRoot}</span>
            <span className="breadcrumb-sep" aria-hidden="true">
              /
            </span>
            <span className="breadcrumb-current">{title}</span>
          </nav>
        </div>
      </div>
      <div className="topbar-actions">
        {onOpenCommandPalette && (
          <button
            type="button"
            className="topbar-search-btn"
            aria-label="Cari laporan (Ctrl+K atau Command+K)"
            title="Cari laporan, menu, atau unit (Ctrl+K / ⌘K)"
            onClick={onOpenCommandPalette}
          >
            <span className="topbar-search-left">
              <Icon name="search" size={18} />
              <span className="topbar-search-label">Cari laporan...</span>
            </span>
            <kbd className="topbar-search-kbd" aria-hidden="true">
              <svg
                className="topbar-cmd-icon"
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z" />
              </svg>
              <span>K</span>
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
        {isUnitRole && (
          <div
            className="topbar-period-pill"
            title={`Periode aktif sistem: ${activePeriodLabel}`}
          >
            <Icon name="calendar" size={18} />
            <span>{activePeriodLabel}</span>
          </div>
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

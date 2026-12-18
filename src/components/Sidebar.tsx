import type { RefObject } from "react"
import { Icon } from "./Icon"
import { AccountMenu } from "./AccountMenu"
import type { AuthSession, IconName, NavItem } from "../types"
import { adminMenus } from "../pages/Admin"
import { useReporting } from "../ReportingContext"
import { filterRecordsForSession, getSessionLockedOrganization } from "../utils/auth"
import { getUnitAnnualPrerequisiteState } from "../utils/annualSources"
import {
  collectLateTriwulanItems,
  computeMonitoringSummaryCounts,
} from "../utils/lateMonitoring"

export const navItems: NavItem[] = [
  { label: "Dashboard", icon: "grid" },
  { label: "Isi Sasaran Kinerja", icon: "target" },
  { label: "Isi Laporan Triwulan", icon: "report" },
  { label: "Monitoring Keterlambatan", icon: "clock" },
  { label: "Riwayat", icon: "history" },
]

const ADMIN_MENU_ICONS: Record<string, IconName> = {
  "Dashboard Monitoring": "chart",
  "Master Sasaran Strategis": "layers",
  "Verifikasi Sasaran Kinerja": "target",
  "Verifikasi Laporan Triwulan": "report",
  "Monitoring Keterlambatan": "clock",
  "Arsip dan Rekapitulasi": "history",
  "Periode dan Tenggat Waktu": "calendar",
  "Manajemen Akun": "users",
  "Integrasi API": "plug",
}

type SidebarProps = {
  active: string
  session: AuthSession
  collapsed?: boolean
  onToggleSidebar: () => void
  collapseBtnRef?: RefObject<HTMLButtonElement | null>
  expandBtnRef?: RefObject<HTMLButtonElement | null>
  onSelectMenu: (label: string) => void
  onOpenAccountInfo: () => void
  onOpenHelp: () => void
  onLogout: () => void
}

export function Sidebar({
  active,
  session,
  collapsed = false,
  onToggleSidebar,
  collapseBtnRef,
  expandBtnRef,
  onSelectMenu,
  onOpenAccountInfo,
  onOpenHelp,
  onLogout,
}: SidebarProps) {
  const { data, nowMs, directoryVersion } = useReporting()
  const lockedOrg = getSessionLockedOrganization(session)
  const unitRecords = filterRecordsForSession(data.records, session)
  const isUnitRole = session.role !== "admin"

  const activeYearRecords = unitRecords.filter((record) =>
    record.period.includes(data.year),
  )
  const lockedSasaranPeriods = new Set(
    activeYearRecords
      .filter(
        (record) =>
          record.type === "Sasaran Kinerja" &&
          (record.status === "Disetujui" || record.status === "Menunggu"),
      )
      .map((record) => record.period),
  )
  const lockedTriwulanPeriods = new Set(
    activeYearRecords
      .filter(
        (record) =>
          record.type === "Laporan Triwulan" &&
          !record.unsubmittedClosed &&
          (record.status === "Disetujui" || record.status === "Menunggu"),
      )
      .map((record) => record.period),
  )
  const hasDraftRealContent = (record: (typeof activeYearRecords)[number]) => {
    if (record.type === "Laporan Triwulan" && record.triwulanPrograms?.length) {
      return record.triwulanPrograms.some((p) =>
        p.sasaranList.some(
          (s) =>
            !s.isLockedCompleted &&
            Boolean(
              s.stage.trim() ||
                s.realization.trim() ||
                (s.percentage.trim() && s.percentage.trim() !== "0") ||
                s.evidence.trim() ||
                s.evidenceFile,
            ),
        ),
      )
    }
    if (record.type === "Sasaran Kinerja" && record.criteriaData?.length) {
      return record.criteriaData.some((c) =>
        (c.strategies ?? [c.strategy]).some((st) =>
          st.programs.some(
            (p) =>
              Boolean(p.name.trim()) ||
              (p.sasaranList ?? []).some((s) => Boolean(s.sasaran.trim())),
          ),
        ),
      )
    }
    return record.items.some((i) => Boolean(i.value?.trim()))
  }
  const hasTriwulanDraft = activeYearRecords.some(
    (record) =>
      record.type === "Laporan Triwulan" &&
      record.status === "Draf" &&
      record.period === `Triwulan ${data.quarter} · ${data.year}` &&
      !lockedTriwulanPeriods.has(record.period) &&
      hasDraftRealContent(record),
  )
  const hasSasaranDraft = activeYearRecords.some(
    (record) =>
      record.type === "Sasaran Kinerja" &&
      record.status === "Draf" &&
      record.period === `Tahun ${data.year}` &&
      !lockedSasaranPeriods.has(record.period) &&
      hasDraftRealContent(record),
  )

  const prereq = isUnitRole
    ? getUnitAnnualPrerequisiteState(
      data.records,
      data.year,
      lockedOrg.subUnit,
    )
    : { status: "approved" as const, canAccessTriwulan: true }

  const isTriwulanNavLocked = isUnitRole && !prereq.canAccessTriwulan

  const isPimpinan = session.role === "pimpinan"
  const monitoredSubUnits = session.monitoredSubUnits ?? []
  const hasMonitoredUnits = isPimpinan && monitoredSubUnits.length > 0

  void directoryVersion
  const overdueCount = computeMonitoringSummaryCounts(
    collectLateTriwulanItems({
      records: data.records,
      periods: data.periods,
      year: data.year,
      activeYear: data.year,
      activeQuarter: data.quarter,
      deletedYears: data.deletedYears,
      sessionSubUnit:
        isUnitRole && !hasMonitoredUnits ? lockedOrg.subUnit : undefined,
      sessionSubUnits: hasMonitoredUnits
        ? [lockedOrg.subUnit, ...monitoredSubUnits]
        : undefined,
      excludeDraftForSubUnits: hasMonitoredUnits
        ? monitoredSubUnits
        : undefined,
      nowMs,
    }),
  ).attentionCount

  const menuGroups: Array<{ title: string; items: NavItem[] }> =
    session.role === "admin"
      ? [
        {
          title: "Pemantauan",
          items: adminMenus
            .filter((label) =>
              ["Dashboard Monitoring", "Monitoring Keterlambatan"].includes(
                label,
              ),
            )
            .map((label) => ({
              label,
              icon: ADMIN_MENU_ICONS[label] ?? "grid",
            })),
        },
        {
          title: "Verifikasi & Master",
          items: adminMenus
            .filter((label) =>
              [
                "Master Sasaran Strategis",
                "Verifikasi Sasaran Kinerja",
                "Verifikasi Laporan Triwulan",
              ].includes(label),
            )
            .map((label) => ({
              label,
              icon: ADMIN_MENU_ICONS[label] ?? "grid",
            })),
        },
        {
          title: "Arsip & Pengaturan",
          items: adminMenus
            .filter((label) =>
              [
                "Arsip dan Rekapitulasi",
                "Periode dan Tenggat Waktu",
                "Manajemen Akun",
                "Integrasi API",
              ].includes(label),
            )
            .map((label) => ({
              label,
              icon: ADMIN_MENU_ICONS[label] ?? "grid",
            })),
        },
      ]
      : [
        {
          title: "Perencanaan & Pelaporan",
          items: navItems.slice(0, 3),
        },
        {
          title: "Pemantauan & Arsip",
          items: navItems.slice(3),
        },
      ]

  return (
    <aside id="app-sidebar" className="sidebar">
      <div className="brand">
        <button
          ref={expandBtnRef}
          type="button"
          className="sidebar-expand-btn"
          aria-controls="app-sidebar"
          aria-expanded={!collapsed}
          aria-label="Buka sidebar"
          title="Buka sidebar"
          onClick={onToggleSidebar}
        >
          <img
            className="sidebar-expand-logo"
            src="/logo_itpln.png"
            alt="Logo ITPLN"
            width={34}
            height={34}
          />
          <span className="sidebar-expand-icon" aria-hidden="true">
            <Icon name="sidebarOpen" size={19} />
          </span>
        </button>

        <img
          className="brand-logo"
          src="/logo_itpln.png"
          alt="Logo ITPLN"
          width={34}
          height={34}
        />
        <div className="brand-copy">
          <div className="brand-name">SIPETRI</div>
          <div className="brand-subtitle">Pelaporan Triwulan ITPLN</div>
        </div>
        <button
          ref={collapseBtnRef}
          type="button"
          className="sidebar-collapse-btn"
          aria-controls="app-sidebar"
          aria-expanded={!collapsed}
          aria-label="Tutup sidebar"
          title="Tutup sidebar"
          onClick={onToggleSidebar}
        >
          <span className="sidebar-collapse-icon-idle" aria-hidden="true">
            <Icon name="sidebarPanel" size={18} />
          </span>
          <span className="sidebar-collapse-icon-hover" aria-hidden="true">
            <Icon name="sidebarClose" size={18} />
          </span>
        </button>
      </div>

      <div className="sidebar-body">
        <nav className="side-nav" aria-label="Menu utama">
          {menuGroups.map((group) => (
            <div className="nav-section-group" key={group.title}>
              <div className="nav-section-label">{group.title}</div>
              {group.items.map((item) => {
                const isLockedTriwulan =
                  item.label === "Isi Laporan Triwulan" && isTriwulanNavLocked
                const showIndicatorDot =
                  isUnitRole &&
                  !isLockedTriwulan &&
                  ((item.label === "Isi Laporan Triwulan" && hasTriwulanDraft) ||
                    (item.label === "Isi Sasaran Kinerja" && hasSasaranDraft))
                const showLateBadge =
                  item.label === "Monitoring Keterlambatan" && overdueCount > 0

                const lockTooltip = `Terkunci: Lengkapi pemilihan sasaran strategis & program kerja dan pastikan Sasaran Kinerja Tahun ${data.year} berstatus "Sudah Dilaporkan" dari Admin terlebih dahulu.`
                const navTooltip = isLockedTriwulan
                  ? lockTooltip
                  : showLateBadge
                    ? `${item.label} (${overdueCount} item)`
                    : showIndicatorDot
                      ? `${item.label} (Ada Draf)`
                      : item.label

                return (
                  <button
                    key={item.label}
                    type="button"
                    disabled={isLockedTriwulan}
                    aria-label={
                      isLockedTriwulan
                        ? `${item.label} (${lockTooltip})`
                        : item.label
                    }
                    aria-current={active === item.label ? "page" : undefined}
                    title={navTooltip}
                    className={[
                      "nav-item",
                      active === item.label && "active",
                      isLockedTriwulan && "is-locked-nav",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onClick={() => {
                      if (isLockedTriwulan) return
                      onSelectMenu(item.label)
                    }}
                  >
                    <Icon name={item.icon} />
                    <span className="nav-item-label">{item.label}</span>
                    {isLockedTriwulan && (
                      <span className="nav-lock-tag" aria-hidden="true">
                        <Icon name="lock" size={13} />
                      </span>
                    )}
                    {showLateBadge && (
                      <span
                        className={`nav-count-pill${overdueCount >= 10 ? " is-multi" : ""}`}
                        aria-label={`${overdueCount} item terlambat atau tidak terselesaikan`}
                      >
                        {overdueCount}
                      </span>
                    )}
                    {showIndicatorDot && (
                      <span className="nav-draft-tag">Draf</span>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
      </div>

      <AccountMenu
        session={session}
        variant="sidebar"
        onOpenAccountInfo={onOpenAccountInfo}
        onOpenHelp={onOpenHelp}
        onLogout={onLogout}
      />
    </aside>
  )
}
export default Sidebar

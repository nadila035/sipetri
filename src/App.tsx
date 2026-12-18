import { useEffect, useRef, useState } from "react"
import { AnimatePresence, MotionConfig, motion } from "motion/react"
import { confirmNavigation } from "./utils/useUnsavedChanges"
import {
  refreshScrollLayout,
  scrollToTarget,
  usePageMotion,
  useSmoothScroll,
} from "./utils/useMotion"
import { Icon } from "./components/Icon"
import { Sidebar } from "./components/Sidebar"
import { Header } from "./components/Header"
import { AccountInfoModal, HelpGuideModal } from "./components/AccountModals"
import { CommandPaletteModal } from "./components/CommandPaletteModal"
import type { CommandPaletteItem } from "./utils/commandPalette"
import { Dashboard } from "./pages/Dashboard"
import { InputLaporanTriwulan } from "./pages/InputLaporanTriwulan"
import { InputSasaranKinerja } from "./pages/InputSasaranKinerja"
import { LateMonitoringPage } from "./components/LateMonitoringPage"
import { RiwayatLaporan, initialHistory } from "./pages/RiwayatLaporan"
import { LoginPage } from "./pages/LoginPage"
import { PortalPage } from "./pages/PortalPage"
import { AuthProvider, useAuth } from "./AuthContext"
import { ReportingProvider, useReporting } from "./ReportingContext"
import { Admin } from "./pages/Admin"
import {
  AdminReminderModal,
  type ReminderPresetRequest,
} from "./components/AdminReminderCenter"
import { StaffReminderBanner } from "./components/StaffReminderBanner"
import {
  acknowledgeStoredNotifications,
  appendNotifications,
  createAppNotification,
  isAdminReminderActive,
  isNotificationReadForUnit,
  NOTIFICATION_CATEGORY_LABELS,
} from "./utils/notifications"
import {
  consumePendingDeepLink,
  parseWorkspaceLocation,
  pushWorkspaceUrl,
  savePendingDeepLink,
} from "./utils/routes"
import { localNotificationTransport } from "./utils/notificationTransport"
import { canNotificationReachSession, getUserReadStorageKey } from "./utils/auth"
import type {
  AppNotification,
  AuthSession,
  BroadcastPresetOptions,
  HistoryRecord,
  HistoryStatus,
  NoticeTone,
  NotificationPriority,
  NotificationTargetScope,
  NotifyFn,
} from "./types"

type NoticeState = {
  id: number
  message: string
  tone: NoticeTone
  targetMenu?: string
  priority?: NotificationPriority
}

type ViewportMode = "desktop" | "tablet" | "mobile"

const SIDEBAR_STORAGE_KEY = "sipetri-sidebar-collapsed-v1"

function readViewportMode(): ViewportMode {
  if (typeof window === "undefined") return "desktop"
  if (window.matchMedia("(max-width: 760px)").matches) return "mobile"
  if (window.matchMedia("(max-width: 1000px)").matches) return "tablet"
  return "desktop"
}

function readInitialSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

function AppWorkspace({
  session,
  onLogout,
}: {
  session: AuthSession
  onLogout: () => void
}) {
  const {
    data,
    saveStateNow,
    syncError,
    syncStatus,
    dbHealth,
    retrySync,
    initialStateLoaded,
  } = useReporting()
  const {
    updateSession,
    multiTabWarning,
    dismissMultiTabWarning,
    sessionMismatch,
    acceptSessionSwitch,
  } = useAuth()
  const role = session.role
  const initialRoute = (() => {
    if (typeof window === "undefined") {
      return {
        menu: role === "admin" ? "Dashboard Monitoring" : "Dashboard",
        docId: null as string | null,
        unauthorizedRoute: false,
      }
    }
    const pending = consumePendingDeepLink()
    const pathname = pending?.pathname ?? window.location.pathname
    const search = pending?.search ?? window.location.search
    return parseWorkspaceLocation(pathname, search, role)
  })()
  const noticeIdRef = useRef(0)
  const [active, setActive] = useState(initialRoute.menu)
  const [notice, setNotice] = useState<NoticeState | null>(() =>
    initialRoute.unauthorizedRoute
      ? {
          id: ++noticeIdRef.current,
          message:
            "Akses ditolak: tautan halaman tersebut khusus untuk akun Admin.",
          tone: "error",
        }
      : null,
  )
  const [resumeDraftId, setResumeDraftId] = useState<string | null>(null)
  const [requestedTriwulanPeriod, setRequestedTriwulanPeriod] = useState<{
    year: string
    quarter: string
    seq: number
  } | null>(null)
  const [formSession, setFormSession] = useState(0)
  const [historyStatusFilter, setHistoryStatusFilter] = useState<
    "Semua" | HistoryStatus
  >("Semua")
  const [historyScopeFilter, setHistoryScopeFilter] = useState<
    "all" | "own" | "children"
  >("all")
  const [historySession, setHistorySession] = useState(0)
  const [adminRecordRequest, setAdminRecordRequest] = useState<{
    id: string
    seq: number
  } | null>(() =>
    role === "admin" && initialRoute.docId
      ? { id: initialRoute.docId, seq: 1 }
      : null,
  )
  const [adminUnitRequest, setAdminUnitRequest] = useState<{
    unit: string
    seq: number
  } | null>(null)
  const [staffRecordRequest, setStaffRecordRequest] = useState<{
    id: string
    seq: number
    revise?: boolean
  } | null>(() =>
    role !== "admin" && initialRoute.docId
      ? { id: initialRoute.docId, seq: 1 }
      : null,
  )
  const [staffUnitRequest, setStaffUnitRequest] = useState<{
    unit: string
    seq: number
  } | null>(null)
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [accountInfoOpen, setAccountInfoOpen] = useState(false)
  const [helpGuideOpen, setHelpGuideOpen] = useState(false)
  const [broadcastOpen, setBroadcastOpen] = useState(false)
  const [broadcastPreset, setBroadcastPreset] =
    useState<ReminderPresetRequest>(null)
  const broadcastPresetSeqRef = useRef(0)
  const [viewportMode, setViewportMode] =
    useState<ViewportMode>(readViewportMode)
  const [desktopCollapsed, setDesktopCollapsed] = useState(
    readInitialSidebarCollapsed,
  )
  const [tabletDrawerOpen, setTabletDrawerOpen] = useState(false)
  const seenNotificationIdsRef = useRef<Set<string> | null>(null)
  const collapseBtnRef = useRef<HTMLButtonElement>(null)
  const expandBtnRef = useRef<HTMLButtonElement>(null)
  const mountedRef = useRef(false)
  const content = useRef<HTMLDivElement>(null)
  const routeKey = `${session.userId}:${role}:${active}`
  useSmoothScroll(routeKey)
  usePageMotion(content, routeKey)

  // Synchronize URL bar with active workspace route and handle browser Back/Forward
  const urlInitializedRef = useRef(false)
  useEffect(() => {
    const activeDocId =
      role === "admin"
        ? adminRecordRequest?.id ?? null
        : staffRecordRequest?.id ?? null
    pushWorkspaceUrl(active, role, {
      docId: activeDocId,
      replace: !urlInitializedRef.current,
    })
    urlInitializedRef.current = true
  }, [active, role, adminRecordRequest?.id, staffRecordRequest?.id])

  useEffect(() => {
    if (typeof window === "undefined") return
    const handlePopState = () => {
      const parsed = parseWorkspaceLocation(
        window.location.pathname,
        window.location.search,
        role,
      )
      setActive(parsed.menu)
      if (parsed.docId) {
        if (role === "admin") {
          setAdminRecordRequest((prev) => ({
            id: parsed.docId!,
            seq: (prev?.seq ?? 0) + 1,
          }))
        } else {
          setStaffRecordRequest((prev) => ({
            id: parsed.docId!,
            seq: (prev?.seq ?? 0) + 1,
          }))
        }
      } else {
        setAdminRecordRequest(null)
        setStaffRecordRequest(null)
      }
    }
    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [role])

  useEffect(() => {
    if (typeof window === "undefined") return
    const mobileQuery = window.matchMedia("(max-width: 760px)")
    const tabletQuery = window.matchMedia("(max-width: 1000px)")
    const syncViewportMode = () => {
      const next = readViewportMode()
      setViewportMode(next)
      if (next === "desktop") {
        setTabletDrawerOpen(false)
      }
    }
    syncViewportMode()
    mobileQuery.addEventListener("change", syncViewportMode)
    tabletQuery.addEventListener("change", syncViewportMode)
    return () => {
      mobileQuery.removeEventListener("change", syncViewportMode)
      tabletQuery.removeEventListener("change", syncViewportMode)
    }
  }, [])

  useEffect(() => {
    if (viewportMode === "desktop" || !tabletDrawerOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      setTabletDrawerOpen(false)
      requestAnimationFrame(() => expandBtnRef.current?.focus())
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [tabletDrawerOpen, viewportMode])

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      return
    }
    if (viewportMode !== "desktop") return
    const timer = window.setTimeout(() => {
      refreshScrollLayout()
    }, 240)
    return () => window.clearTimeout(timer)
  }, [desktopCollapsed, viewportMode])

  const isSidebarOpen =
    viewportMode === "desktop" ? !desktopCollapsed : tabletDrawerOpen
  const isSidebarCollapsed = viewportMode !== "mobile" && !isSidebarOpen

  const handleToggleSidebar = () => {
    const activeEl = document.activeElement
    const wasCollapseBtn = activeEl === collapseBtnRef.current
    const wasExpandBtn = activeEl === expandBtnRef.current
    const focusTargetAfterToggle = (opening: boolean) => {
      if (!wasCollapseBtn && !wasExpandBtn) return
      requestAnimationFrame(() => {
        if (opening) {
          collapseBtnRef.current?.focus()
        } else {
          expandBtnRef.current?.focus()
        }
      })
    }

    if (viewportMode === "desktop") {
      const nextCollapsed = !desktopCollapsed
      setDesktopCollapsed(nextCollapsed)
      try {
        window.localStorage.setItem(
          SIDEBAR_STORAGE_KEY,
          nextCollapsed ? "1" : "0",
        )
      } catch {
        // Abaikan jika penyimpanan lokal dibatasi.
      }
      focusTargetAfterToggle(!nextCollapsed)
    } else {
      const nextOpen = !tabletDrawerOpen
      setTabletDrawerOpen(nextOpen)
      focusTargetAfterToggle(nextOpen)
    }
  }

  const notify: NotifyFn = (message, tone = "success") => {
    setNotice(
      message
        ? { id: ++noticeIdRef.current, message, tone }
        : null,
    )
  }

  useEffect(() => {
    if (!notice) return
    const durationMs =
      notice.tone === "error" || notice.priority === "urgent" ? 9000 : 5500
    const timer = window.setTimeout(() => {
      setNotice((current) => (current?.id === notice.id ? null : current))
    }, durationMs)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!initialStateLoaded) return
    const list = data.notifications ?? []
    if (seenNotificationIdsRef.current === null) {
      seenNotificationIdsRef.current = new Set(list.map((item) => item.id))
      return
    }
    const unitKey = session.subUnit || session.username
    const createdAtMs = session.createdAt ? Date.parse(session.createdAt) : NaN
    const incoming = list.filter((item) => {
      if (!canNotificationReachSession(item, session)) return false
      if (isNotificationReadForUnit(item, role === "admin" ? null : unitKey)) {
        return false
      }
      if (item.category === "admin_reminder" && !isAdminReminderActive(item)) {
        return false
      }
      if (
        item.category === "password_changed" &&
        item.actor &&
        (item.actor.trim().toLowerCase() ===
          (session.displayName || "").trim().toLowerCase() ||
          item.actor.trim().toLowerCase() ===
            session.username.trim().toLowerCase())
      ) {
        return false
      }
      if (!Number.isNaN(createdAtMs) && item.createdAt) {
        const itemMs = Date.parse(item.createdAt)
        if (!Number.isNaN(itemMs) && itemMs < createdAtMs) return false
      }
      return !seenNotificationIdsRef.current!.has(item.id)
    })
    if (incoming.length === 0) return
    for (const item of incoming) {
      seenNotificationIdsRef.current.add(item.id)
    }
    const latest = incoming[0]
    const senderLabel = role !== "admin" ? "Admin" : "Staf"
    const categoryLabel = NOTIFICATION_CATEGORY_LABELS[latest.category]
    const summary =
      latest.category === "admin_reminder"
        ? incoming.length === 1
          ? `${latest.priority === "urgent" ? "Pengingat mendesak" : latest.priority === "important" ? "Pengingat penting" : "Pengingat baru"}: ${latest.title}`
          : `${incoming.length} pengingat baru dari Admin (${latest.title})`
        : incoming.length === 1
          ? `Notifikasi baru dari ${senderLabel}: ${categoryLabel} - ${latest.title}`
          : `${incoming.length} notifikasi baru dari ${senderLabel} (terbaru: ${categoryLabel} - ${latest.title})`
    setNotice({
      id: ++noticeIdRef.current,
      message: summary,
      tone: "info",
      targetMenu:
        role !== "admin" && incoming.length === 1 ? latest.targetMenu : undefined,
      priority:
        latest.category === "admin_reminder" ? latest.priority : undefined,
    })
  }, [data.notifications, role, session, initialStateLoaded])

  const handleAcknowledgeReminder = async (id: string) => {
    const acknowledgedAt = new Date().toISOString()
    const acknowledgedBy = session.displayName || "Staf Unit"
    const unitKey = session.subUnit || session.username
    const saved = await saveStateNow((current) => ({
      ...current,
      notifications: acknowledgeStoredNotifications(
        current.notifications,
        "staff",
        [id],
        acknowledgedBy,
        acknowledgedAt,
        unitKey,
      ),
    }))
    if (!saved.ok) {
      notify(
        saved.error ||
          "Gagal menyimpan konfirmasi pengingat ke server. Silakan coba lagi.",
        "error",
      )
      return
    }
    const userReadKey = getUserReadStorageKey(session)
    try {
      const existing: unknown = JSON.parse(
        localStorage.getItem(userReadKey) ?? "[]",
      )
      const list = Array.isArray(existing)
        ? existing.filter((item): item is string => typeof item === "string")
        : []
      localStorage.setItem(
        userReadKey,
        JSON.stringify([...new Set([...list, id])]),
      )
      window.dispatchEvent(new Event("sipetri-read-ids-changed"))
    } catch {
      // Abaikan jika penyimpanan baca lokal tidak tersedia.
    }
    localNotificationTransport.publishEvent({
      type: "reminder_acknowledged",
      notificationIds: [id],
      acknowledgedAt,
      acknowledgedBy,
    })
  }

  const selectMenu = (label: string) => {
    if (label === active) {
      if (label === "Isi Laporan Triwulan" || label === "Isi Sasaran Kinerja") {
        if (!confirmNavigation()) return
        setResumeDraftId(null)
        setRequestedTriwulanPeriod(null)
        setStaffRecordRequest(null)
        setFormSession((value) => value + 1)
        setNotice(null)
      }
      setTabletDrawerOpen(false)
      return
    }
    if (!confirmNavigation()) return
    setResumeDraftId(null)
    setRequestedTriwulanPeriod(null)
    setStaffRecordRequest(null)
    setAdminRecordRequest(null)
    setFormSession((value) => value + 1)
    setHistoryStatusFilter("Semua")
    setHistoryScopeFilter("all")
    setHistorySession((value) => value + 1)
    setActive(label)
    setNotice(null)
    setTabletDrawerOpen(false)
  }

  const openTriwulanPeriod = (targetYear: string, targetQuarter: string) => {
    if (!confirmNavigation()) return
    setResumeDraftId(null)
    setStaffRecordRequest(null)
    setRequestedTriwulanPeriod((prev) => ({
      year: targetYear,
      quarter: targetQuarter,
      seq: (prev?.seq ?? 0) + 1,
    }))
    setFormSession((value) => value + 1)
    setActive("Isi Laporan Triwulan")
    setNotice(null)
    setTabletDrawerOpen(false)
  }

  const openRevisionHistory = () => {
    if (!confirmNavigation()) return
    setResumeDraftId(null)
    setStaffRecordRequest(null)
    setFormSession((value) => value + 1)
    setHistoryStatusFilter("Revisi")
    setHistoryScopeFilter("own")
    setHistorySession((value) => value + 1)
    setActive("Riwayat")
    setNotice(null)
    setTabletDrawerOpen(false)
  }

  const openWaitingHistory = (scope: "all" | "children") => {
    if (!confirmNavigation()) return
    setResumeDraftId(null)
    setStaffRecordRequest(null)
    setFormSession((value) => value + 1)
    setHistoryStatusFilter("Menunggu")
    setHistoryScopeFilter(scope)
    setHistorySession((value) => value + 1)
    setActive("Riwayat")
    setNotice(null)
    setTabletDrawerOpen(false)
  }

  const handleSelectStaffNotification = (notification: AppNotification) => {
    if (role === "admin") return
    if (!confirmNavigation()) return
    setResumeDraftId(null)
    setFormSession((value) => value + 1)
    setNotice(null)
    setTabletDrawerOpen(false)
    const targetMenu = notification.targetMenu || "Riwayat"
    if (targetMenu === "Riwayat" || notification.recordId) {
      setHistoryStatusFilter(
        notification.category === "admin_reminder" &&
          notification.targetScope === "revision_only"
          ? "Revisi"
          : "Semua",
      )
      setHistoryScopeFilter("all")
      setHistorySession((value) => value + 1)
      setActive("Riwayat")
      if (notification.recordId) {
        setStaffRecordRequest((current) => ({
          id: notification.recordId!,
          seq: (current?.seq ?? 0) + 1,
          revise: Boolean(notification.openRevision),
        }))
      } else {
        setStaffRecordRequest(null)
      }
      return
    }
    setStaffRecordRequest(null)
    setActive(targetMenu)
  }

  const continueDraft = (record: HistoryRecord) => {
    setResumeDraftId(record.id)
    setStaffRecordRequest(null)
    setFormSession((value) => value + 1)
    setActive(
      record.type === "Sasaran Kinerja"
        ? "Isi Sasaran Kinerja"
        : "Isi Laporan Triwulan",
    )
    setNotice(null)
  }

  const openStaffDocument = (recordId: string) => {
    if (!confirmNavigation()) return
    setTabletDrawerOpen(false)
    setHistoryStatusFilter("Semua")
    setHistoryScopeFilter("all")
    setHistorySession((value) => value + 1)
    setActive("Riwayat")
    setNotice(null)
    setStaffRecordRequest((current) => ({
      id: recordId,
      seq: (current?.seq ?? 0) + 1,
    }))
  }

  const openAdminBroadcast = (
    preset?: NotificationTargetScope | BroadcastPresetOptions,
  ) => {
    if (role !== "admin") return
    if (preset) {
      const normalized: BroadcastPresetOptions =
        typeof preset === "string" ? { scope: preset } : preset
      broadcastPresetSeqRef.current += 1
      const nextSeq = broadcastPresetSeqRef.current
      setBroadcastPreset({
        ...normalized,
        seq: nextSeq,
      })
    } else {
      setBroadcastPreset(null)
    }
    setBroadcastOpen(true)
  }

  useEffect(() => {
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        if (
          document.querySelector(".sop-guide-overlay, .sop-print-overlay")
        ) {
          return
        }
        event.preventDefault()
        setCommandPaletteOpen((prev) => !prev)
      }
    }
    window.addEventListener("keydown", handleGlobalShortcut)
    return () => window.removeEventListener("keydown", handleGlobalShortcut)
  }, [])

  const handleSelectCommandPaletteItem = (item: CommandPaletteItem) => {
    setCommandPaletteOpen(false)
    const { payload } = item
    if (payload.kind === "menu") {
      selectMenu(payload.menu)
      return
    }
    if (payload.kind === "action") {
      if (payload.action === "broadcast") {
        openAdminBroadcast()
      } else if (payload.action === "help") {
        setBroadcastOpen(false)
        setAccountInfoOpen(false)
        setHelpGuideOpen(true)
      } else if (payload.action === "account") {
        setBroadcastOpen(false)
        setHelpGuideOpen(false)
        setAccountInfoOpen(true)
      }
      return
    }
    if (payload.kind === "document") {
      const rec = payload.record
      if (role === "admin") {
        if (!confirmNavigation()) return
        setTabletDrawerOpen(false)
        const targetMenu =
          rec.status === "Menunggu"
            ? rec.type === "Sasaran Kinerja"
              ? "Verifikasi Sasaran Kinerja"
              : "Verifikasi Laporan Triwulan"
            : "Arsip dan Rekapitulasi"
        if (targetMenu !== active) {
          setActive(targetMenu)
          setNotice(null)
        }
        setAdminRecordRequest((current) => ({
          id: rec.id,
          seq: (current?.seq ?? 0) + 1,
        }))
        return
      }
      if (rec.status === "Draf") {
        if (!confirmNavigation()) return
        continueDraft(rec)
        return
      }
      openStaffDocument(rec.id)
      return
    }
    if (payload.kind === "unit") {
      if (!confirmNavigation()) return
      setTabletDrawerOpen(false)
      if (role === "admin") {
        setActive("Arsip dan Rekapitulasi")
        setNotice(null)
        setAdminUnitRequest((current) => ({
          unit: payload.unitId,
          seq: (current?.seq ?? 0) + 1,
        }))
        return
      }
      setHistoryStatusFilter("Semua")
      setHistoryScopeFilter("all")
      setStaffRecordRequest(null)
      setHistorySession((value) => value + 1)
      setActive("Riwayat")
      setNotice(null)
      setStaffUnitRequest((current) => ({
        unit: payload.unitId,
        seq: (current?.seq ?? 0) + 1,
      }))
    }
  }

  return (
    <div
      className={`app-shell${isSidebarCollapsed ? " is-sidebar-collapsed" : ""}${
        viewportMode === "tablet" && tabletDrawerOpen
          ? " is-tablet-drawer-open"
          : ""
      }${
        viewportMode === "mobile" && tabletDrawerOpen
          ? " is-mobile-drawer-open"
          : ""
      }`}
    >
      <Sidebar
        active={active}
        session={session}
        collapsed={isSidebarCollapsed}
        onToggleSidebar={handleToggleSidebar}
        collapseBtnRef={collapseBtnRef}
        expandBtnRef={expandBtnRef}
        onSelectMenu={selectMenu}
        onOpenAccountInfo={() => {
          setTabletDrawerOpen(false)
          setAccountInfoOpen(true)
        }}
        onOpenHelp={() => {
          setTabletDrawerOpen(false)
          setHelpGuideOpen(true)
        }}
        onLogout={onLogout}
      />

      {viewportMode !== "desktop" && tabletDrawerOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setTabletDrawerOpen(false)}
        />
      )}

      <main className="main">
        <Header
          active={active}
          session={session}
          mobileMenuOpen={viewportMode === "mobile" && tabletDrawerOpen}
          onToggleMobileMenu={
            viewportMode === "mobile"
              ? () => setTabletDrawerOpen((prev) => !prev)
              : undefined
          }
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          onOpenHistory={() => selectMenu("Riwayat")}
          onOpenAccountInfo={() => setAccountInfoOpen(true)}
          onOpenHelp={() => setHelpGuideOpen(true)}
          onLogout={onLogout}
          onOpenBroadcast={() => openAdminBroadcast()}
          onSelectStaffNotification={handleSelectStaffNotification}
          onOpenAdminRecord={(menu, recordId) => {
            if (role !== "admin") return
            if (!confirmNavigation()) return
            setTabletDrawerOpen(false)
            if (menu !== active) {
              setActive(menu)
              setNotice(null)
            }
            setAdminRecordRequest((current) => ({
              id: recordId,
              seq: (current?.seq ?? 0) + 1,
            }))
          }}
        />

        <div className="content" ref={content}>
          {sessionMismatch && (
            <div className="notice is-session-mismatch" role="alert">
              <span aria-hidden="true">!</span>
              <p className="notice-text">
                Sesi browser telah berganti ke{" "}
                <strong>
                  {sessionMismatch.displayName || sessionMismatch.username}
                </strong>{" "}
                (@{sessionMismatch.username}) di tab lain. Penyimpanan di tab
                ini dijeda agar data tidak tertukar. Salin perubahan yang belum
                disimpan lalu beralih sesi.
              </p>
              <div className="notice-actions">
                <button
                  type="button"
                  className="notice-link-btn is-session-switch-btn"
                  onClick={acceptSessionSwitch}
                >
                  Beralih ke @{sessionMismatch.username} &amp; Muat Ulang
                </button>
              </div>
            </div>
          )}

          {multiTabWarning && !sessionMismatch && (
            <div className="notice is-important" role="alert">
              <span aria-hidden="true">!</span>
              <p className="notice-text">{multiTabWarning}</p>
              <div className="notice-actions">
                <button
                  type="button"
                  className="notice-link-btn"
                  onClick={() => window.location.reload()}
                >
                  Muat Ulang
                </button>
                <button
                  type="button"
                  className="notice-close-btn"
                  aria-label="Tutup peringatan sesi"
                  onClick={dismissMultiTabWarning}
                >
                  ×
                </button>
              </div>
            </div>
          )}

          {syncError && (
            <div className="notice is-error" role="alert">
              <span aria-hidden="true">!</span>
              <p className="notice-text">{syncError}</p>
              <div className="notice-actions">
                <button
                  type="button"
                  className="notice-link-btn"
                  disabled={syncStatus === "saving"}
                  onClick={() => void retrySync()}
                >
                  {syncStatus === "saving"
                    ? "Menyimpan..."
                    : "Coba Simpan Ulang"}
                </button>
              </div>
            </div>
          )}

          {!syncError && dbHealth.status === "degraded" && (
            <div className="notice is-error" role="alert">
              <span aria-hidden="true">!</span>
              <p className="notice-text">
                {dbHealth.message ||
                  "Layanan database sedang terganggu. Data terakhir Anda tetap aman di server, coba hubungkan ulang."}
              </p>
              <div className="notice-actions">
                <button
                  type="button"
                  className="notice-link-btn"
                  disabled={syncStatus === "saving"}
                  onClick={() => void retrySync()}
                >
                  Periksa Koneksi
                </button>
              </div>
            </div>
          )}

          <AnimatePresence mode="wait">
            {notice && (
              <motion.div
                key={notice.id}
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className={`notice is-floating-toast${notice.tone === "error"
                  ? " is-error"
                  : notice.priority === "urgent"
                    ? " is-urgent"
                    : notice.priority === "important"
                      ? " is-important"
                      : notice.tone === "info"
                        ? " is-info"
                        : ""
                  }`}
                role={
                  notice.tone === "error" || notice.priority === "urgent"
                    ? "alert"
                    : "status"
                }
              >
                <span aria-hidden="true">
                  {notice.tone === "error" || notice.priority === "urgent" ? (
                    "!"
                  ) : notice.tone === "info" ? (
                    <Icon name="bell" size={15} />
                  ) : (
                    <Icon name="check" size={16} />
                  )}
                </span>
                <p className="notice-text">{notice.message}</p>
                <div className="notice-actions">
                  {notice.targetMenu && role !== "admin" && (
                    <button
                      type="button"
                      className="notice-link-btn"
                      onClick={() => selectMenu(notice.targetMenu!)}
                    >
                      Buka {notice.targetMenu}
                    </button>
                  )}
                  <button
                    type="button"
                    className="notice-close-btn"
                    aria-label="Tutup pemberitahuan"
                    onClick={() => setNotice(null)}
                  >
                    ×
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {role !== "admin" && (
            <StaffReminderBanner
              onOpenTarget={handleSelectStaffNotification}
              onAcknowledge={handleAcknowledgeReminder}
            />
          )}

          {role === "admin" ? (
            <Admin
              active={active}
              notify={notify}
              openRecordRequest={adminRecordRequest}
              unitFilterRequest={adminUnitRequest}
              onSelectMenu={selectMenu}
              onOpenBroadcast={openAdminBroadcast}
            />
          ) : active === "Isi Laporan Triwulan" ? (
            <InputLaporanTriwulan
              key={`triwulan-${formSession}`}
              notify={notify}
              resumeDraftId={resumeDraftId}
              requestedPeriod={requestedTriwulanPeriod}
              onViewHistory={() => selectMenu("Riwayat")}
              onOpenSasaranKinerja={() => selectMenu("Isi Sasaran Kinerja")}
            />
          ) : active === "Isi Sasaran Kinerja" ? (
            <InputSasaranKinerja
              key={`sasaran-${formSession}`}
              notify={notify}
              resumeDraftId={resumeDraftId}
              onViewHistory={() => selectMenu("Riwayat")}
              onOpenTriwulan={() => selectMenu("Isi Laporan Triwulan")}
            />
          ) : active === "Monitoring Keterlambatan" ? (
            <LateMonitoringPage
              role={role}
              notify={notify}
              onOpenTriwulan={openTriwulanPeriod}
              onOpenDocument={openStaffDocument}
            />
          ) : active === "Riwayat" ? (
            <RiwayatLaporan
              key={`riwayat-${historySession}`}
              initialStatus={historyStatusFilter}
              initialScope={historyScopeFilter}
              notify={notify}
              onContinueDraft={continueDraft}
              onOpenMenu={selectMenu}
              onOpenHelp={() => setHelpGuideOpen(true)}
              openRecordRequest={staffRecordRequest}
              unitFilterRequest={staffUnitRequest}
            />
          ) : (
            <Dashboard
              notify={notify}
              onSelectMenu={selectMenu}
              onOpenRevisions={openRevisionHistory}
              onOpenWaitingHistory={openWaitingHistory}
              onOpenDocument={openStaffDocument}
              onOpenTriwulanPeriod={openTriwulanPeriod}
            />
          )}

          <footer>
            SIPETRI · Sistem Pelaporan Triwulan ITPLN{" "}
            <span>Versi 2.4.0</span>
          </footer>
        </div>
      </main>

      <CommandPaletteModal
        open={commandPaletteOpen}
        session={session}
        records={data.records}
        activeMenu={active}
        onClose={() => setCommandPaletteOpen(false)}
        onSelectItem={handleSelectCommandPaletteItem}
      />
      <AccountInfoModal
        open={accountInfoOpen}
        session={session}
        onClose={() => setAccountInfoOpen(false)}
        onPasswordChanged={(updatedSession) => {
          if (updatedSession) {
            updateSession(updatedSession)
          }
          notify(
            "Kata sandi berhasil diperbarui. Semua sesi lain di tab atau perangkat berbeda telah dicabut otomatis.",
          )
          const selfReadKey =
            role === "admin"
              ? session.username
              : session.subUnit || session.username
          const pwdNotif = {
            ...createAppNotification({
              recipient: role === "admin" ? "admin" : "staff",
              category: "password_changed",
              title: "Kata Sandi Akun Diperbarui",
              message:
                "Kata sandi akun berhasil diganti dan seluruh sesi lain di perangkat berbeda telah dicabut.",
              actor: session.displayName || "Pengguna",
              targetMenu:
                role === "admin" ? "Dashboard Monitoring" : "Dashboard",
              targetUnit:
                role === "admin"
                  ? undefined
                  : session.subUnit || session.username,
            }),
            read: true,
            readByUnits: [selfReadKey],
          }
          void saveStateNow((current) => ({
            ...current,
            notifications: appendNotifications(current.notifications, pwdNotif),
          }))
        }}
      />
      <HelpGuideModal
        open={helpGuideOpen}
        role={role}
        onClose={() => setHelpGuideOpen(false)}
      />
      {role === "admin" && (
        <AdminReminderModal
          open={broadcastOpen}
          onClose={() => setBroadcastOpen(false)}
          notify={notify}
          presetRequest={broadcastPreset}
        />
      )}
    </div>
  )
}

function readInitialAuthView(): "portal" | "login" {
  if (typeof window === "undefined") return "portal"
  const pathname = window.location.pathname
  const search = window.location.search
  if (
    pathname !== "/" &&
    !pathname.endsWith("/login") &&
    !pathname.startsWith("/api/")
  ) {
    savePendingDeepLink(pathname, search)
    return "login"
  }
  return pathname.endsWith("/login") || window.location.hash === "#login"
    ? "login"
    : "portal"
}

function syncAuthUrl(view: "portal" | "login") {
  if (typeof window === "undefined") return
  try {
    const target = view === "login" ? "/login" : "/"
    if (window.location.pathname !== target) {
      window.history.pushState({ view }, "", target)
    }
  } catch {
    // Ignore history errors in restricted/file contexts.
  }
}

function AuthGate() {
  const { session, logout } = useAuth()
  const { flushPendingSave } = useReporting()
  const [authView, setAuthView] = useState<"portal" | "login">(
    readInitialAuthView,
  )
  const prevSessionRef = useRef<AuthSession | null>(session)
  const loggingOutRef = useRef(false)
  useSmoothScroll(!session ? `public:${authView}` : undefined, !session)

  useEffect(() => {
    if (prevSessionRef.current && !session) {
      setAuthView("login")
      syncAuthUrl("login")
    }
    prevSessionRef.current = session
    if (session) {
      loggingOutRef.current = false
    }
  }, [session])

  useEffect(() => {
    const onPopState = () => {
      if (prevSessionRef.current) return
      setAuthView(readInitialAuthView())
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [])

  const openLogin = () => {
    setAuthView("login")
    syncAuthUrl("login")
    scrollToTarget(0, { immediate: true })
  }

  const openPortal = () => {
    setAuthView("portal")
    syncAuthUrl("portal")
    scrollToTarget(0, { immediate: true })
  }

  if (!session) {
    return authView === "login" ? (
      <LoginPage onBackToPortal={openPortal} />
    ) : (
      <PortalPage onEnterLogin={openLogin} />
    )
  }

  const handleLogout = async () => {
    if (loggingOutRef.current) return
    if (!confirmNavigation()) return
    loggingOutRef.current = true
    try {
      const flushResult = await Promise.race([
        flushPendingSave().catch((err) => ({
          ok: false as const,
          error:
            err instanceof Error
              ? err.message
              : "Gagal menyimpan perubahan tertunda.",
        })),
        new Promise<{ ok: false; timedOut: true }>((resolve) =>
          window.setTimeout(
            () => resolve({ ok: false, timedOut: true }),
            4_000,
          ),
        ),
      ])
      if (!flushResult.ok) {
        const isTimedOut = "timedOut" in flushResult && flushResult.timedOut
        const errDetail =
          "error" in flushResult && typeof flushResult.error === "string"
            ? flushResult.error
            : "gangguan koneksi"
        const proceed = window.confirm(
          isTimedOut
            ? "Sinkronisasi perubahan terakhir ke server masih berlangsung. Tetap keluar sekarang? Perubahan yang belum tersimpan dapat hilang."
            : `Perubahan terakhir gagal disimpan ke server (${errDetail}). Tetap keluar sekarang?`,
        )
        if (!proceed) return
      }
      setAuthView("login")
      syncAuthUrl("login")
      await logout()
    } finally {
      loggingOutRef.current = false
    }
  }
  return (
    <AppWorkspace
      key={session.username}
      session={session}
      onLogout={handleLogout}
    />
  )
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <ReportingProvider records={initialHistory}>
          <AuthGate />
        </ReportingProvider>
      </AuthProvider>
    </MotionConfig>
  )
}

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react"
import type { ReactNode } from "react"
import type { AuthSession, LoginResult } from "./types"
import {
  AUTH_STORAGE_KEY,
  browserAuthAdapter,
  parseStoredSession,
  type AuthAdapter,
} from "./utils/auth"

const AUTH_BROADCAST_CHANNEL = "sipetri-auth-session-channel-v1"

type AuthContextValue = {
  session: AuthSession | null
  login: (username: string, password: string) => Promise<LoginResult>
  logout: () => Promise<void>
  updateSession: (next: AuthSession) => void
  checkOtherTabActiveSession: () => Promise<AuthSession | null>
  sessionNotice: string
  clearSessionNotice: () => void
  multiTabWarning: string
  dismissMultiTabWarning: () => void
  sessionMismatch: AuthSession | null
  acceptSessionSwitch: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({
  children,
  adapter = browserAuthAdapter,
}: {
  children: ReactNode
  adapter?: AuthAdapter
}) {
  const [session, setSession] = useState<AuthSession | null>(() =>
    adapter.getSession(),
  )
  const [sessionNotice, setSessionNotice] = useState("")
  const [multiTabWarning, setMultiTabWarning] = useState("")
  const [sessionMismatch, setSessionMismatch] = useState<AuthSession | null>(null)
  const tabIdRef = useRef(
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  )
  const sessionRef = useRef<AuthSession | null>(session)
  sessionRef.current = session

  const broadcastAuthEvent = useCallback(
    (
      type: "login" | "logout" | "password_changed",
      nextSession: AuthSession | null,
    ) => {
      if (typeof BroadcastChannel === "undefined") return
      try {
        const ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL)
        ch.postMessage({
          senderTabId: tabIdRef.current,
          type,
          session: nextSession,
        })
        ch.close()
      } catch {
        // Abaikan jika BroadcastChannel tidak didukung.
      }
    },
    [],
  )

  const verifyServerSession = useCallback(async () => {
    if (typeof fetch !== "function" || !sessionRef.current) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 8_000)
    try {
      const res = await fetch("/api/auth/me", {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      })
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as {
          ok?: boolean
          session?: AuthSession
        } | null
        if (body?.ok && body.session) {
          const verifiedSession: AuthSession = {
            ...body.session,
            serverAuthenticated: true,
          }
          const current = sessionRef.current
          if (
            current &&
            current.username.toLowerCase() !==
              verifiedSession.username.toLowerCase()
          ) {
            // Do NOT silently unmount/discard unsaved edits; lock saves and show persistent switch banner
            setSessionMismatch(verifiedSession)
            setMultiTabWarning(
              `Sesi browser ini telah berganti ke @${verifiedSession.username} (${verifiedSession.displayName}) dari tab lain. Penyimpanan pada tab ini dikunci agar data tidak tertukar akun.`,
            )
            return
          }
          setSessionMismatch(null)
          const changed =
            !current ||
            current.userId !== verifiedSession.userId ||
            current.displayName !== verifiedSession.displayName ||
            current.role !== verifiedSession.role ||
            current.subUnit !== verifiedSession.subUnit ||
            current.parentUnit !== verifiedSession.parentUnit ||
            current.tokenVersion !== verifiedSession.tokenVersion ||
            current.createdAt !== verifiedSession.createdAt ||
            current.serverAuthenticated !== true ||
            JSON.stringify(current.monitoredSubUnits ?? []) !==
              JSON.stringify(verifiedSession.monitoredSubUnits ?? [])
          if (changed) {
            adapter.saveSession(verifiedSession)
            setSession(verifiedSession)
          }
        }
      } else if (res.status === 401 || res.status === 403) {
        const body = (await res.json().catch(() => null)) as {
          error?: string
          code?: string
        } | null
        adapter.clearSession({ skipServerCall: true })
        setSession(null)
        setSessionMismatch(null)
        setMultiTabWarning("")
        broadcastAuthEvent("logout", null)
        setSessionNotice(
          body?.error ||
            "Sesi login server telah berakhir. Silakan masuk kembali agar perubahan tersimpan ke database.",
        )
      }
      // Status 503 (gangguan DB sementara) sengaja tidak memaksa logout; banner kesehatan server akan tampil di ReportingContext.
    } catch {
      // Abaikan jika backend belum aktif saat mode offline lokal.
    } finally {
      window.clearTimeout(timer)
    }
  }, [adapter, broadcastAuthEvent])

  // Verify live server session cookie on boot, focus/visibility, auth error events, and periodic interval
  useEffect(() => {
    if (!session?.username) return
    void verifyServerSession()

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        void verifyServerSession()
      }
    }
    const handleUnauthorized = () => {
      void verifyServerSession()
    }
    const handleMismatchEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ activeUsername?: string; activeDisplayName?: string }>).detail
      if (detail?.activeUsername) {
        setMultiTabWarning(
          `Sesi browser ini telah berganti ke @${detail.activeUsername}${detail.activeDisplayName ? ` (${detail.activeDisplayName})` : ""} dari tab lain. Penyimpanan pada tab ini dikunci agar data tidak tertukar akun.`,
        )
        setSessionMismatch((prev) =>
          prev && prev.username.toLowerCase() === detail.activeUsername!.toLowerCase()
            ? prev
            : ({
                userId: `mismatch-${detail.activeUsername}`,
                username: detail.activeUsername!,
                displayName: detail.activeDisplayName || detail.activeUsername!,
                role: sessionRef.current?.role ?? "staff",
                parentUnit: "",
                subUnit: "",
                unitCode: "",
              } as AuthSession),
        )
      }
      void verifyServerSession()
    }
    const periodicId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void verifyServerSession()
      }
    }, 180_000)

    document.addEventListener("visibilitychange", handleVisibilityOrFocus)
    window.addEventListener("focus", handleVisibilityOrFocus)
    window.addEventListener("sipetri:auth-unauthorized", handleUnauthorized)
    window.addEventListener("sipetri:session-mismatch", handleMismatchEvent)
    return () => {
      window.clearInterval(periodicId)
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus)
      window.removeEventListener("focus", handleVisibilityOrFocus)
      window.removeEventListener("sipetri:auth-unauthorized", handleUnauthorized)
      window.removeEventListener("sipetri:session-mismatch", handleMismatchEvent)
    }
  }, [session?.username, verifyServerSession])

  // Item 20: Multi-tab session synchronization & explicit single-session-per-browser warning
  useEffect(() => {
    const syncExternalSession = (
      nextSession: AuthSession | null,
      reason?: string,
    ) => {
      const current = sessionRef.current
      if (!nextSession && current) {
        try {
          if (typeof sessionStorage !== "undefined") {
            sessionStorage.removeItem(AUTH_STORAGE_KEY)
          }
        } catch {
          // Abaikan
        }
        setSession(null)
        setSessionMismatch(null)
        setMultiTabWarning("")
        setSessionNotice(
          reason ||
            "Anda telah keluar dari akun pada tab lain. Masuk kembali untuk melanjutkan.",
        )
        return
      }
      if (
        nextSession &&
        current &&
        nextSession.username.toLowerCase() !== current.username.toLowerCase()
      ) {
        // Keep current tab mounted so unsaved edits are visible while locking saves
        setSessionMismatch(nextSession)
        setMultiTabWarning(
          `Tab lain baru saja masuk sebagai @${nextSession.username} (${nextSession.displayName}). Karena browser berbagi 1 sesi cookie, penyimpanan di tab ini dikunci agar data tidak tertukar akun.`,
        )
        return
      }
      if (
        nextSession &&
        current &&
        nextSession.username.toLowerCase() === current.username.toLowerCase()
      ) {
        setSessionMismatch(null)
        return
      }
      if (nextSession && !current) {
        setSessionNotice(
          `Tab lain sedang aktif sebagai @${nextSession.username} (${nextSession.displayName}). Masuk dengan akun lain akan mengganti sesi di seluruh tab.`,
        )
      }
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_STORAGE_KEY) return
      syncExternalSession(parseStoredSession(event.newValue))
    }
    window.addEventListener("storage", handleStorage)

    let channel: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL)
        channel.addEventListener("message", (event) => {
          const payload = event.data as
            | {
                senderTabId?: string
                type?:
                  | "login"
                  | "logout"
                  | "password_changed"
                  | "session_ping"
                  | "session_pong"
                session?: AuthSession | null
              }
            | undefined
          if (!payload || payload.senderTabId === tabIdRef.current) return
          if (payload.type === "session_ping") {
            if (sessionRef.current) {
              channel?.postMessage({
                senderTabId: tabIdRef.current,
                type: "session_pong",
                session: sessionRef.current,
              })
            }
          } else if (payload.type === "logout") {
            syncExternalSession(null)
          } else if (payload.type === "login" && payload.session) {
            syncExternalSession(payload.session)
          } else if (payload.type === "password_changed" && payload.session) {
            const current = sessionRef.current
            if (
              current &&
              payload.session.username.toLowerCase() ===
                current.username.toLowerCase()
            ) {
              const enriched = { ...payload.session, serverAuthenticated: true }
              adapter.saveSession(enriched)
              setSession(enriched)
            }
          }
        })
      } catch {
        channel = null
      }
    }

    return () => {
      window.removeEventListener("storage", handleStorage)
      channel?.close()
    }
  }, [adapter])

  const login = async (
    username: string,
    password: string,
  ): Promise<LoginResult> => {
    setSessionNotice("")
    setMultiTabWarning("")
    setSessionMismatch(null)
    const result = await adapter.login(username, password)
    if (result.ok) {
      setSession(result.session)
      broadcastAuthEvent("login", result.session)
    }
    return result
  }

  const checkOtherTabActiveSession = useCallback(async (): Promise<AuthSession | null> => {
    let fromStorage: AuthSession | null = null
    try {
      fromStorage = parseStoredSession(localStorage.getItem(AUTH_STORAGE_KEY))
    } catch {
      fromStorage = null
    }
    if (fromStorage) return fromStorage
    if (typeof BroadcastChannel !== "undefined") {
      const fromChannel = await new Promise<AuthSession | null>((resolve) => {
        let settled = false
        let ch: BroadcastChannel | null = null
        const finish = (found: AuthSession | null) => {
          if (settled) return
          settled = true
          window.clearTimeout(timer)
          try {
            ch?.close()
          } catch {
            // Abaikan
          }
          resolve(found)
        }
        const timer = window.setTimeout(() => finish(null), 250)
        try {
          ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL)
          ch.addEventListener("message", (event) => {
            const payload = event.data as
              | { senderTabId?: string; type?: string; session?: AuthSession | null }
              | undefined
            if (
              payload &&
              payload.senderTabId !== tabIdRef.current &&
              payload.type === "session_pong" &&
              payload.session
            ) {
              finish(payload.session)
            }
          })
          ch.postMessage({ senderTabId: tabIdRef.current, type: "session_ping" })
        } catch {
          finish(null)
        }
      })
      if (fromChannel) return fromChannel
    }
    if (typeof fetch === "function") {
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 2_000)
      try {
        const res = await fetch("/api/auth/me", {
          method: "GET",
          credentials: "include",
          headers: { Accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        })
        if (res.ok) {
          const body = (await res.json().catch(() => null)) as {
            ok?: boolean
            session?: AuthSession
          } | null
          if (body?.ok && body.session) {
            return { ...body.session, serverAuthenticated: true }
          }
        }
      } catch {
        // Ignore offline/timeout probe
      } finally {
        window.clearTimeout(timer)
      }
    }
    return null
  }, [])

  const acceptSessionSwitch = useCallback(() => {
    const next = sessionMismatch
    if (!next) {
      window.location.reload()
      return
    }
    adapter.saveSession(next)
    setSessionMismatch(null)
    setMultiTabWarning("")
    setSession(next)
    try {
      const target = next.role === "admin" ? "/admin" : "/dashboard"
      window.history.replaceState({}, "", target)
    } catch {
      // Ignore history error
    }
    window.location.reload()
  }, [adapter, sessionMismatch])

  const updateSession = useCallback(
    (next: AuthSession) => {
      adapter.saveSession(next)
      setSession(next)
      broadcastAuthEvent("password_changed", next)
    },
    [adapter, broadcastAuthEvent],
  )

  const logout = useCallback(async () => {
    if (typeof fetch === "function") {
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 3_000)
      try {
        await fetch("/api/auth/logout", {
          method: "POST",
          credentials: "include",
          signal: controller.signal,
        })
      } catch {
        // Lanjutkan pembersihan sisi klien meski jaringan terputus
      } finally {
        window.clearTimeout(timer)
      }
    }
    adapter.clearSession({ skipServerCall: true })
    setSession(null)
    setSessionMismatch(null)
    setMultiTabWarning("")
    broadcastAuthEvent("logout", null)
  }, [adapter, broadcastAuthEvent])

  return (
    <AuthContext.Provider
      value={{
        session,
        login,
        logout,
        updateSession,
        checkOtherTabActiveSession,
        sessionNotice,
        clearSessionNotice: () => setSessionNotice(""),
        multiTabWarning,
        dismissMultiTabWarning: () => {
          if (!sessionMismatch) setMultiTabWarning("")
        },
        sessionMismatch,
        acceptSessionSwitch,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("AuthProvider is required")
  return ctx
}

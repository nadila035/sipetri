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
  logout: () => void
  updateSession: (next: AuthSession) => void
  checkOtherTabActiveSession: () => Promise<AuthSession | null>
  sessionNotice: string
  clearSessionNotice: () => void
  multiTabWarning: string
  dismissMultiTabWarning: () => void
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
  const tabIdRef = useRef(
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  )
  const sessionRef = useRef<AuthSession | null>(session)
  sessionRef.current = session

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
            // Cookie browser sudah berganti akun di tab lain (satu sesi per browser)
            adapter.saveSession(verifiedSession)
            setSession(verifiedSession)
            setMultiTabWarning(
              `Sesi browser ini telah beralih ke akun @${verifiedSession.username} (${verifiedSession.displayName}) dari tab lain. SIPETRI menggunakan satu sesi aktif per browser agar cookie dan hak akses selalu sinkron.`,
            )
            return
          }
          const changed =
            !current ||
            current.displayName !== verifiedSession.displayName ||
            current.role !== verifiedSession.role ||
            current.subUnit !== verifiedSession.subUnit ||
            current.parentUnit !== verifiedSession.parentUnit ||
            current.tokenVersion !== verifiedSession.tokenVersion ||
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
        adapter.clearSession()
        setSession(null)
        setMultiTabWarning("")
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
  }, [adapter])

  // Verify live server session cookie on boot & when returning to tab
  useEffect(() => {
    if (!session?.username) return
    void verifyServerSession()

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        void verifyServerSession()
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityOrFocus)
    window.addEventListener("focus", handleVisibilityOrFocus)
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus)
      window.removeEventListener("focus", handleVisibilityOrFocus)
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
        try {
          if (typeof sessionStorage !== "undefined") {
            sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession))
          }
        } catch {
          // Abaikan
        }
        setSession(nextSession)
        setMultiTabWarning(
          `Tab lain baru saja masuk sebagai @${nextSession.username} (${nextSession.displayName}). Karena browser berbagi 1 sesi cookie, tab ini otomatis disinkronkan ke akun tersebut.`,
        )
        return
      }
      if (nextSession && !current) {
        try {
          if (typeof sessionStorage !== "undefined") {
            sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession))
          }
        } catch {
          // Abaikan
        }
        setSession(nextSession)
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
            const enriched = { ...payload.session, serverAuthenticated: true }
            adapter.saveSession(enriched)
            setSession(enriched)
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

  const broadcastAuthEvent = (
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
  }

  const login = async (
    username: string,
    password: string,
  ): Promise<LoginResult> => {
    setSessionNotice("")
    setMultiTabWarning("")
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
    if (typeof BroadcastChannel === "undefined") return null
    return new Promise((resolve) => {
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
      const timer = window.setTimeout(() => finish(null), 180)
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
  }, [])

  const updateSession = useCallback(
    (next: AuthSession) => {
      adapter.saveSession(next)
      setSession(next)
      broadcastAuthEvent("password_changed", next)
    },
    [adapter],
  )

  const logout = () => {
    adapter.clearSession()
    setSession(null)
    setMultiTabWarning("")
    broadcastAuthEvent("logout", null)
  }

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
        dismissMultiTabWarning: () => setMultiTabWarning(""),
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

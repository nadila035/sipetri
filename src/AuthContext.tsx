import { createContext, useContext, useEffect, useState } from "react"
import type { ReactNode } from "react"
import type { AuthSession, LoginResult } from "./types"
import {
  AUTH_STORAGE_KEY,
  browserAuthAdapter,
  parseStoredSession,
  type AuthAdapter,
} from "./utils/auth"

type AuthContextValue = {
  session: AuthSession | null
  login: (username: string, password: string) => Promise<LoginResult>
  logout: () => void
  sessionNotice: string
  clearSessionNotice: () => void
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

  // Verify live server session cookie on boot so expired/deleted accounts never linger silently
  useEffect(() => {
    if (typeof fetch !== "function" || !session) return
    let cancelled = false
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 8_000)

    fetch("/api/auth/me", {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (cancelled) return
        if (res.ok) {
          const body = (await res.json().catch(() => null)) as {
            ok?: boolean
            session?: AuthSession
          } | null
          if (body?.ok && body.session) {
            const enriched = {
              ...body.session,
              serverAuthenticated: true,
            } as AuthSession
            adapter.saveSession(enriched)
            setSession(body.session)
          }
        } else if (res.status === 401 || res.status === 403) {
          const body = (await res.json().catch(() => null)) as {
            error?: string
          } | null
          adapter.clearSession()
          setSession(null)
          setSessionNotice(
            body?.error ||
              "Sesi login server telah berakhir. Silakan masuk kembali agar perubahan tersimpan ke database.",
          )
        }
      })
      .catch(() => {
        // Abaikan jika backend belum aktif saat mode offline lokal.
      })
      .finally(() => {
        window.clearTimeout(timer)
      })

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      controller.abort()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_STORAGE_KEY) return
      try {
        if (
          typeof sessionStorage !== "undefined" &&
          parseStoredSession(sessionStorage.getItem(AUTH_STORAGE_KEY))
        ) {
          return
        }
      } catch {
        // Abaikan jika sessionStorage tidak tersedia
      }
      setSession(parseStoredSession(event.newValue))
    }
    window.addEventListener("storage", handleStorage)
    return () => window.removeEventListener("storage", handleStorage)
  }, [])

  const login = async (
    username: string,
    password: string,
  ): Promise<LoginResult> => {
    setSessionNotice("")
    const result = await adapter.login(username, password)
    if (result.ok) {
      setSession(result.session)
    }
    return result
  }

  const logout = () => {
    adapter.clearSession()
    setSession(null)
  }

  return (
    <AuthContext.Provider
      value={{
        session,
        login,
        logout,
        sessionNotice,
        clearSessionNotice: () => setSessionNotice(""),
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

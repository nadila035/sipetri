import type { IncomingMessage, ServerResponse } from "node:http"
import type { AuthSession } from "../../src/types/index.ts"
import { formatSessionCookie, signSessionToken } from "../auth.ts"
import { getManagedUser, listManagedUsers, verifyStoredUserCredentials } from "../db.ts"
import {
  getAuthenticatedSession,
  readJsonBody,
  sendJson,
} from "../middleware/http.ts"
import { computeDynamicDescendantMap } from "./userRoutes.ts"
import type { ApiContext } from "./types.ts"

async function attachDynamicMonitoredScope(
  ctx: ApiContext,
  session: AuthSession,
): Promise<AuthSession> {
  if (session.role !== "pimpinan" || !session.subUnit?.trim()) {
    return session
  }
  try {
    const activeUsers = await listManagedUsers(ctx.pool, { activeOnly: true })
    const descMap = computeDynamicDescendantMap(activeUsers)
    const dynamicSubs = descMap.get(session.subUnit.trim().toLowerCase()) ?? []
    if (dynamicSubs.length === 0) return session
    const merged = Array.from(
      new Set([...dynamicSubs, ...(session.monitoredSubUnits ?? [])]),
    )
    return { ...session, monitoredSubUnits: merged }
  } catch {
    return session
  }
}

export async function requireVerifiedSession(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ApiContext,
  options?: {
    requireAdmin?: boolean
    unauthenticatedMessage?: string
    forbiddenMessage?: string
  },
): Promise<AuthSession | null> {
  const tokenSession = getAuthenticatedSession(req, ctx.config)
  if (!tokenSession) {
    sendJson(res, 401, {
      ok: false,
      code: "UNAUTHENTICATED",
      error:
        options?.unauthenticatedMessage ||
        "Sesi login diperlukan. Silakan masuk terlebih dahulu.",
    })
    return null
  }

  await ctx.ensureReady()
  const liveAccount = await getManagedUser(ctx.pool, tokenSession.username)
  if (!liveAccount || !liveAccount.active) {
    res.setHeader(
      "Set-Cookie",
      formatSessionCookie("", ctx.config.auth.cookieSecure, 0),
    )
    sendJson(res, 401, {
      ok: false,
      code: "ACCOUNT_INACTIVE",
      error: "Akun telah dihapus atau dinonaktifkan oleh Admin.",
    })
    return null
  }

  const liveVersion = liveAccount.tokenVersion ?? 1
  const tokenVersion = tokenSession.tokenVersion ?? 1
  if (liveVersion !== tokenVersion) {
    res.setHeader(
      "Set-Cookie",
      formatSessionCookie("", ctx.config.auth.cookieSecure, 0),
    )
    sendJson(res, 401, {
      ok: false,
      code: "SESSION_REVOKED",
      error:
        "Sesi Anda berakhir karena kata sandi telah diubah atau sesi dicabut. Silakan masuk kembali.",
    })
    return null
  }

  const { active: _a, isCustom: _c, updatedAt: _u, ...summary } = liveAccount
  const baseSession: AuthSession = {
    ...summary,
    tokenVersion: liveVersion,
    loggedInAt: tokenSession.loggedInAt,
    serverAuthenticated: true,
  }
  const freshSession = await attachDynamicMonitoredScope(ctx, baseSession)

  if (options?.requireAdmin && freshSession.role !== "admin") {
    sendJson(res, 403, {
      ok: false,
      code: "FORBIDDEN",
      error:
        options?.forbiddenMessage ||
        "Akses ditolak. Fitur ini hanya dapat diakses oleh Admin.",
    })
    return null
  }

  return freshSession
}

export async function handleAuthRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  ctx: ApiContext,
): Promise<boolean> {
  if (method === "POST" && pathname === "/api/auth/login") {
    await ctx.ensureReady()
    const body = (await readJsonBody(req)) as {
      username?: unknown
      password?: unknown
    }
    const usernameInput =
      typeof body?.username === "string" ? body.username.trim() : ""
    const passwordInput =
      typeof body?.password === "string" ? body.password : ""

    if (!usernameInput || !passwordInput) {
      sendJson(res, 400, {
        ok: false,
        error: "Masukkan username dan kata sandi terlebih dahulu.",
      })
      return true
    }

    const verified = await verifyStoredUserCredentials(
      ctx.pool,
      usernameInput,
      passwordInput,
    )
    if (!verified.ok) {
      sendJson(res, 401, { ok: false, error: verified.error })
      return true
    }

    const session = await attachDynamicMonitoredScope(ctx, {
      ...verified.session,
      serverAuthenticated: true,
    })
    const token = signSessionToken(
      session,
      ctx.config.auth.sessionSecret,
      undefined,
      session.tokenVersion ?? 1,
    )
    res.setHeader(
      "Set-Cookie",
      formatSessionCookie(token, ctx.config.auth.cookieSecure),
    )
    sendJson(res, 200, { ok: true, session, token })
    return true
  }

  if (method === "GET" && pathname === "/api/auth/me") {
    const freshSession = await requireVerifiedSession(req, res, ctx, {
      unauthenticatedMessage: "Sesi tidak aktif atau berakhir.",
    })
    if (!freshSession) return true
    sendJson(res, 200, {
      ok: true,
      session: freshSession,
    })
    return true
  }

  if (method === "POST" && pathname === "/api/auth/logout") {
    res.setHeader(
      "Set-Cookie",
      formatSessionCookie("", ctx.config.auth.cookieSecure, 0),
    )
    sendJson(res, 200, { ok: true })
    return true
  }

  return false
}

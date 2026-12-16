import type { IncomingMessage, ServerResponse } from "node:http"
import { formatSessionCookie, signSessionToken } from "../auth.ts"
import { getManagedUser, verifyStoredUserCredentials } from "../db.ts"
import {
  getAuthenticatedSession,
  readJsonBody,
  sendJson,
} from "../middleware/http.ts"
import type { ApiContext } from "./types.ts"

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

    const session = verified.session
    const token = signSessionToken(session, ctx.config.auth.sessionSecret)
    res.setHeader(
      "Set-Cookie",
      formatSessionCookie(token, ctx.config.auth.cookieSecure),
    )
    sendJson(res, 200, { ok: true, session, token })
    return true
  }

  if (method === "GET" && pathname === "/api/auth/me") {
    const session = getAuthenticatedSession(req, ctx.config)
    if (!session) {
      sendJson(res, 401, {
        ok: false,
        error: "Sesi tidak aktif atau berakhir.",
      })
      return true
    }
    try {
      await ctx.ensureReady()
      const liveAccount = await getManagedUser(ctx.pool, session.username)
      if (!liveAccount || !liveAccount.active) {
        res.setHeader(
          "Set-Cookie",
          formatSessionCookie("", ctx.config.auth.cookieSecure, 0),
        )
        sendJson(res, 401, {
          ok: false,
          error: "Akun telah dihapus atau dinonaktifkan oleh Admin.",
        })
        return true
      }
      const { active: _a, isCustom: _c, updatedAt: _u, ...summary } = liveAccount
      sendJson(res, 200, {
        ok: true,
        session: {
          ...summary,
          loggedInAt: session.loggedInAt,
        },
      })
    } catch {
      sendJson(res, 200, { ok: true, session })
    }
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

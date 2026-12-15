import type { IncomingMessage, ServerResponse } from "node:http"
import { resolveAccountPreview } from "../../src/utils/auth.ts"
import { formatSessionCookie, signSessionToken } from "../auth.ts"
import { verifyStoredUserCredentials } from "../db.ts"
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

    const account = resolveAccountPreview(verified.username)
    if (!account) {
      sendJson(res, 401, { ok: false, error: "Akun tidak dikenali." })
      return true
    }

    const session = {
      ...account,
      loggedInAt: new Date().toISOString(),
    }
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
    sendJson(res, 200, { ok: true, session })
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

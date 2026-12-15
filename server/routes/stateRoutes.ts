import type { IncomingMessage, ServerResponse } from "node:http"
import {
  loadReportingState,
  queryStateVersionMeta,
  saveReportingState,
} from "../db.ts"
import {
  getAuthenticatedSession,
  isValidReportingState,
  readJsonBody,
  sendJson,
  sendServerlessSseSnapshot,
} from "../middleware/http.ts"
import { emitRealtimeIntegrationUpdates } from "../services/integrationService.ts"
import type { ApiContext } from "./types.ts"

function waitWithTimeout(promise: Promise<void>, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    if (typeof timer.unref === "function") timer.unref()
    promise.finally(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

export async function handleStateRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  url: URL,
  ctx: ApiContext,
): Promise<boolean> {
  if (method === "GET" && pathname === "/api/events") {
    await ctx.ensureReady()
    const meta = await queryStateVersionMeta(ctx.pool)
    if (ctx.config.runtime.isServerless) {
      sendServerlessSseSnapshot(
        res,
        "connected",
        {
          ok: true,
          mode: "serverless-snapshot",
          version: meta.version,
          updatedAt: meta.updatedAt,
        },
        5000,
      )
      return true
    }

    ctx.eventHub.subscribe(req, res, {
      channel: "app",
      initialPayload: {
        ok: true,
        mode: "stream",
        version: meta.version,
        updatedAt: meta.updatedAt,
      },
    })
    return true
  }

  if (method === "GET" && pathname === "/api/state") {
    await ctx.ensureReady()
    const metaOnly =
      url.searchParams.get("meta_only") === "1" ||
      url.searchParams.get("meta_only") === "true"
    if (metaOnly) {
      const meta = await queryStateVersionMeta(ctx.pool)
      sendJson(res, 200, {
        ok: true,
        hasState: meta.version > 0,
        version: meta.version,
        updatedAt: meta.updatedAt,
      })
      return true
    }

    const loaded = await loadReportingState(ctx.pool)
    sendJson(res, 200, {
      ok: true,
      hasState: loaded.state !== null,
      version: loaded.version,
      updatedAt: loaded.updatedAt,
      data: loaded.state,
    })
    return true
  }

  if (method === "PUT" && pathname === "/api/state") {
    if (ctx.config.auth.requireAuthForStateWrite) {
      const session = getAuthenticatedSession(req, ctx.config)
      if (!session) {
        sendJson(res, 401, {
          ok: false,
          error:
            "Sesi login server diperlukan untuk menyimpan perubahan. Silakan masuk ulang.",
        })
        return true
      }
    }

    await ctx.ensureReady()
    const body = await readJsonBody(req)
    const wrapped =
      body && typeof body === "object"
        ? (body as { data?: unknown; baseVersion?: unknown })
        : null
    const payload = wrapped && "data" in wrapped ? wrapped.data : body
    const baseVersion =
      wrapped && typeof wrapped.baseVersion === "number"
        ? wrapped.baseVersion
        : null

    if (!isValidReportingState(payload)) {
      sendJson(res, 400, {
        ok: false,
        error: "Data state SIPETRI tidak lengkap atau tidak valid.",
      })
      return true
    }

    const saved = await saveReportingState(ctx.pool, payload, baseVersion)

    ctx.eventHub.broadcastAppStateUpdate({
      version: saved.version,
      updatedAt: saved.updatedAt,
    })

    if (saved.strategicGoalsChanged || saved.sasaranKinerjaChanged) {
      const emitPromise = emitRealtimeIntegrationUpdates(
        {
          pool: ctx.pool,
          config: ctx.config,
          eventHub: ctx.eventHub,
        },
        {
          version: saved.version,
          updatedAt: saved.updatedAt,
          strategicGoalsChanged: saved.strategicGoalsChanged,
          sasaranKinerjaChanged: saved.sasaranKinerjaChanged,
        },
      )
      if (ctx.config.runtime.isServerless) {
        await waitWithTimeout(emitPromise, 6000)
      } else {
        void emitPromise
      }
    }

    sendJson(res, 200, {
      ok: true,
      version: saved.version,
      merged: saved.merged,
      updatedAt: saved.updatedAt,
      ...(saved.merged ? { data: saved.state } : {}),
      syncedDocuments: saved.syncedDocuments,
      syncedTargets: saved.syncedTargets,
      integrationNotified:
        saved.strategicGoalsChanged || saved.sasaranKinerjaChanged,
    })
    return true
  }

  return false
}

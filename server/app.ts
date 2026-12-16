import type { IncomingMessage, ServerResponse } from "node:http"
import type pg from "pg"
import { loadServerConfig, type ServerConfig } from "./config.ts"
import {
  createDbPool,
  ensureDatabaseExists,
  initSchema,
  loadRiskIntegrationSettings,
  seedDefaultStrategicGoalsIfEmpty,
  seedDefaultUsers,
} from "./db.ts"
import { createSlidingRateLimiter, RealtimeEventHub } from "./integration.ts"
import {
  applySecurityHeaders,
  HttpRequestError,
  resolveRequestUrl,
  sendJson,
} from "./middleware/http.ts"
import { handleAdminIntegrationRoutes } from "./routes/adminIntegrationRoutes.ts"
import { handleAuthRoutes } from "./routes/authRoutes.ts"
import { handleEvidenceRoutes } from "./routes/evidenceRoutes.ts"
import { handleHealthRoutes } from "./routes/healthRoutes.ts"
import { handleRiskIntegrationRoutes } from "./routes/riskIntegrationRoutes.ts"
import { handleStateRoutes } from "./routes/stateRoutes.ts"
import { handleUserRoutes } from "./routes/userRoutes.ts"
import type { ApiContext } from "./routes/types.ts"

export type ApiApp = {
  ctx: ApiContext
  ensureReady: () => Promise<void>
  handleRequest: (req: IncomingMessage, res: ServerResponse) => Promise<void>
  close: () => Promise<void>
}

export function createApiApp(options?: {
  config?: ServerConfig
  pool?: pg.Pool
}): ApiApp {
  const config = options?.config ?? loadServerConfig()
  const pool = options?.pool ?? createDbPool(config)
  const eventHub = new RealtimeEventHub()
  const integrationLimiter = createSlidingRateLimiter(
    config.api.integrationRateLimitPerMin,
    60_000,
  )

  let schemaReady = false
  let readyPromise: Promise<void> | null = null
  let cachedExtraOrigins: string[] = []
  let warnedSessionSecret = false

  async function ensureReady(): Promise<void> {
    if (schemaReady) return
    if (readyPromise) return readyPromise

    readyPromise = (async () => {
      if (
        config.runtime.isServerless &&
        !config.db.connectionString &&
        (config.db.host === "127.0.0.1" || config.db.host === "localhost")
      ) {
        throw new Error(
          "DATABASE_URL atau POSTGRES_URL belum dikonfigurasi pada Environment Variables Vercel.",
        )
      }

      if (
        !warnedSessionSecret &&
        config.runtime.isServerless &&
        !config.auth.hasCustomSessionSecret
      ) {
        warnedSessionSecret = true
        console.warn(
          "[SIPETRI API] AUTH_SESSION_SECRET belum diatur; menggunakan secret deterministik sementara. Disarankan mengisi AUTH_SESSION_SECRET di Vercel.",
        )
      }

      await ensureDatabaseExists(config)
      await initSchema(pool)
      await seedDefaultUsers(pool, config)
      await seedDefaultStrategicGoalsIfEmpty(pool)

      const loaded = await loadRiskIntegrationSettings(
        pool,
        config.api.riskIntegrationApiKey,
      ).catch(() => null)
      if (loaded) {
        cachedExtraOrigins = loaded.settings.allowedOrigins
      }
      schemaReady = true
    })().catch((error) => {
      readyPromise = null
      throw error
    })

    return readyPromise
  }

  const ctx: ApiContext = {
    config,
    pool,
    eventHub,
    integrationLimiter,
    ensureReady,
    getExtraOrigins: () => cachedExtraOrigins,
    setExtraOrigins: (origins: string[]) => {
      cachedExtraOrigins = origins
    },
  }

  async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const fallbackHost = `${config.api.host}:${config.api.port}`
    const url = resolveRequestUrl(req, fallbackHost)
    const pathname = url.pathname
    const method = (req.method || "GET").toUpperCase()
    const isIntegrationRoute = pathname.startsWith("/api/v1/integration/")

    applySecurityHeaders(req, res, {
      config,
      extraOrigins: cachedExtraOrigins,
      isIntegrationRoute,
    })

    if (method === "OPTIONS") {
      res.statusCode = 204
      res.end()
      return
    }

    try {
      if (await handleHealthRoutes(req, res, method, pathname, ctx)) return
      if (await handleAuthRoutes(req, res, method, pathname, ctx)) return
      if (await handleUserRoutes(req, res, method, pathname, url, ctx)) return
      if (await handleEvidenceRoutes(req, res, method, pathname, url, ctx)) return
      if (await handleStateRoutes(req, res, method, pathname, url, ctx)) return
      if (
        await handleAdminIntegrationRoutes(req, res, method, pathname, url, ctx)
      ) {
        return
      }
      if (
        await handleRiskIntegrationRoutes(req, res, method, pathname, url, ctx)
      ) {
        return
      }

      sendJson(res, 404, {
        ok: false,
        error: `Endpoint ${method} ${pathname} tidak ditemukan.`,
      })
    } catch (error: unknown) {
      if (error instanceof HttpRequestError) {
        sendJson(res, error.statusCode, {
          ok: false,
          error: error.message,
        })
        return
      }

      const message = error instanceof Error ? error.message : String(error)
      const isQuotaExceeded =
        /exceeded the quota|compute time quota|data transfer quota|storage quota|project has exceeded|operations limit|plan limit/i.test(
          message,
        )
      console.error(`[SIPETRI API] Error pada ${method} ${pathname}:`, message)
      sendJson(res, 503, {
        ok: false,
        error: isQuotaExceeded
          ? "Kuota paket gratis database PostgreSQL telah terlampaui. Periksa menu Usage di dashboard database Anda atau perbarui DATABASE_URL di Vercel."
          : "Koneksi atau operasi database PostgreSQL gagal.",
        detail: message,
        ...(isQuotaExceeded ? { code: "DB_QUOTA_EXCEEDED" } : {}),
      })
    }
  }

  async function close(): Promise<void> {
    eventHub.closeAll()
    await pool.end().catch(() => {})
  }

  return {
    ctx,
    ensureReady,
    handleRequest,
    close,
  }
}

const globalForSipetri = globalThis as typeof globalThis & {
  __sipetriApiApp?: ApiApp
}

export function getDefaultApiApp(): ApiApp {
  if (!globalForSipetri.__sipetriApiApp) {
    globalForSipetri.__sipetriApiApp = createApiApp()
  }
  return globalForSipetri.__sipetriApiApp
}

export async function handleApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const app = getDefaultApiApp()
  await app.handleRequest(req, res)
}

import type { IncomingMessage, ServerResponse } from "node:http"
import type pg from "pg"
import {
  getMissingInitialPasswordVars,
  loadServerConfig,
  type ServerConfig,
} from "./config.ts"
import {
  createDbPool,
  ensureDatabaseExists,
  ensureOfficialStrategicGoals2026,
  initSchema,
  loadRiskIntegrationSettings,
  seedDefaultUsers,
  withTransientDbRetry,
} from "./db.ts"
import { createSlidingRateLimiter, RealtimeEventHub } from "./integration.ts"
import {
  applySecurityHeaders,
  HttpRequestError,
  hasRawPathTraversal,
  resolveRequestUrl,
  sendJson,
} from "./middleware/http.ts"
import { handleAdminIntegrationRoutes } from "./routes/adminIntegrationRoutes.ts"
import { handleAuthRoutes } from "./routes/authRoutes.ts"
import { handleEvidenceRoutes } from "./routes/evidenceRoutes.ts"
import {
  classifyDbError,
  handleHealthRoutes,
} from "./routes/healthRoutes.ts"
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
  let warnedInitialPasswords = false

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

      if (
        !warnedInitialPasswords &&
        !config.runtime.isProduction &&
        config.runtime.environment.toLowerCase() !== "test"
      ) {
        const missingPwVars = getMissingInitialPasswordVars(config)
        if (missingPwVars.length > 0) {
          warnedInitialPasswords = true
          console.warn(
            `[SIPETRI API] Peringatan pengembangan lokal: variabel lingkungan ${missingPwVars.join(" dan ")} belum diatur di .env. Tidak ada password bawaan di kode; akun yang sudah tersimpan di database tetap dapat digunakan.`,
          )
        }
      }

      await withTransientDbRetry(async () => {
        await ensureDatabaseExists(config)
        await initSchema(pool)
        await seedDefaultUsers(pool, config)
        await ensureOfficialStrategicGoals2026(pool)
      })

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
    if (hasRawPathTraversal(req)) {
      res.setHeader("X-Content-Type-Options", "nosniff")
      res.setHeader("Cache-Control", "no-store")
      sendJson(res, 400, {
        ok: false,
        error: "Path permintaan tidak valid.",
      })
      return
    }
    const url = resolveRequestUrl(req, fallbackHost)
    const pathname = url.pathname
    if (pathname === "/api/__invalid_path__") {
      res.setHeader("X-Content-Type-Options", "nosniff")
      res.setHeader("Cache-Control", "no-store")
      sendJson(res, 400, {
        ok: false,
        error: "Path permintaan tidak valid.",
      })
      return
    }
    const method = (req.method || "GET").toUpperCase()
    const isIntegrationRoute = pathname.startsWith("/api/v1/integration/")
    const isEvidenceRoute = pathname.startsWith("/api/evidence/")

    applySecurityHeaders(req, res, {
      config,
      extraOrigins: cachedExtraOrigins,
      isIntegrationRoute,
      isEvidenceRoute,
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

      const classified = classifyDbError(error)
      console.error(
        `[SIPETRI API] Error pada ${method} ${pathname} (${classified.code}):`,
        classified.detail,
      )
      sendJson(res, 503, {
        ok: false,
        code: classified.code,
        error: classified.userMessage,
        detail: classified.detail,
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

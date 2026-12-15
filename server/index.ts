import { createServer } from "node:http"
import type { IncomingMessage, ServerResponse } from "node:http"
import { loadServerConfig } from "./config.ts"
import {
  extractSessionToken,
  formatSessionCookie,
  signSessionToken,
  verifySessionToken,
} from "./auth.ts"
import {
  createDbPool,
  ensureDatabaseExists,
  initSchema,
  listMasterUnits,
  listWebhookDeliveries,
  loadReportingState,
  loadRiskIntegrationSettings,
  queryRiskIntegrationTargets,
  queryStateVersionMeta,
  queryStrategicGoals,
  recordWebhookDelivery,
  rotateRiskIntegrationApiKey,
  rotateRiskWebhookSecret,
  saveReportingState,
  saveRiskIntegrationSettings,
  seedDefaultUsers,
  verifyStoredUserCredentials,
  type PersistedReportingState,
} from "./db.ts"
import {
  createSlidingRateLimiter,
  deliverRiskWebhook,
  extractIntegrationApiKey,
  RealtimeEventHub,
  verifyIntegrationAccess,
} from "./integration.ts"
import { resolveAccountPreview } from "../src/utils/auth.ts"
import type {
  RiskIntegrationEventType,
  RiskIntegrationSettingsPatch,
} from "../src/utils/riskIntegration.ts"

const MAX_BODY_BYTES = 10 * 1024 * 1024

const config = loadServerConfig()
const pool = createDbPool(config)
const eventHub = new RealtimeEventHub()
const integrationLimiter = createSlidingRateLimiter(
  config.api.integrationRateLimitPerMin,
  60_000,
)
let schemaReady = false
let cachedExtraOrigins: string[] = []

async function ensureReady(): Promise<void> {
  if (schemaReady) return
  await ensureDatabaseExists(config)
  await initSchema(pool)
  await seedDefaultUsers(pool, config)
  const loaded = await loadRiskIntegrationSettings(
    pool,
    config.api.riskIntegrationApiKey,
  ).catch(() => null)
  if (loaded) {
    cachedExtraOrigins = loaded.settings.allowedOrigins
  }
  schemaReady = true
}

function getClientIp(req: IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"]
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim()
  }
  return req.socket?.remoteAddress || "unknown"
}

function applySecurityHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  isIntegrationRoute = false,
) {
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("X-Frame-Options", "DENY")
  res.setHeader(
    "Referrer-Policy",
    isIntegrationRoute ? "no-referrer" : "strict-origin-when-cross-origin",
  )

  const origin = req.headers.origin
  const allAllowedOrigins = new Set([
    ...config.api.allowedOrigins,
    ...cachedExtraOrigins,
  ])

  if (origin && allAllowedOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin)
    res.setHeader("Access-Control-Allow-Credentials", "true")
    res.setHeader("Vary", "Origin")
    res.setHeader(
      "Access-Control-Allow-Methods",
      isIntegrationRoute ? "GET, OPTIONS" : "GET, POST, PUT, OPTIONS",
    )
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-API-Key, Authorization",
    )
  } else if (isIntegrationRoute && origin && cachedExtraOrigins.length === 0) {
    res.setHeader("Access-Control-Allow-Origin", origin)
    res.setHeader("Vary", "Origin")
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS")
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-API-Key, Authorization",
    )
  }
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
) {
  res.statusCode = statusCode
  res.setHeader("Content-Type", "application/json; charset=utf-8")
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate")
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v)
    }
  }
  res.end(JSON.stringify(payload, null, 2))
}

function getAuthenticatedSession(req: IncomingMessage) {
  const token = extractSessionToken(
    req.headers.cookie,
    req.headers.authorization,
  )
  return verifySessionToken(token, config.auth.sessionSecret)
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let totalBytes = 0

    req.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length
      if (totalBytes > MAX_BODY_BYTES) {
        reject(new Error("Ukuran payload melebihi batas maksimum 10 MB."))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })

    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8")
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        reject(new Error("Format JSON tidak valid."))
      }
    })

    req.on("error", reject)
  })
}

function isValidReportingState(value: unknown): value is PersistedReportingState {
  if (!value || typeof value !== "object") return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.year === "string" &&
    typeof candidate.quarter === "string" &&
    Array.isArray(candidate.records)
  )
}

async function fetchPolicyFilteredDatasets(options: {
  exposeStrategicGoals: boolean
  exposeSasaranKinerja: boolean
  activeGoalsOnly: boolean
  sasaranKinerjaScope: "approved_only" | "non_draft"
  year?: string
  unit?: string
  role?: "pimpinan" | "unit"
  status?: string
  includeDraft?: boolean
}) {
  const strategicGoals = options.exposeStrategicGoals
    ? await queryStrategicGoals(pool, options.activeGoalsOnly)
    : undefined

  const effectiveStatus =
    options.sasaranKinerjaScope === "approved_only"
      ? "Disetujui"
      : options.status
  const effectiveIncludeDraft =
    options.sasaranKinerjaScope === "approved_only"
      ? false
      : Boolean(options.includeDraft)

  const sasaranKinerja = options.exposeSasaranKinerja
    ? await queryRiskIntegrationTargets(pool, {
        year: options.year,
        unit: options.unit,
        role: options.role,
        status: effectiveStatus,
        includeDraft: effectiveIncludeDraft,
      })
    : undefined

  return { strategicGoals, sasaranKinerja }
}

async function emitRealtimeIntegrationUpdates(options: {
  version: number
  updatedAt: string
  strategicGoalsChanged: boolean
  sasaranKinerjaChanged: boolean
}) {
  if (!options.strategicGoalsChanged && !options.sasaranKinerjaChanged) {
    return
  }
  try {
    const { settings, webhookSecret } = await loadRiskIntegrationSettings(
      pool,
      config.api.riskIntegrationApiKey,
    )
    if (!settings.enabled) return

    const pushGoals =
      options.strategicGoalsChanged && settings.exposeStrategicGoals
    const pushTargets =
      options.sasaranKinerjaChanged && settings.exposeSasaranKinerja
    if (!pushGoals && !pushTargets) return

    const { strategicGoals, sasaranKinerja } =
      await fetchPolicyFilteredDatasets({
        exposeStrategicGoals: pushGoals,
        exposeSasaranKinerja: pushTargets,
        activeGoalsOnly: settings.activeGoalsOnly,
        sasaranKinerjaScope: settings.sasaranKinerjaScope,
      })

    if (pushGoals) {
      eventHub.broadcastIntegrationUpdate({
        eventType: "strategic_goals.updated",
        version: options.version,
        updatedAt: options.updatedAt,
        strategicGoals,
      })
    }
    if (pushTargets) {
      eventHub.broadcastIntegrationUpdate({
        eventType: "sasaran_kinerja.updated",
        version: options.version,
        updatedAt: options.updatedAt,
        sasaranKinerja,
      })
    }

    if (settings.webhookEnabled && settings.webhookUrl) {
      const eventType: RiskIntegrationEventType =
        pushGoals && pushTargets
          ? "integration.snapshot"
          : pushGoals
            ? "strategic_goals.updated"
            : "sasaran_kinerja.updated"

      const delivery = await deliverRiskWebhook({
        webhookUrl: settings.webhookUrl,
        webhookSecret,
        eventType,
        version: options.version,
        updatedAt: options.updatedAt,
        settings,
        strategicGoals,
        sasaranKinerja,
      })
      await recordWebhookDelivery(pool, delivery).catch(() => {})
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[SIPETRI Integration] Gagal memancarkan update realtime: ${message}`)
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(
    req.url || "/",
    `http://${req.headers.host || `${config.api.host}:${config.api.port}`}`,
  )
  const pathname = url.pathname
  const method = req.method || "GET"
  const isIntegrationRoute = pathname.startsWith("/api/v1/integration/")

  applySecurityHeaders(req, res, isIntegrationRoute)

  if (method === "OPTIONS") {
    res.statusCode = 204
    res.end()
    return
  }

  try {
    if (method === "GET" && pathname === "/api/health") {
      await ensureReady()
      const dbCheck = await pool.query<{
        database: string
        server_time: Date
      }>("SELECT current_database() AS database, NOW() AS server_time")
      const row = dbCheck.rows[0]
      sendJson(res, 200, {
        ok: true,
        connected: true,
        database: row.database,
        serverTime: row.server_time.toISOString(),
        realtimeClients: {
          integration: eventHub.count("integration"),
          app: eventHub.count("app"),
        },
      })
      return
    }

    if (method === "POST" && pathname === "/api/auth/login") {
      await ensureReady()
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
        return
      }

      const verified = await verifyStoredUserCredentials(
        pool,
        usernameInput,
        passwordInput,
      )
      if (!verified.ok) {
        sendJson(res, 401, { ok: false, error: verified.error })
        return
      }

      const account = resolveAccountPreview(verified.username)
      if (!account) {
        sendJson(res, 401, { ok: false, error: "Akun tidak dikenali." })
        return
      }

      const session = {
        ...account,
        loggedInAt: new Date().toISOString(),
      }
      const token = signSessionToken(session, config.auth.sessionSecret)
      res.setHeader(
        "Set-Cookie",
        formatSessionCookie(token, config.auth.cookieSecure),
      )
      sendJson(res, 200, { ok: true, session, token })
      return
    }

    if (method === "GET" && pathname === "/api/auth/me") {
      const session = getAuthenticatedSession(req)
      if (!session) {
        sendJson(res, 401, {
          ok: false,
          error: "Sesi tidak aktif atau berakhir.",
        })
        return
      }
      sendJson(res, 200, { ok: true, session })
      return
    }

    if (method === "POST" && pathname === "/api/auth/logout") {
      res.setHeader(
        "Set-Cookie",
        formatSessionCookie("", config.auth.cookieSecure, 0),
      )
      sendJson(res, 200, { ok: true })
      return
    }

    if (method === "GET" && pathname === "/api/events") {
      await ensureReady()
      const meta = await queryStateVersionMeta(pool)
      eventHub.subscribe(req, res, {
        channel: "app",
        initialPayload: {
          ok: true,
          version: meta.version,
          updatedAt: meta.updatedAt,
        },
      })
      return
    }

    if (method === "GET" && pathname === "/api/state") {
      await ensureReady()
      const loaded = await loadReportingState(pool)
      sendJson(res, 200, {
        ok: true,
        hasState: loaded.state !== null,
        version: loaded.version,
        updatedAt: loaded.updatedAt,
        data: loaded.state,
      })
      return
    }

    if (method === "PUT" && pathname === "/api/state") {
      if (config.auth.requireAuthForStateWrite) {
        const session = getAuthenticatedSession(req)
        if (!session) {
          sendJson(res, 401, {
            ok: false,
            error:
              "Sesi login server diperlukan untuk menyimpan perubahan. Silakan masuk ulang.",
          })
          return
        }
      }

      await ensureReady()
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
        return
      }

      const saved = await saveReportingState(pool, payload, baseVersion)

      eventHub.broadcastAppStateUpdate({
        version: saved.version,
        updatedAt: saved.updatedAt,
      })

      if (saved.strategicGoalsChanged || saved.sasaranKinerjaChanged) {
        void emitRealtimeIntegrationUpdates({
          version: saved.version,
          updatedAt: saved.updatedAt,
          strategicGoalsChanged: saved.strategicGoalsChanged,
          sasaranKinerjaChanged: saved.sasaranKinerjaChanged,
        })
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
      return
    }

    // -----------------------------------------------------------------------
    // Admin Management Routes: Integrasi API Manajemen Risiko
    // -----------------------------------------------------------------------
    if (pathname.startsWith("/api/admin/integration/")) {
      const session = getAuthenticatedSession(req)
      if (!session || session.role !== "admin") {
        sendJson(res, 403, {
          ok: false,
          error:
            "Akses ditolak. Pengaturan Integrasi API hanya dapat diakses oleh Admin PRP.",
        })
        return
      }
      await ensureReady()

      if (method === "GET" && pathname === "/api/admin/integration/settings") {
        const [{ settings }, meta, goalsAll, goalsActive, targetsAll, targetsApproved, deliveries] =
          await Promise.all([
            loadRiskIntegrationSettings(pool, config.api.riskIntegrationApiKey),
            queryStateVersionMeta(pool),
            queryStrategicGoals(pool, false),
            queryStrategicGoals(pool, true),
            queryRiskIntegrationTargets(pool, { includeDraft: false }),
            queryRiskIntegrationTargets(pool, { status: "Disetujui" }),
            listWebhookDeliveries(pool, 15),
          ])
        cachedExtraOrigins = settings.allowedOrigins
        sendJson(res, 200, {
          ok: true,
          settings,
          metrics: {
            version: meta.version,
            updatedAt: meta.updatedAt,
            strategicGoalsTotal: goalsAll.length,
            strategicGoalsActive: goalsActive.length,
            sasaranKinerjaTotal: targetsAll.length,
            sasaranKinerjaApproved: targetsApproved.length,
            activeSseClients: eventHub.count("integration"),
            activeAppClients: eventHub.count("app"),
            rateLimitPerMin: config.api.integrationRateLimitPerMin,
          },
          webhookDeliveries: deliveries,
        })
        return
      }

      if (method === "PUT" && pathname === "/api/admin/integration/settings") {
        const rawBody = (await readJsonBody(req)) as RiskIntegrationSettingsPatch
        try {
          const updated = await saveRiskIntegrationSettings(
            pool,
            rawBody ?? {},
            session.displayName || session.username,
            config.api.riskIntegrationApiKey,
          )
          cachedExtraOrigins = updated.settings.allowedOrigins
          sendJson(res, 200, {
            ok: true,
            settings: updated.settings,
          })
        } catch (err: unknown) {
          sendJson(res, 400, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
        }
        return
      }

      if (method === "POST" && pathname === "/api/admin/integration/rotate-key") {
        const rotated = await rotateRiskIntegrationApiKey(
          pool,
          session.displayName || session.username,
          config.api.riskIntegrationApiKey,
        )
        sendJson(res, 200, {
          ok: true,
          apiKey: rotated.plainKey,
          settings: rotated.settings,
        })
        return
      }

      if (
        method === "POST" &&
        pathname === "/api/admin/integration/rotate-webhook-secret"
      ) {
        const rotated = await rotateRiskWebhookSecret(
          pool,
          session.displayName || session.username,
          config.api.riskIntegrationApiKey,
        )
        sendJson(res, 200, {
          ok: true,
          webhookSecret: rotated.webhookSecret,
          settings: rotated.settings,
        })
        return
      }

      if (method === "POST" && pathname === "/api/admin/integration/test-webhook") {
        const { settings, webhookSecret } = await loadRiskIntegrationSettings(
          pool,
          config.api.riskIntegrationApiKey,
        )
        if (!settings.webhookUrl) {
          sendJson(res, 400, {
            ok: false,
            error:
              "Isi dan simpan URL webhook terlebih dahulu sebelum menguji pengiriman.",
          })
          return
        }
        const meta = await queryStateVersionMeta(pool)
        const { strategicGoals, sasaranKinerja } =
          await fetchPolicyFilteredDatasets({
            exposeStrategicGoals: settings.exposeStrategicGoals,
            exposeSasaranKinerja: settings.exposeSasaranKinerja,
            activeGoalsOnly: settings.activeGoalsOnly,
            sasaranKinerjaScope: settings.sasaranKinerjaScope,
          })

        const delivery = await deliverRiskWebhook({
          webhookUrl: settings.webhookUrl,
          webhookSecret,
          eventType: "integration.test",
          version: meta.version,
          updatedAt: meta.updatedAt || new Date().toISOString(),
          settings,
          strategicGoals,
          sasaranKinerja,
        })
        await recordWebhookDelivery(pool, delivery).catch(() => {})
        const deliveries = await listWebhookDeliveries(pool, 15)
        sendJson(res, 200, {
          ok: delivery.ok,
          delivery,
          webhookDeliveries: deliveries,
        })
        return
      }

      if (method === "GET" && pathname === "/api/admin/integration/preview") {
        const { settings } = await loadRiskIntegrationSettings(
          pool,
          config.api.riskIntegrationApiKey,
        )
        const meta = await queryStateVersionMeta(pool)
        const dataset = url.searchParams.get("dataset") || "snapshot"
        const year = url.searchParams.get("year")?.trim() || undefined
        const { strategicGoals, sasaranKinerja } =
          await fetchPolicyFilteredDatasets({
            exposeStrategicGoals:
              dataset === "strategic-goals" || dataset === "snapshot"
                ? settings.exposeStrategicGoals
                : false,
            exposeSasaranKinerja:
              dataset === "sasaran-kinerja" || dataset === "snapshot"
                ? settings.exposeSasaranKinerja
                : false,
            activeGoalsOnly: settings.activeGoalsOnly,
            sasaranKinerjaScope: settings.sasaranKinerjaScope,
            year,
          })

        if (dataset === "strategic-goals") {
          sendJson(res, 200, {
            ok: true,
            source: "SIPETRI ITPLN",
            dataset: "sasaran_strategis",
            version: meta.version,
            updatedAt: meta.updatedAt,
            total: strategicGoals?.length ?? 0,
            data: strategicGoals ?? [],
          })
          return
        }
        if (dataset === "sasaran-kinerja") {
          sendJson(res, 200, {
            ok: true,
            source: "SIPETRI ITPLN",
            dataset: "sasaran_kinerja",
            policy: settings.sasaranKinerjaScope,
            version: meta.version,
            updatedAt: meta.updatedAt,
            filters: {
              year: year ?? "all",
              status:
                settings.sasaranKinerjaScope === "approved_only"
                  ? "Sudah Sesuai"
                  : "non-draft",
            },
            total: sasaranKinerja?.length ?? 0,
            data: sasaranKinerja ?? [],
          })
          return
        }
        sendJson(res, 200, {
          ok: true,
          source: "SIPETRI ITPLN",
          version: meta.version,
          updatedAt: meta.updatedAt,
          datasets: {
            ...(settings.exposeStrategicGoals
              ? {
                  sasaranStrategis: {
                    total: strategicGoals?.length ?? 0,
                    data: strategicGoals ?? [],
                  },
                }
              : {}),
            ...(settings.exposeSasaranKinerja
              ? {
                  sasaranKinerja: {
                    policy: settings.sasaranKinerjaScope,
                    total: sasaranKinerja?.length ?? 0,
                    data: sasaranKinerja ?? [],
                  },
                }
              : {}),
          },
        })
        return
      }
    }

    // -----------------------------------------------------------------------
    // Public Integration API (Manajemen Risiko & BPTI)
    // Strictly scoped to Sasaran Strategis & Sasaran Kinerja + Master Unit
    // -----------------------------------------------------------------------
    if (isIntegrationRoute && method === "GET") {
      const rate = integrationLimiter.check(getClientIp(req))
      if (!rate.allowed) {
        sendJson(
          res,
          429,
          {
            ok: false,
            error:
              "Batas permintaan API tercapai. Coba lagi beberapa saat atau gunakan endpoint SSE /api/v1/integration/stream.",
          },
          { "Retry-After": String(rate.retryAfterSec) },
        )
        return
      }

      await ensureReady()
      const { settings, apiKeyHash } = await loadRiskIntegrationSettings(
        pool,
        config.api.riskIntegrationApiKey,
      )
      cachedExtraOrigins = settings.allowedOrigins

      if (!settings.enabled) {
        sendJson(res, 503, {
          ok: false,
          error:
            "Layanan Integrasi API Manajemen Risiko sedang dinonaktifkan oleh Admin SIPETRI.",
        })
        return
      }

      const allowQueryKey = pathname === "/api/v1/integration/stream"
      const suppliedKey = extractIntegrationApiKey(req, url, allowQueryKey)
      const access = verifyIntegrationAccess({
        suppliedKey,
        requireApiKey: settings.requireApiKey,
        storedKeyHash: apiKeyHash,
        envApiKey: config.api.riskIntegrationApiKey,
      })
      if (!access.ok) {
        sendJson(res, 401, {
          ok: false,
          error: access.error || "Akses ditolak.",
        })
        return
      }

      if (pathname === "/api/v1/integration/stream") {
        const meta = await queryStateVersionMeta(pool)
        const includeData = url.searchParams.get("include_data") === "true"
        const yearFilter = url.searchParams.get("year")?.trim() || undefined
        const unitFilter = url.searchParams.get("unit")?.trim() || undefined
        const rawRole = url.searchParams.get("role")?.trim().toLowerCase()
        const roleFilter =
          rawRole === "pimpinan" || rawRole === "unit" ? rawRole : undefined

        const initialData = includeData
          ? await fetchPolicyFilteredDatasets({
              exposeStrategicGoals: settings.exposeStrategicGoals,
              exposeSasaranKinerja: settings.exposeSasaranKinerja,
              activeGoalsOnly: settings.activeGoalsOnly,
              sasaranKinerjaScope: settings.sasaranKinerjaScope,
              year: yearFilter,
              unit: unitFilter,
              role: roleFilter,
            })
          : null

        eventHub.subscribe(req, res, {
          channel: "integration",
          includeData,
          yearFilter,
          unitFilter,
          roleFilter,
          initialPayload: {
            ok: true,
            source: "SIPETRI ITPLN",
            version: meta.version,
            updatedAt: meta.updatedAt,
            datasetsEnabled: {
              sasaranStrategis: settings.exposeStrategicGoals,
              sasaranKinerja: settings.exposeSasaranKinerja,
            },
            ...(initialData
              ? {
                  datasets: {
                    ...(initialData.strategicGoals
                      ? { sasaranStrategis: initialData.strategicGoals }
                      : {}),
                    ...(initialData.sasaranKinerja
                      ? { sasaranKinerja: initialData.sasaranKinerja }
                      : {}),
                  },
                }
              : {}),
          },
        })
        return
      }

      if (pathname === "/api/v1/integration/strategic-goals") {
        if (!settings.exposeStrategicGoals) {
          sendJson(res, 403, {
            ok: false,
            error:
              "Dataset Sasaran Strategis sedang dinonaktifkan oleh Admin SIPETRI.",
          })
          return
        }
        const onlyActive =
          settings.activeGoalsOnly ||
          url.searchParams.get("active_only") === "true"
        const [goals, meta] = await Promise.all([
          queryStrategicGoals(pool, onlyActive),
          queryStateVersionMeta(pool),
        ])
        sendJson(
          res,
          200,
          {
            ok: true,
            source: "SIPETRI ITPLN",
            dataset: "sasaran_strategis",
            version: meta.version,
            updatedAt: meta.updatedAt,
            total: goals.length,
            data: goals,
          },
          {
            "X-SIPETRI-Version": String(meta.version),
            "X-RateLimit-Remaining": String(rate.remaining),
          },
        )
        return
      }

      if (pathname === "/api/v1/integration/sasaran-kinerja") {
        if (!settings.exposeSasaranKinerja) {
          sendJson(res, 403, {
            ok: false,
            error:
              "Dataset Sasaran Kinerja sedang dinonaktifkan oleh Admin SIPETRI.",
          })
          return
        }
        const year = url.searchParams.get("year")?.trim() || undefined
        const unit = url.searchParams.get("unit")?.trim() || undefined
        const requestedStatus =
          url.searchParams.get("status")?.trim() || undefined
        const rawRole = url.searchParams.get("role")?.trim().toLowerCase()
        const role =
          rawRole === "pimpinan" || rawRole === "unit" ? rawRole : undefined
        const includeDraft = url.searchParams.get("include_draft") === "true"

        const effectiveStatus =
          settings.sasaranKinerjaScope === "approved_only"
            ? "Disetujui"
            : requestedStatus
        const effectiveIncludeDraft =
          settings.sasaranKinerjaScope === "approved_only" ? false : includeDraft

        const [items, meta] = await Promise.all([
          queryRiskIntegrationTargets(pool, {
            year,
            unit,
            status: effectiveStatus,
            role,
            includeDraft: effectiveIncludeDraft,
          }),
          queryStateVersionMeta(pool),
        ])

        sendJson(
          res,
          200,
          {
            ok: true,
            source: "SIPETRI ITPLN",
            dataset: "sasaran_kinerja",
            policy: settings.sasaranKinerjaScope,
            version: meta.version,
            updatedAt: meta.updatedAt,
            filters: {
              year: year ?? "all",
              unit: unit ?? "all",
              role: role ?? "all",
              status:
                settings.sasaranKinerjaScope === "approved_only"
                  ? "Sudah Sesuai"
                  : requestedStatus ??
                    (effectiveIncludeDraft ? "all" : "non-draft"),
            },
            total: items.length,
            data: items,
          },
          {
            "X-SIPETRI-Version": String(meta.version),
            "X-RateLimit-Remaining": String(rate.remaining),
          },
        )
        return
      }

      if (pathname === "/api/v1/integration/snapshot") {
        const year = url.searchParams.get("year")?.trim() || undefined
        const unit = url.searchParams.get("unit")?.trim() || undefined
        const rawRole = url.searchParams.get("role")?.trim().toLowerCase()
        const role =
          rawRole === "pimpinan" || rawRole === "unit" ? rawRole : undefined

        const [datasets, meta] = await Promise.all([
          fetchPolicyFilteredDatasets({
            exposeStrategicGoals: settings.exposeStrategicGoals,
            exposeSasaranKinerja: settings.exposeSasaranKinerja,
            activeGoalsOnly: settings.activeGoalsOnly,
            sasaranKinerjaScope: settings.sasaranKinerjaScope,
            year,
            unit,
            role,
          }),
          queryStateVersionMeta(pool),
        ])

        sendJson(
          res,
          200,
          {
            ok: true,
            source: "SIPETRI ITPLN",
            version: meta.version,
            updatedAt: meta.updatedAt,
            filters: {
              year: year ?? "all",
              unit: unit ?? "all",
              role: role ?? "all",
            },
            datasets: {
              ...(settings.exposeStrategicGoals
                ? {
                    sasaranStrategis: {
                      total: datasets.strategicGoals?.length ?? 0,
                      data: datasets.strategicGoals ?? [],
                    },
                  }
                : {}),
              ...(settings.exposeSasaranKinerja
                ? {
                    sasaranKinerja: {
                      policy: settings.sasaranKinerjaScope,
                      total: datasets.sasaranKinerja?.length ?? 0,
                      data: datasets.sasaranKinerja ?? [],
                    },
                  }
                : {}),
            },
          },
          {
            "X-SIPETRI-Version": String(meta.version),
            "X-RateLimit-Remaining": String(rate.remaining),
          },
        )
        return
      }

      if (pathname === "/api/v1/integration/units") {
        const rawRole = url.searchParams.get("role")?.trim().toLowerCase()
        const role =
          rawRole === "pimpinan" || rawRole === "unit" ? rawRole : undefined
        const units = listMasterUnits(role)
        sendJson(
          res,
          200,
          {
            ok: true,
            source: "SIPETRI ITPLN",
            filterRole: role ?? "all",
            total: units.length,
            data: units,
          },
          { "X-RateLimit-Remaining": String(rate.remaining) },
        )
        return
      }
    }

    sendJson(res, 404, {
      ok: false,
      error: `Endpoint ${method} ${pathname} tidak ditemukan.`,
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[SIPETRI API] Error pada ${method} ${pathname}:`, message)
    sendJson(res, 503, {
      ok: false,
      error: "Koneksi atau operasi database PostgreSQL gagal.",
      detail: message,
    })
  }
})

async function start() {
  try {
    await ensureReady()
    console.log(
      `[SIPETRI API] Terhubung ke PostgreSQL (${config.db.database} @ ${config.db.host}:${config.db.port}).`,
    )
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[SIPETRI API] Database belum siap saat startup: ${message}`)
    console.warn(
      "[SIPETRI API] Cek DB_PASSWORD di file .env. Server tetap aktif dan akan mencoba ulang saat ada request.",
    )
  }

  server.listen(config.api.port, config.api.host, () => {
    console.log(
      `[SIPETRI API] Berjalan di http://${config.api.host}:${config.api.port}`,
    )
    console.log(
      `[SIPETRI API] Integrasi Sasaran Strategis: http://${config.api.host}:${config.api.port}/api/v1/integration/strategic-goals`,
    )
    console.log(
      `[SIPETRI API] Integrasi Sasaran Kinerja  : http://${config.api.host}:${config.api.port}/api/v1/integration/sasaran-kinerja`,
    )
    console.log(
      `[SIPETRI API] Realtime Stream (SSE)      : http://${config.api.host}:${config.api.port}/api/v1/integration/stream`,
    )
  })
}

process.on("SIGINT", async () => {
  eventHub.closeAll()
  server.close()
  await pool.end().catch(() => {})
  process.exit(0)
})

start()

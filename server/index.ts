import { createServer } from "node:http"
import type { IncomingMessage, ServerResponse } from "node:http"
import { timingSafeEqual } from "node:crypto"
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
  loadReportingState,
  queryRiskIntegrationTargets,
  queryStrategicGoals,
  saveReportingState,
  seedDefaultUsers,
  verifyStoredUserCredentials,
  type PersistedReportingState,
} from "./db.ts"
import { resolveAccountPreview } from "../src/utils/auth.ts"

const MAX_BODY_BYTES = 10 * 1024 * 1024

const config = loadServerConfig()
let pool = createDbPool(config)
let schemaReady = false

async function ensureReady(): Promise<void> {
  if (schemaReady) return
  await ensureDatabaseExists(config)
  await initSchema(pool)
  await seedDefaultUsers(pool, config)
  schemaReady = true
}

function applySecurityHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  allowCrossOriginRead = false,
) {
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("X-Frame-Options", "DENY")
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin")

  const origin = req.headers.origin
  if (origin && config.api.allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin)
    res.setHeader("Access-Control-Allow-Credentials", "true")
    res.setHeader("Vary", "Origin")
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-API-Key, Authorization",
    )
  } else if (allowCrossOriginRead && origin) {
    res.setHeader("Access-Control-Allow-Origin", origin)
    res.setHeader("Vary", "Origin")
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS")
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-API-Key")
  }
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>,
) {
  res.statusCode = statusCode
  res.setHeader("Content-Type", "application/json; charset=utf-8")
  res.end(JSON.stringify(payload, null, 2))
}

function verifyIntegrationApiKey(req: IncomingMessage): boolean {
  const expected = config.api.riskIntegrationApiKey
  if (!expected) return true

  const headerVal = req.headers["x-api-key"]
  const supplied = Array.isArray(headerVal) ? headerVal[0] : headerVal
  if (!supplied) return false

  const expectedBuf = Buffer.from(expected, "utf8")
  const suppliedBuf = Buffer.from(supplied, "utf8")
  if (expectedBuf.length !== suppliedBuf.length) return false
  return timingSafeEqual(expectedBuf, suppliedBuf)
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
      const token = extractSessionToken(
        req.headers.cookie,
        req.headers.authorization,
      )
      const session = verifySessionToken(token, config.auth.sessionSecret)
      if (!session) {
        sendJson(res, 401, { ok: false, error: "Sesi tidak aktif atau berakhir." })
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
      sendJson(res, 200, {
        ok: true,
        version: saved.version,
        merged: saved.merged,
        updatedAt: saved.updatedAt,
        ...(saved.merged ? { data: saved.state } : {}),
        syncedDocuments: saved.syncedDocuments,
        syncedTargets: saved.syncedTargets,
      })
      return
    }

    if (method === "GET" && pathname === "/api/v1/integration/units") {
      if (!verifyIntegrationApiKey(req)) {
        sendJson(res, 401, {
          ok: false,
          error: "Akses ditolak. Header X-API-Key tidak valid.",
        })
        return
      }
      const rawRole = url.searchParams.get("role")?.trim().toLowerCase()
      const role =
        rawRole === "pimpinan" || rawRole === "unit" ? rawRole : undefined
      const units = listMasterUnits(role)
      sendJson(res, 200, {
        ok: true,
        source: "SIPETRI ITPLN",
        filterRole: role ?? "all",
        total: units.length,
        data: units,
      })
      return
    }

    if (method === "GET" && pathname === "/api/v1/integration/strategic-goals") {
      if (!verifyIntegrationApiKey(req)) {
        sendJson(res, 401, {
          ok: false,
          error: "Akses ditolak. Header X-API-Key tidak valid.",
        })
        return
      }
      await ensureReady()
      const onlyActive = url.searchParams.get("active_only") === "true"
      const goals = await queryStrategicGoals(pool, onlyActive)
      sendJson(res, 200, {
        ok: true,
        source: "SIPETRI ITPLN",
        total: goals.length,
        data: goals,
      })
      return
    }

    if (method === "GET" && pathname === "/api/v1/integration/sasaran-kinerja") {
      if (!verifyIntegrationApiKey(req)) {
        sendJson(res, 401, {
          ok: false,
          error: "Akses ditolak. Header X-API-Key tidak valid.",
        })
        return
      }
      await ensureReady()
      const year = url.searchParams.get("year")?.trim() || undefined
      const unit = url.searchParams.get("unit")?.trim() || undefined
      const status = url.searchParams.get("status")?.trim() || undefined
      const rawRole = url.searchParams.get("role")?.trim().toLowerCase()
      const role =
        rawRole === "pimpinan" || rawRole === "unit" ? rawRole : undefined
      const includeDraft = url.searchParams.get("include_draft") === "true"

      const items = await queryRiskIntegrationTargets(pool, {
        year,
        unit,
        status,
        role,
        includeDraft,
      })

      sendJson(res, 200, {
        ok: true,
        source: "SIPETRI ITPLN",
        filters: {
          year: year ?? "all",
          unit: unit ?? "all",
          role: role ?? "all",
          status: status ?? (includeDraft ? "all" : "non-draft"),
        },
        total: items.length,
        data: items,
      })
      return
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
      `[SIPETRI API] Endpoint Manajemen Risiko: http://${config.api.host}:${config.api.port}/api/v1/integration/sasaran-kinerja`,
    )
  })
}

process.on("SIGINT", async () => {
  server.close()
  await pool.end().catch(() => {})
  process.exit(0)
})

start()

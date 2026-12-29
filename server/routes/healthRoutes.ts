import type { IncomingMessage, ServerResponse } from "node:http"
import { ConfigValidationError } from "../config.ts"
import type { ApiContext } from "./types.ts"
import { sendJson } from "../middleware/http.ts"

export function classifyDbError(error: unknown): {
  code: "CONFIG_ERROR" | "DB_QUOTA_EXCEEDED" | "DB_TIMEOUT" | "DB_UNAVAILABLE"
  userMessage: string
  detail: string
} {
  const detail = error instanceof Error ? error.message : String(error)
  if (error instanceof ConfigValidationError) {
    return {
      code: "CONFIG_ERROR",
      userMessage: detail,
      detail,
    }
  }
  if (
    /exceeded the quota|compute time quota|data transfer quota|storage quota|project has exceeded|operations limit|plan limit/i.test(
      detail,
    )
  ) {
    return {
      code: "DB_QUOTA_EXCEEDED",
      userMessage:
        "Kuota paket database PostgreSQL telah terlampaui. Periksa penggunaan di dashboard database Anda atau perbarui DATABASE_URL di server.",
      detail,
    }
  }
  if (/timeout|timed out|ETIMEDOUT|connection timeout/i.test(detail)) {
    return {
      code: "DB_TIMEOUT",
      userMessage:
        "Koneksi ke database PostgreSQL melebihi batas waktu. Coba muat ulang beberapa saat lagi.",
      detail,
    }
  }
  return {
    code: "DB_UNAVAILABLE",
    userMessage:
      "Layanan database PostgreSQL sedang tidak dapat dijangkau. Perubahan belum disimpan ke server; coba kembali beberapa saat lagi.",
    detail,
  }
}

export async function handleHealthRoutes(
  _req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  ctx: ApiContext,
): Promise<boolean> {
  if (method === "GET" && (pathname === "/api/health" || pathname === "/api")) {
    const startedAt = Date.now()
    try {
      await ctx.ensureReady()
      const dbCheck = await ctx.pool.query<{
        database: string
        server_time: Date
      }>("SELECT current_database() AS database, NOW() AS server_time")
      const row = dbCheck.rows[0]
      const latencyMs = Math.max(0, Date.now() - startedAt)

      sendJson(res, 200, {
        ok: true,
        connected: true,
        status: "healthy",
        service: "SIPETRI ITPLN API",
        runtime: ctx.config.runtime.isServerless
          ? "vercel-serverless"
          : "standalone-node",
        environment: ctx.config.runtime.environment,
        database: row.database,
        cloudDatabase: ctx.config.db.isCloudDatabase,
        latencyMs,
        serverTime: row.server_time.toISOString(),
        db: {
          connected: true,
          latencyMs,
          database: row.database,
        },
        realtimeMode: ctx.config.runtime.isServerless
          ? "hybrid-poll"
          : "sse-stream",
        realtimeClients: {
          integration: ctx.eventHub.count("integration"),
          app: ctx.eventHub.count("app"),
        },
      })
    } catch (error) {
      const classified = classifyDbError(error)
      sendJson(res, 503, {
        ok: false,
        connected: false,
        status: "degraded",
        service: "SIPETRI ITPLN API",
        code: classified.code,
        error: classified.userMessage,
        detail: classified.detail,
        latencyMs: Math.max(0, Date.now() - startedAt),
        db: {
          connected: false,
          code: classified.code,
        },
      })
    }
    return true
  }

  return false
}

import type { IncomingMessage, ServerResponse } from "node:http"
import type { ApiContext } from "./types.ts"
import { sendJson } from "../middleware/http.ts"

export async function handleHealthRoutes(
  _req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  ctx: ApiContext,
): Promise<boolean> {
  if (method === "GET" && (pathname === "/api/health" || pathname === "/api")) {
    await ctx.ensureReady()
    const dbCheck = await ctx.pool.query<{
      database: string
      server_time: Date
    }>("SELECT current_database() AS database, NOW() AS server_time")
    const row = dbCheck.rows[0]

    sendJson(res, 200, {
      ok: true,
      connected: true,
      service: "SIPETRI ITPLN API",
      runtime: ctx.config.runtime.isServerless
        ? "vercel-serverless"
        : "standalone-node",
      environment: ctx.config.runtime.environment,
      database: row.database,
      cloudDatabase: ctx.config.db.isCloudDatabase,
      serverTime: row.server_time.toISOString(),
      realtimeMode: ctx.config.runtime.isServerless
        ? "hybrid-poll"
        : "sse-stream",
      realtimeClients: {
        integration: ctx.eventHub.count("integration"),
        app: ctx.eventHub.count("app"),
      },
    })
    return true
  }

  return false
}

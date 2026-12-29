import { createServer } from "node:http"
import { getDefaultApiApp } from "./app.ts"
import { ConfigValidationError } from "./config.ts"

const app = getDefaultApiApp()
const { config } = app.ctx

const server = createServer((req, res) => {
  void app.handleRequest(req, res)
})

async function start() {
  const dbLabel = config.db.isCloudDatabase
    ? `Cloud PostgreSQL (${config.db.database} @ ${config.db.host})`
    : `PostgreSQL (${config.db.database} @ ${config.db.host}:${config.db.port})`

  try {
    await app.ensureReady()
    console.log(`[SIPETRI API] Terhubung ke ${dbLabel}.`)
  } catch (error: unknown) {
    if (error instanceof ConfigValidationError) {
      console.error(`[SIPETRI API] ${error.message}`)
      await app.close()
      process.exit(1)
    }
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[SIPETRI API] Database belum siap saat startup: ${message}`)
    console.warn(
      "[SIPETRI API] Cek DATABASE_URL atau DB_PASSWORD di file .env. Server tetap aktif dan akan mencoba ulang saat ada request.",
    )
  }

  server.listen(config.api.port, config.api.host, () => {
    const baseUrl = `http://${config.api.host}:${config.api.port}`
    console.log(`[SIPETRI API] Berjalan di ${baseUrl}`)
    console.log(
      `[SIPETRI API] Integrasi Sasaran Strategis: ${baseUrl}/api/v1/integration/strategic-goals`,
    )
    console.log(
      `[SIPETRI API] Integrasi Sasaran Kinerja  : ${baseUrl}/api/v1/integration/sasaran-kinerja`,
    )
    console.log(
      `[SIPETRI API] Realtime Stream (SSE)      : ${baseUrl}/api/v1/integration/stream`,
    )
  })
}

async function shutdown() {
  server.close()
  await app.close()
  process.exit(0)
}

process.on("SIGINT", () => {
  void shutdown()
})

process.on("SIGTERM", () => {
  void shutdown()
})

void start()

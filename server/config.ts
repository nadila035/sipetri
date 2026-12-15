import { randomBytes } from "node:crypto"
import { existsSync } from "node:fs"
import { resolve } from "node:path"

const envPath = resolve(process.cwd(), ".env")
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath)
}

const EPHEMERAL_SESSION_SECRET = randomBytes(32).toString("hex")

export type ServerConfig = {
  db: {
    host: string
    port: number
    user: string
    password: string
    database: string
    ssl: boolean
  }
  api: {
    host: string
    port: number
    allowedOrigins: string[]
    riskIntegrationApiKey: string
    integrationRateLimitPerMin: number
  }
  auth: {
    sessionSecret: string
    hasCustomSessionSecret: boolean
    defaultUserPassword: string
    adminPassword: string
    cookieSecure: boolean
    requireAuthForStateWrite: boolean
  }
}

export function loadServerConfig(): ServerConfig {
  const dbPort = Number.parseInt(process.env.DB_PORT || "5432", 10)
  const apiPort = Number.parseInt(process.env.API_PORT || "3001", 10)
  const rawOrigins =
    process.env.ALLOWED_ORIGINS ||
    "http://localhost:8443,http://127.0.0.1:8443,http://localhost:5173"
  const customSecret = (process.env.AUTH_SESSION_SECRET || "").trim()
  const defaultUserPassword =
    (process.env.DEFAULT_USER_PASSWORD || "").trim() || "sipetri2026"
  const adminPassword =
    (process.env.ADMIN_PASSWORD || "").trim() || defaultUserPassword

  const rateLimitPerMin = Number.parseInt(
    process.env.INTEGRATION_RATE_LIMIT_PER_MIN || "120",
    10,
  )
  const requireAuthForStateWrite =
    (process.env.REQUIRE_AUTH_FOR_STATE_WRITE || "true")
      .trim()
      .toLowerCase() !== "false"

  return {
    db: {
      host: (process.env.DB_HOST || "127.0.0.1").trim(),
      port: Number.isFinite(dbPort) ? dbPort : 5432,
      user: (process.env.DB_USER || "postgres").trim(),
      password: process.env.DB_PASSWORD ?? "",
      database: (process.env.DB_NAME || "sipetri_db").trim(),
      ssl: (process.env.DB_SSL || "false").trim().toLowerCase() === "true",
    },
    api: {
      host: (process.env.API_HOST || "127.0.0.1").trim(),
      port: Number.isFinite(apiPort) ? apiPort : 3001,
      allowedOrigins: rawOrigins
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
      riskIntegrationApiKey: (process.env.RISK_INTEGRATION_API_KEY || "").trim(),
      integrationRateLimitPerMin: Number.isFinite(rateLimitPerMin)
        ? Math.max(10, rateLimitPerMin)
        : 120,
    },
    auth: {
      sessionSecret: customSecret || EPHEMERAL_SESSION_SECRET,
      hasCustomSessionSecret: Boolean(customSecret),
      defaultUserPassword,
      adminPassword,
      cookieSecure:
        (process.env.COOKIE_SECURE || "false").trim().toLowerCase() === "true",
      requireAuthForStateWrite,
    },
  }
}

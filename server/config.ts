import { createHash, randomBytes } from "node:crypto"
import { existsSync } from "node:fs"
import { resolve } from "node:path"

const envPath = resolve(process.cwd(), ".env")
if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath)
}

const EPHEMERAL_SESSION_SECRET = randomBytes(32).toString("hex")

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ConfigValidationError"
  }
}

export type ServerConfig = {
  runtime: {
    isVercel: boolean
    isServerless: boolean
    isProduction: boolean
    environment: string
  }
  db: {
    connectionString: string
    isCloudDatabase: boolean
    host: string
    port: number
    user: string
    password: string
    database: string
    ssl: boolean
    maxPoolSize: number
    connectionTimeoutMs: number
    idleTimeoutMs: number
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
    sessionSecretSource: "env" | "derived" | "ephemeral"
    defaultUserPassword: string
    adminPassword: string
    hasDefaultUserPassword: boolean
    hasAdminPassword: boolean
    cookieSecure: boolean
    requireAuthForStateWrite: boolean
  }
}

export function getMissingInitialPasswordVars(
  config: ServerConfig,
  options: { requireAdmin?: boolean; requireDefaultUser?: boolean } = {},
): Array<"ADMIN_PASSWORD" | "DEFAULT_USER_PASSWORD"> {
  const { requireAdmin = true, requireDefaultUser = true } = options
  const missing: Array<"ADMIN_PASSWORD" | "DEFAULT_USER_PASSWORD"> = []
  if (requireAdmin && !config.auth.hasAdminPassword) {
    missing.push("ADMIN_PASSWORD")
  }
  if (requireDefaultUser && !config.auth.hasDefaultUserPassword) {
    missing.push("DEFAULT_USER_PASSWORD")
  }
  return missing
}

function normalizeOrigin(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`
  try {
    return new URL(withProtocol).origin
  } catch {
    return ""
  }
}

function parseConnectionStringDetails(connectionString: string): {
  host: string
  port: number
  user: string
  database: string
  sslMode: string
  isLocalHost: boolean
} | null {
  if (!connectionString) return null
  try {
    const parsed = new URL(connectionString)
    const host = parsed.hostname || ""
    const port = parsed.port ? Number.parseInt(parsed.port, 10) : 5432
    const database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""))
    const user = decodeURIComponent(parsed.username || "")
    const sslMode = (parsed.searchParams.get("sslmode") || "").trim().toLowerCase()
    const normalizedHost = host.toLowerCase()
    const isLocalHost =
      normalizedHost === "localhost" ||
      normalizedHost === "127.0.0.1" ||
      normalizedHost === "::1"
    return {
      host,
      port: Number.isFinite(port) ? port : 5432,
      user,
      database,
      sslMode,
      isLocalHost,
    }
  } catch {
    return null
  }
}

export function loadServerConfig(
  env: NodeJS.ProcessEnv = process.env,
): ServerConfig {
  const isVercel =
    env.VERCEL === "1" ||
    (env.VERCEL || "").trim().toLowerCase() === "true" ||
    Boolean(env.VERCEL_ENV)
  const isServerless =
    isVercel ||
    Boolean(env.AWS_LAMBDA_FUNCTION_NAME) ||
    (env.SIPETRI_SERVERLESS || "").trim().toLowerCase() === "true"
  const environment = (
    env.VERCEL_ENV ||
    env.NODE_ENV ||
    (isVercel ? "production" : "development")
  ).trim()
  const normalizedEnvironment = environment.toLowerCase()
  const isProduction =
    normalizedEnvironment === "production" ||
    (isVercel &&
      normalizedEnvironment !== "development" &&
      normalizedEnvironment !== "test")

  const candidateUrls = [
    env.DATABASE_URL_POOLED,
    env.DATABASE_URL,
    env.POSTGRES_URL,
    env.POSTGRES_PRISMA_URL,
    env.POSTGRES_URL_NON_POOLING,
  ]
    .map((val) => (val || "").trim())
    .filter(Boolean)

  const connectionString =
    candidateUrls.find((u) => /^postgres(?:ql)?:\/\//i.test(u)) ||
    candidateUrls[0] ||
    ""

  const urlDetails = parseConnectionStringDetails(connectionString)
  const isCloudDatabase = Boolean(
    connectionString && (!urlDetails || !urlDetails.isLocalHost),
  )

  const dbPort = Number.parseInt(env.DB_PORT || "5432", 10)
  const apiPort = Number.parseInt(env.API_PORT || "3001", 10)

  const rawDbSsl = (env.DB_SSL || "").trim().toLowerCase()
  let dbSsl = false
  if (rawDbSsl === "true") {
    dbSsl = true
  } else if (rawDbSsl === "false") {
    dbSsl = false
  } else if (urlDetails?.sslMode === "disable") {
    dbSsl = false
  } else if (urlDetails?.sslMode) {
    dbSsl = true
  } else {
    dbSsl = isCloudDatabase
  }

  const parsedMaxPool = Number.parseInt(env.DB_POOL_MAX || "", 10)
  const maxPoolSize = Number.isFinite(parsedMaxPool)
    ? Math.max(1, Math.min(30, parsedMaxPool))
    : isServerless
      ? 5
      : 15

  const rawOrigins =
    env.ALLOWED_ORIGINS ||
    "http://localhost:8443,http://127.0.0.1:8443,http://localhost:5173"
  const originCandidates = [
    ...rawOrigins.split(","),
    env.VERCEL_URL || "",
    env.VERCEL_BRANCH_URL || "",
    env.VERCEL_PROJECT_PRODUCTION_URL || "",
    env.PUBLIC_APP_URL || "",
  ]
  const allowedOrigins = Array.from(
    new Set(originCandidates.map(normalizeOrigin).filter(Boolean)),
  )

  const customSecret = (env.AUTH_SESSION_SECRET || "").trim()
  let sessionSecret = EPHEMERAL_SESSION_SECRET
  let sessionSecretSource: "env" | "derived" | "ephemeral" = "ephemeral"
  if (customSecret) {
    sessionSecret = customSecret
    sessionSecretSource = "env"
  } else if (connectionString) {
    sessionSecret = createHash("sha256")
      .update(`sipetri-session-fallback:v1:${connectionString}`, "utf8")
      .digest("hex")
    sessionSecretSource = "derived"
  }

  const defaultUserPassword = (env.DEFAULT_USER_PASSWORD || "").trim()
  const adminPassword = (env.ADMIN_PASSWORD || "").trim()

  const rateLimitPerMin = Number.parseInt(
    env.INTEGRATION_RATE_LIMIT_PER_MIN || "120",
    10,
  )
  const requireAuthForStateWrite =
    (env.REQUIRE_AUTH_FOR_STATE_WRITE || "true")
      .trim()
      .toLowerCase() !== "false"

  const rawCookieSecure = (env.COOKIE_SECURE || "").trim().toLowerCase()
  const cookieSecure =
    rawCookieSecure === "true"
      ? true
      : rawCookieSecure === "false"
        ? false
        : isVercel

  return {
    runtime: {
      isVercel,
      isServerless,
      isProduction,
      environment,
    },
    db: {
      connectionString,
      isCloudDatabase,
      host: urlDetails?.host || (env.DB_HOST || "127.0.0.1").trim(),
      port: urlDetails?.port || (Number.isFinite(dbPort) ? dbPort : 5432),
      user: urlDetails?.user || (env.DB_USER || "postgres").trim(),
      password: env.DB_PASSWORD ?? "",
      database: urlDetails?.database || (env.DB_NAME || "sipetri_db").trim(),
      ssl: dbSsl,
      maxPoolSize,
      connectionTimeoutMs: isCloudDatabase ? 15_000 : 5_000,
      idleTimeoutMs: isServerless ? 10_000 : 30_000,
    },
    api: {
      host: (env.API_HOST || "127.0.0.1").trim(),
      port: Number.isFinite(apiPort) ? apiPort : 3001,
      allowedOrigins,
      riskIntegrationApiKey: (env.RISK_INTEGRATION_API_KEY || "").trim(),
      integrationRateLimitPerMin: Number.isFinite(rateLimitPerMin)
        ? Math.max(10, rateLimitPerMin)
        : 120,
    },
    auth: {
      sessionSecret,
      hasCustomSessionSecret: Boolean(customSecret),
      sessionSecretSource,
      defaultUserPassword,
      adminPassword,
      hasDefaultUserPassword: Boolean(defaultUserPassword),
      hasAdminPassword: Boolean(adminPassword),
      cookieSecure,
      requireAuthForStateWrite,
    },
  }
}

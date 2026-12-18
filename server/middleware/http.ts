import type { IncomingMessage, ServerResponse } from "node:http"
import type { AuthSession } from "../../src/types/index.ts"
import { extractSessionToken, verifySessionToken } from "../auth.ts"
import type { ServerConfig } from "../config.ts"
import type { PersistedReportingState } from "../db.ts"

const MAX_BODY_BYTES = 10 * 1024 * 1024

export class HttpRequestError extends Error {
  readonly statusCode: number

  constructor(statusCode: number, message: string) {
    super(message)
    this.name = "HttpRequestError"
    this.statusCode = statusCode
  }
}

export function getClientIp(req: IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"]
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim()
  }
  if (Array.isArray(forwarded) && forwarded[0]?.trim()) {
    return forwarded[0].split(",")[0].trim()
  }
  return req.socket?.remoteAddress || "unknown"
}

export function getRequestHost(
  req: IncomingMessage,
  fallbackHost: string,
): string {
  const forwardedHost = req.headers["x-forwarded-host"]
  const rawForwarded = Array.isArray(forwardedHost)
    ? forwardedHost[0]
    : forwardedHost
  if (rawForwarded && rawForwarded.trim()) {
    return rawForwarded.split(",")[0].trim()
  }
  if (req.headers.host && req.headers.host.trim()) {
    return req.headers.host.trim()
  }
  return fallbackHost
}

const RAW_TRAVERSAL_PATTERN =
  /(?:^|[\\/])\.\.(?:[\\/;?#]|$)|\.\.(?:%2f|%5c|%3b)|(?:%2f|%5c)\.\.|%2e%2e|%252e|%2e\.|\.%2e|[\\]|%5c|%00|\u0000|%c0%a[ef]|%c1%9c|[\uFF0E\uFF0F\uFF3C\u2044]/i

function safePartialDecode(value: string): string {
  return value
    .replace(/%2e/gi, ".")
    .replace(/%2f/gi, "/")
    .replace(/%5c/gi, "\\")
    .replace(/%3b/gi, ";")
    .replace(/%00/gi, "\u0000")
    .replace(/%25/gi, "%")
}

export function stringHasPathTraversal(initial: string): boolean {
  let cur = initial
  for (let i = 0; i < 6; i += 1) {
    if (RAW_TRAVERSAL_PATTERN.test(cur)) return true
    try {
      const next = decodeURIComponent(cur)
      if (next === cur) break
      cur = next
    } catch {
      const next = safePartialDecode(cur)
      if (RAW_TRAVERSAL_PATTERN.test(next)) return true
      if (next === cur) break
      cur = next
    }
  }
  return false
}

export function hasRawPathTraversal(req: IncomingMessage): boolean {
  const candidates: string[] = []
  const rawUrl = String(req.url || "")
  const qIdx = rawUrl.indexOf("?")
  const rawPath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl
  if (rawPath) candidates.push(rawPath)
  if (qIdx >= 0) {
    const rawQuery = rawUrl.slice(qIdx + 1)
    for (const pair of rawQuery.split("&")) {
      const eqIdx = pair.indexOf("=")
      const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair
      const rawVal = eqIdx >= 0 ? pair.slice(eqIdx + 1) : ""
      let decodedKey = rawKey
      let keyDecodeFailed = false
      try {
        decodedKey = decodeURIComponent(rawKey)
      } catch {
        keyDecodeFailed = true
        decodedKey = safePartialDecode(rawKey).replace(/%5f/gi, "_")
      }
      if (
        rawKey === "__path" ||
        decodedKey === "__path" ||
        (keyDecodeFailed && /path/i.test(decodedKey))
      ) {
        candidates.push(rawVal)
      }
    }
  }
  for (const headerName of [
    "x-vercel-original-path",
    "x-invoke-path",
    "x-forwarded-uri",
  ] as const) {
    const hdr = req.headers[headerName]
    const hdrVal = Array.isArray(hdr) ? hdr[0] : hdr
    if (hdrVal) candidates.push(String(hdrVal).split("?")[0])
  }

  for (const initial of candidates) {
    if (stringHasPathTraversal(initial)) return true
  }
  return false
}

export function resolveRequestUrl(
  req: IncomingMessage,
  fallbackHost: string,
): URL {
  const rawProto = req.headers["x-forwarded-proto"]
  const protoHeader = Array.isArray(rawProto) ? rawProto[0] : rawProto
  const proto =
    protoHeader && protoHeader.split(",")[0].trim().toLowerCase() === "https"
      ? "https"
      : "http"
  const host = getRequestHost(req, fallbackHost)
  const parsed = new URL(req.url || "/", `${proto}://${host}`)

  const isRewriteEntry =
    parsed.pathname === "/api" ||
    parsed.pathname === "/api/" ||
    parsed.pathname === "/api/index"

  if (isRewriteEntry && parsed.searchParams.has("__path")) {
    const rawSubPath = parsed.searchParams.get("__path") || ""
    parsed.searchParams.delete("__path")
    if (stringHasPathTraversal(rawSubPath)) {
      parsed.pathname = "/api/__invalid_path__"
      return parsed
    }
    const cleaned = rawSubPath.replace(/^\/+/, "")
    parsed.pathname = cleaned ? `/api/${cleaned}` : "/api"
    return parsed
  }

  if (isRewriteEntry) {
    const originalHeader = req.headers["x-vercel-original-path"]
    const originalPath = Array.isArray(originalHeader)
      ? originalHeader[0]
      : originalHeader
    if (originalPath && originalPath.startsWith("/api/")) {
      const pathOnly = originalPath.split("?")[0]
      if (pathOnly) {
        parsed.pathname = pathOnly
      }
    }
  }

  return parsed
}

function isSameOriginHeader(
  origin: string,
  req: IncomingMessage,
  fallbackHost: string,
): boolean {
  try {
    const originHost = new URL(origin).host.toLowerCase()
    const requestHost = getRequestHost(req, fallbackHost).toLowerCase()
    return Boolean(originHost) && originHost === requestHost
  } catch {
    return false
  }
}

export function applySecurityHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  options: {
    config: ServerConfig
    extraOrigins: string[]
    isIntegrationRoute?: boolean
    isEvidenceRoute?: boolean
  },
) {
  const isIntegrationRoute = Boolean(options.isIntegrationRoute)
  const isEvidenceRoute = Boolean(options.isEvidenceRoute)
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("X-Frame-Options", isEvidenceRoute ? "SAMEORIGIN" : "DENY")
  if (isEvidenceRoute) {
    res.setHeader("Content-Security-Policy", "frame-ancestors 'self'")
  }
  res.setHeader(
    "Referrer-Policy",
    isIntegrationRoute ? "no-referrer" : "strict-origin-when-cross-origin",
  )

  const origin = req.headers.origin
  if (!origin) return

  const fallbackHost = `${options.config.api.host}:${options.config.api.port}`
  const allAllowedOrigins = new Set([
    ...options.config.api.allowedOrigins,
    ...options.extraOrigins,
  ])
  const sameOrigin = isSameOriginHeader(origin, req, fallbackHost)

  if (sameOrigin || allAllowedOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin)
    res.setHeader("Access-Control-Allow-Credentials", "true")
    res.setHeader("Vary", "Origin")
    res.setHeader(
      "Access-Control-Allow-Methods",
      isIntegrationRoute ? "GET, OPTIONS" : "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    )
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-API-Key, Authorization, X-Expected-User",
    )
  } else if (isIntegrationRoute && options.extraOrigins.length === 0) {
    res.setHeader("Access-Control-Allow-Origin", origin)
    res.setHeader("Vary", "Origin")
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS")
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-API-Key, Authorization, X-Expected-User",
    )
  }
}

export function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
) {
  if (res.writableEnded) return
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

export function sendServerlessSseSnapshot(
  res: ServerResponse,
  eventName: string,
  payload: Record<string, unknown>,
  retryMs = 5000,
) {
  if (res.writableEnded) return
  res.statusCode = 200
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8")
  res.setHeader("Cache-Control", "no-store, no-cache, no-transform")
  res.setHeader("X-Accel-Buffering", "no")
  const eventId = `${Date.now()}-snap`
  res.end(
    `retry: ${retryMs}\nid: ${eventId}\nevent: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`,
  )
}

export function getAuthenticatedSession(
  req: IncomingMessage,
  config: ServerConfig,
): AuthSession | null {
  const token = extractSessionToken(
    req.headers.cookie,
    req.headers.authorization,
  )
  return verifySessionToken(token, config.auth.sessionSecret)
}

type MaybePreParsedRequest = IncomingMessage & {
  body?: unknown
}

export function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const preParsed = (req as MaybePreParsedRequest).body
  if (preParsed !== undefined) {
    if (preParsed === null) return Promise.resolve({})
    if (typeof preParsed === "string") {
      try {
        return Promise.resolve(preParsed.trim() ? JSON.parse(preParsed) : {})
      } catch {
        return Promise.reject(
          new HttpRequestError(400, "Format JSON tidak valid."),
        )
      }
    }
    if (Buffer.isBuffer(preParsed)) {
      try {
        const raw = preParsed.toString("utf8")
        return Promise.resolve(raw.trim() ? JSON.parse(raw) : {})
      } catch {
        return Promise.reject(
          new HttpRequestError(400, "Format JSON tidak valid."),
        )
      }
    }
    if (typeof preParsed === "object") {
      return Promise.resolve(preParsed)
    }
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let totalBytes = 0
    let settled = false

    req.on("data", (chunk: Buffer | string) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8")
      totalBytes += buf.length
      if (totalBytes > MAX_BODY_BYTES) {
        settled = true
        reject(
          new HttpRequestError(
            413,
            "Ukuran payload melebihi batas maksimum 10 MB.",
          ),
        )
        req.destroy()
        return
      }
      chunks.push(buf)
    })

    req.on("end", () => {
      if (settled) return
      settled = true
      try {
        const raw = Buffer.concat(chunks).toString("utf8")
        resolve(raw.trim() ? JSON.parse(raw) : {})
      } catch {
        reject(new HttpRequestError(400, "Format JSON tidak valid."))
      }
    })

    req.on("error", (err) => {
      if (settled) return
      settled = true
      reject(err)
    })
  })
}

export function isValidReportingState(
  value: unknown,
): value is PersistedReportingState {
  if (!value || typeof value !== "object") return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.year === "string" &&
    typeof candidate.quarter === "string" &&
    Array.isArray(candidate.records)
  )
}

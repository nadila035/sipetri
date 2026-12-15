import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto"
import type { IncomingMessage, ServerResponse } from "node:http"
import type {
  IntegrationSasaranKinerjaDto,
  IntegrationStrategicGoalDto,
  RiskIntegrationEventType,
  RiskIntegrationSettings,
  RiskWebhookDeliveryLog,
} from "../src/utils/riskIntegration.ts"

export function hashApiKey(rawKey: string): string {
  return createHash("sha256").update(rawKey, "utf8").digest("hex")
}

export function generateIntegrationApiKey(): {
  plainKey: string
  hash: string
  prefix: string
} {
  const token = randomBytes(24).toString("hex")
  const plainKey = `sip_live_${token}`
  return {
    plainKey,
    hash: hashApiKey(plainKey),
    prefix: `${plainKey.slice(0, 15)}...`,
  }
}

export function generateWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString("hex")}`
}

export function signWebhookPayload(
  rawBody: string,
  timestampIso: string,
  secret: string,
): string {
  return `sha256=${createHmac("sha256", secret)
    .update(`${timestampIso}.${rawBody}`, "utf8")
    .digest("hex")}`
}

export function verifyWebhookSignature(
  rawBody: string,
  timestampIso: string,
  suppliedSignature: string,
  secret: string,
): boolean {
  if (!suppliedSignature || !secret) return false
  const expected = signWebhookPayload(rawBody, timestampIso, secret)
  const expectedBuf = Buffer.from(expected, "utf8")
  const suppliedBuf = Buffer.from(suppliedSignature, "utf8")
  if (expectedBuf.length !== suppliedBuf.length) return false
  return timingSafeEqual(expectedBuf, suppliedBuf)
}

export function timingSafeMatchStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8")
  const bufB = Buffer.from(b, "utf8")
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

export function extractIntegrationApiKey(
  req: IncomingMessage,
  url: URL,
  allowQueryParam = false,
): string {
  const headerVal = req.headers["x-api-key"]
  const fromHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal
  if (fromHeader?.trim()) return fromHeader.trim()

  const authVal = req.headers.authorization
  if (typeof authVal === "string") {
    if (authVal.startsWith("ApiKey ")) return authVal.slice(7).trim()
    if (authVal.startsWith("Bearer ")) return authVal.slice(7).trim()
  }

  if (allowQueryParam) {
    const q = url.searchParams.get("api_key")?.trim()
    if (q) return q
  }
  return ""
}

export function verifyIntegrationAccess(options: {
  suppliedKey: string
  requireApiKey: boolean
  storedKeyHash: string
  envApiKey: string
}): { ok: boolean; error?: string } {
  const { suppliedKey, requireApiKey, storedKeyHash, envApiKey } = options
  const hasAnyConfiguredKey = Boolean(storedKeyHash || envApiKey)

  if (!requireApiKey && !hasAnyConfiguredKey) {
    return { ok: true }
  }

  if (!hasAnyConfiguredKey) {
    return {
      ok: false,
      error:
        "API Key integrasi belum dibuat. Admin SIPETRI wajib membuat API Key melalui menu Integrasi API atau mengatur RISK_INTEGRATION_API_KEY.",
    }
  }

  if (!suppliedKey) {
    return {
      ok: false,
      error: "Akses ditolak. Sertakan header X-API-Key yang valid.",
    }
  }

  if (storedKeyHash) {
    const suppliedHash = hashApiKey(suppliedKey)
    if (timingSafeMatchStrings(suppliedHash, storedKeyHash)) {
      return { ok: true }
    }
  }

  if (envApiKey && timingSafeMatchStrings(suppliedKey, envApiKey)) {
    return { ok: true }
  }

  return {
    ok: false,
    error: "Akses ditolak. Header X-API-Key tidak valid.",
  }
}

export function computeDatasetFingerprint(items: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(items ?? []), "utf8")
    .digest("hex")
}

export type SlidingRateLimiter = {
  check: (key: string, nowMs?: number) => {
    allowed: boolean
    remaining: number
    retryAfterSec: number
  }
}

export function createSlidingRateLimiter(
  maxRequests: number,
  windowMs = 60_000,
): SlidingRateLimiter {
  const hits = new Map<string, number[]>()
  const limit = Math.max(10, maxRequests)

  return {
    check(key: string, nowMs = Date.now()) {
      const cutoff = nowMs - windowMs
      const list = (hits.get(key) ?? []).filter((ts) => ts > cutoff)
      if (list.length >= limit) {
        const oldest = list[0] ?? nowMs
        const retryAfterSec = Math.max(
          1,
          Math.ceil((oldest + windowMs - nowMs) / 1000),
        )
        hits.set(key, list)
        return { allowed: false, remaining: 0, retryAfterSec }
      }
      list.push(nowMs)
      hits.set(key, list)
      if (hits.size > 2000) {
        for (const [k, v] of hits.entries()) {
          if (v.every((ts) => ts <= cutoff)) hits.delete(k)
        }
      }
      return {
        allowed: true,
        remaining: Math.max(0, limit - list.length),
        retryAfterSec: 0,
      }
    },
  }
}

type SseClient = {
  id: string
  res: ServerResponse
  channel: "integration" | "app"
  includeData: boolean
  yearFilter?: string
  unitFilter?: string
  roleFilter?: "pimpinan" | "unit"
}

export class RealtimeEventHub {
  private clients = new Map<string, SseClient>()
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null

  private ensureHeartbeat() {
    if (this.heartbeatTimer) return
    this.heartbeatTimer = setInterval(() => {
      for (const [id, client] of this.clients.entries()) {
        if (client.res.writableEnded || client.res.destroyed) {
          this.clients.delete(id)
          continue
        }
        try {
          client.res.write(`: keepalive ${new Date().toISOString()}\n\n`)
        } catch {
          this.clients.delete(id)
        }
      }
      if (this.clients.size === 0 && this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer)
        this.heartbeatTimer = null
      }
    }, 25_000)
    if (typeof this.heartbeatTimer.unref === "function") {
      this.heartbeatTimer.unref()
    }
  }

  subscribe(
    req: IncomingMessage,
    res: ServerResponse,
    options: {
      channel: "integration" | "app"
      includeData?: boolean
      yearFilter?: string
      unitFilter?: string
      roleFilter?: "pimpinan" | "unit"
      initialPayload: Record<string, unknown>
    },
  ): string {
    const id = randomUUID()
    res.statusCode = 200
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8")
    res.setHeader("Cache-Control", "no-store, no-cache, no-transform")
    res.setHeader("Connection", "keep-alive")
    res.setHeader("X-Accel-Buffering", "no")
    res.flushHeaders?.()

    const client: SseClient = {
      id,
      res,
      channel: options.channel,
      includeData: Boolean(options.includeData),
      yearFilter: options.yearFilter,
      unitFilter: options.unitFilter,
      roleFilter: options.roleFilter,
    }
    this.clients.set(id, client)
    this.ensureHeartbeat()

    this.sendToClient(client, "connected", options.initialPayload)

    const cleanup = () => {
      this.clients.delete(id)
    }
    req.on("close", cleanup)
    res.on("close", cleanup)
    res.on("error", cleanup)

    return id
  }

  private sendToClient(
    client: SseClient,
    eventName: string,
    payload: Record<string, unknown>,
  ) {
    if (client.res.writableEnded || client.res.destroyed) {
      this.clients.delete(client.id)
      return
    }
    try {
      const eventId = `${Date.now()}-${client.id.slice(0, 6)}`
      client.res.write(
        `id: ${eventId}\nevent: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`,
      )
    } catch {
      this.clients.delete(client.id)
    }
  }

  broadcastAppStateUpdate(payload: { version: number; updatedAt: string }) {
    for (const client of this.clients.values()) {
      if (client.channel !== "app") continue
      this.sendToClient(client, "state.updated", payload)
    }
  }

  broadcastIntegrationUpdate(options: {
    eventType: RiskIntegrationEventType
    version: number
    updatedAt: string
    strategicGoals?: IntegrationStrategicGoalDto[]
    sasaranKinerja?: IntegrationSasaranKinerjaDto[]
  }) {
    for (const client of this.clients.values()) {
      if (client.channel !== "integration") continue
      const filteredTargets = options.sasaranKinerja
        ? options.sasaranKinerja.filter((item) => {
            if (client.yearFilter && item.tahun !== client.yearFilter) {
              return false
            }
            if (client.roleFilter === "pimpinan" && !item.unit.isPimpinan) {
              return false
            }
            if (client.roleFilter === "unit" && item.unit.isPimpinan) {
              return false
            }
            if (client.unitFilter) {
              const q = client.unitFilter.toLowerCase()
              if (
                item.unit.kodeUnit.toLowerCase() !== q &&
                item.unit.kodeResmi.toLowerCase() !== q &&
                item.unit.namaUnit.toLowerCase() !== q &&
                item.unit.unitInduk.toLowerCase() !== q
              ) {
                return false
              }
            }
            return true
          })
        : undefined

      const payload: Record<string, unknown> = {
        source: "SIPETRI ITPLN",
        event: options.eventType,
        version: options.version,
        updatedAt: options.updatedAt,
        counts: {
          ...(options.strategicGoals
            ? { sasaranStrategis: options.strategicGoals.length }
            : {}),
          ...(filteredTargets
            ? { sasaranKinerja: filteredTargets.length }
            : {}),
        },
      }
      if (client.includeData) {
        payload.datasets = {
          ...(options.strategicGoals
            ? { sasaranStrategis: options.strategicGoals }
            : {}),
          ...(filteredTargets ? { sasaranKinerja: filteredTargets } : {}),
        }
      }
      this.sendToClient(client, options.eventType, payload)
    }
  }

  count(channel?: "integration" | "app"): number {
    let total = 0
    for (const [id, client] of this.clients.entries()) {
      if (client.res.writableEnded || client.res.destroyed) {
        this.clients.delete(id)
        continue
      }
      if (!channel || client.channel === channel) total += 1
    }
    return total
  }

  closeAll() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    for (const client of this.clients.values()) {
      try {
        client.res.end()
      } catch {
        // Ignore stream close errors on shutdown.
      }
    }
    this.clients.clear()
  }
}

export async function deliverRiskWebhook(options: {
  webhookUrl: string
  webhookSecret: string
  eventType: RiskIntegrationEventType
  version: number
  updatedAt: string
  settings: RiskIntegrationSettings
  strategicGoals?: IntegrationStrategicGoalDto[]
  sasaranKinerja?: IntegrationSasaranKinerjaDto[]
}): Promise<RiskWebhookDeliveryLog> {
  const deliveryId = randomUUID()
  const timestamp = new Date().toISOString()
  const startedAt = Date.now()

  const payload = {
    source: "SIPETRI ITPLN",
    deliveryId,
    event: options.eventType,
    version: options.version,
    timestamp,
    updatedAt: options.updatedAt,
    policy: {
      exposeStrategicGoals: options.settings.exposeStrategicGoals,
      exposeSasaranKinerja: options.settings.exposeSasaranKinerja,
      sasaranKinerjaScope: options.settings.sasaranKinerjaScope,
      activeGoalsOnly: options.settings.activeGoalsOnly,
    },
    datasets: {
      ...(options.settings.exposeStrategicGoals && options.strategicGoals
        ? {
            sasaranStrategis: {
              total: options.strategicGoals.length,
              data: options.strategicGoals,
            },
          }
        : {}),
      ...(options.settings.exposeSasaranKinerja && options.sasaranKinerja
        ? {
            sasaranKinerja: {
              total: options.sasaranKinerja.length,
              data: options.sasaranKinerja,
            },
          }
        : {}),
    },
  }

  const rawBody = JSON.stringify(payload)
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "User-Agent": "SIPETRI-ITPLN-Integration/1.0",
    "X-SIPETRI-Event": options.eventType,
    "X-SIPETRI-Delivery": deliveryId,
    "X-SIPETRI-Timestamp": timestamp,
  }
  if (options.webhookSecret) {
    headers["X-SIPETRI-Signature"] = signWebhookPayload(
      rawBody,
      timestamp,
      options.webhookSecret,
    )
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)

  try {
    const response = await fetch(options.webhookUrl, {
      method: "POST",
      headers,
      body: rawBody,
      signal: controller.signal,
    })
    const durationMs = Date.now() - startedAt
    const ok = response.ok
    let errorMessage = ""
    if (!ok) {
      const text = await response.text().catch(() => "")
      errorMessage = `HTTP ${response.status}${text ? `: ${text.slice(0, 180)}` : ""}`
    }
    return {
      id: deliveryId,
      eventType: options.eventType,
      webhookUrl: options.webhookUrl,
      statusCode: response.status,
      ok,
      durationMs,
      errorMessage,
      version: options.version,
      sentAt: timestamp,
    }
  } catch (error: unknown) {
    const durationMs = Date.now() - startedAt
    const msg =
      error instanceof Error
        ? error.name === "AbortError"
          ? "Timeout melebihi 8 detik saat menghubungi endpoint webhook."
          : error.message
        : String(error)
    return {
      id: deliveryId,
      eventType: options.eventType,
      webhookUrl: options.webhookUrl,
      statusCode: null,
      ok: false,
      durationMs,
      errorMessage: msg.slice(0, 240),
      version: options.version,
      sentAt: timestamp,
    }
  } finally {
    clearTimeout(timeout)
  }
}

import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { Readable } from "node:stream"

import {
  buildIntegrationEndpointUrls,
  buildIntegrationSnippets,
  buildLocalSasaranKinerjaPayload,
  buildLocalStrategicGoalsPayload,
  normalizeAllowedOrigins,
  validateWebhookUrl,
} from "./src/utils/riskIntegration.ts"
import {
  computeDatasetFingerprint,
  createSlidingRateLimiter,
  generateIntegrationApiKey,
  generateWebhookSecret,
  hashApiKey,
  signWebhookPayload,
  verifyIntegrationAccess,
  verifyWebhookSignature,
} from "./server/integration.ts"
import { loadServerConfig } from "./server/config.ts"
import {
  HttpRequestError,
  readJsonBody,
  resolveRequestUrl,
} from "./server/middleware/http.ts"
import { createApiApp } from "./server/app.ts"

test("API key generator produces sip_live_ key, SHA-256 hash, and fail-closed verification", () => {
  const generated = generateIntegrationApiKey()
  assert.ok(generated.plainKey.startsWith("sip_live_"))
  assert.equal(generated.plainKey.length, "sip_live_".length + 48)
  assert.equal(generated.hash, hashApiKey(generated.plainKey))
  assert.ok(generated.prefix.startsWith("sip_live_"))
  assert.ok(generated.prefix.endsWith("..."))

  // Fail-closed when requireApiKey is true and no key is configured yet
  const failClosed = verifyIntegrationAccess({
    suppliedKey: "",
    requireApiKey: true,
    storedKeyHash: "",
    envApiKey: "",
  })
  assert.equal(failClosed.ok, false)

  // Reject missing or wrong key
  assert.equal(
    verifyIntegrationAccess({
      suppliedKey: "",
      requireApiKey: true,
      storedKeyHash: generated.hash,
      envApiKey: "",
    }).ok,
    false,
  )
  assert.equal(
    verifyIntegrationAccess({
      suppliedKey: "sip_live_wrong_key",
      requireApiKey: true,
      storedKeyHash: generated.hash,
      envApiKey: "",
    }).ok,
    false,
  )

  // Accept valid stored hashed key
  assert.equal(
    verifyIntegrationAccess({
      suppliedKey: generated.plainKey,
      requireApiKey: true,
      storedKeyHash: generated.hash,
      envApiKey: "",
    }).ok,
    true,
  )

  // Accept fallback env key
  assert.equal(
    verifyIntegrationAccess({
      suppliedKey: "env-secret-key-32chars-minimum-0001",
      requireApiKey: true,
      storedKeyHash: "",
      envApiKey: "env-secret-key-32chars-minimum-0001",
    }).ok,
    true,
  )
})

test("Webhook HMAC-SHA256 signing verifies authentic payloads and rejects tampering", () => {
  const secret = generateWebhookSecret()
  assert.ok(secret.startsWith("whsec_"))

  const body = JSON.stringify({ event: "sasaran_kinerja.updated", version: 7 })
  const ts = "2026-12-15T00:35:00.000Z"
  const sig = signWebhookPayload(body, ts, secret)
  assert.ok(sig.startsWith("sha256="))

  assert.equal(verifyWebhookSignature(body, ts, sig, secret), true)
  assert.equal(
    verifyWebhookSignature(`${body} `, ts, sig, secret),
    false,
    "Tampered body must fail HMAC check",
  )
  assert.equal(
    verifyWebhookSignature(body, "2026-12-15T00:36:00.000Z", sig, secret),
    false,
    "Tampered timestamp must fail HMAC check",
  )
  assert.equal(
    verifyWebhookSignature(body, ts, sig, "whsec_other"),
    false,
    "Wrong secret must fail HMAC check",
  )
})

test("Webhook URL & CORS origin validators enforce HTTPS for public BPTI deployment", () => {
  assert.equal(validateWebhookUrl("").ok, true)
  assert.equal(
    validateWebhookUrl("https://manrisk.itpln.ac.id/api/webhooks/sipetri").ok,
    true,
  )
  assert.equal(
    validateWebhookUrl("http://localhost:4000/webhook").ok,
    true,
  )
  assert.equal(
    validateWebhookUrl("http://manrisk.itpln.ac.id/webhook").ok,
    false,
  )
  assert.equal(validateWebhookUrl("javascript:alert(1)").ok, false)

  const origins = normalizeAllowedOrigins(
    "https://manrisk.itpln.ac.id/\nhttps://sipetri.itpln.ac.id/dashboard, not-a-url, https://manrisk.itpln.ac.id",
  )
  assert.deepEqual(origins, [
    "https://manrisk.itpln.ac.id",
    "https://sipetri.itpln.ac.id",
  ])
})

test("Local mirror payloads strictly enforce approved_only scope, activeGoalsOnly, and exclude Triwulan records", () => {
  const goals = [
    {
      id: "ss-1",
      code: "SS01",
      name: "Mutu Akademik",
      description: "Desc 1",
      active: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    },
    {
      id: "ss-2",
      code: "SS02",
      name: "Arsip Lama",
      description: "Nonaktif",
      active: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    },
  ]

  assert.equal(buildLocalStrategicGoalsPayload(goals, true).length, 1)
  assert.equal(buildLocalStrategicGoalsPayload(goals, false).length, 2)

  const makeSkRecord = (id, status, unitCode = "PRODI S1-TI", parent = "FTEN") => ({
    id,
    type: "Sasaran Kinerja",
    title: "Sasaran Kinerja Tahun 2026",
    period: "Tahun 2026",
    unit: unitCode,
    parentUnit: parent,
    subUnit: unitCode,
    author: unitCode,
    sentAt: "15/12/2026, 00.30.00",
    updatedAt: "2026-12-15T00:30:00.000Z",
    status,
    progress: 100,
    items: [],
    criteriaData: [
      {
        id: "c1",
        name: "Mutu Akademik",
        strategies: [
          {
            id: "s1",
            name: "Mutu Akademik",
            strategicGoalId: "ss-1",
            programs: [
              {
                id: "p1",
                name: "Akreditasi Unggul",
                targets: [
                  {
                    id: "t1",
                    name: "Borang 100%",
                    monthStart: "2026-01",
                    monthEnd: "2026-12",
                    notes: "Catatan",
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  })

  const records = [
    makeSkRecord("SK-2026-PRODI S1-TI-FTEN", "Disetujui"),
    makeSkRecord("SK-2026-PRODI S1-SI-FTEN", "Menunggu", "PRODI S1-SI", "FTEN"),
    makeSkRecord("DRAFT-SK-1", "Draf", "BPK", "PRP"),
    {
      id: "LTW-I-2026-PRODI S1-TI-FTEN",
      type: "Laporan Triwulan",
      title: "Laporan Realisasi Triwulan I",
      period: "Triwulan I · 2026",
      unit: "PRODI S1-TI",
      parentUnit: "FTEN",
      subUnit: "PRODI S1-TI",
      status: "Disetujui",
      progress: 100,
      sentAt: "15/12/2026, 00.35.00",
      items: [],
    },
  ]

  const approvedOnly = buildLocalSasaranKinerjaPayload(records, goals, {
    year: "2026",
    scope: "approved_only",
  })
  assert.equal(approvedOnly.length, 1)
  assert.equal(approvedOnly[0].unit.kodeUnit, "PRODI S1-TI")
  assert.equal(approvedOnly[0].statusLabel, "Sudah Sesuai")
  assert.equal(approvedOnly[0].sudahDisetujuiAdmin, true)
  assert.equal(approvedOnly[0].sasaranStrategis.kode, "SS01")

  const nonDraft = buildLocalSasaranKinerjaPayload(records, goals, {
    year: "2026",
    scope: "non_draft",
  })
  assert.equal(nonDraft.length, 2)

  // Endpoint URLs and integration code snippets format cleanly
  const urls = buildIntegrationEndpointUrls("https://sipetri.itpln.ac.id/")
  assert.equal(
    urls.strategicGoals,
    "https://sipetri.itpln.ac.id/api/v1/integration/strategic-goals",
  )
  assert.equal(
    urls.realtimeStream,
    "https://sipetri.itpln.ac.id/api/v1/integration/stream",
  )
  const snippets = buildIntegrationSnippets(
    "https://sipetri.itpln.ac.id",
    "sip_live_demo123",
    "2026",
  )
  assert.ok(snippets.curl.includes("X-API-Key: sip_live_demo123"))
  assert.ok(snippets.javascript.includes("/api/v1/integration/stream"))
  assert.ok(snippets.php.includes("X-SIPETRI-Signature"))
})

test("Dataset fingerprinting detects real changes and sliding rate limiter throttles bursts", () => {
  const fpA = computeDatasetFingerprint([{ id: "ss-1", name: "Mutu" }])
  const fpB = computeDatasetFingerprint([{ id: "ss-1", name: "Mutu" }])
  const fpC = computeDatasetFingerprint([{ id: "ss-1", name: "Mutu Unggul" }])
  assert.equal(fpA, fpB)
  assert.notEqual(fpA, fpC)

  const limiter = createSlidingRateLimiter(10, 60_000)
  const baseTime = 1_700_000_000_000
  for (let i = 0; i < 10; i++) {
    const check = limiter.check("10.0.0.5", baseTime + i * 100)
    assert.equal(check.allowed, true)
  }
  const blocked = limiter.check("10.0.0.5", baseTime + 2000)
  assert.equal(blocked.allowed, false)
  assert.ok(blocked.retryAfterSec >= 1)

  // Window slides cleanly after 60s
  const allowedAgain = limiter.check("10.0.0.5", baseTime + 61_000)
  assert.equal(allowedAgain.allowed, true)
})

test("loadServerConfig supports Vercel serverless + Neon/Supabase DATABASE_URL and local PostgreSQL", () => {
  const neonUrl =
    "postgresql://neondb_owner:secret123@ep-cool-forest-1234.ap-southeast-1.aws.neon.tech/neondb?sslmode=require"
  const vercelCfgA = loadServerConfig({
    VERCEL: "1",
    VERCEL_ENV: "production",
    VERCEL_URL: "sipetri-preview-abc.vercel.app",
    VERCEL_PROJECT_PRODUCTION_URL: "sipetri.vercel.app",
    DATABASE_URL: neonUrl,
  })
  const vercelCfgB = loadServerConfig({
    VERCEL: "1",
    VERCEL_ENV: "production",
    DATABASE_URL: neonUrl,
  })

  assert.equal(vercelCfgA.runtime.isVercel, true)
  assert.equal(vercelCfgA.runtime.isServerless, true)
  assert.equal(vercelCfgA.db.isCloudDatabase, true)
  assert.equal(vercelCfgA.db.ssl, true)
  assert.equal(vercelCfgA.db.database, "neondb")
  assert.equal(vercelCfgA.db.maxPoolSize, 5)
  assert.equal(vercelCfgA.db.connectionTimeoutMs, 15_000)
  assert.equal(vercelCfgA.auth.cookieSecure, true)
  assert.equal(vercelCfgA.auth.sessionSecretSource, "derived")
  assert.equal(
    vercelCfgA.auth.sessionSecret,
    vercelCfgB.auth.sessionSecret,
    "Fallback session secret must stay deterministic across serverless cold starts",
  )
  assert.ok(vercelCfgA.api.allowedOrigins.includes("https://sipetri.vercel.app"))
  assert.ok(
    vercelCfgA.api.allowedOrigins.includes(
      "https://sipetri-preview-abc.vercel.app",
    ),
  )

  const localCfg = loadServerConfig({
    DB_HOST: "127.0.0.1",
    DB_PORT: "5432",
    DB_NAME: "sipetri_db",
    AUTH_SESSION_SECRET: "custom_local_secret_12345678901234567890",
  })
  assert.equal(localCfg.runtime.isVercel, false)
  assert.equal(localCfg.runtime.isServerless, false)
  assert.equal(localCfg.db.isCloudDatabase, false)
  assert.equal(localCfg.db.ssl, false)
  assert.equal(localCfg.db.maxPoolSize, 15)
  assert.equal(localCfg.auth.cookieSecure, false)
  assert.equal(localCfg.auth.sessionSecretSource, "env")
})

test("resolveRequestUrl and readJsonBody handle Vercel rewrites, pre-parsed bodies, and streams", async () => {
  const rewritten = resolveRequestUrl(
    {
      url: "/api?__path=v1/integration/sasaran-kinerja&year=2026&role=unit",
      headers: {
        host: "sipetri.vercel.app",
        "x-forwarded-proto": "https",
      },
    },
    "127.0.0.1:3001",
  )
  assert.equal(rewritten.pathname, "/api/v1/integration/sasaran-kinerja")
  assert.equal(rewritten.searchParams.get("year"), "2026")
  assert.equal(rewritten.searchParams.get("role"), "unit")
  assert.equal(rewritten.searchParams.has("__path"), false)

  const direct = resolveRequestUrl(
    {
      url: "/api/state?meta_only=1",
      headers: { host: "127.0.0.1:3001" },
    },
    "127.0.0.1:3001",
  )
  assert.equal(direct.pathname, "/api/state")
  assert.equal(direct.searchParams.get("meta_only"), "1")

  // Pre-parsed object (Vercel)
  const parsedObj = await readJsonBody({ body: { username: "admin" } })
  assert.deepEqual(parsedObj, { username: "admin" })

  // Streamed JSON (standalone Node HTTP)
  const streamReq = Readable.from([Buffer.from('{"ok":true,"count":3}')])
  const parsedStream = await readJsonBody(streamReq)
  assert.deepEqual(parsedStream, { ok: true, count: 3 })

  // Malformed JSON returns 400 HttpRequestError (not 503 DB error)
  const badStream = Readable.from([Buffer.from("{bad json")])
  await assert.rejects(
    () => readJsonBody(badStream),
    (err) => err instanceof HttpRequestError && err.statusCode === 400,
  )
})

test("Modular ApiApp routes handle Vercel rewrite health, meta_only state, serverless SSE, auth guards, and 400/404 cleanly", async () => {
  const mockPool = {
    async query(sql) {
      const normalized = String(sql).trim()
      if (normalized.includes("current_database()")) {
        return {
          rowCount: 1,
          rows: [{ database: "neondb", server_time: new Date("2026-12-16T00:00:00.000Z") }],
        }
      }
      if (normalized.includes("SELECT version, updated_at FROM sipetri_app_state")) {
        return {
          rowCount: 1,
          rows: [{ version: 42, updated_at: new Date("2026-12-16T00:00:00.000Z") }],
        }
      }
      if (normalized.includes("SELECT COUNT(*)")) {
        return { rowCount: 1, rows: [{ count: "1" }] }
      }
      if (normalized.includes("FROM sipetri_integration_settings")) {
        return { rowCount: 0, rows: [] }
      }
      return { rowCount: 0, rows: [] }
    },
    async end() {},
  }

  const config = loadServerConfig({
    VERCEL: "1",
    VERCEL_ENV: "production",
    VERCEL_PROJECT_PRODUCTION_URL: "sipetri.vercel.app",
    DATABASE_URL:
      "postgresql://neondb_owner:pw@ep-test.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
  })

  const app = createApiApp({ config, pool: mockPool })
  const server = createServer((req, res) => {
    void app.handleRequest(req, res)
  })

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  const baseUrl = `http://127.0.0.1:${address.port}`

  try {
    // 1. Vercel rewrite /api?__path=health
    const healthRes = await fetch(`${baseUrl}/api?__path=health`)
    assert.equal(healthRes.status, 200)
    const health = await healthRes.json()
    assert.equal(health.ok, true)
    assert.equal(health.connected, true)
    assert.equal(health.runtime, "vercel-serverless")
    assert.equal(health.cloudDatabase, true)
    assert.equal(health.database, "neondb")
    assert.equal(health.realtimeMode, "hybrid-poll")

    // 2. Lightweight meta_only state check
    const metaRes = await fetch(`${baseUrl}/api?__path=state&meta_only=1`)
    assert.equal(metaRes.status, 200)
    const meta = await metaRes.json()
    assert.equal(meta.ok, true)
    assert.equal(meta.hasState, true)
    assert.equal(meta.version, 42)
    assert.equal("data" in meta, false)

    // 3. Serverless SSE snapshot closes immediately without hanging/timeout
    const sseRes = await fetch(`${baseUrl}/api/events`)
    assert.equal(sseRes.status, 200)
    assert.ok(sseRes.headers.get("content-type")?.includes("text/event-stream"))
    const sseBody = await sseRes.text()
    assert.ok(sseBody.includes("event: connected"))
    assert.ok(sseBody.includes('"mode":"serverless-snapshot"'))
    assert.ok(sseBody.includes('"version":42'))

    // 4. Auth guard on PUT /api/state
    const unauthState = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year: "2026", quarter: "I", records: [] }),
    })
    assert.equal(unauthState.status, 401)

    // 5. Admin guard on /api/admin/integration/settings
    const unauthAdmin = await fetch(`${baseUrl}/api/admin/integration/settings`)
    assert.equal(unauthAdmin.status, 403)

    // 6. Invalid JSON on POST /api/auth/login returns 400 (not 503)
    const badJsonRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-valid-json",
    })
    assert.equal(badJsonRes.status, 400)

    // 7. CORS preflight for Vercel origin
    const corsRes = await fetch(`${baseUrl}/api/health`, {
      method: "OPTIONS",
      headers: { Origin: "https://sipetri.vercel.app" },
    })
    assert.equal(corsRes.status, 204)
    assert.equal(
      corsRes.headers.get("access-control-allow-origin"),
      "https://sipetri.vercel.app",
    )

    // 8. Unknown route returns 404 JSON
    const notFoundRes = await fetch(`${baseUrl}/api/tidak-ada`)
    assert.equal(notFoundRes.status, 404)
    const notFoundJson = await notFoundRes.json()
    assert.equal(notFoundJson.ok, false)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await app.close()
  }
})

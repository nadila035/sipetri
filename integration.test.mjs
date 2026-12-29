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
import { ConfigValidationError, loadServerConfig } from "./server/config.ts"
import {
  HttpRequestError,
  readJsonBody,
  resolveRequestUrl,
} from "./server/middleware/http.ts"
import { createApiApp } from "./server/app.ts"
import {
  STRATEGIC_GOALS_MIGRATION_META_KEY,
  ensureOfficialStrategicGoals2026,
  queryStrategicGoals,
  saveReportingState,
  seedDefaultUsers,
} from "./server/db.ts"
import { mergeReportingStates } from "./server/stateMerge.ts"
import { applyReportingStatePatch } from "./src/utils/statePatch.ts"
import {
  DEFAULT_STRATEGIC_GOALS,
  OFFICIAL_STRATEGIC_GOAL_IDS,
} from "./src/utils/strategicGoals.ts"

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
      id: "ss-itpln-2026-06",
      code: "SS06",
      alias: "6a",
      longTermGoal: "Good University Governance",
      name: "Terwujudnya tata kelola institusi yang adaptif, terintegrasi, berbasis data, risiko, mutu, dan teknologi digital.",
      description: "Good University Governance",
      active: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    },
    {
      id: "ss-2",
      code: "SS02",
      alias: "",
      longTermGoal: "Arsip Nonaktif",
      name: "Arsip Lama",
      description: "Nonaktif",
      active: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
    },
  ]

  const activeGoalsPayload = buildLocalStrategicGoalsPayload(goals, true)
  assert.equal(activeGoalsPayload.length, 1)
  assert.equal(activeGoalsPayload[0].kode, "SS06")
  assert.equal(activeGoalsPayload[0].alias, "6a")
  assert.equal(activeGoalsPayload[0].kodeLengkap, "SS06 (6a)")
  assert.equal(activeGoalsPayload[0].sasaranJangkaPanjang, "Good University Governance")
  assert.equal(activeGoalsPayload[0].sasaranJangkaMenengah, goals[0].name)
  assert.equal(activeGoalsPayload[0].deskripsi, "Good University Governance")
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
        name: goals[0].name,
        strategies: [
          {
            id: "s1",
            name: goals[0].name,
            strategicGoalId: "ss-itpln-2026-06",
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
  assert.equal(approvedOnly[0].statusLabel, "Sudah Dilaporkan")
  assert.equal(approvedOnly[0].sudahDisetujuiAdmin, true)
  assert.equal(approvedOnly[0].sasaranStrategis.kode, "SS06")
  assert.equal(approvedOnly[0].sasaranStrategis.alias, "6a")
  assert.equal(
    approvedOnly[0].sasaranStrategis.sasaranJangkaPanjang,
    "Good University Governance",
  )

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
    AUTH_SESSION_SECRET: "test-only-local-session-secret-0123456789",
  })
  assert.equal(localCfg.runtime.isVercel, false)
  assert.equal(localCfg.runtime.isServerless, false)
  assert.equal(localCfg.runtime.isProduction, false)
  assert.equal(localCfg.db.isCloudDatabase, false)
  assert.equal(localCfg.db.ssl, false)
  assert.equal(localCfg.db.maxPoolSize, 15)
  assert.equal(localCfg.auth.cookieSecure, false)
  assert.equal(localCfg.auth.sessionSecretSource, "env")
  assert.equal(localCfg.auth.defaultUserPassword, "")
  assert.equal(localCfg.auth.adminPassword, "")
  assert.equal(localCfg.auth.hasDefaultUserPassword, false)
  assert.equal(localCfg.auth.hasAdminPassword, false)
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
      if (
        normalized.includes("SELECT version, updated_at") &&
        normalized.includes("FROM sipetri_app_state")
      ) {
        return {
          rowCount: 1,
          rows: [
            {
              version: 42,
              updated_at: new Date("2026-12-16T00:00:00.000Z"),
              last_write_ids: [],
            },
          ],
        }
      }
      if (normalized.includes("FROM sipetri_app_meta WHERE key IN")) {
        return { rowCount: 1, rows: [{ key: "users_seeded_v4" }] }
      }
      if (normalized.includes("FROM sipetri_app_meta WHERE key = $1")) {
        return { rowCount: 1, rows: [{ key: STRATEGIC_GOALS_MIGRATION_META_KEY }] }
      }
      if (normalized.includes("SELECT COUNT(*)")) {
        return { rowCount: 1, rows: [{ count: "1" }] }
      }
      if (normalized.includes("FROM sipetri_integration_settings")) {
        return { rowCount: 0, rows: [] }
      }
      return { rowCount: 0, rows: [] }
    },
    async connect() {
      return { query: mockPool.query, release() {} }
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


test("End-to-end API: server validation (-5% & deleted master), evidence file upload/verify/delete, and 4-account delete-and-recreate lifecycle with change-password & audit", async () => {
  const { createServer } = await import("node:http")
  const { createApiApp } = await import("./server/app.ts")
  const { hashPassword } = await import("./server/auth.ts")

  // In-memory PostgreSQL-compatible mock pool supporting users, meta, state, evidence, and audit logs
  const usersTable = new Map()
  const metaTable = new Map([
    [STRATEGIC_GOALS_MIGRATION_META_KEY, { migrated: true }],
  ])
  const evidenceTable = new Map()
  const auditLogs = []
  let appStateRow = {
    state_json: {
      year: "2026",
      quarter: "I",
      availableYears: ["2026"],
      strategicGoals: [
        { id: "sg-active", code: "SS-01", name: "Sasaran Aktif 2026", active: true },
      ],
      deletedGoalIds: { "sg-deleted": "2026-03-01T00:00:00.000Z" },
      records: [],
      notifications: [],
      periods: {},
    },
    version: 1,
    updated_at: new Date("2026-03-10T00:00:00.000Z"),
    updated_by: "system",
  }

  const normalizeSql = (sql) => sql.replace(/\s+/g, " ").trim()
  let queryCount = 0
  let lastDocUpsertCount = 0

  const queryHandler = async (sql, params = []) => {
    queryCount += 1
    const q = normalizeSql(sql)
    if (q.startsWith("INSERT INTO sipetri_documents") && Array.isArray(params[0])) {
      lastDocUpsertCount = params[0].length
    }
    if (
      q.startsWith("CREATE TABLE") ||
      q.startsWith("ALTER TABLE") ||
      q.startsWith("CREATE INDEX") ||
      q === "BEGIN" ||
      q === "COMMIT" ||
      q === "ROLLBACK" ||
      q.startsWith("DELETE FROM sipetri_audit_logs WHERE id IN")
    ) {
      return { rows: [], rowCount: 0 }
    }
    if (q.includes("SELECT key FROM sipetri_app_meta WHERE key IN")) {
      const matched = ["users_seeded_v1", "users_seeded_v2", "users_seeded_v3", "users_seeded_v4"]
        .filter((k) => metaTable.has(k))
        .map((key) => ({ key }))
      return { rows: matched, rowCount: matched.length }
    }
    if (q.includes("SELECT COUNT(*)::text AS count FROM sipetri_users")) {
      return { rows: [{ count: String(usersTable.size) }], rowCount: 1 }
    }
    if (q.includes("SELECT key FROM sipetri_app_meta WHERE key = $1")) {
      const exists = metaTable.has(params[0])
      return { rows: exists ? [{ key: params[0] }] : [], rowCount: exists ? 1 : 0 }
    }
    if (q.includes("SELECT value FROM sipetri_app_meta WHERE key = $1")) {
      const val = metaTable.get(params[0])
      return { rows: val !== undefined ? [{ value: val }] : [], rowCount: val !== undefined ? 1 : 0 }
    }
    if (q.startsWith("INSERT INTO sipetri_app_meta")) {
      if (params.length >= 2) {
        metaTable.set(params[0], params[1])
      } else {
        if (q.includes("users_seeded_v1")) metaTable.set("users_seeded_v1", { seeded: true })
        if (q.includes("users_seeded_v2")) metaTable.set("users_seeded_v2", { seeded: true })
        if (q.includes("users_seeded_v3")) metaTable.set("users_seeded_v3", { seeded: true })
        if (q.includes("users_seeded_v4")) metaTable.set("users_seeded_v4", { seeded: true })
      }
      return { rows: [], rowCount: 1 }
    }
    if (q.startsWith("INSERT INTO sipetri_users") && q.includes("FROM UNNEST")) {
      const [
        usernames,
        passwordHashes,
        roles,
        displayNames,
        parentUnits,
        subUnits,
        unitCodes,
        tiers,
        tierLabels,
        positionTitles,
        hierarchyPaths,
        monitoredSubUnitsList,
      ] = params
      const inserted = []
      for (let i = 0; i < usernames.length; i += 1) {
        const key = String(usernames[i]).toLowerCase()
        if (usersTable.has(key)) continue
        const row = {
          username: key,
          password_hash: passwordHashes[i],
          role: roles[i],
          display_name: displayNames[i],
          parent_unit: parentUnits[i] ?? "",
          sub_unit: subUnits[i] ?? "",
          unit_code: unitCodes[i] ?? "",
          tier: tiers[i] ?? 3,
          tier_label: tierLabels[i] ?? "Unit Kerja",
          position_title: positionTitles[i] ?? "",
          hierarchy_path:
            typeof hierarchyPaths[i] === "string"
              ? JSON.parse(hierarchyPaths[i])
              : hierarchyPaths[i] ?? [],
          monitored_sub_units:
            typeof monitoredSubUnitsList[i] === "string"
              ? JSON.parse(monitoredSubUnitsList[i])
              : monitoredSubUnitsList[i] ?? [],
          active: true,
          is_custom: false,
          token_version: 1,
          updated_at: new Date(),
        }
        usersTable.set(key, row)
        inserted.push(row)
      }
      return { rows: inserted, rowCount: inserted.length }
    }
    if (q.startsWith("UPDATE sipetri_users AS u SET") && q.includes("FROM UNNEST")) {
      if (params.length === 8) {
        const [
          usernames,
          roles,
          displayNames,
          tiers,
          tierLabels,
          positionTitles,
          hierarchyPaths,
          monitoredSubUnitsList,
        ] = params
        let updated = 0
        for (let i = 0; i < usernames.length; i += 1) {
          const key = String(usernames[i]).toLowerCase()
          const row = usersTable.get(key)
          if (!row || row.is_custom) continue
          const roleChanged = row.role !== roles[i]
          row.role = roles[i]
          if (roleChanged || !row.display_name) row.display_name = displayNames[i]
          row.tier = tiers[i]
          if (!row.tier_label) row.tier_label = tierLabels[i]
          if (!row.position_title) row.position_title = positionTitles[i]
          if (!Array.isArray(row.hierarchy_path) || row.hierarchy_path.length === 0) {
            row.hierarchy_path = JSON.parse(hierarchyPaths[i])
          }
          row.monitored_sub_units = JSON.parse(monitoredSubUnitsList[i])
          if (roleChanged) row.token_version = Number(row.token_version ?? 1) + 1
          row.updated_at = new Date()
          updated += 1
        }
        return { rows: [], rowCount: updated }
      }
      return { rows: [], rowCount: 0 }
    }
    if (q.startsWith("UPDATE sipetri_annual_targets") && q.includes("SET is_leader = TRUE")) {
      return { rows: [], rowCount: 0 }
    }
    if (q.startsWith("UPDATE sipetri_users") && q.includes("active = FALSE") && q.includes("LOWER(username) = 'renbang'")) {
      const row = usersTable.get("renbang")
      if (row && !row.is_custom && row.active) {
        row.active = false
        row.token_version = Number(row.token_version ?? 1) + 1
        row.updated_at = new Date()
        return { rows: [], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    }
    if (q.startsWith("INSERT INTO sipetri_users")) {
      const [
        username,
        passwordHash,
        role,
        displayName,
        parentUnit,
        subUnit,
        unitCode,
        tier,
        tierLabel,
        positionTitle,
        hierarchyPath,
        monitoredSubUnits,
        active,
      ] = params
      const key = String(username).toLowerCase()
      if (q.includes("ON CONFLICT (username) DO NOTHING") && usersTable.has(key)) {
        return { rows: [], rowCount: 0 }
      }
      const row = {
        username: key,
        password_hash: passwordHash,
        role,
        display_name: displayName,
        parent_unit: parentUnit ?? "",
        sub_unit: subUnit ?? "",
        unit_code: unitCode ?? "",
        tier: tier ?? 3,
        tier_label: tierLabel ?? "Unit Kerja",
        position_title: positionTitle ?? "",
        hierarchy_path: typeof hierarchyPath === "string" ? JSON.parse(hierarchyPath) : hierarchyPath ?? [],
        monitored_sub_units: typeof monitoredSubUnits === "string" ? JSON.parse(monitoredSubUnits) : monitoredSubUnits ?? [],
        active: active ?? true,
        is_custom: q.includes("TRUE)") || q.includes(", TRUE"),
        token_version: 1,
        updated_at: new Date(),
      }
      usersTable.set(key, row)
      return { rows: [row], rowCount: 1 }
    }
    if (q.includes("FROM sipetri_users WHERE LOWER(username) = ANY($1::text[])")) {
      const candidates = Array.isArray(params[0]) ? params[0].map((s) => String(s).toLowerCase()) : []
      const subTarget = String(params[1] || "").toLowerCase()
      const found = Array.from(usersTable.values()).find(
        (r) =>
          candidates.includes(String(r.username).toLowerCase()) ||
          String(r.sub_unit || "").toLowerCase() === subTarget,
      )
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 }
    }
    if (q.startsWith("SELECT") && q.includes("FROM sipetri_users WHERE LOWER(username) = $1")) {
      const row = usersTable.get(String(params[0]).toLowerCase())
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 }
    }
    if (q.includes("FROM sipetri_users") && q.startsWith("SELECT")) {
      const activeOnly = q.includes("WHERE active = TRUE")
      const rows = Array.from(usersTable.values()).filter((r) => !activeOnly || r.active)
      return { rows, rowCount: rows.length }
    }
    if (q.startsWith("UPDATE sipetri_users") && q.includes("SET password_hash = $2") && q.includes("token_version = COALESCE(token_version, 1) + 1")) {
      const row = usersTable.get(String(params[0]).toLowerCase())
      if (!row) return { rows: [], rowCount: 0 }
      row.password_hash = params[1]
      row.token_version = Number(row.token_version ?? 1) + 1
      row.updated_at = new Date()
      return { rows: [row], rowCount: 1 }
    }
    if (q.startsWith("UPDATE sipetri_users SET")) {
      const row = usersTable.get(String(params[0]).toLowerCase())
      if (!row) return { rows: [], rowCount: 0 }
      row.password_hash = params[1]
      row.role = params[2]
      row.display_name = params[3]
      row.parent_unit = params[4]
      row.sub_unit = params[5]
      row.unit_code = params[6]
      row.tier = params[7]
      row.tier_label = params[8]
      row.position_title = params[9]
      row.active = params[10]
      if (params[11]) {
        row.token_version = Number(row.token_version ?? 1) + 1
      }
      if (params.length > 12) {
        row.hierarchy_path =
          typeof params[12] === "string" ? JSON.parse(params[12]) : params[12]
      }
      if (params.length > 13) {
        row.monitored_sub_units =
          typeof params[13] === "string" ? JSON.parse(params[13]) : params[13]
      }
      row.updated_at = new Date()
      return { rows: [row], rowCount: 1 }
    }
    if (q.startsWith("DELETE FROM sipetri_users WHERE LOWER(username) = $1")) {
      const key = String(params[0]).toLowerCase()
      const row = usersTable.get(key)
      if (!row) return { rows: [], rowCount: 0 }
      usersTable.delete(key)
      return { rows: [row], rowCount: 1 }
    }
    if (q.includes("FROM sipetri_app_state WHERE id = 'primary'")) {
      return { rows: [appStateRow], rowCount: 1 }
    }
    if (q.startsWith("INSERT INTO sipetri_app_state")) {
      appStateRow = {
        state_json: typeof params[0] === "string" ? JSON.parse(params[0]) : params[0],
        version: appStateRow.version + 1,
        updated_at: new Date(),
        updated_by: params[1] || "system",
      }
      return { rows: [appStateRow], rowCount: 1 }
    }
    if (q.startsWith("INSERT INTO sipetri_evidence_files")) {
      const [id, filename, mimeType, sizeBytes, dataBase64, uploadedBy, unitCode] = params
      const row = {
        id,
        filename,
        mime_type: mimeType,
        size_bytes: sizeBytes,
        data_base64: dataBase64,
        uploaded_by: uploadedBy,
        unit_code: unitCode,
        verified: false,
        verified_by: "",
        verified_at: null,
        created_at: new Date(),
      }
      evidenceTable.set(id, row)
      return { rows: [row], rowCount: 1 }
    }
    if (q.includes("FROM sipetri_evidence_files WHERE id = $1")) {
      const row = evidenceTable.get(params[0])
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 }
    }
    if (q.startsWith("UPDATE sipetri_evidence_files")) {
      const [id, verified, verifiedBy] = params
      const row = evidenceTable.get(id)
      if (!row) return { rows: [], rowCount: 0 }
      row.verified = verified
      row.verified_by = verified ? verifiedBy : ""
      row.verified_at = verified ? new Date() : null
      return { rows: [row], rowCount: 1 }
    }
    if (q.startsWith("DELETE FROM sipetri_evidence_files WHERE id = $1")) {
      const existed = evidenceTable.delete(params[0])
      return { rows: [], rowCount: existed ? 1 : 0 }
    }
    if (q.startsWith("INSERT INTO sipetri_audit_logs")) {
      const [id, action, entityType, entityId, actorUsername, actorName, actorRole, summary, details] = params
      const row = {
        id,
        action,
        entity_type: entityType,
        entity_id: entityId,
        actor_username: actorUsername,
        actor_name: actorName,
        actor_role: actorRole,
        summary,
        details: typeof details === "string" ? JSON.parse(details) : details ?? {},
        created_at: new Date(),
      }
      auditLogs.unshift(row)
      return { rows: [row], rowCount: 1 }
    }
    if (q.includes("FROM sipetri_audit_logs")) {
      const rows = auditLogs.slice(0, Number(params[0] || 100))
      return { rows, rowCount: rows.length }
    }
    if (q.includes("FROM sipetri_integration_settings")) {
      return { rows: [], rowCount: 0 }
    }
    return { rows: [], rowCount: 0 }
  }

  const mockPool = {
    query: queryHandler,
    connect: async () => ({
      query: queryHandler,
      release: () => {},
    }),
    end: async () => {},
  }

  const config = loadServerConfig({
    DATABASE_URL: "postgresql://test_user:test_pass@localhost:5432/sipetri_test",
    AUTH_SESSION_SECRET: "test-session-secret-0123456789abcdef",
    ADMIN_PASSWORD: "test-e2e-admin-fixture",
    DEFAULT_USER_PASSWORD: "test-e2e-unit-fixture",
    NODE_ENV: "test",
  })

  const app = createApiApp({ config, pool: mockPool })
  const server = createServer((req, res) => {
    void app.handleRequest(req, res)
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  const loginAs = async (username, password) => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    })
    const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? ""
    const body = await res.json()
    return { status: res.status, cookie, body }
  }

  try {
    // 1. Login as Admin (auto-seeds 81 accounts with explicit test fixture passwords)
    const adminLogin = await loginAs("admin", "test-e2e-admin-fixture")
    assert.equal(adminLogin.status, 200)
    assert.equal(adminLogin.body.session.role, "admin")
    assert.ok(adminLogin.cookie.includes("sipetri_session="))

    // 2. P2.9: Server rejects negative percentage (-5) on PUT /api/state with HTTP 400
    const negRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        ...appStateRow.state_json,
        records: [
          {
            id: "LTW-I-2026-BPTI-PMA",
            type: "Laporan Triwulan",
            title: "Laporan Realisasi Triwulan I",
            period: "Triwulan I · 2026",
            unit: "BPTI",
            parentUnit: "PMA",
            subUnit: "BPTI",
            sentAt: "10/03/2026",
            status: "Menunggu",
            progress: 0,
            items: [],
            triwulanPrograms: [
              {
                id: "p1",
                strategicGoal: "Sasaran Aktif 2026",
                program: "Prog 1",
                sasaranList: [
                  { id: "s1", target: "T1", percentage: "-5", stage: "S", realization: "R" },
                ],
              },
            ],
          },
        ],
      }),
    })
    assert.equal(negRes.status, 400)
    const negBody = await negRes.json()
    assert.equal(negBody.ok, false)

    // 3. P1.6: Server rejects newly submitted SK referencing deleted/inactive master goal
    const badGoalRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        ...appStateRow.state_json,
        records: [
          {
            id: "SK-2026-BPTI-PMA",
            type: "Sasaran Kinerja",
            title: "Sasaran Kinerja Tahun 2026",
            period: "Tahun 2026",
            unit: "BPTI",
            parentUnit: "PMA",
            subUnit: "BPTI",
            sentAt: "10/03/2026",
            status: "Menunggu",
            progress: 100,
            items: [],
            criteriaData: [
              {
                id: "c1",
                name: "Sasaran Dihapus Lama",
                strategy: {
                  id: "st1",
                  strategicGoalId: "sg-deleted",
                  name: "Sasaran Dihapus Lama",
                  programs: [{ id: "p1", name: "Prog 1", sasaranList: [{ id: "s1", sasaran: "T1" }] }],
                },
              },
            ],
          },
        ],
      }),
    })
    assert.equal(badGoalRes.status, 400)

    // 4. P2.8: Evidence file upload (reject unsupported MIME, accept PDF, inline GET, Admin verify, DELETE)
    const badMime = await fetch(`${baseUrl}/api/evidence`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        filename: "virus.exe",
        mimeType: "application/x-msdownload",
        dataBase64: Buffer.from("MZ").toString("base64"),
      }),
    })
    assert.equal(badMime.status, 400)

    // Item 1: Fake PDF (renamed plain text without %PDF- magic bytes) MUST be rejected!
    const fakePdf = await fetch(`${baseUrl}/api/evidence`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        filename: "palsu.pdf",
        mimeType: "application/pdf",
        dataBase64: Buffer.from("INI BUKAN FILE PDF ASLI").toString("base64"),
      }),
    })
    assert.equal(fakePdf.status, 400)

    // Item 1: Fake PNG without PNG magic bytes MUST be rejected!
    const fakePng = await fetch(`${baseUrl}/api/evidence`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        filename: "palsu.png",
        mimeType: "image/png",
        dataBase64: Buffer.from("NOT_PNG_BYTES").toString("base64"),
      }),
    })
    assert.equal(fakePng.status, 400)

    // Item 24: Path traversal filename is sanitized cleanly while real %PDF-1.4 passes
    const pdfUpload = await fetch(`${baseUrl}/api/evidence`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        filename: "../../etc/bukti-capaian.pdf",
        mimeType: "application/pdf",
        dataBase64: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF").toString("base64"),
      }),
    })
    assert.equal(pdfUpload.status, 201)
    const uploaded = (await pdfUpload.json()).attachment
    assert.ok(uploaded.id)
    assert.equal(uploaded.verified, false)
    assert.equal(uploaded.name.includes(".."), false)
    assert.equal(uploaded.name.includes("/"), false)

    // Item 5: Unauthenticated GET /api/evidence/:id must return 401; authenticated returns 200 + SAMEORIGIN + ?download=1 attachment
    const unauthPdf = await fetch(`${baseUrl}${uploaded.url}`)
    assert.equal(unauthPdf.status, 401)

    const getPdf = await fetch(`${baseUrl}${uploaded.url}`, {
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(getPdf.status, 200)
    assert.ok(getPdf.headers.get("content-type")?.includes("application/pdf"))
    assert.equal(getPdf.headers.get("x-frame-options"), "SAMEORIGIN")

    const downloadPdf = await fetch(`${baseUrl}${uploaded.url}?download=1`, {
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(downloadPdf.status, 200)
    assert.ok(downloadPdf.headers.get("content-disposition")?.startsWith("attachment;"))

    const verifyRes = await fetch(`${baseUrl}/api/evidence/${uploaded.id}/verify`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({ verified: true }),
    })
    assert.equal(verifyRes.status, 200)
    assert.equal((await verifyRes.json()).attachment.verified, true)

    const delEvRes = await fetch(`${baseUrl}/api/evidence/${uploaded.id}`, {
      method: "DELETE",
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(delEvRes.status, 200)

    // 5. P2.12 & Revisi 3 Account Lifecycle Test: Delete 4 unit accounts -> verify login fails ->
    //    recreate all 4 from scratch with brand new passwords -> verify login succeeds -> change own password!
    const targets = [
      { username: "bpk", displayName: "Biro Pengelolaan Keuangan", parentUnit: "WR II", subUnit: "BPK", newPass: "BpkBaru#2026" },
      { username: "bpti", displayName: "Bagian Pengembangan TI", parentUnit: "PMA", subUnit: "BPTI", newPass: "BptiBaru#2026" },
      { username: "baum", displayName: "Biro Administrasi Umum", parentUnit: "WR II", subUnit: "BAUM", newPass: "BaumBaru#2026" },
      { username: "s1-ti", displayName: "Prodi S1 Teknik Informatika", parentUnit: "FTEN", subUnit: "Prodi S1-TI", newPass: "S1TiBaru#2026" },
    ]

    for (const t of targets) {
      const delRes = await fetch(`${baseUrl}/api/admin/users/${encodeURIComponent(t.username)}`, {
        method: "DELETE",
        headers: { Cookie: adminLogin.cookie },
      })
      assert.equal(delRes.status, 200, `Delete ${t.username} should succeed`)

      // Deleted user MUST fail login immediately
      const failLogin = await loginAs(t.username, "test-e2e-unit-fixture")
      assert.equal(failLogin.status, 401, `Deleted user ${t.username} must not login`)
    }

    // Recreate all 4 unit accounts from scratch with new passwords
    for (const t of targets) {
      const createRes = await fetch(`${baseUrl}/api/admin/users`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: adminLogin.cookie,
        },
        body: JSON.stringify({
          username: t.username,
          password: t.newPass,
          role: "staff",
          displayName: t.displayName,
          parentUnit: t.parentUnit,
          subUnit: t.subUnit,
          active: true,
        }),
      })
      assert.equal(createRes.status, 201, `Recreate ${t.username} should succeed`)

      // Old password fails, new password succeeds!
      const oldPwFail = await loginAs(t.username, "test-e2e-unit-fixture")
      assert.equal(oldPwFail.status, 401)
      const newPwOk = await loginAs(t.username, t.newPass)
      assert.equal(newPwOk.status, 200, `Recreated user ${t.username} must login with new password`)
      assert.equal(newPwOk.body.session.subUnit, t.subUnit)

      // Self-service Change Password for unit account
      const selfNewPass = `${t.newPass}!99`
      const chRes = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: newPwOk.cookie,
        },
        body: JSON.stringify({
          currentPassword: t.newPass,
          newPassword: selfNewPass,
        }),
      })
      assert.equal(chRes.status, 200)
      const chBody = await chRes.json()
      assert.equal(chBody.revokedOtherSessions, true)
      const rotatedCookie = chRes.headers.get("set-cookie")?.split(";")[0] ?? ""
      // Item 28: Old cookie from other tab/device MUST immediately be revoked (401), rotated cookie remains valid (200)!
      const staleMe = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: newPwOk.cookie },
      })
      assert.equal(staleMe.status, 401)
      const freshMe = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Cookie: rotatedCookie },
      })
      assert.equal(freshMe.status, 200)
      assert.equal((await loginAs(t.username, t.newPass)).status, 401)
      assert.equal((await loginAs(t.username, selfNewPass)).status, 200)
    }

    // Item 25: Identical Indonesian login error for unknown username and wrong password
    const unknownLogin = await loginAs("tidak-ada-akun-qa", "salah123")
    const wrongPwLogin = await loginAs("admin", "password-salah-banget")
    assert.equal(unknownLogin.status, 401)
    assert.equal(wrongPwLogin.status, 401)
    assert.equal(unknownLogin.body.error, "Username atau kata sandi tidak sesuai.")
    assert.equal(wrongPwLogin.body.error, "Username atau kata sandi tidak sesuai.")

    // 6. Verify Audit Logs captured deletes, recreates, and password changes
    const auditRes = await fetch(`${baseUrl}/api/admin/audit-logs?limit=50`, {
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(auditRes.status, 200)
    const auditBody = await auditRes.json()
    const actions = new Set(auditBody.logs.map((l) => l.action))
    assert.ok(actions.has("user_deleted"))
    assert.ok(actions.has("user_created"))
    assert.ok(actions.has("password_changed"))
    assert.ok(actions.has("evidence_verified"))

    // 7. Bulk UNNEST performance regression: saving 150 records (75 SK + 75 TW) must use <= 15 SQL queries (not 300+ N+1 queries)
    const bulkRecords = []
    for (let i = 1; i <= 75; i += 1) {
      const unitCode = `UNIT-${i}`
      bulkRecords.push({
        id: `SK-2099-${unitCode}`,
        type: "Sasaran Kinerja",
        title: "Sasaran Kinerja 2099",
        period: "Tahun 2099",
        unit: unitCode,
        subUnit: unitCode,
        status: "Disetujui",
        progress: 100,
        items: [],
        criteriaData: [
          {
            id: `c-${i}`,
            name: "Sasaran Aktif 2026",
            strategies: [
              {
                id: `s-${i}`,
                name: "Sasaran Aktif 2026",
                strategicGoalId: "sg-active",
                programs: [
                  {
                    id: `p-${i}`,
                    name: `Program ${i}`,
                    targets: [
                      {
                        id: `t-${i}`,
                        name: `Target ${i}`,
                        monthStart: "2099-01",
                        monthEnd: "2099-03",
                        notes: "",
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })
      bulkRecords.push({
        id: `LTW-I-2099-${unitCode}`,
        type: "Laporan Triwulan",
        title: "Laporan Realisasi Triwulan I",
        period: "Triwulan I · 2099",
        unit: unitCode,
        subUnit: unitCode,
        status: "Disetujui",
        progress: 100,
        items: [],
        triwulanPrograms: [
          {
            id: `tp-${i}`,
            sasaranStrategis: "Sasaran Aktif 2026",
            programKerja: `Program ${i}`,
            sasaranList: [
              {
                id: `ts-${i}`,
                sasaranKinerja: `Target ${i}`,
                targetWaktu: "Jan-Mar 2099",
                realisasiPersen: "100",
                evidence: "https://drive.google.com/file/d/ok/view",
                kendala: "",
                rencanaPenyelesaian: "",
                waktuPenyelesaian: "",
              },
            ],
          },
        ],
      })
    }

    const queriesBeforeBulkSave = queryCount
    const bulkSaveRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        data: {
          ...appStateRow.state_json,
          year: "2099",
          availableYears: ["2026", "2099"],
          records: bulkRecords,
        },
      }),
    })
    assert.equal(bulkSaveRes.status, 200)
    const bulkSaveBody = await bulkSaveRes.json()
    assert.equal(bulkSaveBody.ok, true)
    assert.equal(bulkSaveBody.syncedDocuments, 150)
    assert.equal(bulkSaveBody.syncedTargets, 75)
    const queriesForBulkSave = queryCount - queriesBeforeBulkSave
    assert.ok(
      queriesForBulkSave <= 15,
      `Expected <= 15 SQL queries for 150-record save, got ${queriesForBulkSave}`,
    )

    // 8. Diff-only write regression: updating 1 TW record out of 150 must upsert ONLY 1 row in <= 5 SQL queries
    const updatedOneRecords = bulkRecords.map((r) =>
      r.id === "LTW-I-2099-UNIT-1" ? { ...r, status: "Revisi" } : r,
    )
    lastDocUpsertCount = 0
    const queriesBeforeDiffSave = queryCount
    const diffSaveRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        data: {
          ...appStateRow.state_json,
          year: "2099",
          availableYears: ["2026", "2099"],
          records: updatedOneRecords,
        },
        baseVersion: bulkSaveBody.version,
      }),
    })
    assert.equal(diffSaveRes.status, 200)
    const diffSaveBody = await diffSaveRes.json()
    assert.equal(diffSaveBody.ok, true)
    assert.equal(
      lastDocUpsertCount,
      1,
      `Expected diff-only sync to upsert 1 changed document, got ${lastDocUpsertCount}`,
    )
    const queriesForDiffSave = queryCount - queriesBeforeDiffSave
    assert.ok(
      queriesForDiffSave <= 6,
      `Expected <= 6 SQL queries for 1-record diff save, got ${queriesForDiffSave}`,
    )

    // 9. No-op identical state save must skip writes and keep version unchanged
    const versionBeforeNoop = diffSaveBody.version
    const queriesBeforeNoop = queryCount
    const noopRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        data: {
          ...appStateRow.state_json,
        },
        baseVersion: versionBeforeNoop,
      }),
    })
    assert.equal(noopRes.status, 200)
    const noopBody = await noopRes.json()
    assert.equal(noopBody.version, versionBeforeNoop)
    assert.ok(queryCount - queriesBeforeNoop <= 4)

    // 10. Cold-start seedDefaultUsers must skip all loops once users_seeded_v2 exists (1 query only)
    const { seedDefaultUsers } = await import("./server/db.ts")
    const queriesBeforeReseed = queryCount
    await seedDefaultUsers(mockPool, config)
    const queriesForReseed = queryCount - queriesBeforeReseed
    assert.equal(
      queriesForReseed,
      1,
      `Cold-start seedDefaultUsers should only run 1 meta SELECT once seeded, got ${queriesForReseed}`,
    )

    // 11. Item 24: Server rejects newly added http:// evidence link on PUT /api/state
    const httpEvRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        data: {
          ...appStateRow.state_json,
          records: [
            ...(appStateRow.state_json.records || []),
            {
              id: "LTW-I-2099-HTTP-TEST",
              type: "Laporan Triwulan",
              title: "Test HTTP Evidence",
              period: "Triwulan I · 2099",
              unit: "BPTI",
              parentUnit: "PMA",
              subUnit: "BPTI",
              sentAt: "10/03/2099",
              status: "Menunggu",
              progress: 100,
              items: [],
              triwulanPrograms: [
                {
                  id: "p-http",
                  strategicGoal: "SS01",
                  program: "Prog HTTP",
                  sasaranList: [
                    {
                      id: "s-http",
                      target: "Target HTTP",
                      month: "Jan",
                      stage: "Selesai",
                      realization: "100%",
                      percentage: "100",
                      obstacle: "",
                      solution: "",
                      solutionTime: "",
                      notes: "",
                      evidence: "http://insecure.example.com/file.pdf",
                    },
                  ],
                },
              ],
            },
          ],
        },
        baseVersion: appStateRow.version,
      }),
    })
    assert.equal(httpEvRes.status, 400)

    // 12. Item 21: Controlled QA cleanup endpoint deletes non-active QA year 2099 cleanly & logs audit
    // First switch active year back to 2026 so 2099 is non-active
    const switchYearRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        data: { ...appStateRow.state_json, year: "2026" },
        baseVersion: appStateRow.version,
      }),
    })
    assert.equal(switchYearRes.status, 200)

    // Wrong confirmPhrase rejected
    const badCleanup = await fetch(`${baseUrl}/api/admin/qa-cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        year: "2099",
        reason: "Cleanup QA testing data",
        confirmPhrase: "SALAH",
      }),
    })
    assert.equal(badCleanup.status, 400)

    // Legacy "HAPUS QA" phrase rejected when targeting a specific QA year
    const legacyPhraseCleanup = await fetch(`${baseUrl}/api/admin/qa-cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        year: "2099",
        reason: "Cleanup QA testing data",
        confirmPhrase: "HAPUS QA",
      }),
    })
    assert.equal(legacyPhraseCleanup.status, 400)

    // Non-4-digit year and active/production year 2026 rejected
    const badYearFmt = await fetch(`${baseUrl}/api/admin/qa-cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        year: "20",
        reason: "Invalid year test",
        confirmPhrase: "20",
      }),
    })
    assert.equal(badYearFmt.status, 400)

    const prodYearCleanup = await fetch(`${baseUrl}/api/admin/qa-cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        year: "2026",
        reason: "Attempt to remove production year",
        confirmPhrase: "2026",
      }),
    })
    assert.equal(prodYearCleanup.status, 400)

    const okCleanup = await fetch(`${baseUrl}/api/admin/qa-cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        year: "2099",
        reason: "Pembersihan data QA tahun 2099 pasca pengujian",
        confirmPhrase: "2099",
      }),
    })
    assert.equal(okCleanup.status, 200)
    const cleanupBody = await okCleanup.json()
    assert.equal(cleanupBody.ok, true)
    assert.ok(cleanupBody.removedCount >= 150)
    assert.equal(typeof cleanupBody.deletedSubmittedCount, "number")
    assert.equal(typeof cleanupBody.deletedDraftCount, "number")
    assert.equal(
      appStateRow.state_json.records.some((r) => r.period.includes("2099")),
      false,
    )
    assert.ok(auditLogs.some((l) => l.action === "qa_cleanup"))

    // 10. QA Revision Item 7: Traversal filenames, spoofed PDF magic bytes, reserved names, malformed ID
    const fakePdfTraversal = await fetch(`${baseUrl}/api/evidence`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        filename: "%2e%2e%2ffake.pdf",
        mimeType: "application/pdf",
        dataBase64: Buffer.from("<html>%PDF-1.4 spoof</html>").toString("base64"),
      }),
    })
    assert.equal(fakePdfTraversal.status, 400)

    const validPdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF").toString("base64")
    const realPdfTraversal = await fetch(`${baseUrl}/api/evidence`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        filename: "%2e%2e%2freal.pdf",
        mimeType: "application/pdf",
        dataBase64: validPdfBytes,
      }),
    })
    assert.equal(realPdfTraversal.status, 201)
    const realPdfBody = await realPdfTraversal.json()
    const realFile = realPdfBody.file ?? realPdfBody.attachment
    assert.equal(realFile.name, "real.pdf")

    const reservedPdf = await fetch(`${baseUrl}/api/evidence`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        filename: "CON.tar.pdf",
        mimeType: "application/pdf",
        dataBase64: validPdfBytes,
      }),
    })
    assert.equal(reservedPdf.status, 201)
    const reservedBody = await reservedPdf.json()
    const reservedFile = reservedBody.file ?? reservedBody.attachment
    assert.equal(reservedFile.name, "berkas_CON.tar.pdf")

    const badUriId = await fetch(`${baseUrl}/api/evidence/%E0%A4%A`, {
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(badUriId.status, 400)

    // Unsafe javascript: evidenceFile.url rejected on PUT /api/state
    const unsafeEvUrl = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        ...appStateRow.state_json,
        baseVersion: appStateRow.version,
        records: [
          {
            id: "LTW-I-2026-BPTI-PMA",
            type: "Laporan Triwulan",
            title: "Laporan Realisasi Triwulan I",
            period: "Triwulan I · 2026",
            unit: "BPTI",
            parentUnit: "PMA",
            subUnit: "BPTI",
            sentAt: "10/03/2026",
            status: "Menunggu",
            progress: 100,
            items: [],
            triwulanPrograms: [
              {
                id: "p1",
                strategicGoal: "Sasaran Aktif 2026",
                program: "Prog 1",
                sasaranList: [
                  {
                    id: "s1",
                    target: "T1",
                    percentage: "50",
                    stage: "S",
                    realization: "R",
                    evidenceFile: {
                      id: "ev1",
                      name: "x.pdf",
                      mimeType: "application/pdf",
                      size: 10,
                      url: "javascript:alert(1)",
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
    })
    assert.equal(unsafeEvUrl.status, 400)

    // 11. QA Revision Item 5: Server rejects exact duplicate SK rows (treating "-" == "")
    const dupSkRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        ...appStateRow.state_json,
        baseVersion: appStateRow.version,
        records: [
          {
            id: "SK-2026-BPTI-PMA-DUP",
            type: "Sasaran Kinerja",
            title: "Sasaran Kinerja Tahun 2026",
            period: "Tahun 2026",
            unit: "BPTI",
            parentUnit: "PMA",
            subUnit: "BPTI",
            sentAt: "10/03/2026",
            status: "Menunggu",
            progress: 100,
            items: [],
            criteriaData: [
              {
                id: "c1",
                name: "Sasaran Aktif 2026",
                strategy: {
                  id: "st1",
                  strategicGoalId: "sg-active",
                  name: "Sasaran Aktif 2026",
                  programs: [
                    {
                      id: "p1",
                      name: "Prog Sama",
                      sasaranList: [
                        { id: "s1", sasaran: "Target Sama", keterangan: "" },
                        { id: "s2", sasaran: "Target Sama", keterangan: "-" },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    })
    assert.equal(dupSkRes.status, 400)

    // 12. QA Revision Item 4: New non-admin account requires valid parentUnit and propagates to parent & Rektor scope
    const missingParentRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        username: "qa.noparent",
        password: "Password123!",
        displayName: "Unit Tanpa Induk",
        role: "staff",
        subUnit: "UNIT-NOPARENT",
        parentUnit: "",
      }),
    })
    assert.equal(missingParentRes.status, 400)

    const mappedUnitRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        username: "qa.mappedunit",
        password: "Password123!",
        displayName: "Unit QA Terpetakan",
        role: "staff",
        subUnit: "UNIT-QA-TEST",
        parentUnit: "PMA",
      }),
    })
    assert.equal(mappedUnitRes.status, 201)

    const rektorLogin = await loginAs("rektor", "test-e2e-unit-fixture")
    assert.equal(rektorLogin.status, 200)
    assert.ok(
      rektorLogin.body.session.monitoredSubUnits.includes("UNIT-QA-TEST"),
      "Rektor should dynamically monitor newly mapped custom unit",
    )
    const pmaLogin = await loginAs("pma", "test-e2e-unit-fixture")
    assert.equal(pmaLogin.status, 200)
    assert.ok(
      pmaLogin.body.session.monitoredSubUnits.includes("UNIT-QA-TEST"),
      "Parent unit PMA should dynamically monitor newly mapped custom unit",
    )

    const delMappedRes = await fetch(`${baseUrl}/api/admin/users/qa.mappedunit`, {
      method: "DELETE",
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(delMappedRes.status, 200)

    // 13. QA 9 remaining items: raw path traversal, strict magic bytes, evidenceFile validation, X-Expected-User 409, writeId meta, createdAt
    const rawTraversalRes = await fetch(`${baseUrl}/api/evidence/..%2fstate`, {
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(rawTraversalRes.status, 400)

    const vercelRewriteTraversal = await fetch(
      `${baseUrl}/api?__path=evidence/..%2fstate`,
      { headers: { Cookie: adminLogin.cookie } },
    )
    assert.equal(vercelRewriteTraversal.status, 400)

    const nestedEvidencePath = await fetch(`${baseUrl}/api/evidence/a/b`, {
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(nestedEvidencePath.status, 400)

    const badUploads = [
      { filename: "evil.exe.pdf", mimeType: "application/pdf", dataBase64: validPdfBytes },
      { filename: "badver.pdf", mimeType: "application/pdf", dataBase64: Buffer.from("%PDF-1.X\n%test").toString("base64") },
      { filename: "short.png", mimeType: "image/png", dataBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64") },
      { filename: "short.jpg", mimeType: "image/jpeg", dataBase64: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64") },
      { filename: "fake.webp", mimeType: "image/webp", dataBase64: Buffer.from("RIFF\x00\x00\x00\x00WEBPFAKE12345678", "latin1").toString("base64") },
      {
        filename: "nocd.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        dataBase64: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(80)]).toString("base64"),
      },
    ]
    for (const payload of badUploads) {
      const r = await fetch(`${baseUrl}/api/evidence`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminLogin.cookie },
        body: JSON.stringify(payload),
      })
      assert.equal(r.status, 400, `Expected 400 for invalid evidence upload ${payload.filename}`)
    }

    // PUT /api/state rejects generic https:// evidenceFile.url and traversal link
    const putExternalEvFile = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminLogin.cookie },
      body: JSON.stringify({
        data: {
          ...appStateRow.state_json,
          records: [
            {
              id: "LTW-I-2026-BPTI-PMA",
              type: "Laporan Triwulan",
              title: "Laporan Realisasi Triwulan I",
              period: "Triwulan I · 2026",
              unit: "BPTI",
              parentUnit: "PMA",
              subUnit: "BPTI",
              sentAt: "10/03/2026",
              status: "Menunggu",
              progress: 100,
              items: [],
              triwulanPrograms: [
                {
                  id: "p1",
                  strategicGoal: "Sasaran Aktif 2026",
                  program: "Prog 1",
                  sasaranList: [
                    {
                      id: "s1",
                      target: "T1",
                      percentage: "100",
                      stage: "S",
                      realization: "R",
                      evidence: "https://example.com/ok",
                      evidenceFile: {
                        id: "ev1",
                        name: "x.pdf",
                        mimeType: "application/pdf",
                        size: 10,
                        url: "https://evil.com/x.pdf",
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
        baseVersion: appStateRow.version,
      }),
    })
    assert.equal(putExternalEvFile.status, 400)

    const putTraversalLink = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminLogin.cookie },
      body: JSON.stringify({
        data: {
          ...appStateRow.state_json,
          records: [
            {
              id: "LTW-I-2026-BPTI-PMA",
              type: "Laporan Triwulan",
              title: "Laporan Realisasi Triwulan I",
              period: "Triwulan I · 2026",
              unit: "BPTI",
              parentUnit: "PMA",
              subUnit: "BPTI",
              sentAt: "10/03/2026",
              status: "Menunggu",
              progress: 100,
              items: [],
              triwulanPrograms: [
                {
                  id: "p1",
                  strategicGoal: "Sasaran Aktif 2026",
                  program: "Prog 1",
                  sasaranList: [
                    {
                      id: "s1",
                      target: "T1",
                      percentage: "100",
                      stage: "S",
                      realization: "R",
                      evidence: "https://example.com/../../etc/passwd",
                    },
                  ],
                },
              ],
            },
          ],
        },
        baseVersion: appStateRow.version,
      }),
    })
    assert.equal(putTraversalLink.status, 400)

    // X-Expected-User mismatch returns 409 SESSION_MISMATCH
    const mismatchRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
        "X-Expected-User": "bpti",
      },
      body: JSON.stringify({
        data: appStateRow.state_json,
        baseVersion: appStateRow.version,
      }),
    })
    assert.equal(mismatchRes.status, 409)
    const mismatchBody = await mismatchRes.json()
    assert.equal(mismatchBody.code, "SESSION_MISMATCH")

    // writeId appears in GET /api/state?meta_only=1 lastWriteIds when state actually changes
    const testWriteId = "qa-write-id-check-1"
    const mutatedState = {
      ...appStateRow.state_json,
      quarter: appStateRow.state_json.quarter === "I" ? "II" : "I",
    }
    const writeRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
        "X-Expected-User": "admin",
      },
      body: JSON.stringify({
        data: mutatedState,
        baseVersion: appStateRow.version,
        writeId: testWriteId,
      }),
    })
    assert.equal(writeRes.status, 200)
    const metaRes = await fetch(`${baseUrl}/api/state?meta_only=1`, {
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(metaRes.status, 200)
    const metaBody = await metaRes.json()
    assert.ok(Array.isArray(metaBody.lastWriteIds))
    assert.ok(metaBody.lastWriteIds.includes(testWriteId))

    // Idempotent retry with same writeId returns unchanged without bumping version
    const versionAfterWrite = appStateRow.version
    const retryRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
        "X-Expected-User": "admin",
      },
      body: JSON.stringify({
        data: mutatedState,
        baseVersion: versionAfterWrite - 1,
        writeId: testWriteId,
      }),
    })
    assert.equal(retryRes.status, 200)
    const retryBody = await retryRes.json()
    assert.equal(retryBody.unchanged, true)
    assert.equal(appStateRow.version, versionAfterWrite)

    // No-op PUT with a fresh writeId returns unchanged without bumping version
    const qaNoopRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
        "X-Expected-User": "admin",
      },
      body: JSON.stringify({
        data: appStateRow.state_json,
        baseVersion: appStateRow.version,
        writeId: "qa-write-id-noop-2",
      }),
    })
    assert.equal(qaNoopRes.status, 200)
    const qaNoopBody = await qaNoopRes.json()
    assert.equal(qaNoopBody.unchanged, true)
    assert.equal(appStateRow.version, versionAfterWrite)

    // Round-2 QA regression: raw query-key traversal & overlong UTF-8 traversal -> 400
    const qKeyTraversal = await fetch(`${baseUrl}/api?%5f%5fpath=evidence/../state`, {
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(qKeyTraversal.status, 400)
    const overlongTraversal = await fetch(`${baseUrl}/api/evidence/..%c0%afstate`, {
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(overlongTraversal.status, 400)

    // Strict structural evidence validation rejects spoofed/corrupt payloads
    const badEvCases = [
      { filename: "xss.pdf", mimeType: "application/pdf", buf: Buffer.from("%PDF-1.4\n<script>alert(1)</script>") },
      { filename: "tiny.pdf", mimeType: "application/pdf", buf: Buffer.from("%PDF-1.4\n") },
      { filename: "foo%00.pdf", mimeType: "application/pdf", buf: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF") },
      { filename: "evil.docm.pdf", mimeType: "application/pdf", buf: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF") },
      {
        filename: "badcrc.png",
        mimeType: "image/png",
        buf: (() => {
          const b = Buffer.alloc(60)
          Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
          b.writeUInt32BE(13, 8)
          b.write("IHDR", 12, "ascii")
          b.writeUInt32BE(1, 16)
          b.writeUInt32BE(1, 20)
          return b
        })(),
      },
      {
        filename: "nosof.jpg",
        mimeType: "image/jpeg",
        buf: (() => {
          const b = Buffer.alloc(36)
          b[0] = 0xff; b[1] = 0xd8; b[34] = 0xff; b[35] = 0xd9
          return b
        })(),
      },
      {
        filename: "zero.doc",
        mimeType: "application/msword",
        buf: (() => {
          const b = Buffer.alloc(512)
          Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(b, 0)
          return b
        })(),
      },
    ]
    for (const c of badEvCases) {
      const r = await fetch(`${baseUrl}/api/evidence`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminLogin.cookie },
        body: JSON.stringify({
          filename: c.filename,
          mimeType: c.mimeType,
          dataBase64: c.buf.toString("base64"),
        }),
      })
      assert.equal(r.status, 400, `Expected 400 for ${c.filename}, got ${r.status}`)
    }

    // Valid PDF wrapped in data:application/octet-stream;base64, succeeds with 201
    const validOctetPdf = await fetch(`${baseUrl}/api/evidence`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminLogin.cookie },
      body: JSON.stringify({
        filename: "ok-octet.pdf",
        mimeType: "application/pdf",
        dataBase64: `data:application/octet-stream;base64,${Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF").toString("base64")}`,
      }),
    })
    assert.equal(validOctetPdf.status, 201)

    // PUT /api/state rejects encoded traversal, private IPv4, mismatched attachment id/url, bad mimeType, and items javascript:
    const badStateLinks = [
      {
        label: "encoded traversal",
        evidence: "https://example.com/..%2fsecret",
      },
      {
        label: "private IPv4",
        evidence: "https://192.168.1.1/a",
      },
      {
        label: "mismatched attachment id/url",
        evidence: "https://example.com/ok",
        evidenceFile: {
          id: "ev-aaa",
          name: "a.pdf",
          mimeType: "application/pdf",
          size: 40,
          url: "/api/evidence/ev-bbb",
        },
      },
      {
        label: "bad attachment mimeType",
        evidence: "https://example.com/ok",
        evidenceFile: {
          id: "ev-ccc",
          name: "a.pdf",
          mimeType: "text/html",
          size: 40,
          url: "/api/evidence/ev-ccc",
        },
      },
      {
        label: "items javascript alongside valid triwulanPrograms",
        evidence: "https://example.com/ok",
        items: [{ label: "Link Evidence", value: "javascript:alert(1)" }],
      },
    ]
    for (const tc of badStateLinks) {
      const r = await fetch(`${baseUrl}/api/state`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: adminLogin.cookie },
        body: JSON.stringify({
          data: {
            ...appStateRow.state_json,
            records: [
              {
                id: "LTW-I-2026-BPTI-PMA",
                type: "Laporan Triwulan",
                title: "Laporan Realisasi Triwulan I",
                period: "Triwulan I · 2026",
                unit: "BPTI",
                parentUnit: "PMA",
                subUnit: "BPTI",
                sentAt: "10/03/2026",
                status: "Menunggu",
                progress: 100,
                items: tc.items ?? [],
                triwulanPrograms: [
                  {
                    id: "p1",
                    strategicGoal: "Sasaran Aktif 2026",
                    program: "Prog 1",
                    sasaranList: [
                      {
                        id: "s1",
                        target: "T1",
                        percentage: "100",
                        stage: "S",
                        realization: "R",
                        evidence: tc.evidence,
                        ...(tc.evidenceFile ? { evidenceFile: tc.evidenceFile } : {}),
                      },
                    ],
                  },
                ],
              },
            ],
          },
          baseVersion: appStateRow.version,
        }),
      })
      assert.equal(r.status, 400, `Expected 400 for ${tc.label}, got ${r.status}`)
    }

    // PUT /api/state rejects SK exact duplicate inside Draf even with SS01 prefix & en-dash keterangan
    const skDupDraft = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: adminLogin.cookie },
      body: JSON.stringify({
        data: {
          ...appStateRow.state_json,
          records: [
            {
              id: "SK-2026-BPTI-DRAF",
              type: "Sasaran Kinerja",
              title: "Sasaran Kinerja Tahun 2026",
              period: "Tahun 2026",
              unit: "BPTI",
              parentUnit: "PMA",
              subUnit: "BPTI",
              sentAt: "Belum dikirim",
              status: "Draf",
              progress: 100,
              items: [],
              criteriaData: [
                {
                  id: "c1",
                  strategy: {
                    id: "st1",
                    name: "SS01 - Mutu Akademik",
                    programs: [
                      {
                        id: "p1",
                        name: "Program A",
                        sasaranList: [
                          { id: "r1", sasaran: "Target X", keterangan: "" },
                        ],
                      },
                    ],
                  },
                },
                {
                  id: "c2",
                  strategy: {
                    id: "st2",
                    name: "Mutu Akademik",
                    programs: [
                      {
                        id: "p2",
                        name: "Program  A",
                        sasaranList: [
                          { id: "r2", sasaran: "target x", keterangan: "\u2013" },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
        baseVersion: appStateRow.version,
      }),
    })
    assert.equal(skDupDraft.status, 400)

    // POST /api/admin/qa-cleanup with mismatched X-Expected-User returns 409 SESSION_MISMATCH
    const qaMismatch = await fetch(`${baseUrl}/api/admin/qa-cleanup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
        "X-Expected-User": "bpti",
      },
      body: JSON.stringify({
        year: "2099",
        reason: "uji mismatch",
        confirmPhrase: "2099",
      }),
    })
    assert.equal(qaMismatch.status, 409)

    // QA round-3: GET /api/state returns compact JSON (no pretty-printed indentation)
    const compactStateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Cookie: adminLogin.cookie },
    })
    assert.equal(compactStateRes.status, 200)
    const compactStateText = await compactStateRes.text()
    assert.equal(compactStateText.includes("\n  "), false)

    // QA round-3: PUT /api/state accepts delta_v1 patch (year add, idempotent writeId retry, non-admin period block)
    const beforePatchVer = appStateRow.version
    const patchYearRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        patch: {
          kind: "delta_v1",
          availableYears: ["2098", ...(appStateRow.state_json.availableYears ?? ["2026"])],
        },
        baseVersion: beforePatchVer,
        writeId: "w_patch_year_2098",
      }),
    })
    assert.equal(patchYearRes.status, 200)
    const patchYearBody = await patchYearRes.json()
    assert.equal(patchYearBody.ok, true)
    assert.equal(patchYearBody.version, beforePatchVer + 1)
    assert.ok(appStateRow.state_json.availableYears.includes("2098"))

    // Idempotent retry with same writeId does not bump version
    const retryPatchRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        patch: { kind: "delta_v1", availableYears: ["2098", "2026"] },
        baseVersion: beforePatchVer,
        writeId: "w_patch_year_2098",
      }),
    })
    assert.equal(retryPatchRes.status, 200)
    const retryPatchBody = await retryPatchRes.json()
    assert.equal(retryPatchBody.unchanged, true)
    assert.equal(retryPatchBody.version, patchYearBody.version)

    // Non-admin delta_v1 attempting to modify periods is clamped and does not alter periods
    const prevPeriodsSnapshot = JSON.stringify(appStateRow.state_json.periods ?? {})
    const nonAdminPatchRes = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: pmaLogin.cookie,
      },
      body: JSON.stringify({
        patch: {
          kind: "delta_v1",
          periodsSet: { "2098-I": { startDate: "2098-01-01", deadline: "2098-03-31", open: true } },
        },
        baseVersion: appStateRow.version,
        writeId: "w_nonadmin_period_attempt",
      }),
    })
    assert.equal(nonAdminPatchRes.status, 200)
    const nonAdminPatchBody = await nonAdminPatchRes.json()
    assert.equal(nonAdminPatchBody.unchanged, true)
    assert.ok(nonAdminPatchBody.data)
    assert.equal(JSON.stringify(appStateRow.state_json.periods ?? {}), prevPeriodsSnapshot)

    // QA round-3: PUT /api/state rejects SK duplicate when Row 1 has Keterangan "QA A" and Row 2 has ""
    const skDupMixedNote = await fetch(`${baseUrl}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: adminLogin.cookie,
      },
      body: JSON.stringify({
        patch: {
          kind: "delta_v1",
          recordsUpsert: [
            {
              id: "SK-2090-QAB5A-FTEN",
              type: "Sasaran Kinerja",
              title: "Sasaran Kinerja Tahun 2090",
              period: "Tahun 2090",
              unit: "QAB5A",
              parentUnit: "FTEN",
              subUnit: "QAB5A",
              sentAt: "Belum dikirim",
              status: "Draf",
              progress: 100,
              items: [],
              criteriaData: [
                {
                  id: "c1",
                  strategy: {
                    id: "st1",
                    name: "Mutu Akademik",
                    programs: [
                      {
                        id: "p1",
                        name: "Program QA",
                        sasaranList: [
                          { id: "r1", sasaran: "Target QA", keterangan: "QA A" },
                          { id: "r2", sasaran: "Target QA", keterangan: "" },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
        baseVersion: appStateRow.version,
      }),
    })
    assert.equal(skDupMixedNote.status, 400)
    const skDupMixedBody = await skDupMixedNote.json()
    assert.ok(String(skDupMixedBody.error || "").toLowerCase().includes("duplikat"))
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await app.close()
  }
})

function createSeedTestPool() {
  const meta = new Map()
  const users = new Map()
  const annualTargets = [
    { unit_code: "SPI", is_leader: false },
    { unit_code: "PJM", is_leader: false },
    { unit_code: "Perpustakaan", is_leader: false },
    { unit_code: "BAUM", is_leader: false },
  ]
  const strategicGoals = [
    { id: "ss-itpln-01", code: "SS-01" },
    { id: "ss-itpln-02", code: "SS-02" },
    { id: "ss-itpln-03", code: "SS-03" },
    { id: "ss-itpln-04", code: "SS-04" },
    { id: "ss-itpln-05", code: "SS-05" },
    { id: "ss-itpln-06", code: "SS-06" },
  ]
  let writeQueryCount = 0
  return {
    meta,
    users,
    annualTargets,
    strategicGoals,
    get writeQueryCount() {
      return writeQueryCount
    },
    resetWriteCount() {
      writeQueryCount = 0
    },
    async query(sql, params = []) {
      const q = String(sql).replace(/\s+/g, " ").trim()
      if (q.includes("SELECT key FROM sipetri_app_meta WHERE key IN")) {
        const rows = ["users_seeded_v1", "users_seeded_v2", "users_seeded_v3", "users_seeded_v4"]
          .filter((k) => meta.has(k))
          .map((key) => ({ key }))
        return { rows, rowCount: rows.length }
      }
      if (q.includes("SELECT COUNT(*)::text AS count FROM sipetri_users")) {
        return { rows: [{ count: String(users.size) }], rowCount: 1 }
      }
      if (q.startsWith("INSERT INTO sipetri_app_meta")) {
        writeQueryCount += 1
        if (q.includes("users_seeded_v1")) meta.set("users_seeded_v1", true)
        if (q.includes("users_seeded_v2")) meta.set("users_seeded_v2", true)
        if (q.includes("users_seeded_v3")) meta.set("users_seeded_v3", true)
        if (q.includes("users_seeded_v4")) meta.set("users_seeded_v4", true)
        return { rows: [], rowCount: 1 }
      }
      if (q.startsWith("INSERT INTO sipetri_users") && q.includes("FROM UNNEST")) {
        writeQueryCount += 1
        const [
          usernames,
          passwordHashes,
          roles,
          displayNames,
          parentUnits,
          subUnits,
          unitCodes,
          tiers,
          tierLabels,
          positionTitles,
          hierarchyPaths,
          monitoredLists,
        ] = params
        let inserted = 0
        for (let i = 0; i < usernames.length; i += 1) {
          const key = String(usernames[i]).toLowerCase()
          if (users.has(key)) continue
          users.set(key, {
            username: key,
            password_hash: passwordHashes[i],
            role: roles[i],
            display_name: displayNames[i],
            parent_unit: parentUnits[i],
            sub_unit: subUnits[i],
            unit_code: unitCodes[i],
            tier: tiers[i],
            tier_label: tierLabels[i],
            position_title: positionTitles[i],
            hierarchy_path: JSON.parse(hierarchyPaths[i]),
            monitored_sub_units: JSON.parse(monitoredLists[i]),
            is_custom: false,
            active: true,
            token_version: 1,
          })
          inserted += 1
        }
        return { rows: [], rowCount: inserted }
      }
      if (q.startsWith("UPDATE sipetri_users AS u SET") && q.includes("FROM UNNEST")) {
        writeQueryCount += 1
        if (params.length === 7) {
          const [
            usernames,
            parentUnits,
            unitCodes,
            tierLabels,
            positionTitles,
            hierarchyPaths,
            monitoredLists,
          ] = params
          let updated = 0
          for (let i = 0; i < usernames.length; i += 1) {
            const key = String(usernames[i]).toLowerCase()
            const row = users.get(key)
            if (!row || row.is_custom) continue
            if (!row.parent_unit) row.parent_unit = parentUnits[i]
            if (!row.unit_code) row.unit_code = unitCodes[i]
            if (!row.tier_label) row.tier_label = tierLabels[i]
            if (!row.position_title) row.position_title = positionTitles[i]
            if (!Array.isArray(row.hierarchy_path) || row.hierarchy_path.length === 0) {
              row.hierarchy_path = JSON.parse(hierarchyPaths[i])
            }
            if (!Array.isArray(row.monitored_sub_units) || row.monitored_sub_units.length === 0) {
              row.monitored_sub_units = JSON.parse(monitoredLists[i])
            }
            updated += 1
          }
          return { rows: [], rowCount: updated }
        }
        if (params.length === 8) {
          const [
            usernames,
            roles,
            displayNames,
            tiers,
            tierLabels,
            positionTitles,
            hierarchyPaths,
            monitoredLists,
          ] = params
          let updated = 0
          for (let i = 0; i < usernames.length; i += 1) {
            const key = String(usernames[i]).toLowerCase()
            const row = users.get(key)
            if (!row || row.is_custom) continue
            const roleChanged = row.role !== roles[i]
            row.role = roles[i]
            if (roleChanged || !row.display_name) row.display_name = displayNames[i]
            row.tier = tiers[i]
            if (!row.tier_label) row.tier_label = tierLabels[i]
            if (!row.position_title) row.position_title = positionTitles[i]
            if (!Array.isArray(row.hierarchy_path) || row.hierarchy_path.length === 0) {
              row.hierarchy_path = JSON.parse(hierarchyPaths[i])
            }
            row.monitored_sub_units = JSON.parse(monitoredLists[i])
            if (roleChanged) row.token_version += 1
            updated += 1
          }
          return { rows: [], rowCount: updated }
        }
        return { rows: [], rowCount: 0 }
      }
      if (q.startsWith("UPDATE sipetri_users") && q.includes("active = FALSE") && q.includes("LOWER(username) = 'renbang'")) {
        writeQueryCount += 1
        const row = users.get("renbang")
        if (row && !row.is_custom && row.active) {
          row.active = false
          row.token_version += 1
          return { rows: [], rowCount: 1 }
        }
        return { rows: [], rowCount: 0 }
      }
      if (q.startsWith("UPDATE sipetri_annual_targets") && q.includes("SET is_leader = TRUE")) {
        writeQueryCount += 1
        let changed = 0
        for (const t of annualTargets) {
          if (["spi", "pjm", "perpustakaan"].includes(t.unit_code.toLowerCase()) && !t.is_leader) {
            t.is_leader = true
            changed += 1
          }
        }
        return { rows: [], rowCount: changed }
      }
      return { rows: [], rowCount: 0 }
    },
  }
}

async function seedLegacy77State(pool, cfg, metaKeys) {
  await seedDefaultUsers(pool, cfg)
  for (const labUser of ["lab-fket", "lab-ftbe", "lab-ftik", "lab-ften", "lab-svk"]) {
    pool.users.delete(labUser)
  }
  pool.users.set("renbang", {
    username: "renbang",
    password_hash: "legacy-renbang-hash",
    role: "admin",
    display_name: "Admin",
    parent_unit: "",
    sub_unit: "",
    unit_code: "ADM",
    tier: 2,
    tier_label: "Admin",
    position_title: "Admin",
    hierarchy_path: ["Admin"],
    monitored_sub_units: [],
    is_custom: false,
    active: true,
    token_version: 1,
  })
  for (const [uname, oldName] of [
    ["spi", "SPI"],
    ["pjm", "PJM"],
    ["perpustakaan", "Perpustakaan"],
  ]) {
    const row = pool.users.get(uname)
    row.role = "staff"
    row.display_name = oldName
    row.password_hash = `custom-preserved-hash-${uname}`
    row.token_version = 3
  }
  pool.users.get("admin").password_hash = "custom-preserved-admin-hash"
  pool.users.get("baum").active = false
  pool.users.get("baum").password_hash = "custom-preserved-baum-hash"
  pool.meta.clear()
  for (const k of metaKeys) pool.meta.set(k, true)
  pool.resetWriteCount()
}

test("seedDefaultUsers v4 Case 1: empty DB seeds exactly 81 accounts (1 Admin + 23 pimpinan + 57 staff) without renbang and is idempotent", async () => {
  const cfg = loadServerConfig({
    NODE_ENV: "test",
    DEFAULT_USER_PASSWORD: "seed-test-unit-pw",
    ADMIN_PASSWORD: "seed-test-admin-pw",
  })
  const freshPool = createSeedTestPool()
  await seedDefaultUsers(freshPool, cfg)

  assert.equal(freshPool.users.size, 81)
  assert.equal(freshPool.users.has("renbang"), false)
  const freshValues = Array.from(freshPool.users.values())
  assert.equal(freshValues.filter((u) => u.active && u.role === "admin").length, 1)
  assert.equal(freshValues.filter((u) => u.active && u.role === "pimpinan").length, 23)
  assert.equal(freshValues.filter((u) => u.active && u.role === "staff").length, 57)
  assert.equal(freshPool.meta.has("users_seeded_v4"), true)
  assert.equal(freshPool.users.get("rektor").monitored_sub_units.length, 79)
  assert.equal(freshPool.users.get("spi").role, "pimpinan")
  assert.equal(freshPool.users.get("pjm").role, "pimpinan")
  assert.equal(freshPool.users.get("perpustakaan").role, "pimpinan")
  assert.ok(freshPool.users.has("lab-fket"))
  assert.ok(freshPool.users.has("lab-svk"))

  freshPool.resetWriteCount()
  const spiHashBeforeRepeat = freshPool.users.get("spi").password_hash
  await seedDefaultUsers(freshPool, cfg)
  assert.equal(freshPool.writeQueryCount, 0)
  assert.equal(freshPool.users.size, 81)
  assert.equal(freshPool.users.get("spi").password_hash, spiHashBeforeRepeat)
})

test("seedDefaultUsers v4 Case 2: legacy 77-account DB with empty sipetri_app_meta upgrades to 81 active accounts, promotes SPI/PJM/Perpustakaan, adds 5 labs, deactivates renbang, and preserves passwords & disabled accounts", async () => {
  const cfg = loadServerConfig({
    NODE_ENV: "test",
    DEFAULT_USER_PASSWORD: "seed-test-unit-pw",
    ADMIN_PASSWORD: "seed-test-admin-pw",
  })
  const localPool = createSeedTestPool()
  await seedLegacy77State(localPool, cfg, [])
  assert.equal(localPool.users.size, 77)
  assert.equal(localPool.meta.size, 0)

  await seedDefaultUsers(localPool, cfg)

  assert.equal(localPool.users.size, 82)
  const activeRows = Array.from(localPool.users.values()).filter((u) => u.active)
  // 80 active (because baum was intentionally deactivated by Admin) + baum inactive + renbang inactive
  assert.equal(activeRows.length, 80)
  assert.equal(localPool.users.get("baum").active, false)
  assert.equal(localPool.users.get("baum").password_hash, "custom-preserved-baum-hash")
  assert.equal(localPool.users.get("renbang").active, false)
  assert.equal(localPool.users.get("renbang").token_version, 2)
  assert.equal(localPool.users.get("admin").active, true)
  assert.equal(localPool.users.get("admin").password_hash, "custom-preserved-admin-hash")
  assert.equal(localPool.meta.has("users_seeded_v4"), true)
  assert.equal(localPool.strategicGoals.length, 6)

  for (const labUser of ["lab-fket", "lab-ftbe", "lab-ftik", "lab-ften", "lab-svk"]) {
    assert.equal(localPool.users.get(labUser)?.active, true)
    assert.equal(localPool.users.get(labUser)?.role, "staff")
  }
  for (const [uname, expectedName] of [
    ["spi", "Kepala SPI"],
    ["pjm", "Direktur PJM"],
    ["perpustakaan", "Kepala Perpustakaan"],
  ]) {
    const row = localPool.users.get(uname)
    assert.equal(row.role, "pimpinan")
    assert.equal(row.display_name, expectedName)
    assert.equal(row.password_hash, `custom-preserved-hash-${uname}`)
    assert.equal(row.token_version, 4)
  }
  assert.equal(localPool.users.get("rektor").monitored_sub_units.length, 79)
  assert.equal(localPool.annualTargets.find((t) => t.unit_code === "SPI").is_leader, true)
  assert.equal(localPool.annualTargets.find((t) => t.unit_code === "PJM").is_leader, true)
  assert.equal(localPool.annualTargets.find((t) => t.unit_code === "Perpustakaan").is_leader, true)
  assert.equal(localPool.annualTargets.find((t) => t.unit_code === "BAUM").is_leader, false)

  // Repeat call must be a complete no-op
  localPool.resetWriteCount()
  await seedDefaultUsers(localPool, cfg)
  assert.equal(localPool.writeQueryCount, 0)
  assert.equal(localPool.users.get("renbang").active, false)
  assert.equal(localPool.users.get("renbang").token_version, 2)
  assert.equal(localPool.users.get("spi").token_version, 4)
})

test("seedDefaultUsers v4 Case 3: DB with users_seeded_v2 or users_seeded_v3 upgrades cleanly, deactivates renbang, preserves passwords & admin-disabled accounts, and is idempotent", async () => {
  const cfg = loadServerConfig({
    NODE_ENV: "test",
    DEFAULT_USER_PASSWORD: "seed-test-unit-pw",
    ADMIN_PASSWORD: "seed-test-admin-pw",
  })

  // Subcase 3A: users_seeded_v2 (77 accounts)
  const v2Pool = createSeedTestPool()
  await seedLegacy77State(v2Pool, cfg, ["users_seeded_v1", "users_seeded_v2"])
  await seedDefaultUsers(v2Pool, cfg)

  assert.equal(v2Pool.users.size, 82)
  assert.equal(v2Pool.users.get("renbang").active, false)
  assert.equal(v2Pool.users.get("renbang").token_version, 2)
  assert.equal(v2Pool.users.get("baum").active, false)
  assert.equal(v2Pool.users.get("admin").password_hash, "custom-preserved-admin-hash")
  assert.equal(v2Pool.users.get("spi").role, "pimpinan")
  assert.equal(v2Pool.users.get("spi").password_hash, "custom-preserved-hash-spi")
  assert.equal(v2Pool.users.get("pjm").role, "pimpinan")
  assert.equal(v2Pool.users.get("perpustakaan").role, "pimpinan")
  assert.ok(v2Pool.users.has("lab-fket") && v2Pool.users.has("lab-svk"))
  assert.equal(v2Pool.meta.has("users_seeded_v4"), true)

  v2Pool.resetWriteCount()
  await seedDefaultUsers(v2Pool, cfg)
  assert.equal(v2Pool.writeQueryCount, 0)

  // Subcase 3B: users_seeded_v3 (82 accounts including active renbang, custom passwords, disabled baum)
  const v3Pool = createSeedTestPool()
  await seedDefaultUsers(v3Pool, cfg)
  v3Pool.users.set("renbang", {
    username: "renbang",
    password_hash: "legacy-v3-renbang-hash",
    role: "admin",
    display_name: "Admin",
    parent_unit: "",
    sub_unit: "",
    unit_code: "ADM",
    tier: 2,
    tier_label: "Admin",
    position_title: "Admin",
    hierarchy_path: ["Admin"],
    monitored_sub_units: [],
    is_custom: false,
    active: true,
    token_version: 1,
  })
  v3Pool.users.get("admin").password_hash = "vercel-custom-admin-hash"
  v3Pool.users.get("baum").active = false
  v3Pool.meta.delete("users_seeded_v4")
  v3Pool.resetWriteCount()

  await seedDefaultUsers(v3Pool, cfg)
  assert.equal(v3Pool.users.size, 82)
  assert.equal(v3Pool.users.get("renbang").active, false)
  assert.equal(v3Pool.users.get("renbang").token_version, 2)
  assert.equal(v3Pool.users.get("admin").active, true)
  assert.equal(v3Pool.users.get("admin").password_hash, "vercel-custom-admin-hash")
  assert.equal(v3Pool.users.get("baum").active, false)
  assert.equal(v3Pool.meta.has("users_seeded_v4"), true)

  v3Pool.resetWriteCount()
  await seedDefaultUsers(v3Pool, cfg)
  assert.equal(v3Pool.writeQueryCount, 0)
  assert.equal(v3Pool.users.get("renbang").active, false)
})

test("Initial password security guard: no hardcoded fallback, production rejects missing env vars, local dev warns and skips, existing v4 DB stays untouched", async () => {
  // 1. Production empty DB without ADMIN_PASSWORD / DEFAULT_USER_PASSWORD MUST throw ConfigValidationError
  const prodEmptyCfg = loadServerConfig({
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://test_user:test_pass@db.example.internal:5432/sipetri",
  })
  assert.equal(prodEmptyCfg.runtime.isProduction, true)
  assert.equal(prodEmptyCfg.auth.adminPassword, "")
  assert.equal(prodEmptyCfg.auth.defaultUserPassword, "")

  const prodEmptyPool = createSeedTestPool()
  await assert.rejects(
    () => seedDefaultUsers(prodEmptyPool, prodEmptyCfg),
    (err) =>
      err instanceof ConfigValidationError &&
      err.message.includes("ADMIN_PASSWORD") &&
      err.message.includes("DEFAULT_USER_PASSWORD"),
  )
  assert.equal(prodEmptyPool.users.size, 0)
  assert.equal(prodEmptyPool.meta.size, 0)

  // 2. Production legacy DB needing v3 lab creation without DEFAULT_USER_PASSWORD MUST throw ConfigValidationError
  const prodOnlyAdminCfg = loadServerConfig({
    NODE_ENV: "production",
    ADMIN_PASSWORD: "test-prod-admin-only",
  })
  const prodLegacyPool = createSeedTestPool()
  const seedHelperCfg = loadServerConfig({
    NODE_ENV: "test",
    ADMIN_PASSWORD: "test-prod-admin-only",
    DEFAULT_USER_PASSWORD: "test-seed-unit-only",
  })
  await seedLegacy77State(prodLegacyPool, seedHelperCfg, ["users_seeded_v1", "users_seeded_v2"])
  await assert.rejects(
    () => seedDefaultUsers(prodLegacyPool, prodOnlyAdminCfg),
    (err) =>
      err instanceof ConfigValidationError &&
      err.message.includes("DEFAULT_USER_PASSWORD") &&
      !err.message.includes("test-prod-admin-only"),
  )
  assert.equal(prodLegacyPool.users.has("lab-fket"), false)
  assert.equal(prodLegacyPool.meta.has("users_seeded_v4"), false)

  // 3. Production already-seeded DB (users_seeded_v4) leaves existing accounts untouched even without env passwords
  const prodSeededPool = createSeedTestPool()
  await seedDefaultUsers(prodSeededPool, seedHelperCfg)
  prodSeededPool.users.get("admin").password_hash = "existing-prod-admin-hash"
  prodSeededPool.resetWriteCount()
  await seedDefaultUsers(prodSeededPool, prodEmptyCfg)
  assert.equal(prodSeededPool.writeQueryCount, 0)
  assert.equal(prodSeededPool.users.get("admin").password_hash, "existing-prod-admin-hash")

  // 4. Local development without env passwords logs clear warning, does NOT create accounts with fallback password
  const localEmptyCfg = loadServerConfig({
    NODE_ENV: "development",
  })
  assert.equal(localEmptyCfg.runtime.isProduction, false)
  const localEmptyPool = createSeedTestPool()
  const warnings = []
  const origWarn = console.warn
  console.warn = (...args) => {
    warnings.push(args.join(" "))
  }
  try {
    await seedDefaultUsers(localEmptyPool, localEmptyCfg)
  } finally {
    console.warn = origWarn
  }
  assert.equal(localEmptyPool.users.size, 0)
  assert.equal(localEmptyPool.meta.size, 0)
  assert.ok(
    warnings.some(
      (msg) =>
        msg.includes("ADMIN_PASSWORD") && msg.includes("DEFAULT_USER_PASSWORD"),
    ),
    "Local dev must warn clearly when initial passwords are unset",
  )

  // 5. Production /api/health returns 503 CONFIG_ERROR (never leaks secret values) when empty DB lacks env passwords
  const prodApp = createApiApp({
    config: prodEmptyCfg,
    pool: { ...prodEmptyPool, async end() {} },
  })
  const prodServer = createServer((req, res) => {
    void prodApp.handleRequest(req, res)
  })
  await new Promise((resolve) => prodServer.listen(0, "127.0.0.1", resolve))
  const prodBaseUrl = `http://127.0.0.1:${prodServer.address().port}`
  try {
    const res = await fetch(`${prodBaseUrl}/api/health`)
    assert.equal(res.status, 503)
    const body = await res.json()
    assert.equal(body.ok, false)
    assert.equal(body.code, "CONFIG_ERROR")
    assert.ok(body.error.includes("ADMIN_PASSWORD"))
    assert.ok(body.error.includes("DEFAULT_USER_PASSWORD"))
  } finally {
    await new Promise((resolve) => prodServer.close(resolve))
    await prodApp.close()
  }
})

function createStrategicGoalsMigrationPool(initial = {}) {
  const meta = new Map(Object.entries(initial.meta ?? {}))
  const goals = new Map()
  for (const g of initial.goals ?? []) {
    goals.set(g.id, {
      id: g.id,
      code: g.code,
      name: g.name,
      description: g.description ?? "",
      active: g.active !== false,
      payload: g.payload ?? g,
      updated_at: new Date("2026-01-01T00:00:00.000Z"),
    })
  }
  let appStateRow = initial.appState
    ? {
        id: "primary",
        state_json: structuredClone(initial.appState),
        version: Number(initial.version ?? 1),
        updated_at: new Date("2026-01-01T00:00:00.000Z"),
      }
    : null
  const documents = structuredClone(initial.documents ?? [])
  const annualTargets = structuredClone(initial.annualTargets ?? [])
  const auditLogs = structuredClone(initial.auditLogs ?? [])
  const users = structuredClone(initial.users ?? [])
  let totalQueryCount = 0
  let writeQueryCount = 0
  let goalTableWriteCount = 0
  let appStateWriteCount = 0

  const runQuery = async (sql, params = []) => {
    const q = String(sql).replace(/\s+/g, " ").trim()
    totalQueryCount += 1
    if (q === "BEGIN" || q === "COMMIT" || q === "ROLLBACK") {
      return { rows: [], rowCount: 0 }
    }
    if (q.includes("SELECT key FROM sipetri_app_meta WHERE key = $1")) {
      const key = params[0]
      return {
        rows: meta.has(key) ? [{ key }] : [],
        rowCount: meta.has(key) ? 1 : 0,
      }
    }
    if (q.startsWith("INSERT INTO sipetri_app_meta")) {
      writeQueryCount += 1
      const [key, val] = params
      if (!meta.has(key)) {
        meta.set(key, typeof val === "string" ? JSON.parse(val) : val)
      }
      return { rows: [], rowCount: 1 }
    }
    if (
      q.startsWith("SELECT") &&
      q.includes("FROM sipetri_strategic_goals")
    ) {
      const onlyActive = q.includes("WHERE active = TRUE")
      const rows = Array.from(goals.values())
        .filter((g) => !onlyActive || g.active)
        .sort(
          (a, b) =>
            a.code.localeCompare(b.code, "id") ||
            a.name.localeCompare(b.name, "id"),
        )
      return { rows, rowCount: rows.length }
    }
    if (
      q.startsWith("DELETE FROM sipetri_strategic_goals WHERE NOT (id = ANY($1::text[]))")
    ) {
      writeQueryCount += 1
      goalTableWriteCount += 1
      const keep = new Set(params[0] ?? [])
      let removed = 0
      for (const id of Array.from(goals.keys())) {
        if (!keep.has(id)) {
          goals.delete(id)
          removed += 1
        }
      }
      return { rows: [], rowCount: removed }
    }
    if (q.startsWith("INSERT INTO sipetri_strategic_goals")) {
      writeQueryCount += 1
      goalTableWriteCount += 1
      const [ids, codes, names, descriptions, actives, payloads] = params
      for (let i = 0; i < ids.length; i += 1) {
        goals.set(ids[i], {
          id: ids[i],
          code: codes[i],
          name: names[i],
          description: descriptions[i] ?? "",
          active: Boolean(actives[i]),
          payload:
            typeof payloads[i] === "string"
              ? JSON.parse(payloads[i])
              : payloads[i],
          updated_at: new Date(),
        })
      }
      return { rows: [], rowCount: ids.length }
    }
    if (q.includes("FROM sipetri_app_state WHERE id = 'primary'")) {
      return {
        rows: appStateRow ? [appStateRow] : [],
        rowCount: appStateRow ? 1 : 0,
      }
    }
    if (q.startsWith("UPDATE sipetri_app_state SET state_json = $1::jsonb")) {
      writeQueryCount += 1
      appStateWriteCount += 1
      if (appStateRow) {
        appStateRow = {
          ...appStateRow,
          state_json:
            typeof params[0] === "string" ? JSON.parse(params[0]) : params[0],
          version: appStateRow.version + 1,
          updated_at: new Date(),
        }
      }
      return { rows: [], rowCount: appStateRow ? 1 : 0 }
    }
    throw new Error(`Unexpected SQL in strategic goals migration test: ${q}`)
  }

  return {
    meta,
    goals,
    documents,
    annualTargets,
    auditLogs,
    users,
    get appStateRow() {
      return appStateRow
    },
    get totalQueryCount() {
      return totalQueryCount
    },
    get writeQueryCount() {
      return writeQueryCount
    },
    get goalTableWriteCount() {
      return goalTableWriteCount
    },
    get appStateWriteCount() {
      return appStateWriteCount
    },
    resetCounts() {
      totalQueryCount = 0
      writeQueryCount = 0
      goalTableWriteCount = 0
      appStateWriteCount = 0
    },
    query: runQuery,
    connect: async () => ({
      query: runQuery,
      release: () => {},
    }),
  }
}

test("ensureOfficialStrategicGoals2026 Case 1: empty DB seeds exact 8 official SS and repeat run is 1-query idempotent no-op", async () => {
  const pool = createStrategicGoalsMigrationPool()
  const count = await ensureOfficialStrategicGoals2026(pool)

  assert.equal(count, 8)
  assert.equal(pool.goals.size, 8)
  assert.equal(pool.meta.has(STRATEGIC_GOALS_MIGRATION_META_KEY), true)
  assert.deepEqual(
    Array.from(pool.goals.keys()).sort(),
    [...OFFICIAL_STRATEGIC_GOAL_IDS].sort(),
  )

  const apiGoals = await queryStrategicGoals(pool, true)
  assert.equal(apiGoals.length, 8)
  assert.equal(apiGoals[0].id, "ss-itpln-2026-01")
  assert.equal(apiGoals[0].kode, "SS01")
  assert.equal(apiGoals[0].alias, "")
  assert.equal(apiGoals[0].kodeLengkap, "SS01")
  assert.equal(apiGoals[0].sasaranJangkaPanjang, "Academic Excellence")
  assert.equal(
    apiGoals[0].nama,
    "Terwujudnya pendidikan bermutu dan relevan yang menghasilkan lulusan kompeten dan berdaya saing nasional serta internasional dibidang energi.",
  )
  assert.equal(apiGoals[5].kode, "SS06")
  assert.equal(apiGoals[5].alias, "6a")
  assert.equal(apiGoals[5].kodeLengkap, "SS06 (6a)")
  assert.equal(apiGoals[6].alias, "6b")
  assert.equal(apiGoals[7].alias, "6c")

  pool.resetCounts()
  const repeat = await ensureOfficialStrategicGoals2026(pool)
  assert.equal(repeat, 0)
  assert.equal(pool.totalQueryCount, 1)
  assert.equal(pool.writeQueryCount, 0)
  assert.equal(pool.goals.size, 8)
})

test("ensureOfficialStrategicGoals2026 Case 2: legacy 6-SS DB with app_state & tombstones upgrades cleanly to 8 official SS without touching docs/periods/users", async () => {
  const legacySixGoals = [1, 2, 3, 4, 5, 6].map((n) => ({
    id: `ss-itpln-0${n}`,
    code: `SS0${n}`,
    name: `Contoh SS Lama #${n}`,
    description: `Deskripsi lama #${n}`,
    active: true,
  }))
  const existingDoc = {
    id: "SK-2026-BPK-PRP",
    type: "Sasaran Kinerja",
    status: "Disetujui",
    criteriaData: [
      {
        id: "c1",
        name: "Contoh SS Lama #1",
        strategies: [{ id: "s1", strategicGoalId: "ss-itpln-01", name: "Contoh SS Lama #1", programs: [] }],
      },
    ],
  }
  const pool = createStrategicGoalsMigrationPool({
    meta: { users_seeded_v1: true, users_seeded_v2: true },
    goals: legacySixGoals,
    appState: {
      year: "2026",
      quarter: "I",
      availableYears: ["2026"],
      periods: {
        "2026-annual": { open: true, startDate: "", deadline: "" },
        "2026-I": { open: true, startDate: "", deadline: "" },
      },
      strategicGoals: legacySixGoals,
      deletedGoalIds: {
        "ss-itpln-2026-06": "2026-01-01T00:00:00.000Z",
        "custom-removed": "2026-01-02T00:00:00.000Z",
      },
      records: [existingDoc],
      notifications: [{ id: "notif-1", title: "Existing" }],
    },
    version: 5,
    documents: [existingDoc],
    annualTargets: [{ target_key: "t1", strategic_goal_id: "ss-itpln-01" }],
    auditLogs: [{ id: "aud-1", action: "period_updated" }],
    users: [{ username: "admin", active: true }],
  })

  const migrated = await ensureOfficialStrategicGoals2026(pool)
  assert.equal(migrated, 8)
  assert.equal(pool.goals.size, 8)
  for (const oldId of ["ss-itpln-01", "ss-itpln-02", "ss-itpln-03", "ss-itpln-04", "ss-itpln-05", "ss-itpln-06"]) {
    assert.equal(pool.goals.has(oldId), false, `Legacy goal ${oldId} must be removed`)
  }
  assert.equal(pool.appStateRow.version, 6)
  assert.equal(pool.appStateRow.state_json.strategicGoals.length, 8)
  assert.deepEqual(
    pool.appStateRow.state_json.strategicGoals.map((g) => g.id),
    [...OFFICIAL_STRATEGIC_GOAL_IDS],
  )
  // Blocking tombstone for new ID cleared while unrelated tombstone preserved
  assert.equal("ss-itpln-2026-06" in pool.appStateRow.state_json.deletedGoalIds, false)
  assert.equal(
    pool.appStateRow.state_json.deletedGoalIds["custom-removed"],
    "2026-01-02T00:00:00.000Z",
  )
  // Documents, periods, notifications, audit logs, users untouched; old doc ID never collides with new ID
  assert.equal(pool.appStateRow.state_json.records.length, 1)
  assert.equal(
    pool.appStateRow.state_json.records[0].criteriaData[0].strategies[0].strategicGoalId,
    "ss-itpln-01",
  )
  assert.equal(pool.appStateRow.state_json.periods["2026-annual"].open, true)
  assert.equal(pool.appStateRow.state_json.periods["2026-I"].open, true)
  assert.equal(pool.documents.length, 1)
  assert.equal(pool.annualTargets.length, 1)
  assert.equal(pool.auditLogs.length, 1)
  assert.equal(pool.users.length, 1)

  // Repeat run is a 1-query no-op and never resurrects legacy goals
  pool.resetCounts()
  const repeat = await ensureOfficialStrategicGoals2026(pool)
  assert.equal(repeat, 0)
  assert.equal(pool.totalQueryCount, 1)
  assert.equal(pool.writeQueryCount, 0)
  assert.equal(pool.appStateRow.version, 6)
})

test("ensureOfficialStrategicGoals2026 Case 3: DB with users_seeded_v4 and legacy 4 SS + QA custom SS (QA1) upgrades to exact 8 official SS", async () => {
  const legacyWithQa = [
    { id: "ss-itpln-01", code: "SS01", name: "Contoh Lama 1", description: "", active: true },
    { id: "ss-itpln-02", code: "SS02", name: "Contoh Lama 2", description: "", active: true },
    { id: "ss-itpln-03", code: "SS03", name: "Contoh Lama 3", description: "", active: true },
    { id: "ss-itpln-04", code: "SS04", name: "Contoh Lama 4", description: "", active: true },
    { id: "qa-custom-1", code: "QA1", name: "Master Uji QA1", description: "", active: true },
  ]
  const pool = createStrategicGoalsMigrationPool({
    meta: {
      users_seeded_v1: true,
      users_seeded_v2: true,
      users_seeded_v3: true,
      users_seeded_v4: true,
    },
    goals: legacyWithQa,
    appState: {
      year: "2026",
      quarter: "I",
      strategicGoals: legacyWithQa,
      records: [],
      periods: { "2026-annual": { open: true }, "2026-I": { open: true } },
    },
    version: 8,
  })

  const migrated = await ensureOfficialStrategicGoals2026(pool)
  assert.equal(migrated, 8)
  assert.equal(pool.goals.size, 8)
  assert.equal(pool.goals.has("qa-custom-1"), false)
  assert.equal(pool.goals.has("ss-itpln-01"), false)
  assert.equal(pool.appStateRow.state_json.strategicGoals.length, 8)
  assert.equal(pool.appStateRow.version, 9)
  assert.equal(pool.meta.has(STRATEGIC_GOALS_MIGRATION_META_KEY), true)
})

test("ensureOfficialStrategicGoals2026 Case 4: DB already containing exact 8 official SS performs zero SS/state rewrites and only records meta marker", async () => {
  const pool = createStrategicGoalsMigrationPool({
    goals: structuredClone(DEFAULT_STRATEGIC_GOALS),
    appState: {
      year: "2026",
      quarter: "I",
      strategicGoals: structuredClone(DEFAULT_STRATEGIC_GOALS),
      records: [],
      periods: { "2026-annual": { open: true }, "2026-I": { open: true } },
    },
    version: 12,
  })

  const migrated = await ensureOfficialStrategicGoals2026(pool)
  assert.equal(migrated, 0)
  assert.equal(pool.goalTableWriteCount, 0)
  assert.equal(pool.appStateWriteCount, 0)
  assert.equal(pool.appStateRow.version, 12)
  assert.equal(pool.meta.has(STRATEGIC_GOALS_MIGRATION_META_KEY), true)

  pool.resetCounts()
  await ensureOfficialStrategicGoals2026(pool)
  assert.equal(pool.totalQueryCount, 1)
  assert.equal(pool.writeQueryCount, 0)
})

test("Server safeguard preserves stored alias and longTermGoal when stale browser tab omits them across delta patch, merge, and full snapshot save", async () => {
  const officialGoals = structuredClone(DEFAULT_STRATEGIC_GOALS)
  const baseState = {
    year: "2026",
    quarter: "I",
    availableYears: ["2026"],
    periods: { "2026-annual": { open: true }, "2026-I": { open: true } },
    strategicGoals: officialGoals,
    records: [],
    notifications: [],
  }

  // 1. Delta patch (applyReportingStatePatch) from stale tab omitting alias & longTermGoal
  const staleSs6Toggle = {
    id: "ss-itpln-2026-06",
    code: "SS06",
    name: officialGoals[5].name,
    description: "Good University Governance",
    active: false,
    createdAt: officialGoals[5].createdAt,
    updatedAt: "2026-12-28T07:12:05.000Z",
  }
  const patched = applyReportingStatePatch(baseState, {
    kind: "delta_v1",
    goalsUpsert: [staleSs6Toggle],
  })
  assert.equal(patched.changed, true)
  assert.equal(patched.serverAdjusted, true)
  const patchedSs6 = patched.state.strategicGoals.find(
    (g) => g.id === "ss-itpln-2026-06",
  )
  assert.equal(patchedSs6.active, false)
  assert.equal(patchedSs6.alias, "6a")
  assert.equal(patchedSs6.longTermGoal, "Good University Governance")

  // Explicit clearing from a refreshed tab (empty string present) MUST still be honored
  const explicitClear = applyReportingStatePatch(baseState, {
    kind: "delta_v1",
    goalsUpsert: [
      {
        ...officialGoals[5],
        alias: "",
        longTermGoal: "",
        updatedAt: "2026-12-28T07:13:00.000Z",
      },
    ],
  })
  const clearedSs6 = explicitClear.state.strategicGoals.find(
    (g) => g.id === "ss-itpln-2026-06",
  )
  assert.equal(clearedSs6.alias, "")
  assert.equal(clearedSs6.longTermGoal, "")

  // 2. Concurrent merge (mergeReportingStates) from stale tab with newer timestamp omitting alias & longTermGoal
  const staleSs1Toggle = {
    id: "ss-itpln-2026-01",
    code: "SS01",
    name: officialGoals[0].name,
    description: "Academic Excellence",
    active: false,
    createdAt: officialGoals[0].createdAt,
    updatedAt: "2026-12-28T07:12:05.000Z",
  }
  const merged = mergeReportingStates(baseState, {
    ...baseState,
    strategicGoals: officialGoals.map((g) =>
      g.id === "ss-itpln-2026-01" ? staleSs1Toggle : g,
    ),
  })
  const mergedSs1 = merged.strategicGoals.find((g) => g.id === "ss-itpln-2026-01")
  assert.equal(mergedSs1.active, false)
  assert.equal(mergedSs1.alias, "")
  assert.equal(mergedSs1.longTermGoal, "Academic Excellence")

  // 3. End-to-end saveReportingState (both delta patch and full snapshot) keeps alias & longTermGoal in app_state AND sipetri_strategic_goals
  const pool = createStrategicGoalsMigrationPool({
    meta: { [STRATEGIC_GOALS_MIGRATION_META_KEY]: { migrated: true } },
    goals: officialGoals,
    appState: baseState,
    version: 10,
  })
  // Extend mock pool to support INSERT INTO sipetri_app_state and DELETE/INSERT goals in saveReportingState
  const baseQuery = pool.query
  const fullPoolQuery = async (sql, params = []) => {
    const q = String(sql).replace(/\s+/g, " ").trim()
    if (q.startsWith("INSERT INTO sipetri_app_state")) {
      return baseQuery(
        "UPDATE sipetri_app_state SET state_json = $1::jsonb, version = version + 1, updated_at = NOW() WHERE id = 'primary'",
        [params[0]],
      ).then(() => ({
        rows: [{ updated_at: new Date(), version: pool.appStateRow.version }],
        rowCount: 1,
      }))
    }
    if (
      q.startsWith("DELETE FROM sipetri_annual_targets") ||
      q.startsWith("DELETE FROM sipetri_documents") ||
      q.startsWith("INSERT INTO sipetri_documents")
    ) {
      return { rows: [], rowCount: 0 }
    }
    return baseQuery(sql, params)
  }
  const savePool = {
    query: fullPoolQuery,
    connect: async () => ({ query: fullPoolQuery, release: () => {} }),
  }

  // 3A. Delta patch save from stale tab toggling SS06 without alias/longTermGoal
  const deltaSave = await saveReportingState(savePool, null, 10, undefined, {
    actorRole: "admin",
    patch: {
      kind: "delta_v1",
      goalsUpsert: [staleSs6Toggle],
    },
  })
  assert.equal(deltaSave.serverAdjusted, true)
  assert.equal(pool.goals.get("ss-itpln-2026-06").payload.alias, "6a")
  assert.equal(
    pool.goals.get("ss-itpln-2026-06").payload.longTermGoal,
    "Good University Governance",
  )

  // 3B. Full snapshot save from stale tab toggling SS01 without alias/longTermGoal
  const fullSnapshotSave = await saveReportingState(
    savePool,
    {
      ...pool.appStateRow.state_json,
      strategicGoals: pool.appStateRow.state_json.strategicGoals.map((g) =>
        g.id === "ss-itpln-2026-01" ? staleSs1Toggle : g,
      ),
    },
    deltaSave.version,
    undefined,
    { actorRole: "admin" },
  )
  assert.equal(fullSnapshotSave.serverAdjusted, true)
  const storedSs1InState = pool.appStateRow.state_json.strategicGoals.find(
    (g) => g.id === "ss-itpln-2026-01",
  )
  assert.equal(storedSs1InState.alias, "")
  assert.equal(storedSs1InState.longTermGoal, "Academic Excellence")
  assert.equal(pool.goals.get("ss-itpln-2026-01").payload.alias, "")
  assert.equal(
    pool.goals.get("ss-itpln-2026-01").payload.longTermGoal,
    "Academic Excellence",
  )
})

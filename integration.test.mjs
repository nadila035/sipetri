import test from "node:test"
import assert from "node:assert/strict"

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

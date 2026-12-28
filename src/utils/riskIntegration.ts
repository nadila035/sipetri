import type { HistoryRecord, MasterStrategicGoal } from "../types/index.ts"
import { extractAnnualSourcesFromRecord } from "./annualSources.ts"
import { resolveOrganization } from "./organizations.ts"
import {
  formatStrategicGoalCode,
  formatStrategicGoalCodeDisplay,
  normalizeStrategicGoalAlias,
} from "./strategicGoals.ts"

export type RiskIntegrationScope = "approved_only" | "non_draft"

export type RiskIntegrationEventType =
  | "strategic_goals.updated"
  | "sasaran_kinerja.updated"
  | "integration.snapshot"
  | "integration.test"

export type RiskIntegrationSettings = {
  enabled: boolean
  exposeStrategicGoals: boolean
  exposeSasaranKinerja: boolean
  sasaranKinerjaScope: RiskIntegrationScope
  activeGoalsOnly: boolean
  requireApiKey: boolean
  hasApiKey: boolean
  hasEnvApiKey: boolean
  apiKeyPrefix: string
  apiKeyRotatedAt: string | null
  webhookEnabled: boolean
  webhookUrl: string
  hasWebhookSecret: boolean
  webhookSecretRotatedAt: string | null
  allowedOrigins: string[]
  updatedAt: string | null
  updatedBy: string
}

export type RiskIntegrationSettingsPatch = {
  enabled?: boolean
  exposeStrategicGoals?: boolean
  exposeSasaranKinerja?: boolean
  sasaranKinerjaScope?: RiskIntegrationScope
  activeGoalsOnly?: boolean
  requireApiKey?: boolean
  webhookEnabled?: boolean
  webhookUrl?: string
  allowedOrigins?: string[]
}

export type RiskWebhookDeliveryLog = {
  id: string
  eventType: RiskIntegrationEventType
  webhookUrl: string
  statusCode: number | null
  ok: boolean
  durationMs: number
  errorMessage: string
  version: number
  sentAt: string
}

export type IntegrationStrategicGoalDto = {
  id: string
  kode: string
  alias: string
  kodeLengkap: string
  nama: string
  sasaranJangkaPanjang: string
  sasaranJangkaMenengah: string
  deskripsi: string
  aktif: boolean
  updatedAt: string
}

export type IntegrationSasaranKinerjaDto = {
  id: string
  recordId: string
  tahun: string
  unit: {
    kodeUnit: string
    kodeResmi: string
    namaUnit: string
    unitInduk: string
    bidang: string
    tingkat: number
    kategoriUnit: string
    isPimpinan: boolean
  }
  pengisi: string
  statusDokumen: string
  statusLabel: string
  sudahDisetujuiAdmin: boolean
  sasaranStrategis: {
    id: string
    kode: string
    alias: string
    nama: string
    sasaranJangkaPanjang: string
  }
  programKerja: {
    id: string
    nama: string
  }
  sasaranKinerja: {
    id: string
    uraian: string
    bulanMulai: string
    bulanSelesai: string
    keterangan: string
  }
  waktuInput: string
  updatedAt: string
}

export const DEFAULT_RISK_INTEGRATION_SETTINGS: RiskIntegrationSettings = {
  enabled: true,
  exposeStrategicGoals: true,
  exposeSasaranKinerja: true,
  sasaranKinerjaScope: "approved_only",
  activeGoalsOnly: true,
  requireApiKey: true,
  hasApiKey: false,
  hasEnvApiKey: false,
  apiKeyPrefix: "",
  apiKeyRotatedAt: null,
  webhookEnabled: false,
  webhookUrl: "",
  hasWebhookSecret: false,
  webhookSecretRotatedAt: null,
  allowedOrigins: [],
  updatedAt: null,
  updatedBy: "Sistem",
}

export function validateWebhookUrl(raw: string): {
  ok: boolean
  normalized: string
  error?: string
} {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: true, normalized: "" }
  }
  try {
    const parsed = new URL(trimmed)
    const protocol = parsed.protocol.toLowerCase()
    const host = parsed.hostname.toLowerCase()
    const isLocalHost =
      host === "localhost" || host === "127.0.0.1" || host === "::1"
    if (protocol === "https:") {
      return { ok: true, normalized: parsed.toString() }
    }
    if (protocol === "http:" && isLocalHost) {
      return { ok: true, normalized: parsed.toString() }
    }
    return {
      ok: false,
      normalized: trimmed,
      error:
        "URL webhook wajib menggunakan https:// (atau http://localhost untuk uji coba lokal).",
    }
  } catch {
    return {
      ok: false,
      normalized: trimmed,
      error: "Format URL webhook tidak valid. Contoh: https://manrisk.itpln.ac.id/api/webhooks/sipetri",
    }
  }
}

export function normalizeAllowedOrigins(input: string[] | string): string[] {
  const parts = Array.isArray(input) ? input : input.split(/[\n,]+/)
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of parts) {
    const trimmed = raw.trim().replace(/\/+$/, "")
    if (!trimmed) continue
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue
      const origin = parsed.origin
      if (!seen.has(origin)) {
        seen.add(origin)
        out.push(origin)
      }
    } catch {
      // Abaikan entri yang bukan URL origin valid.
    }
  }
  return out
}

export function buildIntegrationEndpointUrls(baseOrigin: string) {
  const clean = baseOrigin.trim().replace(/\/+$/, "")
  return {
    strategicGoals: `${clean}/api/v1/integration/strategic-goals`,
    sasaranKinerja: `${clean}/api/v1/integration/sasaran-kinerja`,
    snapshot: `${clean}/api/v1/integration/snapshot`,
    realtimeStream: `${clean}/api/v1/integration/stream`,
  }
}

export function formatIntegrationStatusLabel(status: string): string {
  if (status === "Disetujui") return "Sudah Dilaporkan"
  if (status === "Menunggu") return "Menunggu Verifikasi"
  if (status === "Revisi") return "Perlu Revisi"
  return status
}

export function buildLocalStrategicGoalsPayload(
  goals: MasterStrategicGoal[],
  onlyActive = true,
): IntegrationStrategicGoalDto[] {
  return [...goals]
    .filter((goal) => (!onlyActive ? true : goal.active !== false))
    .sort(
      (a, b) =>
        a.code.localeCompare(b.code, "id") || a.name.localeCompare(b.name, "id"),
    )
    .map((goal) => {
      const code = formatStrategicGoalCode(goal.code)
      const alias = normalizeStrategicGoalAlias(goal.alias)
      const longTermGoal =
        (goal.longTermGoal ?? "").trim() || (goal.description ?? "").trim()
      return {
        id: goal.id,
        kode: code,
        alias,
        kodeLengkap: formatStrategicGoalCodeDisplay({ code, alias }),
        nama: goal.name,
        sasaranJangkaPanjang: longTermGoal,
        sasaranJangkaMenengah: goal.name,
        deskripsi: (goal.description ?? "").trim() || longTermGoal,
        aktif: goal.active !== false,
        updatedAt: goal.updatedAt || goal.createdAt || new Date().toISOString(),
      }
    })
}

export function buildLocalSasaranKinerjaPayload(
  records: HistoryRecord[],
  goals: MasterStrategicGoal[],
  options?: {
    year?: string
    unit?: string
    role?: "pimpinan" | "unit"
    scope?: RiskIntegrationScope
    fallbackYear?: string
  },
): IntegrationSasaranKinerjaDto[] {
  const scope = options?.scope ?? "approved_only"
  const fallbackYear = options?.fallbackYear ?? "2026"
  const goalById = new Map<string, MasterStrategicGoal>()
  const goalByName = new Map<string, MasterStrategicGoal>()
  for (const g of goals) {
    goalById.set(g.id, g)
    goalByName.set(g.name.trim().toLowerCase(), g)
  }

  const rows: IntegrationSasaranKinerjaDto[] = []
  const seenKeys = new Set<string>()
  const unitFilter = options?.unit?.trim().toLowerCase()

  for (const record of records) {
    if (record.type !== "Sasaran Kinerja") continue
    if (scope === "approved_only" && record.status !== "Disetujui") continue
    if (scope === "non_draft" && record.status === "Draf") continue

    const yearMatch = (record.period || "").match(/\b(\d{4})\b/)
    const docYear = yearMatch ? yearMatch[1] : fallbackYear
    if (options?.year && docYear !== options.year) continue

    const org = resolveOrganization(record)
    const unitCode = org?.subUnit ?? record.subUnit ?? record.unit
    const unitName = org?.name ?? unitCode
    const officialCode = org?.officialCode ?? ""
    const parentUnit = org?.parentUnit ?? record.parentUnit ?? unitCode
    const bidangId = org?.bidangId ?? parentUnit
    const tier = org?.tier ?? 3
    const tierLabel = org?.tierLabel ?? "Unit Kerja"
    const isLeader = org?.isLeader ?? false

    if (options?.role === "pimpinan" && !isLeader) continue
    if (options?.role === "unit" && isLeader) continue
    if (
      unitFilter &&
      unitCode.toLowerCase() !== unitFilter &&
      officialCode.toLowerCase() !== unitFilter &&
      unitName.toLowerCase() !== unitFilter &&
      parentUnit.toLowerCase() !== unitFilter
    ) {
      continue
    }

    const extracted = extractAnnualSourcesFromRecord(record, docYear, unitCode)
    extracted.forEach((item, index) => {
      const strategicGoalName = (item.strategicGoal ?? "").trim()
      if (!strategicGoalName && !item.program.trim() && !item.target.trim()) {
        return
      }
      const matchedGoal =
        (item.strategicGoalId ? goalById.get(item.strategicGoalId) : undefined) ??
        goalByName.get(strategicGoalName.toLowerCase())

      const baseKey = `${record.id}:${item.criteriaId || "c"}:${item.strategyId || "s"}:${item.programId || "p"}:${item.targetId || index}`
      const targetKey = seenKeys.has(baseKey) ? `${baseKey}#${index}` : baseKey
      seenKeys.add(targetKey)

      rows.push({
        id: targetKey,
        recordId: record.id,
        tahun: docYear,
        unit: {
          kodeUnit: unitCode,
          kodeResmi: officialCode,
          namaUnit: unitName,
          unitInduk: parentUnit,
          bidang: bidangId,
          tingkat: tier,
          kategoriUnit: tierLabel,
          isPimpinan: isLeader,
        },
        pengisi: record.author ?? "",
        statusDokumen: record.status,
        statusLabel: formatIntegrationStatusLabel(record.status),
        sudahDisetujuiAdmin: record.status === "Disetujui",
        sasaranStrategis: {
          id: matchedGoal?.id ?? item.strategicGoalId ?? "",
          kode: matchedGoal?.code ?? "",
          alias: matchedGoal ? normalizeStrategicGoalAlias(matchedGoal.alias) : "",
          nama: strategicGoalName,
          sasaranJangkaPanjang: matchedGoal
            ? (matchedGoal.longTermGoal ?? "").trim() ||
              (matchedGoal.description ?? "").trim()
            : "",
        },
        programKerja: {
          id: item.programId,
          nama: item.program,
        },
        sasaranKinerja: {
          id: item.targetId,
          uraian: item.target,
          bulanMulai: item.monthStart,
          bulanSelesai: item.monthEnd,
          keterangan: item.notes,
        },
        waktuInput: item.capturedAt,
        updatedAt: record.updatedAt || new Date().toISOString(),
      })
    })
  }

  return rows.sort(
    (a, b) =>
      b.tahun.localeCompare(a.tahun) ||
      a.unit.tingkat - b.unit.tingkat ||
      a.unit.kodeResmi.localeCompare(b.unit.kodeResmi) ||
      a.unit.kodeUnit.localeCompare(b.unit.kodeUnit) ||
      a.sasaranStrategis.kode.localeCompare(b.sasaranStrategis.kode),
  )
}

export function buildIntegrationSnippets(
  baseOrigin: string,
  apiKeyDisplay: string,
  year = "2026",
) {
  const urls = buildIntegrationEndpointUrls(baseOrigin)
  const key = apiKeyDisplay || "ISI_API_KEY_DARI_ADMIN_SIPETRI"

  const curl = `# 1. Tarik Master Sasaran Strategis
curl -sS "${urls.strategicGoals}" \\
  -H "X-API-Key: ${key}" \\
  -H "Accept: application/json"

# 2. Tarik Sasaran Kinerja Tahun ${year}
curl -sS "${urls.sasaranKinerja}?year=${year}" \\
  -H "X-API-Key: ${key}" \\
  -H "Accept: application/json"

# 3. Tarik Gabungan 2 Dataset Sekaligus (Snapshot)
curl -sS "${urls.snapshot}?year=${year}" \\
  -H "X-API-Key: ${key}" \\
  -H "Accept: application/json"

# 4. Dengarkan Perubahan Realtime (Server-Sent Events / SSE)
curl -N "${urls.realtimeStream}" \\
  -H "X-API-Key: ${key}"`

  const javascript = `const API_BASE = "${baseOrigin.replace(/\/+$/, "")}"
const API_KEY = "${key}"

// 1. Tarik data awal (Sasaran Strategis + Sasaran Kinerja)
async function syncFromSipetri(year = "${year}") {
  const res = await fetch(\`\${API_BASE}/api/v1/integration/snapshot?year=\${year}\`, {
    headers: { "X-API-Key": API_KEY, Accept: "application/json" },
    cache: "no-store",
  })
  if (!res.ok) throw new Error(\`SIPETRI HTTP \${res.status}\`)
  return res.json()
}

// 2. Langganan realtime SSE (langsung terpicu saat Admin mengubah data)
const stream = new EventSource(
  \`\${API_BASE}/api/v1/integration/stream?api_key=\${encodeURIComponent(API_KEY)}\`,
)
stream.addEventListener("strategic_goals.updated", () => syncFromSipetri())
stream.addEventListener("sasaran_kinerja.updated", () => syncFromSipetri())`

  const php = `<?php
// Contoh penarikan di Laravel / PHP (Backend Manajemen Risiko)
$baseUrl = "${baseOrigin.replace(/\/+$/, "")}";
$apiKey  = env("SIPETRI_API_KEY", "${key}");

$response = Http::withHeaders([
    "X-API-Key" => $apiKey,
    "Accept"    => "application/json",
])->timeout(10)->get("$baseUrl/api/v1/integration/snapshot", [
    "year" => "${year}",
]);

$payload = $response->throw()->json();
$sasaranStrategis = $payload["datasets"]["sasaranStrategis"]["data"] ?? [];
$sasaranKinerja   = $payload["datasets"]["sasaranKinerja"]["data"] ?? [];

// Verifikasi Webhook Push (HMAC-SHA256)
$timestamp = $request->header("X-SIPETRI-Timestamp");
$signature = $request->header("X-SIPETRI-Signature");
$expected  = "sha256=" . hash_hmac("sha256", $timestamp . "." . $request->getContent(), env("SIPETRI_WEBHOOK_SECRET"));
abort_unless(hash_equals($expected, (string) $signature), 401);`

  const python = `import hmac, hashlib, requests

API_BASE = "${baseOrigin.replace(/\/+$/, "")}"
API_KEY = "${key}"

resp = requests.get(
    f"{API_BASE}/api/v1/integration/snapshot",
    params={"year": "${year}"},
    headers={"X-API-Key": API_KEY, "Accept": "application/json"},
    timeout=10,
)
resp.raise_for_status()
payload = resp.json()
sasaran_strategis = payload["datasets"].get("sasaranStrategis", {}).get("data", [])
sasaran_kinerja = payload["datasets"].get("sasaranKinerja", {}).get("data", [])`

  return { curl, javascript, php, python }
}

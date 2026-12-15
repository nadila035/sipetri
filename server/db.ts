import pg from "pg"
import type {
  HistoryRecord,
  MasterStrategicGoal,
} from "../src/types/index.ts"
import { extractAnnualSourcesFromRecord } from "../src/utils/annualSources.ts"
import {
  reportingUnits,
  resolveOrganization,
} from "../src/utils/organizations.ts"
import { UNIT_ACCOUNTS, resolveAccountPreview } from "../src/utils/auth.ts"
import { DEFAULT_STRATEGIC_GOALS } from "../src/utils/strategicGoals.ts"
import { hashPassword, verifyPassword } from "./auth.ts"
import {
  computeDatasetFingerprint,
  generateIntegrationApiKey,
  generateWebhookSecret,
} from "./integration.ts"
import { mergeReportingStates } from "./stateMerge.ts"
import type { ServerConfig } from "./config.ts"
import {
  DEFAULT_RISK_INTEGRATION_SETTINGS,
  normalizeAllowedOrigins,
  validateWebhookUrl,
  type RiskIntegrationEventType,
  type RiskIntegrationScope,
  type RiskIntegrationSettings,
  type RiskIntegrationSettingsPatch,
  type RiskWebhookDeliveryLog,
} from "../src/utils/riskIntegration.ts"

const { Pool, Client } = pg

export type PersistedReportingState = {
  year: string
  quarter: string
  availableYears?: string[]
  strategicGoals?: MasterStrategicGoal[]
  records?: HistoryRecord[]
  [key: string]: unknown
}

const SAFE_DB_IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/

export async function ensureDatabaseExists(config: ServerConfig): Promise<void> {
  // Managed cloud PostgreSQL (Neon, Supabase, Vercel Postgres) does not allow
  // connecting to the system "postgres" database or running CREATE DATABASE.
  if (config.db.connectionString) {
    return
  }

  const dbName = config.db.database
  if (!SAFE_DB_IDENTIFIER.test(dbName)) {
    throw new Error(
      `Nama database "${dbName}" tidak valid. Gunakan huruf, angka, dan underscore saja.`,
    )
  }

  const adminClient = new Client({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: "postgres",
    ssl: config.db.ssl ? { rejectUnauthorized: false } : false,
    connectionTimeoutMillis: config.db.connectionTimeoutMs,
  })

  await adminClient.connect()
  try {
    const check = await adminClient.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [dbName],
    )
    if (check.rowCount === 0) {
      await adminClient.query(`CREATE DATABASE "${dbName}"`)
    }
  } finally {
    await adminClient.end()
  }
}

export function createDbPool(config: ServerConfig): pg.Pool {
  const sslOption = config.db.ssl ? { rejectUnauthorized: false } : false
  if (config.db.connectionString) {
    return new Pool({
      connectionString: config.db.connectionString,
      ssl: sslOption,
      max: config.db.maxPoolSize,
      idleTimeoutMillis: config.db.idleTimeoutMs,
      connectionTimeoutMillis: config.db.connectionTimeoutMs,
      allowExitOnIdle: config.runtime.isServerless,
    })
  }

  return new Pool({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    ssl: sslOption,
    max: config.db.maxPoolSize,
    idleTimeoutMillis: config.db.idleTimeoutMs,
    connectionTimeoutMillis: config.db.connectionTimeoutMs,
    allowExitOnIdle: config.runtime.isServerless,
  })
}

export async function initSchema(pool: pg.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sipetri_app_state (
      id TEXT PRIMARY KEY,
      state_json JSONB NOT NULL,
      version BIGINT NOT NULL DEFAULT 1,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE sipetri_app_state
      ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1;

    CREATE TABLE IF NOT EXISTS sipetri_users (
      username TEXT PRIMARY KEY,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      display_name TEXT NOT NULL,
      sub_unit TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sipetri_strategic_goals (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sipetri_documents (
      id TEXT PRIMARY KEY,
      doc_type TEXT NOT NULL,
      year TEXT NOT NULL,
      period TEXT NOT NULL,
      unit TEXT NOT NULL,
      parent_unit TEXT NOT NULL DEFAULT '',
      sub_unit TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      progress NUMERIC(6, 2) NOT NULL DEFAULT 0,
      sent_at TEXT NOT NULL DEFAULT '',
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_sipetri_documents_year_type
      ON sipetri_documents (year, doc_type, status);

    CREATE TABLE IF NOT EXISTS sipetri_annual_targets (
      target_key TEXT PRIMARY KEY,
      record_id TEXT NOT NULL,
      year TEXT NOT NULL,
      unit_code TEXT NOT NULL,
      unit_name TEXT NOT NULL,
      official_unit_code TEXT NOT NULL DEFAULT '',
      parent_unit TEXT NOT NULL DEFAULT '',
      bidang_id TEXT NOT NULL DEFAULT '',
      tier SMALLINT NOT NULL DEFAULT 3,
      tier_label TEXT NOT NULL DEFAULT 'Unit Kerja',
      is_leader BOOLEAN NOT NULL DEFAULT FALSE,
      author TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      strategic_goal_id TEXT NOT NULL DEFAULT '',
      strategic_goal_code TEXT NOT NULL DEFAULT '',
      strategic_goal TEXT NOT NULL,
      program_id TEXT NOT NULL DEFAULT '',
      program_kerja TEXT NOT NULL,
      target_id TEXT NOT NULL DEFAULT '',
      sasaran_kinerja TEXT NOT NULL,
      month_start TEXT NOT NULL DEFAULT '',
      month_end TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      captured_at TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE sipetri_annual_targets
      ADD COLUMN IF NOT EXISTS bidang_id TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS tier SMALLINT NOT NULL DEFAULT 3,
      ADD COLUMN IF NOT EXISTS tier_label TEXT NOT NULL DEFAULT 'Unit Kerja',
      ADD COLUMN IF NOT EXISTS is_leader BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS author TEXT NOT NULL DEFAULT '';

    CREATE INDEX IF NOT EXISTS idx_sipetri_annual_targets_year_unit
      ON sipetri_annual_targets (year, unit_code, status);

    CREATE INDEX IF NOT EXISTS idx_sipetri_annual_targets_role
      ON sipetri_annual_targets (year, is_leader, status);

    CREATE TABLE IF NOT EXISTS sipetri_integration_settings (
      id TEXT PRIMARY KEY,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      expose_strategic_goals BOOLEAN NOT NULL DEFAULT TRUE,
      expose_sasaran_kinerja BOOLEAN NOT NULL DEFAULT TRUE,
      sasaran_kinerja_scope TEXT NOT NULL DEFAULT 'approved_only',
      active_goals_only BOOLEAN NOT NULL DEFAULT TRUE,
      require_api_key BOOLEAN NOT NULL DEFAULT TRUE,
      api_key_hash TEXT NOT NULL DEFAULT '',
      api_key_prefix TEXT NOT NULL DEFAULT '',
      api_key_rotated_at TIMESTAMPTZ,
      webhook_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      webhook_url TEXT NOT NULL DEFAULT '',
      webhook_secret TEXT NOT NULL DEFAULT '',
      webhook_secret_rotated_at TIMESTAMPTZ,
      allowed_origins JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_by TEXT NOT NULL DEFAULT 'Sistem',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sipetri_webhook_deliveries (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      webhook_url TEXT NOT NULL,
      status_code INTEGER,
      ok BOOLEAN NOT NULL DEFAULT FALSE,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      error_message TEXT NOT NULL DEFAULT '',
      version BIGINT NOT NULL DEFAULT 0,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_sipetri_webhook_deliveries_sent_at
      ON sipetri_webhook_deliveries (sent_at DESC);
  `)
}

function extractRecordYear(period: string, fallbackYear: string): string {
  const match = period.match(/\b(\d{4})\b/)
  return match ? match[1] : fallbackYear
}

export async function seedDefaultUsers(
  pool: pg.Pool,
  config: ServerConfig,
): Promise<void> {
  const adminHash = hashPassword(config.auth.adminPassword)
  const unitHash = hashPassword(config.auth.defaultUserPassword)

  const seedAccounts: Array<{
    username: string
    passwordHash: string
    role: string
    displayName: string
    subUnit: string
  }> = [
    {
      username: "admin",
      passwordHash: adminHash,
      role: "admin",
      displayName: "Admin",
      subUnit: "",
    },
    {
      username: "renbang",
      passwordHash: adminHash,
      role: "admin",
      displayName: "Admin Renbang",
      subUnit: "",
    },
    ...UNIT_ACCOUNTS.map((acc) => ({
      username: acc.username,
      passwordHash: unitHash,
      role: acc.role,
      displayName: acc.displayName,
      subUnit: acc.subUnit,
    })),
  ]

  for (const user of seedAccounts) {
    await pool.query(
      `
      INSERT INTO sipetri_users (username, password_hash, role, display_name, sub_unit, active, updated_at)
      VALUES ($1, $2, $3, $4, $5, TRUE, NOW())
      ON CONFLICT (username) DO NOTHING
      `,
      [
        user.username,
        user.passwordHash,
        user.role,
        user.displayName,
        user.subUnit,
      ],
    )
  }
}

export async function seedDefaultStrategicGoalsIfEmpty(
  pool: pg.Pool,
): Promise<number> {
  const [stateCheck, goalsCheck] = await Promise.all([
    pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM sipetri_app_state WHERE id = 'primary'",
    ),
    pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM sipetri_strategic_goals",
    ),
  ])
  const hasState = Number(stateCheck.rows[0]?.count ?? 0) > 0
  const hasGoals = Number(goalsCheck.rows[0]?.count ?? 0) > 0
  if (hasState || hasGoals) {
    return 0
  }

  for (const goal of DEFAULT_STRATEGIC_GOALS) {
    await pool.query(
      `
      INSERT INTO sipetri_strategic_goals (id, code, name, description, active, payload, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())
      ON CONFLICT (id) DO NOTHING
      `,
      [
        goal.id,
        goal.code,
        goal.name,
        goal.description ?? "",
        goal.active !== false,
        JSON.stringify(goal),
      ],
    )
  }
  return DEFAULT_STRATEGIC_GOALS.length
}

export async function verifyStoredUserCredentials(
  pool: pg.Pool,
  rawUsername: string,
  password: string,
): Promise<{ ok: true; username: string } | { ok: false; error: string }> {
  const resolved = resolveAccountPreview(rawUsername)
  if (!resolved) {
    return { ok: false, error: "Username atau kata sandi tidak valid." }
  }

  const dbRes = await pool.query<{
    username: string
    password_hash: string
    active: boolean
  }>(
    "SELECT username, password_hash, active FROM sipetri_users WHERE username = $1",
    [resolved.username],
  )
  const row = dbRes.rows[0]
  if (!row || !row.active) {
    return { ok: false, error: "Akun tidak ditemukan atau dinonaktifkan." }
  }
  if (!verifyPassword(password, row.password_hash)) {
    return { ok: false, error: "Username atau kata sandi tidak valid." }
  }
  return { ok: true, username: row.username }
}

export async function loadReportingState(pool: pg.Pool): Promise<{
  state: PersistedReportingState | null
  version: number
  updatedAt: string | null
}> {
  const result = await pool.query<{
    state_json: PersistedReportingState
    version: string | number
    updated_at: Date
  }>(
    "SELECT state_json, version, updated_at FROM sipetri_app_state WHERE id = 'primary'",
  )

  if (result.rowCount === 0) {
    return { state: null, version: 0, updatedAt: null }
  }
  const row = result.rows[0]
  return {
    state: row.state_json,
    version: Number(row.version ?? 1),
    updatedAt: row.updated_at.toISOString(),
  }
}

export async function saveReportingState(
  pool: pg.Pool,
  incomingState: PersistedReportingState,
  baseVersion?: number | null,
): Promise<{
  updatedAt: string
  version: number
  merged: boolean
  state: PersistedReportingState
  syncedTargets: number
  syncedDocuments: number
  strategicGoalsChanged: boolean
  sasaranKinerjaChanged: boolean
}> {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    const lockedRes = await client.query<{
      state_json: PersistedReportingState
      version: string | number
    }>(
      "SELECT state_json, version FROM sipetri_app_state WHERE id = 'primary' FOR UPDATE",
    )

    const existingRow = lockedRes.rows[0]
    const prevGoalsRes = await client.query<{
      id: string
      code: string
      name: string
      description: string
      active: boolean
    }>(
      "SELECT id, code, name, description, active FROM sipetri_strategic_goals ORDER BY id ASC",
    )
    const prevTargetsRes = await client.query<{
      target_key: string
      record_id: string
      year: string
      unit_code: string
      status: string
      strategic_goal_id: string
      strategic_goal_code: string
      strategic_goal: string
      program_kerja: string
      sasaran_kinerja: string
      month_start: string
      month_end: string
      notes: string
    }>(
      `SELECT target_key, record_id, year, unit_code, status, strategic_goal_id,
              strategic_goal_code, strategic_goal, program_kerja, sasaran_kinerja,
              month_start, month_end, notes
       FROM sipetri_annual_targets
       ORDER BY target_key ASC`,
    )
    const prevGoalsFp = computeDatasetFingerprint(prevGoalsRes.rows)
    const prevTargetsFp = computeDatasetFingerprint(prevTargetsRes.rows)
    const currentVersion = existingRow ? Number(existingRow.version ?? 1) : 0
    const isStaleWrite =
      Boolean(existingRow) &&
      typeof baseVersion === "number" &&
      Number.isFinite(baseVersion) &&
      baseVersion < currentVersion

    const state = isStaleWrite
      ? mergeReportingStates(existingRow.state_json, incomingState)
      : incomingState
    const nextVersion = currentVersion + 1

    const stateRes = await client.query<{
      updated_at: Date
      version: string | number
    }>(
      `
      INSERT INTO sipetri_app_state (id, state_json, version, updated_at)
      VALUES ('primary', $1::jsonb, $2, NOW())
      ON CONFLICT (id)
      DO UPDATE SET state_json = EXCLUDED.state_json, version = EXCLUDED.version, updated_at = NOW()
      RETURNING updated_at, version
      `,
      [JSON.stringify(state), nextVersion],
    )

    const goals = Array.isArray(state.strategicGoals) ? state.strategicGoals : []
    const goalById = new Map<string, MasterStrategicGoal>()
    const goalByName = new Map<string, MasterStrategicGoal>()
    for (const goal of goals) {
      goalById.set(goal.id, goal)
      goalByName.set(goal.name.trim().toLowerCase(), goal)
    }

    if (goals.length === 0) {
      await client.query("DELETE FROM sipetri_strategic_goals")
    } else {
      await client.query(
        "DELETE FROM sipetri_strategic_goals WHERE NOT (id = ANY($1::text[]))",
        [goals.map((g) => g.id)],
      )
      for (const goal of goals) {
        await client.query(
          `
          INSERT INTO sipetri_strategic_goals (id, code, name, description, active, payload, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())
          ON CONFLICT (id) DO UPDATE SET
            code = EXCLUDED.code,
            name = EXCLUDED.name,
            description = EXCLUDED.description,
            active = EXCLUDED.active,
            payload = EXCLUDED.payload,
            updated_at = NOW()
          `,
          [
            goal.id,
            goal.code,
            goal.name,
            goal.description ?? "",
            goal.active !== false,
            JSON.stringify(goal),
          ],
        )
      }
    }

    const records = Array.isArray(state.records) ? state.records : []
    const fallbackYear = typeof state.year === "string" ? state.year : "2026"

    if (records.length === 0) {
      await client.query("DELETE FROM sipetri_documents")
    } else {
      await client.query(
        "DELETE FROM sipetri_documents WHERE NOT (id = ANY($1::text[]))",
        [records.map((r) => r.id)],
      )
      for (const record of records) {
        const org = resolveOrganization(record)
        const docYear = extractRecordYear(record.period || "", fallbackYear)
        const numericProgress = Number.isFinite(Number(record.progress))
          ? Number(record.progress)
          : 0

        await client.query(
          `
          INSERT INTO sipetri_documents (
            id, doc_type, year, period, unit, parent_unit, sub_unit,
            status, progress, sent_at, payload, updated_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, NOW())
          ON CONFLICT (id) DO UPDATE SET
            doc_type = EXCLUDED.doc_type,
            year = EXCLUDED.year,
            period = EXCLUDED.period,
            unit = EXCLUDED.unit,
            parent_unit = EXCLUDED.parent_unit,
            sub_unit = EXCLUDED.sub_unit,
            status = EXCLUDED.status,
            progress = EXCLUDED.progress,
            sent_at = EXCLUDED.sent_at,
            payload = EXCLUDED.payload,
            updated_at = NOW()
          `,
          [
            record.id,
            record.type,
            docYear,
            record.period,
            record.unit,
            org?.parentUnit ?? record.parentUnit ?? "",
            org?.subUnit ?? record.subUnit ?? record.unit,
            record.status,
            numericProgress,
            record.sentAt ?? "",
            JSON.stringify(record),
          ],
        )
      }
    }

    const annualRecords = records.filter((r) => r.type === "Sasaran Kinerja")
    const seenTargetKeys = new Set<string>()
    const targetRows: {
      targetKey: string
      recordId: string
      year: string
      unitCode: string
      unitName: string
      officialUnitCode: string
      parentUnit: string
      bidangId: string
      tier: number
      tierLabel: string
      isLeader: boolean
      author: string
      status: string
      strategicGoalId: string
      strategicGoalCode: string
      strategicGoal: string
      programId: string
      programKerja: string
      targetId: string
      sasaranKinerja: string
      monthStart: string
      monthEnd: string
      notes: string
      capturedAt: string
    }[] = []

    for (const record of annualRecords) {
      const org = resolveOrganization(record)
      const docYear = extractRecordYear(record.period || "", fallbackYear)
      const unitCode = org?.subUnit ?? record.subUnit ?? record.unit
      const unitName = org?.name ?? unitCode
      const officialUnitCode = org?.officialCode ?? ""
      const parentUnit = org?.parentUnit ?? record.parentUnit ?? unitCode
      const bidangId = org?.bidangId ?? parentUnit
      const tier = org?.tier ?? 3
      const tierLabel = org?.tierLabel ?? "Unit Kerja"
      const isLeader = org?.isLeader ?? false
      const author = record.author ?? ""

      const extracted = extractAnnualSourcesFromRecord(record, docYear, unitCode)
      extracted.forEach((item, index) => {
        const strategicGoalName = (item.strategicGoal ?? "").trim()
        if (
          !strategicGoalName &&
          !item.program.trim() &&
          !item.target.trim()
        ) {
          return
        }
        const matchedGoal =
          (item.strategicGoalId ? goalById.get(item.strategicGoalId) : undefined) ??
          goalByName.get(strategicGoalName.toLowerCase())

        const baseKey = `${record.id}:${item.criteriaId || "c"}:${item.strategyId || "s"}:${item.programId || "p"}:${item.targetId || index}`
        const targetKey = seenTargetKeys.has(baseKey)
          ? `${baseKey}#${index}`
          : baseKey
        seenTargetKeys.add(targetKey)

        targetRows.push({
          targetKey,
          recordId: record.id,
          year: docYear,
          unitCode,
          unitName,
          officialUnitCode,
          parentUnit,
          bidangId,
          tier,
          tierLabel,
          isLeader,
          author,
          status: record.status,
          strategicGoalId: matchedGoal?.id ?? item.strategicGoalId ?? "",
          strategicGoalCode: matchedGoal?.code ?? "",
          strategicGoal: strategicGoalName,
          programId: item.programId,
          programKerja: item.program,
          targetId: item.targetId,
          sasaranKinerja: item.target,
          monthStart: item.monthStart,
          monthEnd: item.monthEnd,
          notes: item.notes,
          capturedAt: item.capturedAt,
        })
      })
    }

    if (targetRows.length === 0) {
      await client.query("DELETE FROM sipetri_annual_targets")
    } else {
      await client.query(
        "DELETE FROM sipetri_annual_targets WHERE NOT (target_key = ANY($1::text[]))",
        [targetRows.map((row) => row.targetKey)],
      )
      for (const row of targetRows) {
        await client.query(
          `
          INSERT INTO sipetri_annual_targets (
            target_key, record_id, year, unit_code, unit_name, official_unit_code,
            parent_unit, bidang_id, tier, tier_label, is_leader, author,
            status, strategic_goal_id, strategic_goal_code, strategic_goal,
            program_id, program_kerja, target_id, sasaran_kinerja,
            month_start, month_end, notes, captured_at, updated_at
          )
          VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11, $12,
            $13, $14, $15, $16,
            $17, $18, $19, $20,
            $21, $22, $23, $24, NOW()
          )
          ON CONFLICT (target_key) DO UPDATE SET
            record_id = EXCLUDED.record_id,
            year = EXCLUDED.year,
            unit_code = EXCLUDED.unit_code,
            unit_name = EXCLUDED.unit_name,
            official_unit_code = EXCLUDED.official_unit_code,
            parent_unit = EXCLUDED.parent_unit,
            bidang_id = EXCLUDED.bidang_id,
            tier = EXCLUDED.tier,
            tier_label = EXCLUDED.tier_label,
            is_leader = EXCLUDED.is_leader,
            author = EXCLUDED.author,
            status = EXCLUDED.status,
            strategic_goal_id = EXCLUDED.strategic_goal_id,
            strategic_goal_code = EXCLUDED.strategic_goal_code,
            strategic_goal = EXCLUDED.strategic_goal,
            program_id = EXCLUDED.program_id,
            program_kerja = EXCLUDED.program_kerja,
            target_id = EXCLUDED.target_id,
            sasaran_kinerja = EXCLUDED.sasaran_kinerja,
            month_start = EXCLUDED.month_start,
            month_end = EXCLUDED.month_end,
            notes = EXCLUDED.notes,
            captured_at = EXCLUDED.captured_at,
            updated_at = NOW()
          `,
          [
            row.targetKey,
            row.recordId,
            row.year,
            row.unitCode,
            row.unitName,
            row.officialUnitCode,
            row.parentUnit,
            row.bidangId,
            row.tier,
            row.tierLabel,
            row.isLeader,
            row.author,
            row.status,
            row.strategicGoalId,
            row.strategicGoalCode,
            row.strategicGoal,
            row.programId,
            row.programKerja,
            row.targetId,
            row.sasaranKinerja,
            row.monthStart,
            row.monthEnd,
            row.notes,
            row.capturedAt,
          ],
        )
      }
    }

    const nextGoalsFp = computeDatasetFingerprint(
      [...goals]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((g) => ({
          id: g.id,
          code: g.code,
          name: g.name,
          description: g.description ?? "",
          active: g.active !== false,
        })),
    )
    const nextTargetsFp = computeDatasetFingerprint(
      [...targetRows]
        .sort((a, b) => a.targetKey.localeCompare(b.targetKey))
        .map((r) => ({
          target_key: r.targetKey,
          record_id: r.recordId,
          year: r.year,
          unit_code: r.unitCode,
          status: r.status,
          strategic_goal_id: r.strategicGoalId,
          strategic_goal_code: r.strategicGoalCode,
          strategic_goal: r.strategicGoal,
          program_kerja: r.programKerja,
          sasaran_kinerja: r.sasaranKinerja,
          month_start: r.monthStart,
          month_end: r.monthEnd,
          notes: r.notes,
        })),
    )

    await client.query("COMMIT")
    return {
      updatedAt: stateRes.rows[0].updated_at.toISOString(),
      version: Number(stateRes.rows[0].version ?? nextVersion),
      merged: isStaleWrite,
      state,
      syncedTargets: targetRows.length,
      syncedDocuments: records.length,
      strategicGoalsChanged: prevGoalsFp !== nextGoalsFp,
      sasaranKinerjaChanged: prevTargetsFp !== nextTargetsFp,
    }
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  } finally {
    client.release()
  }
}

export type RiskIntegrationFilter = {
  year?: string
  unit?: string
  status?: string
  role?: "pimpinan" | "unit"
  includeDraft?: boolean
}

function normalizeStatusFilter(raw: string): string {
  const cleaned = raw.trim().toLowerCase()
  if (
    cleaned === "sudah sesuai" ||
    cleaned === "approved" ||
    cleaned === "acc"
  ) {
    return "disetujui"
  }
  if (cleaned === "menunggu verifikasi" || cleaned === "pending") {
    return "menunggu"
  }
  if (cleaned === "perlu revisi" || cleaned === "revision") {
    return "revisi"
  }
  if (cleaned === "draft") {
    return "draf"
  }
  return cleaned
}

function formatStatusLabel(status: string): string {
  if (status === "Disetujui") return "Sudah Sesuai"
  if (status === "Menunggu") return "Menunggu Verifikasi"
  if (status === "Revisi") return "Perlu Revisi"
  return status
}

export async function queryRiskIntegrationTargets(
  pool: pg.Pool,
  filter: RiskIntegrationFilter,
) {
  const conditions: string[] = []
  const params: unknown[] = []

  if (filter.year) {
    params.push(filter.year)
    conditions.push(`year = $${params.length}`)
  }

  if (filter.unit) {
    params.push(filter.unit.toLowerCase())
    conditions.push(
      `(LOWER(unit_code) = $${params.length} OR LOWER(official_unit_code) = $${params.length} OR LOWER(unit_name) = $${params.length} OR LOWER(parent_unit) = $${params.length})`,
    )
  }

  if (filter.role === "pimpinan") {
    conditions.push(`is_leader = TRUE`)
  } else if (filter.role === "unit") {
    conditions.push(`is_leader = FALSE`)
  }

  if (filter.status) {
    params.push(normalizeStatusFilter(filter.status))
    conditions.push(`LOWER(status) = $${params.length}`)
  } else if (!filter.includeDraft) {
    conditions.push(`status <> 'Draf'`)
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : ""

  const result = await pool.query<{
    target_key: string
    record_id: string
    year: string
    unit_code: string
    unit_name: string
    official_unit_code: string
    parent_unit: string
    bidang_id: string
    tier: number
    tier_label: string
    is_leader: boolean
    author: string
    status: string
    strategic_goal_id: string
    strategic_goal_code: string
    strategic_goal: string
    program_id: string
    program_kerja: string
    target_id: string
    sasaran_kinerja: string
    month_start: string
    month_end: string
    notes: string
    captured_at: string
    updated_at: Date
  }>(
    `
    SELECT
      target_key, record_id, year, unit_code, unit_name, official_unit_code,
      parent_unit, bidang_id, tier, tier_label, is_leader, author,
      status, strategic_goal_id, strategic_goal_code, strategic_goal,
      program_id, program_kerja, target_id, sasaran_kinerja,
      month_start, month_end, notes, captured_at, updated_at
    FROM sipetri_annual_targets
    ${whereClause}
    ORDER BY year DESC, tier ASC, official_unit_code ASC, unit_code ASC, strategic_goal_code ASC, program_kerja ASC
    `,
    params,
  )

  return result.rows.map((row) => ({
    id: row.target_key,
    recordId: row.record_id,
    tahun: row.year,
    unit: {
      kodeUnit: row.unit_code,
      kodeResmi: row.official_unit_code,
      namaUnit: row.unit_name,
      unitInduk: row.parent_unit,
      bidang: row.bidang_id,
      tingkat: row.tier,
      kategoriUnit: row.tier_label,
      isPimpinan: row.is_leader,
    },
    pengisi: row.author,
    statusDokumen: row.status,
    statusLabel: formatStatusLabel(row.status),
    sudahDisetujuiAdmin: row.status === "Disetujui",
    sasaranStrategis: {
      id: row.strategic_goal_id,
      kode: row.strategic_goal_code,
      nama: row.strategic_goal,
    },
    programKerja: {
      id: row.program_id,
      nama: row.program_kerja,
    },
    sasaranKinerja: {
      id: row.target_id,
      uraian: row.sasaran_kinerja,
      bulanMulai: row.month_start,
      bulanSelesai: row.month_end,
      keterangan: row.notes,
    },
    waktuInput: row.captured_at,
    updatedAt: row.updated_at.toISOString(),
  }))
}

export function listMasterUnits(role?: "pimpinan" | "unit") {
  return reportingUnits
    .filter((entry) => {
      if (role === "pimpinan") return entry.isLeader
      if (role === "unit") return !entry.isLeader
      return true
    })
    .map((entry) => ({
      kodeUnit: entry.subUnit,
      kodeResmi: entry.officialCode,
      namaUnit: entry.name,
      unitInduk: entry.parentUnit,
      bidang: entry.bidangId,
      tingkat: entry.tier,
      kategoriUnit: entry.tierLabel,
      isPimpinan: entry.isLeader,
    }))
}

export async function queryStrategicGoals(pool: pg.Pool, onlyActive = false) {
  const where = onlyActive ? "WHERE active = TRUE" : ""
  const result = await pool.query<{
    id: string
    code: string
    name: string
    description: string
    active: boolean
    updated_at: Date
  }>(
    `
    SELECT id, code, name, description, active, updated_at
    FROM sipetri_strategic_goals
    ${where}
    ORDER BY code ASC, name ASC
    `,
  )

  return result.rows.map((row) => ({
    id: row.id,
    kode: row.code,
    nama: row.name,
    deskripsi: row.description,
    aktif: row.active,
    updatedAt: row.updated_at.toISOString(),
  }))
}

type IntegrationSettingsRow = {
  id: string
  enabled: boolean
  expose_strategic_goals: boolean
  expose_sasaran_kinerja: boolean
  sasaran_kinerja_scope: string
  active_goals_only: boolean
  require_api_key: boolean
  api_key_hash: string
  api_key_prefix: string
  api_key_rotated_at: Date | null
  webhook_enabled: boolean
  webhook_url: string
  webhook_secret: string
  webhook_secret_rotated_at: Date | null
  allowed_origins: unknown
  updated_by: string
  updated_at: Date
}

function mapIntegrationSettingsRow(
  row: IntegrationSettingsRow | undefined,
  envApiKey: string,
): {
  settings: RiskIntegrationSettings
  apiKeyHash: string
  webhookSecret: string
} {
  if (!row) {
    return {
      settings: {
        ...DEFAULT_RISK_INTEGRATION_SETTINGS,
        hasEnvApiKey: Boolean(envApiKey),
      },
      apiKeyHash: "",
      webhookSecret: "",
    }
  }
  const scope: RiskIntegrationScope =
    row.sasaran_kinerja_scope === "non_draft" ? "non_draft" : "approved_only"
  const origins = Array.isArray(row.allowed_origins)
    ? normalizeAllowedOrigins(
        row.allowed_origins.filter((item): item is string => typeof item === "string"),
      )
    : []

  return {
    settings: {
      enabled: Boolean(row.enabled),
      exposeStrategicGoals: Boolean(row.expose_strategic_goals),
      exposeSasaranKinerja: Boolean(row.expose_sasaran_kinerja),
      sasaranKinerjaScope: scope,
      activeGoalsOnly: Boolean(row.active_goals_only),
      requireApiKey: Boolean(row.require_api_key),
      hasApiKey: Boolean(row.api_key_hash),
      hasEnvApiKey: Boolean(envApiKey),
      apiKeyPrefix: row.api_key_prefix || "",
      apiKeyRotatedAt: row.api_key_rotated_at
        ? row.api_key_rotated_at.toISOString()
        : null,
      webhookEnabled: Boolean(row.webhook_enabled),
      webhookUrl: row.webhook_url || "",
      hasWebhookSecret: Boolean(row.webhook_secret),
      webhookSecretRotatedAt: row.webhook_secret_rotated_at
        ? row.webhook_secret_rotated_at.toISOString()
        : null,
      allowedOrigins: origins,
      updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
      updatedBy: row.updated_by || "Sistem",
    },
    apiKeyHash: row.api_key_hash || "",
    webhookSecret: row.webhook_secret || "",
  }
}

export async function loadRiskIntegrationSettings(
  pool: pg.Pool,
  envApiKey: string,
): Promise<{
  settings: RiskIntegrationSettings
  apiKeyHash: string
  webhookSecret: string
}> {
  const res = await pool.query<IntegrationSettingsRow>(
    "SELECT * FROM sipetri_integration_settings WHERE id = 'risk_management'",
  )
  return mapIntegrationSettingsRow(res.rows[0], envApiKey)
}

export async function saveRiskIntegrationSettings(
  pool: pg.Pool,
  patch: RiskIntegrationSettingsPatch,
  actorName: string,
  envApiKey: string,
): Promise<{
  settings: RiskIntegrationSettings
  apiKeyHash: string
  webhookSecret: string
}> {
  const current = await loadRiskIntegrationSettings(pool, envApiKey)
  const nextWebhookUrlRaw =
    typeof patch.webhookUrl === "string"
      ? patch.webhookUrl
      : current.settings.webhookUrl
  const urlCheck = validateWebhookUrl(nextWebhookUrlRaw)
  if (!urlCheck.ok) {
    throw new Error(urlCheck.error || "URL webhook tidak valid.")
  }

  const nextWebhookEnabled =
    typeof patch.webhookEnabled === "boolean"
      ? patch.webhookEnabled
      : current.settings.webhookEnabled
  if (nextWebhookEnabled && !urlCheck.normalized) {
    throw new Error(
      "Isi URL webhook Manajemen Risiko terlebih dahulu sebelum mengaktifkan Webhook Push.",
    )
  }

  const nextScope: RiskIntegrationScope =
    patch.sasaranKinerjaScope === "non_draft" ||
    patch.sasaranKinerjaScope === "approved_only"
      ? patch.sasaranKinerjaScope
      : current.settings.sasaranKinerjaScope

  const nextOrigins =
    patch.allowedOrigins !== undefined
      ? normalizeAllowedOrigins(patch.allowedOrigins)
      : current.settings.allowedOrigins

  const res = await pool.query<IntegrationSettingsRow>(
    `
    INSERT INTO sipetri_integration_settings (
      id, enabled, expose_strategic_goals, expose_sasaran_kinerja,
      sasaran_kinerja_scope, active_goals_only, require_api_key,
      api_key_hash, api_key_prefix, api_key_rotated_at,
      webhook_enabled, webhook_url, webhook_secret, webhook_secret_rotated_at,
      allowed_origins, updated_by, updated_at
    )
    VALUES (
      'risk_management', $1, $2, $3,
      $4, $5, $6,
      $7, $8, $9,
      $10, $11, $12, $13,
      $14::jsonb, $15, NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      enabled = EXCLUDED.enabled,
      expose_strategic_goals = EXCLUDED.expose_strategic_goals,
      expose_sasaran_kinerja = EXCLUDED.expose_sasaran_kiner,
      sasaran_kinerja_scope = EXCLUDED.sasaran_kinerja_scope,
      active_goals_only = EXCLUDED.active_goals_only,
      require_api_key = EXCLUDED.require_api_key,
      webhook_enabled = EXCLUDED.webhook_enabled,
      webhook_url = EXCLUDED.webhook_url,
      allowed_origins = EXCLUDED.allowed_origins,
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
    RETURNING *
    `,
    [
      typeof patch.enabled === "boolean"
        ? patch.enabled
        : current.settings.enabled,
      typeof patch.exposeStrategicGoals === "boolean"
        ? patch.exposeStrategicGoals
        : current.settings.exposeStrategicGoals,
      typeof patch.exposeSasaranKinerja === "boolean"
        ? patch.exposeSasaranKinerja
        : current.settings.exposeSasaranKinerja,
      nextScope,
      typeof patch.activeGoalsOnly === "boolean"
        ? patch.activeGoalsOnly
        : current.settings.activeGoalsOnly,
      typeof patch.requireApiKey === "boolean"
        ? patch.requireApiKey
        : current.settings.requireApiKey,
      current.apiKeyHash,
      current.settings.apiKeyPrefix,
      current.settings.apiKeyRotatedAt,
      nextWebhookEnabled,
      urlCheck.normalized,
      current.webhookSecret,
      current.settings.webhookSecretRotatedAt,
      JSON.stringify(nextOrigins),
      actorName || "Admin PRP",
    ],
  )

  return mapIntegrationSettingsRow(res.rows[0], envApiKey)
}

export async function rotateRiskIntegrationApiKey(
  pool: pg.Pool,
  actorName: string,
  envApiKey: string,
): Promise<{
  plainKey: string
  settings: RiskIntegrationSettings
}> {
  const current = await loadRiskIntegrationSettings(pool, envApiKey)
  const generated = generateIntegrationApiKey()

  const res = await pool.query<IntegrationSettingsRow>(
    `
    INSERT INTO sipetri_integration_settings (
      id, enabled, expose_strategic_goals, expose_sasaran_kinerja,
      sasaran_kinerja_scope, active_goals_only, require_api_key,
      api_key_hash, api_key_prefix, api_key_rotated_at,
      webhook_enabled, webhook_url, webhook_secret, webhook_secret_rotated_at,
      allowed_origins, updated_by, updated_at
    )
    VALUES (
      'risk_management', $1, $2, $3,
      $4, $5, $6,
      $7, $8, NOW(),
      $9, $10, $11, $12,
      $13::jsonb, $14, NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      api_key_hash = EXCLUDED.api_key_hash,
      api_key_prefix = EXCLUDED.api_key_prefix,
      api_key_rotated_at = NOW(),
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
    RETURNING *
    `,
    [
      current.settings.enabled,
      current.settings.exposeStrategicGoals,
      current.settings.exposeSasaranKinerja,
      current.settings.sasaranKinerjaScope,
      current.settings.activeGoalsOnly,
      current.settings.requireApiKey,
      generated.hash,
      generated.prefix,
      current.settings.webhookEnabled,
      current.settings.webhookUrl,
      current.webhookSecret,
      current.settings.webhookSecretRotatedAt,
      JSON.stringify(current.settings.allowedOrigins),
      actorName || "Admin PRP",
    ],
  )

  return {
    plainKey: generated.plainKey,
    settings: mapIntegrationSettingsRow(res.rows[0], envApiKey).settings,
  }
}

export async function rotateRiskWebhookSecret(
  pool: pg.Pool,
  actorName: string,
  envApiKey: string,
): Promise<{
  webhookSecret: string
  settings: RiskIntegrationSettings
}> {
  const current = await loadRiskIntegrationSettings(pool, envApiKey)
  const secret = generateWebhookSecret()

  const res = await pool.query<IntegrationSettingsRow>(
    `
    INSERT INTO sipetri_integration_settings (
      id, enabled, expose_strategic_goals, expose_sasaran_kinerja,
      sasaran_kinerja_scope, active_goals_only, require_api_key,
      api_key_hash, api_key_prefix, api_key_rotated_at,
      webhook_enabled, webhook_url, webhook_secret, webhook_secret_rotated_at,
      allowed_origins, updated_by, updated_at
    )
    VALUES (
      'risk_management', $1, $2, $3,
      $4, $5, $6,
      $7, $8, $9,
      $10, $11, $12, NOW(),
      $13::jsonb, $14, NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      webhook_secret = EXCLUDED.webhook_secret,
      webhook_secret_rotated_at = NOW(),
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
    RETURNING *
    `,
    [
      current.settings.enabled,
      current.settings.exposeStrategicGoals,
      current.settings.exposeSasaranKinerja,
      current.settings.sasaranKinerjaScope,
      current.settings.activeGoalsOnly,
      current.settings.requireApiKey,
      current.apiKeyHash,
      current.settings.apiKeyPrefix,
      current.settings.apiKeyRotatedAt,
      current.settings.webhookEnabled,
      current.settings.webhookUrl,
      secret,
      JSON.stringify(current.settings.allowedOrigins),
      actorName || "Admin PRP",
    ],
  )

  return {
    webhookSecret: secret,
    settings: mapIntegrationSettingsRow(res.rows[0], envApiKey).settings,
  }
}

export async function recordWebhookDelivery(
  pool: pg.Pool,
  log: RiskWebhookDeliveryLog,
): Promise<void> {
  await pool.query(
    `
    INSERT INTO sipetri_webhook_deliveries (
      id, event_type, webhook_url, status_code, ok,
      duration_ms, error_message, version, sent_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz)
    `,
    [
      log.id,
      log.eventType,
      log.webhookUrl,
      log.statusCode,
      log.ok,
      log.durationMs,
      log.errorMessage,
      log.version,
      log.sentAt,
    ],
  )
  await pool.query(
    `
    DELETE FROM sipetri_webhook_deliveries
    WHERE id IN (
      SELECT id FROM sipetri_webhook_deliveries
      ORDER BY sent_at DESC
      OFFSET 50
    )
    `,
  )
}

export async function listWebhookDeliveries(
  pool: pg.Pool,
  limit = 15,
): Promise<RiskWebhookDeliveryLog[]> {
  const safeLimit = Math.min(50, Math.max(1, limit))
  const res = await pool.query<{
    id: string
    event_type: string
    webhook_url: string
    status_code: number | null
    ok: boolean
    duration_ms: number
    error_message: string
    version: string | number
    sent_at: Date
  }>(
    `
    SELECT id, event_type, webhook_url, status_code, ok,
           duration_ms, error_message, version, sent_at
    FROM sipetri_webhook_deliveries
    ORDER BY sent_at DESC
    LIMIT $1
    `,
    [safeLimit],
  )
  return res.rows.map((row) => ({
    id: row.id,
    eventType: row.event_type as RiskIntegrationEventType,
    webhookUrl: row.webhook_url,
    statusCode: row.status_code,
    ok: Boolean(row.ok),
    durationMs: Number(row.duration_ms ?? 0),
    errorMessage: row.error_message || "",
    version: Number(row.version ?? 0),
    sentAt: row.sent_at.toISOString(),
  }))
}

export async function queryStateVersionMeta(pool: pg.Pool): Promise<{
  version: number
  updatedAt: string | null
}> {
  const res = await pool.query<{
    version: string | number
    updated_at: Date
  }>("SELECT version, updated_at FROM sipetri_app_state WHERE id = 'primary'")
  const row = res.rows[0]
  if (!row) return { version: 0, updatedAt: null }
  return {
    version: Number(row.version ?? 0),
    updatedAt: row.updated_at.toISOString(),
  }
}

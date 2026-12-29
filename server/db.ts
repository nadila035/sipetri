import pg from "pg"
import { randomUUID } from "node:crypto"
import type {
  AuditLogEntry,
  AuthSession,
  EvidenceAttachment,
  HistoryRecord,
  ManagedUserAccount,
  MasterStrategicGoal,
  OrgTier,
  UserRole,
} from "../src/types/index.ts"
import { extractAnnualSourcesFromRecord } from "../src/utils/annualSources.ts"
import {
  reportingUnits,
  resolveOrganization,
} from "../src/utils/organizations.ts"
import { UNIT_ACCOUNTS, resolveAccountPreview } from "../src/utils/auth.ts"
import {
  DEFAULT_STRATEGIC_GOALS,
  OFFICIAL_STRATEGIC_GOAL_IDS,
  formatStrategicGoalCode,
  formatStrategicGoalCodeDisplay,
  normalizeStrategicGoalAlias,
  preserveOmittedStrategicGoalsMetadataList,
} from "../src/utils/strategicGoals.ts"
import { hashPassword, verifyPassword } from "./auth.ts"
import {
  computeDatasetFingerprint,
  generateIntegrationApiKey,
  generateWebhookSecret,
} from "./integration.ts"
import { mergeReportingStates } from "./stateMerge.ts"
import {
  applyReportingStatePatch,
  canonicalJson,
  type ReportingStatePatch,
} from "../src/utils/statePatch.ts"
import {
  ConfigValidationError,
  getMissingInitialPasswordVars,
  type ServerConfig,
} from "./config.ts"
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
  deletedRecordIds?: Record<string, string>
  deletedGoalIds?: Record<string, string>
  deletedNotificationIds?: Record<string, string>
  deletedYears?: string[]
  _lastWriteIds?: string[]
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

export function isTransientDbError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code || "")
      : ""
  if (
    /exceeded the quota|compute time quota|data transfer quota|storage quota|operations limit|plan limit/i.test(
      msg,
    )
  ) {
    return false
  }
  return (
    code === "57P01" ||
    code === "57P02" ||
    code === "57P03" ||
    code === "08006" ||
    code === "08003" ||
    code === "08001" ||
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    code === "EPIPE" ||
    /connection terminated unexpectedly|ECONNRESET|Connection terminated due to connection timeout|socket hang up/i.test(
      msg,
    )
  )
}

export async function withTransientDbRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 2,
  baseDelayMs = 220,
): Promise<T> {
  let attempt = 0
  while (true) {
    try {
      return await operation()
    } catch (error) {
      if (attempt >= maxRetries || !isTransientDbError(error)) {
        throw error
      }
      attempt += 1
      await new Promise((resolve) =>
        setTimeout(resolve, baseDelayMs * attempt),
      )
    }
  }
}

export function createDbPool(config: ServerConfig): pg.Pool {
  const sslOption = config.db.ssl ? { rejectUnauthorized: false } : false
  const pool = config.db.connectionString
    ? new Pool({
        connectionString: config.db.connectionString,
        ssl: sslOption,
        max: config.db.maxPoolSize,
        idleTimeoutMillis: config.db.idleTimeoutMs,
        connectionTimeoutMillis: config.db.connectionTimeoutMs,
        query_timeout: 15_000,
        allowExitOnIdle: config.runtime.isServerless,
      })
    : new Pool({
        host: config.db.host,
        port: config.db.port,
        user: config.db.user,
        password: config.db.password,
        database: config.db.database,
        ssl: sslOption,
        max: config.db.maxPoolSize,
        idleTimeoutMillis: config.db.idleTimeoutMs,
        connectionTimeoutMillis: config.db.connectionTimeoutMs,
        query_timeout: 15_000,
        allowExitOnIdle: config.runtime.isServerless,
      })

  pool.on("error", (err) => {
    console.error("[SIPETRI DB] Idle pool client error:", err.message)
  })
  return pool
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

    CREATE TABLE IF NOT EXISTS sipetri_app_meta (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS sipetri_users (
      username TEXT PRIMARY KEY,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      display_name TEXT NOT NULL,
      parent_unit TEXT NOT NULL DEFAULT '',
      sub_unit TEXT NOT NULL DEFAULT '',
      unit_code TEXT NOT NULL DEFAULT '',
      tier SMALLINT NOT NULL DEFAULT 3,
      tier_label TEXT NOT NULL DEFAULT 'Unit Kerja',
      position_title TEXT NOT NULL DEFAULT '',
      hierarchy_path JSONB NOT NULL DEFAULT '[]'::jsonb,
      monitored_sub_units JSONB NOT NULL DEFAULT '[]'::jsonb,
      is_custom BOOLEAN NOT NULL DEFAULT FALSE,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      token_version INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE sipetri_users
      ADD COLUMN IF NOT EXISTS parent_unit TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS unit_code TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS tier SMALLINT NOT NULL DEFAULT 3,
      ADD COLUMN IF NOT EXISTS tier_label TEXT NOT NULL DEFAULT 'Unit Kerja',
      ADD COLUMN IF NOT EXISTS position_title TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS hierarchy_path JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS monitored_sub_units JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS is_custom BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

    CREATE TABLE IF NOT EXISTS sipetri_evidence_files (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      data_base64 TEXT NOT NULL,
      uploaded_by TEXT NOT NULL DEFAULT '',
      unit_code TEXT NOT NULL DEFAULT '',
      verified BOOLEAN NOT NULL DEFAULT FALSE,
      verified_by TEXT NOT NULL DEFAULT '',
      verified_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_sipetri_evidence_files_unit
      ON sipetri_evidence_files (unit_code, created_at DESC);

    CREATE TABLE IF NOT EXISTS sipetri_audit_logs (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      actor_username TEXT NOT NULL DEFAULT '',
      actor_name TEXT NOT NULL DEFAULT '',
      actor_role TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_sipetri_audit_logs_created_at
      ON sipetri_audit_logs (created_at DESC);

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

type StoredUserRow = {
  username: string
  password_hash: string
  role: string
  display_name: string
  parent_unit: string
  sub_unit: string
  unit_code: string
  tier: number | null
  tier_label: string
  position_title: string
  hierarchy_path: unknown
  monitored_sub_units: unknown
  is_custom: boolean
  active: boolean
  token_version?: number | null
  created_at?: Date | string | null
  updated_at: Date
}

function sanitizeAdminDisplayName(raw: string, fallback = "Admin"): string {
  const cleaned = (raw || "").trim()
  if (!cleaned) return fallback
  if (
    /^(admin\s*(prp|renbang|pr|sistem.*)?|administrator(\s*(prp|renbang))?|admin\s*\(admin\))$/i.test(
      cleaned,
    )
  ) {
    return "Admin"
  }
  return cleaned
}

function mapUserRowToManagedAccount(row: StoredUserRow): ManagedUserAccount {
  const staticPreview = resolveAccountPreview(row.username)
  const role: UserRole =
    row.role === "admin" || row.role === "pimpinan" ? row.role : "staff"
  const rawHierarchy = Array.isArray(row.hierarchy_path)
    ? row.hierarchy_path.filter((v): v is string => typeof v === "string")
    : []
  const rawMonitored = Array.isArray(row.monitored_sub_units)
    ? row.monitored_sub_units.filter((v): v is string => typeof v === "string")
    : []
  const tierNum = Number(row.tier)
  const tier: OrgTier | undefined =
    tierNum === 1 || tierNum === 2 || tierNum === 3
      ? tierNum
      : staticPreview?.tier
  const isAdmin = role === "admin"

  return {
    userId: row.username,
    username: row.username,
    displayName: isAdmin
      ? sanitizeAdminDisplayName(row.display_name || "Admin", "Admin")
      : row.display_name || staticPreview?.displayName || row.username,
    role,
    parentUnit: isAdmin
      ? ""
      : row.parent_unit || staticPreview?.parentUnit || row.sub_unit || "ITPLN",
    subUnit: isAdmin ? "" : row.sub_unit || staticPreview?.subUnit || "",
    unitCode: row.unit_code || staticPreview?.unitCode || "-",
    tier,
    tierLabel: isAdmin
      ? "Admin"
      : row.tier_label || staticPreview?.tierLabel || "Unit Kerja",
    positionTitle: isAdmin
      ? "Admin"
      : row.position_title || staticPreview?.positionTitle || "",
    hierarchyPath: isAdmin
      ? ["Admin"]
      : rawHierarchy.length > 0
        ? rawHierarchy
        : staticPreview?.hierarchyPath ?? (row.sub_unit ? [row.sub_unit] : []),
    monitoredSubUnits:
      rawMonitored.length > 0
        ? rawMonitored
        : staticPreview?.monitoredSubUnits ?? [],
    active: Boolean(row.active),
    isCustom: Boolean(row.is_custom),
    tokenVersion: Number(row.token_version ?? 1),
    createdAt: row.created_at
      ? row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at)
      : undefined,
    updatedAt: row.updated_at ? row.updated_at.toISOString() : undefined,
  }
}

export class StateValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StateValidationError"
  }
}

const V3_NEW_LAB_USERNAMES = new Set([
  "lab-fket",
  "lab-ftbe",
  "lab-ftik",
  "lab-ften",
  "lab-svk",
])

export async function seedDefaultUsers(
  pool: pg.Pool,
  config: ServerConfig,
): Promise<void> {
  const metaCheck = await pool.query<{ key: string }>(
    "SELECT key FROM sipetri_app_meta WHERE key IN ('users_seeded_v1', 'users_seeded_v2', 'users_seeded_v3', 'users_seeded_v4')",
  )
  const seededKeys = new Set(metaCheck.rows.map((row) => row.key))
  if (seededKeys.has("users_seeded_v4")) {
    return
  }
  const userCountCheck = await pool.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM sipetri_users",
  )
  const existingUserCount = Number(userCountCheck.rows[0]?.count ?? 0)
  const alreadySeededV3 = seededKeys.has("users_seeded_v3")
  const alreadySeededV2 = seededKeys.has("users_seeded_v2")
  const alreadySeededV1 = seededKeys.has("users_seeded_v1")
  const hasExistingUsers =
    existingUserCount > 0 ||
    alreadySeededV1 ||
    alreadySeededV2 ||
    alreadySeededV3

  const seedAccounts = [
    {
      username: "admin",
      role: "admin" as UserRole,
      displayName: "Admin",
      parentUnit: "",
      subUnit: "",
      unitCode: "ADM",
      tier: 2 as OrgTier,
      tierLabel: "Admin",
      positionTitle: "Admin",
      hierarchyPath: ["Admin"],
      monitoredSubUnits: reportingUnits.map((u) => u.subUnit),
    },
    ...UNIT_ACCOUNTS.map((acc) => ({
      username: acc.username,
      role: acc.role,
      displayName: acc.displayName,
      parentUnit: acc.parentUnit,
      subUnit: acc.subUnit,
      unitCode: acc.unitCode ?? "-",
      tier: (acc.tier ?? 3) as OrgTier,
      tierLabel: acc.tierLabel ?? "Unit Kerja",
      positionTitle: acc.positionTitle ?? "",
      hierarchyPath: acc.hierarchyPath ?? [],
      monitoredSubUnits: acc.monitoredSubUnits ?? [],
    })),
  ]

  const usernames = seedAccounts.map((u) => u.username)
  const roles = seedAccounts.map((u) => u.role)
  const displayNames = seedAccounts.map((u) => u.displayName)
  const parentUnits = seedAccounts.map((u) => u.parentUnit)
  const unitCodes = seedAccounts.map((u) => u.unitCode)
  const tiers = seedAccounts.map((u) => u.tier)
  const tierLabels = seedAccounts.map((u) => u.tierLabel)
  const positionTitles = seedAccounts.map((u) => u.positionTitle)
  const hierarchyPaths = seedAccounts.map((u) => JSON.stringify(u.hierarchyPath))
  const monitoredLists = seedAccounts.map((u) =>
    JSON.stringify(u.monitoredSubUnits),
  )

  if (hasExistingUsers) {
    // 1. Backfill metadata kosong untuk database lama (meta kosong atau v1 -> v4)
    if (!alreadySeededV2) {
      await pool.query(
        `
        UPDATE sipetri_users AS u
        SET
          parent_unit = CASE WHEN u.parent_unit = '' THEN v.parent_unit ELSE u.parent_unit END,
          unit_code = CASE WHEN u.unit_code = '' THEN v.unit_code ELSE u.unit_code END,
          tier_label = CASE WHEN u.tier_label = '' THEN v.tier_label ELSE u.tier_label END,
          position_title = CASE WHEN u.position_title = '' THEN v.position_title ELSE u.position_title END,
          hierarchy_path = CASE WHEN u.hierarchy_path = '[]'::jsonb THEN v.hierarchy_path::jsonb ELSE u.hierarchy_path END,
          monitored_sub_units = CASE WHEN u.monitored_sub_units = '[]'::jsonb THEN v.monitored_sub_units::jsonb ELSE u.monitored_sub_units END
        FROM UNNEST(
          $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[]
        ) AS v(
          username, parent_unit, unit_code, tier_label, position_title, hierarchy_path, monitored_sub_units
        )
        WHERE u.username = v.username AND u.is_custom = FALSE
        `,
        [
          usernames,
          parentUnits,
          unitCodes,
          tierLabels,
          positionTitles,
          hierarchyPaths,
          monitoredLists,
        ],
      )
    }

    // 2. Upgrade struktur 80 unit untuk database yang belum menjalankan v3
    //    (termasuk DB lama 77 akun tanpa meta, v1, maupun v2)
    if (!alreadySeededV3) {
      const labAccounts = seedAccounts.filter((u) =>
        V3_NEW_LAB_USERNAMES.has(u.username),
      )
      if (labAccounts.length > 0) {
        const missingLabPasswordVars = getMissingInitialPasswordVars(config, {
          requireAdmin: false,
          requireDefaultUser: true,
        })
        if (missingLabPasswordVars.length > 0) {
          const varList = missingLabPasswordVars.join(" dan ")
          if (config.runtime.isProduction) {
            throw new ConfigValidationError(
              `Konfigurasi produksi tidak lengkap: variabel lingkungan ${varList} wajib diatur sebelum membuat akun awal unit baru.`,
            )
          }
          console.warn(
            `[SIPETRI Auth] Peringatan pengembangan lokal: variabel lingkungan ${varList} belum diatur. Penambahan akun awal laboratorium dilewati tanpa memakai password bawaan; atur ${varList} di file .env lalu jalankan ulang server atau npm run db:init.`,
          )
          return
        }
        const unitHash = hashPassword(config.auth.defaultUserPassword)
        await pool.query(
          `
          INSERT INTO sipetri_users (
            username, password_hash, role, display_name, parent_unit, sub_unit,
            unit_code, tier, tier_label, position_title, hierarchy_path,
            monitored_sub_units, is_custom, active, updated_at
          )
          SELECT
            v.username, v.password_hash, v.role, v.display_name, v.parent_unit, v.sub_unit,
            v.unit_code, v.tier, v.tier_label, v.position_title, v.hierarchy_path::jsonb,
            v.monitored_sub_units::jsonb, FALSE, TRUE, NOW()
          FROM UNNEST(
            $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
            $7::text[], $8::smallint[], $9::text[], $10::text[], $11::text[], $12::text[]
          ) AS v(
            username, password_hash, role, display_name, parent_unit, sub_unit,
            unit_code, tier, tier_label, position_title, hierarchy_path, monitored_sub_units
          )
          ON CONFLICT (username) DO NOTHING
          `,
          [
            labAccounts.map((u) => u.username),
            labAccounts.map(() => unitHash),
            labAccounts.map((u) => u.role),
            labAccounts.map((u) => u.displayName),
            labAccounts.map((u) => u.parentUnit),
            labAccounts.map((u) => u.subUnit),
            labAccounts.map((u) => u.unitCode),
            labAccounts.map((u) => u.tier),
            labAccounts.map((u) => u.tierLabel),
            labAccounts.map((u) => u.positionTitle),
            labAccounts.map((u) => JSON.stringify(u.hierarchyPath)),
            labAccounts.map((u) => JSON.stringify(u.monitoredSubUnits)),
          ],
        )
      }

      // Perbarui peran SPI/PJM/Perpustakaan menjadi pimpinan & perbarui cakupan pantauan
      // master non-custom tanpa pernah menyentuh password_hash atau status active.
      await pool.query(
        `
        UPDATE sipetri_users AS u
        SET
          role = v.role,
          display_name = CASE
            WHEN u.role <> v.role THEN v.display_name
            WHEN u.display_name = '' THEN v.display_name
            ELSE u.display_name
          END,
          tier = v.tier,
          tier_label = CASE WHEN u.tier_label = '' THEN v.tier_label ELSE u.tier_label END,
          position_title = CASE WHEN u.position_title = '' THEN v.position_title ELSE u.position_title END,
          hierarchy_path = CASE WHEN u.hierarchy_path = '[]'::jsonb THEN v.hierarchy_path::jsonb ELSE u.hierarchy_path END,
          monitored_sub_units = v.monitored_sub_units::jsonb,
          token_version = CASE
            WHEN u.role <> v.role THEN COALESCE(u.token_version, 1) + 1
            ELSE COALESCE(u.token_version, 1)
          END,
          updated_at = NOW()
        FROM UNNEST(
          $1::text[], $2::text[], $3::text[], $4::smallint[],
          $5::text[], $6::text[], $7::text[], $8::text[]
        ) AS v(
          username, role, display_name, tier,
          tier_label, position_title, hierarchy_path, monitored_sub_units
        )
        WHERE u.username = v.username AND u.is_custom = FALSE
        `,
        [
          usernames,
          roles,
          displayNames,
          tiers,
          tierLabels,
          positionTitles,
          hierarchyPaths,
          monitoredLists,
        ],
      )

      // Sinkronkan flag is_leader pada arsip Sasaran Kinerja SPI, PJM, dan Perpustakaan
      await pool.query(
        `
        UPDATE sipetri_annual_targets
        SET is_leader = TRUE, updated_at = NOW()
        WHERE LOWER(unit_code) IN ('spi', 'pjm', 'perpustakaan')
          AND is_leader = FALSE
        `,
      )
    }

    // 3. Nonaktifkan akun Admin kedua bawaan "renbang" & cabut seluruh sesinya
    //    (tetap menjaga keutuhan riwayat audit tanpa menghapus baris historis)
    await pool.query(
      `
      UPDATE sipetri_users
      SET
        active = FALSE,
        token_version = COALESCE(token_version, 1) + 1,
        updated_at = NOW()
      WHERE LOWER(username) = 'renbang'
        AND is_custom = FALSE
        AND active = TRUE
      `,
    )

    await pool.query(
      `
      INSERT INTO sipetri_app_meta (key, value, updated_at)
      VALUES
        ('users_seeded_v1', '{"seeded":true}'::jsonb, NOW()),
        ('users_seeded_v2', '{"seeded":true}'::jsonb, NOW()),
        ('users_seeded_v3', '{"seeded":true}'::jsonb, NOW()),
        ('users_seeded_v4', '{"seeded":true}'::jsonb, NOW())
      ON CONFLICT (key) DO NOTHING
      `,
    )
    return
  }

  const missingInitialPasswordVars = getMissingInitialPasswordVars(config, {
    requireAdmin: true,
    requireDefaultUser: true,
  })
  if (missingInitialPasswordVars.length > 0) {
    const varList = missingInitialPasswordVars.join(" dan ")
    if (config.runtime.isProduction) {
      throw new ConfigValidationError(
        `Konfigurasi produksi tidak lengkap: variabel lingkungan ${varList} wajib diatur sebelum membuat akun awal.`,
      )
    }
    console.warn(
      `[SIPETRI Auth] Peringatan pengembangan lokal: variabel lingkungan ${varList} belum diatur di .env. Pembuatan akun awal dilewati tanpa memakai password bawaan; atur ${varList} lalu jalankan ulang server atau npm run db:init.`,
    )
    return
  }

  const adminHash = hashPassword(config.auth.adminPassword)
  const unitHash = hashPassword(config.auth.defaultUserPassword)

  await pool.query(
    `
    INSERT INTO sipetri_users (
      username, password_hash, role, display_name, parent_unit, sub_unit,
      unit_code, tier, tier_label, position_title, hierarchy_path,
      monitored_sub_units, is_custom, active, updated_at
    )
    SELECT
      v.username, v.password_hash, v.role, v.display_name, v.parent_unit, v.sub_unit,
      v.unit_code, v.tier, v.tier_label, v.position_title, v.hierarchy_path::jsonb,
      v.monitored_sub_units::jsonb, FALSE, TRUE, NOW()
    FROM UNNEST(
      $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
      $7::text[], $8::smallint[], $9::text[], $10::text[], $11::text[], $12::text[]
    ) AS v(
      username, password_hash, role, display_name, parent_unit, sub_unit,
      unit_code, tier, tier_label, position_title, hierarchy_path, monitored_sub_units
    )
    ON CONFLICT (username) DO NOTHING
    `,
    [
      usernames,
      seedAccounts.map((u) => (u.role === "admin" ? adminHash : unitHash)),
      roles,
      displayNames,
      parentUnits,
      seedAccounts.map((u) => u.subUnit),
      unitCodes,
      tiers,
      tierLabels,
      positionTitles,
      hierarchyPaths,
      monitoredLists,
    ],
  )

  await pool.query(
    `
    INSERT INTO sipetri_app_meta (key, value, updated_at)
    VALUES
      ('users_seeded_v1', '{"seeded":true}'::jsonb, NOW()),
      ('users_seeded_v2', '{"seeded":true}'::jsonb, NOW()),
      ('users_seeded_v3', '{"seeded":true}'::jsonb, NOW()),
      ('users_seeded_v4', '{"seeded":true}'::jsonb, NOW())
    ON CONFLICT (key) DO NOTHING
    `,
  )
}

export const STRATEGIC_GOALS_MIGRATION_META_KEY =
  "strategic_goals_migrated_2026_v1"

function isExactOfficialStrategicGoalsList(rawList: unknown): boolean {
  if (
    !Array.isArray(rawList) ||
    rawList.length !== DEFAULT_STRATEGIC_GOALS.length
  ) {
    return false
  }
  const byId = new Map<string, MasterStrategicGoal>()
  for (const item of rawList) {
    if (!item || typeof item !== "object") return false
    const goal = item as Partial<MasterStrategicGoal>
    if (typeof goal.id !== "string" || !goal.id.trim()) return false
    byId.set(goal.id.trim(), goal as MasterStrategicGoal)
  }
  if (byId.size !== DEFAULT_STRATEGIC_GOALS.length) return false

  for (const expected of DEFAULT_STRATEGIC_GOALS) {
    const actual = byId.get(expected.id)
    if (!actual) return false
    if (formatStrategicGoalCode(actual.code) !== expected.code) return false
    if (normalizeStrategicGoalAlias(actual.alias) !== (expected.alias ?? "")) {
      return false
    }
    if ((actual.longTermGoal ?? "").trim() !== (expected.longTermGoal ?? "")) {
      return false
    }
    if ((actual.name ?? "").trim() !== expected.name) return false
    if ((actual.description ?? "").trim() !== (expected.description ?? "")) {
      return false
    }
    if (actual.active === false) return false
  }
  return true
}

/**
 * Idempotently seeds or upgrades Master Sasaran Strategis to the 8 official
 * 2026-2030 / 2026-2040 goals (IDs ss-itpln-2026-01..08), synchronizing both
 * sipetri_strategic_goals and sipetri_app_state.state_json.strategicGoals while
 * never modifying documents, annual targets, periods, notifications, audit logs, or users.
 */
export async function ensureOfficialStrategicGoals2026(
  pool: pg.Pool,
): Promise<number> {
  if (DEFAULT_STRATEGIC_GOALS.length === 0) return 0

  const metaCheck = await pool.query<{ key: string }>(
    "SELECT key FROM sipetri_app_meta WHERE key = $1 LIMIT 1",
    [STRATEGIC_GOALS_MIGRATION_META_KEY],
  )
  if ((metaCheck.rowCount ?? 0) > 0) {
    return 0
  }

  const hasConnect = typeof pool.connect === "function"
  const client = hasConnect
    ? await pool.connect()
    : ({
        query: pool.query.bind(pool),
        release: () => {},
      } as unknown as pg.PoolClient)
  try {
    if (hasConnect) await client.query("BEGIN")

    const txMetaCheck = await client.query<{ key: string }>(
      "SELECT key FROM sipetri_app_meta WHERE key = $1 LIMIT 1",
      [STRATEGIC_GOALS_MIGRATION_META_KEY],
    )
    if ((txMetaCheck.rowCount ?? 0) > 0) {
      if (hasConnect) await client.query("COMMIT")
      return 0
    }

    const [goalsRes, stateRes] = await Promise.all([
      client.query<{
        id: string
        code: string
        name: string
        description: string
        active: boolean
        payload: Partial<MasterStrategicGoal> | null
      }>(
        "SELECT id, code, name, description, active, payload FROM sipetri_strategic_goals ORDER BY code ASC, id ASC",
      ),
      client.query<{
        state_json: PersistedReportingState
        version: string | number
      }>(
        "SELECT state_json, version FROM sipetri_app_state WHERE id = 'primary' FOR UPDATE",
      ),
    ])

    const currentTableGoals: MasterStrategicGoal[] = goalsRes.rows.map((row) => {
      const payload =
        row.payload && typeof row.payload === "object" ? row.payload : {}
      return {
        id: row.id,
        code: row.code,
        alias: typeof payload.alias === "string" ? payload.alias : "",
        longTermGoal:
          typeof payload.longTermGoal === "string"
            ? payload.longTermGoal
            : "",
        name: row.name,
        description: row.description ?? "",
        active: row.active,
        createdAt:
          typeof payload.createdAt === "string" && payload.createdAt
            ? payload.createdAt
            : DEFAULT_STRATEGIC_GOALS[0].createdAt,
        updatedAt:
          typeof payload.updatedAt === "string" && payload.updatedAt
            ? payload.updatedAt
            : DEFAULT_STRATEGIC_GOALS[0].updatedAt,
      }
    })

    const existingState = stateRes.rows[0]?.state_json ?? null
    const existingDeletedGoals =
      existingState?.deletedGoalIds &&
      typeof existingState.deletedGoalIds === "object"
        ? (existingState.deletedGoalIds as Record<string, string>)
        : null
    const hasBlockingTombstone = existingDeletedGoals
      ? OFFICIAL_STRATEGIC_GOAL_IDS.some((id) => id in existingDeletedGoals)
      : false

    const tableAlreadyOfficial =
      isExactOfficialStrategicGoalsList(currentTableGoals)
    const stateAlreadyOfficial =
      !existingState ||
      (isExactOfficialStrategicGoalsList(existingState.strategicGoals) &&
        !hasBlockingTombstone)

    if (tableAlreadyOfficial && stateAlreadyOfficial) {
      await client.query(
        `
        INSERT INTO sipetri_app_meta (key, value, updated_at)
        VALUES ($1, $2::jsonb, NOW())
        ON CONFLICT (key) DO NOTHING
        `,
        [
          STRATEGIC_GOALS_MIGRATION_META_KEY,
          JSON.stringify({
            migrated: true,
            version: 1,
            count: DEFAULT_STRATEGIC_GOALS.length,
            unchanged: true,
          }),
        ],
      )
      if (hasConnect) await client.query("COMMIT")
      return 0
    }

    if (!tableAlreadyOfficial) {
      if (currentTableGoals.length > 0) {
        await client.query(
          "DELETE FROM sipetri_strategic_goals WHERE NOT (id = ANY($1::text[]))",
          [[...OFFICIAL_STRATEGIC_GOAL_IDS]],
        )
      }
      await client.query(
        `
        INSERT INTO sipetri_strategic_goals (id, code, name, description, active, payload, updated_at)
        SELECT v.id, v.code, v.name, v.description, v.active, v.payload::jsonb, NOW()
        FROM UNNEST(
          $1::text[], $2::text[], $3::text[], $4::text[], $5::boolean[], $6::text[]
        ) AS v(id, code, name, description, active, payload)
        ON CONFLICT (id) DO UPDATE SET
          code = EXCLUDED.code,
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          active = EXCLUDED.active,
          payload = EXCLUDED.payload,
          updated_at = NOW()
        `,
        [
          DEFAULT_STRATEGIC_GOALS.map((g) => g.id),
          DEFAULT_STRATEGIC_GOALS.map((g) => g.code),
          DEFAULT_STRATEGIC_GOALS.map((g) => g.name),
          DEFAULT_STRATEGIC_GOALS.map((g) => g.description ?? ""),
          DEFAULT_STRATEGIC_GOALS.map((g) => g.active !== false),
          DEFAULT_STRATEGIC_GOALS.map((g) => JSON.stringify(g)),
        ],
      )
    }

    if (existingState && !stateAlreadyOfficial) {
      const nextState: PersistedReportingState = {
        ...existingState,
        strategicGoals: structuredClone(DEFAULT_STRATEGIC_GOALS),
      }
      if (existingDeletedGoals) {
        const cleanedDeleted = { ...existingDeletedGoals }
        for (const officialId of OFFICIAL_STRATEGIC_GOAL_IDS) {
          delete cleanedDeleted[officialId]
        }
        nextState.deletedGoalIds = cleanedDeleted
      }
      await client.query(
        `
        UPDATE sipetri_app_state
        SET state_json = $1::jsonb, version = version + 1, updated_at = NOW()
        WHERE id = 'primary'
        `,
        [JSON.stringify(nextState)],
      )
    }

    await client.query(
      `
      INSERT INTO sipetri_app_meta (key, value, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (key) DO NOTHING
      `,
      [
        STRATEGIC_GOALS_MIGRATION_META_KEY,
        JSON.stringify({
          migrated: true,
          version: 1,
          count: DEFAULT_STRATEGIC_GOALS.length,
        }),
      ],
    )

    if (hasConnect) await client.query("COMMIT")
    return DEFAULT_STRATEGIC_GOALS.length
  } catch (error) {
    if (hasConnect) await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function seedDefaultStrategicGoalsIfEmpty(
  pool: pg.Pool,
): Promise<number> {
  return ensureOfficialStrategicGoals2026(pool)
}

export async function verifyStoredUserCredentials(
  pool: pg.Pool,
  rawUsername: string,
  password: string,
): Promise<
  | { ok: true; username: string; session: AuthSession }
  | { ok: false; error: string }
> {
  const cleaned = rawUsername.trim().toLowerCase()
  if (!cleaned) {
    return {
      ok: false,
      error: "Masukkan username dan kata sandi terlebih dahulu.",
    }
  }

  const staticPreview = resolveAccountPreview(cleaned)
  const candidates = Array.from(
    new Set([
      cleaned,
      ...(staticPreview ? [staticPreview.username.toLowerCase()] : []),
    ]),
  )

  const dbRes = await pool.query<StoredUserRow>(
    `SELECT * FROM sipetri_users
     WHERE LOWER(username) = ANY($1::text[]) OR LOWER(sub_unit) = $2
     ORDER BY CASE WHEN LOWER(username) = ANY($1::text[]) THEN 0 ELSE 1 END ASC
     LIMIT 1`,
    [candidates, cleaned],
  )
  const row = dbRes.rows[0]
  if (!row) {
    return {
      ok: false,
      error: "Username atau kata sandi tidak sesuai.",
    }
  }
  if (!row.active) {
    return {
      ok: false,
      error:
        "Akun sedang dinonaktifkan oleh Admin. Hubungi Admin untuk mengaktifkan kembali.",
    }
  }
  if (!verifyPassword(password, row.password_hash)) {
    return { ok: false, error: "Username atau kata sandi tidak sesuai." }
  }

  const account = mapUserRowToManagedAccount(row)
  const { active: _active, isCustom: _custom, updatedAt: _u, ...summary } =
    account
  return {
    ok: true,
    username: row.username,
    session: {
      ...summary,
      tokenVersion: account.tokenVersion ?? 1,
      loggedInAt: new Date().toISOString(),
    },
  }
}

export async function listManagedUsers(
  pool: pg.Pool,
  options?: { activeOnly?: boolean },
): Promise<ManagedUserAccount[]> {
  const where = options?.activeOnly ? "WHERE active = TRUE" : ""
  const res = await pool.query<StoredUserRow>(
    `
    SELECT * FROM sipetri_users
    ${where}
    ORDER BY
      CASE role WHEN 'admin' THEN 0 WHEN 'pimpinan' THEN 1 ELSE 2 END ASC,
      tier ASC,
      sub_unit ASC,
      username ASC
    `,
  )
  return res.rows.map(mapUserRowToManagedAccount)
}

export async function getManagedUser(
  pool: pg.Pool,
  username: string,
): Promise<ManagedUserAccount | null> {
  const res = await pool.query<StoredUserRow>(
    "SELECT * FROM sipetri_users WHERE LOWER(username) = $1 LIMIT 1",
    [username.trim().toLowerCase()],
  )
  return res.rows[0] ? mapUserRowToManagedAccount(res.rows[0]) : null
}

export async function createManagedUser(
  pool: pg.Pool,
  input: {
    username: string
    password: string
    role: UserRole
    displayName: string
    parentUnit?: string
    subUnit?: string
    unitCode?: string
    tier?: OrgTier
    tierLabel?: string
    positionTitle?: string
    hierarchyPath?: string[]
    monitoredSubUnits?: string[]
    active?: boolean
  },
): Promise<ManagedUserAccount> {
  const username = input.username.trim().toLowerCase()
  if (!/^[a-z0-9._-]{2,40}$/.test(username)) {
    throw new Error(
      "Username harus 2 sampai 40 karakter (huruf kecil, angka, titik, garis bawah, atau tanda hubung).",
    )
  }
  if (!input.password || input.password.length < 6) {
    throw new Error("Kata sandi wajib minimal 6 karakter.")
  }
  const displayName = input.displayName.trim()
  if (!displayName) {
    throw new Error("Nama tampilan unit/pengguna wajib diisi.")
  }

  const requestedSub = (input.subUnit ?? "").trim()
  const staticPreview =
    (requestedSub ? resolveAccountPreview(requestedSub) : undefined) ??
    resolveAccountPreview(username)
  const role: UserRole =
    input.role === "admin" || input.role === "pimpinan" ? input.role : "staff"
  const subUnit = (
    requestedSub ||
    staticPreview?.subUnit ||
    (role === "admin" ? "" : username.toUpperCase())
  ).trim()

  if (role !== "admin" && !subUnit) {
    throw new Error("Kode / nama unit wajib diisi untuk akun non-Admin.")
  }

  let parentUnit = ""
  if (role !== "admin") {
    const rawParent = (
      input.parentUnit ??
      staticPreview?.parentUnit ??
      ""
    ).trim()
    if (!rawParent && subUnit.toLowerCase() === "rektor") {
      parentUnit = "Rektor"
    } else if (!rawParent) {
      throw new Error(
        "Induk unit / atasan wajib dipilih agar akun terpetakan ke Dashboard, Monitoring, dan Pimpinan/Rektor.",
      )
    } else {
      const parentPreview = resolveAccountPreview(rawParent)
      const parentCanonical = parentPreview?.subUnit
      if (parentCanonical) {
        parentUnit = parentCanonical
      } else {
        const parentCheck = await pool.query<StoredUserRow>(
          `SELECT * FROM sipetri_users WHERE active = TRUE AND role <> 'admin' AND (LOWER(sub_unit) = $1 OR LOWER(username) = $1) LIMIT 1`,
          [rawParent.toLowerCase()],
        )
        const parentRow = parentCheck.rows[0]
        if (!parentRow) {
          throw new Error(
            `Induk unit "${rawParent}" tidak ditemukan di struktur organisasi ITPLN. Pilih induk/atasan yang terdaftar.`,
          )
        }
        parentUnit = parentRow.sub_unit || rawParent
      }
      if (
        subUnit.toLowerCase() !== "rektor" &&
        parentUnit.toLowerCase() === subUnit.toLowerCase()
      ) {
        throw new Error(
          "Induk unit / atasan tidak boleh sama dengan unit itu sendiri.",
        )
      }
    }
  }

  const unitCode = (
    input.unitCode ??
    staticPreview?.unitCode ??
    (role === "admin" ? "ADM" : "-")
  ).trim()
  const tier: OrgTier =
    input.tier ?? staticPreview?.tier ?? (role === "pimpinan" ? 2 : 3)
  const tierLabel =
    role === "admin"
      ? "Admin"
      : input.tierLabel?.trim() ||
        staticPreview?.tierLabel ||
        (tier === 1 ? "Pimpinan" : tier === 2 ? "Manajemen Atas" : "Unit Kerja")
  const positionTitle = (
    role === "admin"
      ? "Admin"
      : input.positionTitle ?? staticPreview?.positionTitle ?? "Kepala Unit"
  ).trim()
  const parentStaticPreview =
    role !== "admin" && parentUnit ? resolveAccountPreview(parentUnit) : undefined
  const computedHierarchy =
    role === "admin"
      ? ["Admin"]
      : staticPreview?.hierarchyPath &&
          (!parentUnit ||
            parentUnit.toLowerCase() ===
              (staticPreview.parentUnit || "").toLowerCase() ||
            subUnit.toLowerCase() === "rektor")
        ? staticPreview.hierarchyPath
        : parentStaticPreview?.hierarchyPath
          ? Array.from(new Set([...parentStaticPreview.hierarchyPath, subUnit]))
          : parentUnit && parentUnit !== subUnit
            ? ["Rektor", parentUnit, subUnit]
            : [subUnit || displayName]
  const hierarchyPath =
    role === "admin"
      ? ["Admin"]
      : input.hierarchyPath && input.hierarchyPath.length > 0
        ? input.hierarchyPath
        : computedHierarchy
  const monitoredSubUnits =
    input.monitoredSubUnits && input.monitoredSubUnits.length > 0
      ? input.monitoredSubUnits
      : staticPreview?.monitoredSubUnits ?? []

  const existing = await pool.query(
    "SELECT 1 FROM sipetri_users WHERE LOWER(username) = $1",
    [username],
  )
  if ((existing.rowCount ?? 0) > 0) {
    throw new Error(`Username "${username}" sudah terdaftar.`)
  }

  const passwordHash = hashPassword(input.password)
  const res = await pool.query<StoredUserRow>(
    `
    INSERT INTO sipetri_users (
      username, password_hash, role, display_name, parent_unit, sub_unit,
      unit_code, tier, tier_label, position_title, hierarchy_path,
      monitored_sub_units, is_custom, active, created_at, updated_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, TRUE, $13, NOW(), NOW())
    RETURNING *
    `,
    [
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
      JSON.stringify(hierarchyPath),
      JSON.stringify(monitoredSubUnits),
      input.active !== false,
    ],
  )
  return mapUserRowToManagedAccount(res.rows[0])
}

export async function updateManagedUser(
  pool: pg.Pool,
  rawUsername: string,
  patch: {
    displayName?: string
    role?: UserRole
    parentUnit?: string
    subUnit?: string
    unitCode?: string
    tier?: OrgTier
    tierLabel?: string
    positionTitle?: string
    hierarchyPath?: string[]
    monitoredSubUnits?: string[]
    active?: boolean
    newPassword?: string
  },
): Promise<ManagedUserAccount> {
  const username = rawUsername.trim().toLowerCase()
  const existingRes = await pool.query<StoredUserRow>(
    "SELECT * FROM sipetri_users WHERE LOWER(username) = $1 LIMIT 1",
    [username],
  )
  const existing = existingRes.rows[0]
  if (!existing) {
    throw new Error(`Akun "${username}" tidak ditemukan.`)
  }

  if (patch.newPassword !== undefined && patch.newPassword !== "") {
    if (patch.newPassword.length < 6) {
      throw new Error("Kata sandi baru wajib minimal 6 karakter.")
    }
  }

  const nextPasswordHash =
    patch.newPassword && patch.newPassword.length >= 6
      ? hashPassword(patch.newPassword)
      : existing.password_hash
  const nextActive =
    patch.active !== undefined ? patch.active : existing.active
  const nextRole = patch.role ?? existing.role
  const nextSubUnit =
    nextRole === "admin"
      ? ""
      : patch.subUnit !== undefined
        ? patch.subUnit.trim()
        : existing.sub_unit
  let nextParentUnit =
    nextRole === "admin"
      ? ""
      : patch.parentUnit !== undefined
        ? patch.parentUnit.trim()
        : existing.parent_unit

  const mappingChanged =
    nextRole !== "admin" &&
    (patch.parentUnit !== undefined ||
      patch.subUnit !== undefined ||
      (patch.role !== undefined && existing.role === "admin"))

  if (mappingChanged) {
    if (!nextSubUnit) {
      throw new Error("Kode / nama unit wajib diisi untuk akun non-Admin.")
    }
    if (!nextParentUnit && nextSubUnit.toLowerCase() === "rektor") {
      nextParentUnit = "Rektor"
    } else if (!nextParentUnit) {
      throw new Error(
        "Induk unit / atasan wajib dipilih agar akun terpetakan ke Dashboard, Monitoring, dan Pimpinan/Rektor.",
      )
    } else {
      const parentPreview = resolveAccountPreview(nextParentUnit)
      if (parentPreview?.subUnit) {
        nextParentUnit = parentPreview.subUnit
      } else {
        const parentCheck = await pool.query<StoredUserRow>(
          `SELECT * FROM sipetri_users WHERE active = TRUE AND role <> 'admin' AND (LOWER(sub_unit) = $1 OR LOWER(username) = $1) LIMIT 1`,
          [nextParentUnit.toLowerCase()],
        )
        if (!parentCheck.rows[0]) {
          throw new Error(
            `Induk unit "${nextParentUnit}" tidak ditemukan di struktur organisasi ITPLN.`,
          )
        }
        nextParentUnit = parentCheck.rows[0].sub_unit || nextParentUnit
      }
      if (
        nextSubUnit.toLowerCase() !== "rektor" &&
        nextParentUnit.toLowerCase() === nextSubUnit.toLowerCase()
      ) {
        throw new Error(
          "Induk unit / atasan tidak boleh sama dengan unit itu sendiri.",
        )
      }
    }
  }

  let nextHierarchyPath: string[] = Array.isArray(existing.hierarchy_path)
    ? existing.hierarchy_path
    : []
  if (nextRole === "admin") {
    nextHierarchyPath = ["Admin"]
  } else if (patch.hierarchyPath && patch.hierarchyPath.length > 0) {
    nextHierarchyPath = patch.hierarchyPath
  } else if (mappingChanged) {
    const parentPreview = resolveAccountPreview(nextParentUnit)
    nextHierarchyPath = parentPreview?.hierarchyPath
      ? Array.from(new Set([...parentPreview.hierarchyPath, nextSubUnit]))
      : nextParentUnit && nextParentUnit !== nextSubUnit
        ? ["Rektor", nextParentUnit, nextSubUnit]
        : [nextSubUnit]
  }

  const nextMonitoredSubUnits: string[] =
    nextRole === "admin"
      ? []
      : patch.monitoredSubUnits !== undefined
        ? patch.monitoredSubUnits
        : Array.isArray(existing.monitored_sub_units)
          ? existing.monitored_sub_units
          : []

  const shouldRevokeSessions =
    Boolean(patch.newPassword && patch.newPassword.length >= 6) ||
    !nextActive ||
    nextRole !== existing.role ||
    nextSubUnit !== existing.sub_unit ||
    nextParentUnit !== existing.parent_unit

  const res = await pool.query<StoredUserRow>(
    `
    UPDATE sipetri_users
    SET
      password_hash = $2,
      role = $3,
      display_name = $4,
      parent_unit = $5,
      sub_unit = $6,
      unit_code = $7,
      tier = $8,
      tier_label = $9,
      position_title = $10,
      active = $11,
      token_version = CASE WHEN $12::boolean THEN COALESCE(token_version, 1) + 1 ELSE COALESCE(token_version, 1) END,
      hierarchy_path = $13::jsonb,
      monitored_sub_units = $14::jsonb,
      updated_at = NOW()
    WHERE LOWER(username) = $1
    RETURNING *
    `,
    [
      username,
      nextPasswordHash,
      nextRole,
      patch.displayName?.trim() || existing.display_name,
      nextParentUnit,
      nextSubUnit,
      patch.unitCode !== undefined ? patch.unitCode.trim() : existing.unit_code,
      patch.tier ?? existing.tier ?? 3,
      nextRole === "admin"
        ? "Admin"
        : patch.tierLabel?.trim() || existing.tier_label,
      nextRole === "admin"
        ? "Admin"
        : patch.positionTitle !== undefined
          ? patch.positionTitle.trim()
          : existing.position_title,
      nextActive,
      shouldRevokeSessions,
      JSON.stringify(nextHierarchyPath),
      JSON.stringify(nextMonitoredSubUnits),
    ],
  )
  return mapUserRowToManagedAccount(res.rows[0])
}

export async function changeOwnPassword(
  pool: pg.Pool,
  rawUsername: string,
  currentPassword: string,
  newPassword: string,
): Promise<
  | { ok: true; tokenVersion: number; account: ManagedUserAccount }
  | { ok: false; error: string }
> {
  const username = rawUsername.trim().toLowerCase()
  if (!currentPassword || !newPassword) {
    return {
      ok: false,
      error: "Masukkan kata sandi saat ini dan kata sandi baru terlebih dahulu.",
    }
  }
  if (newPassword.length < 6) {
    return { ok: false, error: "Kata sandi baru wajib minimal 6 karakter." }
  }
  if (currentPassword === newPassword) {
    return {
      ok: false,
      error: "Kata sandi baru harus berbeda dari kata sandi saat ini.",
    }
  }

  const res = await pool.query<StoredUserRow>(
    "SELECT * FROM sipetri_users WHERE LOWER(username) = $1 LIMIT 1",
    [username],
  )
  const row = res.rows[0]
  if (!row || !row.active) {
    return { ok: false, error: "Akun tidak ditemukan atau dinonaktifkan." }
  }
  if (!verifyPassword(currentPassword, row.password_hash)) {
    return { ok: false, error: "Kata sandi saat ini tidak sesuai." }
  }

  const nextHash = hashPassword(newPassword)
  const updatedRes = await pool.query<StoredUserRow>(
    `UPDATE sipetri_users
     SET password_hash = $2,
         token_version = COALESCE(token_version, 1) + 1,
         updated_at = NOW()
     WHERE LOWER(username) = $1
     RETURNING *`,
    [username, nextHash],
  )
  const updatedRow = updatedRes.rows[0] ?? {
    ...row,
    password_hash: nextHash,
    token_version: Number(row.token_version ?? 1) + 1,
  }
  const account = mapUserRowToManagedAccount(updatedRow)
  return {
    ok: true,
    tokenVersion: account.tokenVersion ?? Number(row.token_version ?? 1) + 1,
    account,
  }
}

export async function deleteManagedUser(
  pool: pg.Pool,
  rawUsername: string,
): Promise<{ deleted: boolean; account: ManagedUserAccount | null }> {
  const username = rawUsername.trim().toLowerCase()
  const res = await pool.query<StoredUserRow>(
    "DELETE FROM sipetri_users WHERE LOWER(username) = $1 RETURNING *",
    [username],
  )
  const row = res.rows[0]
  return {
    deleted: Boolean(row),
    account: row ? mapUserRowToManagedAccount(row) : null,
  }
}

export async function saveEvidenceFile(
  pool: pg.Pool,
  input: {
    filename: string
    mimeType: string
    sizeBytes: number
    dataBase64: string
    uploadedBy: string
    unitCode: string
  },
): Promise<EvidenceAttachment> {
  const id = `evd_${randomUUID().replace(/-/g, "").slice(0, 16)}`
  const res = await pool.query<{
    id: string
    filename: string
    mime_type: string
    size_bytes: number
    uploaded_by: string
    verified: boolean
    created_at: Date
  }>(
    `
    INSERT INTO sipetri_evidence_files (
      id, filename, mime_type, size_bytes, data_base64, uploaded_by, unit_code
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    RETURNING id, filename, mime_type, size_bytes, uploaded_by, verified, created_at
    `,
    [
      id,
      input.filename,
      input.mimeType,
      input.sizeBytes,
      input.dataBase64,
      input.uploadedBy,
      input.unitCode,
    ],
  )
  const row = res.rows[0]
  return {
    id: row.id,
    name: row.filename,
    mimeType: row.mime_type,
    size: row.size_bytes,
    url: `/api/evidence/${row.id}`,
    uploadedAt: row.created_at.toISOString(),
    uploadedBy: row.uploaded_by,
    verified: row.verified,
  }
}

export async function getEvidenceFile(
  pool: pg.Pool,
  id: string,
): Promise<{
  id: string
  filename: string
  mimeType: string
  sizeBytes: number
  dataBase64: string
  uploadedBy: string
  unitCode: string
  verified: boolean
  verifiedBy: string
  verifiedAt: string | null
  createdAt: string
} | null> {
  const res = await pool.query<{
    id: string
    filename: string
    mime_type: string
    size_bytes: number
    data_base64: string
    uploaded_by: string
    unit_code: string
    verified: boolean
    verified_by: string
    verified_at: Date | null
    created_at: Date
  }>("SELECT * FROM sipetri_evidence_files WHERE id = $1 LIMIT 1", [id])
  const row = res.rows[0]
  if (!row) return null
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    dataBase64: row.data_base64,
    uploadedBy: row.uploaded_by,
    unitCode: row.unit_code,
    verified: Boolean(row.verified),
    verifiedBy: row.verified_by || "",
    verifiedAt: row.verified_at ? row.verified_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  }
}

export async function verifyEvidenceFile(
  pool: pg.Pool,
  id: string,
  verified: boolean,
  actorName: string,
): Promise<EvidenceAttachment | null> {
  const res = await pool.query<{
    id: string
    filename: string
    mime_type: string
    size_bytes: number
    uploaded_by: string
    verified: boolean
    verified_by: string
    verified_at: Date | null
    created_at: Date
  }>(
    `
    UPDATE sipetri_evidence_files
    SET verified = $2, verified_by = $3, verified_at = CASE WHEN $2 THEN NOW() ELSE NULL END
    WHERE id = $1
    RETURNING id, filename, mime_type, size_bytes, uploaded_by, verified, verified_by, verified_at, created_at
    `,
    [id, verified, verified ? actorName : ""],
  )
  const row = res.rows[0]
  if (!row) return null
  return {
    id: row.id,
    name: row.filename,
    mimeType: row.mime_type,
    size: row.size_bytes,
    url: `/api/evidence/${row.id}`,
    uploadedAt: row.created_at.toISOString(),
    uploadedBy: row.uploaded_by,
    verified: row.verified,
    verifiedBy: row.verified_by || undefined,
    verifiedAt: row.verified_at ? row.verified_at.toISOString() : undefined,
  }
}

export async function deleteEvidenceFile(
  pool: pg.Pool,
  id: string,
): Promise<boolean> {
  const res = await pool.query(
    "DELETE FROM sipetri_evidence_files WHERE id = $1",
    [id],
  )
  return (res.rowCount ?? 0) > 0
}

export type AuditLogInput = {
  action: string
  entityType: string
  entityId?: string
  actorUsername?: string
  actorName?: string
  actorRole?: string
  summary: string
  details?: Record<string, unknown>
}

export async function appendAuditLog(
  pool: pg.Pool | pg.PoolClient,
  input: AuditLogInput,
  options?: { skipPrune?: boolean },
): Promise<AuditLogEntry> {
  const id = `aud_${randomUUID().replace(/-/g, "").slice(0, 16)}`
  const res = await pool.query<{
    id: string
    action: string
    entity_type: string
    entity_id: string
    actor_username: string
    actor_name: string
    actor_role: string
    summary: string
    details: Record<string, unknown>
    created_at: Date
  }>(
    `
    INSERT INTO sipetri_audit_logs (
      id, action, entity_type, entity_id, actor_username, actor_name, actor_role, summary, details
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
    RETURNING *
    `,
    [
      id,
      input.action,
      input.entityType,
      input.entityId ?? "",
      input.actorUsername ?? "",
      input.actorName ?? "Sistem",
      input.actorRole ?? "",
      input.summary,
      JSON.stringify(input.details ?? {}),
    ],
  )
  if (!options?.skipPrune) {
    await pool
      .query(
        `
        DELETE FROM sipetri_audit_logs
        WHERE id IN (
          SELECT id FROM sipetri_audit_logs
          ORDER BY created_at DESC
          OFFSET 500
        )
        `,
      )
      .catch(() => {})
  }
  const row = res.rows[0]
  return {
    id: row.id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    actorUsername: row.actor_username,
    actorName: row.actor_name,
    actorRole: row.actor_role,
    summary: row.summary,
    details: row.details ?? {},
    createdAt: row.created_at.toISOString(),
  }
}

export async function listAuditLogs(
  pool: pg.Pool,
  limit = 100,
): Promise<AuditLogEntry[]> {
  const safeLimit = Math.min(200, Math.max(1, limit))
  const res = await pool.query<{
    id: string
    action: string
    entity_type: string
    entity_id: string
    actor_username: string
    actor_name: string
    actor_role: string
    summary: string
    details: Record<string, unknown>
    created_at: Date
  }>(
    `
    SELECT * FROM sipetri_audit_logs
    ORDER BY created_at DESC
    LIMIT $1
    `,
    [safeLimit],
  )
  return res.rows.map((row) => ({
    id: row.id,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    actorUsername: row.actor_username,
    actorName: row.actor_name,
    actorRole: row.actor_role,
    summary: row.summary,
    details: row.details ?? {},
    createdAt: row.created_at.toISOString(),
  }))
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

type ExtractedAnnualTargetRow = {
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
}

function buildNonDraftPeriodSlots(records: HistoryRecord[]): Set<string> {
  const slots = new Set<string>()
  for (const r of records) {
    if (!r || r.status === "Draf" || r.unsubmittedClosed) continue
    const periodText = String(r.period ?? "").trim()
    if (!periodText) continue
    if (r.type === "Sasaran Kinerja") {
      const m = periodText.match(/^Tahun\s+(\d{4})\b/i)
      if (m) slots.add(`${m[1]}-annual`)
    } else if (r.type === "Laporan Triwulan") {
      const m = periodText.match(/^Triwulan\s+(IV|III|II|I)\b.*\b(\d{4})\b/i)
      if (m) slots.add(`${m[2]}-${m[1].toUpperCase()}`)
    }
  }
  return slots
}

const ISO_YMD_RE = /^\d{4}-\d{2}-\d{2}$/

function preserveOriginalDatesOnPeriods(
  curPeriodsRaw: Record<string, unknown>,
  nextPeriodsRaw: Record<string, unknown>,
  nonDraftSlots: Set<string>,
): { periods: Record<string, unknown>; adjusted: boolean } {
  const nextPeriods: Record<string, unknown> = { ...nextPeriodsRaw }
  let adjusted = false
  for (const [key, incVal] of Object.entries(nextPeriods)) {
    const curVal = curPeriodsRaw[key]
    if (
      !curVal ||
      typeof curVal !== "object" ||
      !incVal ||
      typeof incVal !== "object"
    ) {
      continue
    }
    const curObj = curVal as Record<string, unknown>
    const incObj = incVal as Record<string, unknown>
    const incStart = String(incObj.startDate ?? "").trim()
    const incDeadline = String(incObj.deadline ?? "").trim()
    const incOrigStart = String(incObj.originalStartDate ?? "").trim()
    const incOrigDeadline = String(incObj.originalDeadline ?? "").trim()
    const curStart = String(curObj.startDate ?? "").trim()
    const curDeadline = String(curObj.deadline ?? "").trim()
    const curOrigStart = String(curObj.originalStartDate ?? "").trim()
    const curOrigDeadline = String(curObj.originalDeadline ?? "").trim()

    const isFullyBlanked =
      !incObj.open && !incObj.closedByAdmin && !incStart && !incDeadline
    if (isFullyBlanked && !nonDraftSlots.has(key)) continue

    const baseOrigStart = curOrigStart || curStart || incOrigStart
    const baseOrigDeadline = curOrigDeadline || curDeadline || incOrigDeadline
    const origStart =
      incStart &&
      baseOrigStart &&
      ISO_YMD_RE.test(incStart) &&
      ISO_YMD_RE.test(baseOrigStart) &&
      incStart < baseOrigStart
        ? incStart
        : baseOrigStart || incStart
    const origDeadline =
      incDeadline &&
      baseOrigDeadline &&
      ISO_YMD_RE.test(incDeadline) &&
      ISO_YMD_RE.test(baseOrigDeadline) &&
      incDeadline < baseOrigDeadline
        ? incDeadline
        : baseOrigDeadline || incDeadline

    if (
      (origStart && origStart !== incOrigStart) ||
      (origDeadline && origDeadline !== incOrigDeadline)
    ) {
      nextPeriods[key] = {
        ...incObj,
        ...(origStart ? { originalStartDate: origStart } : {}),
        ...(origDeadline ? { originalDeadline: origDeadline } : {}),
      }
      adjusted = true
    }
  }
  return { periods: nextPeriods, adjusted }
}

function extractAnnualTargetRowsForRecords(
  records: HistoryRecord[],
  goals: MasterStrategicGoal[],
  fallbackYear: string,
): { targetRows: ExtractedAnnualTargetRow[]; targetJsonByKey: Map<string, string> } {
  const goalById = new Map<string, MasterStrategicGoal>()
  const goalByName = new Map<string, MasterStrategicGoal>()
  for (const goal of goals) {
    if (!goal || typeof goal.id !== "string" || !goal.id.trim()) continue
    goalById.set(goal.id, goal)
    goalByName.set(goal.name.trim().toLowerCase(), goal)
  }
  const seenTargetKeys = new Set<string>()
  const targetRows: ExtractedAnnualTargetRow[] = []
  const targetJsonByKey = new Map<string, string>()

  for (const record of records) {
    if (!record || record.type !== "Sasaran Kinerja") continue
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
      if (!strategicGoalName && !item.program.trim() && !item.target.trim()) {
        return
      }
      const matchedGoal =
        goalByName.get(strategicGoalName.toLowerCase()) ??
        (item.strategicGoalId ? goalById.get(item.strategicGoalId) : undefined)

      const baseKey = `${record.id}:${item.criteriaId || "c"}:${item.strategyId || "s"}:${item.programId || "p"}:${item.targetId || index}`
      const targetKey = seenTargetKeys.has(baseKey) ? `${baseKey}#${index}` : baseKey
      seenTargetKeys.add(targetKey)

      const row: ExtractedAnnualTargetRow = {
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
      }
      targetRows.push(row)
      targetJsonByKey.set(targetKey, canonicalJson(row))
    })
  }
  return { targetRows, targetJsonByKey }
}

function pruneAuditLogsAsync(pool: pg.Pool): void {
  void pool
    .query(
      `
      DELETE FROM sipetri_audit_logs
      WHERE id IN (
        SELECT id FROM sipetri_audit_logs
        ORDER BY created_at DESC
        OFFSET 500
      )
      `,
    )
    .catch(() => {})
}

function extractNormalizedStateRows(state: PersistedReportingState): {
  goals: MasterStrategicGoal[]
  goalJsonById: Map<string, string>
  records: HistoryRecord[]
  recordJsonById: Map<string, string>
  targetRows: ExtractedAnnualTargetRow[]
  targetJsonByKey: Map<string, string>
  goalsFp: string
  targetsFp: string
} {
  const rawGoals = Array.isArray(state.strategicGoals)
    ? state.strategicGoals
    : []
  const uniqueGoalMap = new Map<string, MasterStrategicGoal>()
  for (const goal of rawGoals) {
    if (goal && typeof goal.id === "string" && goal.id.trim()) {
      uniqueGoalMap.set(goal.id, goal)
    }
  }
  const goals = Array.from(uniqueGoalMap.values())
  const goalById = new Map<string, MasterStrategicGoal>()
  const goalByName = new Map<string, MasterStrategicGoal>()
  const goalJsonById = new Map<string, string>()
  for (const goal of goals) {
    goalById.set(goal.id, goal)
    goalByName.set(goal.name.trim().toLowerCase(), goal)
    goalJsonById.set(goal.id, canonicalJson(goal))
  }

  const rawRecords = Array.isArray(state.records) ? state.records : []
  const uniqueRecordMap = new Map<string, HistoryRecord>()
  for (const record of rawRecords) {
    if (record && typeof record.id === "string" && record.id.trim()) {
      uniqueRecordMap.set(record.id, record)
    }
  }
  const records = Array.from(uniqueRecordMap.values())
  const recordJsonById = new Map<string, string>()
  for (const record of records) {
    recordJsonById.set(record.id, canonicalJson(record))
  }

  const fallbackYear = typeof state.year === "string" ? state.year : "2026"
  const { targetRows, targetJsonByKey } = extractAnnualTargetRowsForRecords(
    records,
    goals,
    fallbackYear,
  )

  const goalsFp = computeDatasetFingerprint(
    [...goals]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((g) => ({
        id: g.id,
        code: g.code,
        alias: normalizeStrategicGoalAlias(g.alias),
        longTermGoal: (g.longTermGoal ?? "").trim(),
        name: g.name,
        description: g.description ?? "",
        active: g.active !== false,
      })),
  )

  const targetsFp = computeDatasetFingerprint(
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

  return {
    goals,
    goalJsonById,
    records,
    recordJsonById,
    targetRows,
    targetJsonByKey,
    goalsFp,
    targetsFp,
  }
}

export class StateConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StateConflictError"
  }
}

function serializeStateWithoutWriteIds(state: PersistedReportingState): string {
  const { _lastWriteIds: _ignored, ...rest } = state
  return canonicalJson(rest)
}

async function upsertGoalsBatch(
  client: pg.PoolClient,
  changedGoals: MasterStrategicGoal[],
  goalJsonById?: Map<string, string>,
): Promise<void> {
  if (changedGoals.length === 0) return
  await client.query(
    `
    INSERT INTO sipetri_strategic_goals (id, code, name, description, active, payload, updated_at)
    SELECT v.id, v.code, v.name, v.description, v.active, v.payload::jsonb, NOW()
    FROM UNNEST(
      $1::text[], $2::text[], $3::text[], $4::text[], $5::boolean[], $6::text[]
    ) AS v(id, code, name, description, active, payload)
    ON CONFLICT (id) DO UPDATE SET
      code = EXCLUDED.code,
      name = EXCLUDED.name,
      description = EXCLUDED.description,
      active = EXCLUDED.active,
      payload = EXCLUDED.payload,
      updated_at = NOW()
    `,
    [
      changedGoals.map((g) => g.id),
      changedGoals.map((g) => g.code),
      changedGoals.map((g) => g.name),
      changedGoals.map((g) => g.description ?? ""),
      changedGoals.map((g) => g.active !== false),
      changedGoals.map((g) => goalJsonById?.get(g.id) ?? JSON.stringify(g)),
    ],
  )
}

async function upsertDocumentsBatch(
  client: pg.PoolClient,
  changedRecords: HistoryRecord[],
  fallbackYear: string,
  recordJsonById?: Map<string, string>,
): Promise<void> {
  if (changedRecords.length === 0) return
  const docIds: string[] = []
  const docTypes: string[] = []
  const docYears: string[] = []
  const docPeriods: string[] = []
  const docUnits: string[] = []
  const docParentUnits: string[] = []
  const docSubUnits: string[] = []
  const docStatuses: string[] = []
  const docProgresses: number[] = []
  const docSentAts: string[] = []
  const docPayloads: string[] = []

  for (const record of changedRecords) {
    const org = resolveOrganization(record)
    const docYear = extractRecordYear(record.period || "", fallbackYear)
    const rawProgress = Number(record.progress)
    const numericProgress = Number.isFinite(rawProgress)
      ? Math.max(-9999.99, Math.min(9999.99, Math.round(rawProgress * 100) / 100))
      : 0
    docIds.push(record.id)
    docTypes.push(record.type)
    docYears.push(docYear)
    docPeriods.push(record.period)
    docUnits.push(record.unit)
    docParentUnits.push(org?.parentUnit ?? record.parentUnit ?? "")
    docSubUnits.push(org?.subUnit ?? record.subUnit ?? record.unit)
    docStatuses.push(record.status)
    docProgresses.push(numericProgress)
    docSentAts.push(record.sentAt ?? "")
    docPayloads.push(recordJsonById?.get(record.id) ?? JSON.stringify(record))
  }

  await client.query(
    `
    INSERT INTO sipetri_documents (
      id, doc_type, year, period, unit, parent_unit, sub_unit,
      status, progress, sent_at, payload, updated_at
    )
    SELECT
      v.id, v.doc_type, v.year, v.period, v.unit, v.parent_unit, v.sub_unit,
      v.status, v.progress, v.sent_at, v.payload::jsonb, NOW()
    FROM UNNEST(
      $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
      $8::text[], $9::numeric[], $10::text[], $11::text[]
    ) AS v(
      id, doc_type, year, period, unit, parent_unit, sub_unit,
      status, progress, sent_at, payload
    )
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
      docIds,
      docTypes,
      docYears,
      docPeriods,
      docUnits,
      docParentUnits,
      docSubUnits,
      docStatuses,
      docProgresses,
      docSentAts,
      docPayloads,
    ],
  )
}

async function upsertAnnualTargetsBatch(
  client: pg.PoolClient,
  changedTargets: ExtractedAnnualTargetRow[],
): Promise<void> {
  if (changedTargets.length === 0) return
  await client.query(
    `
    INSERT INTO sipetri_annual_targets (
      target_key, record_id, year, unit_code, unit_name, official_unit_code,
      parent_unit, bidang_id, tier, tier_label, is_leader, author,
      status, strategic_goal_id, strategic_goal_code, strategic_goal,
      program_id, program_kerja, target_id, sasaran_kinerja,
      month_start, month_end, notes, captured_at, updated_at
    )
    SELECT
      v.target_key, v.record_id, v.year, v.unit_code, v.unit_name, v.official_unit_code,
      v.parent_unit, v.bidang_id, v.tier, v.tier_label, v.is_leader, v.author,
      v.status, v.strategic_goal_id, v.strategic_goal_code, v.strategic_goal,
      v.program_id, v.program_kerja, v.target_id, v.sasaran_kinerja,
      v.month_start, v.month_end, v.notes, v.captured_at, NOW()
    FROM UNNEST(
      $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
      $7::text[], $8::text[], $9::smallint[], $10::text[], $11::boolean[], $12::text[],
      $13::text[], $14::text[], $15::text[], $16::text[],
      $17::text[], $18::text[], $19::text[], $20::text[],
      $21::text[], $22::text[], $23::text[], $24::text[]
    ) AS v(
      target_key, record_id, year, unit_code, unit_name, official_unit_code,
      parent_unit, bidang_id, tier, tier_label, is_leader, author,
      status, strategic_goal_id, strategic_goal_code, strategic_goal,
      program_id, program_kerja, target_id, sasaran_kinerja,
      month_start, month_end, notes, captured_at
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
      sasaran_kinerja = EXCLUDED.sasaran_kiner,
      month_start = EXCLUDED.month_start,
      month_end = EXCLUDED.month_end,
      notes = EXCLUDED.notes,
      captured_at = EXCLUDED.captured_at,
      updated_at = NOW()
    `,
    [
      changedTargets.map((row) => row.targetKey),
      changedTargets.map((row) => row.recordId),
      changedTargets.map((row) => row.year),
      changedTargets.map((row) => row.unitCode),
      changedTargets.map((row) => row.unitName),
      changedTargets.map((row) => row.officialUnitCode),
      changedTargets.map((row) => row.parentUnit),
      changedTargets.map((row) => row.bidangId),
      changedTargets.map((row) => row.tier),
      changedTargets.map((row) => row.tierLabel),
      changedTargets.map((row) => row.isLeader),
      changedTargets.map((row) => row.author),
      changedTargets.map((row) => row.status),
      changedTargets.map((row) => row.strategicGoalId),
      changedTargets.map((row) => row.strategicGoalCode),
      changedTargets.map((row) => row.strategicGoal),
      changedTargets.map((row) => row.programId),
      changedTargets.map((row) => row.programKerja),
      changedTargets.map((row) => row.targetId),
      changedTargets.map((row) => row.sasaranKinerja),
      changedTargets.map((row) => row.monthStart),
      changedTargets.map((row) => row.monthEnd),
      changedTargets.map((row) => row.notes),
      changedTargets.map((row) => row.capturedAt),
    ],
  )
}

export async function saveReportingState(
  pool: pg.Pool,
  incomingState: PersistedReportingState | null,
  baseVersion?: number | null,
  validateBeforeWrite?: (
    incoming: PersistedReportingState,
    existing: PersistedReportingState | null,
    changedRecordIds?: Set<string>,
  ) => string | null,
  options?: {
    actorRole?: string
    actorUnit?: string
    writeId?: string
    audit?: AuditLogInput | null
    rejectStaleConflict?: boolean
    patch?: ReportingStatePatch | null
  },
): Promise<{
  updatedAt: string
  version: number
  merged: boolean
  unchanged: boolean
  serverAdjusted: boolean
  auditRecorded: boolean
  state: PersistedReportingState
  syncedTargets: number
  syncedDocuments: number
  strategicGoalsChanged: boolean
  sasaranKinerjaChanged: boolean
}> {
  const client = await pool.connect()
  let releaseErr: Error | undefined
  try {
    await client.query("BEGIN")

    const lockedRes = await client.query<{
      state_json: PersistedReportingState
      version: string | number
      updated_at: Date
    }>(
      "SELECT state_json, version, updated_at FROM sipetri_app_state WHERE id = 'primary' FOR UPDATE",
    )

    const existingRow = lockedRes.rows[0]
    const currentVersion = existingRow ? Number(existingRow.version ?? 1) : 0
    const prevWriteIds = Array.isArray(existingRow?.state_json?._lastWriteIds)
      ? existingRow.state_json._lastWriteIds.filter(
          (v): v is string => typeof v === "string" && v.length > 0,
        )
      : []
    const incomingWriteId =
      typeof options?.writeId === "string" ? options.writeId.trim().slice(0, 80) : ""

    // Idempotent retry: if this exact writeId already committed, return existing state without re-merging or duplicating audit logs.
    if (existingRow && incomingWriteId && prevWriteIds.includes(incomingWriteId)) {
      await client.query("COMMIT")
      const existingUpdatedAt =
        existingRow.updated_at instanceof Date
          ? existingRow.updated_at.toISOString()
          : new Date().toISOString()
      const docCount = Array.isArray(existingRow.state_json.records)
        ? existingRow.state_json.records.length
        : 0
      return {
        updatedAt: existingUpdatedAt,
        version: currentVersion,
        merged: false,
        unchanged: true,
        serverAdjusted: false,
        auditRecorded: false,
        state: existingRow.state_json,
        syncedTargets: 0,
        syncedDocuments: docCount,
        strategicGoalsChanged: false,
        sasaranKinerjaChanged: false,
      }
    }

    const isNonAdminCaller = Boolean(
      options?.actorRole && options.actorRole !== "admin",
    )
    const hasNumericBase =
      typeof baseVersion === "number" && Number.isFinite(baseVersion)
    const isStaleWrite =
      Boolean(existingRow) &&
      (!hasNumericBase || (baseVersion as number) < currentVersion)

    if (isStaleWrite && options?.rejectStaleConflict) {
      throw new StateConflictError(
        "Data di server berubah bersamaan dengan permintaan ini. Muat ulang halaman lalu coba kembali.",
      )
    }

    // Fast O(k) delta_v1 patch path: applies only changed keys onto the locked server state.
    if (options?.patch) {
      if (!existingRow) {
        throw new StateConflictError(
          "FULL_SYNC_REQUIRED: State awal belum tersedia di server.",
        )
      }
      const existingState = existingRow.state_json
      const applied = applyReportingStatePatch(existingState, options.patch, {
        isNonAdminCaller,
        actorUnit: options?.actorUnit,
      })
      let state: PersistedReportingState = applied.state
      let serverAdjusted = applied.serverAdjusted
      let periodAdjusted = false

      if (
        !isNonAdminCaller &&
        applied.periodsChanged &&
        existingState.periods &&
        state.periods
      ) {
        const recs = Array.isArray(state.records) ? state.records : []
        const preserved = preserveOriginalDatesOnPeriods(
          existingState.periods as Record<string, unknown>,
          state.periods as Record<string, unknown>,
          buildNonDraftPeriodSlots(recs),
        )
        if (preserved.adjusted) {
          state = { ...state, periods: preserved.periods }
          serverAdjusted = true
          periodAdjusted = true
        }
      }

      if (validateBeforeWrite && (applied.changedRecordIds.size > 0 || applied.changed)) {
        const validationError = validateBeforeWrite(
          state,
          existingState,
          applied.changedRecordIds,
        )
        if (validationError) {
          throw new StateValidationError(validationError)
        }
      }

      if (!applied.changed && !periodAdjusted) {
        await client.query("COMMIT")
        const existingUpdatedAt =
          existingRow.updated_at instanceof Date
            ? existingRow.updated_at.toISOString()
            : new Date().toISOString()
        const docCount = Array.isArray(existingState.records)
          ? existingState.records.length
          : 0
        return {
          updatedAt: existingUpdatedAt,
          version: currentVersion,
          merged: isStaleWrite,
          unchanged: true,
          serverAdjusted,
          auditRecorded: false,
          state: existingState,
          syncedTargets: 0,
          syncedDocuments: docCount,
          strategicGoalsChanged: false,
          sasaranKinerjaChanged: false,
        }
      }

      const nextWriteIds = incomingWriteId
        ? Array.from(new Set([...prevWriteIds, incomingWriteId])).slice(-20)
        : prevWriteIds.slice(-20)
      if (nextWriteIds.length > 0) {
        state = { ...state, _lastWriteIds: nextWriteIds }
      }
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
      if (incomingWriteId) {
        await client.query(
          `
          INSERT INTO sipetri_app_meta (key, value, updated_at)
          VALUES ($1, $2::jsonb, NOW())
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
          `,
          ["state_write_ids", JSON.stringify(nextWriteIds)],
        )
      }

      const fallbackYear = typeof state.year === "string" ? state.year : "2026"
      const goalsList = Array.isArray(state.strategicGoals) ? state.strategicGoals : []
      const recordsList = Array.isArray(state.records) ? state.records : []
      const goalsChanged =
        applied.changedGoalIds.size > 0 || applied.removedGoalIds.size > 0
      const docsChanged =
        applied.changedRecordIds.size > 0 || applied.removedRecordIds.size > 0

      if (applied.removedGoalIds.size > 0) {
        await client.query(
          "DELETE FROM sipetri_strategic_goals WHERE id = ANY($1::text[])",
          [Array.from(applied.removedGoalIds)],
        )
      }
      if (applied.changedGoalIds.size > 0) {
        const changedGoals = goalsList.filter((g) => applied.changedGoalIds.has(g.id))
        await upsertGoalsBatch(client, changedGoals)
      }

      const prevRecordsList = Array.isArray(existingState.records)
        ? existingState.records
        : []
      const changedRecords =
        applied.changedRecordIds.size > 0
          ? recordsList.filter((r) => applied.changedRecordIds.has(r.id))
          : []
      if (applied.removedRecordIds.size > 0) {
        await client.query(
          "DELETE FROM sipetri_documents WHERE id = ANY($1::text[])",
          [Array.from(applied.removedRecordIds)],
        )
      }
      if (changedRecords.length > 0) {
        await upsertDocumentsBatch(client, changedRecords, fallbackYear)
      }

      const touchedSkRecordIds = new Set<string>()
      for (const r of changedRecords) {
        if (r.type === "Sasaran Kinerja") touchedSkRecordIds.add(r.id)
      }
      if (applied.removedRecordIds.size > 0 || applied.changedRecordIds.size > 0) {
        for (const r of prevRecordsList) {
          if (
            r.type === "Sasaran Kinerja" &&
            (applied.removedRecordIds.has(r.id) || applied.changedRecordIds.has(r.id))
          ) {
            touchedSkRecordIds.add(r.id)
          }
        }
      }

      let syncedTargets = 0
      const sasaranKinerjaChanged = goalsChanged || touchedSkRecordIds.size > 0
      if (goalsChanged) {
        const extracted = extractAnnualTargetRowsForRecords(
          recordsList,
          goalsList,
          fallbackYear,
        )
        syncedTargets = extracted.targetRows.length
        if (extracted.targetRows.length === 0) {
          await client.query("DELETE FROM sipetri_annual_targets")
        } else {
          await client.query(
            "DELETE FROM sipetri_annual_targets WHERE NOT (target_key = ANY($1::text[]))",
            [extracted.targetRows.map((row) => row.targetKey)],
          )
          await upsertAnnualTargetsBatch(client, extracted.targetRows)
        }
      } else if (touchedSkRecordIds.size > 0) {
        await client.query(
          "DELETE FROM sipetri_annual_targets WHERE record_id = ANY($1::text[])",
          [Array.from(touchedSkRecordIds)],
        )
        const changedSkRecords = changedRecords.filter(
          (r) => r.type === "Sasaran Kinerja",
        )
        if (changedSkRecords.length > 0) {
          const extracted = extractAnnualTargetRowsForRecords(
            changedSkRecords,
            goalsList,
            fallbackYear,
          )
          syncedTargets = extracted.targetRows.length
          await upsertAnnualTargetsBatch(client, extracted.targetRows)
        }
      }

      let auditRecorded = false
      if (options?.audit?.action && options.audit.summary) {
        await appendAuditLog(client, options.audit, { skipPrune: true })
        auditRecorded = true
      }

      await client.query("COMMIT")
      if (auditRecorded) pruneAuditLogsAsync(pool)
      return {
        updatedAt: stateRes.rows[0].updated_at.toISOString(),
        version: Number(stateRes.rows[0].version ?? nextVersion),
        merged: isStaleWrite,
        unchanged: false,
        serverAdjusted,
        auditRecorded,
        state,
        syncedTargets,
        syncedDocuments: docsChanged ? changedRecords.length : recordsList.length,
        strategicGoalsChanged: goalsChanged,
        sasaranKinerjaChanged,
      }
    }

    if (!incomingState) {
      throw new StateValidationError("Payload state SIPETRI kosong.")
    }

    if (validateBeforeWrite) {
      const validationError = validateBeforeWrite(
        incomingState,
        existingRow?.state_json ?? null,
      )
      if (validationError) {
        throw new StateValidationError(validationError)
      }
    }

    let state: PersistedReportingState = isStaleWrite
      ? mergeReportingStates(existingRow.state_json, incomingState, {
          isNonAdminCaller,
          actorUnit: options?.actorUnit,
        })
      : { ...incomingState }

    let serverAdjusted = false
    // Non-stale safety: non-admin writers may never overwrite admin-managed schedule/master fields,
    // and existing originalStartDate/originalDeadline are preserved whenever a period stays configured
    // or still has non-draft records for that slot (while honoring explicit admin shortening).
    if (existingRow) {
      const existingState = existingRow.state_json
      if (isNonAdminCaller && !isStaleWrite) {
        const prevCore = serializeStateWithoutWriteIds(state)
        state = {
          ...state,
          year: existingState.year,
          quarter: existingState.quarter,
          availableYears: existingState.availableYears ?? state.availableYears,
          deletedYears: existingState.deletedYears ?? state.deletedYears,
          periods: existingState.periods ?? state.periods,
          strategicGoals: existingState.strategicGoals ?? state.strategicGoals,
        }
        serverAdjusted = serializeStateWithoutWriteIds(state) !== prevCore
      } else if (!isStaleWrite) {
        if (existingState.periods && state.periods) {
          const recs = Array.isArray(state.records) ? state.records : []
          const preserved = preserveOriginalDatesOnPeriods(
            existingState.periods as Record<string, unknown>,
            state.periods as Record<string, unknown>,
            buildNonDraftPeriodSlots(recs),
          )
          if (preserved.adjusted) {
            state = { ...state, periods: preserved.periods }
            serverAdjusted = true
          }
        }
        if (
          Array.isArray(existingState.strategicGoals) &&
          Array.isArray(state.strategicGoals)
        ) {
          const preservedGoals = preserveOmittedStrategicGoalsMetadataList(
            state.strategicGoals,
            existingState.strategicGoals,
          )
          if (preservedGoals.adjusted) {
            state = { ...state, strategicGoals: preservedGoals.goals }
            serverAdjusted = true
          }
        }
      }
    }

    const nextCoreSerialized = serializeStateWithoutWriteIds(state)
    const prevCoreSerialized = existingRow
      ? serializeStateWithoutWriteIds(existingRow.state_json)
      : null

    // Skip all DB writes and audit logs when state content is identical (ignoring _lastWriteIds and JSONB key order)
    if (existingRow && !isStaleWrite && prevCoreSerialized === nextCoreSerialized) {
      await client.query("COMMIT")
      const existingUpdatedAt =
        existingRow.updated_at instanceof Date
          ? existingRow.updated_at.toISOString()
          : new Date().toISOString()
      const docCount = Array.isArray(existingRow.state_json.records)
        ? existingRow.state_json.records.length
        : 0
      return {
        updatedAt: existingUpdatedAt,
        version: currentVersion,
        merged: false,
        unchanged: true,
        serverAdjusted,
        auditRecorded: false,
        state: existingRow.state_json,
        syncedTargets: 0,
        syncedDocuments: docCount,
        strategicGoalsChanged: false,
        sasaranKinerjaChanged: false,
      }
    }

    const nextWriteIds = incomingWriteId
      ? Array.from(new Set([...prevWriteIds, incomingWriteId])).slice(-20)
      : prevWriteIds.slice(-20)
    if (nextWriteIds.length > 0) {
      state = { ...state, _lastWriteIds: nextWriteIds }
    }

    const nextSerialized = JSON.stringify(state)
    const next = extractNormalizedStateRows(state)
    const prev = existingRow
      ? extractNormalizedStateRows(existingRow.state_json)
      : null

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
      [nextSerialized, nextVersion],
    )
    if (incomingWriteId) {
      await client.query(
        `
        INSERT INTO sipetri_app_meta (key, value, updated_at)
        VALUES ($1, $2::jsonb, NOW())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
        `,
        ["state_write_ids", JSON.stringify(nextWriteIds)],
      )
    }

    const fallbackYear = typeof state.year === "string" ? state.year : "2026"
    const syncOps: Promise<unknown>[] = []

    // 1. Diff-only sync for sipetri_strategic_goals
    if (next.goals.length === 0) {
      if (!prev || prev.goals.length > 0) {
        syncOps.push(client.query("DELETE FROM sipetri_strategic_goals"))
      }
    } else {
      const removedGoalIds = prev
        ? prev.goals
            .map((g) => g.id)
            .filter((id) => !next.goalJsonById.has(id))
        : []
      const changedGoals = prev
        ? next.goals.filter(
            (g) => prev.goalJsonById.get(g.id) !== next.goalJsonById.get(g.id),
          )
        : next.goals

      if (!prev) {
        syncOps.push(
          client.query(
            "DELETE FROM sipetri_strategic_goals WHERE NOT (id = ANY($1::text[]))",
            [next.goals.map((g) => g.id)],
          ),
        )
      } else if (removedGoalIds.length > 0) {
        syncOps.push(
          client.query(
            "DELETE FROM sipetri_strategic_goals WHERE id = ANY($1::text[])",
            [removedGoalIds],
          ),
        )
      }

      if (changedGoals.length > 0) {
        syncOps.push(
          client.query(
            `
            INSERT INTO sipetri_strategic_goals (id, code, name, description, active, payload, updated_at)
            SELECT v.id, v.code, v.name, v.description, v.active, v.payload::jsonb, NOW()
            FROM UNNEST(
              $1::text[], $2::text[], $3::text[], $4::text[], $5::boolean[], $6::text[]
            ) AS v(id, code, name, description, active, payload)
            ON CONFLICT (id) DO UPDATE SET
              code = EXCLUDED.code,
              name = EXCLUDED.name,
              description = EXCLUDED.description,
              active = EXCLUDED.active,
              payload = EXCLUDED.payload,
              updated_at = NOW()
            `,
            [
              changedGoals.map((g) => g.id),
              changedGoals.map((g) => g.code),
              changedGoals.map((g) => g.name),
              changedGoals.map((g) => g.description ?? ""),
              changedGoals.map((g) => g.active !== false),
              changedGoals.map((g) => next.goalJsonById.get(g.id) ?? JSON.stringify(g)),
            ],
          ),
        )
      }
    }

    // 2. Diff-only sync for sipetri_documents (only writes records that actually changed)
    if (next.records.length === 0) {
      if (!prev || prev.records.length > 0) {
        syncOps.push(client.query("DELETE FROM sipetri_documents"))
      }
    } else {
      const removedRecordIds = prev
        ? prev.records
            .map((r) => r.id)
            .filter((id) => !next.recordJsonById.has(id))
        : []
      const changedRecords = prev
        ? next.records.filter(
            (r) =>
              prev.recordJsonById.get(r.id) !== next.recordJsonById.get(r.id),
          )
        : next.records

      if (!prev) {
        syncOps.push(
          client.query(
            "DELETE FROM sipetri_documents WHERE NOT (id = ANY($1::text[]))",
            [next.records.map((r) => r.id)],
          ),
        )
      } else if (removedRecordIds.length > 0) {
        syncOps.push(
          client.query(
            "DELETE FROM sipetri_documents WHERE id = ANY($1::text[])",
            [removedRecordIds],
          ),
        )
      }

      if (changedRecords.length > 0) {
        const docIds: string[] = []
        const docTypes: string[] = []
        const docYears: string[] = []
        const docPeriods: string[] = []
        const docUnits: string[] = []
        const docParentUnits: string[] = []
        const docSubUnits: string[] = []
        const docStatuses: string[] = []
        const docProgresses: number[] = []
        const docSentAts: string[] = []
        const docPayloads: string[] = []

        for (const record of changedRecords) {
          const org = resolveOrganization(record)
          const docYear = extractRecordYear(record.period || "", fallbackYear)
          const rawProgress = Number(record.progress)
          const numericProgress = Number.isFinite(rawProgress)
            ? Math.max(-9999.99, Math.min(9999.99, Math.round(rawProgress * 100) / 100))
            : 0
          docIds.push(record.id)
          docTypes.push(record.type)
          docYears.push(docYear)
          docPeriods.push(record.period)
          docUnits.push(record.unit)
          docParentUnits.push(org?.parentUnit ?? record.parentUnit ?? "")
          docSubUnits.push(org?.subUnit ?? record.subUnit ?? record.unit)
          docStatuses.push(record.status)
          docProgresses.push(numericProgress)
          docSentAts.push(record.sentAt ?? "")
          docPayloads.push(
            next.recordJsonById.get(record.id) ?? JSON.stringify(record),
          )
        }

        syncOps.push(
          client.query(
            `
            INSERT INTO sipetri_documents (
              id, doc_type, year, period, unit, parent_unit, sub_unit,
              status, progress, sent_at, payload, updated_at
            )
            SELECT
              v.id, v.doc_type, v.year, v.period, v.unit, v.parent_unit, v.sub_unit,
              v.status, v.progress, v.sent_at, v.payload::jsonb, NOW()
            FROM UNNEST(
              $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[],
              $8::text[], $9::numeric[], $10::text[], $11::text[]
            ) AS v(
              id, doc_type, year, period, unit, parent_unit, sub_unit,
              status, progress, sent_at, payload
            )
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
              docIds,
              docTypes,
              docYears,
              docPeriods,
              docUnits,
              docParentUnits,
              docSubUnits,
              docStatuses,
              docProgresses,
              docSentAts,
              docPayloads,
            ],
          ),
        )
      }
    }

    // 3. Diff-only sync for sipetri_annual_targets (0 writes when only Triwulan/notifications changed)
    if (next.targetRows.length === 0) {
      if (!prev || prev.targetRows.length > 0) {
        syncOps.push(client.query("DELETE FROM sipetri_annual_targets"))
      }
    } else {
      const removedTargetKeys = prev
        ? prev.targetRows
            .map((r) => r.targetKey)
            .filter((k) => !next.targetJsonByKey.has(k))
        : []
      const changedTargets = prev
        ? next.targetRows.filter(
            (r) =>
              prev.targetJsonByKey.get(r.targetKey) !==
              next.targetJsonByKey.get(r.targetKey),
          )
        : next.targetRows

      if (!prev) {
        syncOps.push(
          client.query(
            "DELETE FROM sipetri_annual_targets WHERE NOT (target_key = ANY($1::text[]))",
            [next.targetRows.map((row) => row.targetKey)],
          ),
        )
      } else if (removedTargetKeys.length > 0) {
        syncOps.push(
          client.query(
            "DELETE FROM sipetri_annual_targets WHERE target_key = ANY($1::text[])",
            [removedTargetKeys],
          ),
        )
      }

      if (changedTargets.length > 0) {
        syncOps.push(
          client.query(
            `
            INSERT INTO sipetri_annual_targets (
              target_key, record_id, year, unit_code, unit_name, official_unit_code,
              parent_unit, bidang_id, tier, tier_label, is_leader, author,
              status, strategic_goal_id, strategic_goal_code, strategic_goal,
              program_id, program_kerja, target_id, sasaran_kinerja,
              month_start, month_end, notes, captured_at, updated_at
            )
            SELECT
              v.target_key, v.record_id, v.year, v.unit_code, v.unit_name, v.official_unit_code,
              v.parent_unit, v.bidang_id, v.tier, v.tier_label, v.is_leader, v.author,
              v.status, v.strategic_goal_id, v.strategic_goal_code, v.strategic_goal,
              v.program_id, v.program_kerja, v.target_id, v.sasaran_kinerja,
              v.month_start, v.month_end, v.notes, v.captured_at, NOW()
            FROM UNNEST(
              $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
              $7::text[], $8::text[], $9::smallint[], $10::text[], $11::boolean[], $12::text[],
              $13::text[], $14::text[], $15::text[], $16::text[],
              $17::text[], $18::text[], $19::text[], $20::text[],
              $21::text[], $22::text[], $23::text[], $24::text[]
            ) AS v(
              target_key, record_id, year, unit_code, unit_name, official_unit_code,
              parent_unit, bidang_id, tier, tier_label, is_leader, author,
              status, strategic_goal_id, strategic_goal_code, strategic_goal,
              program_id, program_kerja, target_id, sasaran_kinerja,
              month_start, month_end, notes, captured_at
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
              changedTargets.map((row) => row.targetKey),
              changedTargets.map((row) => row.recordId),
              changedTargets.map((row) => row.year),
              changedTargets.map((row) => row.unitCode),
              changedTargets.map((row) => row.unitName),
              changedTargets.map((row) => row.officialUnitCode),
              changedTargets.map((row) => row.parentUnit),
              changedTargets.map((row) => row.bidangId),
              changedTargets.map((row) => row.tier),
              changedTargets.map((row) => row.tierLabel),
              changedTargets.map((row) => row.isLeader),
              changedTargets.map((row) => row.author),
              changedTargets.map((row) => row.status),
              changedTargets.map((row) => row.strategicGoalId),
              changedTargets.map((row) => row.strategicGoalCode),
              changedTargets.map((row) => row.strategicGoal),
              changedTargets.map((row) => row.programId),
              changedTargets.map((row) => row.programKerja),
              changedTargets.map((row) => row.targetId),
              changedTargets.map((row) => row.sasaranKinerja),
              changedTargets.map((row) => row.monthStart),
              changedTargets.map((row) => row.monthEnd),
              changedTargets.map((row) => row.notes),
              changedTargets.map((row) => row.capturedAt),
            ],
          ),
        )
      }
    }

    if (syncOps.length > 0) {
      await Promise.all(syncOps)
    }

    let auditRecorded = false
    if (options?.audit?.action && options.audit.summary) {
      await appendAuditLog(client, options.audit, { skipPrune: true })
      auditRecorded = true
    }

    await client.query("COMMIT")
    if (auditRecorded) pruneAuditLogsAsync(pool)
    return {
      updatedAt: stateRes.rows[0].updated_at.toISOString(),
      version: Number(stateRes.rows[0].version ?? nextVersion),
      merged: isStaleWrite,
      unchanged: false,
      serverAdjusted,
      auditRecorded,
      state,
      syncedTargets: next.targetRows.length,
      syncedDocuments: next.records.length,
      strategicGoalsChanged: prev ? prev.goalsFp !== next.goalsFp : next.goals.length > 0,
      sasaranKinerjaChanged: prev ? prev.targetsFp !== next.targetsFp : next.targetRows.length > 0,
    }
  } catch (error) {
    releaseErr = error instanceof Error ? error : new Error(String(error))
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release(
      releaseErr instanceof StateValidationError ||
        releaseErr instanceof StateConflictError
        ? undefined
        : releaseErr,
    )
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
    cleaned === "sudah dilaporkan" ||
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
  if (status === "Disetujui") return "Sudah Dilaporkan"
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
    conditions.push(`t.year = $${params.length}`)
  }

  if (filter.unit) {
    params.push(filter.unit.toLowerCase())
    conditions.push(
      `(LOWER(t.unit_code) = $${params.length} OR LOWER(t.official_unit_code) = $${params.length} OR LOWER(t.unit_name) = $${params.length} OR LOWER(t.parent_unit) = $${params.length})`,
    )
  }

  if (filter.role === "pimpinan") {
    conditions.push(`t.is_leader = TRUE`)
  } else if (filter.role === "unit") {
    conditions.push(`t.is_leader = FALSE`)
  }

  if (filter.status) {
    params.push(normalizeStatusFilter(filter.status))
    conditions.push(`LOWER(t.status) = $${params.length}`)
  } else if (!filter.includeDraft) {
    conditions.push(`t.status <> 'Draf'`)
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
    strategic_goal_payload: Partial<MasterStrategicGoal> | null
    strategic_goal_description: string | null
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
      t.target_key, t.record_id, t.year, t.unit_code, t.unit_name, t.official_unit_code,
      t.parent_unit, t.bidang_id, t.tier, t.tier_label, t.is_leader, t.author,
      t.status, t.strategic_goal_id, t.strategic_goal_code, t.strategic_goal,
      sg.payload AS strategic_goal_payload,
      sg.description AS strategic_goal_description,
      t.program_id, t.program_kerja, t.target_id, t.sasaran_kinerja,
      t.month_start, t.month_end, t.notes, t.captured_at, t.updated_at
    FROM sipetri_annual_targets t
    LEFT JOIN sipetri_strategic_goals sg ON sg.id = t.strategic_goal_id
    ${whereClause}
    ORDER BY t.year DESC, t.tier ASC, t.official_unit_code ASC, t.unit_code ASC, t.strategic_goal_code ASC, t.program_kerja ASC
    `,
    params,
  )

  return result.rows.map((row) => {
    const goalPayload =
      row.strategic_goal_payload && typeof row.strategic_goal_payload === "object"
        ? row.strategic_goal_payload
        : null
    const goalAlias = goalPayload
      ? normalizeStrategicGoalAlias(
          typeof goalPayload.alias === "string" ? goalPayload.alias : "",
        )
      : ""
    const longTermGoal =
      (goalPayload &&
        typeof goalPayload.longTermGoal === "string" &&
        goalPayload.longTermGoal.trim()) ||
      (row.strategic_goal_description ?? "").trim()
    return {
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
        alias: goalAlias,
        nama: row.strategic_goal,
        sasaranJangkaPanjang: longTermGoal,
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
    }
  })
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
    payload: Partial<MasterStrategicGoal> | null
    updated_at: Date
  }>(
    `
    SELECT id, code, name, description, active, payload, updated_at
    FROM sipetri_strategic_goals
    ${where}
    ORDER BY code ASC, name ASC
    `,
  )

  return result.rows.map((row) => {
    const payload =
      row.payload && typeof row.payload === "object" ? row.payload : {}
    const code = formatStrategicGoalCode(row.code)
    const alias = normalizeStrategicGoalAlias(
      typeof payload.alias === "string" ? payload.alias : "",
    )
    const longTermGoal =
      (typeof payload.longTermGoal === "string" && payload.longTermGoal.trim()) ||
      (row.description ?? "").trim()
    return {
      id: row.id,
      kode: code,
      alias,
      kodeLengkap: formatStrategicGoalCodeDisplay({ code, alias }),
      nama: row.name,
      sasaranJangkaPanjang: longTermGoal,
      sasaranJangkaMenengah: row.name,
      deskripsi: row.description || longTermGoal,
      aktif: row.active,
      updatedAt: row.updated_at.toISOString(),
    }
  })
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
      actorName || "Admin",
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
      actorName || "Admin",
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
      actorName || "Admin",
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
  lastWriteIds: string[]
}> {
  const res = await pool.query<{
    version: string | number
    updated_at: Date
    last_write_ids?: unknown
  }>(
    "SELECT version, updated_at FROM sipetri_app_state WHERE id = 'primary'",
  )
  const row = res.rows[0]
  if (!row) return { version: 0, updatedAt: null, lastWriteIds: [] }
  let rawIds: unknown = Array.isArray(row.last_write_ids) ? row.last_write_ids : []
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    try {
      const metaRes = await pool.query<{ value: unknown }>(
        "SELECT value FROM sipetri_app_meta WHERE key = $1",
        ["state_write_ids"],
      )
      const val = metaRes.rows[0]?.value
      if (Array.isArray(val)) {
        rawIds = val
      } else if (typeof val === "string") {
        const parsed: unknown = JSON.parse(val)
        if (Array.isArray(parsed)) rawIds = parsed
      }
    } catch {
      rawIds = []
    }
  }
  return {
    version: Number(row.version ?? 0),
    updatedAt: row.updated_at.toISOString(),
    lastWriteIds: Array.isArray(rawIds)
      ? rawIds.filter((v): v is string => typeof v === "string")
      : [],
  }
}

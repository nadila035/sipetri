import { loadServerConfig } from "./config.ts"
import {
  createDbPool,
  ensureDatabaseExists,
  ensureOfficialStrategicGoals2026,
  initSchema,
  queryStrategicGoals,
  seedDefaultUsers,
} from "./db.ts"

async function main() {
  const config = loadServerConfig()
  const targetLabel = config.db.connectionString
    ? `${config.db.host}:${config.db.port}/${config.db.database} (DATABASE_URL, SSL=${config.db.ssl})`
    : `${config.db.host}:${config.db.port} (user: ${config.db.user}, db: ${config.db.database})`
  console.log(`[SIPETRI DB] Menghubungkan ke PostgreSQL ${targetLabel}...`)

  await ensureDatabaseExists(config)
  const pool = createDbPool(config)

  try {
    const versionRes = await pool.query<{ version: string }>("SELECT version()")
    await initSchema(pool)
    await seedDefaultUsers(pool, config)
    const seededGoals = await ensureOfficialStrategicGoals2026(pool)
    const existingGoals = await queryStrategicGoals(pool)

    if (seededGoals > 0) {
      console.log(
        `[SIPETRI DB] Tabel PostgreSQL siap & ${seededGoals} Master Sasaran Strategis resmi 2026-2030 telah disinkronkan.`,
      )
    } else {
      console.log(
        `[SIPETRI DB] Tabel PostgreSQL siap (${existingGoals.length} Sasaran Strategis terdaftar).`,
      )
    }

    console.log(
      `[SIPETRI DB] Terhubung ke: ${versionRes.rows[0]?.version ?? "PostgreSQL"}`,
    )
  } finally {
    await pool.end()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`[SIPETRI DB] Gagal terhubung ke PostgreSQL: ${message}`)
  console.error(
    "Pastikan DATABASE_URL (cloud Neon/Supabase) atau service PostgreSQL lokal & DB_PASSWORD di file .env sudah benar.",
  )
  process.exit(1)
})

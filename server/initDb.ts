import { loadServerConfig } from "./config.ts"
import {
  createDbPool,
  ensureDatabaseExists,
  initSchema,
  queryStrategicGoals,
  seedDefaultUsers,
} from "./db.ts"
import { DEFAULT_STRATEGIC_GOALS } from "../src/utils/strategicGoals.ts"

async function main() {
  const config = loadServerConfig()
  console.log(
    `[SIPETRI DB] Menghubungkan ke PostgreSQL ${config.db.host}:${config.db.port} (user: ${config.db.user}, db: ${config.db.database})...`,
  )

  await ensureDatabaseExists(config)
  const pool = createDbPool(config)

  try {
    const versionRes = await pool.query<{ version: string }>("SELECT version()")
    await initSchema(pool)
    await seedDefaultUsers(pool, config)

    const existingGoals = await queryStrategicGoals(pool)
    if (existingGoals.length === 0) {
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
      console.log(
        "[SIPETRI DB] Tabel PostgreSQL siap & Master Sasaran Strategis awal telah diisi.",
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
    "Pastikan service PostgreSQL aktif dan DB_PASSWORD di file .env sudah diisi sesuai password PostgreSQL Anda.",
  )
  process.exit(1)
})

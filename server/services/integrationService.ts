import type pg from "pg"
import type { RiskIntegrationEventType } from "../../src/utils/riskIntegration.ts"
import type { ServerConfig } from "../config.ts"
import {
  loadRiskIntegrationSettings,
  queryRiskIntegrationTargets,
  queryStrategicGoals,
  recordWebhookDelivery,
} from "../db.ts"
import { deliverRiskWebhook, type RealtimeEventHub } from "../integration.ts"

export type PolicyDatasetFilter = {
  exposeStrategicGoals: boolean
  exposeSasaranKinerja: boolean
  activeGoalsOnly: boolean
  sasaranKinerjaScope: "approved_only" | "non_draft"
  year?: string
  unit?: string
  role?: "pimpinan" | "unit"
  status?: string
  includeDraft?: boolean
}

export async function fetchPolicyFilteredDatasets(
  pool: pg.Pool,
  options: PolicyDatasetFilter,
) {
  const strategicGoals = options.exposeStrategicGoals
    ? await queryStrategicGoals(pool, options.activeGoalsOnly)
    : undefined

  const effectiveStatus =
    options.sasaranKinerjaScope === "approved_only"
      ? "Disetujui"
      : options.status
  const effectiveIncludeDraft =
    options.sasaranKinerjaScope === "approved_only"
      ? false
      : Boolean(options.includeDraft)

  const sasaranKinerja = options.exposeSasaranKinerja
    ? await queryRiskIntegrationTargets(pool, {
        year: options.year,
        unit: options.unit,
        role: options.role,
        status: effectiveStatus,
        includeDraft: effectiveIncludeDraft,
      })
    : undefined

  return { strategicGoals, sasaranKinerja }
}

export async function emitRealtimeIntegrationUpdates(
  deps: {
    pool: pg.Pool
    config: ServerConfig
    eventHub: RealtimeEventHub
  },
  options: {
    version: number
    updatedAt: string
    strategicGoalsChanged: boolean
    sasaranKinerjaChanged: boolean
  },
): Promise<void> {
  if (!options.strategicGoalsChanged && !options.sasaranKinerjaChanged) {
    return
  }

  try {
    const { settings, webhookSecret } = await loadRiskIntegrationSettings(
      deps.pool,
      deps.config.api.riskIntegrationApiKey,
    )
    if (!settings.enabled) return

    const pushGoals =
      options.strategicGoalsChanged && settings.exposeStrategicGoals
    const pushTargets =
      options.sasaranKinerjaChanged && settings.exposeSasaranKinerja
    if (!pushGoals && !pushTargets) return

    const hasWebhook = Boolean(settings.webhookEnabled && settings.webhookUrl)
    const hasIntegrationSubscribers = deps.eventHub.count("integration") > 0
    if (!hasWebhook && !hasIntegrationSubscribers) return

    const { strategicGoals, sasaranKinerja } =
      await fetchPolicyFilteredDatasets(deps.pool, {
        exposeStrategicGoals: pushGoals,
        exposeSasaranKinerja: pushTargets,
        activeGoalsOnly: settings.activeGoalsOnly,
        sasaranKinerjaScope: settings.sasaranKinerjaScope,
      })

    if (pushGoals) {
      deps.eventHub.broadcastIntegrationUpdate({
        eventType: "strategic_goals.updated",
        version: options.version,
        updatedAt: options.updatedAt,
        strategicGoals,
      })
    }
    if (pushTargets) {
      deps.eventHub.broadcastIntegrationUpdate({
        eventType: "sasaran_kinerja.updated",
        version: options.version,
        updatedAt: options.updatedAt,
        sasaranKinerja,
      })
    }

    if (settings.webhookEnabled && settings.webhookUrl) {
      const eventType: RiskIntegrationEventType =
        pushGoals && pushTargets
          ? "integration.snapshot"
          : pushGoals
            ? "strategic_goals.updated"
            : "sasaran_kinerja.updated"

      const delivery = await deliverRiskWebhook({
        webhookUrl: settings.webhookUrl,
        webhookSecret,
        eventType,
        version: options.version,
        updatedAt: options.updatedAt,
        settings,
        strategicGoals,
        sasaranKinerja,
      })
      await recordWebhookDelivery(deps.pool, delivery).catch(() => {})
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(
      `[SIPETRI Integration] Gagal memancarkan update realtime: ${message}`,
    )
  }
}

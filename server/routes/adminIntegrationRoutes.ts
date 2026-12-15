import type { IncomingMessage, ServerResponse } from "node:http"
import type { RiskIntegrationSettingsPatch } from "../../src/utils/riskIntegration.ts"
import {
  listWebhookDeliveries,
  loadRiskIntegrationSettings,
  queryRiskIntegrationTargets,
  queryStateVersionMeta,
  queryStrategicGoals,
  recordWebhookDelivery,
  rotateRiskIntegrationApiKey,
  rotateRiskWebhookSecret,
  saveRiskIntegrationSettings,
} from "../db.ts"
import { deliverRiskWebhook } from "../integration.ts"
import {
  getAuthenticatedSession,
  readJsonBody,
  sendJson,
} from "../middleware/http.ts"
import { fetchPolicyFilteredDatasets } from "../services/integrationService.ts"
import type { ApiContext } from "./types.ts"

export async function handleAdminIntegrationRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  url: URL,
  ctx: ApiContext,
): Promise<boolean> {
  if (!pathname.startsWith("/api/admin/integration/")) {
    return false
  }

  const session = getAuthenticatedSession(req, ctx.config)
  if (!session || session.role !== "admin") {
    sendJson(res, 403, {
      ok: false,
      error:
        "Akses ditolak. Pengaturan Integrasi API hanya dapat diakses oleh Admin PRP.",
    })
    return true
  }
  await ctx.ensureReady()

  if (method === "GET" && pathname === "/api/admin/integration/settings") {
    const [
      { settings },
      meta,
      goalsAll,
      goalsActive,
      targetsAll,
      targetsApproved,
      deliveries,
    ] = await Promise.all([
      loadRiskIntegrationSettings(ctx.pool, ctx.config.api.riskIntegrationApiKey),
      queryStateVersionMeta(ctx.pool),
      queryStrategicGoals(ctx.pool, false),
      queryStrategicGoals(ctx.pool, true),
      queryRiskIntegrationTargets(ctx.pool, { includeDraft: false }),
      queryRiskIntegrationTargets(ctx.pool, { status: "Disetujui" }),
      listWebhookDeliveries(ctx.pool, 15),
    ])
    ctx.setExtraOrigins(settings.allowedOrigins)
    sendJson(res, 200, {
      ok: true,
      settings,
      metrics: {
        version: meta.version,
        updatedAt: meta.updatedAt,
        strategicGoalsTotal: goalsAll.length,
        strategicGoalsActive: goalsActive.length,
        sasaranKinerjaTotal: targetsAll.length,
        sasaranKinerjaApproved: targetsApproved.length,
        activeSseClients: ctx.eventHub.count("integration"),
        activeAppClients: ctx.eventHub.count("app"),
        rateLimitPerMin: ctx.config.api.integrationRateLimitPerMin,
      },
      webhookDeliveries: deliveries,
    })
    return true
  }

  if (method === "PUT" && pathname === "/api/admin/integration/settings") {
    const rawBody = (await readJsonBody(req)) as RiskIntegrationSettingsPatch
    try {
      const updated = await saveRiskIntegrationSettings(
        ctx.pool,
        rawBody ?? {},
        session.displayName || session.username,
        ctx.config.api.riskIntegrationApiKey,
      )
      ctx.setExtraOrigins(updated.settings.allowedOrigins)
      sendJson(res, 200, {
        ok: true,
        settings: updated.settings,
      })
    } catch (err: unknown) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    return true
  }

  if (method === "POST" && pathname === "/api/admin/integration/rotate-key") {
    const rotated = await rotateRiskIntegrationApiKey(
      ctx.pool,
      session.displayName || session.username,
      ctx.config.api.riskIntegrationApiKey,
    )
    sendJson(res, 200, {
      ok: true,
      apiKey: rotated.plainKey,
      settings: rotated.settings,
    })
    return true
  }

  if (
    method === "POST" &&
    pathname === "/api/admin/integration/rotate-webhook-secret"
  ) {
    const rotated = await rotateRiskWebhookSecret(
      ctx.pool,
      session.displayName || session.username,
      ctx.config.api.riskIntegrationApiKey,
    )
    sendJson(res, 200, {
      ok: true,
      webhookSecret: rotated.webhookSecret,
      settings: rotated.settings,
    })
    return true
  }

  if (method === "POST" && pathname === "/api/admin/integration/test-webhook") {
    const { settings, webhookSecret } = await loadRiskIntegrationSettings(
      ctx.pool,
      ctx.config.api.riskIntegrationApiKey,
    )
    if (!settings.webhookUrl) {
      sendJson(res, 400, {
        ok: false,
        error:
          "Isi dan simpan URL webhook terlebih dahulu sebelum menguji pengiriman.",
      })
      return true
    }
    const meta = await queryStateVersionMeta(ctx.pool)
    const { strategicGoals, sasaranKinerja } = await fetchPolicyFilteredDatasets(
      ctx.pool,
      {
        exposeStrategicGoals: settings.exposeStrategicGoals,
        exposeSasaranKinerja: settings.exposeSasaranKinerja,
        activeGoalsOnly: settings.activeGoalsOnly,
        sasaranKinerjaScope: settings.sasaranKinerjaScope,
      },
    )

    const delivery = await deliverRiskWebhook({
      webhookUrl: settings.webhookUrl,
      webhookSecret,
      eventType: "integration.test",
      version: meta.version,
      updatedAt: meta.updatedAt || new Date().toISOString(),
      settings,
      strategicGoals,
      sasaranKinerja,
    })
    await recordWebhookDelivery(ctx.pool, delivery).catch(() => {})
    const deliveries = await listWebhookDeliveries(ctx.pool, 15)
    sendJson(res, 200, {
      ok: delivery.ok,
      delivery,
      webhookDeliveries: deliveries,
    })
    return true
  }

  if (method === "GET" && pathname === "/api/admin/integration/preview") {
    const { settings } = await loadRiskIntegrationSettings(
      ctx.pool,
      ctx.config.api.riskIntegrationApiKey,
    )
    const meta = await queryStateVersionMeta(ctx.pool)
    const dataset = url.searchParams.get("dataset") || "snapshot"
    const year = url.searchParams.get("year")?.trim() || undefined
    const { strategicGoals, sasaranKinerja } = await fetchPolicyFilteredDatasets(
      ctx.pool,
      {
        exposeStrategicGoals:
          dataset === "strategic-goals" || dataset === "snapshot"
            ? settings.exposeStrategicGoals
            : false,
        exposeSasaranKinerja:
          dataset === "sasaran-kinerja" || dataset === "snapshot"
            ? settings.exposeSasaranKinerja
            : false,
        activeGoalsOnly: settings.activeGoalsOnly,
        sasaranKinerjaScope: settings.sasaranKinerjaScope,
        year,
      },
    )

    if (dataset === "strategic-goals") {
      sendJson(res, 200, {
        ok: true,
        source: "SIPETRI ITPLN",
        dataset: "sasaran_strategis",
        version: meta.version,
        updatedAt: meta.updatedAt,
        total: strategicGoals?.length ?? 0,
        data: strategicGoals ?? [],
      })
      return true
    }
    if (dataset === "sasaran-kinerja") {
      sendJson(res, 200, {
        ok: true,
        source: "SIPETRI ITPLN",
        dataset: "sasaran_kinerja",
        policy: settings.sasaranKinerjaScope,
        version: meta.version,
        updatedAt: meta.updatedAt,
        filters: {
          year: year ?? "all",
          status:
            settings.sasaranKinerjaScope === "approved_only"
              ? "Sudah Sesuai"
              : "non-draft",
        },
        total: sasaranKinerja?.length ?? 0,
        data: sasaranKinerja ?? [],
      })
      return true
    }
    sendJson(res, 200, {
      ok: true,
      source: "SIPETRI ITPLN",
      version: meta.version,
      updatedAt: meta.updatedAt,
      datasets: {
        ...(settings.exposeStrategicGoals
          ? {
              sasaranStrategis: {
                total: strategicGoals?.length ?? 0,
                data: strategicGoals ?? [],
              },
            }
          : {}),
        ...(settings.exposeSasaranKinerja
          ? {
              sasaranKinerja: {
                policy: settings.sasaranKinerjaScope,
                total: sasaranKinerja?.length ?? 0,
                data: sasaranKinerja ?? [],
              },
            }
          : {}),
      },
    })
    return true
  }

  return false
}

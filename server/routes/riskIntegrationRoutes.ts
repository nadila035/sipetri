import type { IncomingMessage, ServerResponse } from "node:http"
import {
  listMasterUnits,
  loadRiskIntegrationSettings,
  queryRiskIntegrationTargets,
  queryStateVersionMeta,
  queryStrategicGoals,
} from "../db.ts"
import {
  extractIntegrationApiKey,
  verifyIntegrationAccess,
} from "../integration.ts"
import {
  getClientIp,
  sendJson,
  sendServerlessSseSnapshot,
} from "../middleware/http.ts"
import { fetchPolicyFilteredDatasets } from "../services/integrationService.ts"
import type { ApiContext } from "./types.ts"

export async function handleRiskIntegrationRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  url: URL,
  ctx: ApiContext,
): Promise<boolean> {
  if (!pathname.startsWith("/api/v1/integration/") || method !== "GET") {
    return false
  }

  const rate = ctx.integrationLimiter.check(getClientIp(req))
  if (!rate.allowed) {
    sendJson(
      res,
      429,
      {
        ok: false,
        error:
          "Batas permintaan API tercapai. Coba lagi beberapa saat atau gunakan endpoint SSE /api/v1/integration/stream.",
      },
      { "Retry-After": String(rate.retryAfterSec) },
    )
    return true
  }

  await ctx.ensureReady()
  const { settings, apiKeyHash } = await loadRiskIntegrationSettings(
    ctx.pool,
    ctx.config.api.riskIntegrationApiKey,
  )
  ctx.setExtraOrigins(settings.allowedOrigins)

  if (!settings.enabled) {
    sendJson(res, 503, {
      ok: false,
      error:
        "Layanan Integrasi API Manajemen Risiko sedang dinonaktifkan oleh Admin SIPETRI.",
    })
    return true
  }

  const allowQueryKey = pathname === "/api/v1/integration/stream"
  const suppliedKey = extractIntegrationApiKey(req, url, allowQueryKey)
  const access = verifyIntegrationAccess({
    suppliedKey,
    requireApiKey: settings.requireApiKey,
    storedKeyHash: apiKeyHash,
    envApiKey: ctx.config.api.riskIntegrationApiKey,
  })
  if (!access.ok) {
    sendJson(res, 401, {
      ok: false,
      error: access.error || "Akses ditolak.",
    })
    return true
  }

  if (pathname === "/api/v1/integration/stream") {
    const meta = await queryStateVersionMeta(ctx.pool)
    const includeData = url.searchParams.get("include_data") === "true"
    const yearFilter = url.searchParams.get("year")?.trim() || undefined
    const unitFilter = url.searchParams.get("unit")?.trim() || undefined
    const rawRole = url.searchParams.get("role")?.trim().toLowerCase()
    const roleFilter =
      rawRole === "pimpinan" || rawRole === "unit" ? rawRole : undefined

    const initialData = includeData
      ? await fetchPolicyFilteredDatasets(ctx.pool, {
          exposeStrategicGoals: settings.exposeStrategicGoals,
          exposeSasaranKinerja: settings.exposeSasaranKinerja,
          activeGoalsOnly: settings.activeGoalsOnly,
          sasaranKinerjaScope: settings.sasaranKinerjaScope,
          year: yearFilter,
          unit: unitFilter,
          role: roleFilter,
        })
      : null

    const initialPayload = {
      ok: true,
      source: "SIPETRI ITPLN",
      mode: ctx.config.runtime.isServerless ? "serverless-snapshot" : "stream",
      version: meta.version,
      updatedAt: meta.updatedAt,
      datasetsEnabled: {
        sasaranStrategis: settings.exposeStrategicGoals,
        sasaranKinerja: settings.exposeSasaranKinerja,
      },
      ...(initialData
        ? {
            datasets: {
              ...(initialData.strategicGoals
                ? { sasaranStrategis: initialData.strategicGoals }
                : {}),
              ...(initialData.sasaranKinerja
                ? { sasaranKinerja: initialData.sasaranKinerja }
                : {}),
            },
          }
        : {}),
    }

    if (ctx.config.runtime.isServerless) {
      sendServerlessSseSnapshot(res, "connected", initialPayload, 5000)
      return true
    }

    ctx.eventHub.subscribe(req, res, {
      channel: "integration",
      includeData,
      yearFilter,
      unitFilter,
      roleFilter,
      initialPayload,
    })
    return true
  }

  if (pathname === "/api/v1/integration/strategic-goals") {
    if (!settings.exposeStrategicGoals) {
      sendJson(res, 403, {
        ok: false,
        error:
          "Dataset Sasaran Strategis sedang dinonaktifkan oleh Admin SIPETRI.",
      })
      return true
    }
    const onlyActive =
      settings.activeGoalsOnly ||
      url.searchParams.get("active_only") === "true"
    const [goals, meta] = await Promise.all([
      queryStrategicGoals(ctx.pool, onlyActive),
      queryStateVersionMeta(ctx.pool),
    ])
    sendJson(
      res,
      200,
      {
        ok: true,
        source: "SIPETRI ITPLN",
        dataset: "sasaran_strategis",
        version: meta.version,
        updatedAt: meta.updatedAt,
        total: goals.length,
        data: goals,
      },
      {
        "X-SIPETRI-Version": String(meta.version),
        "X-RateLimit-Remaining": String(rate.remaining),
      },
    )
    return true
  }

  if (pathname === "/api/v1/integration/sasaran-kinerja") {
    if (!settings.exposeSasaranKinerja) {
      sendJson(res, 403, {
        ok: false,
        error:
          "Dataset Sasaran Kinerja sedang dinonaktifkan oleh Admin SIPETRI.",
      })
      return true
    }
    const year = url.searchParams.get("year")?.trim() || undefined
    const unit = url.searchParams.get("unit")?.trim() || undefined
    const requestedStatus =
      url.searchParams.get("status")?.trim() || undefined
    const rawRole = url.searchParams.get("role")?.trim().toLowerCase()
    const role =
      rawRole === "pimpinan" || rawRole === "unit" ? rawRole : undefined
    const includeDraft = url.searchParams.get("include_draft") === "true"

    const effectiveStatus =
      settings.sasaranKinerjaScope === "approved_only"
        ? "Disetujui"
        : requestedStatus
    const effectiveIncludeDraft =
      settings.sasaranKinerjaScope === "approved_only" ? false : includeDraft

    const [items, meta] = await Promise.all([
      queryRiskIntegrationTargets(ctx.pool, {
        year,
        unit,
        status: effectiveStatus,
        role,
        includeDraft: effectiveIncludeDraft,
      }),
      queryStateVersionMeta(ctx.pool),
    ])

    sendJson(
      res,
      200,
      {
        ok: true,
        source: "SIPETRI ITPLN",
        dataset: "sasaran_kinerja",
        policy: settings.sasaranKinerjaScope,
        version: meta.version,
        updatedAt: meta.updatedAt,
        filters: {
          year: year ?? "all",
          unit: unit ?? "all",
          role: role ?? "all",
          status:
            settings.sasaranKinerjaScope === "approved_only"
              ? "Sudah Dilaporkan"
              : requestedStatus ??
                (effectiveIncludeDraft ? "all" : "non-draft"),
        },
        total: items.length,
        data: items,
      },
      {
        "X-SIPETRI-Version": String(meta.version),
        "X-RateLimit-Remaining": String(rate.remaining),
      },
    )
    return true
  }

  if (pathname === "/api/v1/integration/snapshot") {
    const year = url.searchParams.get("year")?.trim() || undefined
    const unit = url.searchParams.get("unit")?.trim() || undefined
    const rawRole = url.searchParams.get("role")?.trim().toLowerCase()
    const role =
      rawRole === "pimpinan" || rawRole === "unit" ? rawRole : undefined

    const [datasets, meta] = await Promise.all([
      fetchPolicyFilteredDatasets(ctx.pool, {
        exposeStrategicGoals: settings.exposeStrategicGoals,
        exposeSasaranKinerja: settings.exposeSasaranKinerja,
        activeGoalsOnly: settings.activeGoalsOnly,
        sasaranKinerjaScope: settings.sasaranKinerjaScope,
        year,
        unit,
        role,
      }),
      queryStateVersionMeta(ctx.pool),
    ])

    sendJson(
      res,
      200,
      {
        ok: true,
        source: "SIPETRI ITPLN",
        version: meta.version,
        updatedAt: meta.updatedAt,
        filters: {
          year: year ?? "all",
          unit: unit ?? "all",
          role: role ?? "all",
        },
        datasets: {
          ...(settings.exposeStrategicGoals
            ? {
                sasaranStrategis: {
                  total: datasets.strategicGoals?.length ?? 0,
                  data: datasets.strategicGoals ?? [],
                },
              }
            : {}),
          ...(settings.exposeSasaranKinerja
            ? {
                sasaranKinerja: {
                  policy: settings.sasaranKinerjaScope,
                  total: datasets.sasaranKinerja?.length ?? 0,
                  data: datasets.sasaranKinerja ?? [],
                },
              }
            : {}),
        },
      },
      {
        "X-SIPETRI-Version": String(meta.version),
        "X-RateLimit-Remaining": String(rate.remaining),
      },
    )
    return true
  }

  if (pathname === "/api/v1/integration/units") {
    const rawRole = url.searchParams.get("role")?.trim().toLowerCase()
    const role =
      rawRole === "pimpinan" || rawRole === "unit" ? rawRole : undefined
    const units = listMasterUnits(role)
    sendJson(
      res,
      200,
      {
        ok: true,
        source: "SIPETRI ITPLN",
        filterRole: role ?? "all",
        total: units.length,
        data: units,
      },
      { "X-RateLimit-Remaining": String(rate.remaining) },
    )
    return true
  }

  return false
}

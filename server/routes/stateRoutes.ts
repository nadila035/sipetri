import type { IncomingMessage, ServerResponse } from "node:http"
import type { HistoryRecord, MasterStrategicGoal } from "../../src/types/index.ts"
import { parsePercentValue } from "../../src/utils/triwulanInput.ts"
import {
  appendAuditLog,
  loadReportingState,
  queryStateVersionMeta,
  saveReportingState,
  StateValidationError,
  type PersistedReportingState,
} from "../db.ts"
import {
  getAuthenticatedSession,
  isValidReportingState,
  readJsonBody,
  sendJson,
  sendServerlessSseSnapshot,
} from "../middleware/http.ts"
import { emitRealtimeIntegrationUpdates } from "../services/integrationService.ts"
import type { ApiContext } from "./types.ts"

function waitWithTimeout(promise: Promise<void>, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    if (typeof timer.unref === "function") timer.unref()
    promise.finally(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

export function validateIncomingReportingPayload(
  payload: PersistedReportingState,
  existingState: PersistedReportingState | null,
): string | null {
  const records = Array.isArray(payload.records) ? payload.records : []

  // P2.9: Strictly reject any negative or > 100 percentage values on the server.
  for (const record of records) {
    if (record.type !== "Laporan Triwulan" || !Array.isArray(record.triwulanPrograms)) {
      continue
    }
    for (const prog of record.triwulanPrograms) {
      for (const sas of prog.sasaranList ?? []) {
        const rawPct = (sas.percentage ?? "").trim()
        if (!rawPct) continue
        if (rawPct.startsWith("-")) {
          return `Capaian persentase (${rawPct}%) pada "${prog.program || record.title}" tidak boleh negatif. Masukkan rentang 0 sampai 100.`
        }
        const parsed = parsePercentValue(rawPct)
        if (parsed === null || parsed < 0 || parsed > 100) {
          return `Capaian persentase (${rawPct}%) pada "${prog.program || record.title}" di luar rentang valid 0 sampai 100.`
        }
      }
    }
  }

  // P1.6: Validate newly submitted Sasaran Kinerja records against active master strategic goals.
  const activeGoalsSource: MasterStrategicGoal[] = Array.isArray(
    existingState?.strategicGoals,
  ) && existingState.strategicGoals.length > 0
    ? existingState.strategicGoals
    : Array.isArray(payload.strategicGoals)
      ? payload.strategicGoals
      : []

  if (activeGoalsSource.length > 0) {
    const activeById = new Set(
      activeGoalsSource.filter((g) => g.active !== false).map((g) => g.id),
    )
    const activeByName = new Set(
      activeGoalsSource
        .filter((g) => g.active !== false)
        .map((g) => g.name.trim().toLowerCase()),
    )
    const existingById = new Map<string, HistoryRecord>()
    for (const prev of existingState?.records ?? []) {
      existingById.set(prev.id, prev)
    }

    for (const record of records) {
      if (record.type !== "Sasaran Kinerja" || record.status !== "Menunggu") {
        continue
      }
      const prev = existingById.get(record.id)
      // Validate only newly submitted or modified Menunggu SK documents so historical data is never broken.
      const isNewOrUpdated =
        !prev ||
        prev.status !== "Menunggu" ||
        (record.updatedAt && record.updatedAt !== prev.updatedAt)
      if (!isNewOrUpdated || !Array.isArray(record.criteriaData)) continue

      for (const criteria of record.criteriaData) {
        const strategies = criteria.strategies?.length
          ? criteria.strategies
          : criteria.strategy
            ? [criteria.strategy]
            : []
        for (const strat of strategies) {
          const goalId = strat.strategicGoalId?.trim() || ""
          const goalName = (strat.name || criteria.name || "").trim()
          if (!goalId && !goalName) continue
          const validById = goalId ? activeById.has(goalId) : false
          const validByName = goalName
            ? activeByName.has(goalName.toLowerCase())
            : false
          if (!validById && !validByName) {
            return `Sasaran Strategis "${goalName || goalId}" sudah dihapus atau dinonaktifkan oleh Admin. Pilih Sasaran Strategis aktif sebelum mengirim.`
          }
        }
      }
    }
  }

  return null
}

export async function handleStateRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  url: URL,
  ctx: ApiContext,
): Promise<boolean> {
  if (method === "GET" && pathname === "/api/events") {
    await ctx.ensureReady()
    const meta = await queryStateVersionMeta(ctx.pool)
    if (ctx.config.runtime.isServerless) {
      sendServerlessSseSnapshot(
        res,
        "connected",
        {
          ok: true,
          mode: "serverless-snapshot",
          version: meta.version,
          updatedAt: meta.updatedAt,
        },
        5000,
      )
      return true
    }

    ctx.eventHub.subscribe(req, res, {
      channel: "app",
      initialPayload: {
        ok: true,
        mode: "stream",
        version: meta.version,
        updatedAt: meta.updatedAt,
      },
    })
    return true
  }

  if (method === "GET" && pathname === "/api/state") {
    await ctx.ensureReady()
    const metaOnly =
      url.searchParams.get("meta_only") === "1" ||
      url.searchParams.get("meta_only") === "true"
    if (metaOnly) {
      const meta = await queryStateVersionMeta(ctx.pool)
      sendJson(res, 200, {
        ok: true,
        hasState: meta.version > 0,
        version: meta.version,
        updatedAt: meta.updatedAt,
      })
      return true
    }

    const loaded = await loadReportingState(ctx.pool)
    sendJson(res, 200, {
      ok: true,
      hasState: loaded.state !== null,
      version: loaded.version,
      updatedAt: loaded.updatedAt,
      data: loaded.state,
    })
    return true
  }

  if (method === "PUT" && pathname === "/api/state") {
    const session = getAuthenticatedSession(req, ctx.config)
    if (ctx.config.auth.requireAuthForStateWrite && !session) {
      sendJson(res, 401, {
        ok: false,
        error:
          "Sesi login server diperlukan untuk menyimpan perubahan. Silakan masuk ulang.",
      })
      return true
    }

    await ctx.ensureReady()
    const body = await readJsonBody(req)
    const wrapped =
      body && typeof body === "object"
        ? (body as {
            data?: unknown
            baseVersion?: unknown
            audit?: {
              action?: string
              entityType?: string
              entityId?: string
              summary?: string
              details?: Record<string, unknown>
            }
          })
        : null
    const payload = wrapped && "data" in wrapped ? wrapped.data : body
    const baseVersion =
      wrapped && typeof wrapped.baseVersion === "number"
        ? wrapped.baseVersion
        : null

    if (!isValidReportingState(payload)) {
      sendJson(res, 400, {
        ok: false,
        error: "Data state SIPETRI tidak lengkap atau tidak valid.",
      })
      return true
    }

    let saved: Awaited<ReturnType<typeof saveReportingState>>
    try {
      saved = await saveReportingState(
        ctx.pool,
        payload,
        baseVersion,
        (incoming, existing) =>
          validateIncomingReportingPayload(incoming, existing),
      )
    } catch (error) {
      if (error instanceof StateValidationError) {
        sendJson(res, 400, {
          ok: false,
          error: error.message,
        })
        return true
      }
      throw error
    }

    if (wrapped?.audit?.action && wrapped.audit.summary) {
      await appendAuditLog(ctx.pool, {
        action: wrapped.audit.action,
        entityType: wrapped.audit.entityType || "state",
        entityId: wrapped.audit.entityId || "",
        actorUsername: session?.username || "",
        actorName: session?.displayName || "Pengguna",
        actorRole: session?.role || "",
        summary: wrapped.audit.summary,
        details: wrapped.audit.details ?? {},
      }).catch(() => {})
    }

    ctx.eventHub.broadcastAppStateUpdate({
      version: saved.version,
      updatedAt: saved.updatedAt,
    })

    if (saved.strategicGoalsChanged || saved.sasaranKinerjaChanged) {
      const emitPromise = emitRealtimeIntegrationUpdates(
        {
          pool: ctx.pool,
          config: ctx.config,
          eventHub: ctx.eventHub,
        },
        {
          version: saved.version,
          updatedAt: saved.updatedAt,
          strategicGoalsChanged: saved.strategicGoalsChanged,
          sasaranKinerjaChanged: saved.sasaranKinerjaChanged,
        },
      )
      if (ctx.config.runtime.isServerless) {
        await waitWithTimeout(emitPromise, 6000)
      } else {
        void emitPromise
      }
    }

    sendJson(res, 200, {
      ok: true,
      version: saved.version,
      merged: saved.merged,
      updatedAt: saved.updatedAt,
      ...(saved.merged ? { data: saved.state } : {}),
      syncedDocuments: saved.syncedDocuments,
      syncedTargets: saved.syncedTargets,
      integrationNotified:
        saved.strategicGoalsChanged || saved.sasaranKinerjaChanged,
    })
    return true
  }

  return false
}

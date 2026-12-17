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
import { requireVerifiedSession } from "./authRoutes.ts"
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

  // P2.9 & Item 24: Strictly reject negative/out-of-range percentage & non-HTTPS evidence links on server.
  const existingRecordMap = new Map<string, HistoryRecord>()
  for (const prev of existingState?.records ?? []) {
    existingRecordMap.set(prev.id, prev)
  }

  for (const record of records) {
    if (record.type !== "Laporan Triwulan" || !Array.isArray(record.triwulanPrograms)) {
      continue
    }
    const prevRecord = existingRecordMap.get(record.id)
    const prevEvidenceSet = new Set<string>()
    for (const pProg of prevRecord?.triwulanPrograms ?? []) {
      for (const pSas of pProg.sasaranList ?? []) {
        const prevEv = (pSas.evidence ?? "").trim()
        if (prevEv) prevEvidenceSet.add(prevEv)
      }
    }

    for (const prog of record.triwulanPrograms) {
      for (const sas of prog.sasaranList ?? []) {
        const rawPct = (sas.percentage ?? "").trim()
        if (rawPct) {
          if (rawPct.startsWith("-")) {
            return `Capaian persentase (${rawPct}%) pada "${prog.program || record.title}" tidak boleh negatif. Masukkan rentang 0 sampai 100.`
          }
          const parsed = parsePercentValue(rawPct)
          if (parsed === null || parsed < 0 || parsed > 100) {
            return `Capaian persentase (${rawPct}%) pada "${prog.program || record.title}" di luar rentang valid 0 sampai 100.`
          }
        }

        const rawEv = (sas.evidence ?? "").trim()
        if (rawEv && !prevEvidenceSet.has(rawEv)) {
          if (rawEv.startsWith("/api/evidence/")) {
            if (!/^\/api\/evidence\/[a-zA-Z0-9_-]{4,80}$/.test(rawEv)) {
              return `Tautan berkas bukti "${rawEv}" tidak valid.`
            }
          } else {
            let parsedUrl: URL | null = null
            try {
              parsedUrl = new URL(rawEv)
            } catch {
              parsedUrl = null
            }
            if (!parsedUrl || parsedUrl.protocol !== "https:" || !parsedUrl.hostname) {
              return `Tautan evidence pada "${prog.program || record.title}" wajib menggunakan protokol https:// yang valid (bukan http:// atau tautan tidak aman).`
            }
          }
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

  // Item 21: Admin-only controlled QA cleanup endpoint (with mandatory confirmation phrase + reason + audit trail)
  if (method === "POST" && pathname === "/api/admin/qa-cleanup") {
    const session = await requireVerifiedSession(req, res, ctx, {
      requireAdmin: true,
      forbiddenMessage:
        "Akses ditolak. Pembersihan data QA hanya dapat dilakukan oleh Admin.",
    })
    if (!session) return true

    const body = (await readJsonBody(req)) as {
      year?: unknown
      recordIds?: unknown
      reason?: unknown
      confirmPhrase?: unknown
    }
    const confirmPhrase =
      typeof body?.confirmPhrase === "string" ? body.confirmPhrase.trim() : ""
    const reason = typeof body?.reason === "string" ? body.reason.trim() : ""
    const targetYear = typeof body?.year === "string" ? body.year.trim() : ""
    const targetRecordIds = Array.isArray(body?.recordIds)
      ? body.recordIds
          .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          .map((id) => id.trim())
      : []

    if (confirmPhrase !== "HAPUS QA") {
      sendJson(res, 400, {
        ok: false,
        error: 'Ketik frasa konfirmasi persis "HAPUS QA" untuk melanjutkan pembersihan terkendali.',
      })
      return true
    }
    if (reason.length < 5) {
      sendJson(res, 400, {
        ok: false,
        error: "Alasan pembersihan QA wajib diisi minimal 5 karakter untuk catatan audit.",
      })
      return true
    }
    if (!targetYear && targetRecordIds.length === 0) {
      sendJson(res, 400, {
        ok: false,
        error: "Pilih minimal satu tahun QA atau dokumen QA yang akan dibersihkan.",
      })
      return true
    }

    const loaded = await loadReportingState(ctx.pool)
    if (!loaded.state) {
      sendJson(res, 404, {
        ok: false,
        error: "Data state SIPETRI belum tersedia di server.",
      })
      return true
    }

    const currentState = loaded.state
    const existingRecords = Array.isArray(currentState.records)
      ? currentState.records
      : []
    const nowIso = new Date().toISOString()
    const targetIdSet = new Set(targetRecordIds)
    const deletedIds: string[] = []
    const remainingRecords = existingRecords.filter((rec) => {
      const recYearMatch = targetYear
        ? (rec.period || "").includes(targetYear)
        : false
      const matched = recYearMatch || targetIdSet.has(rec.id)
      if (matched) deletedIds.push(rec.id)
      return !matched
    })

    const nextDeletedRecordIds: Record<string, string> = {
      ...(currentState.deletedRecordIds ?? {}),
    }
    for (const id of deletedIds) {
      nextDeletedRecordIds[id] = nowIso
    }

    const nextAvailableYears = Array.isArray(currentState.availableYears)
      ? currentState.availableYears.filter((y) => y !== targetYear)
      : []
    const nextDeletedYears = Array.from(
      new Set([
        ...(Array.isArray(currentState.deletedYears) ? currentState.deletedYears : []),
        ...(targetYear ? [targetYear] : []),
      ]),
    )

    const currentPeriods =
      currentState.periods && typeof currentState.periods === "object"
        ? { ...(currentState.periods as Record<string, unknown>) }
        : {}
    if (targetYear) {
      for (const key of Object.keys(currentPeriods)) {
        if (key === targetYear || key.endsWith(`_${targetYear}`) || key.includes(targetYear)) {
          delete currentPeriods[key]
        }
      }
    }

    const safeNextYear =
      targetYear && currentState.year === targetYear
        ? nextAvailableYears[0] || String(new Date().getFullYear())
        : currentState.year

    const nextState: PersistedReportingState = {
      ...currentState,
      year: safeNextYear,
      availableYears:
        nextAvailableYears.length > 0 ? nextAvailableYears : [safeNextYear],
      records: remainingRecords,
      periods: currentPeriods,
      deletedRecordIds: nextDeletedRecordIds,
      deletedYears: nextDeletedYears,
    }

    const saved = await saveReportingState(ctx.pool, nextState, loaded.version)
    await appendAuditLog(ctx.pool, {
      action: "qa_cleanup",
      entityType: targetYear ? "year" : "record",
      entityId: targetYear || deletedIds.slice(0, 5).join(", "),
      actorUsername: session.username,
      actorName: session.displayName || "Admin",
      actorRole: session.role,
      summary: targetYear
        ? `Admin melakukan pembersihan terkendali tahun QA ${targetYear} (${deletedIds.length} dokumen dihapus). Alasan: ${reason}`
        : `Admin membersihkan ${deletedIds.length} dokumen QA terkendali. Alasan: ${reason}`,
      details: {
        targetYear: targetYear || null,
        deletedCount: deletedIds.length,
        deletedRecordIds: deletedIds.slice(0, 100),
        reason,
      },
    }).catch(() => {})

    ctx.eventHub.broadcastAppStateUpdate({
      version: saved.version,
      updatedAt: saved.updatedAt,
    })

    sendJson(res, 200, {
      ok: true,
      deletedRecordsCount: deletedIds.length,
      removedCount: deletedIds.length,
      deletedYear: targetYear || null,
      message: targetYear
        ? `Pembersihan QA Tahun ${targetYear} berhasil (${deletedIds.length} dokumen dihapus dan tercatat di log audit).`
        : `Pembersihan ${deletedIds.length} dokumen QA berhasil dan tercatat di log audit.`,
      version: saved.version,
      updatedAt: saved.updatedAt,
      data: saved.state,
    })
    return true
  }

  if (method === "PUT" && pathname === "/api/state") {
    let session = getAuthenticatedSession(req, ctx.config)
    if (ctx.config.auth.requireAuthForStateWrite) {
      session = await requireVerifiedSession(req, res, ctx, {
        unauthenticatedMessage:
          "Sesi login server diperlukan untuk menyimpan perubahan. Silakan masuk ulang.",
      })
      if (!session) return true
    } else {
      await ctx.ensureReady()
    }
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

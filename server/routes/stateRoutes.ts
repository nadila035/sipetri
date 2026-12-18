import type { IncomingMessage, ServerResponse } from "node:http"
import type { HistoryRecord, MasterStrategicGoal } from "../../src/types/index.ts"
import { parsePercentValue } from "../../src/utils/triwulanInput.ts"
import { getPeriodState, type Period } from "../../src/utils/workflow.ts"
import {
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
import { isSafeEvidenceAttachment } from "./evidenceRoutes.ts"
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

function isSafeEvidenceUrlValue(raw: string): { ok: true } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true }
  if (/\s/.test(trimmed)) {
    return { ok: false, error: "Tautan evidence tidak boleh mengandung spasi." }
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)|%2e%2e|%252e|[\\]|%5c|%00|\u0000/i.test(trimmed)) {
    return {
      ok: false,
      error: "Tautan evidence mengandung pola path traversal yang tidak diizinkan.",
    }
  }
  if (trimmed.startsWith("/api/evidence/")) {
    if (!/^\/api\/evidence\/[a-zA-Z0-9_-]{4,80}$/.test(trimmed)) {
      return { ok: false, error: `Tautan berkas bukti "${trimmed}" tidak valid.` }
    }
    return { ok: true }
  }
  let parsedUrl: URL | null = null
  try {
    parsedUrl = new URL(trimmed)
  } catch {
    parsedUrl = null
  }
  if (!parsedUrl || parsedUrl.protocol !== "https:" || !parsedUrl.hostname) {
    return {
      ok: false,
      error: "Tautan evidence wajib menggunakan protokol https:// yang valid (bukan http:// atau tautan tidak aman).",
    }
  }
  if (parsedUrl.username || parsedUrl.password) {
    return {
      ok: false,
      error: "Tautan evidence tidak boleh menyertakan kredensial pengguna/sandi.",
    }
  }
  const host = parsedUrl.hostname.toLowerCase()
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    !host.includes(".")
  ) {
    return {
      ok: false,
      error: "Tautan evidence harus mengarah ke domain publik yang valid (bukan localhost/alamat internal).",
    }
  }
  return { ok: true }
}

export function isProtectedProductionYear(
  yearStr: string,
  state?: { year?: string; periods?: Record<string, { open?: boolean }> } | null,
  nowMs = Date.now(),
): { protected: boolean; reason?: string } {
  if (!/^\d{4}$/.test(yearStr)) {
    return { protected: true, reason: "Format tahun harus 4 digit angka (contoh: 2099)." }
  }
  if (state?.year && yearStr === state.year) {
    return {
      protected: true,
      reason: `Tahun ${yearStr} sedang menjadi tahun aktif unit. Pindahkan periode aktif terlebih dahulu.`,
    }
  }
  const currentJakartaYear = Number(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
    }).format(new Date(nowMs)),
  )
  const numericYear = Number(yearStr)
  if (numericYear <= currentJakartaYear + 1) {
    return {
      protected: true,
      reason: `Tahun ${yearStr} termasuk tahun produksi/operasional yang dilindungi (hanya tahun uji coba QA > ${currentJakartaYear + 1} yang boleh dibersihkan).`,
    }
  }
  const periods =
    state?.periods && typeof state.periods === "object"
      ? (state.periods as Record<string, Period>)
      : {}
  for (const [key, period] of Object.entries(periods)) {
    if (!key.startsWith(`${yearStr}-`)) continue
    if (getPeriodState(period, nowMs).canSubmit) {
      return {
        protected: true,
        reason: `Tahun ${yearStr} masih memiliki periode yang sedang dibuka (${key}). Tutup periode terlebih dahulu.`,
      }
    }
  }
  return { protected: false }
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
    if (record.type !== "Laporan Triwulan") {
      continue
    }
    const prevRecord = existingRecordMap.get(record.id)
    if (!Array.isArray(record.triwulanPrograms) || record.triwulanPrograms.length === 0) {
      const prevLegacyEv = new Set(
        (prevRecord?.items ?? [])
          .filter((it) => it.label === "Link Evidence" && typeof it.value === "string")
          .map((it) => it.value.trim()),
      )
      for (const item of record.items ?? []) {
        if (item.label !== "Link Evidence" || typeof item.value !== "string") continue
        const val = item.value.trim()
        if (!val || val === "-" || prevLegacyEv.has(val)) continue
        const check = isSafeEvidenceUrlValue(val)
        if (!check.ok) {
          return `${check.error} (${record.title || record.id})`
        }
      }
      continue
    }
    const prevEvidenceByRow = new Map<string, string>()
    const prevFileUrlByRow = new Map<string, string>()
    for (const pProg of prevRecord?.triwulanPrograms ?? []) {
      for (const pSas of pProg.sasaranList ?? []) {
        const key = `${pProg.id || pProg.program}::${pSas.id || pSas.target}`
        const prevEv = (pSas.evidence ?? "").trim()
        if (prevEv) prevEvidenceByRow.set(key, prevEv)
        const prevFileUrl = (pSas.evidenceFile?.url ?? "").trim()
        if (prevFileUrl) prevFileUrlByRow.set(key, prevFileUrl)
      }
    }

    for (const prog of record.triwulanPrograms) {
      for (const sas of prog.sasaranList ?? []) {
        const rowKey = `${prog.id || prog.program}::${sas.id || sas.target}`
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
        if (rawEv && prevEvidenceByRow.get(rowKey) !== rawEv) {
          const check = isSafeEvidenceUrlValue(rawEv)
          if (!check.ok) {
            return `${check.error} (${prog.program || record.title})`
          }
        }

        const rawFileUrl = (sas.evidenceFile?.url ?? "").trim()
        const prevFileObj = prevRecord?.triwulanPrograms
          ?.find((p) => (p.id || p.program) === (prog.id || prog.program))
          ?.sasaranList?.find((s) => (s.id || s.target) === (sas.id || sas.target))
          ?.evidenceFile
        if (
          sas.evidenceFile &&
          (prevFileUrlByRow.get(rowKey) !== rawFileUrl ||
            (prevFileObj?.name ?? "") !== (sas.evidenceFile.name ?? ""))
        ) {
          const attCheck = isSafeEvidenceAttachment(sas.evidenceFile)
          if (!attCheck.ok) {
            return `Berkas lampiran tidak valid pada "${prog.program || record.title}": ${attCheck.error}`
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

      // Item 5: Reject exact duplicate rows (SS + Program + Sasaran + Keterangan) in newly submitted SK
      const seenSkRows = new Set<string>()
      const normText = (v?: string) => (v ?? "").trim().replace(/\s+/g, " ").toLowerCase()
      const normOpt = (v?: string) => {
        const n = normText(v)
        return n === "-" ? "" : n
      }
      for (const criteria of record.criteriaData) {
        const strategies = criteria.strategies?.length
          ? criteria.strategies
          : criteria.strategy
            ? [criteria.strategy]
            : []
        for (const strat of strategies) {
          const gKey = normText(strat.name || criteria.name)
          for (const prog of strat.programs ?? []) {
            const pKey = normText(prog.name)
            const sList = Array.isArray(prog.sasaranList) && prog.sasaranList.length > 0
              ? prog.sasaranList.map((s) => ({ text: s.sasaran, note: s.keterangan }))
              : (prog.targets ?? []).map((t) => ({ text: t.target, note: t.notes }))
            for (const s of sList) {
              const tKey = normText(s.text)
              const nKey = normOpt(s.note)
              if (!gKey || !pKey || !tKey) continue
              const sig = `${gKey}||${pKey}||${tKey}||${nKey}`
              if (seenSkRows.has(sig)) {
                return `Baris duplikat terdeteksi pada "${record.title}": kombinasi Sasaran Strategis, Program Kerja, Sasaran Kinerja, dan Keterangan tidak boleh persis sama.`
              }
              seenSkRows.add(sig)
            }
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
        lastWriteIds: meta.lastWriteIds,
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

    if (!targetYear && targetRecordIds.length === 0) {
      sendJson(res, 400, {
        ok: false,
        error: "Pilih minimal satu tahun QA yang akan dibersihkan.",
      })
      return true
    }
    if (targetYear && !/^\d{4}$/.test(targetYear)) {
      sendJson(res, 400, {
        ok: false,
        error: "Format tahun QA tidak valid. Gunakan 4 digit tahun (contoh: 2099).",
      })
      return true
    }
    const expectedConfirm = targetYear || "HAPUS QA"
    if (confirmPhrase !== expectedConfirm) {
      sendJson(res, 400, {
        ok: false,
        error: targetYear
          ? `Ketik tahun konfirmasi persis "${targetYear}" untuk melanjutkan pembersihan QA.`
          : 'Ketik frasa konfirmasi persis "HAPUS QA" untuk melanjutkan pembersihan terkendali.',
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

    const loaded = await loadReportingState(ctx.pool)
    if (!loaded.state) {
      sendJson(res, 404, {
        ok: false,
        error: "Data state SIPETRI belum tersedia di server.",
      })
      return true
    }

    const currentState = loaded.state
    if (targetYear) {
      const guard = isProtectedProductionYear(targetYear, currentState)
      if (guard.protected) {
        sendJson(res, 400, {
          ok: false,
          error: guard.reason || `Tahun ${targetYear} dilindungi dan tidak dapat dihapus.`,
        })
        return true
      }
    }

    const existingRecords = Array.isArray(currentState.records)
      ? currentState.records
      : []
    const nowIso = new Date().toISOString()
    const targetIdSet = new Set(targetRecordIds)
    const yearWordRe = targetYear ? new RegExp(`\\b${targetYear}\\b`) : null
    const deletedIds: string[] = []
    let deletedDraftCount = 0
    let deletedSubmittedCount = 0
    const remainingRecords = existingRecords.filter((rec) => {
      const recYearMatch = yearWordRe ? yearWordRe.test(rec.period || "") : false
      const matched = recYearMatch || targetIdSet.has(rec.id)
      if (matched) {
        deletedIds.push(rec.id)
        if (rec.status === "Draf") deletedDraftCount += 1
        else deletedSubmittedCount += 1
      }
      return !matched
    })

    const deletedIdSet = new Set(deletedIds)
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
        if (key === targetYear || key.startsWith(`${targetYear}-`) || key.endsWith(`_${targetYear}`)) {
          delete currentPeriods[key]
        }
      }
    }

    const existingNotifs = Array.isArray(currentState.notifications)
      ? (currentState.notifications as Array<{
          id?: string
          recordId?: string
          periodLabel?: string
        }>)
      : []
    const nextDeletedNotifIds: Record<string, string> = {
      ...(currentState.deletedNotificationIds &&
      typeof currentState.deletedNotificationIds === "object"
        ? currentState.deletedNotificationIds
        : {}),
    }
    const nextNotifications = existingNotifs.filter((n) => {
      const drop =
        Boolean(n.recordId && deletedIdSet.has(n.recordId)) ||
        Boolean(yearWordRe && n.periodLabel && yearWordRe.test(n.periodLabel))
      if (drop && n.id) {
        nextDeletedNotifIds[n.id] = nowIso
      }
      return !drop
    })

    const nextState: PersistedReportingState = {
      ...currentState,
      year: currentState.year,
      availableYears:
        nextAvailableYears.length > 0 ? nextAvailableYears : [currentState.year],
      records: remainingRecords,
      notifications: nextNotifications,
      periods: currentPeriods,
      deletedRecordIds: nextDeletedRecordIds,
      deletedNotificationIds: nextDeletedNotifIds,
      deletedYears: nextDeletedYears,
    }

    const saved = await saveReportingState(
      ctx.pool,
      nextState,
      loaded.version,
      undefined,
      {
        actorRole: session.role,
        audit: {
          action: "qa_cleanup",
          entityType: targetYear ? "year" : "record",
          entityId: targetYear || deletedIds.slice(0, 5).join(", "),
          actorUsername: session.username,
          actorName: session.displayName || "Admin",
          actorRole: session.role,
          summary: targetYear
            ? `Admin melakukan pembersihan terkendali tahun QA ${targetYear} (${deletedIds.length} dokumen: ${deletedSubmittedCount} terkirim, ${deletedDraftCount} draf). Alasan: ${reason}`
            : `Admin membersihkan ${deletedIds.length} dokumen QA terkendali. Alasan: ${reason}`,
          details: {
            targetYear: targetYear || null,
            deletedCount: deletedIds.length,
            deletedSubmittedCount,
            deletedDraftCount,
            deletedRecordIds: deletedIds.slice(0, 100),
            reason,
          },
        },
      },
    )
    const auditRecorded = saved.auditRecorded

    ctx.eventHub.broadcastAppStateUpdate({
      version: saved.version,
      updatedAt: saved.updatedAt,
    })

    sendJson(res, 200, {
      ok: true,
      deletedRecordsCount: deletedIds.length,
      deletedSubmittedCount,
      deletedDraftCount,
      removedCount: deletedIds.length,
      deletedYear: targetYear || null,
      auditRecorded,
      message: targetYear
        ? `Pembersihan QA Tahun ${targetYear} berhasil (${deletedIds.length} dokumen dihapus${auditRecorded ? " dan tercatat di log audit" : ""}).`
        : `Pembersihan ${deletedIds.length} dokumen QA berhasil${auditRecorded ? " dan tercatat di log audit" : ""}.`,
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
    const expectedUserHeader = req.headers["x-expected-user"]
    const expectedUser = (
      Array.isArray(expectedUserHeader)
        ? expectedUserHeader[0]
        : expectedUserHeader || ""
    )
      .trim()
      .toLowerCase()
    if (
      session &&
      expectedUser &&
      expectedUser !== session.username.trim().toLowerCase()
    ) {
      sendJson(res, 409, {
        ok: false,
        code: "SESSION_MISMATCH",
        activeUsername: session.username,
        activeDisplayName: session.displayName,
        error: `Sesi browser telah berganti ke @${session.username}. Muat ulang halaman sebelum menyimpan perubahan agar data tidak tertukar akun.`,
      })
      return true
    }

    const body = await readJsonBody(req)
    const wrapped =
      body && typeof body === "object"
        ? (body as {
            data?: unknown
            baseVersion?: unknown
            writeId?: unknown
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
    const writeId =
      wrapped && typeof wrapped.writeId === "string" ? wrapped.writeId : undefined

    const adminOnlyActions = new Set([
      "period_updated",
      "year_added",
      "year_deleted",
      "master_goal_created",
      "master_goal_updated",
      "master_goal_deleted",
      "document_approved",
      "revision_requested",
      "validation_cancelled",
      "reminder_broadcast",
    ])
    if (
      session &&
      session.role !== "admin" &&
      wrapped?.audit?.action &&
      adminOnlyActions.has(wrapped.audit.action)
    ) {
      sendJson(res, 403, {
        ok: false,
        code: "FORBIDDEN",
        error: "Tindakan ini hanya dapat dilakukan oleh akun Admin.",
      })
      return true
    }

    if (!isValidReportingState(payload)) {
      sendJson(res, 400, {
        ok: false,
        error: "Data state SIPETRI tidak lengkap atau tidak valid.",
      })
      return true
    }

    const auditEntry =
      wrapped?.audit?.action && wrapped.audit.summary
        ? {
            action: wrapped.audit.action,
            entityType: wrapped.audit.entityType || "state",
            entityId: wrapped.audit.entityId || "",
            actorUsername: session?.username || "",
            actorName: session?.displayName || "Pengguna",
            actorRole: session?.role || "",
            summary: wrapped.audit.summary,
            details: wrapped.audit.details ?? {},
          }
        : null

    let saved: Awaited<ReturnType<typeof saveReportingState>>
    try {
      saved = await saveReportingState(
        ctx.pool,
        payload,
        baseVersion,
        (incoming, existing) =>
          validateIncomingReportingPayload(incoming, existing),
        {
          actorRole: session?.role,
          writeId,
          audit: auditEntry,
        },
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

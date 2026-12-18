import type { IncomingMessage, ServerResponse } from "node:http"
import type { HistoryRecord, MasterStrategicGoal } from "../../src/types/index.ts"
import {
  areSasaranNotesConflicting,
  normalizeStrategicGoalMatchKey,
} from "../../src/utils/strategicGoals.ts"
import {
  canonicalJson,
  isValidReportingStatePatch,
  type ReportingStatePatch,
} from "../../src/utils/statePatch.ts"
import { parsePercentValue } from "../../src/utils/triwulanInput.ts"
import { getPeriodState, type Period } from "../../src/utils/workflow.ts"
import {
  loadReportingState,
  queryStateVersionMeta,
  saveReportingState,
  StateConflictError,
  StateValidationError,
  type PersistedReportingState,
} from "../db.ts"
import {
  getAuthenticatedSession,
  isValidReportingState,
  readJsonBody,
  sendJson,
  sendServerlessSseSnapshot,
  stringHasPathTraversal,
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

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase()
  if (!host || host.startsWith("[") || host.endsWith("]")) return true
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    !host.includes(".") ||
    host.startsWith(".") ||
    host.endsWith(".")
  ) {
    return true
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true
    }
  }
  return false
}

function isSafeEvidenceUrlValue(raw: string): { ok: true } | { ok: false; error: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true }
  if (/\s|[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/.test(trimmed)) {
    return { ok: false, error: "Tautan evidence tidak boleh mengandung spasi atau karakter kontrol." }
  }
  if (stringHasPathTraversal(trimmed)) {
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
  if (isPrivateOrLocalHostname(parsedUrl.hostname)) {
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
  caller?: { role?: string; subUnit?: string },
  changedRecordIds?: Set<string>,
): string | null {
  const allRecords = Array.isArray(payload.records) ? payload.records : []
  const records = changedRecordIds
    ? allRecords.filter((r) => r && changedRecordIds.has(r.id))
    : allRecords
  if (records.length === 0) return null
  const isNonAdmin = Boolean(caller?.role && caller.role !== "admin")

  // P2.9 & Item 24: Strictly reject negative/out-of-range percentage & non-HTTPS evidence links on server.
  const existingRecordMap = new Map<string, HistoryRecord>()
  for (const prev of existingState?.records ?? []) {
    existingRecordMap.set(prev.id, prev)
  }

  // Protect existing approved records from being reverted or altered by non-admin callers
  if (isNonAdmin) {
    for (const record of records) {
      const prev = existingRecordMap.get(record.id)
      if (!prev) continue
      if (prev.status === "Disetujui" && record.status !== "Disetujui") {
        return `Dokumen "${prev.title || prev.id}" sudah berstatus Sudah Dilaporkan dan tidak dapat diubah statusnya oleh akun unit.`
      }
      if (prev.status === "Disetujui") {
        const prevBody = canonicalJson({
          c: prev.criteriaData ?? null,
          t: prev.triwulanPrograms ?? null,
        })
        const nextBody = canonicalJson({
          c: record.criteriaData ?? null,
          t: record.triwulanPrograms ?? null,
        })
        if (prevBody !== nextBody) {
          return `Dokumen "${prev.title || prev.id}" sudah disahkan dan tidak dapat dimodifikasi oleh akun unit.`
        }
      }
    }
  }

  for (const record of records) {
    if (record.type !== "Laporan Triwulan") {
      continue
    }
    const prevRecord = existingRecordMap.get(record.id)
    // Always validate newly added/changed Link Evidence items (even when triwulanPrograms is also present)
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
    if (!Array.isArray(record.triwulanPrograms) || record.triwulanPrograms.length === 0) {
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
          (!prevFileObj ||
            prevFileUrlByRow.get(rowKey) !== rawFileUrl ||
            (prevFileObj.name ?? "") !== (sas.evidenceFile.name ?? "") ||
            (prevFileObj.id ?? "") !== (sas.evidenceFile.id ?? "") ||
            (prevFileObj.mimeType ?? "") !== (sas.evidenceFile.mimeType ?? ""))
        ) {
          const attCheck = isSafeEvidenceAttachment(sas.evidenceFile)
          if (!attCheck.ok) {
            return `Berkas lampiran tidak valid pada "${prog.program || record.title}": ${attCheck.error}`
          }
        }
      }
    }
  }

  const existingById = new Map<string, HistoryRecord>()
  for (const prev of existingState?.records ?? []) {
    existingById.set(prev.id, prev)
  }
  const hasSkContentChanged = (record: HistoryRecord, prev?: HistoryRecord): boolean => {
    if (!prev) return true
    return (
      JSON.stringify(record.criteriaData ?? null) !==
        JSON.stringify(prev.criteriaData ?? null) ||
      JSON.stringify(record.items ?? null) !== JSON.stringify(prev.items ?? null)
    )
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
        .map((g) => normalizeStrategicGoalMatchKey(g.name, undefined, [])),
    )

    for (const record of records) {
      if (record.type !== "Sasaran Kinerja" || record.status !== "Menunggu") {
        continue
      }
      const prev = existingById.get(record.id)
      const isNewOrUpdated =
        !prev ||
        prev.status !== "Menunggu" ||
        (record.updatedAt && record.updatedAt !== prev.updatedAt) ||
        hasSkContentChanged(record, prev)
      if (!isNewOrUpdated || !Array.isArray(record.criteriaData)) continue

      for (const criteria of record.criteriaData) {
        const strategies = criteria.strategies?.length
          ? criteria.strategies
          : criteria.strategy
            ? [criteria.strategy]
            : []
        for (const strat of strategies) {
          const goalId = strat.strategicGoalId?.trim() || ""
          const goalName = (strat.name ?? "").trim() || (criteria.name ?? "").trim()
          if (!goalId && !goalName) continue
          const validById = goalId ? activeById.has(goalId) : false
          const validByName = goalName
            ? activeByName.has(
                normalizeStrategicGoalMatchKey(goalName, undefined, activeGoalsSource),
              )
            : false
          if (!validById && !validByName) {
            return `Sasaran Strategis "${goalName || goalId}" sudah dihapus atau dinonaktifkan oleh Admin. Pilih Sasaran Strategis aktif sebelum mengirim.`
          }
        }
      }
    }
  }

  // Item 5: Reject exact duplicate rows (SS + Program + Sasaran, plus identical or empty optional Keterangan)
  // on any new/modified SK (including newly created/edited Disetujui, Draf/Revisi/Menunggu, and items-only legacy records).
  const normText = (v?: string) => (v ?? "").trim().replace(/\s+/g, " ").toLowerCase()
  const hasSkDuplicateNote = (seen: Map<string, string[]>, baseKey: string, note?: string): boolean => {
    const rawNote = note ?? ""
    const prevNotes = seen.get(baseKey)
    if (prevNotes) {
      if (prevNotes.some((existingNote) => areSasaranNotesConflicting(existingNote, rawNote))) {
        return true
      }
      prevNotes.push(rawNote)
      return false
    }
    seen.set(baseKey, [rawNote])
    return false
  }
  for (const record of records) {
    if (record.type !== "Sasaran Kinerja") continue
    const prev = existingById.get(record.id)
    if (
      record.status === "Disetujui" &&
      prev &&
      prev.status === "Disetujui" &&
      !hasSkContentChanged(record, prev)
    ) {
      continue
    }
    if (prev && !hasSkContentChanged(record, prev) && prev.status === record.status) {
      continue
    }
    const seenSkNotes = new Map<string, string[]>()
    if (Array.isArray(record.criteriaData) && record.criteriaData.length > 0) {
      for (const criteria of record.criteriaData) {
        const strategies = criteria.strategies?.length
          ? criteria.strategies
          : criteria.strategy
            ? [criteria.strategy]
            : []
        for (const strat of strategies) {
          const legacyStrat = strat as { name?: string; strategicGoal?: string }
          const rawGoalName =
            (legacyStrat.name ?? "").trim() ||
            (legacyStrat.strategicGoal ?? "").trim() ||
            (criteria.name ?? "").trim()
          const gKey = normalizeStrategicGoalMatchKey(
            rawGoalName,
            strat.strategicGoalId,
            activeGoalsSource,
          )
          for (const prog of strat.programs ?? []) {
            const pKey = normText(prog.name)
            const sList =
              Array.isArray(prog.sasaranList) && prog.sasaranList.length > 0
                ? prog.sasaranList.map((s) => {
                    const ls = s as { sasaran?: string; target?: string; keterangan?: string; notes?: string }
                    return { text: ls.sasaran ?? ls.target, note: ls.keterangan ?? ls.notes }
                  })
                : (prog.targets ?? []).map((t) => ({ text: t.target, note: t.notes }))
            for (const s of sList) {
              const tKey = normText(s.text)
              if (!gKey || !pKey || !tKey) continue
              const baseKey = `${gKey}||${pKey}||${tKey}`
              if (hasSkDuplicateNote(seenSkNotes, baseKey, s.note)) {
                return `Baris duplikat terdeteksi pada "${record.title}": kombinasi Sasaran Strategis, Program Kerja, dan Sasaran Kinerja tidak boleh sama (isi Keterangan berbeda jika memang target terpisah).`
              }
            }
          }
        }
      }
    } else if (Array.isArray(record.items) && record.items.length > 0) {
      let curGoal = ""
      let curProg = ""
      let curSas = ""
      let curKet = ""
      const flushRow = (): string | null => {
        if (!curGoal && !curProg && !curSas) return null
        const gKey = normalizeStrategicGoalMatchKey(curGoal, undefined, activeGoalsSource)
        const pKey = normText(curProg)
        const tKey = normText(curSas)
        const rawKet = curKet
        curSas = ""
        curKet = ""
        if (!gKey || !pKey || !tKey) return null
        const baseKey = `${gKey}||${pKey}||${tKey}`
        if (hasSkDuplicateNote(seenSkNotes, baseKey, rawKet)) {
          return `Baris duplikat terdeteksi pada "${record.title}": kombinasi Sasaran Strategis, Program Kerja, dan Sasaran Kinerja tidak boleh sama (isi Keterangan berbeda jika memang target terpisah).`
        }
        return null
      }
      for (const it of record.items) {
        if (it.label === "Sasaran Strategis" || it.label === "Strategi") {
          const err = flushRow()
          if (err) return err
          curGoal = it.value
        } else if (it.label === "Program Kerja") {
          const err = flushRow()
          if (err) return err
          curProg = it.value
        } else if (it.label === "Sasaran Kinerja" || it.label === "Sasaran") {
          const err = flushRow()
          if (err) return err
          curSas = it.value
        } else if (it.label === "Keterangan") {
          curKet = it.value
        }
      }
      const err = flushRow()
      if (err) return err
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

    const expectedCleanupUserHdr = req.headers["x-expected-user"]
    const expectedCleanupUser = (
      Array.isArray(expectedCleanupUserHdr)
        ? expectedCleanupUserHdr[0]
        : expectedCleanupUserHdr || ""
    )
      .trim()
      .toLowerCase()
    if (
      expectedCleanupUser &&
      expectedCleanupUser !== session.username.trim().toLowerCase()
    ) {
      sendJson(res, 409, {
        ok: false,
        code: "SESSION_MISMATCH",
        activeUsername: session.username,
        activeDisplayName: session.displayName,
        error: `Sesi browser telah berganti ke @${session.username}. Muat ulang halaman sebelum menjalankan pembersihan QA.`,
      })
      return true
    }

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
    if (!targetYear && targetIdSet.size > 0) {
      for (const rec of existingRecords) {
        if (!targetIdSet.has(rec.id)) continue
        const recYr = (rec.period || "").match(/\b(\d{4})\b/)?.[1]
        if (recYr) {
          const recGuard = isProtectedProductionYear(recYr, currentState)
          if (recGuard.protected) {
            sendJson(res, 400, {
              ok: false,
              error: `Dokumen "${rec.id}" berada pada tahun ${recYr} yang dilindungi: ${recGuard.reason}`,
            })
            return true
          }
        }
      }
    }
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

    let saved: Awaited<ReturnType<typeof saveReportingState>>
    try {
      saved = await saveReportingState(
        ctx.pool,
        nextState,
        loaded.version,
        (_incoming, liveExisting) => {
          if (targetYear) {
            const g = isProtectedProductionYear(targetYear, liveExisting)
            if (g.protected) return g.reason || `Tahun ${targetYear} dilindungi.`
          }
          return null
        },
        {
          actorRole: session.role,
          actorUnit: session.subUnit || session.username,
          rejectStaleConflict: true,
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
    } catch (error) {
      if (error instanceof StateConflictError) {
        sendJson(res, 409, { ok: false, code: "STATE_CONFLICT", error: error.message })
        return true
      }
      if (error instanceof StateValidationError) {
        sendJson(res, 400, { ok: false, error: error.message })
        return true
      }
      throw error
    }
    const auditRecorded = saved.auditRecorded

    if (!saved.unchanged) {
      ctx.eventHub.broadcastAppStateUpdate({
        version: saved.version,
        updatedAt: saved.updatedAt,
      })
    }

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
            patch?: unknown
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
    const incomingPatch: ReportingStatePatch | null =
      wrapped && "patch" in wrapped && isValidReportingStatePatch(wrapped.patch)
        ? wrapped.patch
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
      "master_goal_activated",
      "master_goal_deactivated",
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

    if (!incomingPatch && !isValidReportingState(payload)) {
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
        incomingPatch ? null : (payload as PersistedReportingState),
        baseVersion,
        (incoming, existing, changedRecordIds) =>
          validateIncomingReportingPayload(
            incoming,
            existing,
            session ? { role: session.role, subUnit: session.subUnit } : undefined,
            changedRecordIds,
          ),
        {
          actorRole: session?.role,
          actorUnit: session?.subUnit || session?.username,
          writeId,
          audit: auditEntry,
          patch: incomingPatch,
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
      if (error instanceof StateConflictError) {
        sendJson(res, 409, {
          ok: false,
          code: error.message.startsWith("FULL_SYNC_REQUIRED")
            ? "FULL_SYNC_REQUIRED"
            : "STATE_CONFLICT",
          error: error.message.replace(/^FULL_SYNC_REQUIRED:\s*/, ""),
        })
        return true
      }
      throw error
    }

    if (!saved.unchanged) {
      ctx.eventHub.broadcastAppStateUpdate({
        version: saved.version,
        updatedAt: saved.updatedAt,
      })
    }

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
      unchanged: saved.unchanged,
      updatedAt: saved.updatedAt,
      ...(saved.merged || saved.serverAdjusted ? { data: saved.state } : {}),
      syncedDocuments: saved.syncedDocuments,
      syncedTargets: saved.syncedTargets,
      integrationNotified:
        saved.strategicGoalsChanged || saved.sasaranKinerjaChanged,
    })
    return true
  }

  return false
}

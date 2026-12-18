import type { HistoryRecord, LateStatus, MasterStrategicGoal } from "../types"
import {
  buildTriwulanItems,
  formatStageWithTargetTime,
  splitStageTargetTime,
} from "./drafts.ts"
import {
  checkEvidenceLink,
  normalizePercentString,
  parsePercentValue,
} from "./triwulanInput.ts"
import { computeLateStatus } from "./annualSources.ts"
import {
  areSasaranNotesConflicting,
  normalizeStrategicGoalMatchKey,
} from "./strategicGoals.ts"
import { resolveRecordSubmittedTimestamp } from "./statusRules.ts"
import {
  compareQuarters,
  isPeriodClosedForOverdue,
  quarterFromMonth,
  resolveEffectiveOriginalDeadline,
  type Period,
} from "./workflow.ts"

export function reviseRecord(
  record: HistoryRecord,
  edits: Record<number, string>,
  actorName?: string,
  options?: {
    periods?: Record<string, Period>
    nowMs?: number
  },
): HistoryRecord {
  if (record.status !== "Revisi") return record

  const items = record.items.map((item, i) => ({
    ...item,
    value: edits[i] ?? item.value,
    note: undefined,
    needsRevision: false,
  }))

  const values = new Map<string, string[]>()

  items.forEach((item) =>
    values.set(item.label, [...(values.get(item.label) ?? []), item.value]),
  )

  const take = (label: string, fallback: string) =>
    values.get(label)?.shift() ?? fallback

  const takeAny = (labels: string[], fallback: string) => {
    for (const label of labels) {
      const bucket = values.get(label)
      if (bucket && bucket.length > 0) {
        return bucket.shift() ?? fallback
      }
    }
    return fallback
  }

  const dates = (value: string) => value.split(/\s+[–-]\s+/)

  const recordQuarter =
    record.period?.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]?.toUpperCase() ?? ""
  const recordYear = record.period?.match(/\b(\d{4})\b/)?.[1] ?? ""
  const evalNowMs = options?.nowMs ?? Date.now()
  const priorSubmittedMs = resolveRecordSubmittedTimestamp(record)

  const triwulanPrograms = record.triwulanPrograms?.map((p) => {
    let program = p.program
    let strategicGoal = p.strategicGoal ?? ""
    let updatedProgram = false
    let updatedGoal = false

    const sasaranList = p.sasaranList.map((s, sIdx) => {
      const takenGoal = take(
        "Sasaran Strategis",
        s.strategicGoal || strategicGoal,
      )
      if (sIdx === 0 && takenGoal && takenGoal !== "-") {
        strategicGoal = takenGoal
        updatedGoal = true
      }

      const takenProgram = take("Program Kerja", program)
      if (sIdx === 0) {
        program = takenProgram
        updatedProgram = true
      }

      const resolvedGoal = updatedGoal
        ? strategicGoal
        : takenGoal && takenGoal !== "-"
          ? takenGoal
          : s.strategicGoal || strategicGoal
      const resolvedProgram = updatedProgram ? program : takenProgram

      const target = take("Sasaran", s.target)

      const [monthStart, monthEnd] = dates(
        take(
          "Bulan Pelaksanaan",
          [s.monthStart, s.monthEnd].filter(Boolean).join(" - "),
        ),
      )

      const parsedStage = splitStageTargetTime(
        take(
          "Tahap Pelaksanaan",
          formatStageWithTargetTime(s.stage, s.stageTargetTime),
        ),
      )

      program = resolvedProgram

      const rawPct = take("Realisasi (%)", s.percentage).replace("%", "").trim()
      const parsedPct = parsePercentValue(rawPct)
      const normalizedPct =
        parsedPct !== null ? normalizePercentString(rawPct) : rawPct
      const isFull = parsedPct !== null && parsedPct >= 100
      const rawObstacle = take("Kendala", s.obstacle).trim()
      const rawSolution = take("Rencana Penyelesaian", s.solution).trim()
      const rawSolutionTime = take("Waktu Penyelesaian", s.solutionTime).trim()
      const startQ = (s.startQuarter || quarterFromMonth(monthStart) || "I").trim().toUpperCase()
      const targetQ = (
        s.targetQuarter ||
        quarterFromMonth(monthEnd || monthStart) ||
        startQ
      ).trim().toUpperCase()
      const targetPeriod =
        recordYear && options?.periods
          ? options.periods[`${recordYear}-${targetQ}`]
          : undefined
      const reportingPeriod =
        recordYear && recordQuarter && options?.periods
          ? options.periods[`${recordYear}-${recordQuarter}`]
          : undefined
      const originalDeadline = resolveEffectiveOriginalDeadline(targetPeriod)
      const reportingOriginalDeadline = resolveEffectiveOriginalDeadline(reportingPeriod)
      const isTargetPeriodClosed =
        Boolean(targetPeriod) &&
        Boolean(recordQuarter) &&
        compareQuarters(recordQuarter, targetQ) >= 0 &&
        isPeriodClosedForOverdue(targetPeriod, evalNowMs)
      const explicitManualOverride =
        s.adminLateNote &&
        s.adminLateNote.startsWith("Ditetapkan Admin:") &&
        !(isFull && s.lateStatus === "Tidak Terselesaikan") &&
        !(isFull && s.lateStatus === "Terlambat")
          ? s.lateStatus
          : undefined
      const computedLate = recordQuarter
        ? computeLateStatus({
            currentQuarter: recordQuarter,
            targetQuarter: targetQ,
            percentage: parsedPct ?? s.priorPercentage ?? 0,
            completedInQuarter: s.isLockedCompleted
              ? s.completedInQuarter
              : undefined,
            explicitOverride: explicitManualOverride,
            hasRealInput: true,
            isSubmitted: true,
            isActiveInQuarter: compareQuarters(recordQuarter, startQ) >= 0,
            originalDeadline,
            reportingOriginalDeadline,
            submittedAtMs: !s.isLockedCompleted
              ? (priorSubmittedMs ?? evalNowMs)
              : null,
            nowMs: evalNowMs,
            isTargetPeriodClosed,
          })
        : s.lateStatus

      const nextEvidence = take("Link Evidence", s.evidence).trim()
      const prevFileUrl = (s.evidenceFile?.url ?? "").trim()
      const keepEvidenceFile = Boolean(
        s.evidenceFile &&
          prevFileUrl &&
          nextEvidence === prevFileUrl,
      )
      return {
        ...s,
        strategicGoal: resolvedGoal,
        target,
        monthStart,
        monthEnd,
        stage: parsedStage.stage,
        stageTargetTime: parsedStage.stageTargetTime,
        realization: take("Realisasi Pelaksanaan", s.realization),
        percentage: normalizedPct,
        obstacle: isFull ? "" : rawObstacle,
        solution: isFull ? "" : rawSolution,
        solutionTime: isFull ? "" : rawSolutionTime,
        notes: take("Keterangan", s.notes),
        evidence: nextEvidence,
        evidenceFile: keepEvidenceFile ? s.evidenceFile : undefined,
        lateStatus: computedLate,
        adminLateNote: explicitManualOverride ? s.adminLateNote : undefined,
      }
    })

    return { ...p, strategicGoal, program, sasaranList }
  })

  const criteriaData = record.criteriaData?.map((c) => {
    const legacyCriteriaName = take("Kriteria", "")

    const rawStrategies =
      Array.isArray(c.strategies) && c.strategies.length > 0
        ? c.strategies
        : c.strategy
          ? [c.strategy]
          : []
    const strategies = rawStrategies.map((st) => {
      const prevStratName = (st.name ?? "").trim() || (c.name ?? "").trim()
      const stratName = takeAny(
        ["Sasaran Strategis", "Strategi"],
        prevStratName,
      )
      const stratNameChanged =
        stratName.trim().replace(/\s+/g, " ").toLowerCase() !==
        prevStratName.trim().replace(/\s+/g, " ").toLowerCase()
      return {
        ...st,
        name: stratName,
        ...(stratNameChanged ? { strategicGoalId: undefined } : {}),
        programs: (st.programs ?? []).map((p) => {
          const name = take("Program Kerja", p.name)

          const rawSasaranList =
            Array.isArray(p.sasaranList) && p.sasaranList.length > 0
              ? p.sasaranList
              : (p.targets ?? []).map((t) => ({
                  id: t.id,
                  sasaran: t.target,
                  bulan_mulai: t.monthStart,
                  bulan_selesai: t.monthEnd,
                  keterangan: t.notes,
                }))
          const sasaranList = rawSasaranList.map((s) => {
            const legacySas = s as { sasaran?: string; target?: string; keterangan?: string; notes?: string }
            const sasaran = takeAny(
              ["Sasaran Kinerja", "Sasaran"],
              legacySas.sasaran ?? legacySas.target ?? "",
            )

            const [bulan_mulai, bulan_selesai] = dates(
              take(
                "Bulan Pelaksanaan",
                [s.bulan_mulai, s.bulan_selesai].filter(Boolean).join(" - "),
              ),
            )

            return {
              ...s,
              sasaran,
              bulan_mulai,
              bulan_selesai,
              keterangan: take(
                "Keterangan",
                legacySas.keterangan ?? legacySas.notes ?? "",
              ),
            }
          })

          return {
            ...p,
            name,
            sasaranList,
            targets: sasaranList.map((s) => ({
              id: s.id,
              target: s.sasaran,
              monthStart: s.bulan_mulai,
              monthEnd: s.bulan_selesai,
              notes: s.keterangan,
            })),
          }
        }),
      }
    })

    const nextCriteriaName =
      legacyCriteriaName || strategies[0]?.name || c.name

    return {
      ...c,
      name: nextCriteriaName,
      strategies,
      strategy: strategies[0],
    }
  })

  const syncedItems =
    record.type === "Laporan Triwulan" && triwulanPrograms?.length
      ? buildTriwulanItems(triwulanPrograms)
      : items

  const nowDate = new Date(evalNowMs)
  const nowIso = nowDate.toISOString()
  const preservedFirstSubmittedAt =
    record.firstSubmittedAt ||
    record.submittedAt ||
    (priorSubmittedMs ? new Date(priorSubmittedMs).toISOString() : nowIso)

  const rebuiltLateNotes: Record<string, LateStatus> = {}
  if (triwulanPrograms?.length) {
    for (const prog of triwulanPrograms) {
      for (const sas of prog.sasaranList) {
        if (
          sas.adminLateNote?.startsWith("Ditetapkan Admin:") &&
          sas.lateStatus
        ) {
          rebuiltLateNotes[sas.id] = sas.lateStatus
        }
      }
    }
  } else if (record.lateNotes) {
    Object.assign(rebuiltLateNotes, record.lateNotes)
  }

  return {
    ...record,
    items: syncedItems,
    criteriaData,
    triwulanPrograms,
    lateNotes: Object.keys(rebuiltLateNotes).length > 0 ? rebuiltLateNotes : undefined,
    status: "Menunggu",
    sentAt: nowDate.toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }),
    submittedAt: nowIso,
    firstSubmittedAt: preservedFirstSubmittedAt,
    updatedAt: nowIso,
    reviews: [
      ...(record.reviews ?? []),
      {
        id: crypto.randomUUID(),
        at: nowIso,
        actor: `${actorName || record.author || "Staf Unit"} (staf)`,
        action: "Menunggu",
        notes: {},
      },
    ],
  }
}

export function validateRevisionEdits(
  record: HistoryRecord,
  edits: Record<number, string>,
  strategicGoals: MasterStrategicGoal[] = [],
): string | null {
  if (record.status !== "Revisi") return null
  const preview = reviseRecord(record, edits)

  if (record.type === "Laporan Triwulan" && preview.triwulanPrograms?.length) {
    const recordQuarter =
      record.period?.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]?.toUpperCase() ?? ""
    let rowNum = 0
    for (const prog of preview.triwulanPrograms) {
      for (const sas of prog.sasaranList) {
        rowNum += 1
        if (sas.isLockedCompleted) continue
        const startQ = sas.startQuarter || quarterFromMonth(sas.monthStart) || "I"
        const isFuture =
          Boolean(recordQuarter) && compareQuarters(startQ, recordQuarter) > 0
        const pct = parsePercentValue(sas.percentage)
        const hasStartedEarly = Boolean(
          sas.stage.trim() || sas.realization.trim() || (pct !== null && pct > 0),
        )
        if (isFuture && !hasStartedEarly) continue
        if (!sas.stage.trim()) {
          return `Baris #${rowNum} (${prog.program || "Program Kerja"}): Tahap Pelaksanaan (Uraian) wajib diisi.`
        }
        if (!sas.realization.trim()) {
          return `Baris #${rowNum} (${prog.program || "Program Kerja"}): Realisasi Pelaksanaan (Uraian) wajib diisi.`
        }
        if (pct === null) {
          const isNeg = sas.percentage.trim().startsWith("-")
          return `Baris #${rowNum} (${prog.program || "Program Kerja"}): ${
            isNeg
              ? "Realisasi Pelaksanaan (%) tidak boleh bernilai negatif."
              : "Realisasi Pelaksanaan (%) harus berupa angka 0 sampai 100."
          }`
        }
        if (pct < 100) {
          if (
            !sas.obstacle.trim() ||
            !sas.solution.trim() ||
            !sas.solutionTime.trim()
          ) {
            return `Baris #${rowNum} (${prog.program || "Program Kerja"}): Capaian di bawah 100% wajib melengkapi Kendala, Rencana Penyelesaian, dan Waktu Penyelesaian.`
          }
        }
        const evidenceCheck = checkEvidenceLink(sas.evidence, sas.evidenceFile)
        if (!evidenceCheck.ok) {
          return `Baris #${rowNum} (${prog.program || "Program Kerja"}): ${evidenceCheck.message}`
        }
      }
    }
    return null
  }

  if (record.type === "Sasaran Kinerja") {
    let rowNum = 0
    const norm = (val?: string) =>
      (val ?? "").trim().replace(/\s+/g, " ").toLowerCase()
    const seenRowsByCore = new Map<string, Array<{ rowNum: number; ket: string }>>()
    const checkDupCore = (coreKey: string, ket: string, num: number): string | null => {
      const list = seenRowsByCore.get(coreKey)
      if (list) {
        const hit = list.find((prev) => areSasaranNotesConflicting(prev.ket, ket))
        if (hit) {
          return `Baris #${num}: Duplikat persis dengan baris #${hit.rowNum} (Sasaran Strategis, Program Kerja, dan Sasaran Kinerja sama dengan Keterangan sama atau kosong).`
        }
        list.push({ rowNum: num, ket })
      } else {
        seenRowsByCore.set(coreKey, [{ rowNum: num, ket }])
      }
      return null
    }
    const hasCriteria = Boolean(preview.criteriaData?.length)
    if (hasCriteria) {
      for (const c of preview.criteriaData!) {
        const rawStrategies =
          Array.isArray(c.strategies) && c.strategies.length > 0
            ? c.strategies
            : c.strategy
              ? [c.strategy]
              : []
        for (const st of rawStrategies) {
          for (const prog of st.programs ?? []) {
            const list =
              Array.isArray(prog.sasaranList) && prog.sasaranList.length > 0
                ? prog.sasaranList
                : (prog.targets ?? []).map((t) => ({
                    sasaran: t.target,
                    bulan_mulai: t.monthStart,
                    bulan_selesai: t.monthEnd,
                    keterangan: t.notes,
                  }))
            for (const sas of list) {
              rowNum += 1
              const legacySas = sas as {
                sasaran?: string
                target?: string
                bulan_mulai?: string
                bulan_selesai?: string
                keterangan?: string
                notes?: string
              }
              const goalName = ((st.name ?? "").trim() || (c.name ?? "").trim())
              const sasText = (legacySas.sasaran ?? legacySas.target ?? "").trim()
              const ketText = legacySas.keterangan ?? legacySas.notes ?? ""
              if (!goalName) {
                return `Baris #${rowNum}: Sasaran Strategis wajib diisi.`
              }
              if (!(prog.name ?? "").trim()) {
                return `Baris #${rowNum}: Program Kerja wajib diisi.`
              }
              if (!sasText) {
                return `Baris #${rowNum}: Sasaran Kinerja wajib diisi.`
              }
              if (!legacySas.bulan_mulai?.trim()) {
                return `Baris #${rowNum}: Bulan Pelaksanaan wajib diisi.`
              }
              if (
                legacySas.bulan_selesai?.trim() &&
                /^\d{4}-\d{2}$/.test(legacySas.bulan_mulai.trim()) &&
                /^\d{4}-\d{2}$/.test(legacySas.bulan_selesai.trim()) &&
                legacySas.bulan_selesai.trim() < legacySas.bulan_mulai.trim()
              ) {
                return `Baris #${rowNum}: Bulan selesai tidak boleh lebih awal dari bulan mulai.`
              }
              const coreKey = [
                normalizeStrategicGoalMatchKey(
                  goalName,
                  st.strategicGoalId,
                  strategicGoals,
                ),
                norm(prog.name),
                norm(sasText),
              ].join("||")
              const dupErr = checkDupCore(coreKey, ketText, rowNum)
              if (dupErr) return dupErr
            }
          }
        }
      }
    } else if (preview.items?.length) {
      let curGoal = ""
      let curProg = ""
      let curSas = ""
      let curKet = ""
      const flushLegacyRow = (): string | null => {
        if (!curGoal && !curProg && !curSas) return null
        rowNum += 1
        const gKey = normalizeStrategicGoalMatchKey(curGoal, undefined, strategicGoals)
        const pKey = norm(curProg)
        const tKey = norm(curSas)
        const savedKet = curKet
        curSas = ""
        curKet = ""
        if (!gKey || !pKey || !tKey) return null
        return checkDupCore(`${gKey}||${pKey}||${tKey}`, savedKet, rowNum)
      }
      for (const it of preview.items) {
        if (it.label === "Sasaran Strategis" || it.label === "Strategi") {
          const err = flushLegacyRow()
          if (err) return err
          curGoal = it.value
        } else if (it.label === "Program Kerja") {
          const err = flushLegacyRow()
          if (err) return err
          curProg = it.value
        } else if (it.label === "Sasaran Kinerja" || it.label === "Sasaran") {
          const err = flushLegacyRow()
          if (err) return err
          curSas = it.value
        } else if (it.label === "Keterangan") {
          curKet = it.value
        }
      }
      const err = flushLegacyRow()
      if (err) return err
    }
  }

  return null
}

const TRIWULAN_EDITABLE_LABELS = new Set([
  "Tahap Pelaksanaan",
  "Realisasi Pelaksanaan",
  "Realisasi",
  "Realisasi (%)",
  "Kendala",
  "Rencana Penyelesaian",
  "Waktu Penyelesaian",
  "Keterangan",
  "Link Evidence",
])

/**
 * Membatalkan validasi ("Sudah Sesuai" / Disetujui) oleh Admin sehingga
 * dokumen kembali berstatus Revisi dan unit dapat memperbaiki serta mengirim ulang.
 */
export function undoRecordValidation(
  record: HistoryRecord,
  reason = "",
  actorName = "Admin",
  nowIso = new Date().toISOString(),
): HistoryRecord {
  if (record.status !== "Disetujui") return record

  const cleanReason =
    reason.trim() ||
    "Validasi dibatalkan oleh Admin. Silakan periksa kembali dan kirim ulang perbaikan."
  const noteText = `[Batal Validasi] ${cleanReason}`

  const recordQuarter =
    record.period?.match(/Triwulan\s+(IV|III|II|I)\b/i)?.[1]?.toUpperCase() ?? ""

  const firstEditableIdx = record.items.findIndex((item) =>
    record.type === "Laporan Triwulan"
      ? TRIWULAN_EDITABLE_LABELS.has(item.label)
      : item.label === "Sasaran Kinerja" || item.label === "Sasaran",
  )
  const noteAnchorIdx =
    firstEditableIdx >= 0 ? firstEditableIdx : record.items.length > 0 ? 0 : -1

  // Respect locked prior-quarter 100% rows so undo does not unlock completed history rows
  const lockedRowIndexes = new Set<number>()
  if (record.type === "Laporan Triwulan" && record.triwulanPrograms?.length) {
    let rowIdx = 0
    for (const prog of record.triwulanPrograms) {
      for (const sas of prog.sasaranList) {
        if (sas.isLockedCompleted) lockedRowIndexes.add(rowIdx)
        rowIdx += 1
      }
    }
  }

  let currentRow = -1
  const nextItems = record.items.map((item, idx) => {
    if (item.label === "Sasaran Strategis") {
      currentRow += 1
    }
    const isRowLocked = lockedRowIndexes.has(currentRow)
    const isEditable =
      !isRowLocked &&
      (record.type === "Sasaran Kinerja" ||
        TRIWULAN_EDITABLE_LABELS.has(item.label))
    return {
      ...item,
      needsRevision: isEditable,
      note: idx === noteAnchorIdx ? noteText : undefined,
    }
  })

  const nextTriwulanPrograms = record.triwulanPrograms?.map((prog) => ({
    ...prog,
    sasaranList: prog.sasaranList.map((sas) => {
      const clearCompleted =
        !sas.isLockedCompleted &&
        Boolean(recordQuarter) &&
        sas.completedInQuarter === recordQuarter
      return {
        ...sas,
        ...(clearCompleted ? { completedInQuarter: undefined } : {}),
        ...(!sas.isLockedCompleted ? { adminLateNote: undefined } : {}),
      }
    }),
  }))

  return {
    ...record,
    status: "Revisi",
    updatedAt: nowIso,
    items: nextItems,
    lateNotes: undefined,
    ...(nextTriwulanPrograms ? { triwulanPrograms: nextTriwulanPrograms } : {}),
    reviews: [
      ...(record.reviews ?? []),
      {
        id: crypto.randomUUID(),
        at: nowIso,
        actor: `${actorName} (Batal Validasi)`,
        action: "Revisi",
        notes: { _document: noteText },
      },
    ],
  }
}

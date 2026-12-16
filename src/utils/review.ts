import type { HistoryItem, HistoryRecord } from "../types/index.ts"
import {
  detectTriwulanItemStride,
  getSasaranKinerjaDisplayRows,
  getTriwulanDisplayRows,
} from "./format.ts"

export type ReviewSasaran = {
  id: string
  label: string
  itemIndexes: number[]
}

export type ReviewProgram = {
  id: string
  name: string
  contextLabel?: string
  programItemIndexes: number[]
  sasaranList: ReviewSasaran[]
  itemIndexes: number[]
}

function hasSavedRevision(record: HistoryRecord, index: number): boolean {
  const item = record.items[index]
  return Boolean(item?.needsRevision || item?.note?.trim())
}

function buildTriwulanReviewPrograms(
  record: HistoryRecord,
): ReviewProgram[] | null {
  if (record.type !== "Laporan Triwulan" || !record.triwulanPrograms?.length) {
    return null
  }

  const stride = detectTriwulanItemStride(record)
  const expectedItemCount = record.triwulanPrograms.reduce(
    (count, program) => count + program.sasaranList.length * stride,
    0,
  )

  if (expectedItemCount !== record.items.length) return null

  const programOffset = stride === 12 ? 1 : 0
  const targetOffset = stride === 12 ? 2 : 1

  let cursor = 0
  return record.triwulanPrograms.map((program, pIdx) => {
    const programItemIndexes: number[] = []
    const sasaranList: ReviewSasaran[] = program.sasaranList.map((sas, sIdx) => {
      const base = cursor
      cursor += stride

      if (stride === 12) {
        if (sIdx === 0 || hasSavedRevision(record, base)) {
          programItemIndexes.push(base)
        }
        if (sIdx === 0 || hasSavedRevision(record, base + 1)) {
          programItemIndexes.push(base + 1)
        }
      } else if (sIdx === 0 || hasSavedRevision(record, base)) {
        programItemIndexes.push(base)
      }

      return {
        id: sas.id || `${program.id || pIdx}-sas-${sIdx}`,
        label:
          sas.target?.trim() ||
          record.items[base + targetOffset]?.value?.trim() ||
          `Sasaran ${sIdx + 1}`,
        itemIndexes: Array.from(
          { length: stride - targetOffset },
          (_, offset) => base + targetOffset + offset,
        ),
      }
    })

    return {
      id: program.id || `triwulan-prog-${pIdx}`,
      name:
        program.program ||
        record.items[programOffset]?.value ||
        `Program ${pIdx + 1}`,
      contextLabel: program.strategicGoal?.trim() || undefined,
      programItemIndexes,
      sasaranList,
      itemIndexes: [
        ...programItemIndexes,
        ...sasaranList.flatMap((sas) => sas.itemIndexes),
      ],
    }
  })
}

function buildSasaranKinerjaReviewPrograms(
  record: HistoryRecord,
): ReviewProgram[] | null {
  if (record.type !== "Sasaran Kinerja" || !record.criteriaData?.length) {
    return null
  }

  const hasLegacyCriteriaItems = record.items[0]?.label === "Kriteria"
  let cursor = 0
  const pendingIndexes: number[] = []
  const programs: ReviewProgram[] = []

  for (const [cIdx, criteria] of record.criteriaData.entries()) {
    if (hasLegacyCriteriaItems) {
      pendingIndexes.push(cursor++)
    }
    const strategies =
      criteria.strategies ?? (criteria.strategy ? [criteria.strategy] : [])

    for (const [stIdx, strategy] of strategies.entries()) {
      pendingIndexes.push(cursor++)

      for (const [pIdx, program] of strategy.programs.entries()) {
        const rawSasaran =
          program.sasaranList && program.sasaranList.length > 0
            ? program.sasaranList
            : program.targets.map((target) => ({
                id: target.id,
                sasaran: target.sasaran ?? target.target ?? "",
              }))

        const programItemIndexes = [...pendingIndexes, cursor++]
        pendingIndexes.length = 0

        const sasaranList: ReviewSasaran[] = rawSasaran.map((sas, sIdx) => {
          const itemIndexes = [cursor, cursor + 1, cursor + 2]
          cursor += 3
          return {
            id: sas.id || `${program.id || pIdx}-sas-${sIdx}`,
            label:
              sas.sasaran?.trim() ||
              record.items[itemIndexes[0]]?.value?.trim() ||
              `Sasaran ${sIdx + 1}`,
            itemIndexes,
          }
        })

        programs.push({
          id: program.id || `sk-prog-${cIdx}-${stIdx}-${pIdx}`,
          name: program.name || `Program ${programs.length + 1}`,
          contextLabel:
            strategy.name?.trim() ||
            criteria.name?.trim() ||
            `Sasaran Strategis ${cIdx + 1}.${stIdx + 1}`,
          programItemIndexes,
          sasaranList,
          itemIndexes: [
            ...programItemIndexes,
            ...sasaranList.flatMap((sas) => sas.itemIndexes),
          ],
        })
      }
    }
  }

  if (cursor === record.items.length && programs.length) return programs
  return null
}

function buildTriwulanItemsFallback(
  record: HistoryRecord,
): ReviewProgram[] | null {
  if (record.type !== "Laporan Triwulan" || record.items.length === 0) {
    return null
  }
  const stride = detectTriwulanItemStride(record)
  const progOffset = stride === 12 ? 1 : 0
  const targetOffset = stride === 12 ? 2 : 1

  if (
    record.items.length % stride !== 0 ||
    !record.items.every(
      (item, idx) =>
        idx % stride !== progOffset || item.label === "Program Kerja",
    )
  ) {
    return null
  }

  const byName = new Map<string, ReviewProgram>()
  const result: ReviewProgram[] = []

  for (let i = 0; i < record.items.length; i += stride) {
    const goalName = stride === 12 ? record.items[i]?.value?.trim() || "" : ""
    const programName =
      record.items[i + progOffset]?.value?.trim() ||
      record.title ||
      `Program ${result.length + 1}`
    const mapKey = `${goalName}||${programName}`
    let entry = byName.get(mapKey)
    if (!entry) {
      entry = {
        id: `triwulan-fallback-${result.length}`,
        name: programName,
        contextLabel: goalName || undefined,
        programItemIndexes: stride === 12 ? [i, i + 1] : [i],
        sasaranList: [],
        itemIndexes: [],
      }
      byName.set(mapKey, entry)
      result.push(entry)
    } else {
      if (stride === 12 && hasSavedRevision(record, i)) {
        entry.programItemIndexes.push(i)
      }
      if (hasSavedRevision(record, i + progOffset)) {
        entry.programItemIndexes.push(i + progOffset)
      }
    }

    const sIdx = entry.sasaranList.length
    entry.sasaranList.push({
      id: `triwulan-fallback-sas-${i}`,
      label:
        record.items[i + targetOffset]?.value?.trim() || `Sasaran ${sIdx + 1}`,
      itemIndexes: Array.from(
        { length: stride - targetOffset },
        (_, offset) => i + targetOffset + offset,
      ),
    })
  }

  return result.map((program) => ({
    ...program,
    itemIndexes: [
      ...program.programItemIndexes,
      ...program.sasaranList.flatMap((sas) => sas.itemIndexes),
    ],
  }))
}

function buildGenericItemsFallback(record: HistoryRecord): ReviewProgram[] {
  const programs: ReviewProgram[] = []
  let pendingProgramIndexes: number[] = []
  let currentProgram: ReviewProgram | null = null
  let currentSasaran: ReviewSasaran | null = null

  const ensureProgram = (fallbackName: string) => {
    if (currentProgram) return currentProgram
    currentProgram = {
      id: `generic-prog-${programs.length}`,
      name: fallbackName,
      programItemIndexes: [...pendingProgramIndexes],
      sasaranList: [],
      itemIndexes: [],
    }
    pendingProgramIndexes = []
    programs.push(currentProgram)
    return currentProgram
  }

  record.items.forEach((item, index) => {
    if (
      item.label === "Kriteria" ||
      item.label === "Strategi" ||
      item.label === "Sasaran Strategis"
    ) {
      pendingProgramIndexes.push(index)
      currentSasaran = null
      return
    }

    if (item.label === "Program Kerja") {
      currentProgram = {
        id: `generic-prog-${programs.length}`,
        name:
          item.value?.trim() || record.title || `Program ${programs.length + 1}`,
        programItemIndexes: [...pendingProgramIndexes, index],
        sasaranList: [],
        itemIndexes: [],
      }
      pendingProgramIndexes = []
      currentSasaran = null
      programs.push(currentProgram)
      return
    }

    const program = ensureProgram(record.title)

    if (
      item.label === "Sasaran" ||
      item.label === "Sasaran Kinerja" ||
      !currentSasaran
    ) {
      const sIdx = program.sasaranList.length
      currentSasaran = {
        id: `generic-sas-${index}`,
        label:
          item.label === "Sasaran" || item.label === "Sasaran Kinerja"
            ? item.value?.trim() || `Sasaran ${sIdx + 1}`
            : `Sasaran ${sIdx + 1}`,
        itemIndexes: [index],
      }
      program.sasaranList.push(currentSasaran)
      return
    }

    currentSasaran.itemIndexes.push(index)
  })

  if (pendingProgramIndexes.length) {
    const tailProgram = ensureProgram(record.title)
    tailProgram.programItemIndexes.push(...pendingProgramIndexes)
  }

  if (!programs.length) {
    const allIndexes = record.items.map((_, idx) => idx)
    return [
      {
        id: "fallback-0",
        name: record.title,
        programItemIndexes: [],
        sasaranList: allIndexes.length
          ? [
              {
                id: "fallback-sas-0",
                label: record.title,
                itemIndexes: allIndexes,
              },
            ]
          : [],
        itemIndexes: allIndexes,
      },
    ]
  }

  return programs.map((program) => ({
    ...program,
    itemIndexes: [
      ...program.programItemIndexes,
      ...program.sasaranList.flatMap((sas) => sas.itemIndexes),
    ],
  }))
}

export function getReviewPrograms(record: HistoryRecord): ReviewProgram[] {
  return (
    buildTriwulanReviewPrograms(record) ??
    buildSasaranKinerjaReviewPrograms(record) ??
    buildTriwulanItemsFallback(record) ??
    buildGenericItemsFallback(record)
  )
}

export function formatReviewItemLocation(
  record: HistoryRecord,
  programs: ReviewProgram[],
  itemIndex: number,
): string {
  const label = record.items[itemIndex]?.label ?? "Indikator"

  for (const [pIdx, program] of programs.entries()) {
    if (program.programItemIndexes.includes(itemIndex)) {
      return `Program ${pIdx + 1} · ${label}`
    }

    for (const [sIdx, sasaran] of program.sasaranList.entries()) {
      if (sasaran.itemIndexes.includes(itemIndex)) {
        return `Program ${pIdx + 1} · Sasaran ${sIdx + 1} · ${label}`
      }
    }
  }

  return `Indikator ${itemIndex + 1} (${label})`
}

export type ReviewTargetSasaranSlot = {
  id: string
  sasaran: string
  bulanMulai: string
  bulanSelesai: string
  keterangan: string
  sasaranItemIdx: number
  bulanItemIdx: number
  keteranganItemIdx: number
}

export type ReviewTargetProgramSlot = {
  id: string
  name: string
  progItemIdx: number
  sasaranSlots: ReviewTargetSasaranSlot[]
}

export type ReviewTargetStrategySlot = {
  id: string
  name: string
  stratItemIdx: number
  programSlots: ReviewTargetProgramSlot[]
}

export type ReviewTargetCriteriaSlot = {
  id: string
  name: string
  critItemIdx: number
  stratSlots: ReviewTargetStrategySlot[]
}

export function getSasaranKinerjaReviewCriteria(
  record: HistoryRecord,
): ReviewTargetCriteriaSlot[] {
  if (record.criteriaData?.length) {
    const hasLegacyCriteriaItems = record.items[0]?.label === "Kriteria"
    let cursor = 0
    const criteriaSlots: ReviewTargetCriteriaSlot[] = record.criteriaData.map(
      (crit, cIdx) => {
        const critItemIdx = hasLegacyCriteriaItems ? cursor++ : -1
        const strats =
          crit.strategies && crit.strategies.length > 0
            ? crit.strategies
            : crit.strategy
              ? [crit.strategy]
              : []

        const stratSlots: ReviewTargetStrategySlot[] = strats.map(
          (strat, stIdx) => {
            const stratItemIdx = cursor++
            const programSlots: ReviewTargetProgramSlot[] = strat.programs.map(
              (prog, pIdx) => {
                const progItemIdx = cursor++
                const sList =
                  prog.sasaranList && prog.sasaranList.length > 0
                    ? prog.sasaranList
                    : prog.targets.map((t) => ({
                        id: t.id,
                        sasaran: t.sasaran ?? t.target ?? "",
                        bulan_mulai: t.bulan_mulai ?? t.monthStart ?? "",
                        bulan_selesai: t.bulan_selesai ?? t.monthEnd ?? "",
                        keterangan: t.keterangan ?? t.notes ?? "",
                      }))

                const sasaranSlots: ReviewTargetSasaranSlot[] = sList.map(
                  (sas, sIdx) => ({
                    id: sas.id || `${prog.id || pIdx}-sas-${sIdx}`,
                    sasaran: sas.sasaran || "-",
                    bulanMulai: sas.bulan_mulai || "",
                    bulanSelesai: sas.bulan_selesai || "",
                    keterangan: sas.keterangan || "-",
                    sasaranItemIdx: cursor++,
                    bulanItemIdx: cursor++,
                    keteranganItemIdx: cursor++,
                  }),
                )

                return {
                  id: prog.id || `prog-${cIdx}-${stIdx}-${pIdx}`,
                  name: prog.name || "-",
                  progItemIdx,
                  sasaranSlots,
                }
              },
            )

            return {
              id: strat.id || `strat-${cIdx}-${stIdx}`,
              name: strat.name || crit.name || "-",
              stratItemIdx,
              programSlots,
            }
          },
        )

        return {
          id: crit.id || `crit-${cIdx}`,
          name: crit.name || strats[0]?.name || "-",
          critItemIdx,
          stratSlots,
        }
      },
    )

    if (record.items.length === 0 || cursor === record.items.length) {
      return criteriaSlots
    }
  }

  const criteriaSlots: ReviewTargetCriteriaSlot[] = []
  let currentCrit: ReviewTargetCriteriaSlot | null = null
  let currentStrat: ReviewTargetStrategySlot | null = null
  let currentProg: ReviewTargetProgramSlot | null = null
  let currentSas: ReviewTargetSasaranSlot | null = null

  const ensureCrit = (name: string, critItemIdx = -1) => {
    if (currentCrit) return currentCrit
    currentCrit = {
      id: `fallback-crit-${criteriaSlots.length}`,
      name,
      critItemIdx,
      stratSlots: [],
    }
    criteriaSlots.push(currentCrit)
    return currentCrit
  }

  const ensureStrat = (name: string, stratItemIdx = -1) => {
    const crit = ensureCrit(name || record.title)
    if (currentStrat) return currentStrat
    currentStrat = {
      id: `fallback-strat-${crit.stratSlots.length}`,
      name,
      stratItemIdx,
      programSlots: [],
    }
    crit.stratSlots.push(currentStrat)
    return currentStrat
  }

  const ensureProg = (name: string, progItemIdx = -1) => {
    const strat = ensureStrat("-")
    if (currentProg) return currentProg
    currentProg = {
      id: `fallback-prog-${strat.programSlots.length}`,
      name,
      progItemIdx,
      sasaranSlots: [],
    }
    strat.programSlots.push(currentProg)
    return currentProg
  }

  const ensureSas = (name: string, sasaranItemIdx = -1) => {
    const prog = ensureProg(record.title)
    if (currentSas) return currentSas
    currentSas = {
      id: `fallback-sas-${prog.sasaranSlots.length}`,
      sasaran: name,
      bulanMulai: "-",
      bulanSelesai: "",
      keterangan: "-",
      sasaranItemIdx,
      bulanItemIdx: -1,
      keteranganItemIdx: -1,
    }
    prog.sasaranSlots.push(currentSas)
    return currentSas
  }

  record.items.forEach((item, idx) => {
    if (item.label === "Kriteria") {
      currentCrit = {
        id: `fallback-crit-${criteriaSlots.length}`,
        name: item.value || "-",
        critItemIdx: idx,
        stratSlots: [],
      }
      criteriaSlots.push(currentCrit)
      currentStrat = null
      currentProg = null
      currentSas = null
      return
    }

    if (item.label === "Strategi" || item.label === "Sasaran Strategis") {
      const crit = ensureCrit(item.value || record.title)
      currentStrat = {
        id: `fallback-strat-${crit.stratSlots.length}`,
        name: item.value || "-",
        stratItemIdx: idx,
        programSlots: [],
      }
      crit.stratSlots.push(currentStrat)
      currentProg = null
      currentSas = null
      return
    }

    if (item.label === "Program Kerja") {
      const strat = ensureStrat("-")
      currentProg = {
        id: `fallback-prog-${strat.programSlots.length}`,
        name: item.value || "-",
        progItemIdx: idx,
        sasaranSlots: [],
      }
      strat.programSlots.push(currentProg)
      currentSas = null
      return
    }

    if (item.label === "Sasaran" || item.label === "Sasaran Kinerja") {
      const prog = ensureProg(record.title)
      currentSas = {
        id: `fallback-sas-${prog.sasaranSlots.length}`,
        sasaran: item.value || "-",
        bulanMulai: "-",
        bulanSelesai: "",
        keterangan: "-",
        sasaranItemIdx: idx,
        bulanItemIdx: -1,
        keteranganItemIdx: -1,
      }
      prog.sasaranSlots.push(currentSas)
      return
    }

    const sas = ensureSas("-")
    if (item.label.includes("Bulan")) {
      sas.bulanMulai = item.value || "-"
      sas.bulanItemIdx = idx
    } else if (item.label === "Keterangan") {
      sas.keterangan = item.value || "-"
      sas.keteranganItemIdx = idx
    }
  })

  return criteriaSlots
}

export type ReviewRowTarget = {
  rowNumber: number
  key: string
  anchorIndex: number
  editableItemIndexes: number[]
  allItemIndexes: number[]
  strategicGoal: string
  programName: string
  targetLabel: string
}

/**
 * Membangun daftar target ulasan per baris kegiatan (bukan per kotak isian)
 * untuk dokumen Sasaran Kinerja maupun Laporan Triwulan.
 */
export function getReviewRowTargets(record: HistoryRecord): ReviewRowTarget[] {
  if (record.type === "Sasaran Kinerja") {
    const rows = getSasaranKinerjaDisplayRows(record)
    return rows.map((row) => {
      const all = [
        row.stratItemIdx,
        row.progItemIdx,
        row.sasaranItemIdx,
        row.bulanItemIdx,
        row.keteranganItemIdx,
      ].filter((idx) => idx >= 0 && idx < record.items.length)
      const anchor =
        row.sasaranItemIdx >= 0 && row.sasaranItemIdx < record.items.length
          ? row.sasaranItemIdx
          : (all[0] ?? -1)
      return {
        rowNumber: row.rowNumber,
        key: row.key,
        anchorIndex: anchor,
        editableItemIndexes: all,
        allItemIndexes: all,
        strategicGoal: row.strategicGoal,
        programName: row.programName,
        targetLabel: row.sasaran,
      }
    })
  }

  const rows = getTriwulanDisplayRows(record)
  return rows.map((row) => {
    const editable = [
      row.stageItemIdx,
      row.realizationItemIdx,
      row.pctItemIdx,
      row.obstacleItemIdx,
      row.solutionItemIdx,
      row.solutionTimeItemIdx,
      row.notesItemIdx,
      row.evidenceItemIdx,
    ].filter((idx) => idx >= 0 && idx < record.items.length)
    const all = [
      row.goalItemIdx,
      row.progItemIdx,
      row.sasaranItemIdx,
      row.monthItemIdx,
      ...editable,
    ].filter((idx) => idx >= 0 && idx < record.items.length)
    const anchor =
      row.sasaranItemIdx >= 0 && row.sasaranItemIdx < record.items.length
        ? row.sasaranItemIdx
        : (editable[0] ?? all[0] ?? -1)
    return {
      rowNumber: row.rowNumber,
      key: row.key,
      anchorIndex: anchor,
      editableItemIndexes: editable.length > 0 ? editable : all,
      allItemIndexes: all,
      strategicGoal: row.strategicGoal,
      programName: row.programName,
      targetLabel: row.sasaran.target,
    }
  })
}

/**
 * Menerapkan catatan revisi per baris kegiatan ke array items dokumen:
 * catatan disimpan 1 kali pada anchor baris, dan seluruh sel isian baris
 * ditandai needsRevision agar unit dapat memperbaiki baris tersebut.
 */
export function applyRowReviewNotesToItems(
  record: HistoryRecord,
  rowNotes: Record<string, string>,
): HistoryItem[] {
  const targets = getReviewRowTargets(record)
  const noteByAnchor = new Map<number, string>()
  const flaggedIndexes = new Set<number>()

  for (const target of targets) {
    const rawNote =
      target.anchorIndex >= 0
        ? (rowNotes[String(target.anchorIndex)] ?? "").trim()
        : ""
    if (!rawNote) continue
    noteByAnchor.set(target.anchorIndex, rawNote)
    flaggedIndexes.add(target.anchorIndex)
    for (const idx of target.editableItemIndexes) {
      flaggedIndexes.add(idx)
    }
  }

  // Fallback for any direct item notes not covered by row targets
  for (const [k, v] of Object.entries(rowNotes)) {
    const trimmed = v.trim()
    const idx = Number(k)
    if (!trimmed || !Number.isInteger(idx) || idx < 0) continue
    if (!noteByAnchor.has(idx)) {
      noteByAnchor.set(idx, trimmed)
      flaggedIndexes.add(idx)
    }
  }

  return record.items.map((item, idx) => ({
    ...item,
    note: noteByAnchor.get(idx) || undefined,
    needsRevision: flaggedIndexes.has(idx),
  }))
}

export function formatReviewRowLocation(
  record: HistoryRecord,
  rowTargets: ReviewRowTarget[],
  itemIndex: number,
): string {
  if (!Number.isInteger(itemIndex) || itemIndex < 0) {
    return "Catatan Umum Dokumen"
  }
  const byAnchor = rowTargets.find((r) => r.anchorIndex === itemIndex)
  if (byAnchor) {
    return `Baris #${byAnchor.rowNumber} · ${byAnchor.programName}`
  }
  const byMember = rowTargets.find((r) => r.allItemIndexes.includes(itemIndex))
  if (byMember) {
    const label = record.items[itemIndex]?.label
    return label
      ? `Baris #${byMember.rowNumber} · ${byMember.programName} (${label})`
      : `Baris #${byMember.rowNumber} · ${byMember.programName}`
  }
  const fallback = record.items[itemIndex]?.label ?? "Kegiatan"
  return `Baris #${itemIndex + 1} (${fallback})`
}

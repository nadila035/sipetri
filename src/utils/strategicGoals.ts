import type { HistoryRecord, MasterStrategicGoal } from "../types/index.ts"

const DEFAULT_TIMESTAMP = "2026-01-01T00:00:00.000Z"

/**
 * Standardizes any strategic goal code into compact SS01, SS02, SS03, SS04 format
 * (converting legacy hyphenated forms like "SS-01" or "ss 1" cleanly to "SS01").
 */
export function formatStrategicGoalCode(
  rawCode?: string | null,
  fallbackIndex = 1,
): string {
  const cleaned = (rawCode ?? "").trim().toUpperCase()
  const match = cleaned.match(/^SS[\s-]*0*(\d+)$/i)
  if (match) {
    return `SS${String(Number(match[1])).padStart(2, "0")}`
  }
  const numOnly = cleaned.match(/^0*(\d+)$/)
  if (numOnly) {
    return `SS${String(Number(numOnly[1])).padStart(2, "0")}`
  }
  if (cleaned) {
    return cleaned.replace(/^SS[-\s]+/i, "SS")
  }
  return `SS${String(Math.max(1, fallbackIndex)).padStart(2, "0")}`
}

const GOAL_PREFIX_RE = /^\[?(SS[\s_-]*0*\d+)\]?\s*(?:[-:·\u2013\u2014]\s*|\s+)(.+)$/i
const BARE_SS_CODE_RE = /^\[?(SS[\s_-]*0*\d+)\]?$/i

/** Extracts optional leading SSxx prefix and strips it from a strategic goal label. */
export function extractStrategicGoalCodePrefix(raw?: string | null): {
  code?: string
  stripped: string
} {
  const collapsed = (raw ?? "").trim().replace(/\s+/g, " ")
  if (!collapsed) return { stripped: "" }
  const m = collapsed.match(GOAL_PREFIX_RE)
  if (m) {
    return {
      code: formatStrategicGoalCode(m[1]),
      stripped: m[2].trim().replace(/\s+/g, " "),
    }
  }
  const bare = collapsed.match(BARE_SS_CODE_RE)
  if (bare) {
    return {
      code: formatStrategicGoalCode(bare[1]),
      stripped: "",
    }
  }
  return { stripped: collapsed }
}

/** Strips any known non-SS master code prefix such as "QA1 - Name" or "[QA1] Name". */
function stripCustomMasterCodePrefix(
  raw: string,
  strategicGoals: MasterStrategicGoal[],
): { code?: string; stripped: string } {
  const collapsed = raw.trim().replace(/\s+/g, " ")
  if (!collapsed || strategicGoals.length === 0) return { stripped: collapsed }
  const sepMatch = collapsed.match(/^\[?([A-Za-z0-9_-]{2,20})\]?\s*(?:[-:·\u2013\u2014]\s*|\s+)(.+)$/)
  if (sepMatch) {
    const candidateCode = formatStrategicGoalCode(sepMatch[1])
    const matched = strategicGoals.find(
      (g) => formatStrategicGoalCode(g.code) === candidateCode,
    )
    if (matched) {
      return {
        code: candidateCode,
        stripped: sepMatch[2].trim().replace(/\s+/g, " "),
      }
    }
  }
  return { stripped: collapsed }
}

/** Canonical comparison key for strategic goal text (resolving master ID when consistent, stripping SSxx/custom prefixes, collapsing whitespace). */
export function normalizeStrategicGoalMatchKey(
  rawName?: string | null,
  goalId?: string | null,
  strategicGoals: MasterStrategicGoal[] = [],
): string {
  const rawCollapsed = (rawName ?? "").trim().replace(/\s+/g, " ")
  const parsedSs = extractStrategicGoalCodePrefix(rawCollapsed)
  const parsedCustom =
    !parsedSs.code && rawCollapsed
      ? stripCustomMasterCodePrefix(rawCollapsed, strategicGoals)
      : parsedSs
  const code = parsedSs.code ?? parsedCustom.code
  const stripped = (parsedSs.code ? parsedSs.stripped : parsedCustom.stripped).trim()
  const strippedLower = stripped.toLowerCase()

  if (goalId && strategicGoals.length > 0) {
    const byId = strategicGoals.find((g) => g.id === goalId)
    if (byId?.name) {
      const byIdLower = extractStrategicGoalCodePrefix(byId.name).stripped.toLowerCase()
      const byIdCode = formatStrategicGoalCode(byId.code)
      // Prefer goalId only when rawName is empty or agrees with byId (prevents stale goalId after reviseRecord).
      if (
        !rawCollapsed ||
        (strippedLower && strippedLower === byIdLower) ||
        (!strippedLower && code && code === byIdCode) ||
        rawCollapsed.toLowerCase() === byId.name.trim().replace(/\s+/g, " ").toLowerCase()
      ) {
        return byIdLower || byIdCode.toLowerCase()
      }
    }
  }

  if (code && strategicGoals.length > 0) {
    const byCode =
      strategicGoals.find(
        (g) => g.active !== false && formatStrategicGoalCode(g.code) === code,
      ) ?? strategicGoals.find((g) => formatStrategicGoalCode(g.code) === code)
    if (byCode?.name) {
      const masterLower = extractStrategicGoalCodePrefix(byCode.name).stripped.toLowerCase()
      if (!strippedLower || strippedLower === masterLower) {
        return masterLower || code.toLowerCase()
      }
    }
  }
  return strippedLower || (code ? code.toLowerCase() : "")
}

/** Canonical comparison key for optional SK notes/keterangan (treats dashes, minus, nihil, n/a as empty). */
export function normalizeOptionalNoteKey(raw?: string | null): string {
  const clean = (raw ?? "").trim().replace(/\s+/g, " ").toLowerCase()
  if (!clean) return ""
  if (/^[-\u2012-\u2015\u2212\s]+$/.test(clean)) return ""
  if (clean === "n/a" || clean === "na" || clean === "nihil" || clean === "tidak ada") {
    return ""
  }
  return clean
}

/**
 * Returns true when two optional SK Keterangan values should be treated as duplicate-conflicting
 * for rows that already share identical (SS, Program Kerja, Sasaran Kinerja):
 * - both normalize to the same text (including both empty/dash), OR
 * - either side is empty/dash (prevents bypassing duplicate detection by leaving optional Keterangan blank).
 * Two distinct non-empty Keterangan values remain allowed.
 */
export function areSasaranNotesConflicting(
  a?: string | null,
  b?: string | null,
): boolean {
  const na = normalizeOptionalNoteKey(a)
  const nb = normalizeOptionalNoteKey(b)
  return na === nb || na === "" || nb === ""
}

export const DEFAULT_STRATEGIC_GOALS: MasterStrategicGoal[] = [
  {
    id: "ss-itpln-01",
    code: "SS01",
    name: "Peningkatan Mutu Pendidikan, Kurikulum, dan Akreditasi Unggul",
    description:
      "Pengembangan kualitas pembelajaran, akreditasi program studi, dan kompetensi lulusan.",
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
  {
    id: "ss-itpln-02",
    code: "SS02",
    name: "Penguatan Riset Terapan Transisi Energi dan Inovasi Pengabdian",
    description:
      "Peningkatan publikasi ilmiah, hilirisasi inovasi ketenagalistrikan, dan kemitraan pengabdian masyarakat.",
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
  {
    id: "ss-itpln-03",
    code: "SS03",
    name: "Pengembangan Kapasitas SDM dan Budaya Kerja Berkinerja Tinggi",
    description:
      "Peningkatan kualifikasi dosen, tenaga kependidikan, sertifikasi keahlian, dan kesejahteraan kerja.",
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
  {
    id: "ss-itpln-04",
    code: "SS04",
    name: "Transformasi Digital, Tata Kelola Institusi, dan Penjaminan Mutu",
    description:
      "Integrasi sistem informasi kampus, pengawasan mutu internal, kearsipan, dan kepatuhan regulasi.",
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
]

function makeGoalId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? `ss-${crypto.randomUUID().slice(0, 8)}`
    : `ss-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

export function nextStrategicGoalCode(goals: MasterStrategicGoal[]): string {
  let maxNum = 0
  for (const g of goals) {
    const m = g.code.match(/(\d+)/)
    if (m) maxNum = Math.max(maxNum, Number(m[1]))
  }
  return `SS${String(maxNum + 1).padStart(2, "0")}`
}

export function normalizeStrategicGoals(
  raw: unknown,
): MasterStrategicGoal[] {
  if (!Array.isArray(raw)) {
    return structuredClone(DEFAULT_STRATEGIC_GOALS)
  }
  const seenIds = new Set<string>()
  const result: MasterStrategicGoal[] = []
  for (const [idx, item] of raw.entries()) {
    if (!item || typeof item !== "object") continue
    const obj = item as Partial<MasterStrategicGoal>
    const name = typeof obj.name === "string" ? obj.name.trim() : ""
    if (!name) continue
    const id =
      typeof obj.id === "string" && obj.id.trim() && !seenIds.has(obj.id.trim())
        ? obj.id.trim()
        : `${makeGoalId()}-${idx + 1}`
    seenIds.add(id)
    const code = formatStrategicGoalCode(
      typeof obj.code === "string" ? obj.code : "",
      result.length + 1,
    )
    result.push({
      id,
      code,
      name,
      description:
        typeof obj.description === "string" ? obj.description.trim() : "",
      active: typeof obj.active === "boolean" ? obj.active : true,
      createdAt:
        typeof obj.createdAt === "string" && obj.createdAt
          ? obj.createdAt
          : DEFAULT_TIMESTAMP,
      updatedAt:
        typeof obj.updatedAt === "string" && obj.updatedAt
          ? obj.updatedAt
          : DEFAULT_TIMESTAMP,
    })
  }
  return result
}

export function addMasterStrategicGoal(
  list: MasterStrategicGoal[],
  input: { code?: string; name: string; description?: string; active?: boolean },
  nowIso = new Date().toISOString(),
):
  | { ok: true; list: MasterStrategicGoal[]; created: MasterStrategicGoal }
  | { ok: false; error: string } {
  const name = input.name.trim().replace(/\s+/g, " ")
  const code = formatStrategicGoalCode(input.code?.trim() || nextStrategicGoalCode(list), list.length + 1)
  const description = input.description?.trim() ?? ""

  if (!name) {
    return { ok: false, error: "Nama Sasaran Strategis wajib diisi." }
  }
  if (
    list.some(
      (g) => g.name.trim().replace(/\s+/g, " ").toLowerCase() === name.toLowerCase(),
    )
  ) {
    return {
      ok: false,
      error: "Sasaran Strategis dengan nama tersebut sudah terdaftar.",
    }
  }
  if (
    list.some(
      (g) => formatStrategicGoalCode(g.code).toLowerCase() === code.toLowerCase(),
    )
  ) {
    return {
      ok: false,
      error: `Kode ${code} sudah digunakan pada Sasaran Strategis lain.`,
    }
  }

  const created: MasterStrategicGoal = {
    id: makeGoalId(),
    code,
    name,
    description,
    active: typeof input.active === "boolean" ? input.active : true,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  return { ok: true, list: [...list, created], created }
}

export function updateMasterStrategicGoal(
  list: MasterStrategicGoal[],
  id: string,
  input: { code?: string; name: string; description?: string; active?: boolean },
  nowIso = new Date().toISOString(),
):
  | {
      ok: true
      list: MasterStrategicGoal[]
      previous: MasterStrategicGoal
      updated: MasterStrategicGoal
    }
  | { ok: false; error: string } {
  const existing = list.find((g) => g.id === id)
  if (!existing) {
    return { ok: false, error: "Data Sasaran Strategis tidak ditemukan." }
  }
  const name = input.name.trim().replace(/\s+/g, " ")
  const code = formatStrategicGoalCode(input.code?.trim() || existing.code)
  const description = input.description?.trim() ?? ""

  if (!name) {
    return { ok: false, error: "Nama Sasaran Strategis wajib diisi." }
  }
  if (
    list.some(
      (g) =>
        g.id !== id &&
        g.name.trim().replace(/\s+/g, " ").toLowerCase() === name.toLowerCase(),
    )
  ) {
    return {
      ok: false,
      error: "Sasaran Strategis dengan nama tersebut sudah terdaftar.",
    }
  }
  if (
    list.some(
      (g) =>
        g.id !== id &&
        formatStrategicGoalCode(g.code).toLowerCase() === code.toLowerCase(),
    )
  ) {
    return {
      ok: false,
      error: `Kode ${code} sudah digunakan pada Sasaran Strategis lain.`,
    }
  }

  const updated: MasterStrategicGoal = {
    ...existing,
    code,
    name,
    description,
    active:
      typeof input.active === "boolean"
        ? input.active
        : (existing.active ?? true),
    updatedAt: nowIso,
  }
  return {
    ok: true,
    list: list.map((g) => (g.id === id ? updated : g)),
    previous: existing,
    updated,
  }
}

export function removeMasterStrategicGoal(
  list: MasterStrategicGoal[],
  id: string,
): { ok: true; list: MasterStrategicGoal[]; removed: MasterStrategicGoal } | { ok: false; error: string } {
  const target = list.find((g) => g.id === id)
  if (!target) {
    return { ok: false, error: "Data Sasaran Strategis tidak ditemukan." }
  }
  return {
    ok: true,
    list: list.filter((g) => g.id !== id),
    removed: target,
  }
}

export function countStrategicGoalUsage(
  records: HistoryRecord[],
  goal: Pick<MasterStrategicGoal, "id" | "name">,
): number {
  let count = 0
  const targetNameLower = goal.name.trim().toLowerCase()
  for (const record of records) {
    if (record.type === "Sasaran Kinerja") {
      for (const crit of record.criteriaData ?? []) {
        const strats = crit.strategies ?? (crit.strategy ? [crit.strategy] : [])
        for (const strat of strats) {
          if (
            strat.strategicGoalId === goal.id ||
            strat.name.trim().toLowerCase() === targetNameLower
          ) {
            count += 1
          }
        }
      }
    } else if (record.type === "Laporan Triwulan") {
      for (const prog of record.triwulanPrograms ?? []) {
        if (
          prog.strategicGoalId === goal.id ||
          (prog.strategicGoal ?? "").trim().toLowerCase() === targetNameLower
        ) {
          count += 1
        }
      }
    }
  }
  return count
}

export function propagateStrategicGoalRename(
  records: HistoryRecord[],
  goalId: string,
  oldName: string,
  newName: string,
): HistoryRecord[] {
  const oldLower = oldName.trim().toLowerCase()
  return records.map((record) => {
    // Only mutate Draf or Menunggu/Revisi active records when matching ID/name, preserving Disetujui audit snapshots unless ID matches Draf
    if (record.status === "Disetujui") return record

    if (record.type === "Sasaran Kinerja" && record.criteriaData) {
      let changed = false
      const criteriaData = record.criteriaData.map((crit) => {
        const strats = crit.strategies ?? (crit.strategy ? [crit.strategy] : [])
        const nextStrats = strats.map((strat) => {
          if (
            strat.strategicGoalId === goalId ||
            strat.name.trim().toLowerCase() === oldLower
          ) {
            changed = true
            return { ...strat, strategicGoalId: goalId, name: newName }
          }
          return strat
        })
        const nextCritName =
          crit.name.trim().toLowerCase() === oldLower ? newName : crit.name
        return {
          ...crit,
          name: nextCritName,
          strategies: nextStrats,
          strategy: nextStrats[0] ?? crit.strategy,
        }
      })
      if (!changed) return record
      const items = record.items.map((item) =>
        (item.label === "Sasaran Strategis" || item.label === "Strategi") &&
        item.value.trim().toLowerCase() === oldLower
          ? { ...item, value: newName }
          : item,
      )
      return { ...record, criteriaData, items }
    }

    if (record.type === "Laporan Triwulan" && record.triwulanPrograms) {
      let changed = false
      const triwulanPrograms = record.triwulanPrograms.map((prog) => {
        const matchProg =
          prog.strategicGoalId === goalId ||
          (prog.strategicGoal ?? "").trim().toLowerCase() === oldLower
        const nextSasaran = prog.sasaranList.map((sas) => {
          const matchSas =
            sas.strategicGoalId === goalId ||
            (sas.strategicGoal ?? "").trim().toLowerCase() === oldLower
          if (!matchSas && !matchProg) return sas
          changed = true
          return {
            ...sas,
            strategicGoalId: goalId,
            strategicGoal: newName,
          }
        })
        if (!matchProg && !changed) return prog
        changed = true
        return {
          ...prog,
          strategicGoalId: goalId,
          strategicGoal: newName,
          sasaranList: nextSasaran,
        }
      })
      if (!changed) return record
      const items = record.items.map((item) =>
        item.label === "Sasaran Strategis" &&
        item.value.trim().toLowerCase() === oldLower
          ? { ...item, value: newName }
          : item,
      )
      return { ...record, triwulanPrograms, items }
    }

    return record
  })
}

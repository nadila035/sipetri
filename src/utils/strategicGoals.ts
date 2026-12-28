import type { HistoryRecord, MasterStrategicGoal } from "../types/index.ts"

const DEFAULT_TIMESTAMP = "2026-01-01T00:00:00.000Z"

/**
 * Normalizes optional legacy alias values (e.g. "(6a)", " 6A " -> "6a").
 */
export function normalizeStrategicGoalAlias(raw?: string | null): string {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/^\((.+)\)$/, "$1")
    .trim()
    .replace(/\s+/g, " ")
  if (!cleaned) return ""
  const ssAlias = cleaned.match(/^SS[\s_-]*0*(\d+[a-z])$/i)
  if (ssAlias) return ssAlias[1].toLowerCase()
  return cleaned.toLowerCase()
}

/**
 * Extracts an inline parenthesized alias from a raw code string, e.g. "SS 6 (6a)" -> "6a".
 */
export function extractAliasFromRawCode(rawCode?: string | null): string {
  const m = (rawCode ?? "").trim().match(/\(([^)]+)\)\s*$/)
  return m ? normalizeStrategicGoalAlias(m[1]) : ""
}

/**
 * Standardizes any strategic goal code into compact SS01..SS08 format
 * (converting forms like "SS-01", "SS 1", or "SS 6 (6a)" cleanly to "SS01" / "SS06").
 */
export function formatStrategicGoalCode(
  rawCode?: string | null,
  fallbackIndex = 1,
): string {
  const cleaned = (rawCode ?? "")
    .trim()
    .replace(/\s*\([^)]+\)\s*$/, "")
    .trim()
    .toUpperCase()
  const match = cleaned.match(/^SS[\s_-]*0*(\d+)$/i)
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

/** Formats code with optional legacy alias for display, e.g. "SS06 (6a)" or "SS01". */
export function formatStrategicGoalCodeDisplay(
  goal: Pick<MasterStrategicGoal, "code" | "alias">,
): string {
  const compact = formatStrategicGoalCode(goal.code)
  const alias = normalizeStrategicGoalAlias(goal.alias)
  return alias ? `${compact} (${alias})` : compact
}

/** Formats label for unit dropdown options, showing code, optional alias, long-term title, and medium-term statement. */
export function formatStrategicGoalDropdownLabel(
  goal: Pick<MasterStrategicGoal, "code" | "alias" | "longTermGoal" | "name">,
): string {
  const codeLabel = formatStrategicGoalCodeDisplay(goal)
  const longTerm = (goal.longTermGoal ?? "").trim()
  return longTerm
    ? `${codeLabel} - ${longTerm}: ${goal.name}`
    : `${codeLabel} - ${goal.name}`
}

const GOAL_PREFIX_RE =
  /^\[?(SS[\s_-]*0*\d+)(?:\s*\(([^)]+)\))?\]?\s*(?:[-:·\u2013\u2014]\s*|\s+)(.+)$/i
const BARE_SS_CODE_RE = /^\[?(SS[\s_-]*0*\d+)(?:\s*\(([^)]+)\))?\]?$/i

/** Extracts optional leading SSxx (and optional alias) prefix and strips it from a strategic goal label. */
export function extractStrategicGoalCodePrefix(raw?: string | null): {
  code?: string
  alias?: string
  stripped: string
} {
  const collapsed = (raw ?? "").trim().replace(/\s+/g, " ")
  if (!collapsed) return { stripped: "" }
  const m = collapsed.match(GOAL_PREFIX_RE)
  if (m) {
    const alias = m[2] ? normalizeStrategicGoalAlias(m[2]) : undefined
    return {
      code: formatStrategicGoalCode(m[1]),
      ...(alias ? { alias } : {}),
      stripped: m[3].trim().replace(/\s+/g, " "),
    }
  }
  const bare = collapsed.match(BARE_SS_CODE_RE)
  if (bare) {
    const alias = bare[2] ? normalizeStrategicGoalAlias(bare[2]) : undefined
    return {
      code: formatStrategicGoalCode(bare[1]),
      ...(alias ? { alias } : {}),
      stripped: "",
    }
  }
  return { stripped: collapsed }
}

/** Resolves a master strategic goal by code ("SS 6", "SS06", "SS 6 (6a)") or legacy alias ("6a", "6b", "6c"). */
export function resolveStrategicGoalByCodeOrAlias(
  rawQuery?: string | null,
  strategicGoals: MasterStrategicGoal[] = DEFAULT_STRATEGIC_GOALS,
): MasterStrategicGoal | undefined {
  const trimmed = (rawQuery ?? "").trim()
  if (!trimmed || strategicGoals.length === 0) return undefined
  const aliasCandidate = normalizeStrategicGoalAlias(trimmed)
  if (aliasCandidate) {
    const byAlias =
      strategicGoals.find(
        (g) =>
          g.active !== false &&
          normalizeStrategicGoalAlias(g.alias) === aliasCandidate,
      ) ??
      strategicGoals.find(
        (g) => normalizeStrategicGoalAlias(g.alias) === aliasCandidate,
      )
    if (byAlias) return byAlias
  }
  const parsed = extractStrategicGoalCodePrefix(trimmed)
  if (parsed.alias) {
    const byParsedAlias =
      strategicGoals.find(
        (g) =>
          g.active !== false &&
          normalizeStrategicGoalAlias(g.alias) === parsed.alias,
      ) ??
      strategicGoals.find(
        (g) => normalizeStrategicGoalAlias(g.alias) === parsed.alias,
      )
    if (byParsedAlias) return byParsedAlias
  }
  const codeCandidate = parsed.code ?? formatStrategicGoalCode(trimmed)
  return (
    strategicGoals.find(
      (g) => g.active !== false && formatStrategicGoalCode(g.code) === codeCandidate,
    ) ??
    strategicGoals.find((g) => formatStrategicGoalCode(g.code) === codeCandidate)
  )
}

/** Strips any known non-SS master code or alias prefix such as "6a - Name", "QA1 - Name", or "[QA1] Name". */
function stripCustomMasterCodePrefix(
  raw: string,
  strategicGoals: MasterStrategicGoal[],
): { code?: string; alias?: string; stripped: string } {
  const collapsed = raw.trim().replace(/\s+/g, " ")
  if (!collapsed || strategicGoals.length === 0) return { stripped: collapsed }
  const bareAlias = normalizeStrategicGoalAlias(collapsed)
  if (bareAlias) {
    const matchedBareAlias = strategicGoals.find(
      (g) => normalizeStrategicGoalAlias(g.alias) === bareAlias,
    )
    if (matchedBareAlias) {
      return {
        code: formatStrategicGoalCode(matchedBareAlias.code),
        alias: bareAlias,
        stripped: "",
      }
    }
  }
  const sepMatch = collapsed.match(/^\[?([A-Za-z0-9_-]{2,20})\]?\s*(?:[-:·\u2013\u2014]\s*|\s+)(.+)$/)
  if (sepMatch) {
    const candidateAlias = normalizeStrategicGoalAlias(sepMatch[1])
    const matchedAlias = candidateAlias
      ? strategicGoals.find(
          (g) => normalizeStrategicGoalAlias(g.alias) === candidateAlias,
        )
      : undefined
    if (matchedAlias) {
      return {
        code: formatStrategicGoalCode(matchedAlias.code),
        alias: candidateAlias,
        stripped: sepMatch[2].trim().replace(/\s+/g, " "),
      }
    }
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

export const OFFICIAL_STRATEGIC_GOAL_IDS: readonly string[] = [
  "ss-itpln-2026-01",
  "ss-itpln-2026-02",
  "ss-itpln-2026-03",
  "ss-itpln-2026-04",
  "ss-itpln-2026-05",
  "ss-itpln-2026-06",
  "ss-itpln-2026-07",
  "ss-itpln-2026-08",
]

export const DEFAULT_STRATEGIC_GOALS: MasterStrategicGoal[] = [
  {
    id: "ss-itpln-2026-01",
    code: "SS01",
    alias: "",
    longTermGoal: "Academic Excellence",
    name: "Terwujudnya pendidikan bermutu dan relevan yang menghasilkan lulusan kompeten dan berdaya saing nasional serta internasional dibidang energi.",
    description: "Academic Excellence",
    active: true,
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
  {
    id: "ss-itpln-2026-02",
    code: "SS02",
    alias: "",
    longTermGoal: "Research & Publication",
    name: "Meningkatnya keunggulan riset, publikasi, inovasi, dan hilirisasi bidang energi dan teknologi berkelanjutan.",
    description: "Research & Publication",
    active: true,
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
  {
    id: "ss-itpln-2026-03",
    code: "SS03",
    alias: "",
    longTermGoal: "Community Engagement",
    name: "Meningkatnya dampak pengabdian kepada masyarakat melalui penerapan riset, inovasi, dan teknologi di bidang energi yang berkelanjutan.",
    description: "Community Engagement",
    active: true,
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
  {
    id: "ss-itpln-2026-04",
    code: "SS04",
    alias: "",
    longTermGoal: "Culture, Innovation & Competitiveness",
    name: "Meningkatnya reputasi, rekognisi, budaya mutu, inovasi, dan daya saing ITPLN pada tingkat nasional dan internasional.",
    description: "Culture, Innovation & Competitiveness",
    active: true,
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
  {
    id: "ss-itpln-2026-05",
    code: "SS05",
    alias: "",
    longTermGoal: "Global Strategic Partnership",
    name: "Terwujudnya kemitraan strategis nasional dan internasional yang produktif dan berkelanjutan dalam mendukung tridharma.",
    description: "Global Strategic Partnership",
    active: true,
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
  {
    id: "ss-itpln-2026-06",
    code: "SS06",
    alias: "6a",
    longTermGoal: "Good University Governance",
    name: "Terwujudnya tata kelola institusi yang adaptif, terintegrasi, berbasis data, risiko, mutu, dan teknologi digital.",
    description: "Good University Governance",
    active: true,
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
  {
    id: "ss-itpln-2026-07",
    code: "SS07",
    alias: "6b",
    longTermGoal: "Independence & Sustainable",
    name: "Meningkatnya kapasitas, ketahanan, dan kemandirian sumber daya institusi untuk menjamin keberlanjutan tridharma.",
    description: "Independence & Sustainable",
    active: true,
    createdAt: DEFAULT_TIMESTAMP,
    updatedAt: DEFAULT_TIMESTAMP,
  },
  {
    id: "ss-itpln-2026-08",
    code: "SS08",
    alias: "6c",
    longTermGoal: "Integrated Smart & Green Campus",
    name: "Terwujudnya Integrated Smart & Green Campus sebagai Living Laboratory energi dan teknologi yang berkelanjutan.",
    description: "Integrated Smart & Green Campus",
    active: true,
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
    const rawCode = typeof obj.code === "string" ? obj.code : ""
    const code = formatStrategicGoalCode(rawCode, result.length + 1)
    const alias = normalizeStrategicGoalAlias(
      typeof obj.alias === "string" && obj.alias.trim()
        ? obj.alias
        : extractAliasFromRawCode(rawCode),
    )
    const longTermGoal =
      typeof obj.longTermGoal === "string" ? obj.longTermGoal.trim() : ""
    const rawDescription =
      typeof obj.description === "string" ? obj.description.trim() : ""
    const description = rawDescription || longTermGoal
    result.push({
      id,
      code,
      ...(alias ? { alias } : { alias: "" }),
      ...(longTermGoal ? { longTermGoal } : {}),
      name,
      description,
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
  input: {
    code?: string
    alias?: string
    longTermGoal?: string
    name: string
    description?: string
    active?: boolean
  },
  nowIso = new Date().toISOString(),
):
  | { ok: true; list: MasterStrategicGoal[]; created: MasterStrategicGoal }
  | { ok: false; error: string } {
  const name = input.name.trim().replace(/\s+/g, " ")
  const rawCode = input.code?.trim() || nextStrategicGoalCode(list)
  const code = formatStrategicGoalCode(rawCode, list.length + 1)
  const alias = normalizeStrategicGoalAlias(
    input.alias?.trim() || extractAliasFromRawCode(rawCode),
  )
  const longTermGoal = (input.longTermGoal ?? "").trim().replace(/\s+/g, " ")
  const description = (input.description ?? "").trim() || longTermGoal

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
  if (
    alias &&
    list.some((g) => normalizeStrategicGoalAlias(g.alias) === alias)
  ) {
    return {
      ok: false,
      error: `Alias ${alias} sudah digunakan pada Sasaran Strategis lain.`,
    }
  }

  const created: MasterStrategicGoal = {
    id: makeGoalId(),
    code,
    alias,
    ...(longTermGoal ? { longTermGoal } : {}),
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
  input: {
    code?: string
    alias?: string
    longTermGoal?: string
    name: string
    description?: string
    active?: boolean
  },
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
  const rawCode = input.code?.trim() || existing.code
  const code = formatStrategicGoalCode(rawCode)
  const alias =
    input.alias !== undefined
      ? normalizeStrategicGoalAlias(input.alias)
      : normalizeStrategicGoalAlias(
          extractAliasFromRawCode(rawCode) || existing.alias,
        )
  const longTermGoal =
    input.longTermGoal !== undefined
      ? input.longTermGoal.trim().replace(/\s+/g, " ")
      : (existing.longTermGoal ?? "").trim()
  const description =
    input.description !== undefined
      ? input.description.trim() || longTermGoal
      : longTermGoal || (existing.description ?? "").trim()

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
  if (
    alias &&
    list.some(
      (g) => g.id !== id && normalizeStrategicGoalAlias(g.alias) === alias,
    )
  ) {
    return {
      ok: false,
      error: `Alias ${alias} sudah digunakan pada Sasaran Strategis lain.`,
    }
  }

  const updated: MasterStrategicGoal = {
    ...existing,
    code,
    alias,
    ...(longTermGoal ? { longTermGoal } : { longTermGoal: "" }),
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

/**
 * Preserves stored alias and longTermGoal metadata when an incoming strategic goal
 * payload from an older unrefreshed browser tab omits those keys (undefined).
 * Explicit values (including "" when intentionally cleared) are honored.
 */
export function preserveOmittedStrategicGoalMetadata(
  incoming: MasterStrategicGoal,
  existing?: MasterStrategicGoal | null,
): MasterStrategicGoal {
  if (!existing) return incoming
  const hasAlias =
    Object.prototype.hasOwnProperty.call(incoming, "alias") &&
    incoming.alias !== undefined
  const hasLongTerm =
    Object.prototype.hasOwnProperty.call(incoming, "longTermGoal") &&
    incoming.longTermGoal !== undefined
  if (hasAlias && hasLongTerm) return incoming
  const next: MasterStrategicGoal = { ...incoming }
  if (!hasAlias && existing.alias !== undefined) {
    next.alias = existing.alias
  }
  if (!hasLongTerm && existing.longTermGoal !== undefined) {
    next.longTermGoal = existing.longTermGoal
  }
  return next
}

export function preserveOmittedStrategicGoalsMetadataList(
  incomingGoals: MasterStrategicGoal[] | undefined,
  existingGoals: MasterStrategicGoal[] | undefined,
): { goals: MasterStrategicGoal[] | undefined; adjusted: boolean } {
  if (
    !Array.isArray(incomingGoals) ||
    !Array.isArray(existingGoals) ||
    existingGoals.length === 0
  ) {
    return { goals: incomingGoals, adjusted: false }
  }
  const existingById = new Map<string, MasterStrategicGoal>()
  for (const goal of existingGoals) {
    if (goal && typeof goal.id === "string" && goal.id) {
      existingById.set(goal.id, goal)
    }
  }
  let adjusted = false
  const nextGoals = incomingGoals.map((goal) => {
    if (!goal || typeof goal.id !== "string") return goal
    const prev = existingById.get(goal.id)
    if (!prev) return goal
    const merged = preserveOmittedStrategicGoalMetadata(goal, prev)
    if (merged !== goal) adjusted = true
    return merged
  })
  return { goals: adjusted ? nextGoals : incomingGoals, adjusted }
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

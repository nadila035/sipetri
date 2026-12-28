import type {
  AppNotification,
  CriteriaItem,
  HistoryRecord,
  MasterStrategicGoal,
} from "../types/index.ts"
import { preserveOmittedStrategicGoalMetadata } from "./strategicGoals.ts"
import type { Period } from "./workflow.ts"

export type ReportingStatePatch = {
  kind: "delta_v1"
  year?: string
  quarter?: string
  targetDraft?: boolean
  availableYears?: string[]
  deletedYears?: string[]
  periodsSet?: Record<string, Period>
  periodsDelete?: string[]
  recordsUpsert?: HistoryRecord[]
  recordsDelete?: string[]
  deletedRecordIdsSet?: Record<string, string>
  deletedRecordIdsDelete?: string[]
  goalsUpsert?: MasterStrategicGoal[]
  goalsDelete?: string[]
  deletedGoalIdsSet?: Record<string, string>
  deletedGoalIdsDelete?: string[]
  notifications?: AppNotification[]
  notificationsUpsert?: AppNotification[]
  notificationsDelete?: string[]
  deletedNotificationIdsSet?: Record<string, string>
  deletedNotificationIdsDelete?: string[]
  criteria?: CriteriaItem[]
  drafts?: Record<string, unknown>
  draftUpdatedAt?: Record<string, string>
  draftUnits?: Record<string, unknown>
}

export type PatchableReportingState = {
  year: string
  quarter: string
  targetDraft?: boolean
  availableYears?: string[]
  deletedYears?: string[]
  periods?: Record<string, Period>
  records?: HistoryRecord[]
  deletedRecordIds?: Record<string, string>
  strategicGoals?: MasterStrategicGoal[]
  deletedGoalIds?: Record<string, string>
  notifications?: AppNotification[]
  deletedNotificationIds?: Record<string, string>
  criteria?: CriteriaItem[]
  drafts?: Record<string, unknown>
  draftUpdatedAt?: Record<string, string>
  draftUnits?: Record<string, unknown>
  [key: string]: unknown
}

/** Deterministic key-sorted JSON stringify for comparing objects returned by PostgreSQL JSONB vs JS insertion order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  const parts: string[] = []
  for (const key of keys) {
    const v = obj[key]
    if (v === undefined) continue
    parts.push(`${JSON.stringify(key)}:${canonicalJson(v)}`)
  }
  return `{${parts.join(",")}}`
}

function stringArraysEqual(a?: string[], b?: string[]): boolean {
  const la = a ?? []
  const lb = b ?? []
  if (la.length !== lb.length) return false
  for (let i = 0; i < la.length; i += 1) {
    if (la[i] !== lb[i]) return false
  }
  return true
}

function diffStringRecord(
  prev?: Record<string, string>,
  next?: Record<string, string>,
): { set?: Record<string, string>; del?: string[] } {
  const p = prev ?? {}
  const n = next ?? {}
  if (p === n) return {}
  let set: Record<string, string> | undefined
  let del: string[] | undefined
  for (const key of Object.keys(n)) {
    if (p[key] !== n[key]) {
      if (!set) set = {}
      set[key] = n[key]
    }
  }
  for (const key of Object.keys(p)) {
    if (!(key in n)) {
      if (!del) del = []
      del.push(key)
    }
  }
  return { set, del }
}

function diffPeriods(
  prev?: Record<string, Period>,
  next?: Record<string, Period>,
): { set?: Record<string, Period>; del?: string[] } {
  const p = prev ?? {}
  const n = next ?? {}
  if (p === n) return {}
  let set: Record<string, Period> | undefined
  let del: string[] | undefined
  for (const key of Object.keys(n)) {
    const pv = p[key]
    const nv = n[key]
    if (pv !== nv && canonicalJson(pv) !== canonicalJson(nv)) {
      if (!set) set = {}
      set[key] = nv
    }
  }
  for (const key of Object.keys(p)) {
    if (!(key in n)) {
      if (!del) del = []
      del.push(key)
    }
  }
  return { set, del }
}

function diffEntityList<T extends { id: string }>(
  prev?: T[],
  next?: T[],
): { upsert?: T[]; del?: string[] } {
  const p = prev ?? []
  const n = next ?? []
  if (p === n) return {}
  const prevById = new Map<string, T>()
  for (const item of p) {
    if (item && typeof item.id === "string") prevById.set(item.id, item)
  }
  const nextIds = new Set<string>()
  let upsert: T[] | undefined
  for (const item of n) {
    if (!item || typeof item.id !== "string") continue
    nextIds.add(item.id)
    const old = prevById.get(item.id)
    if (old !== item && (!old || canonicalJson(old) !== canonicalJson(item))) {
      if (!upsert) upsert = []
      upsert.push(item)
    }
  }
  let del: string[] | undefined
  for (const id of prevById.keys()) {
    if (!nextIds.has(id)) {
      if (!del) del = []
      del.push(id)
    }
  }
  return { upsert, del }
}

/**
 * Computes a compact delta patch between two immutable React reporting state snapshots.
 * Because React updaters preserve object references for untouched records/goals/periods,
 * single-record saves (approve, submit, TW row, create year, period toggle, notification read)
 * shrink from ~3.5 MB to ~0.3-5 KB.
 */
export function computeReportingStatePatch(
  prev: PatchableReportingState,
  next: PatchableReportingState,
): ReportingStatePatch {
  const patch: ReportingStatePatch = { kind: "delta_v1" }
  if (prev === next) return patch

  if (prev.year !== next.year) patch.year = next.year
  if (prev.quarter !== next.quarter) patch.quarter = next.quarter
  if (prev.targetDraft !== next.targetDraft) patch.targetDraft = next.targetDraft
  if (!stringArraysEqual(prev.availableYears, next.availableYears)) {
    patch.availableYears = next.availableYears ?? []
  }
  if (!stringArraysEqual(prev.deletedYears, next.deletedYears)) {
    patch.deletedYears = next.deletedYears ?? []
  }

  const periodsDiff = diffPeriods(prev.periods, next.periods)
  if (periodsDiff.set) patch.periodsSet = periodsDiff.set
  if (periodsDiff.del) patch.periodsDelete = periodsDiff.del

  const recordsDiff = diffEntityList(prev.records, next.records)
  if (recordsDiff.upsert) patch.recordsUpsert = recordsDiff.upsert
  if (recordsDiff.del) patch.recordsDelete = recordsDiff.del

  const delRecDiff = diffStringRecord(prev.deletedRecordIds, next.deletedRecordIds)
  if (delRecDiff.set) patch.deletedRecordIdsSet = delRecDiff.set
  if (delRecDiff.del) patch.deletedRecordIdsDelete = delRecDiff.del

  const goalsDiff = diffEntityList(prev.strategicGoals, next.strategicGoals)
  if (goalsDiff.upsert) patch.goalsUpsert = goalsDiff.upsert
  if (goalsDiff.del) patch.goalsDelete = goalsDiff.del

  const delGoalDiff = diffStringRecord(prev.deletedGoalIds, next.deletedGoalIds)
  if (delGoalDiff.set) patch.deletedGoalIdsSet = delGoalDiff.set
  if (delGoalDiff.del) patch.deletedGoalIdsDelete = delGoalDiff.del

  const notifDiff = diffEntityList(prev.notifications, next.notifications)
  if (notifDiff.upsert) patch.notificationsUpsert = notifDiff.upsert
  if (notifDiff.del) patch.notificationsDelete = notifDiff.del

  const delNotifDiff = diffStringRecord(
    prev.deletedNotificationIds,
    next.deletedNotificationIds,
  )
  if (delNotifDiff.set) patch.deletedNotificationIdsSet = delNotifDiff.set
  if (delNotifDiff.del) patch.deletedNotificationIdsDelete = delNotifDiff.del

  if (prev.criteria !== next.criteria && canonicalJson(prev.criteria) !== canonicalJson(next.criteria)) {
    patch.criteria = next.criteria ?? []
  }
  if (prev.drafts !== next.drafts && canonicalJson(prev.drafts) !== canonicalJson(next.drafts)) {
    patch.drafts = next.drafts ?? {}
  }
  if (
    prev.draftUpdatedAt !== next.draftUpdatedAt &&
    canonicalJson(prev.draftUpdatedAt) !== canonicalJson(next.draftUpdatedAt)
  ) {
    patch.draftUpdatedAt = next.draftUpdatedAt ?? {}
  }
  if (
    prev.draftUnits !== next.draftUnits &&
    canonicalJson(prev.draftUnits) !== canonicalJson(next.draftUnits)
  ) {
    patch.draftUnits = next.draftUnits ?? {}
  }

  return patch
}

export function isEmptyReportingStatePatch(patch: ReportingStatePatch): boolean {
  return (
    patch.year === undefined &&
    patch.quarter === undefined &&
    patch.targetDraft === undefined &&
    patch.availableYears === undefined &&
    patch.deletedYears === undefined &&
    patch.periodsSet === undefined &&
    patch.periodsDelete === undefined &&
    patch.recordsUpsert === undefined &&
    patch.recordsDelete === undefined &&
    patch.deletedRecordIdsSet === undefined &&
    patch.deletedRecordIdsDelete === undefined &&
    patch.goalsUpsert === undefined &&
    patch.goalsDelete === undefined &&
    patch.deletedGoalIdsSet === undefined &&
    patch.deletedGoalIdsDelete === undefined &&
    patch.notifications === undefined &&
    patch.notificationsUpsert === undefined &&
    patch.notificationsDelete === undefined &&
    patch.deletedNotificationIdsSet === undefined &&
    patch.deletedNotificationIdsDelete === undefined &&
    patch.criteria === undefined &&
    patch.drafts === undefined &&
    patch.draftUpdatedAt === undefined &&
    patch.draftUnits === undefined
  )
}

export function isValidReportingStatePatch(value: unknown): value is ReportingStatePatch {
  if (!value || typeof value !== "object") return false
  return (value as { kind?: unknown }).kind === "delta_v1"
}

export type AppliedPatchResult<T extends PatchableReportingState> = {
  state: T
  changedRecordIds: Set<string>
  removedRecordIds: Set<string>
  changedGoalIds: Set<string>
  removedGoalIds: Set<string>
  periodsChanged: boolean
  changed: boolean
  serverAdjusted: boolean
}

function recordMatchesActorUnit(rec: HistoryRecord, actorUnitLower: string): boolean {
  const candidates = [rec.subUnit, rec.unit]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase())
  return candidates.includes(actorUnitLower)
}

/**
 * Applies a delta_v1 patch onto the latest locked server state, preserving all untouched records/goals
 * by reference and enforcing non-admin isolation (cannot alter admin schedules, master goals, or other units' records).
 */
export function applyReportingStatePatch<T extends PatchableReportingState>(
  base: T,
  patch: ReportingStatePatch,
  options?: { isNonAdminCaller?: boolean; actorUnit?: string },
): AppliedPatchResult<T> {
  const isNonAdmin = Boolean(options?.isNonAdminCaller)
  const actorUnitLower = (options?.actorUnit ?? "").trim().toLowerCase()
  const next: PatchableReportingState = { ...base }
  const changedRecordIds = new Set<string>()
  const removedRecordIds = new Set<string>()
  const changedGoalIds = new Set<string>()
  const removedGoalIds = new Set<string>()
  let periodsChanged = false
  let changed = false
  let serverAdjusted = false

  if (patch.year !== undefined) {
    if (isNonAdmin) {
      if (patch.year !== base.year) serverAdjusted = true
    } else if (patch.year !== base.year) {
      next.year = patch.year
      changed = true
    }
  }
  if (patch.quarter !== undefined) {
    if (isNonAdmin) {
      if (patch.quarter !== base.quarter) serverAdjusted = true
    } else if (patch.quarter !== base.quarter) {
      next.quarter = patch.quarter
      changed = true
    }
  }
  if (patch.targetDraft !== undefined && patch.targetDraft !== base.targetDraft) {
    next.targetDraft = patch.targetDraft
    changed = true
  }
  if (patch.availableYears !== undefined) {
    if (isNonAdmin) {
      if (!stringArraysEqual(patch.availableYears, base.availableYears)) serverAdjusted = true
    } else if (!stringArraysEqual(patch.availableYears, base.availableYears)) {
      next.availableYears = patch.availableYears
      changed = true
    }
  }
  if (patch.deletedYears !== undefined) {
    if (isNonAdmin) {
      if (!stringArraysEqual(patch.deletedYears, base.deletedYears)) serverAdjusted = true
    } else if (!stringArraysEqual(patch.deletedYears, base.deletedYears)) {
      next.deletedYears = patch.deletedYears
      changed = true
    }
  }

  if (patch.periodsSet || patch.periodsDelete) {
    if (isNonAdmin) {
      serverAdjusted = true
    } else {
      const nextPeriods: Record<string, Period> = { ...(base.periods ?? {}) }
      let pDirty = false
      if (patch.periodsDelete) {
        for (const k of patch.periodsDelete) {
          if (k in nextPeriods) {
            delete nextPeriods[k]
            pDirty = true
          }
        }
      }
      if (patch.periodsSet) {
        for (const [k, v] of Object.entries(patch.periodsSet)) {
          if (!v || typeof v !== "object") continue
          if (canonicalJson(nextPeriods[k]) !== canonicalJson(v)) {
            nextPeriods[k] = v
            pDirty = true
          }
        }
      }
      if (pDirty) {
        next.periods = nextPeriods
        periodsChanged = true
        changed = true
      }
    }
  }

  if (patch.recordsUpsert || patch.recordsDelete) {
    const baseRecords = Array.isArray(base.records) ? base.records : []
    const byId = new Map<string, HistoryRecord>()
    for (const r of baseRecords) byId.set(r.id, r)
    const deletedSet = new Set<string>()
    if (patch.recordsDelete) {
      for (const id of patch.recordsDelete) {
        const existing = byId.get(id)
        if (!existing) continue
        if (isNonAdmin && actorUnitLower && !recordMatchesActorUnit(existing, actorUnitLower)) {
          serverAdjusted = true
          continue
        }
        deletedSet.add(id)
        removedRecordIds.add(id)
        byId.delete(id)
      }
    }
    const appended: HistoryRecord[] = []
    if (patch.recordsUpsert) {
      for (const rec of patch.recordsUpsert) {
        if (!rec || typeof rec.id !== "string") continue
        if (isNonAdmin && actorUnitLower && !recordMatchesActorUnit(rec, actorUnitLower)) {
          serverAdjusted = true
          continue
        }
        const existing = byId.get(rec.id)
        if (existing) {
          let nextRec = rec
          const existingFirst =
            typeof existing.firstSubmittedAt === "string"
              ? Date.parse(existing.firstSubmittedAt)
              : NaN
          const incomingFirst =
            typeof rec.firstSubmittedAt === "string"
              ? Date.parse(rec.firstSubmittedAt)
              : NaN
          if (
            Number.isFinite(existingFirst) &&
            (!Number.isFinite(incomingFirst) || existingFirst < incomingFirst)
          ) {
            nextRec = { ...rec, firstSubmittedAt: existing.firstSubmittedAt }
            serverAdjusted = true
          }
          if (canonicalJson(existing) !== canonicalJson(nextRec)) {
            byId.set(rec.id, nextRec)
            changedRecordIds.add(rec.id)
          }
        } else {
          byId.set(rec.id, rec)
          appended.push(rec)
          changedRecordIds.add(rec.id)
        }
      }
    }
    if (changedRecordIds.size > 0 || removedRecordIds.size > 0) {
      const updatedExisting = baseRecords
        .filter((r) => !deletedSet.has(r.id))
        .map((r) => byId.get(r.id) ?? r)
      next.records = [...appended, ...updatedExisting]
      changed = true
    }
  }

  if (patch.deletedRecordIdsSet || patch.deletedRecordIdsDelete) {
    const nextDel: Record<string, string> = { ...(base.deletedRecordIds ?? {}) }
    const baseRecords = Array.isArray(base.records) ? base.records : []
    const baseById = new Map(baseRecords.map((r) => [r.id, r]))
    let dDirty = false
    if (patch.deletedRecordIdsDelete) {
      for (const id of patch.deletedRecordIdsDelete) {
        if (id in nextDel) {
          delete nextDel[id]
          dDirty = true
        }
      }
    }
    if (patch.deletedRecordIdsSet) {
      for (const [id, ts] of Object.entries(patch.deletedRecordIdsSet)) {
        const existing = baseById.get(id)
        if (isNonAdmin && actorUnitLower && existing && !recordMatchesActorUnit(existing, actorUnitLower)) {
          serverAdjusted = true
          continue
        }
        if (nextDel[id] !== ts) {
          nextDel[id] = ts
          dDirty = true
        }
      }
    }
    if (dDirty) {
      next.deletedRecordIds = nextDel
      changed = true
    }
  }

  if (patch.goalsUpsert || patch.goalsDelete) {
    if (isNonAdmin) {
      serverAdjusted = true
    } else {
      const baseGoals = Array.isArray(base.strategicGoals) ? base.strategicGoals : []
      const byId = new Map(baseGoals.map((g) => [g.id, g]))
      const delSet = new Set<string>()
      if (patch.goalsDelete) {
        for (const id of patch.goalsDelete) {
          if (byId.has(id)) {
            delSet.add(id)
            removedGoalIds.add(id)
            byId.delete(id)
          }
        }
      }
      const appended: MasterStrategicGoal[] = []
      if (patch.goalsUpsert) {
        for (const g of patch.goalsUpsert) {
          if (!g || typeof g.id !== "string") continue
          const old = byId.get(g.id)
          if (old) {
            const safeGoal = preserveOmittedStrategicGoalMetadata(g, old)
            if (safeGoal !== g) {
              serverAdjusted = true
            }
            if (canonicalJson(old) !== canonicalJson(safeGoal)) {
              byId.set(g.id, safeGoal)
              changedGoalIds.add(g.id)
            }
          } else {
            byId.set(g.id, g)
            appended.push(g)
            changedGoalIds.add(g.id)
          }
        }
      }
      if (changedGoalIds.size > 0 || removedGoalIds.size > 0) {
        next.strategicGoals = [
          ...baseGoals.filter((g) => !delSet.has(g.id)).map((g) => byId.get(g.id) ?? g),
          ...appended,
        ]
        changed = true
      }
    }
  }

  if (patch.deletedGoalIdsSet || patch.deletedGoalIdsDelete) {
    if (isNonAdmin) {
      serverAdjusted = true
    } else {
      const nextDel: Record<string, string> = { ...(base.deletedGoalIds ?? {}) }
      let dDirty = false
      if (patch.deletedGoalIdsDelete) {
        for (const id of patch.deletedGoalIdsDelete) {
          if (id in nextDel) {
            delete nextDel[id]
            dDirty = true
          }
        }
      }
      if (patch.deletedGoalIdsSet) {
        for (const [id, ts] of Object.entries(patch.deletedGoalIdsSet)) {
          if (nextDel[id] !== ts) {
            nextDel[id] = ts
            dDirty = true
          }
        }
      }
      if (dDirty) {
        next.deletedGoalIds = nextDel
        changed = true
      }
    }
  }

  if (patch.notifications !== undefined) {
    if (isNonAdmin) {
      serverAdjusted = true
    } else {
      next.notifications = patch.notifications
      changed = true
    }
  } else if (patch.notificationsUpsert || patch.notificationsDelete) {
    const baseNotifs = Array.isArray(base.notifications) ? base.notifications : []
    const byId = new Map(baseNotifs.map((n) => [n.id, n]))
    const delSet = new Set<string>()
    let nDirty = false
    if (patch.notificationsDelete && !isNonAdmin) {
      for (const id of patch.notificationsDelete) {
        if (byId.has(id)) {
          delSet.add(id)
          byId.delete(id)
          nDirty = true
        }
      }
    }
    const appended: AppNotification[] = []
    if (patch.notificationsUpsert) {
      for (const n of patch.notificationsUpsert) {
        if (!n || typeof n.id !== "string") continue
        const old = byId.get(n.id)
        if (old) {
          if (canonicalJson(old) !== canonicalJson(n)) {
            // Merge readByUnits monotonically so concurrent readers don't clobber each other
            const mergedReadByUnits =
              Array.isArray(old.readByUnits) || Array.isArray(n.readByUnits)
                ? Array.from(new Set([...(old.readByUnits ?? []), ...(n.readByUnits ?? [])]))
                : undefined
            byId.set(n.id, {
              ...n,
              ...(mergedReadByUnits ? { readByUnits: mergedReadByUnits } : {}),
            })
            nDirty = true
          }
        } else {
          byId.set(n.id, n)
          appended.push(n)
          nDirty = true
        }
      }
    }
    if (nDirty) {
      next.notifications = [
        ...appended,
        ...baseNotifs.filter((n) => !delSet.has(n.id)).map((n) => byId.get(n.id) ?? n),
      ]
      changed = true
    }
  }

  if (patch.deletedNotificationIdsSet || patch.deletedNotificationIdsDelete) {
    if (!isNonAdmin) {
      const nextDel: Record<string, string> = {
        ...(base.deletedNotificationIds ?? {}),
      }
      let dDirty = false
      if (patch.deletedNotificationIdsDelete) {
        for (const id of patch.deletedNotificationIdsDelete) {
          if (id in nextDel) {
            delete nextDel[id]
            dDirty = true
          }
        }
      }
      if (patch.deletedNotificationIdsSet) {
        for (const [id, ts] of Object.entries(patch.deletedNotificationIdsSet)) {
          if (nextDel[id] !== ts) {
            nextDel[id] = ts
            dDirty = true
          }
        }
      }
      if (dDirty) {
        next.deletedNotificationIds = nextDel
        changed = true
      }
    }
  }

  if (patch.criteria !== undefined) {
    next.criteria = patch.criteria
    changed = true
  }
  if (patch.drafts !== undefined) {
    next.drafts = patch.drafts
    changed = true
  }
  if (patch.draftUpdatedAt !== undefined) {
    next.draftUpdatedAt = patch.draftUpdatedAt
    changed = true
  }
  if (patch.draftUnits !== undefined) {
    next.draftUnits = patch.draftUnits
    changed = true
  }

  // Cap unpruned deletedRecordIds tombstones so they never grow unbounded over years of QA
  if (next.deletedRecordIds) {
    const entries = Object.entries(next.deletedRecordIds)
    if (entries.length > 2000) {
      entries.sort((a, b) => Date.parse(b[1] || "") - Date.parse(a[1] || ""))
      next.deletedRecordIds = Object.fromEntries(entries.slice(0, 1500))
      changed = true
    }
  }

  return {
    state: next as T,
    changedRecordIds,
    removedRecordIds,
    changedGoalIds,
    removedGoalIds,
    periodsChanged,
    changed,
    serverAdjusted,
  }
}

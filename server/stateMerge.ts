import type {
  AppNotification,
  HistoryRecord,
  MasterStrategicGoal,
} from "../src/types/index.ts"
import { parseSentAtTimestamp } from "../src/utils/organizations.ts"
import type { PersistedReportingState } from "./db.ts"

const STATUS_WORKFLOW_RANK: Record<string, number> = {
  Draf: 0,
  Menunggu: 1,
  Revisi: 2,
  Disetujui: 3,
}

function recordFreshnessTs(record: HistoryRecord): number {
  const updatedTs = record.updatedAt ? Date.parse(record.updatedAt) : 0
  if (Number.isFinite(updatedTs) && updatedTs > 0) return updatedTs
  const lastReviewAt = record.reviews?.length
    ? Date.parse(record.reviews[record.reviews.length - 1]?.at || "")
    : 0
  if (Number.isFinite(lastReviewAt) && lastReviewAt > 0) return lastReviewAt
  return parseSentAtTimestamp(record.sentAt || "")
}

function pickNewerRecord(
  existing: HistoryRecord,
  incoming: HistoryRecord,
): HistoryRecord {
  const existingTs = recordFreshnessTs(existing)
  const incomingTs = recordFreshnessTs(incoming)
  if (incomingTs > existingTs) return incoming
  if (existingTs > incomingTs) return existing

  const existingReviews = existing.reviews?.length ?? 0
  const incomingReviews = incoming.reviews?.length ?? 0
  if (incomingReviews > existingReviews) return incoming
  if (existingReviews > incomingReviews) return existing

  const existingRank = STATUS_WORKFLOW_RANK[existing.status] ?? 0
  const incomingRank = STATUS_WORKFLOW_RANK[incoming.status] ?? 0
  if (incomingRank > existingRank) return incoming
  if (existingRank > incomingRank) return existing

  return incoming
}

function mergeTombstoneMap(
  a: unknown,
  b: unknown,
): Record<string, string> {
  const out: Record<string, string> = {}
  const apply = (src: unknown) => {
    if (!src || typeof src !== "object" || Array.isArray(src)) return
    for (const [key, val] of Object.entries(src as Record<string, unknown>)) {
      if (typeof val !== "string" || !key.trim()) continue
      const prev = out[key]
      if (!prev || Date.parse(val) >= Date.parse(prev)) {
        out[key] = val
      }
    }
  }
  apply(a)
  apply(b)
  return out
}

function isDeletedAfter(
  tombstones: Record<string, string>,
  id: string,
  itemTs: number,
): boolean {
  const deletedIso = tombstones[id]
  if (!deletedIso) return false
  const deletedTs = Date.parse(deletedIso)
  if (!Number.isFinite(deletedTs)) return true
  return deletedTs >= itemTs
}

function isMultiUnitBroadcast(notif: AppNotification): boolean {
  if (notif.recipient !== "staff") return false
  if (notif.targetUnit && notif.targetUnit.trim()) return false
  return true
}

// Preserve concurrent unit writes while respecting intentional deletions (tombstones)
// and per-unit notification read status.
export function mergeReportingStates(
  current: PersistedReportingState,
  incoming: PersistedReportingState,
): PersistedReportingState {
  const deletedRecordIds = mergeTombstoneMap(
    current.deletedRecordIds,
    incoming.deletedRecordIds,
  )
  const deletedGoalIds = mergeTombstoneMap(
    current.deletedGoalIds,
    incoming.deletedGoalIds,
  )
  const deletedYearsSet = new Set<string>([
    ...(Array.isArray(current.deletedYears)
      ? current.deletedYears.filter((y): y is string => typeof y === "string")
      : []),
    ...(Array.isArray(incoming.deletedYears)
      ? incoming.deletedYears.filter((y): y is string => typeof y === "string")
      : []),
  ])
  // If a year is explicitly present in incoming.availableYears while absent in incoming.deletedYears, allow re-adding it.
  const incomingDeletedYears = new Set<string>(
    Array.isArray(incoming.deletedYears)
      ? incoming.deletedYears.filter((y): y is string => typeof y === "string")
      : [],
  )
  if (Array.isArray(incoming.availableYears)) {
    for (const y of incoming.availableYears) {
      if (typeof y === "string" && !incomingDeletedYears.has(y)) {
        deletedYearsSet.delete(y)
      }
    }
  }

  const currentRecords = Array.isArray(current.records) ? current.records : []
  const incomingRecords = Array.isArray(incoming.records)
    ? incoming.records
    : []

  const recordMap = new Map<string, HistoryRecord>()
  for (const rec of currentRecords) {
    if (isDeletedAfter(deletedRecordIds, rec.id, recordFreshnessTs(rec))) {
      continue
    }
    recordMap.set(rec.id, rec)
  }
  for (const rec of incomingRecords) {
    if (isDeletedAfter(deletedRecordIds, rec.id, recordFreshnessTs(rec))) {
      continue
    }
    const existing = recordMap.get(rec.id)
    recordMap.set(rec.id, existing ? pickNewerRecord(existing, rec) : rec)
  }

  const mergedRecords = Array.from(recordMap.values()).sort(
    (a, b) => recordFreshnessTs(b) - recordFreshnessTs(a),
  )

  const currentNotifs = Array.isArray(current.notifications)
    ? (current.notifications as AppNotification[])
    : []
  const incomingNotifs = Array.isArray(incoming.notifications)
    ? (incoming.notifications as AppNotification[])
    : []
  const notifMap = new Map<string, AppNotification>()
  for (const notif of currentNotifs) {
    notifMap.set(notif.id, notif)
  }
  for (const notif of incomingNotifs) {
    const existing = notifMap.get(notif.id)
    if (!existing) {
      notifMap.set(notif.id, notif)
    } else {
      const mergedReadByUnits = Array.from(
        new Set([
          ...(Array.isArray(existing.readByUnits) ? existing.readByUnits : []),
          ...(Array.isArray(notif.readByUnits) ? notif.readByUnits : []),
        ]),
      )
      const mergedAckByUnits = {
        ...(existing.acknowledgedByUnits ?? {}),
        ...(notif.acknowledgedByUnits ?? {}),
      }
      const multiBroadcast = isMultiUnitBroadcast(notif)
      notifMap.set(notif.id, {
        ...existing,
        ...notif,
        read: multiBroadcast
          ? Boolean(notif.read)
          : Boolean(existing.read || notif.read),
        ...(mergedReadByUnits.length > 0
          ? { readByUnits: mergedReadByUnits }
          : {}),
        ...(Object.keys(mergedAckByUnits).length > 0
          ? { acknowledgedByUnits: mergedAckByUnits }
          : {}),
        acknowledgedAt: notif.acknowledgedAt ?? existing.acknowledgedAt,
        acknowledgedBy: notif.acknowledgedBy ?? existing.acknowledgedBy,
      })
    }
  }
  const mergedNotifications = Array.from(notifMap.values())
    .sort((a, b) => Date.parse(b.createdAt || "") - Date.parse(a.createdAt || ""))
    .slice(0, 200)

  const currentGoals = Array.isArray(current.strategicGoals)
    ? current.strategicGoals
    : []
  const incomingGoals = Array.isArray(incoming.strategicGoals)
    ? incoming.strategicGoals
    : []
  const goalMap = new Map<string, MasterStrategicGoal>()
  for (const goal of currentGoals) {
    const goalTs = goal.updatedAt ? Date.parse(goal.updatedAt) : 0
    if (isDeletedAfter(deletedGoalIds, goal.id, goalTs)) continue
    goalMap.set(goal.id, goal)
  }
  for (const goal of incomingGoals) {
    const goalTs = goal.updatedAt ? Date.parse(goal.updatedAt) : 0
    if (isDeletedAfter(deletedGoalIds, goal.id, goalTs)) continue
    const existing = goalMap.get(goal.id)
    if (!existing) {
      goalMap.set(goal.id, goal)
    } else {
      const existingTs = existing.updatedAt ? Date.parse(existing.updatedAt) : 0
      goalMap.set(goal.id, goalTs >= existingTs ? goal : existing)
    }
  }

  const mergedYears = Array.from(
    new Set([
      ...(Array.isArray(current.availableYears) ? current.availableYears : []),
      ...(Array.isArray(incoming.availableYears)
        ? incoming.availableYears
        : []),
      current.year,
      incoming.year,
    ]),
  )
    .filter(
      (y): y is string =>
        typeof y === "string" && /^\d{4}$/.test(y) && !deletedYearsSet.has(y),
    )
    .sort((a, b) => Number(b) - Number(a))

  const currentPeriods =
    current.periods && typeof current.periods === "object"
      ? (current.periods as Record<string, unknown>)
      : {}
  const incomingPeriods =
    incoming.periods && typeof incoming.periods === "object"
      ? (incoming.periods as Record<string, unknown>)
      : {}
  const mergedPeriods: Record<string, unknown> = {
    ...currentPeriods,
    ...incomingPeriods,
  }
  for (const periodKey of Object.keys(mergedPeriods)) {
    const yearMatch = periodKey.match(/^(\d{4})-/)
    if (yearMatch && deletedYearsSet.has(yearMatch[1])) {
      delete mergedPeriods[periodKey]
    }
  }

  return {
    ...current,
    ...incoming,
    availableYears: mergedYears,
    periods: mergedPeriods,
    strategicGoals: Array.from(goalMap.values()),
    records: mergedRecords,
    notifications: mergedNotifications,
    deletedRecordIds,
    deletedGoalIds,
    deletedYears: Array.from(deletedYearsSet),
  }
}

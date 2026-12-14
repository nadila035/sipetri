import type {
  AppNotification,
  HistoryRecord,
  MasterStrategicGoal,
} from "../src/types/index.ts"
import { parseSentAtTimestamp } from "../src/utils/organizations.ts"
import type { PersistedReportingState } from "./db.ts"

function recordFreshnessTs(record: HistoryRecord): number {
  const updatedTs = record.updatedAt ? Date.parse(record.updatedAt) : 0
  if (Number.isFinite(updatedTs) && updatedTs > 0) return updatedTs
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
  return incoming
}

// Preserve records, notifications, and goals written concurrently by other units.
export function mergeReportingStates(
  current: PersistedReportingState,
  incoming: PersistedReportingState,
): PersistedReportingState {
  const currentRecords = Array.isArray(current.records) ? current.records : []
  const incomingRecords = Array.isArray(incoming.records)
    ? incoming.records
    : []

  const recordMap = new Map<string, HistoryRecord>()
  for (const rec of currentRecords) {
    recordMap.set(rec.id, rec)
  }
  for (const rec of incomingRecords) {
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
      notifMap.set(notif.id, {
        ...existing,
        ...notif,
        read: Boolean(existing.read || notif.read),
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
    goalMap.set(goal.id, goal)
  }
  for (const goal of incomingGoals) {
    const existing = goalMap.get(goal.id)
    if (!existing) {
      goalMap.set(goal.id, goal)
    } else {
      const existingTs = existing.updatedAt ? Date.parse(existing.updatedAt) : 0
      const incomingTs = goal.updatedAt ? Date.parse(goal.updatedAt) : 0
      goalMap.set(goal.id, incomingTs >= existingTs ? goal : existing)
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
    .filter((y): y is string => typeof y === "string" && /^\d{4}$/.test(y))
    .sort((a, b) => Number(b) - Number(a))

  const currentPeriods =
    current.periods && typeof current.periods === "object"
      ? (current.periods as Record<string, unknown>)
      : {}
  const incomingPeriods =
    incoming.periods && typeof incoming.periods === "object"
      ? (incoming.periods as Record<string, unknown>)
      : {}

  return {
    ...current,
    ...incoming,
    availableYears: mergedYears,
    periods: {
      ...currentPeriods,
      ...incomingPeriods,
    },
    strategicGoals: Array.from(goalMap.values()),
    records: mergedRecords,
    notifications: mergedNotifications,
  }
}

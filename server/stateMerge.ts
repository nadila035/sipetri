import type {
  AppNotification,
  HistoryRecord,
  MasterStrategicGoal,
} from "../src/types/index.ts"
import { parseSentAtTimestamp } from "../src/utils/organizations.ts"
import { isLegacyPendingUnsubmittedRecord } from "../src/utils/periodRules.ts"
import { preserveOmittedStrategicGoalMetadata } from "../src/utils/strategicGoals.ts"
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
  const withPreservedFirst = (winner: HistoryRecord, other: HistoryRecord): HistoryRecord => {
    const a = winner.firstSubmittedAt?.trim() || ""
    const b = other.firstSubmittedAt?.trim() || ""
    let first = a || b
    if (a && b) {
      const aMs = Date.parse(a)
      const bMs = Date.parse(b)
      if (Number.isFinite(aMs) && Number.isFinite(bMs)) {
        first = bMs < aMs ? b : a
      }
    }
    return first && winner.firstSubmittedAt !== first
      ? { ...winner, firstSubmittedAt: first }
      : winner
  }
  const existingTs = recordFreshnessTs(existing)
  const incomingTs = recordFreshnessTs(incoming)
  if (incomingTs > existingTs) return withPreservedFirst(incoming, existing)
  if (existingTs > incomingTs) return withPreservedFirst(existing, incoming)

  const existingReviews = existing.reviews?.length ?? 0
  const incomingReviews = incoming.reviews?.length ?? 0
  if (incomingReviews > existingReviews) return withPreservedFirst(incoming, existing)
  if (existingReviews > incomingReviews) return withPreservedFirst(existing, incoming)

  const existingRank = STATUS_WORKFLOW_RANK[existing.status] ?? 0
  const incomingRank = STATUS_WORKFLOW_RANK[incoming.status] ?? 0
  if (incomingRank > existingRank) return withPreservedFirst(incoming, existing)
  if (existingRank > incomingRank) return withPreservedFirst(existing, incoming)

  return withPreservedFirst(incoming, existing)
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
  options?: { isNonAdminCaller?: boolean; actorUnit?: string },
): PersistedReportingState {
  const isNonAdmin = Boolean(options?.isNonAdminCaller)
  const actorUnitLower = (options?.actorUnit ?? "").trim().toLowerCase()
  const filteredIncomingDeletedRecords = (() => {
    if (!isNonAdmin) return incoming.deletedRecordIds
    if (!incoming.deletedRecordIds || typeof incoming.deletedRecordIds !== "object") {
      return undefined
    }
    const currentById = new Map<string, HistoryRecord>()
    for (const r of Array.isArray(current.records) ? current.records : []) {
      currentById.set(r.id, r)
    }
    const allowed: Record<string, string> = {}
    for (const [id, ts] of Object.entries(incoming.deletedRecordIds)) {
      if (typeof ts !== "string") continue
      const existingRec = currentById.get(id)
      if (!existingRec) {
        allowed[id] = ts
        continue
      }
      const owner = (existingRec.subUnit || existingRec.unit || "").trim().toLowerCase()
      if (actorUnitLower && owner === actorUnitLower) {
        allowed[id] = ts
      }
    }
    return allowed
  })()
  const deletedRecordIds = mergeTombstoneMap(
    current.deletedRecordIds,
    filteredIncomingDeletedRecords,
  )
  const deletedGoalIds = isNonAdmin
    ? mergeTombstoneMap(current.deletedGoalIds, undefined)
    : mergeTombstoneMap(current.deletedGoalIds, incoming.deletedGoalIds)
  const deletedNotificationIds = isNonAdmin
    ? mergeTombstoneMap(current.deletedNotificationIds, undefined)
    : mergeTombstoneMap(
        current.deletedNotificationIds,
        incoming.deletedNotificationIds,
      )
  const currentDeletedYears = new Set<string>(
    Array.isArray(current.deletedYears)
      ? current.deletedYears.filter((y): y is string => typeof y === "string")
      : [],
  )
  const deletedYearsSet = new Set<string>([
    ...currentDeletedYears,
    ...(Array.isArray(incoming.deletedYears)
      ? incoming.deletedYears.filter((y): y is string => typeof y === "string")
      : []),
  ])
  // Prevent stale clients from resurrecting a deleted/QA-cleaned year; allow re-adding only when explicitly chosen as active year or when absent from server deletedYears.
  const incomingDeletedYears = new Set<string>(
    Array.isArray(incoming.deletedYears)
      ? incoming.deletedYears.filter((y): y is string => typeof y === "string")
      : [],
  )
  if (Array.isArray(incoming.availableYears)) {
    for (const y of incoming.availableYears) {
      if (
        typeof y === "string" &&
        !incomingDeletedYears.has(y) &&
        (!currentDeletedYears.has(y) || incoming.year === y)
      ) {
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

  const mergedRecords = Array.from(recordMap.values())
    .filter((rec) => {
      if (isLegacyPendingUnsubmittedRecord(rec)) return false
      const yMatch = (rec.period ?? "").match(/\b(\d{4})\b/)
      if (yMatch && !isNonAdmin && deletedYearsSet.has(yMatch[1])) return false
      if (yMatch && isNonAdmin && currentDeletedYears.has(yMatch[1])) return false
      return true
    })
    .sort((a, b) => recordFreshnessTs(b) - recordFreshnessTs(a))

  const currentNotifs = Array.isArray(current.notifications)
    ? (current.notifications as AppNotification[])
    : []
  const incomingNotifs = Array.isArray(incoming.notifications)
    ? (incoming.notifications as AppNotification[])
    : []
  const notifMap = new Map<string, AppNotification>()
  const safeNotifTs = (n: AppNotification) => {
    const t = Date.parse(n.createdAt || "")
    return Number.isFinite(t) ? t : 0
  }
  for (const notif of currentNotifs) {
    if (isDeletedAfter(deletedNotificationIds, notif.id, safeNotifTs(notif))) {
      continue
    }
    notifMap.set(notif.id, notif)
  }
  for (const notif of incomingNotifs) {
    if (isDeletedAfter(deletedNotificationIds, notif.id, safeNotifTs(notif))) {
      continue
    }
    const existing = notifMap.get(notif.id)
    if (!existing) {
      notifMap.set(notif.id, notif)
    } else {
      const readUnitMap = new Map<string, string>()
      for (const u of [
        ...(Array.isArray(existing.readByUnits) ? existing.readByUnits : []),
        ...(Array.isArray(notif.readByUnits) ? notif.readByUnits : []),
      ]) {
        const clean = String(u || "").trim()
        if (clean && !readUnitMap.has(clean.toLowerCase())) {
          readUnitMap.set(clean.toLowerCase(), clean)
        }
      }
      const mergedReadByUnits = Array.from(readUnitMap.values())
      const mergedAckByUnits = {
        ...(existing.acknowledgedByUnits ?? {}),
        ...(notif.acknowledgedByUnits ?? {}),
      }
      const multiBroadcast = isMultiUnitBroadcast(notif)
      const nextActive =
        existing.category === "admin_reminder"
          ? isNonAdmin
            ? existing.active
            : (notif.active ?? existing.active)
          : (notif.active ?? existing.active)
      notifMap.set(notif.id, {
        ...existing,
        ...(isNonAdmin ? {} : notif),
        active: nextActive,
        read: multiBroadcast
          ? Boolean(isNonAdmin ? existing.read : notif.read)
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
    .sort((a, b) => safeNotifTs(b) - safeNotifTs(a))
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
      goalMap.set(
        goal.id,
        goalTs >= existingTs
          ? preserveOmittedStrategicGoalMetadata(goal, existing)
          : existing,
      )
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
  }
  for (const [periodKey, incVal] of Object.entries(incomingPeriods)) {
    const curVal = currentPeriods[periodKey]
    if (
      curVal &&
      typeof curVal === "object" &&
      incVal &&
      typeof incVal === "object"
    ) {
      const curObj = curVal as Record<string, unknown>
      const incObj = incVal as Record<string, unknown>
      const isFullyBlanked =
        !isNonAdmin &&
        !incObj.open &&
        !incObj.closedByAdmin &&
        !String(incObj.startDate ?? "").trim() &&
        !String(incObj.deadline ?? "").trim()
      const slotMatch = periodKey.match(/^(\d{4})-(annual|I|II|III|IV)$/)
      const hasSlotRecords =
        Boolean(slotMatch) &&
        mergedRecords.some((r) => {
          if (!r || r.status === "Draf" || r.unsubmittedClosed) return false
          if (slotMatch![2] === "annual") {
            return r.type === "Sasaran Kinerja" && r.period === `Tahun ${slotMatch![1]}`
          }
          return (
            r.type === "Laporan Triwulan" &&
            new RegExp(`^Triwulan\\s+${slotMatch![2]}\\b.*\\b${slotMatch![1]}\\b`, "i").test(
              (r.period ?? "").trim(),
            )
          )
        })
      const curOrigStart =
        (typeof curObj.originalStartDate === "string" && curObj.originalStartDate.trim()) ||
        (typeof curObj.startDate === "string" && curObj.startDate.trim()) ||
        ""
      const incStartStr = typeof incObj.startDate === "string" ? incObj.startDate.trim() : ""
      const preservedOriginalStart =
        isFullyBlanked && !hasSlotRecords
          ? ""
          : !isNonAdmin && curOrigStart && incStartStr && incStartStr < curOrigStart
            ? incStartStr
            : curOrigStart ||
              (typeof incObj.originalStartDate === "string" && incObj.originalStartDate.trim()) ||
              ""
      const curOrigDeadline =
        (typeof curObj.originalDeadline === "string" && curObj.originalDeadline.trim()) ||
        (typeof curObj.deadline === "string" && curObj.deadline.trim()) ||
        ""
      const incDeadlineStr = typeof incObj.deadline === "string" ? incObj.deadline.trim() : ""
      const preservedOriginalDeadline =
        isFullyBlanked && !hasSlotRecords
          ? ""
          : !isNonAdmin && curOrigDeadline && incDeadlineStr && incDeadlineStr < curOrigDeadline
            ? incDeadlineStr
            : curOrigDeadline ||
              (typeof incObj.originalDeadline === "string" && incObj.originalDeadline.trim()) ||
              ""
      const nextPeriodEntry: Record<string, unknown> = {
        ...(isFullyBlanked && !hasSlotRecords ? {} : curObj),
        ...incObj,
        ...(preservedOriginalStart
          ? { originalStartDate: preservedOriginalStart }
          : {}),
        ...(preservedOriginalDeadline
          ? { originalDeadline: preservedOriginalDeadline }
          : {}),
      }
      if (isFullyBlanked && !hasSlotRecords) {
        delete nextPeriodEntry.originalStartDate
        delete nextPeriodEntry.originalDeadline
      }
      mergedPeriods[periodKey] = nextPeriodEntry
    } else {
      mergedPeriods[periodKey] = incVal
    }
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
    ...(isNonAdmin
      ? {
          year: current.year,
          quarter: current.quarter,
          availableYears: Array.isArray(current.availableYears)
            ? current.availableYears
            : mergedYears,
          periods: currentPeriods,
          strategicGoals: currentGoals,
          deletedYears: Array.from(currentDeletedYears),
        }
      : {
          availableYears: mergedYears,
          periods: mergedPeriods,
          strategicGoals: Array.from(goalMap.values()),
          deletedYears: Array.from(deletedYearsSet),
        }),
    records: mergedRecords,
    notifications: mergedNotifications,
    deletedRecordIds,
    deletedGoalIds,
    deletedNotificationIds,
  }
}

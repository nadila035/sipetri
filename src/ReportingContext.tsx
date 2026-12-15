import { createContext, useContext, useEffect, useRef, useState } from "react"
import type { Dispatch, ReactNode, SetStateAction } from "react"
import { useUnsavedChanges } from "./utils/useUnsavedChanges"
import {
  createEmptyTriwulanProgram,
  createEmptyTriwulanSasaran,
} from "./utils/drafts"
import {
  DEFAULT_STRATEGIC_GOALS,
  normalizeStrategicGoals,
} from "./utils/strategicGoals"
import { localNotificationTransport } from "./utils/notificationTransport"
import { closeOtherQuarterFlags } from "./utils/periodRules"
import type { Period } from "./utils/workflow"
import type {
  AppNotification,
  CriteriaItem,
  HistoryRecord,
  MasterStrategicGoal,
  ReportRow,
  TriwulanProgramItem,
  TriwulanSasaranItem,
} from "./types"

export type ReportingData = {
  year: string
  quarter: string
  availableYears: string[]
  yearsReset2026?: boolean
  defaultHistoryCleared?: boolean
  strategicGoals: MasterStrategicGoal[]
  criteria: CriteriaItem[]
  drafts: Record<string, any[]>
  draftUpdatedAt?: Record<string, string>
  records: HistoryRecord[]
  notifications?: AppNotification[]
  targetDraft: boolean
  periods: Record<string, Period>
  draftUnits?: Record<
    string,
    {
      unit: string
      subUnit: string
      customUnit: string
      customSubUnit: string
    }
  >
}

const ReportingContext = createContext<{
  data: ReportingData
  setData: Dispatch<SetStateAction<ReportingData>>
  savedDraftUpdatedAt: Record<string, string>
  storageError: string
  nowMs: number
} | null>(null)

const storageKey = "quarterly-reporting-v1"
const REALTIME_STATE_CHANNEL = "sipetri-realtime-sync-v1"

function getRealtimeTabId(): string {
  const holder = globalThis as Record<string, unknown>
  const key = "__sipetriRealtimeTabId"
  if (typeof holder[key] === "string") return holder[key] as string
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `tab-${Math.random().toString(36).slice(2)}`
  holder[key] = id
  return id
}

export const emptyTriwulanSasaran = (id?: string): TriwulanSasaranItem =>
  createEmptyTriwulanSasaran(id)

export const emptyTriwulanProgram = (id?: string): TriwulanProgramItem =>
  createEmptyTriwulanProgram(id)

export const emptyReportRow = (): ReportRow => ({
  strategicGoal: "",
  program: "",
  target: "",
  monthStart: "",
  monthEnd: "",
  stage: "",
  realization: "",
  percentage: "",
  obstacle: "",
  solution: "",
  solutionTime: "",
  notes: "",
  evidence: "",
})

export function collectReportingYears(data: {
  year: string
  availableYears?: string[]
  records: HistoryRecord[]
  periods: Record<string, Period>
}): string[] {
  const years = new Set<string>(["2024", "2025", "2026"])
  if (/^\d{4}$/.test(data.year)) years.add(data.year)
  for (const y of data.availableYears ?? []) {
    if (/^\d{4}$/.test(y)) years.add(y)
  }
  for (const r of data.records) {
    const match = r.period.match(/\b(\d{4})\b/)
    if (match) years.add(match[1])
  }
  for (const key of Object.keys(data.periods)) {
    const match = key.match(/^(\d{4})-/)
    if (match) years.add(match[1])
  }
  return Array.from(years).sort((a, b) => Number(b) - Number(a))
}

export function defaultInitialPeriods(
  year = "2026",
  activeQuarter = "I",
): Record<string, Period> {
  return {
    [`${year}-annual`]: { startDate: "", deadline: "", open: true },
    [`${year}-I`]: { startDate: "", deadline: "", open: activeQuarter === "I" },
    [`${year}-II`]: { startDate: "", deadline: "", open: activeQuarter === "II" },
    [`${year}-III`]: { startDate: "", deadline: "", open: activeQuarter === "III" },
    [`${year}-IV`]: { startDate: "", deadline: "", open: activeQuarter === "IV" },
  }
}

const BASE_REPORTING_YEARS = new Set(["2024", "2025", "2026"])
const DEFAULT_HISTORY_IDS = new Set([
  "LTR-2025-002",
  "SK-2025-001",
  "LTR-2025-001",
  "LTR-2024-004",
])

function parseStoredReportingData(
  raw: string | null,
): { status: "empty" | "invalid" } | { status: "ok"; data: ReportingData } {
  if (!raw) return { status: "empty" }
  try {
    const saved = JSON.parse(raw) as Partial<ReportingData> | null
    if (saved === null) return { status: "empty" }
    if (
      saved &&
      typeof saved.year === "string" &&
      saved.quarter &&
      ["I", "II", "III", "IV"].includes(saved.quarter) &&
      Array.isArray(saved.criteria) &&
      Array.isArray(saved.records) &&
      saved.drafts &&
      typeof saved.targetDraft === "boolean"
    ) {
      const shouldResetYears = !saved.yearsReset2026
      const safeYear =
        shouldResetYears && !BASE_REPORTING_YEARS.has(saved.year)
          ? "2026"
          : saved.year
      const rawPeriods =
        saved.periods && Object.keys(saved.periods).length > 0
          ? saved.periods
          : defaultInitialPeriods(safeYear, saved.quarter)
      const prunedPeriods = shouldResetYears
        ? Object.fromEntries(
            Object.entries(rawPeriods).filter(([key]) => {
              const match = key.match(/^(\d{4})-/)
              return match ? BASE_REPORTING_YEARS.has(match[1]) : false
            }),
          )
        : rawPeriods
      const basePeriods =
        Object.keys(prunedPeriods).length > 0
          ? prunedPeriods
          : defaultInitialPeriods(safeYear, saved.quarter)
      const periods = closeOtherQuarterFlags(
        basePeriods,
        `${safeYear}-${saved.quarter}`,
      )
      const shouldClearDefaults = !saved.defaultHistoryCleared
      const cleanedRecords = shouldClearDefaults
        ? saved.records.filter((record) => !DEFAULT_HISTORY_IDS.has(record.id))
        : saved.records
      const savedNotifications = Array.isArray(saved.notifications)
        ? saved.notifications
        : []
      const notifications = savedNotifications.filter((item) => {
        if (shouldResetYears && item.category === "year_added") {
          const match = item.periodLabel?.match(/\b(\d{4})\b/)
          if (!match || !BASE_REPORTING_YEARS.has(match[1])) return false
        }
        if (shouldClearDefaults) {
          if (item.recordId && DEFAULT_HISTORY_IDS.has(item.recordId)) return false
          if (
            Array.from(DEFAULT_HISTORY_IDS).some((id) =>
              item.id.startsWith(`legacy-staff-${id}-`),
            )
          ) {
            return false
          }
        }
        return true
      })
      const savedAvailableYears = shouldResetYears
        ? ["2026", "2025", "2024"]
        : Array.isArray(saved.availableYears)
          ? saved.availableYears
          : undefined
      const strategicGoals = Array.isArray(saved.strategicGoals)
        ? normalizeStrategicGoals(saved.strategicGoals)
        : structuredClone(DEFAULT_STRATEGIC_GOALS)
      return {
        status: "ok",
        data: {
          ...(saved as ReportingData),
          year: safeYear,
          periods,
          records: cleanedRecords,
          notifications,
          strategicGoals,
          yearsReset2026: true,
          defaultHistoryCleared: true,
          availableYears: collectReportingYears({
            year: safeYear,
            availableYears: savedAvailableYears,
            records: cleanedRecords,
            periods,
          }),
          criteria: [],
          drafts: {},
          targetDraft: false,
        },
      }
    }
    return { status: "invalid" }
  } catch {
    return { status: "invalid" }
  }
}

function readStoredReportingRaw(): string | null {
  try {
    return localStorage.getItem(storageKey)
  } catch {
    return null
  }
}

export function ReportingProvider({
  records,
  children,
}: {
  records: HistoryRecord[]
  children: ReactNode
}) {
  const [initialStored] = useState(() =>
    parseStoredReportingData(readStoredReportingRaw()),
  )
  const [loadError, setLoadError] = useState(
    () => initialStored.status === "invalid",
  )
  const skipNextPersistRef = useRef(false)
  const remoteReadyRef = useRef(false)
  const skipNextRemotePersistRef = useRef(false)
  const lastPersistedRawRef = useRef<string | null>(null)
  const senderTabId = getRealtimeTabId()
  const [nowMs, setNowMs] = useState<number>(() => Date.now())

  const [data, setData] = useState<ReportingData>(() => {
    if (initialStored.status === "ok") {
      return initialStored.data
    }
    const year = "2026"
    return {
      year,
      quarter: "I",
      availableYears: ["2026", "2025", "2024"],
      yearsReset2026: true,
      defaultHistoryCleared: true,
      strategicGoals: structuredClone(DEFAULT_STRATEGIC_GOALS),
      records,
      notifications: [],
      drafts: {},
      targetDraft: false,
      periods: defaultInitialPeriods(year, "I"),
      criteria: [],
    }
  })
  const [storageError, setStorageError] = useState("")
  const [savedDraftUpdatedAt, setSavedDraftUpdatedAt] = useState<
    Record<string, string>
  >({})
  const latestDataRef = useRef(data)
  latestDataRef.current = data
  const remoteVersionRef = useRef<number | null>(null)
  useUnsavedChanges(!!storageError)

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()

    let eventSource: EventSource | null = null
    let pollIntervalId: number | null = null
    let visibilityListenerAttached = false

    const pullLatestRemoteState = async () => {
      try {
        const res = await fetch("/api/state", {
          method: "GET",
          credentials: "include",
          headers: { Accept: "application/json" },
          cache: "no-store",
        })
        if (!res.ok || cancelled) return
        const body = (await res.json()) as {
          ok?: boolean
          hasState?: boolean
          version?: number
          data?: unknown
        }
        if (cancelled || !body?.ok || !body.hasState || !body.data) return
        if (
          typeof body.version === "number" &&
          remoteVersionRef.current !== null &&
          body.version <= remoteVersionRef.current
        ) {
          return
        }
        if (typeof body.version === "number") {
          remoteVersionRef.current = body.version
        }
        const raw = JSON.stringify(body.data)
        const parsed = parseStoredReportingData(raw)
        if (parsed.status === "ok") {
          skipNextRemotePersistRef.current = true
          setLoadError(false)
          setData(parsed.data)
        }
      } catch {
        // Abaikan jika koneksi server terputus sementara.
      }
    }

    const checkRemoteVersionMeta = async () => {
      if (cancelled || document.visibilityState === "hidden") return
      try {
        const res = await fetch("/api/state?meta_only=1", {
          method: "GET",
          credentials: "include",
          headers: { Accept: "application/json" },
          cache: "no-store",
        })
        if (!res.ok || cancelled) return
        const meta = (await res.json()) as {
          ok?: boolean
          hasState?: boolean
          version?: number
        }
        if (!meta?.ok || !meta.hasState || typeof meta.version !== "number") {
          return
        }
        if (
          remoteVersionRef.current === null ||
          meta.version > remoteVersionRef.current
        ) {
          await pullLatestRemoteState()
        }
      } catch {
        // Abaikan gangguan jaringan sementara saat polling ringan.
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void checkRemoteVersionMeta()
      }
    }

    const startLightweightPolling = () => {
      if (cancelled || pollIntervalId !== null) return
      pollIntervalId = window.setInterval(() => {
        void checkRemoteVersionMeta()
      }, 5_000)
      if (!visibilityListenerAttached) {
        visibilityListenerAttached = true
        document.addEventListener("visibilitychange", handleVisibilityChange)
      }
    }

    const connectRealtimeStream = () => {
      if (cancelled) return
      if (typeof EventSource === "undefined") {
        startLightweightPolling()
        return
      }
      if (eventSource) return
      try {
        const es = new EventSource("/api/events", { withCredentials: true })
        eventSource = es
        es.addEventListener("connected", (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data) as {
              mode?: string
              version?: number
            }
            if (
              typeof payload?.version === "number" &&
              remoteVersionRef.current !== null &&
              payload.version > remoteVersionRef.current
            ) {
              void pullLatestRemoteState()
            }
            if (payload?.mode === "serverless-snapshot") {
              es.close()
              eventSource = null
              startLightweightPolling()
            }
          } catch {
            // Biarkan stream berjalan jika payload connected bukan JSON.
          }
        })
        es.addEventListener("state.updated", (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data) as {
              version?: number
            }
            if (
              typeof payload?.version === "number" &&
              remoteVersionRef.current !== null &&
              payload.version <= remoteVersionRef.current
            ) {
              return
            }
          } catch {
            // Tetap tarik state terbaru jika payload tidak bisa di-parse.
          }
          void pullLatestRemoteState()
        })
        es.onerror = () => {
          if (cancelled) es.close()
        }
      } catch {
        eventSource = null
        startLightweightPolling()
      }
    }

    fetch("/api/state", {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return
        const body = (await res.json()) as {
          ok?: boolean
          hasState?: boolean
          version?: number
          data?: unknown
        }
        if (cancelled || !body?.ok) return
        if (typeof body.version === "number") {
          remoteVersionRef.current = body.version
        }

        if (body.hasState && body.data) {
          const raw = JSON.stringify(body.data)
          const parsed = parseStoredReportingData(raw)
          if (parsed.status === "ok") {
            remoteReadyRef.current = true
            skipNextRemotePersistRef.current = true
            setLoadError(false)
            setData(parsed.data)
          }
        } else {
          remoteReadyRef.current = true
          const putRes = await fetch("/api/state", {
            method: "PUT",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              data: latestDataRef.current,
              baseVersion: remoteVersionRef.current,
            }),
            signal: controller.signal,
          }).catch(() => null)
          if (putRes?.ok) {
            const putBody = (await putRes.json().catch(() => null)) as {
              version?: number
            } | null
            if (typeof putBody?.version === "number") {
              remoteVersionRef.current = putBody.version
            }
          }
        }
        connectRealtimeStream()
      })
      .catch(() => {
        // Fallback to localStorage when backend API is offline.
      })

    return () => {
      cancelled = true
      controller.abort()
      eventSource?.close()
      if (pollIntervalId !== null) {
        window.clearInterval(pollIntervalId)
      }
      if (visibilityListenerAttached) {
        document.removeEventListener("visibilitychange", handleVisibilityChange)
      }
    }
  }, [])

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNowMs(Date.now())
    }, 15_000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    const applyExternalRaw = (raw: string | null) => {
      if (!raw || raw === lastPersistedRawRef.current) return
      const parsed = parseStoredReportingData(raw)
      if (parsed.status === "ok") {
        lastPersistedRawRef.current = raw
        skipNextPersistRef.current = true
        skipNextRemotePersistRef.current = true
        setLoadError(false)
        setData(parsed.data)
      }
    }
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== storageKey) return
      applyExternalRaw(event.newValue)
    }
    window.addEventListener("storage", handleStorage)

    let stateChannel: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== "undefined") {
      try {
        stateChannel = new BroadcastChannel(REALTIME_STATE_CHANNEL)
        stateChannel.addEventListener("message", (event) => {
          const payload = event.data as
            | { senderTabId?: string; raw?: string }
            | undefined
          if (!payload || payload.senderTabId === senderTabId) return
          if (typeof payload.raw === "string") {
            applyExternalRaw(payload.raw)
          } else {
            try {
              applyExternalRaw(localStorage.getItem(storageKey))
            } catch {
              // Ignore restricted storage read.
            }
          }
        })
      } catch {
        stateChannel = null
      }
    }

    const unsubscribeTransport = localNotificationTransport.subscribe(() => {
      try {
        applyExternalRaw(localStorage.getItem(storageKey))
      } catch {
        // Ignore restricted storage read.
      }
    })
    return () => {
      window.removeEventListener("storage", handleStorage)
      stateChannel?.close()
      unsubscribeTransport()
    }
  }, [senderTabId])

  useEffect(() => {
    if (loadError) {
      setStorageError(
        "Data tersimpan tidak dapat dibaca. Data lama tidak ditimpa; pulihkan cadangan browser sebelum menyimpan perubahan.",
      )
      return
    }
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false
      setSavedDraftUpdatedAt(data.draftUpdatedAt ?? {})
      setStorageError("")
      return
    }
    try {
      const serialized = JSON.stringify(data)
      localStorage.setItem(storageKey, serialized)
      lastPersistedRawRef.current = serialized
      setSavedDraftUpdatedAt(data.draftUpdatedAt ?? {})
      setStorageError("")

      if (typeof BroadcastChannel !== "undefined") {
        try {
          const ch = new BroadcastChannel(REALTIME_STATE_CHANNEL)
          ch.postMessage({ senderTabId, raw: serialized })
          ch.close()
        } catch {
          // Ignore BroadcastChannel restrictions.
        }
      }
    } catch {
      setStorageError(
        "Penyimpanan browser gagal. Data sesi belum tersimpan; kosongkan ruang penyimpanan sebelum menutup halaman.",
      )
    }
  }, [data, loadError, senderTabId])

  useEffect(() => {
    if (loadError || !remoteReadyRef.current) return
    if (skipNextRemotePersistRef.current) {
      skipNextRemotePersistRef.current = false
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      fetch("/api/state", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          data,
          baseVersion: remoteVersionRef.current,
        }),
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) return
          const body = (await res.json().catch(() => null)) as {
            ok?: boolean
            version?: number
            merged?: boolean
            data?: unknown
          } | null
          if (!body?.ok) return
          if (typeof body.version === "number") {
            remoteVersionRef.current = body.version
          }
          if (body.merged && body.data) {
            const parsed = parseStoredReportingData(JSON.stringify(body.data))
            if (parsed.status === "ok") {
              skipNextRemotePersistRef.current = true
              setData(parsed.data)
            }
          }
        })
        .catch(() => {})
    }, 350)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [data, loadError])

  return (
    <ReportingContext.Provider
      value={{ data, setData, savedDraftUpdatedAt, storageError, nowMs }}
    >
      {storageError && <div role="alert">{storageError}</div>}
      {children}
    </ReportingContext.Provider>
  )
}

export function useReporting() {
  const context = useContext(ReportingContext)
  if (!context) throw new Error("ReportingProvider is required")
  return context
}

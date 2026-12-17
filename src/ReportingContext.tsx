import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react"
import type { Dispatch, ReactNode, SetStateAction } from "react"
import { useAuth } from "./AuthContext"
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
  deletedRecordIds?: Record<string, string>
  deletedGoalIds?: Record<string, string>
  deletedYears?: string[]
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

export type StateAuditHint = {
  action: string
  entityType: string
  entityId?: string
  summary: string
  details?: Record<string, unknown>
}

export type SaveStateResult = {
  ok: boolean
  error?: string
  version?: number
}

export type SyncStatus = "idle" | "saving" | "saved" | "error"

export type DbHealthStatus = {
  status: "healthy" | "degraded" | "checking"
  latencyMs?: number
  code?: string
  message?: string
  checkedAt?: string
}

const ReportingContext = createContext<{
  data: ReportingData
  setData: Dispatch<SetStateAction<ReportingData>>
  saveStateNow: (
    nextOrUpdater: SetStateAction<ReportingData>,
    audit?: StateAuditHint,
  ) => Promise<SaveStateResult>
  flushPendingSave: () => Promise<SaveStateResult>
  refreshFromServer: () => Promise<void>
  retrySync: () => Promise<void>
  syncStatus: SyncStatus
  syncError: string
  serverConnected: boolean
  dbHealth: DbHealthStatus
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
  deletedYears?: string[]
}): string[] {
  const deleted = new Set<string>(
    (data.deletedYears ?? []).filter((y) => y !== data.year),
  )
  const years = new Set<string>(
    ["2024", "2025", "2026"].filter((y) => !deleted.has(y)),
  )
  if (/^\d{4}$/.test(data.year)) years.add(data.year)
  for (const y of data.availableYears ?? []) {
    if (/^\d{4}$/.test(y) && !deleted.has(y)) years.add(y)
  }
  for (const r of data.records) {
    const match = r.period.match(/\b(\d{4})\b/)
    if (match && !deleted.has(match[1])) years.add(match[1])
  }
  for (const key of Object.keys(data.periods)) {
    const match = key.match(/^(\d{4})-/)
    if (match && !deleted.has(match[1])) years.add(match[1])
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
  const { session } = useAuth()
  const [initialStored] = useState(() =>
    parseStoredReportingData(readStoredReportingRaw()),
  )
  const [loadError, setLoadError] = useState(
    () => initialStored.status === "invalid",
  )
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("idle")
  const [syncError, setSyncError] = useState("")
  const [serverConnected, setServerConnected] = useState(false)
  const [dbHealth, setDbHealth] = useState<DbHealthStatus>({ status: "checking" })
  const skipNextPersistRef = useRef(false)
  const remoteReadyRef = useRef(false)
  const serverOutageRef = useRef(false)
  const skipNextRemotePersistRef = useRef(false)
  const lastPersistedRawRef = useRef<string | null>(null)
  const lastRemoteSerializedRef = useRef<string | null>(null)
  const pendingSaveChainRef = useRef<Promise<SaveStateResult>>(
    Promise.resolve({ ok: true }),
  )
  const pendingDebouncedTimerRef = useRef<number | null>(null)
  const hasUnsyncedChangesRef = useRef(false)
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
  useUnsavedChanges(Boolean(storageError || syncError))

  const pushStateToServer = useCallback(
    async (
      stateToPersist: ReportingData,
      audit?: StateAuditHint,
    ): Promise<SaveStateResult> => {
      if (typeof fetch !== "function") {
        return { ok: true }
      }
      if (!remoteReadyRef.current && !serverOutageRef.current) {
        return { ok: true }
      }
      const runRequest = async (): Promise<SaveStateResult> => {
        setSyncStatus("saving")
        let lastErrorMsg =
          "Koneksi ke server terputus saat menyimpan perubahan. Klik Coba Simpan Ulang."
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const controller = new AbortController()
          const timeoutId = window.setTimeout(() => controller.abort(), 28_000)
          try {
            const res = await fetch("/api/state", {
              method: "PUT",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                data: stateToPersist,
                baseVersion: remoteVersionRef.current,
                ...(audit ? { audit } : {}),
              }),
              signal: controller.signal,
            })
            window.clearTimeout(timeoutId)

            const body = (await res.json().catch(() => null)) as {
              ok?: boolean
              version?: number
              merged?: boolean
              data?: unknown
              code?: string
              error?: string
              detail?: string
            } | null

            if (!res.ok || !body?.ok) {
              const isQuota = body?.code === "DB_QUOTA_EXCEEDED"
              const isRetryable = res.status === 503 && !isQuota && attempt === 0
              lastErrorMsg =
                res.status === 401
                  ? body?.error ||
                    "Sesi login server berakhir. Masuk kembali agar perubahan tersimpan ke database."
                  : body?.error ||
                    body?.detail ||
                    `Gagal menyimpan ke server (HTTP ${res.status}).`
              if (res.status >= 500) {
                serverOutageRef.current = true
                setServerConnected(false)
                setDbHealth({
                  status: "degraded",
                  code: body?.code || "DB_UNAVAILABLE",
                  message: lastErrorMsg,
                  checkedAt: new Date().toISOString(),
                })
              }
              if (isRetryable) {
                await new Promise((r) => window.setTimeout(r, 650))
                continue
              }
              hasUnsyncedChangesRef.current = true
              setSyncStatus("error")
              setSyncError(lastErrorMsg)
              return { ok: false, error: lastErrorMsg }
            }

            if (typeof body.version === "number") {
              remoteVersionRef.current = body.version
            }
            if (body.merged && body.data) {
              const parsed = parseStoredReportingData(JSON.stringify(body.data))
              if (parsed.status === "ok") {
                skipNextRemotePersistRef.current = true
                latestDataRef.current = parsed.data
                lastRemoteSerializedRef.current = JSON.stringify(parsed.data)
                setData(parsed.data)
              }
            } else {
              lastRemoteSerializedRef.current = JSON.stringify(stateToPersist)
            }
            remoteReadyRef.current = true
            serverOutageRef.current = false
            hasUnsyncedChangesRef.current = false
            setServerConnected(true)
            setDbHealth({
              status: "healthy",
              checkedAt: new Date().toISOString(),
            })
            setSyncStatus("saved")
            setSyncError("")
            return { ok: true, version: body.version }
          } catch (err: unknown) {
            window.clearTimeout(timeoutId)
            const isAbort = err instanceof Error && err.name === "AbortError"
            lastErrorMsg = isAbort
              ? "Gagal menyimpan data: koneksi ke server melebihi batas waktu (28 detik). Klik Coba Simpan Ulang."
              : "Koneksi ke server terputus saat menyimpan perubahan. Perubahan disimpan sementara di browser; klik Coba Simpan Ulang."
            if (!isAbort && attempt === 0) {
              await new Promise((r) => window.setTimeout(r, 650))
              continue
            }
            serverOutageRef.current = true
            hasUnsyncedChangesRef.current = true
            setServerConnected(false)
            setDbHealth({
              status: "degraded",
              code: isAbort ? "DB_TIMEOUT" : "NETWORK_ERROR",
              message: lastErrorMsg,
              checkedAt: new Date().toISOString(),
            })
            setSyncStatus("error")
            setSyncError(lastErrorMsg)
            return { ok: false, error: lastErrorMsg }
          }
        }
        return { ok: false, error: lastErrorMsg }
      }

      const chained = pendingSaveChainRef.current.then(runRequest, runRequest)
      pendingSaveChainRef.current = chained
      return chained
    },
    [],
  )

  const saveStateNow = useCallback(
    async (
      nextOrUpdater: SetStateAction<ReportingData>,
      audit?: StateAuditHint,
    ): Promise<SaveStateResult> => {
      if (pendingDebouncedTimerRef.current !== null) {
        window.clearTimeout(pendingDebouncedTimerRef.current)
        pendingDebouncedTimerRef.current = null
      }
      const previous = latestDataRef.current
      const nextState =
        typeof nextOrUpdater === "function"
          ? (nextOrUpdater as (prev: ReportingData) => ReportingData)(previous)
          : nextOrUpdater

      // Apply to local state & cache immediately, skip duplicate debounced effect
      latestDataRef.current = nextState
      skipNextRemotePersistRef.current = true
      setData(nextState)
      try {
        const serialized = JSON.stringify(nextState)
        localStorage.setItem(storageKey, serialized)
        lastPersistedRawRef.current = serialized
      } catch {
        // Ignore restricted browser storage when server is active.
      }

      const result = await pushStateToServer(nextState, audit)
      if (!result.ok && remoteReadyRef.current) {
        // Keep UI truthful when validation rejects (e.g. HTTP 400 invalid % or deleted master goal)
        // by preserving visible error state and letting user fix or retry.
      }
      return result
    },
    [pushStateToServer],
  )

  const flushPendingSave = useCallback(async (): Promise<SaveStateResult> => {
    if (pendingDebouncedTimerRef.current !== null) {
      window.clearTimeout(pendingDebouncedTimerRef.current)
      pendingDebouncedTimerRef.current = null
      return pushStateToServer(latestDataRef.current)
    }
    if (hasUnsyncedChangesRef.current) {
      return pushStateToServer(latestDataRef.current)
    }
    return pendingSaveChainRef.current
  }, [pushStateToServer])

  const refreshFromServer = useCallback(async () => {
    if (typeof fetch !== "function") return
    try {
      const res = await fetch("/api/state", {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
        cache: "no-store",
      })
      if (!res.ok) {
        if (res.status >= 500) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: string
            code?: string
          } | null
          const errMsg =
            errBody?.error ||
            "Database server sedang mengalami gangguan. Coba muat ulang beberapa saat lagi."
          serverOutageRef.current = true
          setServerConnected(false)
          setSyncStatus("error")
          setSyncError(errMsg)
          setDbHealth({
            status: "degraded",
            code: errBody?.code || "DB_UNAVAILABLE",
            message: errMsg,
            checkedAt: new Date().toISOString(),
          })
        }
        return
      }
      const body = (await res.json()) as {
        ok?: boolean
        hasState?: boolean
        version?: number
        data?: unknown
      }
      if (!body?.ok) return
      remoteReadyRef.current = true
      serverOutageRef.current = false
      setServerConnected(true)
      setDbHealth({ status: "healthy", checkedAt: new Date().toISOString() })
      if (!hasUnsyncedChangesRef.current) {
        setSyncError("")
        setSyncStatus("saved")
      }
      if (typeof body.version === "number") {
        remoteVersionRef.current = body.version
      }
      if (body.hasState && body.data) {
        const raw = JSON.stringify(body.data)
        const parsed = parseStoredReportingData(raw)
        if (parsed.status === "ok") {
          skipNextRemotePersistRef.current = true
          latestDataRef.current = parsed.data
          lastRemoteSerializedRef.current = JSON.stringify(parsed.data)
          setLoadError(false)
          setData(parsed.data)
        }
      }
    } catch {
      serverOutageRef.current = true
      setServerConnected(false)
    }
  }, [])

  const retrySync = useCallback(async () => {
    if (hasUnsyncedChangesRef.current || remoteReadyRef.current) {
      await pushStateToServer(latestDataRef.current)
      return
    }
    await refreshFromServer()
  }, [pushStateToServer, refreshFromServer])

  const sessionUserId = session?.userId ?? null

  useEffect(() => {
    if (!sessionUserId) {
      remoteReadyRef.current = false
      return
    }

    let cancelled = false
    const controller = new AbortController()
    setSyncError("")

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
          latestDataRef.current = parsed.data
          lastRemoteSerializedRef.current = JSON.stringify(parsed.data)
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
        if (document.visibilityState !== "visible") return
        void checkRemoteVersionMeta()
      }, 30_000)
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
        if (!res.ok) {
          if (!cancelled && res.status >= 500) {
            const errBody = (await res.json().catch(() => null)) as {
              error?: string
              code?: string
            } | null
            const errMsg =
              errBody?.error ||
              "Layanan database PostgreSQL sedang tidak dapat dijangkau. Data lokal aman sementara; klik Coba Simpan Ulang saat server pulih."
            serverOutageRef.current = true
            setServerConnected(false)
            setSyncStatus("error")
            setSyncError(errMsg)
            setDbHealth({
              status: "degraded",
              code: errBody?.code || "DB_UNAVAILABLE",
              message: errMsg,
              checkedAt: new Date().toISOString(),
            })
            startLightweightPolling()
          }
          return
        }
        const body = (await res.json()) as {
          ok?: boolean
          hasState?: boolean
          version?: number
          data?: unknown
        }
        if (cancelled || !body?.ok) return
        serverOutageRef.current = false
        setDbHealth({ status: "healthy", checkedAt: new Date().toISOString() })
        if (typeof body.version === "number") {
          remoteVersionRef.current = body.version
        }

        if (body.hasState && body.data) {
          const raw = JSON.stringify(body.data)
          const parsed = parseStoredReportingData(raw)
          if (parsed.status === "ok") {
            remoteReadyRef.current = true
            setServerConnected(true)
            skipNextRemotePersistRef.current = true
            latestDataRef.current = parsed.data
            lastRemoteSerializedRef.current = JSON.stringify(parsed.data)
            setLoadError(false)
            setData(parsed.data)
          }
        } else {
          remoteReadyRef.current = true
          setServerConnected(true)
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
            lastRemoteSerializedRef.current = JSON.stringify(
              latestDataRef.current,
            )
          }
        }
        connectRealtimeStream()
      })
      .catch(() => {
        if (!cancelled) {
          const isLocalDevHost =
            typeof window !== "undefined" &&
            (window.location.hostname === "localhost" ||
              window.location.hostname === "127.0.0.1")
          if (!isLocalDevHost) {
            serverOutageRef.current = true
            setServerConnected(false)
            setSyncStatus("error")
            setSyncError(
              "Tidak dapat terhubung ke server database. Perubahan disimpan sementara di browser; klik Coba Simpan Ulang.",
            )
            setDbHealth({
              status: "degraded",
              code: "NETWORK_ERROR",
              checkedAt: new Date().toISOString(),
            })
            startLightweightPolling()
          }
        }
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
  }, [sessionUserId])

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
    if (loadError || !remoteReadyRef.current || !session) return
    if (skipNextRemotePersistRef.current) {
      skipNextRemotePersistRef.current = false
      return
    }
    const serialized = JSON.stringify(data)
    if (serialized === lastRemoteSerializedRef.current) {
      return
    }
    hasUnsyncedChangesRef.current = true
    if (pendingDebouncedTimerRef.current !== null) {
      window.clearTimeout(pendingDebouncedTimerRef.current)
    }
    pendingDebouncedTimerRef.current = window.setTimeout(() => {
      pendingDebouncedTimerRef.current = null
      void pushStateToServer(latestDataRef.current)
    }, 1_200)

    return () => {
      if (pendingDebouncedTimerRef.current !== null) {
        window.clearTimeout(pendingDebouncedTimerRef.current)
        pendingDebouncedTimerRef.current = null
      }
    }
  }, [data, loadError, session, pushStateToServer])

  return (
    <ReportingContext.Provider
      value={{
        data,
        setData,
        saveStateNow,
        flushPendingSave,
        refreshFromServer,
        retrySync,
        syncStatus,
        syncError,
        serverConnected,
        dbHealth,
        savedDraftUpdatedAt,
        storageError,
        nowMs,
      }}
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

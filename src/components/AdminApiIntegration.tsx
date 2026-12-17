import { useCallback, useEffect, useMemo, useState } from "react"
import { collectReportingYears, useReporting } from "../ReportingContext"
import type { NotifyFn } from "../types"
import {
  buildIntegrationEndpointUrls,
  buildIntegrationSnippets,
  buildLocalSasaranKinerjaPayload,
  buildLocalStrategicGoalsPayload,
  DEFAULT_RISK_INTEGRATION_SETTINGS,
  normalizeAllowedOrigins,
  validateWebhookUrl,
  type RiskIntegrationScope,
  type RiskIntegrationSettings,
  type RiskWebhookDeliveryLog,
} from "../utils/riskIntegration"
import { Icon } from "./Icon"

type BackendStatus = "checking" | "online" | "auth_required" | "offline"

type BackendMetrics = {
  version: number
  updatedAt: string | null
  strategicGoalsTotal: number
  strategicGoalsActive: number
  sasaranKinerjaTotal: number
  sasaranKinerjaApproved: number
  activeSseClients: number
  activeAppClients: number
  rateLimitPerMin: number
}

type PreviewDataset = "snapshot" | "strategic-goals" | "sasaran-kinerja"
type SnippetLang = "curl" | "javascript" | "php" | "python"

const LOCAL_SETTINGS_KEY = "sipetri-risk-api-settings-preview-v1"

function readLocalSettings(): RiskIntegrationSettings {
  try {
    const raw = localStorage.getItem(LOCAL_SETTINGS_KEY)
    if (!raw) return DEFAULT_RISK_INTEGRATION_SETTINGS
    const parsed = JSON.parse(raw) as Partial<RiskIntegrationSettings>
    return {
      ...DEFAULT_RISK_INTEGRATION_SETTINGS,
      ...parsed,
    }
  } catch {
    return DEFAULT_RISK_INTEGRATION_SETTINGS
  }
}

function formatDateTimeId(iso: string | null | undefined): string {
  if (!iso) return "Belum ada"
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

export function AdminApiIntegration({ notify }: { notify: NotifyFn }) {
  const { data } = useReporting()
  const years = useMemo(() => collectReportingYears(data), [data])

  const [backendStatus, setBackendStatus] = useState<BackendStatus>("checking")
  const [settings, setSettings] = useState<RiskIntegrationSettings>(() =>
    readLocalSettings(),
  )
  const [metrics, setMetrics] = useState<BackendMetrics | null>(null)
  const [deliveries, setDeliveries] = useState<RiskWebhookDeliveryLog[]>([])

  // Editable form fields
  const [enabled, setEnabled] = useState(settings.enabled)
  const [exposeGoals, setExposeGoals] = useState(settings.exposeStrategicGoals)
  const [exposeTargets, setExposeTargets] = useState(
    settings.exposeSasaranKinerja,
  )
  const [scope, setScope] = useState<RiskIntegrationScope>(
    settings.sasaranKinerjaScope,
  )
  const [activeGoalsOnly, setActiveGoalsOnly] = useState(
    settings.activeGoalsOnly,
  )
  const [requireApiKey, setRequireApiKey] = useState(settings.requireApiKey)
  const [webhookEnabled, setWebhookEnabled] = useState(settings.webhookEnabled)
  const [webhookUrl, setWebhookUrl] = useState(settings.webhookUrl)
  const [originsText, setOriginsText] = useState(
    settings.allowedOrigins.join("\n"),
  )
  const [publicBaseUrl, setPublicBaseUrl] = useState(() =>
    typeof window !== "undefined" ? window.location.origin : "https://sipetri.itpln.ac.id",
  )

  const [revealedApiKey, setRevealedApiKey] = useState("")
  const [revealedWebhookSecret, setRevealedWebhookSecret] = useState("")
  const [saveFeedback, setSaveFeedback] = useState("")
  const [saving, setSaving] = useState(false)
  const [rotatingKey, setRotatingKey] = useState(false)
  const [rotatingSecret, setRotatingSecret] = useState(false)
  const [testingWebhook, setTestingWebhook] = useState(false)

  const [previewTab, setPreviewTab] = useState<PreviewDataset>("snapshot")
  const [previewYear, setPreviewYear] = useState<string>(data.year)
  const [livePreviewJson, setLivePreviewJson] = useState<string>("")
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [snippetLang, setSnippetLang] = useState<SnippetLang>("curl")

  const syncFormFromSettings = useCallback((next: RiskIntegrationSettings) => {
    setSettings(next)
    setEnabled(next.enabled)
    setExposeGoals(next.exposeStrategicGoals)
    setExposeTargets(next.exposeSasaranKinerja)
    setScope(next.sasaranKinerjaScope)
    setActiveGoalsOnly(next.activeGoalsOnly)
    setRequireApiKey(next.requireApiKey)
    setWebhookEnabled(next.webhookEnabled)
    setWebhookUrl(next.webhookUrl)
    setOriginsText(next.allowedOrigins.join("\n"))
  }, [])

  const fetchServerStatus = useCallback(async () => {
    setBackendStatus("checking")
    try {
      const res = await fetch("/api/admin/integration/settings", {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
        cache: "no-store",
      })
      if (res.status === 401 || res.status === 403) {
        setBackendStatus("auth_required")
        return
      }
      if (!res.ok) {
        setBackendStatus("offline")
        return
      }
      const body = (await res.json()) as {
        ok?: boolean
        settings?: RiskIntegrationSettings
        metrics?: BackendMetrics
        webhookDeliveries?: RiskWebhookDeliveryLog[]
      }
      if (!body?.ok || !body.settings) {
        setBackendStatus("offline")
        return
      }
      setBackendStatus("online")
      syncFormFromSettings(body.settings)
      setMetrics(body.metrics ?? null)
      setDeliveries(body.webhookDeliveries ?? [])
    } catch {
      setBackendStatus("offline")
    }
  }, [syncFormFromSettings])

  useEffect(() => {
    void fetchServerStatus()
  }, [fetchServerStatus])

  // Local mirror statistics (used when offline or while loading)
  const localStats = useMemo(() => {
    const goalsAll = data.strategicGoals ?? []
    const goalsActive = goalsAll.filter((g) => g.active !== false)
    const targetsApproved = buildLocalSasaranKinerjaPayload(
      data.records,
      goalsAll,
      { scope: "approved_only", fallbackYear: data.year },
    )
    const targetsNonDraft = buildLocalSasaranKinerjaPayload(
      data.records,
      goalsAll,
      { scope: "non_draft", fallbackYear: data.year },
    )
    return {
      strategicGoalsTotal: goalsAll.length,
      strategicGoalsActive: goalsActive.length,
      sasaranKinerjaApproved: targetsApproved.length,
      sasaranKinerjaTotal: targetsNonDraft.length,
    }
  }, [data.records, data.strategicGoals, data.year])

  const effectiveMetrics = metrics ?? {
    version: 0,
    updatedAt: null,
    ...localStats,
    activeSseClients: 0,
    activeAppClients: 0,
    rateLimitPerMin: 120,
  }

  const localPreviewPayload = useMemo(() => {
    const goalsList = buildLocalStrategicGoalsPayload(
      data.strategicGoals ?? [],
      activeGoalsOnly,
    )
    const targetsList = buildLocalSasaranKinerjaPayload(
      data.records,
      data.strategicGoals ?? [],
      {
        year: previewYear || undefined,
        scope,
        fallbackYear: data.year,
      },
    )
    const updatedAt = effectiveMetrics.updatedAt || new Date().toISOString()

    if (previewTab === "strategic-goals") {
      return {
        ok: true,
        source: "SIPETRI ITPLN",
        dataset: "sasaran_strategis",
        version: effectiveMetrics.version,
        updatedAt,
        total: exposeGoals ? goalsList.length : 0,
        data: exposeGoals ? goalsList : [],
      }
    }
    if (previewTab === "sasaran-kinerja") {
      return {
        ok: true,
        source: "SIPETRI ITPLN",
        dataset: "sasaran_kinerja",
        policy: scope,
        version: effectiveMetrics.version,
        updatedAt,
        filters: {
          year: previewYear || "all",
          status: scope === "approved_only" ? "Sudah Dilaporkan" : "non-draft",
        },
        total: exposeTargets ? targetsList.length : 0,
        data: exposeTargets ? targetsList : [],
      }
    }
    return {
      ok: true,
      source: "SIPETRI ITPLN",
      version: effectiveMetrics.version,
      updatedAt,
      filters: { year: previewYear || "all" },
      datasets: {
        ...(exposeGoals
          ? {
              sasaranStrategis: {
                total: goalsList.length,
                data: goalsList,
              },
            }
          : {}),
        ...(exposeTargets
          ? {
              sasaranKinerja: {
                policy: scope,
                total: targetsList.length,
                data: targetsList,
              },
            }
          : {}),
      },
    }
  }, [
    data.strategicGoals,
    data.records,
    data.year,
    activeGoalsOnly,
    previewYear,
    scope,
    previewTab,
    exposeGoals,
    exposeTargets,
    effectiveMetrics.version,
    effectiveMetrics.updatedAt,
  ])

  const loadLivePreview = useCallback(async () => {
    if (backendStatus !== "online") {
      setLivePreviewJson("")
      return
    }
    setLoadingPreview(true)
    try {
      const qs = new URLSearchParams({ dataset: previewTab })
      if (previewYear) qs.set("year", previewYear)
      const res = await fetch(`/api/admin/integration/preview?${qs.toString()}`, {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
        cache: "no-store",
      })
      if (!res.ok) {
        setLivePreviewJson("")
        return
      }
      const json = await res.json()
      setLivePreviewJson(JSON.stringify(json, null, 2))
    } catch {
      setLivePreviewJson("")
    } finally {
      setLoadingPreview(false)
    }
  }, [backendStatus, previewTab, previewYear])

  useEffect(() => {
    void loadLivePreview()
  }, [loadLivePreview])

  const displayedJson =
    backendStatus === "online" && livePreviewJson
      ? livePreviewJson
      : JSON.stringify(localPreviewPayload, null, 2)

  const endpoints = useMemo(
    () => buildIntegrationEndpointUrls(publicBaseUrl),
    [publicBaseUrl],
  )
  const snippets = useMemo(
    () =>
      buildIntegrationSnippets(
        publicBaseUrl,
        revealedApiKey ||
          (settings.apiKeyPrefix
            ? `${settings.apiKeyPrefix}GANTI_KEY_LENGKAP`
            : "ISI_API_KEY_DARI_ADMIN_SIPETRI"),
        previewYear || data.year,
      ),
    [publicBaseUrl, revealedApiKey, settings.apiKeyPrefix, previewYear, data.year],
  )

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      notify(`${label} berhasil disalin ke clipboard.`)
    } catch {
      notify(`Gagal menyalin ${label}. Salin secara manual dari kotak teks.`, "error")
    }
  }

  const handleSaveSettings = async () => {
    const urlValidation = validateWebhookUrl(webhookUrl)
    if (!urlValidation.ok) {
      notify(urlValidation.error || "URL webhook tidak valid.", "error")
      return
    }
    if (webhookEnabled && !urlValidation.normalized) {
      notify(
        "Isi URL webhook Manajemen Risiko terlebih dahulu sebelum mengaktifkan Webhook Push.",
        "error",
      )
      return
    }

    const patch = {
      enabled,
      exposeStrategicGoals: exposeGoals,
      exposeSasaranKinerja: exposeTargets,
      sasaranKinerjaScope: scope,
      activeGoalsOnly,
      requireApiKey,
      webhookEnabled,
      webhookUrl: urlValidation.normalized,
      allowedOrigins: normalizeAllowedOrigins(originsText),
    }

    if (backendStatus !== "online") {
      const nextLocal: RiskIntegrationSettings = {
        ...settings,
        ...patch,
        updatedAt: new Date().toISOString(),
        updatedBy: "Admin (Pratinjau Lokal)",
      }
      try {
        localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(nextLocal))
      } catch {
        // Abaikan jika penyimpanan lokal dibatasi.
      }
      syncFormFromSettings(nextLocal)
      setSaveFeedback("Tersimpan di pratinjau lokal")
      notify(
        "Pengaturan disimpan pada pratinjau lokal. Jalankan server PostgreSQL (npm run dev:full) agar tersimpan permanen di database BPTI.",
        "info",
      )
      return
    }

    setSaving(true)
    setSaveFeedback("")
    try {
      const res = await fetch("/api/admin/integration/settings", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        settings?: RiskIntegrationSettings
        error?: string
      } | null
      if (!res.ok || !body?.ok || !body.settings) {
        notify(
          body?.error || "Gagal menyimpan pengaturan API Integrasi.",
          "error",
        )
        return
      }
      syncFormFromSettings(body.settings)
      setSaveFeedback("Tersimpan ke PostgreSQL")
      notify(
        "Pengaturan API Integrasi Manajemen Risiko berhasil disimpan ke PostgreSQL.",
      )
      void loadLivePreview()
    } catch {
      notify("Gagal menghubungi server API SIPETRI.", "error")
    } finally {
      setSaving(false)
    }
  }

  const handleRotateApiKey = async () => {
    if (backendStatus !== "online") {
      notify(
        "Pembuatan API Key produksi memerlukan server backend PostgreSQL aktif (npm run dev:full) dengan sesi login Admin.",
        "error",
      )
      return
    }
    setRotatingKey(true)
    try {
      const res = await fetch("/api/admin/integration/rotate-key", {
        method: "POST",
        credentials: "include",
      })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        apiKey?: string
        settings?: RiskIntegrationSettings
        error?: string
      } | null
      if (!res.ok || !body?.ok || !body.apiKey || !body.settings) {
        notify(body?.error || "Gagal membuat API Key baru.", "error")
        return
      }
      setRevealedApiKey(body.apiKey)
      syncFormFromSettings(body.settings)
      notify(
        "API Key baru berhasil dibuat. Segera salin dan serahkan ke tim BPTI / Manajemen Risiko.",
      )
    } catch {
      notify("Gagal menghubungi server untuk merotasi API Key.", "error")
    } finally {
      setRotatingKey(false)
    }
  }

  const handleRotateWebhookSecret = async () => {
    if (backendStatus !== "online") {
      notify(
        "Pembuatan Secret HMAC Webhook memerlukan server backend PostgreSQL aktif.",
        "error",
      )
      return
    }
    setRotatingSecret(true)
    try {
      const res = await fetch("/api/admin/integration/rotate-webhook-secret", {
        method: "POST",
        credentials: "include",
      })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        webhookSecret?: string
        settings?: RiskIntegrationSettings
        error?: string
      } | null
      if (!res.ok || !body?.ok || !body.webhookSecret || !body.settings) {
        notify(body?.error || "Gagal membuat Secret HMAC Webhook.", "error")
        return
      }
      setRevealedWebhookSecret(body.webhookSecret)
      syncFormFromSettings(body.settings)
      notify("Secret HMAC Webhook baru berhasil dibuat. Salin sebelum ditutup.")
    } catch {
      notify("Gagal menghubungi server untuk merotasi Secret Webhook.", "error")
    } finally {
      setRotatingSecret(false)
    }
  }

  const handleTestWebhook = async () => {
    if (backendStatus !== "online") {
      notify(
        "Uji kirim Webhook memerlukan server backend PostgreSQL aktif.",
        "error",
      )
      return
    }
    if (!webhookUrl.trim()) {
      notify("Isi dan simpan URL webhook terlebih dahulu.", "error")
      return
    }
    setTestingWebhook(true)
    try {
      const res = await fetch("/api/admin/integration/test-webhook", {
        method: "POST",
        credentials: "include",
      })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        delivery?: RiskWebhookDeliveryLog
        webhookDeliveries?: RiskWebhookDeliveryLog[]
        error?: string
      } | null
      if (body?.webhookDeliveries) {
        setDeliveries(body.webhookDeliveries)
      }
      if (body?.ok && body.delivery) {
        notify(
          `Uji Webhook berhasil diterima (HTTP ${body.delivery.statusCode}, ${body.delivery.durationMs} ms).`,
        )
      } else {
        notify(
          body?.delivery?.errorMessage ||
            body?.error ||
            "Pengiriman uji Webhook gagal.",
          "error",
        )
      }
    } catch {
      notify("Gagal menjalankan uji kirim Webhook.", "error")
    } finally {
      setTestingWebhook(false)
    }
  }

  const handleDownloadBptiGuide = () => {
    const cleanBase = publicBaseUrl.trim().replace(/\/+$/, "")
    const markdown = [
      "# Panduan Integrasi API SIPETRI -> Manajemen Risiko (BPTI ITPLN)",
      "",
      `- Base URL Publik: \`${cleanBase}\``,
      `- Dataset Terbuka: ${exposeGoals ? "Sasaran Strategis (Aktif)" : "Sasaran Strategis (Nonaktif)"}, ${exposeTargets ? `Sasaran Kinerja (${scope === "approved_only" ? "Hanya Sudah Dilaporkan" : "Semua Non-Draf"})` : "Sasaran Kinerja (Nonaktif)"}`,
      `- Autentikasi Wajib: Header \`X-API-Key: <API_KEY_DARI_ADMIN_SIPETRI>\``,
      "",
      "## Daftar Endpoint Resmi",
      `1. \`GET ${endpoints.strategicGoals}\` : Master Sasaran Strategis`,
      `2. \`GET ${endpoints.sasaranKinerja}?year=${previewYear || data.year}\` : Sasaran Kinerja Unit & Pimpinan`,
      `3. \`GET ${endpoints.snapshot}?year=${previewYear || data.year}\` : Gabungan 2 dataset sekaligus`,
      `4. \`GET ${endpoints.realtimeStream}\` : Aliran Realtime Server-Sent Events (SSE)`,
      "",
      "## Contoh Permintaan cURL",
      "```bash",
      snippets.curl,
      "```",
      "",
      "## Contoh Integrasi JavaScript (REST + Realtime SSE)",
      "```javascript",
      snippets.javascript,
      "```",
      "",
      "## Contoh Integrasi PHP / Laravel + Verifikasi Webhook HMAC",
      "```php",
      snippets.php,
      "```",
      "",
      "## Catatan Deployment Nginx / Reverse Proxy BPTI",
      "- Pastikan header `X-API-Key`, `Authorization`, dan `Cookie` diteruskan ke backend SIPETRI.",
      "- Untuk endpoint `/api/v1/integration/stream` dan `/api/events`, aktifkan `proxy_buffering off;`, `proxy_http_version 1.1;`, `proxy_set_header Connection '';`, dan `proxy_read_timeout 3600s;` agar aliran SSE realtime berjalan mulus.",
      "",
    ].join("\n")

    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `Panduan_Integrasi_API_SIPETRI_BPTI_${data.year}.md`
    link.click()
    URL.revokeObjectURL(url)
    notify("Panduan Integrasi API BPTI (.md) berhasil diunduh.")
  }

  const endpointRows = [
    {
      method: "GET",
      name: "Master Sasaran Strategis",
      url: endpoints.strategicGoals,
      desc: "Menarik daftar Sasaran Strategis yang dikelola Admin.",
      active: enabled && exposeGoals,
    },
    {
      method: "GET",
      name: "Sasaran Kinerja Tahunan (RKA)",
      url: `${endpoints.sasaranKinerja}?year=${previewYear || data.year}`,
      desc:
        scope === "approved_only"
          ? "Menarik Sasaran Kinerja unit & pimpinan yang sudah berstatus Sudah Dilaporkan."
          : "Menarik seluruh Sasaran Kinerja unit & pimpinan non-draf (mendukung filter year, unit, role, status).",
      active: enabled && exposeTargets,
    },
    {
      method: "GET",
      name: "Snapshot Gabungan (2 Dataset)",
      url: `${endpoints.snapshot}?year=${previewYear || data.year}`,
      desc: "Menarik Sasaran Strategis + Sasaran Kinerja sekaligus dalam 1 panggilan HTTP.",
      active: enabled && (exposeGoals || exposeTargets),
    },
    {
      method: "SSE",
      name: "Aliran Perubahan Realtime (Stream)",
      url: endpoints.realtimeStream,
      desc: "Mendorong event strategic_goals.updated & sasaran_kinerja.updated seketika saat data berubah di PostgreSQL.",
      active: enabled && (exposeGoals || exposeTargets),
    },
  ]

  const hasAnyKey = settings.hasApiKey || settings.hasEnvApiKey

  return (
    <div className="admin-api-page">
      {backendStatus === "offline" && (
        <div className="admin-api-banner is-warn" role="status">
          <Icon name="alert" size={18} />
          <div>
            <strong>Server Backend PostgreSQL Belum Aktif (Mode Pratinjau Lokal)</strong>
            <p>
              Untuk mengaktifkan API publik, pembuatan API Key, SSE realtime, dan
              Webhook Push ke Manajemen Risiko, jalankan server backend melalui{" "}
              <code>npm run dev:full</code> atau <code>npm run server</code>{" "}
              dengan PostgreSQL aktif. Pratinjau payload JSON di bawah tetap
              menampilkan struktur data riil dari sesi ini.
            </p>
          </div>
        </div>
      )}

      {backendStatus === "auth_required" && (
        <div className="admin-api-banner is-warn" role="status">
          <Icon name="lock" size={18} />
          <div>
            <strong>Sesi Login Server Diperlukan untuk Mengubah Pengaturan API</strong>
            <p>
              Server PostgreSQL terdeteksi aktif, namun sesi Admin saat ini masih
              berasal dari penyimpanan lokal. Silakan keluar lalu masuk ulang
              sebagai <code>admin</code> agar cookie sesi server terbentuk.
            </p>
          </div>
        </div>
      )}

      <div className="admin-dash-kpi-grid admin-api-kpi-grid">
        <article className="panel admin-dash-kpi-card">
          <div className="admin-dash-kpi-top">
            <span className="admin-kpi-label">Status Server &amp; Realtime</span>
            <span
              className={`admin-kpi-icon ${backendStatus === "online" ? "admin-kpi-icon-green" : "admin-kpi-icon-amber"}`}
            >
              <Icon name="plug" size={17} />
            </span>
          </div>
          <strong>
            {backendStatus === "online"
              ? "Terhubung"
              : backendStatus === "checking"
                ? "Memeriksa..."
                : backendStatus === "auth_required"
                  ? "Perlu Login"
                  : "Mode Lokal"}
          </strong>
          <small>
            {backendStatus === "online"
              ? `Versi state #${effectiveMetrics.version} · ${effectiveMetrics.activeSseClients} klien SSE aktif`
              : "Siap sinkron otomatis saat server BPTI aktif"}
          </small>
        </article>

        <article className="panel admin-dash-kpi-card">
          <div className="admin-dash-kpi-top">
            <span className="admin-kpi-label">Sasaran Strategis</span>
            <span className="admin-kpi-icon admin-kpi-icon-blue">
              <Icon name="layers" size={17} />
            </span>
          </div>
          <strong>
            {activeGoalsOnly
              ? effectiveMetrics.strategicGoalsActive
              : effectiveMetrics.strategicGoalsTotal}
          </strong>
          <small>
            {exposeGoals && enabled
              ? `${effectiveMetrics.strategicGoalsActive} aktif dari ${effectiveMetrics.strategicGoalsTotal} master`
              : "Eksposur dataset dinonaktifkan"}
          </small>
        </article>

        <article className="panel admin-dash-kpi-card">
          <div className="admin-dash-kpi-top">
            <span className="admin-kpi-label">Sasaran Kinerja</span>
            <span className="admin-kpi-icon admin-kpi-icon-blue">
              <Icon name="target" size={17} />
            </span>
          </div>
          <strong>
            {scope === "approved_only"
              ? effectiveMetrics.sasaranKinerjaApproved
              : effectiveMetrics.sasaranKinerjaTotal}
          </strong>
          <small>
            {scope === "approved_only"
              ? `Hanya Sudah Dilaporkan (${effectiveMetrics.sasaranKinerjaTotal} total non-draf)`
              : `Semua non-draf (${effectiveMetrics.sasaranKinerjaApproved} Sudah Dilaporkan)`}
          </small>
        </article>

        <article className="panel admin-dash-kpi-card">
          <div className="admin-dash-kpi-top">
            <span className="admin-kpi-label">Keamanan &amp; Push</span>
            <span
              className={`admin-kpi-icon ${hasAnyKey ? "admin-kpi-icon-green" : "admin-kpi-icon-amber"}`}
            >
              <Icon name="key" size={17} />
            </span>
          </div>
          <strong>{hasAnyKey ? "Terproteksi" : "Belum Ada Key"}</strong>
          <small>
            {webhookEnabled && webhookUrl
              ? "SSE + Webhook Push aktif"
              : "SSE realtime siap · Webhook opsional"}
          </small>
        </article>
      </div>

      <div className="admin-api-grid">
        <section className="panel admin-panel admin-api-card">
          <div className="admin-panel-head">
            <div>
              <h2>Kontrol Akses &amp; Kebijakan Dataset</h2>
              <p className="admin-panel-sub">
                Hanya data Sasaran Strategis dan Sasaran Kinerja yang diekspos ke
                Manajemen Risiko. Data realisasi triwulan dan dokumen draf tetap
                terisolasi di SIPETRI.
              </p>
            </div>
            <button
              type="button"
              className="secondary-button"
              onClick={() => void fetchServerStatus()}
            >
              <Icon name="rotateCcw" size={14} />
              <span>Segarkan</span>
            </button>
          </div>

          <div className="admin-api-toggle-list">
            <label className="admin-api-toggle-row" htmlFor="api-toggle-enabled">
              <div>
                <strong>Aktifkan Layanan API Integrasi Manajemen Risiko</strong>
                <span>
                  Sakelar utama untuk membuka atau menutup seluruh endpoint
                  integrasi di <code>/api/v1/integration/*</code>.
                </span>
              </div>
              <input
                id="api-toggle-enabled"
                name="apiEnabled"
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
            </label>

            <label className="admin-api-toggle-row" htmlFor="api-toggle-goals">
              <div>
                <strong>Ekspos Data 1: Master Sasaran Strategis</strong>
                <span>
                  Menyediakan daftar Sasaran Strategis resmi dari menu Master
                  Sasaran Strategis.
                </span>
              </div>
              <input
                id="api-toggle-goals"
                name="exposeStrategicGoals"
                type="checkbox"
                checked={exposeGoals}
                onChange={(e) => setExposeGoals(e.target.checked)}
              />
            </label>

            <label
              className="admin-api-toggle-row is-sub"
              htmlFor="api-toggle-active-goals"
            >
              <div>
                <strong>Hanya Sasaran Strategis Aktif</strong>
                <span>
                  Sasaran Strategis yang dinonaktifkan Admin tidak ikut terkirim
                  ke Manajemen Risiko.
                </span>
              </div>
              <input
                id="api-toggle-active-goals"
                name="activeGoalsOnly"
                type="checkbox"
                checked={activeGoalsOnly}
                disabled={!exposeGoals}
                onChange={(e) => setActiveGoalsOnly(e.target.checked)}
              />
            </label>

            <label className="admin-api-toggle-row" htmlFor="api-toggle-targets">
              <div>
                <strong>Ekspos Data 2: Sasaran Kinerja Tahunan (RKA)</strong>
                <span>
                  Menyediakan rincian unit, sasaran strategis, program kerja,
                  sasaran kinerja, dan bulan pelaksanaan.
                </span>
              </div>
              <input
                id="api-toggle-targets"
                name="exposeSasaranKinerja"
                type="checkbox"
                checked={exposeTargets}
                onChange={(e) => setExposeTargets(e.target.checked)}
              />
            </label>

            <div className="admin-api-field-row">
              <label htmlFor="api-targets-scope">
                Cakupan Status Sasaran Kinerja yang Dikirim
              </label>
              <select
                id="api-targets-scope"
                name="sasaranKinerjaScope"
                value={scope}
                disabled={!exposeTargets}
                onChange={(e) =>
                  setScope(e.target.value as RiskIntegrationScope)
                }
              >
                <option value="approved_only">
                  Hanya Status &quot;Sudah Dilaporkan&quot; (Rekomendasi BPTI)
                </option>
                <option value="non_draft">
                  Semua Dokumen Terkirim (Non-Draf: Menunggu, Revisi, Sudah Dilaporkan)
                </option>
              </select>
            </div>

            <label
              className="admin-api-toggle-row"
              htmlFor="api-toggle-require-key"
            >
              <div>
                <strong>Wajibkan Header X-API-Key (Keamanan Publik BPTI)</strong>
                <span>
                  Menolak semua permintaan tanpa API Key yang valid. Wajib
                  diaktifkan sebelum naik ke server publik BPTI.
                </span>
              </div>
              <input
                id="api-toggle-require-key"
                name="requireApiKey"
                type="checkbox"
                checked={requireApiKey}
                onChange={(e) => setRequireApiKey(e.target.checked)}
              />
            </label>

            <div className="admin-api-field-row">
              <label htmlFor="api-allowed-origins">
                Daftar Domain Origin CORS Tambahan (Opsional, satu domain per baris)
              </label>
              <textarea
                id="api-allowed-origins"
                name="allowedOrigins"
                rows={2}
                placeholder="https://manrisk.itpln.ac.id&#10;https://portal.itpln.ac.id"
                value={originsText}
                onChange={(e) => setOriginsText(e.target.value)}
              />
            </div>
          </div>

          <div className="admin-api-actions-bar">
            <span className="admin-api-meta-note">
              Terakhir diperbarui: {formatDateTimeId(settings.updatedAt)} ·{" "}
              {settings.updatedBy}
              {saveFeedback ? (
                <strong className="admin-api-saved-pill">{saveFeedback}</strong>
              ) : null}
            </span>
            <button
              type="button"
              className="primary-button"
              disabled={saving}
              onClick={() => void handleSaveSettings()}
            >
              <Icon name="check" size={15} />
              <span>{saving ? "Menyimpan..." : "Simpan Pengaturan API"}</span>
            </button>
          </div>
        </section>

        <section className="panel admin-panel admin-api-card">
          <div className="admin-panel-head">
            <div>
              <h2>Kunci Akses (X-API-Key) &amp; Endpoint Publik</h2>
              <p className="admin-panel-sub">
                Buat kunci rahasia untuk diserahkan ke tim BPTI &amp; Manajemen
                Risiko. Kunci disimpan dalam bentuk hash SHA-256 di PostgreSQL.
              </p>
            </div>
          </div>

          <div className="admin-api-key-box">
            <div className="admin-api-key-meta">
              <span className="admin-kpi-label">Status Kunci API Aktif</span>
              <strong>
                {settings.hasApiKey
                  ? `Aktif (${settings.apiKeyPrefix})`
                  : settings.hasEnvApiKey
                    ? "Menggunakan RISK_INTEGRATION_API_KEY (.env)"
                    : "Belum dibuat"}
              </strong>
              <small>
                {settings.apiKeyRotatedAt
                  ? `Dibuat / dirotasi: ${formatDateTimeId(settings.apiKeyRotatedAt)}`
                  : "Buat API Key khusus Manajemen Risiko untuk otentikasi header X-API-Key."}
              </small>
            </div>
            <button
              type="button"
              className="primary-button"
              disabled={rotatingKey}
              onClick={() => void handleRotateApiKey()}
            >
              <Icon name="key" size={15} />
              <span>
                {rotatingKey
                  ? "Membuat..."
                  : settings.hasApiKey
                    ? "Rotasi API Key"
                    : "Buat API Key"}
              </span>
            </button>
          </div>

          {revealedApiKey && (
            <div className="admin-api-secret-reveal" role="alert">
              <div>
                <strong>API Key Baru (Hanya Ditampilkan Sekali)</strong>
                <p>
                  Simpan kunci ini di konfigurasi Manajemen Risiko / BPTI.
                  Setelah ditutup, kunci asli tidak dapat dilihat ulang.
                </p>
              </div>
              <div className="admin-api-secret-row">
                <code>{revealedApiKey}</code>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void copyText(revealedApiKey, "API Key")}
                >
                  <Icon name="copy" size={14} />
                  <span>Salin</span>
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setRevealedApiKey("")}
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          <div className="admin-api-field-row">
            <label htmlFor="api-public-base-url">
              Alamat Domain Publik SIPETRI (Untuk Salin Endpoint &amp; Panduan BPTI)
            </label>
            <input
              id="api-public-base-url"
              name="publicBaseUrl"
              type="url"
              value={publicBaseUrl}
              onChange={(e) => setPublicBaseUrl(e.target.value)}
              placeholder="https://sipetri.itpln.ac.id"
            />
          </div>

          <div className="admin-api-endpoint-list">
            {endpointRows.map((ep) => (
              <div className="admin-api-endpoint-item" key={ep.name}>
                <div className="admin-api-endpoint-top">
                  <div className="admin-api-endpoint-badges">
                    <span
                      className={`admin-api-method ${ep.method === "SSE" ? "is-sse" : ""}`}
                    >
                      {ep.method}
                    </span>
                    <strong>{ep.name}</strong>
                    <span
                      className={`status-chip ${ep.active ? "disetujui" : "revisi"}`}
                    >
                      {ep.active ? "Aktif" : "Nonaktif"}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="secondary-button admin-api-copy-btn"
                    onClick={() => void copyText(ep.url, `URL ${ep.name}`)}
                  >
                    <Icon name="copy" size={13} />
                    <span>Salin URL</span>
                  </button>
                </div>
                <code className="admin-api-endpoint-url">{ep.url}</code>
                <p className="admin-api-endpoint-desc">{ep.desc}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="panel admin-panel admin-api-card">
        <div className="admin-panel-head">
          <div>
            <h2>Realtime Webhook Push ke Manajemen Risiko (Opsional)</h2>
            <p className="admin-panel-sub">
              Selain aliran SSE (<code>/api/v1/integration/stream</code>), server
              SIPETRI dapat otomatis mengirim HTTP POST ber-tanda tangan
              HMAC-SHA256 ke server Manajemen Risiko setiap kali Sasaran
              Strategis atau Sasaran Kinerja berubah.
            </p>
          </div>
          <div className="admin-api-head-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={rotatingSecret}
              onClick={() => void handleRotateWebhookSecret()}
            >
              <Icon name="key" size={14} />
              <span>
                {rotatingSecret
                  ? "Membuat..."
                  : settings.hasWebhookSecret
                    ? "Rotasi Secret HMAC"
                    : "Buat Secret HMAC"}
              </span>
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={testingWebhook || !webhookUrl.trim()}
              onClick={() => void handleTestWebhook()}
            >
              <Icon name="send" size={14} />
              <span>{testingWebhook ? "Mengirim..." : "Uji Kirim Webhook"}</span>
            </button>
          </div>
        </div>

        <div className="admin-api-webhook-grid">
          <label
            className="admin-api-toggle-row"
            htmlFor="api-toggle-webhook"
          >
            <div>
              <strong>Aktifkan Webhook Push Otomatis</strong>
              <span>
                Kirim payload JSON secara realtime saat Admin menyimpan perubahan
                Sasaran Strategis atau memvalidasi Sasaran Kinerja.
              </span>
            </div>
            <input
              id="api-toggle-webhook"
              name="webhookEnabled"
              type="checkbox"
              checked={webhookEnabled}
              onChange={(e) => setWebhookEnabled(e.target.checked)}
            />
          </label>

          <div className="admin-api-field-row">
            <label htmlFor="api-webhook-url">
              URL Endpoint Penerima Webhook Manajemen Risiko (Wajib HTTPS di Produksi)
            </label>
            <input
              id="api-webhook-url"
              name="webhookUrl"
              type="url"
              placeholder="https://manrisk.itpln.ac.id/api/webhooks/sipetri"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
            />
          </div>
        </div>

        {revealedWebhookSecret && (
          <div className="admin-api-secret-reveal" role="alert">
            <div>
              <strong>Secret HMAC-SHA256 Baru (Hanya Ditampilkan Sekali)</strong>
              <p>
                Gunakan secret ini di server Manajemen Risiko untuk memverifikasi
                header <code>X-SIPETRI-Signature</code>.
              </p>
            </div>
            <div className="admin-api-secret-row">
              <code>{revealedWebhookSecret}</code>
              <button
                type="button"
                className="secondary-button"
                onClick={() =>
                  void copyText(revealedWebhookSecret, "Secret HMAC Webhook")
                }
              >
                <Icon name="copy" size={14} />
                <span>Salin</span>
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setRevealedWebhookSecret("")}
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        <div className="admin-table-wrap admin-api-log-wrap" data-lenis-prevent>
          <table>
            <thead>
              <tr>
                <th>WAKTU KIRIM</th>
                <th>EVENT</th>
                <th>TUJUAN WEBHOOK</th>
                <th>STATUS HTTP</th>
                <th>LATENSI</th>
                <th>KETERANGAN</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="admin-api-empty-cell">
                    Belum ada riwayat pengiriman webhook. Simpan URL webhook lalu
                    klik &quot;Uji Kirim Webhook&quot; untuk memverifikasi koneksi.
                  </td>
                </tr>
              ) : (
                deliveries.map((item) => (
                  <tr key={item.id}>
                    <td>{formatDateTimeId(item.sentAt)}</td>
                    <td>
                      <code>{item.eventType}</code>
                    </td>
                    <td className="admin-api-url-cell">{item.webhookUrl}</td>
                    <td>
                      <span
                        className={`status-chip ${item.ok ? "disetujui" : "revisi"}`}
                      >
                        {item.ok
                          ? `HTTP ${item.statusCode ?? 200}`
                          : item.statusCode
                            ? `HTTP ${item.statusCode}`
                            : "Gagal"}
                      </span>
                    </td>
                    <td>{item.durationMs} ms</td>
                    <td>{item.errorMessage || "Berhasil diterima"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="admin-api-grid">
        <section className="panel admin-panel admin-api-card">
          <div className="admin-panel-head">
            <div>
              <h2>Pratinjau Payload JSON Langsung</h2>
              <p className="admin-panel-sub">
                Struktur JSON aktual yang diterima aplikasi Manajemen Risiko.
              </p>
            </div>
            <div className="admin-api-head-actions">
              <select
                id="api-preview-year"
                name="previewYear"
                aria-label="Filter tahun pratinjau JSON"
                value={previewYear}
                onChange={(e) => setPreviewYear(e.target.value)}
              >
                <option value="">Semua Tahun</option>
                {years.map((y) => (
                  <option key={y} value={y}>
                    Tahun {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="secondary-button"
                disabled={loadingPreview}
                onClick={() => void loadLivePreview()}
              >
                <Icon name="rotateCcw" size={14} />
                <span>{loadingPreview ? "Memuat..." : "Muat Ulang"}</span>
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void copyText(displayedJson, "Payload JSON")}
              >
                <Icon name="copy" size={14} />
                <span>Salin JSON</span>
              </button>
            </div>
          </div>

          <div
            className="admin-api-tabs"
            role="tablist"
            aria-label="Pilih pratinjau dataset"
          >
            {(
              [
                ["snapshot", "Snapshot Gabungan (2 Dataset)"],
                ["strategic-goals", "Sasaran Strategis"],
                ["sasaran-kinerja", "Sasaran Kinerja"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={previewTab === key}
                className={previewTab === key ? "is-active" : ""}
                onClick={() => setPreviewTab(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <pre className="admin-api-code-block" data-lenis-prevent>
            <code>{displayedJson}</code>
          </pre>
        </section>

        <section className="panel admin-panel admin-api-card">
          <div className="admin-panel-head">
            <div>
              <h2>Contoh Kode &amp; Panduan Serah Terima BPTI</h2>
              <p className="admin-panel-sub">
                Potongan kode siap pakai untuk tim Manajemen Risiko &amp; BPTI
                (mendukung REST + Realtime SSE + Webhook HMAC).
              </p>
            </div>
            <div className="admin-api-head-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() =>
                  void copyText(
                    snippets[snippetLang],
                    `Contoh kode ${snippetLang.toUpperCase()}`,
                  )
                }
              >
                <Icon name="copy" size={14} />
                <span>Salin Kode</span>
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={handleDownloadBptiGuide}
              >
                <Icon name="download" size={14} />
                <span>Unduh Panduan BPTI (.md)</span>
              </button>
            </div>
          </div>

          <div
            className="admin-api-tabs"
            role="tablist"
            aria-label="Pilih bahasa contoh integrasi"
          >
            {(
              [
                ["curl", "cURL"],
                ["javascript", "JavaScript (SSE)"],
                ["php", "PHP / Laravel"],
                ["python", "Python"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={snippetLang === key}
                className={snippetLang === key ? "is-active" : ""}
                onClick={() => setSnippetLang(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <pre className="admin-api-code-block" data-lenis-prevent>
            <code>{snippets[snippetLang]}</code>
          </pre>
        </section>
      </div>
    </div>
  )
}

export default AdminApiIntegration

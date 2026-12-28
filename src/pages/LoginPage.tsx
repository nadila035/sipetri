import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useAuth } from "../AuthContext"
import { DIRECTORY_SYNC_CHANNEL, useReporting } from "../ReportingContext"
import { Icon } from "../components/Icon"
import type { AuthAccountSummary } from "../types"
import {
  listLeaderAccounts,
  listStaffUnitAccounts,
  resolveAccountPreview,
} from "../utils/auth"
import {
  getOrganizationNode,
  syncDynamicOrganizationNodes,
} from "../utils/organizations"
import { useLoginMotion } from "../utils/useMotion"

type DirectoryRoleTab = "staff" | "pimpinan" | "admin"

export function LoginPage({
  onBackToPortal,
}: {
  onBackToPortal?: () => void
}) {
  const { login, checkOtherTabActiveSession, sessionNotice, clearSessionNotice } = useAuth()
  const { directoryUsers, directoryVersion } = useReporting()
  const rootRef = useRef<HTMLDivElement>(null)
  const passwordInputRef = useRef<HTMLInputElement>(null)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [roleTab, setRoleTab] = useState<DirectoryRoleTab>("staff")
  const [directoryOpen, setDirectoryOpen] = useState(false)
  const [accountFilter, setAccountFilter] = useState("")
  const [error, setError] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const [pendingSwitchSession, setPendingSwitchSession] = useState<{
    username: string
    displayName: string
  } | null>(null)
  const [liveDirectory, setLiveDirectory] = useState<AuthAccountSummary[] | null>(
    () => (directoryVersion > 0 ? directoryUsers : null),
  )
  const [directoryLoading, setDirectoryLoading] = useState(
    () => directoryVersion === 0,
  )

  useLoginMotion(rootRef)

  useEffect(() => {
    if (directoryVersion > 0) {
      setLiveDirectory(directoryUsers)
      setDirectoryLoading(false)
    }
  }, [directoryUsers, directoryVersion])

  const fetchLiveDirectory = useCallback(async (signal?: AbortSignal) => {
    if (typeof fetch !== "function") {
      setDirectoryLoading(false)
      return
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (signal?.aborted) return
      const controller = new AbortController()
      const onParentAbort = () => controller.abort()
      signal?.addEventListener("abort", onParentAbort, { once: true })
      const timer = window.setTimeout(() => controller.abort(), 10_000)
      try {
        const res = await fetch("/api/users/directory", {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        })
        if (res.ok) {
          const body = (await res.json().catch(() => null)) as {
            ok?: boolean
            users?: AuthAccountSummary[]
          } | null
          if (!signal?.aborted && body?.ok && Array.isArray(body.users)) {
            syncDynamicOrganizationNodes(body.users)
            setLiveDirectory(body.users)
            setDirectoryLoading(false)
            return
          }
        }
      } catch {
        // Retry once on transient error/timeout before falling back to static preview list.
      } finally {
        window.clearTimeout(timer)
        signal?.removeEventListener("abort", onParentAbort)
      }
      if (attempt === 0 && !signal?.aborted) {
        await new Promise((r) => window.setTimeout(r, 500))
      }
    }
    if (!signal?.aborted) {
      setDirectoryLoading(false)
    }
  }, [])

  // Fetch live active accounts from PostgreSQL so recreated/deleted unit accounts stay in sync
  useEffect(() => {
    const controller = new AbortController()
    void fetchLiveDirectory(controller.signal)

    const handleRefresh = () => {
      if (document.visibilityState !== "hidden") {
        void fetchLiveDirectory()
      }
    }
    const handleStorage = (event: StorageEvent) => {
      if (event.key === DIRECTORY_SYNC_CHANNEL) {
        void fetchLiveDirectory()
      }
    }
    window.addEventListener("focus", handleRefresh)
    document.addEventListener("visibilitychange", handleRefresh)
    window.addEventListener("storage", handleStorage)

    let ch: BroadcastChannel | null = null
    if (typeof BroadcastChannel !== "undefined") {
      try {
        ch = new BroadcastChannel(DIRECTORY_SYNC_CHANNEL)
        ch.addEventListener("message", () => void fetchLiveDirectory())
      } catch {
        ch = null
      }
    }
    return () => {
      controller.abort()
      window.removeEventListener("focus", handleRefresh)
      document.removeEventListener("visibilitychange", handleRefresh)
      window.removeEventListener("storage", handleStorage)
      ch?.close()
    }
  }, [fetchLiveDirectory])

  const leaderAccounts = useMemo(
    () =>
      liveDirectory
        ? liveDirectory.filter((u) => u.role === "pimpinan")
        : listLeaderAccounts(),
    [liveDirectory],
  )
  const staffAccounts = useMemo(
    () =>
      liveDirectory
        ? liveDirectory.filter((u) => u.role === "staff")
        : listStaffUnitAccounts(),
    [liveDirectory],
  )

  const matchesQuery = (acc: (typeof leaderAccounts)[number], q: string) => {
    if (!q) return true
    const node = getOrganizationNode(acc.subUnit)
    const haystack = [
      acc.username,
      acc.subUnit,
      acc.parentUnit,
      acc.displayName,
      node?.name ?? "",
      acc.positionTitle ?? "",
      acc.unitCode ?? "",
      ...(acc.hierarchyPath ?? []),
    ]
      .join(" ")
      .toLowerCase()
    return haystack.includes(q)
  }

  const normalizedQuery = accountFilter.trim().toLowerCase()
  const filteredLeaders = useMemo(
    () => leaderAccounts.filter((acc) => matchesQuery(acc, normalizedQuery)),
    [leaderAccounts, normalizedQuery],
  )
  const filteredStaff = useMemo(
    () => staffAccounts.filter((acc) => matchesQuery(acc, normalizedQuery)),
    [staffAccounts, normalizedQuery],
  )

  const matchedPreview = useMemo(() => {
    const clean = username.trim().toLowerCase()
    if (!clean) return null
    if (liveDirectory !== null) {
      return (
        liveDirectory.find(
          (u) =>
            u.username.toLowerCase() === clean ||
            u.subUnit.toLowerCase() === clean,
        ) ?? null
      )
    }
    return resolveAccountPreview(username)
  }, [username, liveDirectory])
  const matchedNode = useMemo(
    () =>
      matchedPreview?.subUnit
        ? getOrganizationNode(matchedPreview.subUnit)
        : undefined,
    [matchedPreview],
  )

  const activeRoleHighlight: DirectoryRoleTab | null = matchedPreview
    ? matchedPreview.role
    : directoryOpen
      ? roleTab
      : null

  const selectRoleCard = (nextRole: DirectoryRoleTab) => {
    setError("")
    setPendingSwitchSession(null)
    setRoleTab(nextRole)
    setAccountFilter("")
    if (nextRole === "admin") {
      setUsername("admin")
      setDirectoryOpen(false)
      window.requestAnimationFrame(() => passwordInputRef.current?.focus())
      return
    }
    setDirectoryOpen((prev) => {
      const nextOpen = roleTab === nextRole ? !prev : true
      if (nextOpen) void fetchLiveDirectory()
      return nextOpen
    })
  }

  const pickUsername = (value: string) => {
    setUsername(value)
    setError("")
    setPendingSwitchSession(null)
    setDirectoryOpen(false)
    window.requestAnimationFrame(() => passwordInputRef.current?.focus())
  }

  const performLogin = async (cleanUser: string) => {
    try {
      const result = await login(cleanUser, password)
      if (!result.ok) {
        setError(result.error)
      }
      setPendingSwitchSession(null)
    } catch {
      setError(
        "Terjadi kendala saat memeriksa akun di server. Periksa koneksi lalu coba lagi.",
      )
    }
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submittingRef.current || submitting) return
    setError("")
    clearSessionNotice()
    const cleanUser = username.trim()
    if (!cleanUser) {
      setError("Masukkan username atau kode akun terlebih dahulu.")
      return
    }
    if (!password) {
      setError("Masukkan kata sandi terlebih dahulu.")
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    try {
      if (!pendingSwitchSession) {
        const otherSession = await checkOtherTabActiveSession()
        const resolvedTargetUsername = (
          resolveAccountPreview(cleanUser)?.username ?? cleanUser
        )
          .trim()
          .toLowerCase()
        const otherUsername = otherSession?.username.trim().toLowerCase() ?? ""
        if (
          otherSession &&
          otherUsername !== cleanUser.toLowerCase() &&
          otherUsername !== resolvedTargetUsername
        ) {
          setPendingSwitchSession({
            username: otherSession.username,
            displayName: otherSession.displayName || otherSession.username,
          })
          return
        }
      }
      await performLogin(cleanUser)
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="login-page" ref={rootRef}>
      <div className="login-shell">
        <section className="login-brand-panel" aria-label="Kampus ITPLN">
          <img
            className="login-campus-photo"
            src="/gedung-itpln.jpg"
            alt="Gedung Kampus Institut Teknologi PLN"
          />
          <div className="login-brand-scrim" aria-hidden="true" />
          <div className="login-brand-overlay">
            <h1 className="login-portal-title">SISTEM PELAPORAN KINERJA</h1>
            <p className="login-campus-caption">
              INSTITUT TEKNOLOGI PERUSAHAAN LISTRIK NEGARA
            </p>
          </div>
        </section>

        <section className="login-form-panel" aria-label="Formulir Masuk">
          {onBackToPortal && (
            <button
              type="button"
              className="login-back-portal"
              onClick={onBackToPortal}
            >
              <Icon name="arrowLeft" size={16} />
              <span>Beranda</span>
            </button>
          )}

          <div className="login-form-head">
            <h2>Masuk Akun SIPETRI</h2>
            <p>
              Pilih jenis akses di bawah untuk memilih unit kerja secara cepat,
              atau ketik langsung kode akun Anda.
            </p>
          </div>

          <div
            className="login-access-picker"
            role="group"
            aria-label="Pilih jenis akses akun"
          >
            <span className="login-access-picker-label">
              1. Pilih Jenis Akses
            </span>
            <div className="login-access-cards">
              <button
                type="button"
                className={`login-access-card${activeRoleHighlight === "staff" ? " is-selected" : ""}`}
                aria-pressed={activeRoleHighlight === "staff"}
                onClick={() => selectRoleCard("staff")}
              >
                <div className="login-access-card-top">
                  <strong>Unit &amp; Prodi</strong>
                  <span className="login-access-count">
                    {directoryLoading && liveDirectory === null
                      ? "..."
                      : staffAccounts.length}
                  </span>
                </div>
                <small>Isi laporan bagian atau prodi sendiri</small>
              </button>

              <button
                type="button"
                className={`login-access-card is-leader-card${activeRoleHighlight === "pimpinan" ? " is-selected" : ""}`}
                aria-pressed={activeRoleHighlight === "pimpinan"}
                onClick={() => selectRoleCard("pimpinan")}
              >
                <div className="login-access-card-top">
                  <strong>Pimpinan</strong>
                  <span className="login-access-count">
                    {directoryLoading && liveDirectory === null
                      ? "..."
                      : leaderAccounts.length}
                  </span>
                </div>
                <small>Rektorat, Dekan &amp; Kepala Induk</small>
              </button>

              <button
                type="button"
                className={`login-access-card is-admin-card${activeRoleHighlight === "admin" ? " is-selected" : ""}`}
                aria-pressed={activeRoleHighlight === "admin"}
                onClick={() => selectRoleCard("admin")}
              >
                <div className="login-access-card-top">
                  <strong>Admin</strong>
                  <span className="login-access-count">Pusat</span>
                </div>
                <small>Verifikasi dokumen &amp; master data</small>
              </button>
            </div>
          </div>

          {directoryOpen && roleTab !== "admin" && (
            <div
              className="login-account-directory"
              role="region"
              aria-label="Daftar pilihan akun unit"
            >
              <div className="login-directory-bar">
                <strong>
                  {roleTab === "pimpinan"
                    ? `Pilih Akun Pimpinan / Induk (${filteredLeaders.length})`
                    : `Pilih Akun Unit Kerja / Prodi (${filteredStaff.length})`}
                </strong>
                <button
                  type="button"
                  className="login-directory-close"
                  onClick={() => setDirectoryOpen(false)}
                >
                  Tutup daftar
                </button>
              </div>

              <div className="login-account-directory-head">
                <Icon name="search" size={15} />
                <input
                  id="login-directory-search"
                  name="accountFilter"
                  type="search"
                  aria-label="Cari nama unit, prodi, atau kode akun"
                  placeholder={
                    roleTab === "pimpinan"
                      ? "Cari jabatan atau fakultas (contoh: Rektor, WR1, FKET, PMA)..."
                      : "Cari bagian atau prodi (contoh: S1-TI, BPK, BPTI, BAUM)..."
                  }
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value)}
                />
              </div>

              <p className="login-role-scope-note">
                {roleTab === "pimpinan"
                  ? "Akses Pimpinan dapat mengisi Sasaran Kinerja & Triwulan secara mandiri sekaligus memantau dokumen unit naungan."
                  : "Akses Unit & Prodi terkunci otomatis pada unit kerja masing-masing untuk pengisian RKA dan Laporan Triwulan."}
              </p>

              <div className="login-account-chip-list" data-lenis-prevent>
                {roleTab === "pimpinan" ? (
                  filteredLeaders.length > 0 ? (
                    filteredLeaders.map((acc) => {
                      const node = getOrganizationNode(acc.subUnit)
                      const isPicked =
                        username.trim().toLowerCase() === acc.username
                      return (
                        <button
                          type="button"
                          key={acc.userId}
                          className={`login-account-chip is-leader${isPicked ? " is-picked" : ""}`}
                          onClick={() => pickUsername(acc.username)}
                        >
                          <div className="login-chip-top">
                            <strong>{acc.subUnit}</strong>
                            <em className="login-tier-badge">
                              @{acc.username}
                            </em>
                          </div>
                          <span>
                            {node?.name ?? acc.displayName}
                            {(acc.monitoredSubUnits?.length ?? 0) > 0
                              ? ` · Pantau ${acc.monitoredSubUnits!.length} unit`
                              : " · Pimpinan unit mandiri"}
                          </span>
                        </button>
                      )
                    })
                  ) : (
                    <p className="login-account-empty">
                      Tidak ditemukan akun pimpinan untuk kata kunci "{accountFilter}".
                    </p>
                  )
                ) : filteredStaff.length > 0 ? (
                  filteredStaff.map((acc) => {
                    const node = getOrganizationNode(acc.subUnit)
                    const isPicked =
                      username.trim().toLowerCase() === acc.username
                    return (
                      <button
                        type="button"
                        key={acc.userId}
                        className={`login-account-chip${isPicked ? " is-picked" : ""}`}
                        onClick={() => pickUsername(acc.username)}
                      >
                        <div className="login-chip-top">
                          <strong>{acc.subUnit}</strong>
                          <em className="login-code-badge">@{acc.username}</em>
                        </div>
                        <span>
                          {node?.name ?? acc.displayName}
                          {acc.parentUnit && acc.parentUnit !== acc.subUnit
                            ? ` (${acc.parentUnit})`
                            : ""}
                        </span>
                      </button>
                    )
                  })
                ) : (
                  <p className="login-account-empty">
                    Tidak ditemukan unit atau prodi untuk kata kunci "{accountFilter}".
                  </p>
                )}
              </div>
            </div>
          )}

          {pendingSwitchSession && (
            <div className="login-switch-warning" role="alert">
              <div className="login-switch-warning-copy">
                <Icon name="alert" size={16} />
                <div>
                  <strong>Sesi lain sedang aktif di tab berbeda</strong>
                  <span>
                    Browser ini masih masuk sebagai{" "}
                    <b>@{pendingSwitchSession.username}</b> (
                    {pendingSwitchSession.displayName}). Karena browser berbagi
                    1 sesi login, masuk sebagai{" "}
                    <b>@{username.trim()}</b> akan mengganti sesi di seluruh tab
                    lain.
                  </span>
                </div>
              </div>
              <div className="login-switch-warning-actions">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={submitting}
                  onClick={() => setPendingSwitchSession(null)}
                >
                  Batal
                </button>
                <button
                  type="button"
                  className="primary-button"
                  disabled={submitting}
                  onClick={() => void performLogin(username.trim())}
                >
                  {submitting ? "Memeriksa..." : "Lanjutkan & Ganti Sesi"}
                </button>
              </div>
            </div>
          )}

          {(error || sessionNotice) && (
            <div className="login-error" role="alert">
              <span aria-hidden="true">!</span>
              <span>{error || sessionNotice}</span>
            </div>
          )}

          <form className="login-form" onSubmit={handleSubmit} noValidate>
            <div className="login-field">
              <div className="login-field-label-row">
                <label htmlFor="login-username">
                  2. Username / Kode Akun
                </label>
                <button
                  type="button"
                  className="login-account-helper-btn"
                  aria-expanded={directoryOpen}
                  onClick={() => {
                    if (roleTab === "admin") setRoleTab("staff")
                    setDirectoryOpen((prev) => !prev)
                  }}
                >
                  {directoryOpen ? "Sembunyikan daftar unit" : "Cari dari daftar unit"}
                </button>
              </div>
              <input
                id="login-username"
                name="username"
                type="text"
                autoComplete="username"
                placeholder="Contoh: s1-ti, bpk, fket, wr1, atau admin"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value)
                  if (error) setError("")
                  if (pendingSwitchSession) setPendingSwitchSession(null)
                }}
                required
              />
            </div>

            {matchedPreview && (
              <div
                className={`login-selected-preview is-${matchedPreview.role}`}
                role="status"
              >
                <div className="login-selected-preview-badge">
                  <Icon
                    name={matchedPreview.role === "admin" ? "check" : "lock"}
                    size={14}
                  />
                  <span>
                    {matchedPreview.role === "admin"
                      ? "Akses Admin"
                      : matchedPreview.role === "pimpinan"
                        ? (matchedPreview.monitoredSubUnits?.length ?? 0) > 0
                          ? "Akses Pimpinan / Induk Unit"
                          : "Akses Pimpinan Unit Mandiri"
                        : "Akses Staf Unit / Prodi"}
                  </span>
                </div>
                <strong>
                  {matchedNode?.name ?? matchedPreview.displayName}
                </strong>
                <small>
                  {matchedPreview.role === "admin"
                    ? "Verifikasi dokumen seluruh unit, kelola Master Sasaran Strategis, dan atur jadwal periode."
                    : matchedPreview.role === "pimpinan"
                      ? (matchedPreview.monitoredSubUnits?.length ?? 0) > 0
                        ? `Unit terkunci: ${matchedPreview.subUnit} · Dapat memantau ${matchedPreview.monitoredSubUnits!.length} unit bawahan`
                        : `Unit terkunci: ${matchedPreview.subUnit} · Pimpinan unit mandiri (tanpa unit bawahan)`
                      : `Unit terkunci: ${matchedPreview.hierarchyPath?.join(" > ") ?? matchedPreview.subUnit}`}
                </small>
              </div>
            )}

            <label className="login-field" htmlFor="login-password">
              <span>3. Kata Sandi</span>
              <div className="login-password-wrap">
                <input
                  ref={passwordInputRef}
                  id="login-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Masukkan kata sandi"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    if (error) setError("")
                  }}
                  required
                />
                <button
                  type="button"
                  className="login-password-toggle"
                  aria-label={
                    showPassword
                      ? "Sembunyikan kata sandi"
                      : "Tampilkan kata sandi"
                  }
                  aria-pressed={showPassword}
                  title={
                    showPassword
                      ? "Sembunyikan kata sandi"
                      : "Tampilkan kata sandi"
                  }
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  <Icon name={showPassword ? "eyeOff" : "eye"} size={18} />
                </button>
              </div>
            </label>

            <button
              type="submit"
              className="primary-button login-submit-btn"
              disabled={submitting}
            >
              {submitting ? "Memeriksa..." : "Masuk ke Ruang Kerja"}
            </button>
          </form>
        </section>
      </div>
    </div>
  )
}

export default LoginPage

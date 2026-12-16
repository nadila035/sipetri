import { useCallback, useEffect, useMemo, useState } from "react"
import { useAuth } from "../AuthContext"
import type {
  AuditLogEntry,
  ManagedUserAccount,
  NotifyFn,
  UserRole,
} from "../types"
import {
  getDescendantUnitIds,
  ORGANIZATION_NODES,
  unitOptions,
} from "../utils/organizations"
import { useDialog } from "../utils/useDialog"
import { Icon } from "./Icon"

type ManagementTab = "users" | "audit"

type UserFormState = {
  username: string
  password: string
  displayName: string
  role: UserRole
  parentUnit: string
  subUnit: string
  unitCode: string
  active: boolean
}

const EMPTY_FORM: UserFormState = {
  username: "",
  password: "",
  displayName: "",
  role: "staff",
  parentUnit: "",
  subUnit: "",
  unitCode: "",
  active: true,
}

const ROLE_LABELS: Record<UserRole, string> = {
  staff: "Unit Pelapor",
  pimpinan: "Pimpinan",
  admin: "Admin",
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  document_approved: "Validasi Sudah Sesuai",
  revision_requested: "Permintaan Revisi",
  validation_cancelled: "Batal Validasi",
  period_updated: "Perubahan Periode",
  year_added: "Tambah Tahun",
  year_deleted: "Hapus Tahun",
  draft_deleted: "Hapus Draf",
  master_goal_created: "Tambah Master SS",
  master_goal_updated: "Ubah Master SS",
  master_goal_deleted: "Hapus Master SS",
  reminder_broadcast: "Siaran Pengingat",
  user_created: "Buat Akun Baru",
  user_updated: "Ubah Data Akun",
  user_password_reset: "Reset Kata Sandi Akun",
  user_deleted: "Hapus Akun",
  password_changed: "Ganti Kata Sandi",
  evidence_verified: "Verifikasi Berkas Eviden",
}

function formatAuditTime(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso || "-"
  return new Date(ts).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function AdminUserManagement({ notify }: { notify: NotifyFn }) {
  const { session } = useAuth()
  const [activeTab, setActiveTab] = useState<ManagementTab>("users")

  const [users, setUsers] = useState<ManagedUserAccount[]>([])
  const [usersLoading, setUsersLoading] = useState(true)
  const [usersError, setUsersError] = useState("")
  const [userQuery, setUserQuery] = useState("")
  const [roleFilter, setRoleFilter] = useState<"" | UserRole>("")
  const [statusFilter, setStatusFilter] = useState<"" | "active" | "inactive">("")

  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([])
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditError, setAuditError] = useState("")
  const [auditQuery, setAuditQuery] = useState("")
  const [auditActionFilter, setAuditActionFilter] = useState("")

  const [modalMode, setModalMode] = useState<"create" | "edit" | null>(null)
  const [form, setForm] = useState<UserFormState>(EMPTY_FORM)
  const [showPassword, setShowPassword] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState("")

  const [deleteTarget, setDeleteTarget] = useState<ManagedUserAccount | null>(null)
  const [deleting, setDeleting] = useState(false)

  const parentUnitNames = useMemo(
    () =>
      Array.from(
        new Set([
          ...Object.keys(unitOptions),
          "Rektor",
          "WR I",
          "WR II",
          "WR III",
          "WR IV",
          "Administrasi",
        ]),
      ),
    [],
  )

  const leaderUnitOptions = useMemo(
    () => ORGANIZATION_NODES.filter((n) => n.tier <= 2),
    [],
  )

  const loadUsers = useCallback(async () => {
    setUsersLoading(true)
    setUsersError("")
    try {
      const res = await fetch("/api/admin/users", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      })
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; users?: ManagedUserAccount[]; error?: string }
        | null
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error || `Gagal memuat daftar akun (HTTP ${res.status}).`,
        )
      }
      setUsers(Array.isArray(payload.users) ? payload.users : [])
    } catch (err) {
      setUsersError(
        err instanceof Error
          ? err.message
          : "Gagal terhubung ke server akun.",
      )
    } finally {
      setUsersLoading(false)
    }
  }, [])

  const loadAuditLogs = useCallback(async () => {
    setAuditLoading(true)
    setAuditError("")
    try {
      const res = await fetch("/api/admin/audit-logs?limit=250", {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      })
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; logs?: AuditLogEntry[]; error?: string }
        | null
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error || `Gagal memuat log audit (HTTP ${res.status}).`,
        )
      }
      setAuditLogs(Array.isArray(payload.logs) ? payload.logs : [])
    } catch (err) {
      setAuditError(
        err instanceof Error
          ? err.message
          : "Gagal terhubung ke server log audit.",
      )
    } finally {
      setAuditLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadUsers()
  }, [loadUsers])

  useEffect(() => {
    if (activeTab === "audit") {
      void loadAuditLogs()
    }
  }, [activeTab, loadAuditLogs])

  useDialog(
    modalMode !== null,
    () => {
      if (!saving) {
        setModalMode(null)
        setFormError("")
      }
    },
    ".admin-user-modal-overlay",
  )

  useDialog(
    deleteTarget !== null,
    () => {
      if (!deleting) setDeleteTarget(null)
    },
    ".admin-user-delete-overlay",
  )

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase()
    return users.filter((u) => {
      if (roleFilter && u.role !== roleFilter) return false
      if (statusFilter === "active" && !u.active) return false
      if (statusFilter === "inactive" && u.active) return false
      if (!q) return true
      const hay = [
        u.username,
        u.displayName,
        u.parentUnit ?? "",
        u.subUnit ?? "",
        ROLE_LABELS[u.role],
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(q)
    })
  }, [users, userQuery, roleFilter, statusFilter])

  const userSummary = useMemo(() => {
    let staffCount = 0
    let leaderOrAdminCount = 0
    let inactiveCount = 0
    for (const u of users) {
      if (u.role === "staff") staffCount += 1
      else leaderOrAdminCount += 1
      if (!u.active) inactiveCount += 1
    }
    return {
      total: users.length,
      staffCount,
      leaderOrAdminCount,
      inactiveCount,
    }
  }, [users])

  const availableAuditActions = useMemo(
    () => Array.from(new Set(auditLogs.map((l) => l.action))).sort(),
    [auditLogs],
  )

  const filteredLogs = useMemo(() => {
    const q = auditQuery.trim().toLowerCase()
    return auditLogs.filter((log) => {
      if (auditActionFilter && log.action !== auditActionFilter) return false
      if (!q) return true
      const hay = [
        log.actorName,
        log.actorUsername,
        log.action,
        AUDIT_ACTION_LABELS[log.action] ?? "",
        log.entityId,
        log.summary,
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(q)
    })
  }, [auditLogs, auditQuery, auditActionFilter])

  const openCreateModal = () => {
    setForm(EMPTY_FORM)
    setShowPassword(false)
    setFormError("")
    setModalMode("create")
  }

  const openEditModal = (u: ManagedUserAccount) => {
    setForm({
      username: u.username,
      password: "",
      displayName: u.displayName,
      role: u.role,
      parentUnit: u.parentUnit ?? "",
      subUnit: u.subUnit ?? "",
      unitCode: u.unitCode ?? "",
      active: u.active,
    })
    setShowPassword(false)
    setFormError("")
    setModalMode("edit")
  }

  const handleApplyOrgPreset = (orgId: string) => {
    if (!orgId) return
    const node = ORGANIZATION_NODES.find((n) => n.id === orgId)
    if (!node) return
    const nextRole: UserRole =
      node.tier === 1 ? "pimpinan" : "staff"
    const parentLabel =
      node.parentId && node.parentId !== node.id ? node.parentId : node.bidangId
    setForm((current) => ({
      ...current,
      username: current.username || node.username,
      displayName: node.name,
      role: nextRole,
      parentUnit: parentLabel,
      subUnit: node.id,
      unitCode: node.officialCode || "",
    }))
  }

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setFormError("")

    const username = form.username.trim().toLowerCase()
    const displayName = form.displayName.trim()
    const subUnit = form.subUnit.trim()
    const parentUnit = (form.parentUnit || subUnit).trim()
    const unitCode = form.unitCode.trim()

    if (modalMode === "create") {
      if (!/^[a-z0-9._-]{2,64}$/.test(username)) {
        setFormError(
          "Username harus 2-64 karakter (huruf kecil, angka, titik, garis bawah, atau tanda hubung).",
        )
        return
      }
      if (form.password.trim().length < 6) {
        setFormError("Kata sandi awal minimal 6 karakter.")
        return
      }
    } else if (form.password.trim() && form.password.trim().length < 6) {
      setFormError("Kata sandi baru minimal 6 karakter.")
      return
    }

    if (!displayName) {
      setFormError("Nama tampilan wajib diisi.")
      return
    }
    if (!subUnit) {
      setFormError("Nama atau kode unit wajib diisi.")
      return
    }

    const monitoredSubUnits =
      form.role === "pimpinan" ? getDescendantUnitIds(subUnit) : []

    setSaving(true)
    try {
      const endpoint =
        modalMode === "create"
          ? "/api/admin/users"
          : `/api/admin/users/${encodeURIComponent(username)}`
      const method = modalMode === "create" ? "POST" : "PUT"
      const bodyPayload =
        modalMode === "create"
          ? {
              username,
              password: form.password.trim(),
              displayName,
              role: form.role,
              parentUnit,
              subUnit,
              ...(unitCode ? { unitCode } : {}),
              ...(monitoredSubUnits.length > 0 ? { monitoredSubUnits } : {}),
              active: form.active,
            }
          : {
              displayName,
              role: form.role,
              parentUnit,
              subUnit,
              ...(unitCode ? { unitCode } : {}),
              active: form.active,
              ...(form.password.trim() ? { newPassword: form.password.trim() } : {}),
            }

      const res = await fetch(endpoint, {
        method,
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(bodyPayload),
      })
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; user?: ManagedUserAccount; error?: string }
        | null
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error || `Gagal menyimpan akun (HTTP ${res.status}).`,
        )
      }

      setModalMode(null)
      notify(
        modalMode === "create"
          ? `Akun ${username} (${displayName}) berhasil dibuat dan disimpan ke server.`
          : `Akun ${username} berhasil diperbarui${form.password.trim() ? " beserta kata sandi barunya" : ""}.`,
      )
      await loadUsers()
      if (activeTab === "audit") void loadAuditLogs()
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Gagal menyimpan data akun.",
      )
    } finally {
      setSaving(false)
    }
  }

  const handleToggleActive = async (target: ManagedUserAccount) => {
    if (target.username === session?.username) return
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(target.username)}`,
        {
          method: "PUT",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ active: !target.active }),
        },
      )
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error || `Gagal memperbarui status (HTTP ${res.status}).`)
      }
      notify(
        `Akun ${target.username} ${!target.active ? "diaktifkan kembali" : "dinonaktifkan"}.`,
      )
      await loadUsers()
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Gagal mengubah status akun.",
        "error",
      )
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(deleteTarget.username)}`,
        {
          method: "DELETE",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
        },
      )
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.error || `Gagal menghapus akun (HTTP ${res.status}).`)
      }
      notify(
        `Akun ${deleteTarget.username} (${deleteTarget.displayName}) dihapus permanen dari server dan tercatat di log audit.`,
        "info",
      )
      setDeleteTarget(null)
      await loadUsers()
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Gagal menghapus akun.",
        "error",
      )
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="admin-user-mgmt">
      <div className="history-stats is-admin-strip">
        <div>
          <p>
            Total Akun Terdaftar
            <strong>{userSummary.total}</strong>
          </p>
        </div>
        <div>
          <p>
            Akun Unit Pelapor
            <strong className="stat-num-blue">{userSummary.staffCount}</strong>
          </p>
        </div>
        <div>
          <p>
            Pimpinan &amp; Admin
            <strong className="stat-num-green">
              {userSummary.leaderOrAdminCount}
            </strong>
          </p>
        </div>
        <div>
          <p>
            Akun Nonaktif
            <strong className="stat-num-amber">
              {userSummary.inactiveCount}
            </strong>
          </p>
        </div>
      </div>

      <section className="panel admin-panel history-panel">
        <div className="admin-archive-top-row">
          <div
            className="history-tabs"
            role="tablist"
            aria-label="Submenu manajemen akun"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "users"}
              className={activeTab === "users" ? "active" : ""}
              onClick={() => setActiveTab("users")}
            >
              Daftar Akun ({users.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "audit"}
              className={activeTab === "audit" ? "active" : ""}
              onClick={() => setActiveTab("audit")}
            >
              Log Audit Aktivitas
            </button>
          </div>

          <div className="admin-user-top-actions">
            {activeTab === "users" ? (
              <>
                <button
                  type="button"
                  className="admin-secondary-btn"
                  onClick={() => void loadUsers()}
                  disabled={usersLoading}
                >
                  <Icon name="rotateCcw" size={14} />
                  <span>Muat Ulang</span>
                </button>
                <button
                  type="button"
                  className="admin-primary"
                  onClick={openCreateModal}
                >
                  <Icon name="plus" size={14} />
                  <span>Tambah Akun Unit / Admin</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="admin-secondary-btn"
                onClick={() => void loadAuditLogs()}
                disabled={auditLoading}
              >
                <Icon name="rotateCcw" size={14} />
                <span>Muat Ulang Log</span>
              </button>
            )}
          </div>
        </div>

        {activeTab === "users" ? (
          <>
            <div className="admin-archive-filter-row">
              <label
                className="matrix-search-input is-wide"
                htmlFor="admin-user-search"
              >
                <Icon name="search" size={15} />
                <input
                  id="admin-user-search"
                  name="userQuery"
                  type="search"
                  placeholder="Cari username, nama unit, atau induk unit..."
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                />
              </label>
              <div className="history-filters admin-queue-filters-inline">
                <select
                  id="admin-user-role-filter"
                  aria-label="Filter peran akun"
                  value={roleFilter}
                  onChange={(e) =>
                    setRoleFilter(e.target.value as "" | UserRole)
                  }
                >
                  <option value="">Semua Peran</option>
                  <option value="staff">Unit Pelapor</option>
                  <option value="pimpinan">Pimpinan</option>
                  <option value="admin">Admin</option>
                </select>
                <select
                  id="admin-user-status-filter"
                  aria-label="Filter status akun"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(
                      e.target.value as "" | "active" | "inactive",
                    )
                  }
                >
                  <option value="">Semua Status</option>
                  <option value="active">Aktif</option>
                  <option value="inactive">Nonaktif</option>
                </select>
              </div>
            </div>

            {usersError && (
              <div className="admin-slot-gate-alert" role="alert">
                <div className="admin-slot-gate-copy">
                  <Icon name="alert" size={16} />
                  <span>{usersError}</span>
                </div>
                <button
                  type="button"
                  className="admin-slot-gate-btn"
                  onClick={() => void loadUsers()}
                >
                  Coba Lagi
                </button>
              </div>
            )}

            <div className="admin-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>USERNAME</th>
                    <th>NAMA TAMPILAN</th>
                    <th>PERAN</th>
                    <th>UNIT / INDUK</th>
                    <th>STATUS</th>
                    <th>AKSI</th>
                  </tr>
                </thead>
                <tbody>
                  {usersLoading ? (
                    <tr>
                      <td colSpan={6} className="admin-empty-cell">
                        <div className="empty-history" role="status">
                          Memuat daftar akun dari server...
                        </div>
                      </td>
                    </tr>
                  ) : filteredUsers.length > 0 ? (
                    filteredUsers.map((u) => {
                      const isSelf = u.username === session?.username
                      return (
                        <tr key={u.username}>
                          <td>
                            <strong className="admin-unit-main">
                              {u.username}
                            </strong>
                            {isSelf && (
                              <small className="admin-unit-parent">
                                Akun aktif saat ini
                              </small>
                            )}
                          </td>
                          <td>
                            <strong>{u.displayName}</strong>
                            {u.isCustom && (
                              <small className="admin-unit-parent">
                                Akun tambahan Admin
                              </small>
                            )}
                          </td>
                          <td>
                            <span
                              className={`status-chip ${u.role === "admin" ? "disetujui" : u.role === "pimpinan" ? "menunggu" : "draf"}`}
                            >
                              {ROLE_LABELS[u.role]}
                            </span>
                          </td>
                          <td>
                            <strong>{u.subUnit || u.parentUnit}</strong>
                            {u.parentUnit && u.parentUnit !== u.subUnit && (
                              <small className="admin-unit-parent">
                                {u.parentUnit}
                              </small>
                            )}
                          </td>
                          <td>
                            <span
                              className={`status-chip ${u.active ? "disetujui" : "revisi"}`}
                            >
                              {u.active ? "Aktif" : "Nonaktif"}
                            </span>
                          </td>
                          <td>
                            <div className="admin-row-icon-actions">
                              <button
                                type="button"
                                className="admin-row-icon-btn"
                                title="Ubah Data atau Reset Kata Sandi"
                                aria-label={`Ubah akun ${u.username}`}
                                onClick={() => openEditModal(u)}
                              >
                                <Icon name="edit" size={15} />
                              </button>
                              <button
                                type="button"
                                className="admin-row-icon-btn"
                                disabled={isSelf}
                                title={
                                  isSelf
                                    ? "Tidak dapat menonaktifkan akun sendiri"
                                    : u.active
                                      ? "Nonaktifkan Akun"
                                      : "Aktifkan Kembali Akun"
                                }
                                aria-label={
                                  u.active
                                    ? `Nonaktifkan akun ${u.username}`
                                    : `Aktifkan akun ${u.username}`
                                }
                                onClick={() => void handleToggleActive(u)}
                              >
                                <Icon name={u.active ? "lock" : "check"} size={15} />
                              </button>
                              <button
                                type="button"
                                className="admin-row-icon-btn is-danger"
                                disabled={isSelf}
                                title={
                                  isSelf
                                    ? "Tidak dapat menghapus akun sendiri"
                                    : "Hapus Akun Permanen"
                                }
                                aria-label={`Hapus akun ${u.username}`}
                                onClick={() => setDeleteTarget(u)}
                              >
                                <Icon name="trash" size={15} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })
                  ) : (
                    <tr className="admin-empty-row">
                      <td colSpan={6} className="admin-empty-cell">
                        <div className="empty-history" role="status">
                          <strong>Tidak ada akun yang cocok dengan pencarian</strong>
                          <span>
                            Ubah kata kunci atau reset filter peran/status di atas.
                          </span>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <>
            <div className="admin-archive-filter-row">
              <label
                className="matrix-search-input is-wide"
                htmlFor="admin-audit-search"
              >
                <Icon name="search" size={15} />
                <input
                  id="admin-audit-search"
                  name="auditQuery"
                  type="search"
                  placeholder="Cari pelaku, ID dokumen/akun, atau ringkasan aktivitas..."
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value)}
                />
              </label>
              <div className="history-filters admin-queue-filters-inline">
                <select
                  id="admin-audit-action-filter"
                  aria-label="Filter jenis aktivitas audit"
                  value={auditActionFilter}
                  onChange={(e) => setAuditActionFilter(e.target.value)}
                >
                  <option value="">Semua Aktivitas</option>
                  {availableAuditActions.map((act) => (
                    <option key={act} value={act}>
                      {AUDIT_ACTION_LABELS[act] ?? act}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {auditError && (
              <div className="admin-slot-gate-alert" role="alert">
                <div className="admin-slot-gate-copy">
                  <Icon name="alert" size={16} />
                  <span>{auditError}</span>
                </div>
                <button
                  type="button"
                  className="admin-slot-gate-btn"
                  onClick={() => void loadAuditLogs()}
                >
                  Coba Lagi
                </button>
              </div>
            )}

            <div className="admin-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>WAKTU</th>
                    <th>PELAKU</th>
                    <th>AKTIVITAS</th>
                    <th>TARGET</th>
                    <th>RINGKASAN</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLoading ? (
                    <tr>
                      <td colSpan={5} className="admin-empty-cell">
                        <div className="empty-history" role="status">
                          Memuat catatan audit...
                        </div>
                      </td>
                    </tr>
                  ) : filteredLogs.length > 0 ? (
                    filteredLogs.map((log) => (
                      <tr key={log.id}>
                        <td>
                          <span>{formatAuditTime(log.createdAt)}</span>
                        </td>
                        <td>
                          <strong>{log.actorName || log.actorUsername}</strong>
                          <small className="admin-unit-parent">
                            {log.actorUsername} ·{" "}
                            {ROLE_LABELS[log.actorRole as UserRole] ?? log.actorRole}
                          </small>
                        </td>
                        <td>
                          <span className="status-chip menunggu">
                            {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                          </span>
                        </td>
                        <td>
                          <strong>{log.entityId || "-"}</strong>
                          <small className="admin-unit-parent">
                            {log.entityType}
                          </small>
                        </td>
                        <td>{log.summary || "-"}</td>
                      </tr>
                    ))
                  ) : (
                    <tr className="admin-empty-row">
                      <td colSpan={5} className="admin-empty-cell">
                        <div className="empty-history" role="status">
                          <strong>Belum ada catatan audit sesuai filter</strong>
                          <span>
                            Setiap perubahan akun, validasi, penghapusan, dan
                            pengaturan periode akan terekam otomatis di sini.
                          </span>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {modalMode && (
        <div
          className="submit-success-overlay admin-user-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-user-modal-title"
        >
          <form className="admin-undo-dialog admin-user-form-dialog" onSubmit={handleSubmitForm}>
            <header className="admin-undo-head">
              <span className="admin-undo-icon is-blue" aria-hidden="true">
                <Icon name="users" size={20} />
              </span>
              <div>
                <h2 id="admin-user-modal-title">
                  {modalMode === "create"
                    ? "Tambah Akun Pengguna Baru"
                    : `Kelola Akun: ${form.username}`}
                </h2>
                <p>
                  {modalMode === "create"
                    ? "Buat akun unit, pimpinan, atau admin beserta kata sandi awal di database."
                    : "Perbarui identitas unit, status aktif, atau atur ulang kata sandi pengguna."}
                </p>
              </div>
            </header>

            {modalMode === "create" && (
              <label className="modal-form-field" htmlFor="admin-user-org-preset">
                <span>Isi cepat dari struktur unit ITPLN (opsional)</span>
                <select
                  id="admin-user-org-preset"
                  defaultValue=""
                  onChange={(e) => handleApplyOrgPreset(e.target.value)}
                >
                  <option value="">Pilih unit bawaan untuk isi otomatis...</option>
                  {ORGANIZATION_NODES.map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.id} · {node.name} ({node.username})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="admin-user-form-grid">
              <label className="modal-form-field" htmlFor="admin-user-username">
                <span>Username Login *</span>
                <input
                  id="admin-user-username"
                  type="text"
                  required
                  disabled={modalMode === "edit"}
                  placeholder="Contoh: bpti atau s1-ti"
                  value={form.username}
                  onChange={(e) =>
                    setForm((cur) => ({ ...cur, username: e.target.value }))
                  }
                />
              </label>

              <label className="modal-form-field" htmlFor="admin-user-role">
                <span>Peran Akses *</span>
                <select
                  id="admin-user-role"
                  value={form.role}
                  disabled={
                    modalMode === "edit" && form.username === session?.username
                  }
                  onChange={(e) =>
                    setForm((cur) => ({
                      ...cur,
                      role: e.target.value as UserRole,
                    }))
                  }
                >
                  <option value="staff">Unit Pelapor</option>
                  <option value="pimpinan">Pimpinan</option>
                  <option value="admin">Admin</option>
                </select>
              </label>

              <label className="modal-form-field is-full" htmlFor="admin-user-display">
                <span>Nama Resmi Unit / Nama Tampilan *</span>
                <input
                  id="admin-user-display"
                  type="text"
                  required
                  maxLength={140}
                  placeholder="Contoh: Bagian Pengembangan Teknologi Informasi"
                  value={form.displayName}
                  onChange={(e) =>
                    setForm((cur) => ({ ...cur, displayName: e.target.value }))
                  }
                />
              </label>

              <label className="modal-form-field" htmlFor="admin-user-subunit">
                <span>Kode / Nama Unit *</span>
                <input
                  id="admin-user-subunit"
                  type="text"
                  required
                  maxLength={80}
                  placeholder="Contoh: BPTI"
                  value={form.subUnit}
                  onChange={(e) =>
                    setForm((cur) => ({
                      ...cur,
                      subUnit: e.target.value,
                    }))
                  }
                />
              </label>

              <label className="modal-form-field" htmlFor="admin-user-parent">
                <span>Induk Unit / Bidang</span>
                <input
                  id="admin-user-parent"
                  type="text"
                  list="admin-parent-unit-list"
                  maxLength={80}
                  placeholder="Contoh: PMA atau FTEN"
                  value={form.parentUnit}
                  onChange={(e) =>
                    setForm((cur) => ({ ...cur, parentUnit: e.target.value }))
                  }
                />
                <datalist id="admin-parent-unit-list">
                  {parentUnitNames.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </label>

              {form.role === "pimpinan" && (
                <label className="modal-form-field is-full" htmlFor="admin-user-leader">
                  <span>Cakupan Koordinasi Pimpinan</span>
                  <select
                    id="admin-user-leader"
                    value={form.subUnit}
                    onChange={(e) =>
                      setForm((cur) => ({
                        ...cur,
                        subUnit: e.target.value,
                      }))
                    }
                  >
                    <option value="">Pilih lingkup koordinasi...</option>
                    {leaderUnitOptions.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.id} · {n.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="modal-form-field is-full" htmlFor="admin-user-password">
                <span>
                  {modalMode === "create"
                    ? "Kata Sandi Awal (min. 6 karakter) *"
                    : "Reset Kata Sandi Baru (kosongkan bila tidak diubah)"}
                </span>
                <div className="admin-password-input-row">
                  <input
                    id="admin-user-password"
                    type={showPassword ? "text" : "password"}
                    required={modalMode === "create"}
                    minLength={modalMode === "create" ? 6 : undefined}
                    autoComplete="new-password"
                    placeholder={
                      modalMode === "create"
                        ? "Masukkan kata sandi minimal 6 karakter"
                        : "Isi jika ingin mengganti kata sandi pengguna"
                    }
                    value={form.password}
                    onChange={(e) =>
                      setForm((cur) => ({ ...cur, password: e.target.value }))
                    }
                  />
                  <button
                    type="button"
                    className="admin-secondary-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                  >
                    {showPassword ? "Sembunyikan" : "Lihat"}
                  </button>
                </div>
              </label>

              {modalMode === "edit" && form.username !== session?.username && (
                <label className="admin-user-checkbox-field">
                  <input
                    type="checkbox"
                    checked={form.active}
                    onChange={(e) =>
                      setForm((cur) => ({ ...cur, active: e.target.checked }))
                    }
                  />
                  <span>Akun aktif dan diizinkan masuk ke SIPETRI</span>
                </label>
              )}
            </div>

            {formError && (
              <div className="admin-slot-gate-alert" role="alert">
                <div className="admin-slot-gate-copy">
                  <Icon name="alert" size={16} />
                  <span>{formError}</span>
                </div>
              </div>
            )}

            <footer className="admin-undo-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={saving}
                onClick={() => setModalMode(null)}
              >
                Batal
              </button>
              <button
                type="submit"
                className="admin-primary"
                disabled={saving}
              >
                {saving
                  ? "Menyimpan..."
                  : modalMode === "create"
                    ? "Buat Akun"
                    : "Simpan Perubahan"}
              </button>
            </footer>
          </form>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup dialog akun"
            onClick={() => !saving && setModalMode(null)}
          />
        </div>
      )}

      {deleteTarget && (
        <div
          className="submit-success-overlay admin-user-delete-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-user-delete-title"
        >
          <div className="admin-undo-dialog">
            <header className="admin-undo-head">
              <span className="admin-undo-icon" aria-hidden="true">
                <Icon name="trash" size={20} />
              </span>
              <div>
                <h2 id="admin-user-delete-title">Hapus Akun Pengguna?</h2>
                <p>
                  {deleteTarget.username} · {deleteTarget.displayName}
                </p>
              </div>
            </header>
            <p className="admin-undo-copy">
              Akun <strong>{deleteTarget.username}</strong> akan dihapus permanen
              dari database server dan tidak lagi dapat digunakan untuk masuk.
              Riwayat dokumen pelaporan unit tetap tersimpan, dan Admin dapat
              membuat ulang akun dengan kata sandi baru kapan saja.
            </p>
            <footer className="admin-undo-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="admin-undo-confirm-btn"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                <Icon name="trash" size={15} />
                <span>{deleting ? "Menghapus..." : "Ya, Hapus Akun"}</span>
              </button>
            </footer>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup konfirmasi hapus akun"
            onClick={() => !deleting && setDeleteTarget(null)}
          />
        </div>
      )}
    </div>
  )
}

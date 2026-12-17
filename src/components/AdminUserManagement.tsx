import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useAuth } from "../AuthContext"
import type {
  AuditLogEntry,
  ManagedUserAccount,
  NotifyFn,
  UserRole,
} from "../types"
import {
  getDescendantUnitIds,
  getOrganizationNode,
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

const ROLE_CARDS: Array<{
  value: UserRole
  title: string
  desc: string
  icon: "target" | "eye" | "shield"
}> = [
  {
    value: "staff",
    title: "Unit Pelapor",
    desc: "Susun SK Tahunan, isi Laporan Triwulan, dan unggah bukti eviden.",
    icon: "target",
  },
  {
    value: "pimpinan",
    title: "Pimpinan",
    desc: "Pantau kepatuhan dan laporan seluruh unit di bawah koordinasinya.",
    icon: "eye",
  },
  {
    value: "admin",
    title: "Admin",
    desc: "Verifikasi dokumen, atur periode, master SS, dan manajemen akun.",
    icon: "shield",
  },
]

const AUDIT_ACTION_LABELS: Record<string, string> = {
  document_approved: "Validasi Sudah Dilaporkan",
  revision_requested: "Permintaan Revisi",
  validation_cancelled: "Batal Validasi",
  period_updated: "Perubahan Periode",
  year_added: "Tambah Tahun",
  year_deleted: "Hapus Tahun",
  qa_cleanup: "Pembersihan Data QA",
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

function generateReadablePassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ"
  const lower = "abcdefghijkmnpqrstuvwxyz"
  const digits = "23456789"
  const symbols = "@#$%&"
  const pick = (pool: string) => {
    const arr = new Uint32Array(1)
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(arr)
      return pool[arr[0] % pool.length]
    }
    return pool[Math.floor(Math.random() * pool.length)]
  }
  const chars = [
    pick(upper),
    pick(upper),
    pick(lower),
    pick(lower),
    pick(lower),
    pick(digits),
    pick(digits),
    pick(symbols),
    pick(lower),
    pick(digits),
    pick(upper),
    pick(lower),
  ]
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    const tmp = chars[i]
    chars[i] = chars[j]
    chars[j] = tmp
  }
  return chars.join("")
}

function evaluatePasswordStrength(pwd: string): {
  level: 0 | 1 | 2 | 3
  label: string
  tone: "weak" | "fair" | "strong"
} {
  const trimmed = pwd.trim()
  if (!trimmed) return { level: 0, label: "", tone: "weak" }
  if (trimmed.length < 6) {
    return { level: 1, label: "Terlalu pendek (min. 6 karakter)", tone: "weak" }
  }
  let score = 1
  if (trimmed.length >= 10) score += 1
  if (/[A-Z]/.test(trimmed) && /[a-z]/.test(trimmed) && /\d/.test(trimmed)) {
    score += 1
  }
  if (score >= 3) {
    return { level: 3, label: "Kuat", tone: "strong" }
  }
  return { level: 2, label: "Cukup (disarankan kombinasi huruf & angka)", tone: "fair" }
}

export function AdminUserManagement({
  notify,
  onUsersChanged,
}: {
  notify: NotifyFn
  onUsersChanged?: (users: ManagedUserAccount[]) => void
}) {
  const { session } = useAuth()
  const onUsersChangedRef = useRef(onUsersChanged)
  onUsersChangedRef.current = onUsersChanged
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
  const [presetQuery, setPresetQuery] = useState("")
  const [selectedPresetId, setSelectedPresetId] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [copiedPassword, setCopiedPassword] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState("")

  const [deleteTarget, setDeleteTarget] = useState<ManagedUserAccount | null>(null)
  const [deactivateTarget, setDeactivateTarget] =
    useState<ManagedUserAccount | null>(null)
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
        ]),
      ),
    [],
  )

  const leaderUnitOptions = useMemo(
    () => ORGANIZATION_NODES.filter((n) => n.tier <= 2),
    [],
  )

  const filteredPresetNodes = useMemo(() => {
    const q = presetQuery.trim().toLowerCase()
    const pool =
      form.role === "pimpinan"
        ? ORGANIZATION_NODES.filter((n) => n.tier <= 2)
        : ORGANIZATION_NODES
    if (!q) return pool
    return pool.filter((node) =>
      `${node.id} ${node.name} ${node.username} ${node.parentId ?? ""} ${node.bidangId}`
        .toLowerCase()
        .includes(q),
    )
  }, [presetQuery, form.role])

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
      const nextUsers = Array.isArray(payload.users) ? payload.users : []
      setUsers(nextUsers)
      onUsersChangedRef.current?.(nextUsers)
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

  useDialog(
    deactivateTarget !== null,
    () => {
      if (!saving) setDeactivateTarget(null)
    },
    ".admin-user-deactivate-overlay",
  )

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase()
    return users.filter((u) => {
      if (roleFilter && u.role !== roleFilter) return false
      if (statusFilter === "active" && !u.active) return false
      if (statusFilter === "inactive" && u.active) return false
      if (!q) return true
      const mapped =
        u.role === "admin" ||
        Boolean(getOrganizationNode(u.subUnit || u.parentUnit))
      const hay = [
        u.username,
        u.displayName,
        u.parentUnit ?? "",
        u.subUnit ?? "",
        ROLE_LABELS[u.role],
        mapped ? "terpetakan" : "belum dipetakan",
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
    let unmappedCount = 0
    for (const u of users) {
      if (u.role === "staff") staffCount += 1
      else leaderOrAdminCount += 1
      if (!u.active) inactiveCount += 1
      if (
        u.role !== "admin" &&
        !getOrganizationNode(u.subUnit || u.parentUnit)
      ) {
        unmappedCount += 1
      }
    }
    return {
      total: users.length,
      staffCount,
      leaderOrAdminCount,
      inactiveCount,
      unmappedCount,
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
    setPresetQuery("")
    setSelectedPresetId("")
    setShowPassword(false)
    setCopiedPassword(false)
    setFormError("")
    setModalMode("create")
  }

  const openEditModal = (u: ManagedUserAccount) => {
    setForm({
      username: u.username,
      password: "",
      displayName: u.displayName,
      role: u.role,
      parentUnit: u.role === "admin" ? "" : (u.parentUnit ?? ""),
      subUnit: u.role === "admin" ? "Admin" : (u.subUnit ?? ""),
      unitCode: u.unitCode ?? "",
      active: u.active,
    })
    setPresetQuery("")
    setSelectedPresetId("")
    setShowPassword(false)
    setCopiedPassword(false)
    setFormError("")
    setModalMode("edit")
  }

  const handleRoleChange = (nextRole: UserRole) => {
    if (modalMode === "edit" && form.username === session?.username) return
    setFormError("")
    setForm((current) => {
      if (nextRole === "admin") {
        return {
          ...current,
          role: "admin",
          displayName: current.displayName || "Admin",
          subUnit: "Admin",
          parentUnit: "",
          unitCode: "",
        }
      }
      if (current.role === "admin") {
        return {
          ...current,
          role: nextRole,
          displayName: current.displayName === "Admin" ? "" : current.displayName,
          subUnit: "",
          parentUnit: "",
        }
      }
      return {
        ...current,
        role: nextRole,
      }
    })
  }

  const handleApplyOrgPreset = (orgId: string) => {
    setSelectedPresetId(orgId)
    if (!orgId) return
    const node = ORGANIZATION_NODES.find((n) => n.id === orgId)
    if (!node) return
    const nextRole: UserRole = node.tier === 1 ? "pimpinan" : "staff"
    const parentLabel =
      node.parentId && node.parentId !== node.id ? node.parentId : node.bidangId
    setFormError("")
    setForm((current) => ({
      ...current,
      username: node.username,
      displayName: node.name,
      role: nextRole,
      parentUnit: parentLabel,
      subUnit: node.id,
      unitCode: node.officialCode && node.officialCode !== "-" ? node.officialCode : "",
    }))
  }

  const handleGeneratePassword = () => {
    const generated = generateReadablePassword()
    setForm((cur) => ({ ...cur, password: generated }))
    setShowPassword(true)
    setCopiedPassword(false)
    setFormError("")
  }

  const handleCopyPassword = async () => {
    if (!form.password.trim()) return
    try {
      await navigator.clipboard.writeText(form.password.trim())
      setCopiedPassword(true)
      window.setTimeout(() => setCopiedPassword(false), 2200)
    } catch {
      notify("Gagal menyalin otomatis. Salin kata sandi secara manual.", "info")
    }
  }

  const resolvedOrgNode = useMemo(
    () =>
      form.role !== "admin" && form.subUnit.trim()
        ? getOrganizationNode(form.subUnit.trim())
        : undefined,
    [form.role, form.subUnit],
  )

  const leaderDescendantCount = useMemo(
    () =>
      form.role === "pimpinan" && form.subUnit.trim()
        ? getDescendantUnitIds(form.subUnit.trim()).length
        : 0,
    [form.role, form.subUnit],
  )

  const pwdStrength = useMemo(
    () => evaluatePasswordStrength(form.password),
    [form.password],
  )

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setFormError("")

    const username = form.username.trim().toLowerCase()
    const isAdminRole = form.role === "admin"
    const displayName = isAdminRole
      ? "Admin"
      : form.displayName.trim()
    const subUnit = isAdminRole ? "Admin" : form.subUnit.trim()
    const parentUnit = isAdminRole
      ? ""
      : (form.parentUnit || subUnit).trim()
    const unitCode = isAdminRole ? "" : form.unitCode.trim()

    if (modalMode === "create") {
      if (!username) {
        setFormError("Username login wajib diisi.")
        return
      }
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
      setFormError("Nama resmi unit / nama tampilan wajib diisi.")
      return
    }
    if (!isAdminRole && !subUnit) {
      setFormError(
        form.role === "pimpinan"
          ? "Lingkup koordinasi pimpinan wajib dipilih."
          : "Kode / nama unit wajib diisi.",
      )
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
              ...(form.role === "pimpinan" ? { monitoredSubUnits } : {}),
              active: form.active,
              ...(form.password.trim()
                ? { newPassword: form.password.trim() }
                : {}),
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
          ? `Akun @${username} (${displayName}) berhasil dibuat dan disimpan ke server.`
          : `Akun @${username} berhasil diperbarui${form.password.trim() ? " beserta kata sandi barunya (sesi lama dicabut)" : ""}.`,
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

  const commitToggleActive = async (target: ManagedUserAccount) => {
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
        throw new Error(
          payload?.error || `Gagal memperbarui status (HTTP ${res.status}).`,
        )
      }
      notify(
        `Akun @${target.username} ${!target.active ? "diaktifkan kembali" : "dinonaktifkan dan seluruh sesinya dicabut"}.`,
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
        throw new Error(
          payload?.error || `Gagal menghapus akun (HTTP ${res.status}).`,
        )
      }
      notify(
        `Akun @${deleteTarget.username} (${deleteTarget.displayName}) dihapus permanen dari server dan tercatat di log audit.`,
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
            Nonaktif / Belum Dipetakan
            <strong className="stat-num-amber">
              {userSummary.inactiveCount + userSummary.unmappedCount}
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
                  <span>Tambah Akun</span>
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
                  placeholder="Cari username, nama unit, induk unit, atau status pemetaan..."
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
                    <th>UNIT / PEMETAAN</th>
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
                      const mappedNode =
                        u.role === "admin"
                          ? null
                          : getOrganizationNode(u.subUnit || u.parentUnit)
                      return (
                        <tr key={u.username}>
                          <td>
                            <strong className="admin-unit-main">
                              @{u.username}
                            </strong>
                            {isSelf && (
                              <small className="admin-unit-parent">
                                Akun aktif saat ini
                              </small>
                            )}
                          </td>
                          <td>
                            <strong>
                              {u.role === "admin" ? "Admin" : u.displayName}
                            </strong>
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
                            {u.role === "admin" ? (
                              <span className="aum-map-pill is-admin">
                                Pusat Kendali
                              </span>
                            ) : (
                              <div className="aum-unit-cell">
                                <strong>{u.subUnit || u.parentUnit}</strong>
                                {u.parentUnit && u.parentUnit !== u.subUnit && (
                                  <small className="admin-unit-parent">
                                    {u.parentUnit}
                                  </small>
                                )}
                                <span
                                  className={`aum-map-pill ${mappedNode ? "is-mapped" : "is-unmapped"}`}
                                >
                                  {mappedNode ? "Terpetakan" : "Belum dipetakan"}
                                </span>
                              </div>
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
                                onClick={() => {
                                  if (u.active) {
                                    setDeactivateTarget(u)
                                  } else {
                                    void commitToggleActive(u)
                                  }
                                }}
                              >
                                <Icon
                                  name={u.active ? "lock" : "check"}
                                  size={15}
                                />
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
                          <strong>
                            Tidak ada akun yang cocok dengan pencarian
                          </strong>
                          <span>
                            Ubah kata kunci atau reset filter peran/status di
                            atas.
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
                            {ROLE_LABELS[log.actorRole as UserRole] ??
                              log.actorRole}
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
          <form
            className="aum-modal"
            noValidate
            onSubmit={handleSubmitForm}
          >
            <header className="aum-modal-head">
              <div className="aum-modal-head-left">
                <span className="aum-modal-badge" aria-hidden="true">
                  <Icon
                    name={modalMode === "create" ? "users" : "edit"}
                    size={20}
                  />
                </span>
                <div>
                  <h2 id="admin-user-modal-title">
                    {modalMode === "create"
                      ? "Tambah Akun Pengguna"
                      : `Kelola Akun · @${form.username}`}
                  </h2>
                  <p>
                    {modalMode === "create"
                      ? "Daftarkan akun unit, pimpinan, atau admin ke database server SIPETRI."
                      : "Perbarui identitas unit, cakupan koordinasi, atau reset kata sandi."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="aum-modal-close"
                aria-label="Tutup dialog akun"
                disabled={saving}
                onClick={() => setModalMode(null)}
              >
                <Icon name="x" size={18} />
              </button>
            </header>

            <div className="aum-modal-body" data-lenis-prevent>
              {formError && (
                <div className="aum-form-error" role="alert">
                  <Icon name="alert" size={16} />
                  <span>{formError}</span>
                </div>
              )}

              <section className="aum-section" aria-labelledby="aum-sec-role">
                <div className="aum-section-head">
                  <span className="aum-section-kicker" id="aum-sec-role">
                    1. PERAN AKSES
                  </span>
                  {modalMode === "edit" &&
                    form.username === session?.username && (
                      <span className="aum-section-note">
                        Peran akun sendiri terkunci
                      </span>
                    )}
                </div>
                <div
                  className="aum-role-grid"
                  role="radiogroup"
                  aria-labelledby="aum-sec-role"
                >
                  {ROLE_CARDS.map((card) => {
                    const selected = form.role === card.value
                    const disabled =
                      modalMode === "edit" &&
                      form.username === session?.username
                    return (
                      <button
                        key={card.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={disabled}
                        className={`aum-role-card${selected ? " is-selected" : ""}`}
                        onClick={() => handleRoleChange(card.value)}
                      >
                        <div className="aum-role-card-top">
                          <span className="aum-role-icon" aria-hidden="true">
                            <Icon name={card.icon} size={16} />
                          </span>
                          <span className="aum-role-radio" aria-hidden="true" />
                        </div>
                        <strong>{card.title}</strong>
                        <small>{card.desc}</small>
                      </button>
                    )
                  })}
                </div>
              </section>

              <section className="aum-section" aria-labelledby="aum-sec-identity">
                <div className="aum-section-head">
                  <span className="aum-section-kicker" id="aum-sec-identity">
                    2. IDENTITAS &amp; STRUKTUR ORGANISASI
                  </span>
                </div>

                {modalMode === "create" && form.role !== "admin" && (
                  <div className="aum-preset-box">
                    <div className="aum-preset-head">
                      <label htmlFor="admin-user-org-preset">
                        Isi Cepat dari Struktur ITPLN (Opsional)
                      </label>
                      {selectedPresetId && (
                        <button
                          type="button"
                          className="aum-link-reset"
                          onClick={() => {
                            setSelectedPresetId("")
                            setPresetQuery("")
                            setForm((cur) => ({
                              ...EMPTY_FORM,
                              role: cur.role,
                              password: cur.password,
                            }))
                          }}
                        >
                          Kosongkan isian
                        </button>
                      )}
                    </div>
                    <div className="aum-preset-controls">
                      <label
                        className="aum-preset-search"
                        htmlFor="admin-user-preset-search"
                      >
                        <Icon name="search" size={14} />
                        <input
                          id="admin-user-preset-search"
                          type="search"
                          placeholder="Cari kode/nama unit (mis. BPTI, S1-TI, WR I)..."
                          value={presetQuery}
                          onChange={(e) => setPresetQuery(e.target.value)}
                        />
                      </label>
                      <select
                        id="admin-user-org-preset"
                        aria-label="Pilih unit bawaan ITPLN"
                        value={selectedPresetId}
                        onChange={(e) => handleApplyOrgPreset(e.target.value)}
                      >
                        <option value="">
                          Pilih unit bawaan ({filteredPresetNodes.length}{" "}
                          tersedia)...
                        </option>
                        {filteredPresetNodes.map((node) => (
                          <option key={node.id} value={node.id}>
                            {node.id} · {node.name} (@{node.username})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div className="aum-grid-2">
                  <div className="aum-field">
                    <label htmlFor="admin-user-username">
                      Username Login <b aria-hidden="true">*</b>
                    </label>
                    <div
                      className={`aum-input-prefix${modalMode === "edit" ? " is-locked" : ""}`}
                    >
                      <span aria-hidden="true">@</span>
                      <input
                        id="admin-user-username"
                        type="text"
                        disabled={modalMode === "edit"}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="contoh: bpti atau s1-ti"
                        value={form.username}
                        onChange={(e) => {
                          setFormError("")
                          setForm((cur) => ({
                            ...cur,
                            username: e.target.value.toLowerCase(),
                          }))
                        }}
                      />
                      {modalMode === "edit" && (
                        <small className="aum-locked-tag">Terkunci</small>
                      )}
                    </div>
                    <small className="aum-field-hint">
                      2-64 karakter huruf kecil, angka, titik, -, atau _
                    </small>
                  </div>

                  {form.role !== "admin" ? (
                    <div className="aum-field">
                      <label htmlFor="admin-user-unitcode">
                        Kode Resmi Unit (Opsional)
                      </label>
                      <input
                        id="admin-user-unitcode"
                        type="text"
                        maxLength={24}
                        placeholder="Contoh: A01, B12, atau F04"
                        value={form.unitCode}
                        onChange={(e) =>
                          setForm((cur) => ({
                            ...cur,
                            unitCode: e.target.value,
                          }))
                        }
                      />
                      <small className="aum-field-hint">
                        Kode surat atau kode organisasi ITPLN bila ada
                      </small>
                    </div>
                  ) : (
                    <div className="aum-field">
                      <label htmlFor="admin-user-display-readonly">
                        Nama Tampilan Sistem
                      </label>
                      <input
                        id="admin-user-display-readonly"
                        type="text"
                        value="Admin"
                        disabled
                      />
                      <small className="aum-field-hint">
                        Akun Admin selalu tampil seragam sebagai &quot;Admin&quot;
                      </small>
                    </div>
                  )}

                  {form.role !== "admin" && (
                    <div className="aum-field is-full">
                      <div className="aum-label-row">
                        <label htmlFor="admin-user-display">
                          Nama Resmi Unit / Nama Tampilan{" "}
                          <b aria-hidden="true">*</b>
                        </label>
                        <small className="aum-char-count">
                          {form.displayName.length}/140
                        </small>
                      </div>
                      <input
                        id="admin-user-display"
                        type="text"
                        maxLength={140}
                        placeholder="Contoh: Bagian Pengembangan Teknologi Informasi"
                        value={form.displayName}
                        onChange={(e) => {
                          setFormError("")
                          setForm((cur) => ({
                            ...cur,
                            displayName: e.target.value,
                          }))
                        }}
                      />
                    </div>
                  )}

                  {form.role === "staff" && (
                    <>
                      <div className="aum-field">
                        <label htmlFor="admin-user-subunit">
                          Kode / Singkatan Unit <b aria-hidden="true">*</b>
                        </label>
                        <input
                          id="admin-user-subunit"
                          type="text"
                          maxLength={80}
                          placeholder="Contoh: BPTI atau Prodi S1-TI"
                          value={form.subUnit}
                          onChange={(e) => {
                            setFormError("")
                            setForm((cur) => ({
                              ...cur,
                              subUnit: e.target.value,
                            }))
                          }}
                        />
                      </div>

                      <div className="aum-field">
                        <label htmlFor="admin-user-parent">
                          Induk Unit / Fakultas / Bidang
                        </label>
                        <input
                          id="admin-user-parent"
                          type="text"
                          list="admin-parent-unit-list"
                          maxLength={80}
                          placeholder="Contoh: FTEN, PMA, atau WR I"
                          value={form.parentUnit}
                          onChange={(e) =>
                            setForm((cur) => ({
                              ...cur,
                              parentUnit: e.target.value,
                            }))
                          }
                        />
                        <datalist id="admin-parent-unit-list">
                          {parentUnitNames.map((name) => (
                            <option key={name} value={name} />
                          ))}
                        </datalist>
                      </div>
                    </>
                  )}

                  {form.role === "pimpinan" && (
                    <>
                      <div className="aum-field">
                        <label htmlFor="admin-user-leader">
                          Lingkup Koordinasi Pimpinan{" "}
                          <b aria-hidden="true">*</b>
                        </label>
                        <select
                          id="admin-user-leader"
                          value={form.subUnit}
                          onChange={(e) => {
                            const nextId = e.target.value
                            const node = ORGANIZATION_NODES.find(
                              (n) => n.id === nextId,
                            )
                            setFormError("")
                            setForm((cur) => ({
                              ...cur,
                              subUnit: nextId,
                              parentUnit:
                                node?.parentId || node?.bidangId || cur.parentUnit,
                              displayName:
                                cur.displayName || node?.name || "",
                            }))
                          }}
                        >
                          <option value="">Pilih lingkup koordinasi...</option>
                          {leaderUnitOptions.map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.id} · {n.name}
                            </option>
                          ))}
                        </select>
                        {form.subUnit && (
                          <small className="aum-field-hint">
                            Memantau {leaderDescendantCount} unit naungan secara
                            otomatis
                          </small>
                        )}
                      </div>

                      <div className="aum-field">
                        <label htmlFor="admin-user-parent">
                          Induk / Atasan Langsung
                        </label>
                        <input
                          id="admin-user-parent"
                          type="text"
                          list="admin-parent-unit-list"
                          maxLength={80}
                          placeholder="Contoh: Rektor"
                          value={form.parentUnit}
                          onChange={(e) =>
                            setForm((cur) => ({
                              ...cur,
                              parentUnit: e.target.value,
                            }))
                          }
                        />
                        <datalist id="admin-parent-unit-list">
                          {parentUnitNames.map((name) => (
                            <option key={name} value={name} />
                          ))}
                        </datalist>
                      </div>
                    </>
                  )}
                </div>

                {form.role !== "admin" && form.subUnit.trim() !== "" && (
                  <div
                    className={`aum-mapping-card ${resolvedOrgNode ? "is-mapped" : "is-unmapped"}`}
                    role="status"
                  >
                    <Icon
                      name={resolvedOrgNode ? "check" : "alert"}
                      size={16}
                    />
                    <div>
                      <strong>
                        {resolvedOrgNode
                          ? `Terpetakan di Struktur ITPLN (${resolvedOrgNode.bidangId})`
                          : "Unit Baru (Belum Dipetakan di Struktur Bawaan)"}
                      </strong>
                      <span>
                        {resolvedOrgNode
                          ? `Otomatis masuk grafik kepatuhan, matriks tahunan, dan monitoring keterlambatan di bawah ${resolvedOrgNode.parentId || resolvedOrgNode.bidangId}.`
                          : "Akun tetap dapat menyusun SK dan Laporan Triwulan penuh, serta tampil dengan label 'Belum dipetakan' di Monitoring."}
                      </span>
                    </div>
                  </div>
                )}

                {form.role === "admin" && (
                  <div className="aum-mapping-card is-mapped">
                    <Icon name="shield" size={16} />
                    <div>
                      <strong>Akses Penuh Pusat Kendali Admin</strong>
                      <span>
                        Dapat memverifikasi dokumen, mengatur periode WIB,
                        mengelola Master SS, dan mengaudit seluruh akun.
                      </span>
                    </div>
                  </div>
                )}
              </section>

              <section className="aum-section" aria-labelledby="aum-sec-security">
                <div className="aum-section-head">
                  <span className="aum-section-kicker" id="aum-sec-security">
                    3. KEAMANAN &amp; KATA SANDI
                  </span>
                </div>

                <div className="aum-field">
                  <div className="aum-label-row">
                    <label htmlFor="admin-user-password">
                      {modalMode === "create" ? (
                        <>
                          Kata Sandi Awal <b aria-hidden="true">*</b>
                        </>
                      ) : (
                        "Reset Kata Sandi Baru (Opsional)"
                      )}
                    </label>
                    <div className="aum-pwd-tools">
                      <button
                        type="button"
                        className="aum-tool-btn"
                        onClick={handleGeneratePassword}
                      >
                        Buat Sandi Acak
                      </button>
                      {form.password.trim() !== "" && (
                        <button
                          type="button"
                          className="aum-tool-btn"
                          onClick={() => void handleCopyPassword()}
                        >
                          {copiedPassword ? "Tersalin" : "Salin"}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="aum-password-box">
                    <input
                      id="admin-user-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder={
                        modalMode === "create"
                          ? "Minimal 6 karakter (atau klik Buat Sandi Acak)"
                          : "Kosongkan bila tidak ingin mengubah kata sandi"
                      }
                      value={form.password}
                      onChange={(e) => {
                        setFormError("")
                        setForm((cur) => ({ ...cur, password: e.target.value }))
                      }}
                    />
                    <button
                      type="button"
                      className="aum-eye-btn"
                      aria-label={
                        showPassword
                          ? "Sembunyikan kata sandi"
                          : "Tampilkan kata sandi"
                      }
                      onClick={() => setShowPassword((prev) => !prev)}
                    >
                      <Icon name="eye" size={16} />
                      <span>{showPassword ? "Tutup" : "Lihat"}</span>
                    </button>
                  </div>

                  {pwdStrength.level > 0 && (
                    <div className={`aum-pwd-strength is-${pwdStrength.tone}`}>
                      <div className="aum-pwd-bars" aria-hidden="true">
                        <span className={pwdStrength.level >= 1 ? "on" : ""} />
                        <span className={pwdStrength.level >= 2 ? "on" : ""} />
                        <span className={pwdStrength.level >= 3 ? "on" : ""} />
                      </div>
                      <small>{pwdStrength.label}</small>
                    </div>
                  )}
                </div>

                {modalMode === "edit" && form.username !== session?.username && (
                  <label className="aum-status-toggle">
                    <input
                      type="checkbox"
                      checked={form.active}
                      onChange={(e) =>
                        setForm((cur) => ({ ...cur, active: e.target.checked }))
                      }
                    />
                    <div>
                      <strong>Akun aktif dan diizinkan masuk ke SIPETRI</strong>
                      <small>
                        Menonaktifkan akun akan langsung mencabut sesi aktifnya.
                      </small>
                    </div>
                  </label>
                )}
              </section>
            </div>

            <footer className="aum-modal-foot">
              <span className="aum-foot-note">
                Tersimpan di server database &amp; dicatat pada Log Audit.
              </span>
              <div className="aum-foot-actions">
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
                  className="aum-submit-btn"
                  disabled={saving}
                >
                  {saving
                    ? "Menyimpan..."
                    : modalMode === "create"
                      ? "Buat Akun"
                      : "Simpan Perubahan"}
                </button>
              </div>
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

      {deactivateTarget && (
        <div
          className="submit-success-overlay admin-user-deactivate-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-user-deactivate-title"
        >
          <div className="admin-undo-dialog">
            <header className="admin-undo-head">
              <span className="admin-undo-icon" aria-hidden="true">
                <Icon name="lock" size={20} />
              </span>
              <div>
                <h2 id="admin-user-deactivate-title">Nonaktifkan Akun?</h2>
                <p>
                  @{deactivateTarget.username} · {deactivateTarget.displayName}
                </p>
              </div>
            </header>
            <p className="admin-undo-copy">
              Akun <strong>@{deactivateTarget.username}</strong> tidak akan dapat
              masuk ke SIPETRI dan seluruh sesi aktifnya di perangkat lain akan
              langsung dicabut. Akun tetap dapat diaktifkan kembali kapan saja.
            </p>
            <footer className="admin-undo-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setDeactivateTarget(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="admin-undo-confirm-btn"
                onClick={() => {
                  const target = deactivateTarget
                  setDeactivateTarget(null)
                  void commitToggleActive(target)
                }}
              >
                <Icon name="lock" size={15} />
                <span>Ya, Nonaktifkan Akun</span>
              </button>
            </footer>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup konfirmasi nonaktifkan akun"
            onClick={() => setDeactivateTarget(null)}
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
                  @{deleteTarget.username} · {deleteTarget.displayName}
                </p>
              </div>
            </header>
            <p className="admin-undo-copy">
              Akun <strong>@{deleteTarget.username}</strong> akan dihapus
              permanen dari database server dan tidak lagi dapat digunakan untuk
              masuk. Riwayat dokumen pelaporan unit tetap tersimpan, dan Admin
              dapat membuat ulang akun dengan kata sandi baru kapan saja.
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

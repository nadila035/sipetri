import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useAuth } from "../AuthContext"
import { DIRECTORY_SYNC_CHANNEL, useReporting } from "../ReportingContext"
import type {
  AuditLogEntry,
  ManagedUserAccount,
  NotifyFn,
  UserRole,
} from "../types"
import {
  getDescendantUnitIds,
  getHierarchyPath,
  getOrganizationNode,
  getValidParentUnitOptions,
  isLeaderUnit,
  ORGANIZATION_NODES,
  syncDynamicOrganizationNodes,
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

function broadcastDirectoryChanged() {
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const ch = new BroadcastChannel(DIRECTORY_SYNC_CHANNEL)
      ch.postMessage({ type: "directory_changed", at: Date.now() })
      ch.close()
    } catch {
      // Ignore BroadcastChannel restrictions.
    }
  }
  try {
    localStorage.setItem(DIRECTORY_SYNC_CHANNEL, String(Date.now()))
  } catch {
    // Ignore storage restrictions.
  }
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
  master_goal_activated: "Aktifkan Master SS",
  master_goal_deactivated: "Nonaktifkan Master SS",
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

function getAccountInitials(
  username: string,
  displayName: string,
  role: UserRole,
): string {
  if (role === "admin") return "AD"
  const words = (displayName || username)
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase()
  }
  const single = words[0] || username || "U"
  return single.slice(0, 2).toUpperCase()
}

function isAccountMapped(u: ManagedUserAccount): boolean {
  if (u.role === "admin") return true
  const sub = (u.subUnit ?? "").trim()
  const parent = (u.parentUnit ?? "").trim()
  if (sub === "Rektor") return true
  if (parent && parent.toLowerCase() !== sub.toLowerCase()) {
    return Boolean(getOrganizationNode(parent))
  }
  if (sub) {
    const node = getOrganizationNode(sub)
    if (!node) return false
    return node.id === "Rektor" || Boolean(node.parentId || node.bidangId)
  }
  return false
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
  const { directoryVersion } = useReporting()
  const onUsersChangedRef = useRef(onUsersChanged)
  onUsersChangedRef.current = onUsersChanged
  const [activeTab, setActiveTab] = useState<ManagementTab>("users")

  const [users, setUsers] = useState<ManagedUserAccount[]>([])
  const usersRef = useRef<ManagedUserAccount[]>(users)
  usersRef.current = users
  const [usersLoading, setUsersLoading] = useState(true)
  const [usersError, setUsersError] = useState("")
  const [userQuery, setUserQuery] = useState("")
  const [roleFilter, setRoleFilter] = useState<"" | UserRole>("")
  const [statusFilter, setStatusFilter] = useState<"" | "active" | "inactive">("")
  const [mappingFilter, setMappingFilter] = useState<
    "" | "mapped" | "unmapped"
  >("")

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
  const savingRef = useRef(false)
  const deletingRef = useRef(false)
  const usersReqSeqRef = useRef(0)
  const auditReqSeqRef = useRef(0)

  const validParentOptions = useMemo(() => {
    void users
    void directoryVersion
    return getValidParentUnitOptions()
  }, [users, directoryVersion])

  const leaderUnitOptions = useMemo(() => {
    void users
    void directoryVersion
    return ORGANIZATION_NODES.filter((n) => isLeaderUnit(n.id))
  }, [users, directoryVersion])

  const selectableParentOptions = useMemo(() => {
    const currentSub = form.subUnit.trim().toLowerCase()
    return validParentOptions.filter(
      (n) => n.id.toLowerCase() !== currentSub || n.id === "Rektor",
    )
  }, [validParentOptions, form.subUnit])

  const filteredPresetNodes = useMemo(() => {
    const q = presetQuery.trim().toLowerCase()
    const pool =
      form.role === "pimpinan"
        ? ORGANIZATION_NODES.filter((n) => isLeaderUnit(n.id))
        : ORGANIZATION_NODES
    if (!q) return pool
    return pool.filter((node) =>
      `${node.id} ${node.name} ${node.username} ${node.parentId ?? ""} ${node.bidangId}`
        .toLowerCase()
        .includes(q),
    )
  }, [presetQuery, form.role])

  const loadUsers = useCallback(async () => {
    const seq = ++usersReqSeqRef.current
    setUsersLoading(true)
    setUsersError("")
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 20_000)
    try {
      const res = await fetch("/api/admin/users", {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      })
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; users?: ManagedUserAccount[]; error?: string }
        | null
      if (seq !== usersReqSeqRef.current) return
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error || `Gagal memuat daftar akun (HTTP ${res.status}).`,
        )
      }
      const nextUsers = Array.isArray(payload.users) ? payload.users : []
      syncDynamicOrganizationNodes(nextUsers)
      setUsers(nextUsers)
      onUsersChangedRef.current?.(nextUsers)
    } catch (err) {
      if (seq !== usersReqSeqRef.current) return
      setUsersError(
        err instanceof Error && err.name === "AbortError"
          ? "Permintaan daftar akun melebihi batas waktu (20 detik). Coba muat ulang."
          : err instanceof Error
            ? err.message
            : "Gagal terhubung ke server akun.",
      )
    } finally {
      window.clearTimeout(timer)
      if (seq === usersReqSeqRef.current) {
        setUsersLoading(false)
      }
    }
  }, [])

  const loadAuditLogs = useCallback(async () => {
    const seq = ++auditReqSeqRef.current
    setAuditLoading(true)
    setAuditError("")
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 20_000)
    try {
      const res = await fetch("/api/admin/audit-logs?limit=250", {
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      })
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; logs?: AuditLogEntry[]; error?: string }
        | null
      if (seq !== auditReqSeqRef.current) return
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error || `Gagal memuat log audit (HTTP ${res.status}).`,
        )
      }
      setAuditLogs(Array.isArray(payload.logs) ? payload.logs : [])
    } catch (err) {
      if (seq !== auditReqSeqRef.current) return
      setAuditError(
        err instanceof Error && err.name === "AbortError"
          ? "Permintaan log audit melebihi batas waktu (20 detik). Coba muat ulang."
          : err instanceof Error
            ? err.message
            : "Gagal terhubung ke server log audit.",
      )
    } finally {
      window.clearTimeout(timer)
      if (seq === auditReqSeqRef.current) {
        setAuditLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (activeTab === "audit") {
      void loadAuditLogs()
    } else {
      void loadUsers()
    }
  }, [activeTab, loadAuditLogs, loadUsers])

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
      const mapped = isAccountMapped(u)
      if (mappingFilter === "mapped" && !mapped) return false
      if (mappingFilter === "unmapped" && mapped) return false
      if (!q) return true
      const hay = [
        u.username,
        u.displayName,
        u.parentUnit ?? "",
        u.subUnit ?? "",
        u.unitCode ?? "",
        ROLE_LABELS[u.role],
        mapped ? "terpetakan" : "belum dipetakan",
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(q)
    })
  }, [users, directoryVersion, userQuery, roleFilter, statusFilter, mappingFilter])

  const hasActiveUserFilters = Boolean(
    userQuery.trim() || roleFilter || statusFilter || mappingFilter,
  )

  const hasActiveAuditFilters = Boolean(auditQuery.trim() || auditActionFilter)

  const userSummary = useMemo(() => {
    let staffCount = 0
    let leaderOrAdminCount = 0
    let adminCount = 0
    let inactiveCount = 0
    let unmappedCount = 0
    let attentionCount = 0
    for (const u of users) {
      if (u.role === "staff") staffCount += 1
      else leaderOrAdminCount += 1
      if (u.role === "admin") adminCount += 1
      const isInactive = !u.active
      const isUnmapped = !isAccountMapped(u)
      if (isInactive) inactiveCount += 1
      if (isUnmapped) unmappedCount += 1
      if (isInactive || isUnmapped) attentionCount += 1
    }
    return {
      total: users.length,
      staffCount,
      leaderOrAdminCount,
      adminCount,
      inactiveCount,
      unmappedCount,
      attentionCount,
    }
  }, [users, directoryVersion])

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
    const nextRole: UserRole = isLeaderUnit(node.id) ? "pimpinan" : "staff"
    const parentLabel =
      node.id === "Rektor"
        ? "Rektor"
        : node.parentId && node.parentId !== node.id
          ? node.parentId
          : node.bidangId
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

  const resolvedParentNode = useMemo(() => {
    if (form.role === "admin") return undefined
    const p = form.parentUnit.trim()
    return p ? getOrganizationNode(p) : undefined
  }, [form.role, form.parentUnit])

  const ancestorChainPreview = useMemo(() => {
    if (form.role === "admin") return []
    const sub = form.subUnit.trim()
    if (sub === "Rektor") return ["Rektor"]
    const parent = form.parentUnit.trim()
    if (!parent) return sub ? [sub] : []
    const base = getHierarchyPath(parent)
    const chain = base.length > 0 ? [...base] : [parent]
    if (
      sub &&
      !chain.some((item) => item.toLowerCase() === sub.toLowerCase())
    ) {
      chain.push(sub)
    }
    return chain
  }, [form.role, form.subUnit, form.parentUnit])

  const isFormMappingValid = useMemo(() => {
    if (form.role === "admin") return true
    const sub = form.subUnit.trim()
    if (sub === "Rektor") return true
    const parent = form.parentUnit.trim()
    if (!parent) return false
    if (sub && parent.toLowerCase() === sub.toLowerCase()) return false
    return Boolean(resolvedParentNode)
  }, [form.role, form.subUnit, form.parentUnit, resolvedParentNode])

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
    if (savingRef.current || saving) return
    setFormError("")

    const username = form.username.trim().toLowerCase()
    const isAdminRole = form.role === "admin"
    const displayName = isAdminRole
      ? "Admin"
      : form.displayName.trim()
    const subUnit = isAdminRole ? "Admin" : form.subUnit.trim()
    const isRektorAccount = !isAdminRole && subUnit === "Rektor"
    const parentUnit = isAdminRole
      ? ""
      : isRektorAccount
        ? "Rektor"
        : form.parentUnit.trim()
    const unitCode = isAdminRole ? "" : form.unitCode.trim()

    if (modalMode === "create") {
      if (!username) {
        setFormError("Username login wajib diisi.")
        return
      }
      if (!/^[a-z0-9._-]{2,40}$/.test(username)) {
        setFormError(
          "Username harus 2-40 karakter (huruf kecil, angka, titik, garis bawah, atau tanda hubung).",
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
    if (!isAdminRole && !isRektorAccount && !parentUnit) {
      setFormError(
        "Induk unit / atasan langsung wajib dipilih agar akun terpetakan ke Dashboard, Monitoring, Pantauan Pimpinan, Riwayat, dan Reminder.",
      )
      return
    }
    if (
      !isAdminRole &&
      !isRektorAccount &&
      parentUnit.toLowerCase() === subUnit.toLowerCase()
    ) {
      setFormError("Induk unit / atasan tidak boleh sama dengan unit itu sendiri.")
      return
    }

    const monitoredSubUnits =
      form.role === "pimpinan" ? getDescendantUnitIds(subUnit) : []
    const hierarchyPath = isAdminRole
      ? []
      : isRektorAccount
        ? ["Rektor"]
        : (() => {
            const base = getHierarchyPath(parentUnit)
            const chain = base.length > 0 ? [...base] : [parentUnit]
            if (
              !chain.some((item) => item.toLowerCase() === subUnit.toLowerCase())
            ) {
              chain.push(subUnit)
            }
            return chain
          })()

    savingRef.current = true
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
              ...(hierarchyPath.length > 0 ? { hierarchyPath } : {}),
              ...(unitCode ? { unitCode } : {}),
              ...(monitoredSubUnits.length > 0 ? { monitoredSubUnits } : {}),
              active: form.active,
            }
          : {
              displayName,
              role: form.role,
              parentUnit,
              subUnit,
              ...(hierarchyPath.length > 0 ? { hierarchyPath } : {}),
              ...(unitCode ? { unitCode } : {}),
              ...(form.role === "pimpinan" ? { monitoredSubUnits } : {}),
              active: form.active,
              ...(form.password.trim()
                ? { newPassword: form.password.trim() }
                : {}),
            }

      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 25_000)
      const res = await fetch(endpoint, {
        method,
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      }).finally(() => window.clearTimeout(timer))
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; user?: ManagedUserAccount; error?: string }
        | null
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error || `Gagal menyimpan akun (HTTP ${res.status}).`,
        )
      }

      if (payload.user) {
        const savedUser = payload.user
        const prevList = usersRef.current
        const exists = prevList.some(
          (u) => u.username.toLowerCase() === savedUser.username.toLowerCase(),
        )
        const reconciled = exists
          ? prevList.map((u) =>
              u.username.toLowerCase() === savedUser.username.toLowerCase()
                ? savedUser
                : u,
            )
          : [...prevList, savedUser]
        usersRef.current = reconciled
        setUsers(reconciled)
        syncDynamicOrganizationNodes(reconciled)
        onUsersChangedRef.current?.(reconciled)
      }
      broadcastDirectoryChanged()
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
        err instanceof Error && err.name === "AbortError"
          ? "Permintaan ke server melebihi batas waktu (25 detik). Periksa koneksi lalu coba lagi."
          : err instanceof Error
            ? err.message
            : "Gagal menyimpan data akun.",
      )
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const commitToggleActive = async (target: ManagedUserAccount) => {
    if (target.username === session?.username || savingRef.current || saving) {
      return false
    }
    savingRef.current = true
    setSaving(true)
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 25_000)
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(target.username)}`,
        {
          method: "PUT",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ active: !target.active }),
          signal: controller.signal,
        },
      )
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; user?: ManagedUserAccount; error?: string }
        | null
      if (!res.ok || !payload?.ok) {
        throw new Error(
          payload?.error || `Gagal memperbarui status (HTTP ${res.status}).`,
        )
      }
      const reconciled = usersRef.current.map((u) =>
        u.username.toLowerCase() === target.username.toLowerCase()
          ? payload.user ?? { ...u, active: !target.active }
          : u,
      )
      usersRef.current = reconciled
      setUsers(reconciled)
      syncDynamicOrganizationNodes(reconciled)
      onUsersChangedRef.current?.(reconciled)
      broadcastDirectoryChanged()
      notify(
        `Akun @${target.username} ${!target.active ? "diaktifkan kembali" : "dinonaktifkan dan seluruh sesinya dicabut"}.`,
      )
      await loadUsers()
      if (activeTab === "audit") void loadAuditLogs()
      return true
    } catch (err) {
      notify(
        err instanceof Error && err.name === "AbortError"
          ? "Permintaan ke server melebihi batas waktu (25 detik). Periksa koneksi lalu coba lagi."
          : err instanceof Error
            ? err.message
            : "Gagal mengubah status akun.",
        "error",
      )
      return false
    } finally {
      window.clearTimeout(timer)
      savingRef.current = false
      setSaving(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingRef.current || deleting) return
    deletingRef.current = true
    setDeleting(true)
    const removedUsername = deleteTarget.username
    const removedDisplayName = deleteTarget.displayName
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 25_000)
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(removedUsername)}`,
        {
          method: "DELETE",
          credentials: "include",
          headers: { Accept: "application/json" },
          signal: controller.signal,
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
      const reconciled = usersRef.current.filter(
        (u) => u.username.toLowerCase() !== removedUsername.toLowerCase(),
      )
      usersRef.current = reconciled
      setUsers(reconciled)
      syncDynamicOrganizationNodes(reconciled)
      onUsersChangedRef.current?.(reconciled)
      broadcastDirectoryChanged()
      notify(
        `Akun @${removedUsername} (${removedDisplayName}) dihapus permanen dari server dan tercatat di log audit.`,
        "info",
      )
      setDeleteTarget(null)
      await loadUsers()
      if (activeTab === "audit") void loadAuditLogs()
    } catch (err) {
      notify(
        err instanceof Error && err.name === "AbortError"
          ? "Permintaan ke server melebihi batas waktu (25 detik). Periksa koneksi lalu coba lagi."
          : err instanceof Error
            ? err.message
            : "Gagal menghapus akun.",
        "error",
      )
    } finally {
      window.clearTimeout(timer)
      deletingRef.current = false
      setDeleting(false)
    }
  }

  return (
    <div className="admin-user-mgmt aum-page">
      <div className="aum-kpi-grid" aria-label="Ringkasan akun pengguna">
        <article className="aum-kpi-card">
          <div className="aum-kpi-top">
            <span className="aum-kpi-label">Total Akun Terdaftar</span>
            <span className="aum-kpi-icon is-neutral" aria-hidden="true">
              <Icon name="users" size={16} />
            </span>
          </div>
          <strong className="aum-kpi-value">{userSummary.total}</strong>
          <small className="aum-kpi-meta">
            {userSummary.total - userSummary.adminCount} unit/pimpinan ·{" "}
            {userSummary.adminCount} admin
          </small>
        </article>

        <article className="aum-kpi-card">
          <div className="aum-kpi-top">
            <span className="aum-kpi-label">Akun Unit Pelapor</span>
            <span className="aum-kpi-icon is-blue" aria-hidden="true">
              <Icon name="target" size={16} />
            </span>
          </div>
          <strong className="aum-kpi-value is-blue">
            {userSummary.staffCount}
          </strong>
          <small className="aum-kpi-meta">Penyusun SK &amp; Laporan Triwulan</small>
        </article>

        <article className="aum-kpi-card">
          <div className="aum-kpi-top">
            <span className="aum-kpi-label">Pimpinan &amp; Admin</span>
            <span className="aum-kpi-icon is-green" aria-hidden="true">
              <Icon name="shield" size={16} />
            </span>
          </div>
          <strong className="aum-kpi-value is-green">
            {userSummary.leaderOrAdminCount}
          </strong>
          <small className="aum-kpi-meta">
            {userSummary.leaderOrAdminCount - userSummary.adminCount} pimpinan ·{" "}
            {userSummary.adminCount} admin
          </small>
        </article>

        <article className="aum-kpi-card">
          <div className="aum-kpi-top">
            <span className="aum-kpi-label">Nonaktif / Belum Dipetakan</span>
            <span
              className={`aum-kpi-icon ${userSummary.attentionCount > 0 ? "is-amber" : "is-neutral"}`}
              aria-hidden="true"
            >
              <Icon name="alert" size={16} />
            </span>
          </div>
          <strong
            className={`aum-kpi-value ${userSummary.attentionCount > 0 ? "is-amber" : ""}`}
          >
            {userSummary.attentionCount}
          </strong>
          <small className="aum-kpi-meta">
            {userSummary.inactiveCount} nonaktif · {userSummary.unmappedCount}{" "}
            belum dipetakan
          </small>
        </article>
      </div>

      <section className="aum-panel">
        <div className="aum-toolbar">
          <div
            className="aum-tabs"
            role="tablist"
            aria-label="Submenu manajemen akun"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "users"}
              className={`aum-tab${activeTab === "users" ? " is-active" : ""}`}
              onClick={() => setActiveTab("users")}
            >
              <span>Daftar Akun</span>
              <span className="aum-tab-count">{users.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "audit"}
              className={`aum-tab${activeTab === "audit" ? " is-active" : ""}`}
              onClick={() => setActiveTab("audit")}
            >
              <Icon name="history" size={14} />
              <span>Log Audit Aktivitas</span>
            </button>
          </div>

          <div className="aum-toolbar-actions">
            {activeTab === "users" ? (
              <>
                <button
                  type="button"
                  className="aum-btn-secondary"
                  onClick={() => void loadUsers()}
                  disabled={usersLoading}
                >
                  <Icon name="rotateCcw" size={15} />
                  <span>{usersLoading ? "Memuat..." : "Muat Ulang"}</span>
                </button>
                <button
                  type="button"
                  className="aum-btn-primary"
                  onClick={openCreateModal}
                >
                  <Icon name="plus" size={15} />
                  <span>Tambah Akun</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="aum-btn-secondary"
                onClick={() => void loadAuditLogs()}
                disabled={auditLoading}
              >
                <Icon name="rotateCcw" size={15} />
                <span>{auditLoading ? "Memuat..." : "Muat Ulang Log"}</span>
              </button>
            )}
          </div>
        </div>

        {activeTab === "users" ? (
          <>
            <div className="aum-filterbar">
              <label className="aum-search" htmlFor="admin-user-search">
                <Icon name="search" size={15} />
                <input
                  id="admin-user-search"
                  name="userQuery"
                  type="search"
                  placeholder="Cari username, nama unit, kode, induk unit, atau pemetaan..."
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                />
              </label>
              <div className="aum-filter-group">
                <select
                  id="admin-user-role-filter"
                  className="aum-select"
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
                  className="aum-select"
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
                <select
                  id="admin-user-mapping-filter"
                  className="aum-select"
                  aria-label="Filter status pemetaan unit"
                  value={mappingFilter}
                  onChange={(e) =>
                    setMappingFilter(
                      e.target.value as "" | "mapped" | "unmapped",
                    )
                  }
                >
                  <option value="">Semua Pemetaan</option>
                  <option value="mapped">Terpetakan</option>
                  <option value="unmapped">Belum dipetakan</option>
                </select>
                {hasActiveUserFilters && (
                  <button
                    type="button"
                    className="aum-filter-reset"
                    onClick={() => {
                      setUserQuery("")
                      setRoleFilter("")
                      setStatusFilter("")
                      setMappingFilter("")
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="aum-results-meta">
              <span>
                Menampilkan <strong>{filteredUsers.length}</strong> dari{" "}
                <strong>{users.length}</strong> akun
              </span>
              {userSummary.unmappedCount > 0 && mappingFilter !== "unmapped" && (
                <button
                  type="button"
                  className="aum-unmapped-jump"
                  onClick={() => setMappingFilter("unmapped")}
                >
                  <Icon name="alert" size={13} />
                  <span>
                    {userSummary.unmappedCount} akun belum dipetakan · Tampilkan
                  </span>
                </button>
              )}
            </div>

            {usersError && (
              <div className="aum-error-banner" role="alert">
                <div className="aum-error-copy">
                  <Icon name="alert" size={16} />
                  <span>{usersError}</span>
                </div>
                <button
                  type="button"
                  className="aum-btn-secondary"
                  onClick={() => void loadUsers()}
                >
                  Coba Lagi
                </button>
              </div>
            )}

            <div className="aum-table-wrap" data-lenis-prevent>
              <table className="aum-table">
                <thead>
                  <tr>
                    <th>AKUN</th>
                    <th>NAMA TAMPILAN</th>
                    <th>PERAN</th>
                    <th>UNIT &amp; PEMETAAN</th>
                    <th>STATUS</th>
                    <th className="is-actions-col">AKSI</th>
                  </tr>
                </thead>
                <tbody>
                  {usersLoading ? (
                    <tr>
                      <td colSpan={6} className="aum-empty-cell">
                        <div className="aum-empty-state" role="status">
                          <strong>Memuat daftar akun...</strong>
                          <span>Mengambil data terbaru dari database server.</span>
                        </div>
                      </td>
                    </tr>
                  ) : filteredUsers.length > 0 ? (
                    filteredUsers.map((u) => {
                      const isSelf = u.username === session?.username
                      const mapped = isAccountMapped(u)
                      const shownName =
                        u.role === "admin" ? "Admin" : u.displayName
                      const initials = getAccountInitials(
                        u.username,
                        shownName,
                        u.role,
                      )
                      return (
                        <tr
                          key={u.username}
                          className={!u.active ? "is-inactive-row" : undefined}
                        >
                          <td>
                            <div className="aum-account-cell">
                              <span
                                className={`aum-avatar is-${u.role}`}
                                aria-hidden="true"
                              >
                                {initials}
                              </span>
                              <div className="aum-account-text">
                                <strong className="aum-username">
                                  @{u.username}
                                </strong>
                                {isSelf && (
                                  <small className="aum-self-note">
                                    Sesi aktif Anda
                                  </small>
                                )}
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className="aum-name-cell">
                              <strong className="aum-display-name">
                                {shownName}
                              </strong>
                              {(u.isCustom || (u.role !== "admin" && u.unitCode)) && (
                                <span className="aum-sub-meta">
                                  {u.role !== "admin" && u.unitCode ? (
                                    <code className="aum-code-chip">
                                      {u.unitCode}
                                    </code>
                                  ) : null}
                                  {u.isCustom ? "Akun tambahan" : ""}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <span className={`aum-role-badge is-${u.role}`}>
                              {ROLE_LABELS[u.role]}
                            </span>
                          </td>
                          <td>
                            {u.role === "admin" ? (
                              <span className="aum-map-pill is-admin">
                                Pusat Kendali
                              </span>
                            ) : (
                              <div className="aum-unit-stack">
                                <div className="aum-unit-line">
                                  <strong className="aum-unit-code">
                                    {u.subUnit || u.parentUnit || "-"}
                                  </strong>
                                  <span
                                    className={`aum-map-pill ${mapped ? "is-mapped" : "is-unmapped"}`}
                                  >
                                    {mapped ? "Terpetakan" : "Belum dipetakan"}
                                  </span>
                                </div>
                                {u.parentUnit && u.parentUnit !== u.subUnit && (
                                  <small className="aum-unit-parent">
                                    Induk: {u.parentUnit}
                                  </small>
                                )}
                              </div>
                            )}
                          </td>
                          <td>
                            <span
                              className={`aum-status-badge ${u.active ? "is-active" : "is-inactive"}`}
                            >
                              <span className="aum-status-dot" aria-hidden="true" />
                              <span>{u.active ? "Aktif" : "Nonaktif"}</span>
                            </span>
                          </td>
                          <td className="is-actions-col">
                            <div className="aum-row-actions">
                              <button
                                type="button"
                                className="aum-icon-btn"
                                disabled={saving || deleting}
                                title="Ubah Data atau Reset Kata Sandi"
                                aria-label={`Ubah akun ${u.username}`}
                                onClick={() => openEditModal(u)}
                              >
                                <Icon name="edit" size={15} />
                              </button>
                              <button
                                type="button"
                                className="aum-icon-btn"
                                disabled={isSelf || saving || deleting}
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
                                className="aum-icon-btn is-danger"
                                disabled={isSelf || saving || deleting}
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
                    <tr>
                      <td colSpan={6} className="aum-empty-cell">
                        <div className="aum-empty-state" role="status">
                          <strong>
                            Tidak ada akun yang cocok dengan pencarian
                          </strong>
                          <span>
                            Ubah kata kunci atau reset filter peran, status, dan
                            pemetaan di atas.
                          </span>
                          {hasActiveUserFilters && (
                            <button
                              type="button"
                              className="aum-btn-secondary"
                              onClick={() => {
                                setUserQuery("")
                                setRoleFilter("")
                                setStatusFilter("")
                                setMappingFilter("")
                              }}
                            >
                              Reset Semua Filter
                            </button>
                          )}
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
            <div className="aum-filterbar">
              <label className="aum-search" htmlFor="admin-audit-search">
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
              <div className="aum-filter-group">
                <select
                  id="admin-audit-action-filter"
                  className="aum-select"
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
                {hasActiveAuditFilters && (
                  <button
                    type="button"
                    className="aum-filter-reset"
                    onClick={() => {
                      setAuditQuery("")
                      setAuditActionFilter("")
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div className="aum-results-meta">
              <span>
                Menampilkan <strong>{filteredLogs.length}</strong> dari{" "}
                <strong>{auditLogs.length}</strong> catatan audit
              </span>
            </div>

            {auditError && (
              <div className="aum-error-banner" role="alert">
                <div className="aum-error-copy">
                  <Icon name="alert" size={16} />
                  <span>{auditError}</span>
                </div>
                <button
                  type="button"
                  className="aum-btn-secondary"
                  onClick={() => void loadAuditLogs()}
                >
                  Coba Lagi
                </button>
              </div>
            )}

            <div className="aum-table-wrap" data-lenis-prevent>
              <table className="aum-table">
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
                      <td colSpan={5} className="aum-empty-cell">
                        <div className="aum-empty-state" role="status">
                          <strong>Memuat catatan audit...</strong>
                          <span>Mengambil riwayat aktivitas terbaru dari server.</span>
                        </div>
                      </td>
                    </tr>
                  ) : filteredLogs.length > 0 ? (
                    filteredLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="aum-audit-time">
                          <span>{formatAuditTime(log.createdAt)}</span>
                        </td>
                        <td>
                          <div className="aum-name-cell">
                            <strong className="aum-display-name">
                              {log.actorName || log.actorUsername}
                            </strong>
                            <small className="aum-unit-parent">
                              @{log.actorUsername} ·{" "}
                              {ROLE_LABELS[log.actorRole as UserRole] ??
                                log.actorRole}
                            </small>
                          </div>
                        </td>
                        <td>
                          <span className="aum-role-badge is-pimpinan">
                            {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                          </span>
                        </td>
                        <td>
                          <div className="aum-name-cell">
                            <strong className="aum-unit-code">
                              {log.entityId || "-"}
                            </strong>
                            <small className="aum-unit-parent">
                              {log.entityType}
                            </small>
                          </div>
                        </td>
                        <td className="aum-audit-summary">
                          {log.summary || "-"}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="aum-empty-cell">
                        <div className="aum-empty-state" role="status">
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
                        maxLength={40}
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
                      2-40 karakter huruf kecil, angka, titik, -, atau _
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
                          Induk Unit / Atasan Langsung{" "}
                          <b aria-hidden="true">*</b>
                        </label>
                        <select
                          id="admin-user-parent"
                          required
                          value={form.parentUnit}
                          onChange={(e) => {
                            setFormError("")
                            setForm((cur) => ({
                              ...cur,
                              parentUnit: e.target.value,
                            }))
                          }}
                        >
                          <option value="">
                            Pilih induk unit / atasan langsung...
                          </option>
                          {form.parentUnit &&
                            !selectableParentOptions.some(
                              (n) => n.id === form.parentUnit,
                            ) && (
                              <option value={form.parentUnit}>
                                {form.parentUnit} (pemetaan lama)
                              </option>
                            )}
                          {selectableParentOptions.map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.id} · {n.name}
                            </option>
                          ))}
                        </select>
                        <small className="aum-field-hint">
                          Wajib dipilih agar unit otomatis masuk monitoring &amp;
                          pantauan pimpinan
                        </small>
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
                                nextId === "Rektor"
                                  ? "Rektor"
                                  : node?.parentId ||
                                    node?.bidangId ||
                                    cur.parentUnit,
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
                            {leaderDescendantCount > 0
                              ? `Memantau ${leaderDescendantCount} unit naungan secara otomatis`
                              : "Pimpinan unit mandiri (tidak membawahi unit turunan)"}
                          </small>
                        )}
                      </div>

                      <div className="aum-field">
                        <label htmlFor="admin-user-parent">
                          Induk / Atasan Langsung{" "}
                          {form.subUnit !== "Rektor" && (
                            <b aria-hidden="true">*</b>
                          )}
                        </label>
                        {form.subUnit === "Rektor" ? (
                          <>
                            <input
                              id="admin-user-parent"
                              type="text"
                              value="Rektor (Pucuk Pimpinan)"
                              disabled
                            />
                            <small className="aum-field-hint">
                              Rektor memantau seluruh unit aktif di ITPLN
                            </small>
                          </>
                        ) : (
                          <>
                            <select
                              id="admin-user-parent"
                              required
                              value={form.parentUnit}
                              onChange={(e) => {
                                setFormError("")
                                setForm((cur) => ({
                                  ...cur,
                                  parentUnit: e.target.value,
                                }))
                              }}
                            >
                              <option value="">
                                Pilih atasan langsung...
                              </option>
                              {form.parentUnit &&
                                !selectableParentOptions.some(
                                  (n) => n.id === form.parentUnit,
                                ) && (
                                  <option value={form.parentUnit}>
                                    {form.parentUnit} (pemetaan lama)
                                  </option>
                                )}
                              {selectableParentOptions.map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.id} · {n.name}
                                </option>
                              ))}
                            </select>
                            <small className="aum-field-hint">
                              Wajib dipilih agar jalur koordinasi pimpinan
                              lengkap
                            </small>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {form.role !== "admin" && (
                  <div
                    className={`aum-mapping-card ${isFormMappingValid ? "is-mapped" : "is-unmapped"}`}
                    role="status"
                  >
                    <Icon
                      name={isFormMappingValid ? "check" : "alert"}
                      size={16}
                    />
                    <div>
                      <strong>
                        {isFormMappingValid
                          ? `Terpetakan: ${ancestorChainPreview.join(" > ")}`
                          : "Induk Unit / Atasan Belum Dipilih"}
                      </strong>
                      <span>
                        {isFormMappingValid
                          ? resolvedOrgNode
                            ? `Terdaftar di struktur ITPLN (${resolvedOrgNode.bidangId}). Otomatis masuk Dashboard, Monitoring Keterlambatan, Pantauan Pimpinan/Rektor, Riwayat, dan Reminder.`
                            : `Unit baru akan otomatis terpetakan di bawah ${form.parentUnit} dan langsung masuk Dashboard, Monitoring Keterlambatan, Pantauan Pimpinan/Rektor, Riwayat, dan Reminder.`
                          : "Pilih Induk Unit / Atasan Langsung agar akun baru otomatis masuk Dashboard, Monitoring, Pantauan Pimpinan/Rektor, Riwayat, dan Reminder."}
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
                disabled={saving}
                onClick={() => setDeactivateTarget(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="admin-undo-confirm-btn"
                disabled={saving}
                onClick={async () => {
                  const target = deactivateTarget
                  const ok = await commitToggleActive(target)
                  if (ok) setDeactivateTarget(null)
                }}
              >
                <Icon name="lock" size={15} />
                <span>{saving ? "Memproses..." : "Ya, Nonaktifkan Akun"}</span>
              </button>
            </footer>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup konfirmasi nonaktifkan akun"
            disabled={saving}
            onClick={() => !saving && setDeactivateTarget(null)}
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

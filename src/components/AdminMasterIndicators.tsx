import { useMemo, useRef, useState } from "react"
import { useAuth } from "../AuthContext"
import { useReporting } from "../ReportingContext"
import type { MasterStrategicGoal, NotifyFn } from "../types"
import {
  addMasterStrategicGoal,
  countStrategicGoalUsage,
  formatStrategicGoalCodeDisplay,
  nextStrategicGoalCode,
  propagateStrategicGoalRename,
  removeMasterStrategicGoal,
  updateMasterStrategicGoal,
} from "../utils/strategicGoals"
import { formatUpdatedAtLabel } from "../utils/drafts"
import { appendNotifications, createAppNotification } from "../utils/notifications"
import { reportingUnits } from "../utils/organizations"
import { useDialog } from "../utils/useDialog"
import { Icon } from "./Icon"

type GoalModalState = {
  mode: "create" | "edit"
  id?: string
  code: string
  alias: string
  longTermGoal: string
  name: string
  active: boolean
}

type StatusFilter = "Semua" | "Aktif" | "Nonaktif"

export function AdminMasterSasaranStrategis({
  notify,
  totalActiveUnits,
}: {
  notify: NotifyFn
  totalActiveUnits?: number
}) {
  const { data, saveStateNow } = useReporting()
  const { session } = useAuth()
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("Semua")
  const [modalState, setModalState] = useState<GoalModalState | null>(null)
  const [modalError, setModalError] = useState("")
  const [deleteTarget, setDeleteTarget] = useState<MasterStrategicGoal | null>(
    null,
  )
  const [deactivateTarget, setDeactivateTarget] =
    useState<MasterStrategicGoal | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  useDialog(
    Boolean(modalState),
    () => {
      if (busy) return
      setModalState(null)
      setModalError("")
    },
    ".master-goal-modal-overlay",
  )

  useDialog(
    Boolean(deleteTarget),
    () => {
      if (busy) return
      setDeleteTarget(null)
    },
    ".master-goal-delete-overlay",
  )

  useDialog(
    Boolean(deactivateTarget),
    () => {
      if (busy) return
      setDeactivateTarget(null)
    },
    ".master-goal-deactivate-overlay",
  )

  const goals = data.strategicGoals ?? []

  const usageById = useMemo(() => {
    const map = new Map<string, number>()
    for (const g of goals) {
      map.set(g.id, countStrategicGoalUsage(data.records, g))
    }
    return map
  }, [goals, data.records])

  const activeGoalsCount = useMemo(
    () => goals.filter((g) => g.active !== false).length,
    [goals],
  )

  const totalUsageEntries = useMemo(
    () => Array.from(usageById.values()).reduce((sum, v) => sum + v, 0),
    [usageById],
  )

  const filteredGoals = useMemo(() => {
    const q = query.trim().toLowerCase()
    return goals.filter((g) => {
      const isActive = g.active !== false
      if (statusFilter === "Aktif" && !isActive) return false
      if (statusFilter === "Nonaktif" && isActive) return false
      if (!q) return true
      return `${g.code} ${g.alias ?? ""} ${g.longTermGoal ?? ""} ${g.name} ${g.description ?? ""}`
        .toLowerCase()
        .includes(q)
    })
  }, [goals, query, statusFilter])

  const openCreateModal = () => {
    setModalError("")
    setModalState({
      mode: "create",
      code: nextStrategicGoalCode(goals),
      alias: "",
      longTermGoal: "",
      name: "",
      active: true,
    })
  }

  const openEditModal = (goal: MasterStrategicGoal) => {
    setModalError("")
    setModalState({
      mode: "edit",
      id: goal.id,
      code: goal.code,
      alias: goal.alias ?? "",
      longTermGoal: goal.longTermGoal ?? goal.description ?? "",
      name: goal.name,
      active: goal.active !== false,
    })
  }

  const handleToggleGoalActive = async (goal: MasterStrategicGoal): Promise<boolean> => {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    const nowIso = new Date().toISOString()
    const nextActive = goal.active === false
    let errorMsg = ""
    let applied = false
    try {
      const saved = await saveStateNow(
        (current) => {
          errorMsg = ""
          applied = false
          const res = updateMasterStrategicGoal(
            current.strategicGoals ?? [],
            goal.id,
            {
              code: goal.code,
              alias: goal.alias ?? "",
              longTermGoal: goal.longTermGoal ?? goal.description ?? "",
              name: goal.name,
              description: goal.description ?? goal.longTermGoal ?? "",
              active: nextActive,
            },
            nowIso,
          )
          if (!res.ok) {
            errorMsg = res.error
            return current
          }
          applied = true
          return {
            ...current,
            strategicGoals: res.list,
          }
        },
        {
          action: nextActive ? "master_goal_activated" : "master_goal_deactivated",
          entityType: "strategic_goal",
          entityId: goal.id,
          summary: `Admin ${nextActive ? "mengaktifkan" : "menonaktifkan"} Sasaran Strategis [${goal.code}] ${goal.name}.`,
        },
      )
      if (!applied || errorMsg) {
        notify(errorMsg || "Sasaran Strategis sudah berubah atau tidak ditemukan.", "error")
        return false
      }
      if (!saved.ok) {
        notify(saved.error || "Gagal menyimpan perubahan Master Sasaran Strategis.", "error")
        return false
      }
      notify(
        nextActive
          ? `Sasaran Strategis [${goal.code}] diaktifkan kembali pada dropdown unit.`
          : `Sasaran Strategis [${goal.code}] dinonaktifkan dari dropdown pengisian baru.`,
      )
      return true
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!modalState || busyRef.current) return
    const nowIso = new Date().toISOString()
    const actor = session?.displayName || "Admin"

    if (modalState.mode === "create") {
      const checkRes = addMasterStrategicGoal(
        goals,
        {
          code: modalState.code,
          alias: modalState.alias,
          longTermGoal: modalState.longTermGoal,
          name: modalState.name,
          description: modalState.longTermGoal,
          active: modalState.active,
        },
        nowIso,
      )
      if (!checkRes.ok) {
        setModalError(checkRes.error)
        return
      }
      busyRef.current = true
      setBusy(true)
      let freshError = ""
      let applied = false
      let createdGoal = checkRes.created
      const createdCodeDisplay = formatStrategicGoalCodeDisplay(checkRes.created)
      const notif = createAppNotification({
        recipient: "staff",
        category: "master_strategy_updated",
        title: `Sasaran Strategis Baru: ${createdCodeDisplay}`,
        message: `"${checkRes.created.name}" kini tersedia pada pilihan dropdown penyusunan Sasaran Kinerja.`,
        actor,
        createdAt: nowIso,
        targetMenu: "Isi Sasaran Kinerja",
      })
      try {
        const saved = await saveStateNow(
          (current) => {
            freshError = ""
            applied = false
            const fresh = addMasterStrategicGoal(
              current.strategicGoals ?? [],
              {
                code: modalState.code,
                alias: modalState.alias,
                longTermGoal: modalState.longTermGoal,
                name: modalState.name,
                description: modalState.longTermGoal,
                active: modalState.active,
              },
              nowIso,
            )
            if (!fresh.ok) {
              freshError = fresh.error
              return current
            }
            const stableCreated = { ...fresh.created, id: checkRes.created.id }
            const stableList = fresh.list.map((item) =>
              item.id === fresh.created.id ? stableCreated : item,
            )
            createdGoal = stableCreated
            applied = true
            const nextDeleted = { ...(current.deletedGoalIds ?? {}) }
            delete nextDeleted[stableCreated.id]
            return {
              ...current,
              strategicGoals: stableList,
              deletedGoalIds: nextDeleted,
              notifications: appendNotifications(current.notifications, notif),
            }
          },
          {
            action: "master_goal_created",
            entityType: "strategic_goal",
            entityId: checkRes.created.id,
            summary: `Admin menambahkan Master Sasaran Strategis [${createdCodeDisplay}] ${checkRes.created.name}.`,
          },
        )
        if (!applied || freshError) {
          setModalError(freshError || "Data Master Sasaran Strategis berubah. Periksa ulang lalu coba lagi.")
          return
        }
        if (!saved.ok) {
          setModalError(saved.error || "Gagal menyimpan ke server.")
          return
        }
        setModalState(null)
        setModalError("")
        notify(
          `Master Sasaran Strategis [${formatStrategicGoalCodeDisplay(createdGoal)}] berhasil ditambahkan.`,
        )
      } finally {
        busyRef.current = false
        setBusy(false)
      }
      return
    }

    if (modalState.mode === "edit" && modalState.id) {
      const checkRes = updateMasterStrategicGoal(
        goals,
        modalState.id,
        {
          code: modalState.code,
          alias: modalState.alias,
          longTermGoal: modalState.longTermGoal,
          name: modalState.name,
          description: modalState.longTermGoal,
          active: modalState.active,
        },
        nowIso,
      )
      if (!checkRes.ok) {
        setModalError(checkRes.error)
        return
      }
      busyRef.current = true
      setBusy(true)
      let freshError = ""
      let applied = false
      let updatedGoal = checkRes.updated
      const updatedCodeDisplay = formatStrategicGoalCodeDisplay(checkRes.updated)
      try {
        const saved = await saveStateNow(
          (current) => {
            freshError = ""
            applied = false
            const fresh = updateMasterStrategicGoal(
              current.strategicGoals ?? [],
              modalState.id!,
              {
                code: modalState.code,
                alias: modalState.alias,
                longTermGoal: modalState.longTermGoal,
                name: modalState.name,
                description: modalState.longTermGoal,
                active: modalState.active,
              },
              nowIso,
            )
            if (!fresh.ok) {
              freshError = fresh.error
              return current
            }
            const renamed = fresh.previous.name !== fresh.updated.name
            const nextRecords = renamed
              ? propagateStrategicGoalRename(
                  current.records,
                  fresh.updated.id,
                  fresh.previous.name,
                  fresh.updated.name,
                )
              : current.records
            const notif = renamed
              ? createAppNotification({
                  recipient: "staff",
                  category: "master_strategy_updated",
                  title: `Pembaruan Sasaran Strategis ${formatStrategicGoalCodeDisplay(fresh.updated)}`,
                  message: `Pilihan "${fresh.previous.name}" diperbarui menjadi "${fresh.updated.name}".`,
                  actor,
                  createdAt: nowIso,
                  targetMenu: "Isi Sasaran Kinerja",
                })
              : null
            updatedGoal = fresh.updated
            applied = true
            return {
              ...current,
              strategicGoals: fresh.list,
              records: nextRecords,
              notifications: notif
                ? appendNotifications(current.notifications, notif)
                : current.notifications,
            }
          },
          {
            action: "master_goal_updated",
            entityType: "strategic_goal",
            entityId: checkRes.updated.id,
            summary: `Admin memperbarui Master Sasaran Strategis [${updatedCodeDisplay}] ${checkRes.updated.name}.`,
          },
        )
        if (!applied || freshError) {
          setModalError(freshError || "Data Master Sasaran Strategis berubah atau tidak ditemukan.")
          return
        }
        if (!saved.ok) {
          setModalError(saved.error || "Gagal menyimpan perubahan ke server.")
          return
        }
        setModalState(null)
        setModalError("")
        notify(
          `Master Sasaran Strategis [${formatStrategicGoalCodeDisplay(updatedGoal)}] berhasil diperbarui.`,
        )
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    }
  }

  const confirmDeleteGoal = async () => {
    if (!deleteTarget || busyRef.current) return
    const target = deleteTarget
    const nowIso = new Date().toISOString()
    const checkRes = removeMasterStrategicGoal(goals, target.id)
    if (!checkRes.ok) {
      notify(checkRes.error, "error")
      setDeleteTarget(null)
      return
    }
    busyRef.current = true
    setBusy(true)
    let freshError = ""
    let applied = false
    try {
      const saved = await saveStateNow(
        (current) => {
          freshError = ""
          applied = false
          const usageNow = countStrategicGoalUsage(current.records, target)
          if (usageNow > 0 && (usageById.get(target.id) ?? 0) === 0) {
            freshError = `Sasaran Strategis [${target.code}] baru saja dipakai pada ${usageNow} entri dokumen unit. Muat ulang dan konfirmasi lagi jika tetap ingin menghapus.`
            return current
          }
          const fresh = removeMasterStrategicGoal(
            current.strategicGoals ?? [],
            target.id,
          )
          if (!fresh.ok) {
            freshError = fresh.error
            return current
          }
          applied = true
          return {
            ...current,
            strategicGoals: fresh.list,
            deletedGoalIds: {
              ...(current.deletedGoalIds ?? {}),
              [target.id]: nowIso,
            },
          }
        },
        {
          action: "master_goal_deleted",
          entityType: "strategic_goal",
          entityId: target.id,
          summary: `Admin menghapus Master Sasaran Strategis [${target.code}] ${target.name}.`,
        },
      )
      setDeleteTarget(null)
      if (!applied || freshError) {
        notify(
          freshError || "Master Sasaran Strategis sudah berubah atau tidak ditemukan.",
          "error",
        )
        return
      }
      if (!saved.ok) {
        notify(
          saved.error || "Gagal menghapus Master Sasaran Strategis di server.",
          "error",
        )
        return
      }
      notify(
        `Pilihan Sasaran Strategis [${checkRes.removed.code}] telah dihapus permanen dari daftar master.`,
      )
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <div className="master-goals-module">
      <header className="unit-page-hero-card is-admin-master-hero">
        <div className="unit-page-hero-top">
          <div className="unit-page-hero-title master-hero-title-row">
            <h1 className="report-title">Master Sasaran Strategis</h1>
          </div>
        </div>
        <div className="unit-page-hero-meta">
          <div className="unit-page-meta-left">
            <span className="workflow-meta-item">
              <span>Kendali Input Unit:</span>
              <span className="workflow-hierarchy-text is-strong-chip">
                Pilihan Terpusat ({totalActiveUnits ?? reportingUnits.length} Unit)
              </span>
            </span>
          </div>
          <span className="unit-page-meta-right">
            Setiap perubahan otomatis tersinkronisasi ke formulir RKA &amp;
            Triwulan unit.
          </span>
        </div>
      </header>

      <div className="admin-kpis is-unit-strip">
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              Total Sasaran Strategis
            </span>
            <strong>{goals.length}</strong>
            <small>Tersedia di master Admin</small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">
              Digunakan Dokumen Unit
            </span>
            <strong className="kpi-num-blue">{totalUsageEntries}</strong>
            <small>Total entri RKA &amp; Triwulan</small>
          </div>
        </article>
        <article className="panel kpi-card admin-kpi-card">
          <div className="admin-kpi-copy">
            <span className="kpi-label admin-kpi-label">Status Aktif</span>
            <strong className="kpi-num-green">{activeGoalsCount}</strong>
            <small className="kpi-note-green">
              Aktif dipilih pada dropdown unit
            </small>
          </div>
        </article>
      </div>

      <section className="panel admin-panel history-panel master-goals-panel">
        <div className="matrix-grid-toolbar">
          <label
            className="matrix-search-input"
            htmlFor="master-goal-search"
          >
            <Icon name="search" size={15} />
            <input
              id="master-goal-search"
              name="masterGoalSearch"
              type="search"
              placeholder="Cari kode, alias (6a-6c), atau rumusan sasaran strategis..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="matrix-grid-toolbar-actions">
            <div
              className="history-tabs master-status-tabs"
              role="tablist"
              aria-label="Filter status sasaran strategis"
            >
              {(["Semua", "Aktif", "Nonaktif"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === tab}
                  className={statusFilter === tab ? "active" : ""}
                  onClick={() => setStatusFilter(tab)}
                >
                  {tab}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="primary-button"
              onClick={openCreateModal}
            >
              <Icon name="plus" size={15} />
              <span>Sasaran Strategis</span>
            </button>
          </div>
        </div>

        <div className="admin-table-wrap" data-lenis-prevent>
          <table>
            <thead>
              <tr>
                <th style={{ width: "112px" }}>KODE</th>
                <th style={{ width: "220px" }}>SS 2026-2040 (JANGKA PANJANG)</th>
                <th>SS 2026-2030 (JANGKA MENENGAH)</th>
                <th style={{ width: "120px" }}>PEMAKAIAN</th>
                <th style={{ width: "100px" }}>STATUS</th>
                <th style={{ width: "145px" }}>DIPERBARUI</th>
                <th style={{ width: "124px", textAlign: "center" }}>AKSI</th>
              </tr>
            </thead>
            <tbody>
              {filteredGoals.length === 0 ? (
                <tr>
                  <td colSpan={7} className="matrix-empty-cell">
                    <div className="matrix-empty-state">
                      <strong>
                        {goals.length === 0
                          ? "Belum ada data Master Sasaran Strategis"
                          : statusFilter !== "Semua" && !query.trim()
                            ? `Tidak ada Sasaran Strategis berstatus ${statusFilter}`
                            : `Tidak ditemukan hasil untuk "${query}"`}
                      </strong>
                      <p>
                        {goals.length === 0
                          ? "Tambahkan daftar sasaran strategis agar unit dapat menyusun RKA tahunan."
                          : "Ubah pilihan filter status atau kata kunci pencarian untuk melihat daftar master."}
                      </p>
                      {goals.length === 0 ? (
                        <button
                          type="button"
                          className="primary-button"
                          onClick={openCreateModal}
                        >
                          <Icon name="plus" size={15} />
                          <span>Tambah Sasaran Strategis Pertama</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => {
                            setQuery("")
                            setStatusFilter("Semua")
                          }}
                        >
                          Tampilkan Semua
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredGoals.map((goal) => {
                  const usedCount = usageById.get(goal.id) ?? 0
                  const isActive = goal.active !== false
                  return (
                    <tr key={goal.id}>
                      <td>
                        <span className="goal-code-cell">
                          <span className="goal-code-badge">{goal.code}</span>
                          {goal.alias ? (
                            <span className="goal-alias-tag">({goal.alias})</span>
                          ) : null}
                        </span>
                      </td>
                      <td>
                        <strong>{goal.longTermGoal || goal.description || "-"}</strong>
                      </td>
                      <td>
                        <span>{goal.name}</span>
                      </td>
                      <td>
                        <span className="goal-usage-pill">
                          {usedCount} entri unit
                        </span>
                      </td>
                      <td>
                        <span
                          className={`master-status-badge ${isActive ? "is-active" : "is-inactive"}`}
                        >
                          {isActive ? "Aktif" : "Nonaktif"}
                        </span>
                      </td>
                      <td>
                        <small>
                          {formatUpdatedAtLabel(goal.updatedAt) ?? "-"}
                        </small>
                      </td>
                      <td>
                        <div className="master-row-icon-actions">
                          <button
                            type="button"
                            className="master-icon-btn"
                            title="Edit"
                            aria-label={`Edit ${goal.code}`}
                            onClick={() => openEditModal(goal)}
                          >
                            <Icon name="note" size={15} />
                          </button>
                          <button
                            type="button"
                            className={`master-icon-btn${!isActive ? " is-inactive-toggle" : ""}`}
                            title={
                              isActive
                                ? "Nonaktifkan dari dropdown unit"
                                : "Aktifkan kembali di dropdown unit"
                            }
                            aria-label={
                              isActive
                                ? `Nonaktifkan ${goal.code}`
                                : `Aktifkan ${goal.code}`
                            }
                            onClick={() => {
                              if (isActive) {
                                setDeactivateTarget(goal)
                              } else {
                                void handleToggleGoalActive(goal)
                              }
                            }}
                          >
                            <Icon name="power" size={15} />
                          </button>
                          <button
                            type="button"
                            className="master-icon-btn is-danger"
                            disabled={usedCount > 0}
                            title={
                              usedCount > 0
                                ? "Tidak dapat dihapus karena sedang digunakan oleh unit"
                                : "Hapus Sasaran Strategis"
                            }
                            aria-label={`Hapus ${goal.code}`}
                            onClick={() => setDeleteTarget(goal)}
                          >
                            <Icon name="trash" size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {modalState && (
        <div
          className="submit-success-overlay master-goal-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="master-goal-modal-title"
        >
          <form
            className="triwulan-row-modal is-clean-form-modal is-master-goal-modal"
            noValidate
            onSubmit={handleSaveGoal}
          >
            <header className="triwulan-row-modal-head">
              <div>
                <h2 id="master-goal-modal-title">
                  {modalState.mode === "create"
                    ? "Tambah Sasaran Strategis"
                    : "Edit Sasaran Strategis"}
                </h2>
                <p className="clean-modal-subtitle">
                  {modalState.mode === "create"
                    ? "Lengkapi rincian sasaran strategis untuk pilihan dropdown unit"
                    : `Perbarui rincian sasaran strategis ${modalState.code || ""}`}
                </p>
              </div>
              <button
                type="button"
                className="triwulan-modal-close"
                aria-label="Tutup modal"
                disabled={busy}
                onClick={() => {
                  if (busy) return
                  setModalState(null)
                  setModalError("")
                }}
              >
                <Icon name="x" size={18} />
              </button>
            </header>

            <div className="triwulan-row-modal-body" data-lenis-prevent>
              {modalError && (
                <div className="login-error" role="alert">
                  <span aria-hidden="true">!</span>
                  <span>{modalError}</span>
                </div>
              )}

              <div className="master-modal-row is-three-col">
                <label className="modal-form-field" htmlFor="goal-code-input">
                  <span>
                    Kode <b>*</b>
                  </span>
                  <input
                    id="goal-code-input"
                    name="goalCode"
                    type="text"
                    placeholder="Contoh: SS09"
                    value={modalState.code}
                    onChange={(e) =>
                      setModalState((prev) =>
                        prev ? { ...prev, code: e.target.value } : prev,
                      )
                    }
                    required
                  />
                </label>

                <label className="modal-form-field" htmlFor="goal-alias-input">
                  <span>Alias Lama</span>
                  <input
                    id="goal-alias-input"
                    name="goalAlias"
                    type="text"
                    placeholder="Contoh: 6a"
                    value={modalState.alias}
                    onChange={(e) =>
                      setModalState((prev) =>
                        prev ? { ...prev, alias: e.target.value } : prev,
                      )
                    }
                  />
                </label>

                <label className="modal-form-field" htmlFor="goal-active-select">
                  <span>Status Pilihan</span>
                  <select
                    id="goal-active-select"
                    name="goalActive"
                    value={modalState.active ? "active" : "inactive"}
                    onChange={(e) =>
                      setModalState((prev) =>
                        prev
                          ? { ...prev, active: e.target.value === "active" }
                          : prev,
                      )
                    }
                  >
                    <option value="active">
                      Aktif (Tersedia di Dropdown Unit)
                    </option>
                    <option value="inactive">
                      Nonaktif (Disembunyikan dari Dropdown Baru)
                    </option>
                  </select>
                </label>
              </div>

              <label className="modal-form-field" htmlFor="goal-longterm-input">
                <span>Sasaran Strategis 2026-2040 (Jangka Panjang)</span>
                <input
                  id="goal-longterm-input"
                  name="goalLongTerm"
                  type="text"
                  placeholder="Contoh: Academic Excellence"
                  value={modalState.longTermGoal}
                  onChange={(e) =>
                    setModalState((prev) =>
                      prev ? { ...prev, longTermGoal: e.target.value } : prev,
                    )
                  }
                />
              </label>

              <label className="modal-form-field" htmlFor="goal-name-input">
                <span>
                  Sasaran Strategis 2026-2030 (Jangka Menengah) <b>*</b>
                </span>
                <textarea
                  id="goal-name-input"
                  name="goalName"
                  rows={3}
                  placeholder="Ketik rumusan Sasaran Strategis 2026-2030..."
                  value={modalState.name}
                  onChange={(e) =>
                    setModalState((prev) =>
                      prev ? { ...prev, name: e.target.value } : prev,
                    )
                  }
                  required
                />
              </label>
            </div>

            <footer className="triwulan-row-modal-foot">
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => {
                  if (busy) return
                  setModalState(null)
                  setModalError("")
                }}
              >
                Batal
              </button>
              <button type="submit" className="primary-button" disabled={busy}>
                {busy
                  ? "Menyimpan..."
                  : modalState.mode === "create"
                    ? "Simpan Sasaran"
                    : "Simpan Perubahan"}
              </button>
            </footer>
          </form>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup modal"
            disabled={busy}
            onClick={() => {
              if (busy) return
              setModalState(null)
              setModalError("")
            }}
          />
        </div>
      )}

      {deleteTarget && (
        <div
          className="submit-success-overlay master-goal-delete-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-goal-title"
        >
          <div className="submit-success-dialog">
            <h2 id="delete-goal-title">
              Hapus Sasaran Strategis [{deleteTarget.code}]?
            </h2>
            <p>
              Pilihan <strong>"{deleteTarget.name}"</strong> akan dihapus dari
              dropdown pengisian baru.
              {(usageById.get(deleteTarget.id) ?? 0) > 0 &&
                ` Data pada ${usageById.get(deleteTarget.id)} entri dokumen unit yang telah tersimpan sebelumnya tetap terjaga dan tidak hilang.`}
            </p>
            <div className="submit-success-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => setDeleteTarget(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="primary-button is-danger-btn"
                disabled={busy}
                onClick={confirmDeleteGoal}
              >
                {busy ? "Menghapus..." : "Ya, Hapus Pilihan"}
              </button>
            </div>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup konfirmasi hapus"
            disabled={busy}
            onClick={() => setDeleteTarget(null)}
          />
        </div>
      )}
      {deactivateTarget && (
        <div
          className="submit-success-overlay master-goal-deactivate-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="deactivate-goal-title"
        >
          <div className="submit-success-dialog">
            <h2 id="deactivate-goal-title">
              Nonaktifkan Sasaran Strategis [{deactivateTarget.code}]?
            </h2>
            <p>
              Pilihan <strong>"{deactivateTarget.name}"</strong> akan disembunyikan
              dari dropdown penyusunan Sasaran Kinerja baru. Dokumen unit yang
              sudah tersimpan sebelumnya tidak akan berubah.
            </p>
            <div className="submit-success-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => setDeactivateTarget(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="primary-button is-danger-btn"
                disabled={busy}
                onClick={async () => {
                  const target = deactivateTarget
                  const ok = await handleToggleGoalActive(target)
                  if (ok) setDeactivateTarget(null)
                }}
              >
                {busy ? "Memproses..." : "Ya, Nonaktifkan"}
              </button>
            </div>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup konfirmasi nonaktifkan"
            disabled={busy}
            onClick={() => setDeactivateTarget(null)}
          />
        </div>
      )}
    </div>
  )
}

export default AdminMasterSasaranStrategis

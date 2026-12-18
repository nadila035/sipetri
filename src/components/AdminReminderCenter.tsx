import { useEffect, useMemo, useRef, useState } from "react"
import { useAuth } from "../AuthContext"
import { useReporting } from "../ReportingContext"
import type {
  AppNotification,
  BroadcastPresetOptions,
  NotificationPriority,
  NotificationTargetScope,
  NotifyFn,
} from "../types"
import {
  ADMIN_REMINDER_TEMPLATES,
  appendNotifications,
  createAdminReminderNotification,
  deleteAdminReminder,
  formatNotificationTimeLabel,
  isAdminReminderActive,
  resolveTargetUnitsForScope,
  setAdminReminderActive,
} from "../utils/notifications"
import { localNotificationTransport } from "../utils/notificationTransport"
import {
  getBidangSelectGroups,
  getOrganizationNode,
  reportingUnits,
} from "../utils/organizations"
import { useDialog } from "../utils/useDialog"
import { Icon } from "./Icon"

export type ReminderPresetRequest = (BroadcastPresetOptions & {
  seq: number
}) | null

function computeReminderReadProgress(item: AppNotification): {
  readCount: number
  totalCount: number
  percent: number
} {
  const targetUnits =
    item.targetUnits && item.targetUnits.length > 0
      ? item.targetUnits
      : reportingUnits.map((u) => u.subUnit)
  const totalCount = targetUnits.length
  if (totalCount === 0) {
    return { readCount: 0, totalCount: 0, percent: 0 }
  }
  const canonicalUpper = (u: string) => {
    const raw = u.trim()
    return (raw ? (getOrganizationNode(raw)?.id ?? raw) : "").trim().toUpperCase()
  }
  const targetSet = new Set(targetUnits.map(canonicalUpper).filter(Boolean))
  const readSet = new Set<string>()
  for (const unitCode of item.readByUnits ?? []) {
    const upper = canonicalUpper(unitCode)
    if (upper && targetSet.has(upper)) {
      readSet.add(upper)
    }
  }
  if (item.acknowledgedByUnits) {
    for (const unitCode of Object.keys(item.acknowledgedByUnits)) {
      const upper = canonicalUpper(unitCode)
      if (upper && targetSet.has(upper)) {
        readSet.add(upper)
      }
    }
  }
  // Backward compatibility for single-unit reminders that only set item.read
  if (readSet.size === 0 && item.read && item.targetUnit) {
    const upper = canonicalUpper(item.targetUnit)
    if (targetSet.has(upper)) readSet.add(upper)
  }
  const clamped = Math.min(totalCount, readSet.size)
  return {
    readCount: clamped,
    totalCount,
    percent: Math.round((clamped / totalCount) * 100),
  }
}

export function AdminReminderModal({
  open,
  onClose,
  notify,
  presetRequest,
}: {
  open: boolean
  onClose: () => void
  notify: NotifyFn
  presetRequest?: ReminderPresetRequest
}) {
  const { data, saveStateNow, directoryUsers, directoryVersion, nowMs } = useReporting()
  const { session } = useAuth()
  const [sendingReminder, setSendingReminder] = useState(false)
  const actionBusyRef = useRef(false)

  const [modalTab, setModalTab] = useState<"compose" | "history">("compose")
  const [scopeYear, setScopeYear] = useState(data.year)
  const [scopeQuarter, setScopeQuarter] = useState(data.quarter)
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<{
    id: string
    title: string
  } | null>(null)
  const [recipientSelectValue, setRecipientSelectValue] =
    useState<string>("all")
  const [targetScope, setTargetScope] =
    useState<NotificationTargetScope>("all")
  const [selectedUnits, setSelectedUnits] = useState<string[]>([])
  const [unitSearch, setUnitSearch] = useState("")
  const [priority, setPriority] = useState<NotificationPriority>("urgent")
  const [targetMenu, setTargetMenu] = useState("Isi Laporan Triwulan")
  const [expiresAt, setExpiresAt] = useState("")
  const [title, setTitle] = useState("")
  const [message, setMessage] = useState("")
  const [appliedTemplateLabel, setAppliedTemplateLabel] = useState("")
  const [formError, setFormError] = useState("")
  const [historyTab, setHistoryTab] = useState<
    "Semua" | "Aktif" | "Diarsipkan"
  >("Semua")
  const [lastPresetSeq, setLastPresetSeq] = useState(0)
  const [actionBusy, setActionBusy] = useState(false)
  const formBodyRef = useRef<HTMLDivElement | null>(null)

  const showFormError = (msg: string) => {
    setFormError(msg)
    if (formBodyRef.current) {
      formBodyRef.current.scrollTop = 0
    }
  }

  useDialog(
    open,
    () => {
      if (!sendingReminder && !actionBusy && !deleteConfirmTarget) onClose()
    },
    ".admin-reminder-overlay",
  )

  useDialog(
    Boolean(deleteConfirmTarget),
    () => {
      if (!actionBusy) setDeleteConfirmTarget(null)
    },
    ".admin-reminder-delete-overlay",
  )

  const prevOpenRef = useRef(false)
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current
    prevOpenRef.current = open
    if (!justOpened) return
    setFormError("")
    setDeleteConfirmTarget(null)
    if (!presetRequest) {
      setModalTab("compose")
      setScopeYear(data.year)
      setScopeQuarter(data.quarter)
      setRecipientSelectValue("all")
      setTargetScope("all")
      setSelectedUnits([])
      setUnitSearch("")
      setPriority("urgent")
      setTargetMenu("Isi Laporan Triwulan")
      setExpiresAt("")
      setTitle("")
      setMessage("")
      setAppliedTemplateLabel("")
      setHistoryTab("Semua")
    }
  }, [open, presetRequest, data.year, data.quarter])

  if (presetRequest && presetRequest.seq !== lastPresetSeq) {
    setLastPresetSeq(presetRequest.seq)
    setModalTab("compose")
    setFormError("")
    setDeleteConfirmTarget(null)
    setExpiresAt("")
    setUnitSearch("")
    setSelectedUnits([])
    setScopeYear(presetRequest.year || data.year)
    setScopeQuarter(presetRequest.quarter || data.quarter)

    if (
      presetRequest.scope === "specific_units" &&
      presetRequest.targetUnit?.trim()
    ) {
      const targetCode = presetRequest.targetUnit.trim()
      setRecipientSelectValue(`unit:${targetCode}`)
      setTargetScope("specific_units")
      setSelectedUnits([targetCode])
      setPriority(presetRequest.priority ?? "urgent")
      setTargetMenu(presetRequest.targetMenu ?? "Isi Laporan Triwulan")
      setTitle(presetRequest.title ?? "")
      setMessage(presetRequest.message ?? "")
      setAppliedTemplateLabel(presetRequest.templateLabel ?? "")
    } else if (presetRequest.scope === "overdue_units") {
      const yr = presetRequest.year || data.year
      const q = presetRequest.quarter || data.quarter
      setRecipientSelectValue("overdue_units")
      setTargetScope("overdue_units")
      setPriority(presetRequest.priority ?? "urgent")
      setTargetMenu(presetRequest.targetMenu ?? "Isi Laporan Triwulan")
      setTitle(
        presetRequest.title ??
          `Tindak Lanjut Laporan Belum Selesai / Terlambat TW ${q} ${yr}`,
      )
      setMessage(
        presetRequest.message ??
          `Mohon segera menindaklanjuti dan melengkapi Laporan Realisasi Triwulan ${q} Tahun ${yr} yang masih belum tuntas atau melewati tenggat waktu beserta bukti dukungnya.`,
      )
      setAppliedTemplateLabel(presetRequest.templateLabel ?? "Tindak Lanjut Terlambat")
    } else if (presetRequest.scope === "missing_report") {
      const tpl = ADMIN_REMINDER_TEMPLATES[0]
      setRecipientSelectValue("missing_report")
      setTargetScope("missing_report")
      setPriority(tpl.priority)
      setTargetMenu(tpl.targetMenu)
      setTitle(tpl.title)
      setMessage(tpl.message)
      setAppliedTemplateLabel(tpl.label)
    } else if (presetRequest.scope === "revision_only") {
      const tpl = ADMIN_REMINDER_TEMPLATES[2]
      setRecipientSelectValue("revision_only")
      setTargetScope("revision_only")
      setPriority(tpl.priority)
      setTargetMenu(tpl.targetMenu)
      setTitle(tpl.title)
      setMessage(tpl.message)
      setAppliedTemplateLabel(tpl.label)
    } else {
      const yr = presetRequest.year || data.year
      const q = presetRequest.quarter || data.quarter
      setRecipientSelectValue(presetRequest.scope)
      setTargetScope(presetRequest.scope)
      setPriority(presetRequest.priority ?? "urgent")
      setTargetMenu(presetRequest.targetMenu ?? "Isi Laporan Triwulan")
      setTitle(
        presetRequest.title ??
          (presetRequest.scope === "all"
            ? `Pengingat Pelaporan Triwulan ${q} Tahun ${yr}`
            : ""),
      )
      setMessage(
        presetRequest.message ??
          (presetRequest.scope === "all"
            ? `Yth. seluruh unit pelapor, mohon memastikan Sasaran Kinerja dan Laporan Realisasi Triwulan ${q} Tahun ${yr} diisi lengkap dan dikirim tepat waktu.`
            : ""),
      )
      setAppliedTemplateLabel(presetRequest.templateLabel ?? "")
    }
  }

  const effectiveYear = scopeYear || data.year
  const effectiveQuarter = scopeQuarter || data.quarter

  const overdueUnits = useMemo(
    () =>
      resolveTargetUnitsForScope({
        scope: "overdue_units",
        records: data.records,
        year: effectiveYear,
        quarter: effectiveQuarter,
        periods: data.periods,
        activeYear: data.year,
        deletedYears: data.deletedYears,
        nowMs,
      }),
    [data.records, effectiveYear, effectiveQuarter, data.periods, data.year, data.deletedYears, nowMs, directoryVersion],
  )

  const missingUnits = useMemo(
    () =>
      resolveTargetUnitsForScope({
        scope: "missing_report",
        records: data.records,
        year: effectiveYear,
        quarter: effectiveQuarter,
      }),
    [data.records, effectiveYear, effectiveQuarter, directoryVersion],
  )

  const revisionUnits = useMemo(
    () =>
      resolveTargetUnitsForScope({
        scope: "revision_only",
        records: data.records,
        year: effectiveYear,
        quarter: effectiveQuarter,
      }),
    [data.records, effectiveYear, effectiveQuarter, directoryVersion],
  )

  const resolvedUnits = useMemo(
    () =>
      resolveTargetUnitsForScope({
        scope: targetScope,
        records: data.records,
        year: effectiveYear,
        quarter: effectiveQuarter,
        periods: data.periods,
        specificUnits: selectedUnits,
        activeYear: data.year,
        deletedYears: data.deletedYears,
        nowMs,
      }),
    [
      targetScope,
      data.records,
      effectiveYear,
      effectiveQuarter,
      data.periods,
      selectedUnits,
      data.year,
      data.deletedYears,
      nowMs,
      directoryVersion,
    ],
  )

  const filteredUnitGroups = useMemo(() => {
    void directoryVersion
    const q = unitSearch.trim().toLowerCase()
    return getBidangSelectGroups()
      .map((group) => {
        const items = group.units.map((node) => node.id)
        const matchingItems = q
          ? items.filter(
            (item) =>
              item.toLowerCase().includes(q) ||
              group.label.toLowerCase().includes(q),
          )
          : items
        return { parent: group.label, items: matchingItems }
      })
      .filter((group) => group.items.length > 0)
  }, [unitSearch, directoryVersion])

  const activeAccountBySubUnit = useMemo(() => {
    const map = new Map<string, string>()
    for (const acc of directoryUsers) {
      if (acc.role === "admin") continue
      const key = (
        getOrganizationNode(acc.subUnit)?.id ?? (acc.subUnit || "")
      )
        .trim()
        .toLowerCase()
      if (key && !map.has(key)) {
        map.set(key, acc.username)
      }
    }
    return map
  }, [directoryUsers])

  const targetAccountSummary = useMemo(() => {
    if (activeAccountBySubUnit.size === 0) {
      return {
        mappedUnits: resolvedUnits,
        unregisteredUnits: [] as string[],
      }
    }
    const mappedUnits: string[] = []
    const unregisteredUnits: string[] = []
    for (const unitCode of resolvedUnits) {
      const key = (getOrganizationNode(unitCode)?.id ?? unitCode)
        .trim()
        .toLowerCase()
      if (activeAccountBySubUnit.has(key)) {
        mappedUnits.push(unitCode)
      } else {
        unregisteredUnits.push(unitCode)
      }
    }
    return { mappedUnits, unregisteredUnits }
  }, [resolvedUnits, activeAccountBySubUnit])

  const allReminders = useMemo(
    () =>
      (data.notifications ?? []).filter(
        (item) => item.category === "admin_reminder",
      ),
    [data.notifications],
  )

  const activeReminders = useMemo(
    () => allReminders.filter((item) => isAdminReminderActive(item, nowMs)),
    [allReminders, nowMs],
  )

  const archivedReminders = useMemo(
    () => allReminders.filter((item) => !isAdminReminderActive(item, nowMs)),
    [allReminders, nowMs],
  )

  if (!open) return null

  const displayedReminders =
    historyTab === "Aktif"
      ? activeReminders
      : historyTab === "Diarsipkan"
        ? archivedReminders
        : allReminders

  const handleRecipientSelectChange = (val: string) => {
    setRecipientSelectValue(val)
    setFormError("")
    if (val.startsWith("unit:")) {
      const code = val.slice(5)
      setTargetScope("specific_units")
      setSelectedUnits([code])
      return
    }
    setTargetScope(val as NotificationTargetScope)
  }

  const applyTemplate = (templateId: string) => {
    const tpl = ADMIN_REMINDER_TEMPLATES.find((item) => item.id === templateId)
    if (!tpl) return
    // Keep single-unit or overdue-unit selection if Admin came from Late Monitoring
    if (
      !recipientSelectValue.startsWith("unit:") &&
      recipientSelectValue !== "overdue_units"
    ) {
      setRecipientSelectValue(tpl.targetScope)
      setTargetScope(tpl.targetScope)
    }
    setPriority(tpl.priority)
    setTargetMenu(tpl.targetMenu)
    setTitle(tpl.title)
    setMessage(tpl.message)
    setAppliedTemplateLabel(tpl.label)
    setFormError("")
  }

  const toggleUnitSelection = (unitCode: string) => {
    setSelectedUnits((current) =>
      current.includes(unitCode)
        ? current.filter((item) => item !== unitCode)
        : [...current, unitCode],
    )
    setFormError("")
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (sendingReminder) return
    setFormError("")

    const periodLabel =
      targetMenu === "Isi Sasaran Kinerja"
        ? `Tahun ${effectiveYear}`
        : `Triwulan ${effectiveQuarter} · ${effectiveYear}`

    const result = createAdminReminderNotification({
      title,
      message,
      actor: session?.displayName || "Admin",
      priority,
      targetScope,
      targetUnits: resolvedUnits,
      targetMenu,
      periodLabel,
      expiresAt,
    })

    if (!result.ok) {
      showFormError(result.error)
      return
    }

    setSendingReminder(true)
    let saved: { ok: boolean; error?: string } = { ok: false }
    try {
      saved = await saveStateNow(
        (current) => ({
          ...current,
          notifications: appendNotifications(
            current.notifications,
            result.notification,
          ),
        }),
        {
          action: "reminder_broadcast",
          entityType: "notification",
          entityId: result.notification.id,
          summary: `Admin mengirim pengingat "${result.notification.title}" ke ${result.notification.unitLabel || "unit"}.`,
          details: {
            targetScope,
            targetCount: resolvedUnits.length,
          },
        },
      )
    } finally {
      setSendingReminder(false)
    }

    if (!saved.ok) {
      showFormError(
        saved.error || "Gagal menyimpan siaran pengingat ke server.",
      )
      notify(
        saved.error || "Gagal mengirim pengingat ke server. Coba lagi.",
        "error",
      )
      return
    }

    localNotificationTransport.publishEvent({
      type: "reminder_created",
      notification: result.notification,
      sentAt: result.notification.createdAt,
    })

    setTitle("")
    setMessage("")
    setExpiresAt("")
    setAppliedTemplateLabel("")
    setModalTab("history")
    notify(`Pengingat terkirim ke ${result.notification.unitLabel || "unit"}.`)
  }

  const handleToggleActive = async (id: string, nextActive: boolean) => {
    if (actionBusyRef.current || actionBusy || sendingReminder) return
    actionBusyRef.current = true
    setActionBusy(true)
    let saved: { ok: boolean; error?: string } = { ok: false }
    try {
      saved = await saveStateNow(
        (current) => ({
          ...current,
          notifications: setAdminReminderActive(
            current.notifications,
            id,
            nextActive,
          ).map((n) =>
            n.id === id && nextActive ? { ...n, expiresAt: undefined } : n,
          ),
        }),
        {
          action: "reminder_broadcast",
          entityType: "notification",
          entityId: id,
          summary: nextActive
            ? `Mengaktifkan kembali pengingat (${id})`
            : `Mengarsipkan pengingat (${id})`,
        },
      )
    } finally {
      actionBusyRef.current = false
      setActionBusy(false)
    }
    if (!saved.ok) {
      notify(saved.error || "Gagal memperbarui status pengingat.", "error")
      return
    }
    localNotificationTransport.publishEvent({
      type: "reminder_status_changed",
      notificationId: id,
      active: nextActive,
    })
    notify(
      nextActive ? "Pengingat diaktifkan kembali." : "Pengingat diarsipkan.",
    )
  }

  const commitDeleteReminder = async (id: string): Promise<boolean> => {
    if (actionBusyRef.current || actionBusy || sendingReminder) return false
    actionBusyRef.current = true
    setActionBusy(true)
    let saved: { ok: boolean; error?: string } = { ok: false }
    try {
      const deletedAt = new Date().toISOString()
      saved = await saveStateNow(
        (current) => ({
          ...current,
          notifications: deleteAdminReminder(current.notifications, id),
          deletedNotificationIds: {
            ...(current.deletedNotificationIds ?? {}),
            [id]: deletedAt,
          },
        }),
        {
          action: "reminder_broadcast",
          entityType: "notification",
          entityId: id,
          summary: `Menghapus pengingat (${id})`,
        },
      )
    } finally {
      actionBusyRef.current = false
      setActionBusy(false)
    }
    if (!saved.ok) {
      notify(saved.error || "Gagal menghapus pengingat di server.", "error")
      return false
    }
    localNotificationTransport.publishEvent({
      type: "reminder_status_changed",
      notificationId: id,
      active: false,
    })
    notify("Pengingat dihapus.")
    return true
  }

  const handleDelete = (id: string, titleText: string, stillActive: boolean) => {
    if (actionBusyRef.current || actionBusy || sendingReminder) return
    if (stillActive) {
      setDeleteConfirmTarget({ id, title: titleText })
      return
    }
    void commitDeleteReminder(id)
  }

  const isMultiPickerVisible = recipientSelectValue === "specific_units"

  return (
    <div
      className="admin-reminder-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-reminder-modal-title"
    >
      <section className="admin-reminder-dialog">
        <header className="admin-reminder-modal-head">
          <div className="admin-reminder-head-identity">
            <span className="admin-reminder-head-icon" aria-hidden="true">
              <Icon name="broadcast" size={20} />
            </span>
            <div>
              <span className="admin-reminder-head-kicker">
                SIARAN PENGINGAT · ADMIN
              </span>
              <h2 id="admin-reminder-modal-title">
                Kirim Pengingat Realtime ke Unit
              </h2>
            </div>
          </div>
          <button
            type="button"
            className="admin-reminder-close is-icon-close"
            aria-label="Tutup siaran pengingat"
            disabled={sendingReminder || actionBusy}
            onClick={() => {
              if (!sendingReminder && !actionBusy) onClose()
            }}
          >
            <Icon name="x" size={18} />
          </button>
        </header>

        <div
          className="admin-reminder-top-tabs"
          role="tablist"
          aria-label="Mode siaran pengingat"
        >
          <button
            type="button"
            role="tab"
            aria-selected={modalTab === "compose"}
            className={modalTab === "compose" ? "is-active" : ""}
            onClick={() => setModalTab("compose")}
          >
            Buat Pengingat Baru
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={modalTab === "history"}
            className={modalTab === "history" ? "is-active" : ""}
            onClick={() => setModalTab("history")}
          >
            Riwayat &amp; Status Baca ({allReminders.length})
          </button>
        </div>

        {modalTab === "compose" ? (
          <form
            className="admin-reminder-compose-shell"
            onSubmit={handleSubmit}
            noValidate
          >
            <div ref={formBodyRef} className="admin-reminder-modal-body">
              <div className="admin-reminder-templates">
                <span className="admin-reminder-field-kicker">
                  TEMPLATE CEPAT (1-KLIK)
                </span>
                <div className="admin-reminder-template-list">
                  {ADMIN_REMINDER_TEMPLATES.map((tpl) => (
                    <button
                      type="button"
                      key={tpl.id}
                      className={`admin-reminder-template-btn${appliedTemplateLabel === tpl.label ? " is-selected" : ""}`}
                      onClick={() => applyTemplate(tpl.id)}
                    >
                      <Icon name="plus" size={13} />
                      <span>{tpl.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="admin-reminder-form">
                {formError && (
                  <div className="admin-reminder-error" role="alert">
                    <span aria-hidden="true">!</span>
                    <span>{formError}</span>
                  </div>
                )}

                <div className="admin-reminder-row">
                  <label htmlFor="reminder-target-scope">
                    <span>Tujuan Penerima</span>
                    <select
                      id="reminder-target-scope"
                      name="targetScope"
                      value={recipientSelectValue}
                      onChange={(e) =>
                        handleRecipientSelectChange(e.target.value)
                      }
                    >
                      <option value="all">
                        Semua Unit ({reportingUnits.length} Unit Pelapor)
                      </option>
                      <option value="overdue_units">
                        Unit Belum Selesai / Terlambat ({overdueUnits.length} Unit)
                      </option>
                      <option value="missing_report">
                        Unit Belum Melapor TW {effectiveQuarter} · {effectiveYear} (
                        {missingUnits.length} Unit)
                      </option>
                      <option value="revision_only">
                        Unit Status Revisi ({revisionUnits.length} Unit)
                      </option>
                      <option value="specific_units">
                        Pilih Beberapa Unit ({selectedUnits.length} dipilih)
                      </option>
                      <optgroup label="Unit Kerja Spesifik">
                        {reportingUnits.map((u) => (
                          <option key={u.subUnit} value={`unit:${u.subUnit}`}>
                            {u.subUnit}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </label>

                  <label htmlFor="reminder-priority">
                    <span>Tingkat Prioritas</span>
                    <select
                      id="reminder-priority"
                      name="priority"
                      value={priority}
                      onChange={(e) =>
                        setPriority(e.target.value as NotificationPriority)
                      }
                    >
                      <option value="urgent">
                        Mendesak (Banner Merah + Notifikasi Instan)
                      </option>
                      <option value="important">
                        Penting (Banner Pengingat + Notifikasi Instan)
                      </option>
                      <option value="normal">
                        Informasi Umum (Lonceng + Notifikasi Instan)
                      </option>
                    </select>
                  </label>
                </div>

                <div className="admin-reminder-row">
                  <label htmlFor="reminder-target-menu">
                    <span>Pintasan Menu Tujuan</span>
                    <select
                      id="reminder-target-menu"
                      name="targetMenu"
                      value={targetMenu}
                      onChange={(e) => setTargetMenu(e.target.value)}
                    >
                      <option value="Isi Laporan Triwulan">
                        Isi Laporan Triwulan
                      </option>
                      <option value="Isi Sasaran Kinerja">
                        Isi Sasaran Kinerja
                      </option>
                      <option value="Riwayat">Riwayat Dokumen</option>
                      <option value="Dashboard">Dashboard Beranda</option>
                    </select>
                  </label>

                  <label htmlFor="reminder-expires-at">
                    <span>Berlaku Hingga (Opsional)</span>
                    <input
                      id="reminder-expires-at"
                      name="expiresAt"
                      type="date"
                      value={expiresAt}
                      onChange={(e) => {
                        setExpiresAt(e.target.value)
                        setFormError("")
                      }}
                    />
                  </label>
                </div>

                <div className="admin-reminder-target-preview" role="status">
                  <div className="admin-reminder-target-head">
                    <strong>
                      Target Terpilih: {resolvedUnits.length} unit
                    </strong>
                    <span>
                      Periode:{" "}
                      {targetMenu === "Isi Sasaran Kinerja"
                        ? `Tahun ${effectiveYear}`
                        : `Triwulan ${effectiveQuarter} · ${effectiveYear}`}
                      {activeAccountBySubUnit.size > 0
                        ? ` · ${targetAccountSummary.mappedUnits.length} akun aktif terpetakan`
                        : ""}
                    </span>
                  </div>
                  {resolvedUnits.length > 0 ? (
                    <div className="admin-reminder-target-chips">
                      {resolvedUnits.slice(0, 12).map((code) => {
                        const key = (getOrganizationNode(code)?.id ?? code)
                          .trim()
                          .toLowerCase()
                        const uname = activeAccountBySubUnit.get(key)
                        return (
                          <span
                            key={code}
                            className={`admin-reminder-target-chip${activeAccountBySubUnit.size > 0 && !uname ? " is-missing-account" : ""}`}
                            title={
                              uname
                                ? `${code} (@${uname})`
                                : activeAccountBySubUnit.size > 0
                                  ? `${code} (belum ada akun aktif)`
                                  : code
                            }
                          >
                            {code}
                            {uname ? <small>@{uname}</small> : null}
                          </span>
                        )
                      })}
                      {resolvedUnits.length > 12 && (
                        <span className="admin-reminder-target-chip is-more">
                          +{resolvedUnits.length - 12} unit lainnya
                        </span>
                      )}
                    </div>
                  ) : (
                    <p className="admin-reminder-target-empty">
                      Belum ada unit penerima pada cakupan ini. Pilih cakupan atau unit lain sebelum mengirim.
                    </p>
                  )}
                  {targetAccountSummary.unregisteredUnits.length > 0 && (
                    <p className="admin-reminder-target-warn">
                      {targetAccountSummary.unregisteredUnits.length} unit belum memiliki akun login aktif:{" "}
                      {targetAccountSummary.unregisteredUnits.slice(0, 5).join(", ")}
                      {targetAccountSummary.unregisteredUnits.length > 5 ? "..." : ""}.
                    </p>
                  )}
                </div>

                {isMultiPickerVisible && (
                  <div className="admin-reminder-unit-picker">
                    <div className="admin-reminder-unit-head">
                      <strong>
                        Unit Tujuan ({selectedUnits.length}/
                        {reportingUnits.length} dipilih)
                      </strong>
                      <div className="admin-reminder-unit-actions">
                        <button
                          type="button"
                          className="admin-secondary-btn"
                          onClick={() =>
                            setSelectedUnits(
                              reportingUnits.map((u) => u.subUnit),
                            )
                          }
                        >
                          Pilih Semua
                        </button>
                        <button
                          type="button"
                          className="admin-secondary-btn"
                          onClick={() => setSelectedUnits([])}
                        >
                          Kosongkan
                        </button>
                      </div>
                    </div>
                    <label
                      htmlFor="reminder-unit-search"
                      className="admin-reminder-unit-search"
                    >
                      <span>Cari unit atau bagian</span>
                      <input
                        id="reminder-unit-search"
                        name="unitSearch"
                        type="text"
                        value={unitSearch}
                        onChange={(e) => setUnitSearch(e.target.value)}
                        placeholder="Ketik nama unit (mis. FKET, BPK, LPPM)"
                      />
                    </label>
                    <div className="admin-reminder-unit-groups">
                      {filteredUnitGroups.map((group) => (
                        <div
                          className="admin-reminder-unit-group"
                          key={group.parent}
                        >
                          <span className="admin-reminder-unit-group-title">
                            {group.parent}
                          </span>
                          <div className="admin-reminder-unit-chips">
                            {group.items.map((unitCode) => {
                              const checked = selectedUnits.includes(unitCode)
                              return (
                                <label
                                  key={unitCode}
                                  className={`admin-reminder-unit-chip${checked ? " is-checked" : ""}`}
                                >
                                  <input
                                    id={`reminder-unit-${unitCode.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                                    name="reminderTargetUnits"
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      toggleUnitSelection(unitCode)
                                    }
                                  />
                                  <span>{unitCode}</span>
                                </label>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                      {filteredUnitGroups.length === 0 && (
                        <p className="admin-reminder-empty-note">
                          Tidak ada unit yang cocok dengan "{unitSearch}".
                        </p>
                      )}
                    </div>
                  </div>
                )}

                <label htmlFor="reminder-title">
                  <span>
                    Judul Pengingat{" "}
                    <abbr className="admin-required-mark" title="Wajib diisi">
                      *
                    </abbr>
                  </span>
                  <input
                    id="reminder-title"
                    name="title"
                    type="text"
                    maxLength={120}
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value)
                      setFormError("")
                    }}
                    placeholder={`Contoh: Segera Lengkapi Laporan Triwulan ${effectiveQuarter} ${effectiveYear}`}
                    required
                  />
                </label>

                <label htmlFor="reminder-message">
                  <span>
                    Isi Pesan Pengingat{" "}
                    <abbr className="admin-required-mark" title="Wajib diisi">
                      *
                    </abbr>
                  </span>
                  <textarea
                    id="reminder-message"
                    name="message"
                    rows={3}
                    maxLength={600}
                    value={message}
                    onChange={(e) => {
                      setMessage(e.target.value)
                      setFormError("")
                    }}
                    placeholder="Tulis instruksi atau pengingat untuk unit yang dituju..."
                    required
                  />
                </label>

                <div className="admin-reminder-preview-block">
                  <span className="admin-reminder-field-kicker">
                    PRATINJAU BANNER DI LAYAR STAF UNIT
                  </span>
                  <div
                    className={`admin-reminder-live-preview is-${priority}`}
                    aria-live="polite"
                  >
                    <strong>
                      {title.trim() || "Judul Pengingat Akan Tampil di Sini"}
                    </strong>
                    <p>
                      {message.trim() ||
                        "Isi pesan instruksi dari Admin akan tampil sebagai banner pengingat di beranda staf unit."}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <footer className="admin-reminder-modal-foot">
              <button
                type="button"
                className="admin-reminder-cancel-btn"
                disabled={sendingReminder || actionBusy}
                onClick={() => {
                  if (!sendingReminder && !actionBusy) onClose()
                }}
              >
                Batal
              </button>
              <button
                type="submit"
                className="admin-primary admin-reminder-send"
                disabled={sendingReminder || resolvedUnits.length === 0}
              >
                <Icon name="broadcast" size={16} />
                <span>
                  {sendingReminder
                    ? "Mengirim..."
                    : `Kirim Pengingat (${resolvedUnits.length} Unit)`}
                </span>
              </button>
            </footer>
          </form>
        ) : (
          <div className="admin-reminder-modal-body is-history-body">
            <section className="admin-reminder-history">
              <div className="admin-reminder-history-head">
                <h3>Daftar Pengingat Terkirim</h3>
                <div
                  className="history-tabs"
                  role="tablist"
                  aria-label="Filter riwayat pengingat"
                >
                  {(["Semua", "Aktif", "Diarsipkan"] as const).map(
                    (tabKey) => (
                      <button
                        key={tabKey}
                        type="button"
                        role="tab"
                        aria-selected={historyTab === tabKey}
                        className={historyTab === tabKey ? "active" : ""}
                        onClick={() => setHistoryTab(tabKey)}
                      >
                        {tabKey}
                      </button>
                    ),
                  )}
                </div>
              </div>

              {displayedReminders.length === 0 ? (
                <div className="admin-reminder-empty-box">
                  <p>
                    {historyTab === "Semua"
                      ? "Belum ada pengingat terkirim."
                      : historyTab === "Aktif"
                        ? "Belum ada pengingat aktif."
                        : "Belum ada pengingat yang diarsipkan."}
                  </p>
                </div>
              ) : (
                <ul className="admin-reminder-list">
                  {displayedReminders.map((item) => {
                    const activeNow = isAdminReminderActive(item, nowMs)
                    const progress = computeReminderReadProgress(item)
                    return (
                      <li
                        key={item.id}
                        className={`admin-reminder-item${activeNow ? " is-active" : " is-archived"}`}
                      >
                        <div className="admin-reminder-card-top">
                          <div className="admin-reminder-card-copy">
                            <strong>{item.title}</strong>
                            <span>
                              {item.unitLabel || "Seluruh Unit"} ·{" "}
                              {formatNotificationTimeLabel(item.createdAt)}
                              {!activeNow ? " · Diarsipkan" : ""}
                            </span>
                          </div>
                          <div className="admin-reminder-card-icons">
                            <button
                              type="button"
                              className="admin-reminder-icon-btn"
                              disabled={actionBusy || sendingReminder}
                              title={
                                !activeNow
                                  ? "Aktifkan kembali pengingat"
                                  : "Arsipkan pengingat"
                              }
                              aria-label={
                                !activeNow
                                  ? `Aktifkan kembali ${item.title}`
                                  : `Arsipkan ${item.title}`
                              }
                              onClick={() =>
                                handleToggleActive(item.id, !activeNow)
                              }
                            >
                              <Icon name="archive" size={16} />
                            </button>
                            <button
                              type="button"
                              className="admin-reminder-icon-btn is-danger"
                              disabled={actionBusy || sendingReminder}
                              title="Hapus pengingat"
                              aria-label={`Hapus ${item.title}`}
                              onClick={() =>
                                handleDelete(item.id, item.title, activeNow)
                              }
                            >
                              <Icon name="trash" size={16} />
                            </button>
                          </div>
                        </div>

                        <div className="admin-reminder-read-row">
                          <div
                            className="admin-reminder-read-track"
                            aria-hidden="true"
                          >
                            <i style={{ width: `${progress.percent}%` }} />
                          </div>
                          <span>
                            {progress.readCount}/{progress.totalCount} unit
                            membaca
                          </span>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </div>
        )}
      </section>
      <button
        type="button"
        className="overlay-close"
        aria-label="Tutup siaran pengingat"
        disabled={sendingReminder || actionBusy}
        onClick={() => {
          if (!sendingReminder && !actionBusy) onClose()
        }}
      />
      {deleteConfirmTarget && (
        <div
          className="submit-success-overlay admin-reminder-delete-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reminder-delete-confirm-title"
        >
          <div className="submit-success-dialog">
            <h2 id="reminder-delete-confirm-title">Hapus Pengingat Aktif?</h2>
            <p>
              Pengingat <strong>"{deleteConfirmTarget.title}"</strong> masih
              aktif tampil di unit. Yakin ingin menghapusnya dari daftar?
            </p>
            <div className="submit-success-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={actionBusy}
                onClick={() => setDeleteConfirmTarget(null)}
              >
                Batal
              </button>
              <button
                type="button"
                className="primary-button is-danger-btn"
                disabled={actionBusy}
                onClick={async () => {
                  const id = deleteConfirmTarget.id
                  const ok = await commitDeleteReminder(id)
                  if (ok) setDeleteConfirmTarget(null)
                }}
              >
                {actionBusy ? "Menghapus..." : "Ya, Hapus Pengingat"}
              </button>
            </div>
          </div>
          <button
            type="button"
            className="overlay-close"
            aria-label="Tutup konfirmasi hapus pengingat"
            disabled={actionBusy}
            onClick={() => {
              if (!actionBusy) setDeleteConfirmTarget(null)
            }}
          />
        </div>
      )}
    </div>
  )
}

export default AdminReminderModal

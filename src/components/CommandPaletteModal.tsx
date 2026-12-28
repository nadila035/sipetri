import { useEffect, useMemo, useRef, useState } from "react"
import type { AuthSession, HistoryRecord } from "../types"
import {
  buildCommandPaletteItems,
  filterCommandPaletteItems,
  type CommandPaletteCategory,
  type CommandPaletteItem,
} from "../utils/commandPalette"
import { useDialog } from "../utils/useDialog"
import { Icon } from "./Icon"

type CommandPaletteModalProps = {
  open: boolean
  session: AuthSession
  records: HistoryRecord[]
  activeMenu: string
  onClose: () => void
  onSelectItem: (item: CommandPaletteItem) => void
}

const CATEGORY_LABELS: Record<CommandPaletteCategory, string> = {
  menu: "Menu Navigasi",
  action: "Aksi Cepat",
  document: "Dokumen & Laporan",
  unit: "Unit Pelapor",
}

const CATEGORY_ORDER: CommandPaletteCategory[] = [
  "menu",
  "action",
  "document",
  "unit",
]

export function CommandPaletteModal({
  open,
  session,
  records,
  activeMenu,
  onClose,
  onSelectItem,
}: CommandPaletteModalProps) {
  const [query, setQuery] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useDialog(open, onClose, ".command-palette-overlay")

  const allItems = useMemo(
    () =>
      open
        ? buildCommandPaletteItems({ session, records, activeMenu })
        : [],
    [open, session, records, activeMenu],
  )

  const filteredItems = useMemo(
    () => filterCommandPaletteItems(allItems, query),
    [allItems, query],
  )

  const groupedSections = useMemo(() => {
    const groups: Array<{
      category: CommandPaletteCategory
      label: string
      entries: Array<{ item: CommandPaletteItem; flatIndex: number }>
    }> = []
    let cursor = 0
    for (const category of CATEGORY_ORDER) {
      const matched = filteredItems.filter((item) => item.category === category)
      if (matched.length === 0) continue
      groups.push({
        category,
        label: CATEGORY_LABELS[category],
        entries: matched.map((item) => ({ item, flatIndex: cursor++ })),
      })
    }
    return groups
  }, [filteredItems])

  useEffect(() => {
    if (!open) return
    setQuery("")
    setActiveIndex(0)
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (!open || !listRef.current) return
    const activeButton = listRef.current.querySelector<HTMLElement>(
      `[data-palette-index="${activeIndex}"]`,
    )
    activeButton?.scrollIntoView({ block: "nearest" })
  }, [activeIndex, open])

  if (!open) return null

  const safeIndex =
    filteredItems.length > 0
      ? Math.min(activeIndex, filteredItems.length - 1)
      : -1

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (filteredItems.length === 0) return
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setActiveIndex((prev) => (prev + 1) % filteredItems.length)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setActiveIndex(
        (prev) => (prev - 1 + filteredItems.length) % filteredItems.length,
      )
    } else if (event.key === "Home") {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === "End") {
      event.preventDefault()
      setActiveIndex(filteredItems.length - 1)
    } else if (event.key === "Enter" && safeIndex >= 0) {
      event.preventDefault()
      const chosen = filteredItems[safeIndex]
      if (chosen) {
        onSelectItem(chosen)
      }
    }
  }

  const placeholderText =
    session.role === "admin"
      ? "Cari menu, unit (mis. S1-TI, FTEN), atau kode dokumen (SK / LTW)..."
      : session.role === "pimpinan" && (session.monitoredSubUnits?.length ?? 0) > 0
        ? "Cari menu, unit binaan, atau kode dokumen..."
        : "Cari menu atau kode dokumen unit Anda..."

  return (
    <div
      className="command-palette-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Pencarian cepat SIPETRI"
    >
      <button
        type="button"
        className="overlay-close"
        aria-label="Tutup pencarian cepat"
        onClick={onClose}
      />
      <section className="command-palette-dialog">
        <div className="command-palette-search">
          <span className="command-palette-search-icon" aria-hidden="true">
            <Icon name="search" size={18} />
          </span>
          <input
            ref={inputRef}
            id="command-palette-input"
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-activedescendant={
              safeIndex >= 0 ? `palette-opt-${safeIndex}` : undefined
            }
            aria-label="Kata kunci pencarian cepat"
            placeholder={placeholderText}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
          />
          {query && (
            <button
              type="button"
              className="command-palette-clear"
              aria-label="Kosongkan pencarian"
              onClick={() => {
                setQuery("")
                inputRef.current?.focus()
              }}
            >
              Bersihkan
            </button>
          )}
          <kbd className="command-palette-esc" aria-hidden="true">
            Esc
          </kbd>
        </div>

        <div
          ref={listRef}
          id="command-palette-listbox"
          role="listbox"
          className="command-palette-list"
          data-lenis-prevent
        >
          {groupedSections.length > 0 ? (
            groupedSections.map((group) => (
              <div key={group.category} className="command-palette-group">
                <div className="command-palette-group-title">{group.label}</div>
                {group.entries.map(({ item, flatIndex }) => {
                  const isActive = flatIndex === safeIndex
                  return (
                    <button
                      key={item.id}
                      id={`palette-opt-${flatIndex}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-palette-index={flatIndex}
                      className={`command-palette-item${isActive ? " is-active" : ""}`}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => onSelectItem(item)}
                    >
                      <span
                        className="command-palette-item-icon"
                        aria-hidden="true"
                      >
                        <Icon name={item.icon} size={16} />
                      </span>
                      <span className="command-palette-item-copy">
                        <strong>{item.title}</strong>
                        <small>{item.subtitle}</small>
                      </span>
                      {item.badge && (
                        <span
                          className={`command-palette-badge is-${item.badgeTone ?? "neutral"}`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            ))
          ) : (
            <div className="command-palette-empty" role="status">
              <strong>Tidak ada hasil untuk &ldquo;{query}&rdquo;</strong>
              <span>
                Coba kata kunci lain seperti kode dokumen (`SK`, `LTW`), nama
                menu, atau kode unit.
              </span>
            </div>
          )}
        </div>

        <footer className="command-palette-footer">
          <div className="command-palette-hints">
            <span>
              <kbd>↑</kbd> <kbd>↓</kbd> Navigasi
            </span>
            <span>
              <kbd>Enter</kbd> Buka
            </span>
            <span>
              <kbd>Esc</kbd> Tutup
            </span>
          </div>
          <span className="command-palette-count">
            {filteredItems.length} hasil
          </span>
        </footer>
      </section>
    </div>
  )
}

export default CommandPaletteModal

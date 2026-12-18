import type { AuthSession } from "../types"
import { Icon } from "./Icon"

type LockedUnitIdentityCardProps = {
  unit: string
  subUnit: string
  session: AuthSession | null
}

export function formatUnitHierarchyDisplay(
  unit: string,
  subUnit: string,
  session: AuthSession | null,
) {
  const primaryUnit = subUnit || unit || "-"
  const hierarchyParts =
    session?.hierarchyPath && session.hierarchyPath.length > 1
      ? session.hierarchyPath.slice(0, -1)
      : []
  const hierarchySubtitle =
    hierarchyParts.length > 0
      ? hierarchyParts.join(" > ")
      : unit && unit !== primaryUnit
        ? unit
        : session?.tierLabel || "Unit Terverifikasi"
  return { primaryUnit, hierarchySubtitle }
}

/**
 * Resolves progressive ancestor trail and active entity name without redundant tier badges.
 */
export function getUnitBreadcrumbParts(
  unitLabel: string,
  hierarchyLabel?: string,
  session?: AuthSession | null,
): { ancestors: string[]; activeUnit: string } {
  const path =
    session?.hierarchyPath && session.hierarchyPath.length > 0
      ? session.hierarchyPath
      : []
  if (path.length > 0) {
    const activeUnit = path[path.length - 1] || unitLabel || "-"
    const seen = new Set<string>([activeUnit.toLowerCase()])
    const ancestors: string[] = []
    for (const part of path.slice(0, -1)) {
      const clean = part.trim()
      if (!clean || seen.has(clean.toLowerCase())) continue
      seen.add(clean.toLowerCase())
      ancestors.push(clean)
    }
    return {
      ancestors,
      activeUnit,
    }
  }
  const active = unitLabel || "-"
  const cleanedHierarchy = (hierarchyLabel ?? "").trim()
  if (
    !cleanedHierarchy ||
    cleanedHierarchy === active ||
    cleanedHierarchy === "Pimpinan" ||
    cleanedHierarchy === "Manajemen Atas" ||
    cleanedHierarchy === "Unit Kerja" ||
    cleanedHierarchy === "Sesi Unit Terkunci"
  ) {
    return { ancestors: [], activeUnit: active }
  }
  const ancestors = cleanedHierarchy
    .split(/\s*>\s*/)
    .map((part) => part.trim())
    .filter((part) => part && part !== active)
  return { ancestors, activeUnit: active }
}

/**
 * Unified inline hierarchy breadcrumb with active unit pill.
 */
export function UnitIdentityMeta({
  unitLabel,
  hierarchyLabel,
  session,
}: {
  unitLabel: string
  hierarchyLabel?: string
  session?: AuthSession | null
}) {
  const { ancestors, activeUnit } = getUnitBreadcrumbParts(
    unitLabel,
    hierarchyLabel,
    session,
  )
  return (
    <span className="unit-hierarchy-meta">
      <span
        className="unit-hierarchy-trail"
        title="Identitas unit terkunci otomatis sesuai sesi akun"
      >
        <span className="unit-hierarchy-icon" aria-hidden="true">
          <Icon name="building" size={15} />
        </span>
        {ancestors.map((ancestor, idx) => (
          <span
            className="unit-hierarchy-ancestor-wrap"
            key={`${ancestor}-${idx}`}
          >
            <span className="unit-hierarchy-ancestor">{ancestor}</span>
            <span className="unit-hierarchy-sep" aria-hidden="true">
              <Icon name="chevron" size={12} />
            </span>
          </span>
        ))}
        <strong className="unit-hierarchy-active">{activeUnit}</strong>
      </span>
    </span>
  )
}

/**
 * Displays the session-locked reporting unit and parent hierarchy in a separate
 * identity card matching the period selection card.
 */
export function LockedUnitIdentityCard({
  unit,
  subUnit,
  session,
}: LockedUnitIdentityCardProps) {
  const { primaryUnit, hierarchySubtitle } = formatUnitHierarchyDisplay(
    unit,
    subUnit,
    session,
  )

  return (
    <div className="identity-block organization-block">
      <div className="identity-inline-head">
        <Icon name="lock" size={16} />
        <span>Unit Pelapor (Terkunci Sesi)</span>
      </div>
      <div className="locked-unit-summary">
        <strong>{primaryUnit}</strong>
        <span>{hierarchySubtitle}</span>
      </div>
    </div>
  )
}

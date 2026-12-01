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
        : session?.tierLabel || "Sesi Unit Terkunci"
  return { primaryUnit, hierarchySubtitle }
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

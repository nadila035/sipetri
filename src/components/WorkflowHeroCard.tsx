import type { ReactNode } from "react"
import type { AuthSession, MasterStrategicGoal } from "../types"
import { formatStrategicGoalCode } from "../utils/strategicGoals"
import { Icon } from "./Icon"
import { UnitIdentityMeta } from "./LockedUnitIdentityCard"

export type GoalCodeLookup = {
  byId: Map<string, string>
  byName: Map<string, string>
}

export function buildGoalCodeLookup(
  goals: MasterStrategicGoal[],
): GoalCodeLookup {
  const byId = new Map<string, string>()
  const byName = new Map<string, string>()
  goals.forEach((goal, idx) => {
    const compactCode = formatStrategicGoalCode(goal.code, idx + 1)
    if (goal.id) byId.set(goal.id, compactCode)
    if (goal.name) byName.set(goal.name.trim().toLowerCase(), compactCode)
  })
  return { byId, byName }
}

export function resolveGoalCode(
  lookup: GoalCodeLookup,
  goalId?: string,
  goalName?: string,
): string {
  if (goalId) {
    const byId = lookup.byId.get(goalId)
    if (byId) return byId
  }
  if (goalName) {
    return lookup.byName.get(goalName.trim().toLowerCase()) ?? ""
  }
  return ""
}

export type WorkflowStatusTone =
  | "idle"
  | "draft"
  | "waiting"
  | "sent"
  | "approved"
  | "revision"
  | "error"

export type WorkflowStepState = "done" | "active" | "warning" | "upcoming"

export type WorkflowStepItem = {
  stepNumber: number
  label: string
  state: WorkflowStepState
}

export type WorkflowHeroCardProps = {
  title: ReactNode
  statusLabel: string
  statusTone: WorkflowStatusTone
  controls: ReactNode
  unitLabel: string
  hierarchyLabel: string
  session?: AuthSession | null
  metaExtraLeft?: ReactNode
  metaRight: ReactNode
  steps: WorkflowStepItem[]
  stepperAriaLabel?: string
}

/**
 * Unified top workflow card for unit input pages, grouping page heading,
 * period selectors, session-locked unit metadata, and the 4-step workflow bar.
 */
export function WorkflowHeroCard({
  title,
  statusLabel,
  statusTone,
  controls,
  unitLabel,
  hierarchyLabel,
  session,
  metaExtraLeft,
  metaRight,
  steps,
  stepperAriaLabel = "Tahapan proses pelaporan",
}: WorkflowHeroCardProps) {
  return (
    <header className="workflow-hero-card">
      <div className="workflow-hero-top">
        <div className="workflow-hero-title-row">
          <h1 className="report-title">{title}</h1>
          <span
            className={`workflow-status-text is-${statusTone}`}
            role="status"
          >
            {statusTone === "approved" ? (
              <Icon name="check" size={14} />
            ) : (
              <span className="workflow-status-dot" aria-hidden="true" />
            )}
            <span>{statusLabel}</span>
          </span>
        </div>
        <div className="workflow-hero-controls">{controls}</div>
      </div>

      <div className="workflow-hero-meta">
        <div className="workflow-hero-meta-left">
          <UnitIdentityMeta
            unitLabel={unitLabel}
            hierarchyLabel={hierarchyLabel}
            session={session}
          />
          {metaExtraLeft}
        </div>
        <div className="workflow-hero-meta-right">{metaRight}</div>
      </div>

      <ol className="workflow-stepper" aria-label={stepperAriaLabel}>
        {steps.map((step) => (
          <li
            key={step.stepNumber}
            className={`workflow-step is-${step.state}`}
            aria-current={step.state === "active" ? "step" : undefined}
          >
            <span className="workflow-step-badge" aria-hidden="true">
              {step.state === "done" ? (
                <Icon name="check" size={12} />
              ) : step.state === "warning" ? (
                "!"
              ) : (
                step.stepNumber
              )}
            </span>
            <span className="workflow-step-label">{step.label}</span>
          </li>
        ))}
      </ol>
    </header>
  )
}

export default WorkflowHeroCard

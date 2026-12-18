import { useEffect, useRef } from "react"

import { animateDialog } from "./useMotion"

function getEffectiveZIndex(el: Element): number {
  let node: Element | null = el
  let best = 0
  while (node && node instanceof HTMLElement) {
    const raw = window.getComputedStyle(node).zIndex
    if (raw && raw !== "auto") {
      const parsed = Number.parseInt(raw, 10)
      if (Number.isFinite(parsed)) best = Math.max(best, parsed)
    }
    node = node.parentElement
  }
  return best
}

function isTopmostModalDialog(dialog: HTMLElement | null): boolean {
  if (!dialog || !dialog.isConnected) return false
  const dialogs = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[role="dialog"][aria-modal="true"]:not([aria-hidden="true"]):not([data-exiting="true"])',
    ),
  ).filter((el) => el.getClientRects().length > 0)
  if (dialogs.length === 0) return false
  let top = dialogs[0]
  let topZ = getEffectiveZIndex(top)
  for (let i = 1; i < dialogs.length; i += 1) {
    const candidate = dialogs[i]
    const z = getEffectiveZIndex(candidate)
    if (z >= topZ) {
      top = candidate
      topZ = z
    }
  }
  return top === dialog
}

export function useDialog(
  open: boolean,
  onClose: () => void,
  selector: string,
  options?: { animate?: boolean },
) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const animate = options?.animate !== false

  useEffect(() => {
    if (!open) return

    const previous = document.activeElement as HTMLElement | null

    // Pick the last matching non-exiting node so AnimatePresence exit duplicates are skipped
    const matches = Array.from(
      document.querySelectorAll<HTMLElement>(selector),
    ).filter(
      (el) =>
        el.getAttribute("aria-hidden") !== "true" &&
        el.getAttribute("data-exiting") !== "true",
    )
    const dialog = matches[matches.length - 1] ?? null

    const controls = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not(.overlay-close):not([tabindex="-1"]), input:not([tabindex="-1"]), select:not([tabindex="-1"]), textarea:not([tabindex="-1"]), a[href]:not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter(
        (el) => !el.hasAttribute("disabled") && el.getClientRects().length > 0,
      )

    controls()[0]?.focus({ preventScroll: true })

    const cleanupMotion = dialog && animate ? animateDialog(dialog) : undefined

    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        onCloseRef.current()
      }

      if (event.key === "Tab") {
        const elements = controls()

        const first = elements[0],
          last = elements[elements.length - 1]

        if (!first || !last) return
        if (!dialog?.contains(document.activeElement)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first)?.focus({ preventScroll: true })
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last?.focus({ preventScroll: true })
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first?.focus({ preventScroll: true })
        }
      }
    }

    const handleKeydown = (event: KeyboardEvent) => {
      if (!isTopmostModalDialog(dialog)) return
      keydown(event)
    }

    document.addEventListener("keydown", handleKeydown)

    return () => {
      cleanupMotion?.()
      document.removeEventListener("keydown", handleKeydown)
      if (
        previous &&
        previous.isConnected &&
        !document.querySelector(
          '[role="dialog"][aria-modal="true"]:not([aria-hidden="true"]):not([data-exiting="true"])',
        )
      ) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [open, selector, animate])
}

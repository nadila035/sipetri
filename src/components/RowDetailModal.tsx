import type { ReactNode } from "react"
import { AnimatePresence, motion } from "motion/react"
import { useDialog } from "../utils/useDialog"

export type RowDetailStatusTone =
  | "approved"
  | "draft"
  | "progress"
  | "idle"
  | "late"

type RowDetailModalProps = {
  open: boolean
  title: string
  statusText?: string
  statusTone?: RowDetailStatusTone
  wide?: boolean
  onClose: () => void
  children: ReactNode
}

/**
 * Clean light per-row detail dialog used for inspecting locked ACC Sasaran Kinerja
 * items and draft/submitted Laporan Triwulan row progress without entering edit mode.
 */
export function RowDetailModal({
  open,
  title,
  statusText,
  statusTone = "idle",
  wide = false,
  onClose,
  children,
}: RowDetailModalProps) {
  useDialog(open, onClose, ".row-detail-overlay", { animate: false })

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="submit-success-overlay row-detail-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="row-detail-modal-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
        >
          <motion.div
            className={`row-detail-dialog${wide ? " is-wide" : ""}`}
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <header className="row-detail-head">
              <div className="row-detail-title-group">
                <h2 id="row-detail-modal-title">{title}</h2>
                {statusText && (
                  <span className={`row-detail-status is-${statusTone}`}>
                    {statusText}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="row-detail-icon-close"
                aria-label={`Tutup ${title}`}
                onClick={onClose}
              >
                ×
              </button>
            </header>

            <div className="row-detail-body" data-lenis-prevent>
              {children}
            </div>

            <footer className="row-detail-foot">
              <button
                type="button"
                className="row-detail-close-btn"
                onClick={onClose}
              >
                Tutup
              </button>
            </footer>
          </motion.div>
          <button
            type="button"
            className="overlay-close"
            aria-label={`Tutup ${title}`}
            onClick={onClose}
          />
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export default RowDetailModal

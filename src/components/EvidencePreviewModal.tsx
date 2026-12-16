import { useState } from "react"
import type { EvidenceAttachment } from "../types"
import { useDialog } from "../utils/useDialog"
import { isUploadedEvidenceUrl } from "../utils/triwulanInput"
import { Icon } from "./Icon"

export type EvidencePreviewTarget = {
  title: string
  subtitle?: string
  url: string
  attachment?: EvidenceAttachment
  canVerify?: boolean
  onVerifiedChange?: (updated: EvidenceAttachment) => void
}

function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return "-"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function EvidencePreviewModal({
  target,
  onClose,
}: {
  target: EvidencePreviewTarget | null
  onClose: () => void
}) {
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState("")
  const [localAttachment, setLocalAttachment] = useState<
    EvidenceAttachment | undefined
  >(target?.attachment)

  useDialog(Boolean(target), onClose, ".evidence-preview-overlay")

  if (!target) return null

  const attachment =
    localAttachment?.id === target.attachment?.id
      ? localAttachment
      : target.attachment
  const url = (attachment?.url || target.url || "").trim()
  const isUploaded = Boolean(attachment || isUploadedEvidenceUrl(url))
  const mime = (attachment?.mimeType || "").toLowerCase()
  const isImage = mime.startsWith("image/")
  const isPdf = mime === "application/pdf"

  const handleToggleVerify = async () => {
    if (!attachment?.id || verifying) return
    setVerifyError("")
    setVerifying(true)
    try {
      const nextVerified = !attachment.verified
      const res = await fetch(
        `/api/evidence/${encodeURIComponent(attachment.id)}/verify`,
        {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ verified: nextVerified }),
        },
      )
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        attachment?: EvidenceAttachment
        error?: string
      } | null
      if (!res.ok || !body?.ok || !body.attachment) {
        setVerifyError(
          body?.error || "Gagal memperbarui status verifikasi berkas.",
        )
        return
      }
      setLocalAttachment(body.attachment)
      target.onVerifiedChange?.(body.attachment)
    } catch {
      setVerifyError("Koneksi ke server gagal saat memverifikasi berkas.")
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div
      className="submit-success-overlay evidence-preview-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="evidence-preview-title"
    >
      <div className="evidence-preview-dialog">
        <header className="evidence-preview-head">
          <div>
            <span className="evidence-preview-kicker">
              {isUploaded ? "Berkas Bukti Terunggah" : "Tautan Bukti Cloud"}
            </span>
            <h2 id="evidence-preview-title">{target.title}</h2>
            {target.subtitle && <p>{target.subtitle}</p>}
          </div>
          <button
            type="button"
            className="sop-guide-close"
            aria-label="Tutup pratinjau bukti"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="evidence-preview-body">
          {attachment && (
            <div className="evidence-meta-strip">
              <span>
                <Icon name="file" size={14} /> {attachment.name}
              </span>
              <span>Ukuran: {formatFileSize(attachment.size)}</span>
              {attachment.uploadedBy && (
                <span>Diunggah: {attachment.uploadedBy}</span>
              )}
              <span
                className={`status-chip ${attachment.verified ? "disetujui" : "menunggu"}`}
              >
                {attachment.verified
                  ? `Terverifikasi${attachment.verifiedBy ? ` (${attachment.verifiedBy})` : ""}`
                  : "Belum Diverifikasi Peninjau"}
              </span>
            </div>
          )}

          {verifyError && (
            <div className="login-error" role="alert">
              <span>!</span>
              <span>{verifyError}</span>
            </div>
          )}

          {isUploaded && isImage ? (
            <div className="evidence-preview-canvas">
              <img src={url} alt={attachment?.name || target.title} />
            </div>
          ) : isUploaded && isPdf ? (
            <div className="evidence-preview-canvas is-pdf">
              <iframe
                title={attachment?.name || "Pratinjau PDF Eviden"}
                src={url}
              />
            </div>
          ) : (
            <div className="evidence-preview-external-box">
              <Icon name={isUploaded ? "file" : "download"} size={28} />
              <strong>
                {isUploaded
                  ? attachment?.name || "Dokumen Eviden"
                  : "Tautan Penyimpanan Cloud"}
              </strong>
              <p className="evidence-preview-url">{url}</p>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="primary-button"
              >
                {isUploaded ? "Unduh / Buka Berkas" : "Buka Tautan Bukti"}
              </a>
            </div>
          )}
        </div>

        <footer className="evidence-preview-foot">
          <div className="evidence-preview-foot-left">
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="secondary-button"
            >
              <Icon name="download" size={14} />
              <span>{isUploaded ? "Unduh Berkas" : "Buka di Tab Baru"}</span>
            </a>
            {target.canVerify && attachment?.id && (
              <button
                type="button"
                className={
                  attachment.verified ? "secondary-button" : "primary-button"
                }
                disabled={verifying}
                onClick={() => void handleToggleVerify()}
              >
                <Icon name="checkCircle" size={14} />
                <span>
                  {verifying
                    ? "Memproses..."
                    : attachment.verified
                      ? "Batalkan Verifikasi Berkas"
                      : "Verifikasi Berkas Eviden"}
                </span>
              </button>
            )}
          </div>
          <button type="button" className="secondary-button" onClick={onClose}>
            Tutup
          </button>
        </footer>
      </div>
      <button
        type="button"
        className="overlay-close"
        aria-label="Tutup pratinjau bukti"
        onClick={onClose}
      />
    </div>
  )
}

export default EvidencePreviewModal

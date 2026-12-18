import { useEffect, useState } from "react"
import type { EvidenceAttachment } from "../types"
import { useDialog } from "../utils/useDialog"
import { isUploadedEvidenceUrl, isValidEvidenceLink } from "../utils/triwulanInput"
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

function inferMimeFromName(nameOrUrl?: string): string {
  const clean = (nameOrUrl || "").split("?")[0].toLowerCase()
  if (clean.endsWith(".pdf")) return "application/pdf"
  if (clean.endsWith(".png")) return "image/png"
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "image/jpeg"
  if (clean.endsWith(".webp")) return "image/webp"
  if (clean.endsWith(".docx"))
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  if (clean.endsWith(".doc")) return "application/msword"
  if (clean.endsWith(".xlsx"))
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  if (clean.endsWith(".xls")) return "application/vnd.ms-excel"
  return ""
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
  const [detectedMime, setDetectedMime] = useState("")
  const [previewError, setPreviewError] = useState("")

  // Reset modal state whenever target changes (Item 27: no stale error/attachment)
  useEffect(() => {
    setVerifyError("")
    setPreviewError("")
    setVerifying(false)
    setLocalAttachment(target?.attachment)
    setDetectedMime(
      target?.attachment?.mimeType ||
        inferMimeFromName(target?.attachment?.name || target?.url) ||
        "",
    )
  }, [target?.url, target?.attachment?.id, target?.attachment?.mimeType, target?.attachment?.name])

  const attachment =
    localAttachment?.id && localAttachment.id === target?.attachment?.id
      ? localAttachment
      : target?.attachment
  const url = (attachment?.url || target?.url || "").trim()
  const isUploaded = isUploadedEvidenceUrl(url)
  const isSafeExternal = !isUploaded && Boolean(url) && isValidEvidenceLink(url)
  const hasSafeHref = isUploaded || isSafeExternal

  // Sniff Content-Type for uploaded files when attachment metadata was omitted
  useEffect(() => {
    if (!target || !isUploaded || !url || detectedMime) return
    let cancelled = false
    fetch(url, { method: "GET", credentials: "include" })
      .then((res) => {
        if (cancelled) return
        if (!res.ok) {
          setPreviewError(
            res.status === 403
              ? "Anda tidak memiliki izin mengakses berkas bukti ini."
              : res.status === 404
                ? "Berkas bukti tidak ditemukan di server."
                : `Gagal memuat berkas bukti (HTTP ${res.status}).`,
          )
          return
        }
        const ct = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
        if (ct) setDetectedMime(ct)
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewError("Gagal memeriksa pratinjau berkas dari server.")
        }
      })
    return () => {
      cancelled = true
    }
  }, [target, isUploaded, url, detectedMime])

  useDialog(Boolean(target), onClose, ".evidence-preview-overlay")

  if (!target) return null

  const mime = (attachment?.mimeType || detectedMime || inferMimeFromName(attachment?.name || url)).toLowerCase()
  const isImage = mime.startsWith("image/")
  const isPdf = mime === "application/pdf"
  const downloadHref = !hasSafeHref
    ? "#"
    : isUploaded
      ? `${url}${url.includes("?") ? "&" : "?"}download=1`
      : url
  const downloadFilename = attachment?.name || "berkas-eviden"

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

          {!hasSafeHref ? (
            <div className="evidence-preview-external-box" role="alert">
              <Icon name="alert" size={28} />
              <strong>Tautan bukti tidak aman atau tidak valid</strong>
              <p className="evidence-preview-url">
                Tautan tidak diawali https:// yang valid atau mengandung pola path
                yang tidak diizinkan sehingga diblokir oleh sistem.
              </p>
            </div>
          ) : previewError ? (
            <div className="evidence-preview-external-box" role="alert">
              <Icon name="alert" size={28} />
              <strong>Pratinjau tidak dapat ditampilkan</strong>
              <p className="evidence-preview-url">{previewError}</p>
              <a
                href={downloadHref}
                download={isUploaded ? downloadFilename : undefined}
                target={isUploaded ? undefined : "_blank"}
                rel={isUploaded ? undefined : "noopener noreferrer"}
                className="primary-button"
              >
                {isUploaded ? "Unduh Berkas" : "Buka Tautan Bukti"}
              </a>
            </div>
          ) : isUploaded && isImage ? (
            <div className="evidence-preview-canvas">
              <img
                src={url}
                alt={attachment?.name || target.title}
                onError={() =>
                  setPreviewError(
                    "Gambar gagal dimuat di pratinjau. Gunakan tombol Unduh Berkas di bawah.",
                  )
                }
              />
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
              <p className="evidence-preview-url">
                {isUploaded
                  ? "Format dokumen Office (.doc/.docx/.xls/.xlsx) dapat langsung diunduh untuk dibuka di aplikasi perangkat Anda."
                  : url}
              </p>
              <a
                href={downloadHref}
                download={isUploaded ? downloadFilename : undefined}
                target={isUploaded ? undefined : "_blank"}
                rel={isUploaded ? undefined : "noopener noreferrer"}
                className="primary-button"
              >
                {isUploaded ? "Unduh Berkas" : "Buka Tautan Bukti"}
              </a>
            </div>
          )}
        </div>

        <footer className="evidence-preview-foot">
          <div className="evidence-preview-foot-left">
            {hasSafeHref && (
              <a
                href={downloadHref}
                download={isUploaded ? downloadFilename : undefined}
                target={isUploaded ? undefined : "_blank"}
                rel={isUploaded ? undefined : "noopener noreferrer"}
                className="secondary-button"
              >
                <Icon name="download" size={14} />
                <span>{isUploaded ? "Unduh Berkas" : "Buka di Tab Baru"}</span>
              </a>
            )}
            {isUploaded && hasSafeHref && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="secondary-button"
              >
                <Icon name="eye" size={14} />
                <span>Buka Tab Baru</span>
              </a>
            )}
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

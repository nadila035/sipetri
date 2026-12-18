import type { HistoryRecord, MasterStrategicGoal } from "../types/index.ts"
import { DEFAULT_STRATEGIC_GOALS } from "./strategicGoals.ts"
import {
  buildTriwulanNotesText,
  computeTableMergeSpans,
  formatDisplayDocumentCode,
  getSasaranKinerjaDisplayRows,
  getTriwulanDisplayRows,
  isAnnualClosingQuarter,
} from "./format.ts"
import { getOrganizationNode, resolveOrganization } from "./organizations.ts"
import { checkEvidenceLink, isUploadedEvidenceUrl, isValidEvidenceLink } from "./triwulanInput.ts"
import { deadlineTimezone, formatStatusLabel, type Period } from "./workflow.ts"

function joinPositionAndName(titleRaw: string, nameRaw: string): string {
  const title = titleRaw.trim()
  const name = nameRaw.trim()
  if (!title) return name
  if (!name) return title
  const titleLower = title.toLowerCase()
  const nameLower = name.toLowerCase()
  if (nameLower.startsWith(titleLower)) return name
  const titleWords = title.split(/\s+/)
  const nameWords = name.split(/\s+/)
  const maxOverlap = Math.min(titleWords.length, nameWords.length)
  for (let k = maxOverlap; k >= 1; k -= 1) {
    let matches = true
    for (let i = 0; i < k; i += 1) {
      if (
        titleWords[titleWords.length - k + i].toLowerCase() !==
        nameWords[i].toLowerCase()
      ) {
        matches = false
        break
      }
    }
    if (matches) {
      const rest = nameWords.slice(k).join(" ")
      return rest ? `${title} ${rest}` : title
    }
  }
  return `${title} ${name}`
}

export function resolveUnitSuperiorLabel(
  record: Pick<HistoryRecord, "unit" | "parentUnit" | "subUnit">,
): string {
  const org = resolveOrganization(record)
  const subId = org?.subUnit || record.subUnit || record.unit
  const node = getOrganizationNode(subId)
  const parentId =
    node?.parentId ||
    (org?.parentUnit && org.parentUnit !== org.subUnit ? org.parentUnit : null) ||
    (record.parentUnit && record.parentUnit !== record.unit
      ? record.parentUnit
      : null) ||
    "Rektor"
  const parentNode = getOrganizationNode(parentId)
  if (!parentNode) return parentId
  const combined = joinPositionAndName(parentNode.positionTitle, parentNode.name)
  if (
    parentNode.id === "Rektor" ||
    parentNode.id.toLowerCase() === parentNode.name.trim().toLowerCase()
  ) {
    return combined
  }
  return `${combined} (${parentNode.id})`
}

export function resolveReportCreatorMeta(
  record: Pick<HistoryRecord, "unit" | "parentUnit" | "subUnit" | "author">,
): { roleUnitLabel: string; signatureName: string } {
  const org = resolveOrganization(record)
  const subId = org?.subUnit || record.subUnit || record.unit
  const node = getOrganizationNode(subId)
  const roleUnitLabel = node
    ? joinPositionAndName(node.positionTitle, node.name)
    : record.unit || ""
  const rawAuthor = record.author?.trim() ?? ""
  const signatureName =
    rawAuthor && rawAuthor !== "-" && rawAuthor.toLowerCase() !== "admin"
      ? rawAuthor
      : ""
  return { roleUnitLabel, signatureName }
}

export function formatPrintDateTime(now = new Date()): string {
  const datePart = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: deadlineTimezone,
  }).format(now)
  const timePart = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: deadlineTimezone,
  }).format(now)
  return `${datePart}, ${timePart} WIB`
}

function escapeHtml(raw?: string | null): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function formatCellText(raw?: string | null): string {
  const trimmed = raw?.trim() ?? ""
  return trimmed.length > 0 ? trimmed : "-"
}

function textAlignFor(raw?: string | null): "left" | "center" {
  return formatCellText(raw) === "-" ? "center" : "left"
}

function formatMultilineHtml(raw?: string | null): string {
  return escapeHtml(formatCellText(raw)).replace(/\r?\n/g, "<br/>")
}

function renderEvidenceHtml(raw?: string | null, fileName?: string | null): string {
  const trimmed = formatCellText(raw)
  if (isValidEvidenceLink(trimmed) || isUploadedEvidenceUrl(trimmed)) {
    const safeHref = escapeHtml(trimmed)
    const label = isUploadedEvidenceUrl(trimmed)
      ? escapeHtml(
          fileName?.trim() ||
            `Berkas Terunggah (${checkEvidenceLink(trimmed).provider || "Server SIPETRI"})`,
        )
      : safeHref
    return `<a class="pdf-evidence-link" href="${safeHref}" target="_blank" rel="noopener noreferrer">${label}</a>`
  }
  return escapeHtml(trimmed)
}

/**
 * Membangun dokumen HTML A4 Landscape siap cetak/simpan PDF yang terisolasi
 * agar tabel 6/13 kolom, merge sel vertikal, header berulang, status "Sudah Dilaporkan",
 * dan tautan dokumen (evidence) tercetak rapi tanpa terpotong.
 */
function formatGoalWithCompactCode(
  goalName: string,
  goals: MasterStrategicGoal[] = DEFAULT_STRATEGIC_GOALS,
): string {
  const clean = formatCellText(goalName)
  if (clean === "-") return "-"
  if (/^SS[\s_-]*0*\d+/i.test(clean)) return clean
  const norm = clean.toLowerCase()
  const matched = goals.find((g) => g.name.trim().toLowerCase() === norm)
  if (!matched) return clean
  const m = matched.code.trim().toUpperCase().match(/^SS[\s_-]*0*(\d+)$/)
  const compact = m ? `SS${m[1].padStart(2, "0")}` : matched.code.trim()
  return `${compact} - ${clean}`
}

export function buildPrintablePdfHtml(
  record: HistoryRecord,
  options?: {
    logoUrl?: string
    printedDateText?: string
    printedAtText?: string
    strategicGoals?: MasterStrategicGoal[]
    periods?: Record<string, Period>
    nowMs?: number
  },
): string {
  const now = new Date()
  const goalCatalog =
    options?.strategicGoals && options.strategicGoals.length > 0
      ? options.strategicGoals
      : DEFAULT_STRATEGIC_GOALS
  const docYear = record.period.match(/\b(\d{4})\b/)?.[1] ?? "2026"
  const displayCode =
    record.id === "PRATINJAU-SEMENTARA"
      ? "Draf Pratinjau (Belum Dikirim)"
      : formatDisplayDocumentCode(record)
  const statusDisplay =
    record.id === "PRATINJAU-SEMENTARA"
      ? "Draf Pratinjau"
      : record.unsubmittedClosed
        ? "Tidak Terlaporkan"
        : formatStatusLabel(record.status)
  const logoSrc =
    options?.logoUrl ??
    (typeof window !== "undefined" && window.location?.origin
      ? `${window.location.origin}/logo-itpln.png`
      : "/logo-itpln.png")
  const printedDate =
    options?.printedDateText ??
    new Intl.DateTimeFormat("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: deadlineTimezone,
    }).format(now)
  const printedDateTime = options?.printedAtText ?? formatPrintDateTime(now)
  const superiorLabel = resolveUnitSuperiorLabel(record)
  const creatorMeta = resolveReportCreatorMeta(record)

  const unitWithParent =
    record.parentUnit && record.parentUnit !== record.unit
      ? `${record.unit} (${record.parentUnit})`
      : record.unit

  const docHeading =
    record.type === "Sasaran Kinerja"
      ? "SASARAN KINERJA INSTITUT TEKNOLOGI PLN"
      : isAnnualClosingQuarter(record)
        ? "LAPORAN KINERJA TRIWULAN IV (LAPORAN AKHIR TAHUN)"
        : "LAPORAN KINERJA TRIWULAN"

  const docSubHeading =
    record.type === "Sasaran Kinerja"
      ? `PERIODE ${record.period.toUpperCase()}`
      : `PERIODE ${record.period.replace("·", "TAHUN").toUpperCase()}`

  const metadataHtml =
    record.type === "Sasaran Kinerja"
      ? `
        <div class="meta-col">
          <p><b>NAMA UNIT / FAKULTAS</b><span>:</span><strong>${escapeHtml(unitWithParent)}</strong></p>
          <p><b>KODE DOKUMEN</b><span>:</span><strong>${escapeHtml(displayCode)}</strong></p>
        </div>
        <div class="meta-col">
          <p><b>PERIODE / TAHUN</b><span>:</span><strong>${escapeHtml(record.period)}</strong></p>
          <p><b>STATUS VERIFIKASI</b><span>:</span><strong>${escapeHtml(statusDisplay)}</strong></p>
        </div>`
      : `
        <div class="meta-col">
          <p><b>NAMA UNIT / FAKULTAS</b><span>:</span><strong>${escapeHtml(unitWithParent)}</strong></p>
          <p><b>PEMBUAT LAPORAN</b><span>:</span><strong>${escapeHtml(record.author || "Belum dicatat")}</strong></p>
          <p><b>KODE DOKUMEN</b><span>:</span><strong>${escapeHtml(displayCode)}</strong></p>
        </div>
        <div class="meta-col">
          <p><b>PERIODE LAPORAN</b><span>:</span><strong>${escapeHtml(record.period.split("·")[0].trim())}</strong></p>
          <p><b>TAHUN ANGGARAN</b><span>:</span><strong>${escapeHtml(docYear)}</strong></p>
          <p><b>STATUS VERIFIKASI</b><span>:</span><strong>${escapeHtml(statusDisplay)}</strong></p>
        </div>`

  let tableHtml = ""

  if (record.type === "Sasaran Kinerja") {
    const displayRows = getSasaranKinerjaDisplayRows(record)
    const spans = computeTableMergeSpans(displayRows)
    const bodyRows = displayRows
      .map((row, idx) => {
        const span = spans[idx]
        const stratText = formatGoalWithCompactCode(row.strategicGoal, goalCatalog)
        const progText = formatCellText(row.programName)
        const sasText = formatCellText(row.sasaran)
        const bulanText = formatCellText(row.bulanFormatted)
        const notesText = formatCellText(row.keterangan)

        return `<tr>
          ${span.noSpan > 0 ? `<td rowspan="${span.noSpan}" class="c-center c-bold">${span.groupNumber}</td>` : ""}
          ${span.goalSpan > 0 ? `<td rowspan="${span.goalSpan}" class="c-${textAlignFor(stratText)} ${stratText === "-" ? "" : "c-bold"}">${formatMultilineHtml(stratText)}</td>` : ""}
          ${span.programSpan > 0 ? `<td rowspan="${span.programSpan}" class="c-${textAlignFor(progText)}">${formatMultilineHtml(progText)}</td>` : ""}
          <td class="c-${textAlignFor(sasText)}">${formatMultilineHtml(sasText)}</td>
          <td class="c-center">${formatMultilineHtml(bulanText)}</td>
          <td class="c-${textAlignFor(notesText)}">${formatMultilineHtml(notesText)}</td>
        </tr>`
      })
      .join("")

    tableHtml = `
      <table class="pdf-table pdf-sasaran-table">
        <colgroup>
          <col style="width:4.5%"/>
          <col style="width:22.5%"/>
          <col style="width:21%"/>
          <col style="width:24%"/>
          <col style="width:14%"/>
          <col style="width:14%"/>
        </colgroup>
        <thead>
          <tr>
            <th class="th-green-full c-center">No</th>
            <th class="th-green-full">SASARAN STRATEGIS</th>
            <th class="th-green-full">PROGRAM KERJA</th>
            <th class="th-green-full">SASARAN KINERJA</th>
            <th class="th-green-full c-center">BULAN PELAKSANAAN PROGRAM KERJA</th>
            <th class="th-green-full">KETERANGAN</th>
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
      </table>`
  } else {
    const displayRows = getTriwulanDisplayRows(record, {
      periods: options?.periods,
      nowMs: options?.nowMs,
    })
    const spans = computeTableMergeSpans(displayRows)
    const bodyRows = displayRows
      .map((row, idx) => {
        const span = spans[idx]
        const sas = row.sasaran
        const goalText = formatGoalWithCompactCode(row.strategicGoal, goalCatalog)
        const programText = formatCellText(row.programName)
        const targetText = formatCellText(sas.target)
        const monthText = formatCellText(sas.month)
        const stageText = formatCellText(sas.stage)
        const realizationText = formatCellText(sas.realization)
        const percentageText = formatCellText(sas.percentage)
        const obstacleText = formatCellText(sas.obstacle)
        const solutionText = formatCellText(sas.solution)
        const solutionTimeText = formatCellText(sas.solutionTime)
        const notesText = buildTriwulanNotesText(sas)

        return `<tr>
          ${span.noSpan > 0 ? `<td rowspan="${span.noSpan}" class="c-center c-bold">${span.groupNumber}</td>` : ""}
          ${span.goalSpan > 0 ? `<td rowspan="${span.goalSpan}" class="c-${textAlignFor(goalText)} ${goalText === "-" ? "" : "c-bold"}">${formatMultilineHtml(goalText)}</td>` : ""}
          ${span.programSpan > 0 ? `<td rowspan="${span.programSpan}" class="c-${textAlignFor(programText)}">${formatMultilineHtml(programText)}</td>` : ""}
          <td class="c-${textAlignFor(targetText)}">${formatMultilineHtml(targetText)}</td>
          <td class="c-center">${formatMultilineHtml(monthText)}</td>
          <td class="c-${textAlignFor(stageText)}">${formatMultilineHtml(stageText)}</td>
          <td class="c-${textAlignFor(realizationText)}">${formatMultilineHtml(realizationText)}</td>
          <td class="c-center c-bold">${escapeHtml(percentageText)}</td>
          <td class="c-${textAlignFor(obstacleText)}">${formatMultilineHtml(obstacleText)}</td>
          <td class="c-${textAlignFor(solutionText)}">${formatMultilineHtml(solutionText)}</td>
          <td class="c-center">${formatMultilineHtml(solutionTimeText)}</td>
          <td class="c-${textAlignFor(notesText)}">${formatMultilineHtml(notesText)}</td>
          <td class="c-link-cell">${renderEvidenceHtml(sas.evidence, sas.evidenceFile?.name)}</td>
        </tr>`
      })
      .join("")

    tableHtml = `
      <table class="pdf-table pdf-triwulan-table">
        <colgroup>
          <col style="width:2.8%"/>
          <col style="width:9.2%"/>
          <col style="width:8.6%"/>
          <col style="width:8.6%"/>
          <col style="width:6.0%"/>
          <col style="width:8.4%"/>
          <col style="width:8.4%"/>
          <col style="width:5.2%"/>
          <col style="width:7.4%"/>
          <col style="width:7.6%"/>
          <col style="width:6.0%"/>
          <col style="width:10.0%"/>
          <col style="width:11.8%"/>
        </colgroup>
        <thead>
          <tr>
            <th class="th-blue c-center">No</th>
            <th class="th-blue">Sasaran Strategis</th>
            <th class="th-blue">Program Kerja ${escapeHtml(docYear)}</th>
            <th class="th-blue">Sasaran</th>
            <th class="th-blue c-center">BULAN PELAKSANAAN PROGRAM KERJA</th>
            <th class="th-blue">Tahap Pelaksanaan (Uraian)</th>
            <th class="th-blue">Realisasi Pelaksanaan (Uraian)</th>
            <th class="th-blue c-center">Realisasi Pelaksanaan (%)</th>
            <th class="th-pink">Kendala (diisi jika program kerja belum terlaksana)</th>
            <th class="th-pink">Rencana Penyelesaian Kendala (diisi jika pencapaian program kerja tidak sesuai dengan rencana)</th>
            <th class="th-pink">Waktu Penyelesaian kendala (diisi jika pencapaian program kerja tidak sesuai dengan rencana)</th>
            <th class="th-green">KETERANGAN</th>
            <th class="th-yellow">Link Evidence</th>
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
      </table>`
  }

  const signaturesHtml = `
        <div class="pdf-signatures">
          <div>
            <span>Mengetahui,</span>
            <b>${escapeHtml(superiorLabel)}</b>
            <i></i>
            <strong>( ........................................ )</strong>
          </div>
          <div>
            <span>Jakarta, ${escapeHtml(printedDate)}</span>
            <b>Pembuat Laporan</b>
            ${creatorMeta.roleUnitLabel ? `<small>${escapeHtml(creatorMeta.roleUnitLabel)}</small>` : ""}
            <i></i>
            <strong>${creatorMeta.signatureName ? escapeHtml(creatorMeta.signatureName) : "( ........................................ )"}</strong>
          </div>
        </div>`

  const safeTitle = displayCode.replace(/[^\w.-]+/g, "_")

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8"/>
  <title>${escapeHtml(safeTitle)}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 9mm 10mm 8mm;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: "Segoe UI", Arial, Helvetica, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .pdf-sheet {
      width: 100%;
    }
    .pdf-letterhead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      padding-bottom: 6px;
    }
    .pdf-logo { width: 74px; flex: none; }
    .pdf-logo img { width: 72px; height: auto; display: block; }
    .pdf-letterhead-copy { flex: 1; text-align: center; }
    .pdf-letterhead-copy h1 { margin: 0 0 2px; font-size: 14px; font-weight: 700; color: #0f172a; }
    .pdf-letterhead-copy p { margin: 0; font-size: 9.5px; color: #334155; line-height: 1.35; }
    .pdf-spacer { width: 74px; flex: none; }
    .pdf-rule {
      border-top: 2px solid #0f172a;
      border-bottom: 1px solid #0f172a;
      height: 4px;
      margin: 4px 0 8px;
    }
    .pdf-meta {
      display: flex;
      justify-content: space-between;
      gap: 20px;
      margin-bottom: 8px;
      font-size: 9px;
    }
    .meta-col { flex: 1; }
    .meta-col p {
      display: grid;
      grid-template-columns: 122px 10px 1fr;
      margin: 0 0 2px;
      line-height: 1.35;
    }
    .meta-col b { font-weight: 700; color: #1e293b; }
    .meta-col strong { font-weight: 600; color: #0f172a; }
    .pdf-title {
      text-align: center;
      margin: 4px 0 8px;
      page-break-after: avoid;
      break-after: avoid;
    }
    .pdf-title strong {
      display: block;
      font-size: 11.5px;
      font-weight: 800;
      letter-spacing: 0.02em;
      color: #0f172a;
    }
    .pdf-title span {
      display: block;
      font-size: 9.5px;
      font-weight: 600;
      color: #334155;
      margin-top: 2px;
    }
    .pdf-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    .pdf-table thead { display: table-header-group; }
    .pdf-table th, .pdf-table td {
      border: 1px solid #1e293b;
      padding: 4px 4px;
      vertical-align: top;
      line-height: 1.32;
    }
    .pdf-table th {
      font-weight: 700;
      text-align: center;
      vertical-align: middle;
      word-break: normal;
      overflow-wrap: break-word;
    }
    .pdf-sasaran-table th { font-size: 8.8px; }
    .pdf-sasaran-table td { font-size: 8.5px; overflow-wrap: anywhere; word-break: break-word; }
    .pdf-triwulan-table th { font-size: 7.1px; }
    .pdf-triwulan-table td { font-size: 7.2px; overflow-wrap: anywhere; word-break: break-word; }
    .th-green-full { background: #3fd24a; color: #0b1f0d; }
    .th-blue { background: #8ed8f8; color: #0c2231; }
    .th-pink { background: #f2cde5; color: #2b1223; }
    .th-green { background: #77df8a; color: #0c2614; }
    .th-yellow { background: #fff318; color: #292400; }
    .c-center { text-align: center; }
    .c-left { text-align: left; }
    .c-bold { font-weight: 700; }
    .c-link-cell {
      text-align: left;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .pdf-evidence-link {
      color: #1d4ed8;
      text-decoration: underline;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .pdf-signatures {
      display: flex;
      justify-content: space-between;
      gap: 40px;
      margin-top: 16px;
      padding: 0 24px;
      page-break-inside: avoid;
      break-inside: avoid;
      font-size: 9px;
    }
    .pdf-signatures > div {
      width: 240px;
      text-align: center;
    }
    .pdf-signatures span,
    .pdf-signatures b,
    .pdf-signatures strong,
    .pdf-signatures small {
      display: block;
    }
    .pdf-signatures i {
      display: block;
      height: 44px;
    }
    .pdf-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 14px;
      padding-top: 5px;
      border-top: 1px solid #cbd5e1;
      font-size: 8px;
      color: #475569;
      page-break-inside: avoid;
      break-inside: avoid;
    }
  </style>
</head>
<body>
  <article class="pdf-sheet">
    <header class="pdf-letterhead">
      <div class="pdf-logo">
        <img src="${escapeHtml(logoSrc)}" alt="Logo ITPLN"/>
      </div>
      <div class="pdf-letterhead-copy">
        <h1>Institut Teknologi Perusahaan Listrik Negara</h1>
        <p>Menara PLN Jalan Lingkar Luar Barat Duri Kosambi Cengkareng</p>
        <p>Website : www.itpln.ac.id / e-Mail : rektorat@itpln.ac.id / Telepon : 0215440342</p>
      </div>
      <div class="pdf-spacer"></div>
    </header>
    <div class="pdf-rule"></div>
    <section class="pdf-meta">${metadataHtml}</section>
    <section class="pdf-title">
      <strong>${escapeHtml(docHeading)}</strong>
      <span>${escapeHtml(docSubHeading)}</span>
    </section>
    ${tableHtml}
    ${signaturesHtml}
    <footer class="pdf-footer">
      <span>${escapeHtml(displayCode)}</span>
      <span>Dicetak melalui Sistem Pelaporan Triwulan ITPLN · ${escapeHtml(printedDateTime)}</span>
    </footer>
  </article>
</body>
</html>`
}

/**
 * Mencetak atau mengekspor PDF melalui iframe terisolasi A4 Landscape
 * agar tata letak tabel, merge sel, dan tautan bukti tercetak rapi tanpa terpotong.
 */
function launchPrintHtmlInIframe(html: string, pdfFileTitle: string): void {
  if (typeof document === "undefined" || typeof window === "undefined") return

  const iframe = document.createElement("iframe")
  iframe.setAttribute("aria-hidden", "true")
  iframe.style.position = "fixed"
  iframe.style.right = "0"
  iframe.style.bottom = "0"
  iframe.style.width = "0"
  iframe.style.height = "0"
  iframe.style.border = "0"
  iframe.style.opacity = "0"
  iframe.style.pointerEvents = "none"
  document.body.appendChild(iframe)

  const doc = iframe.contentDocument
  const win = iframe.contentWindow
  if (!doc || !win) {
    iframe.remove()
    window.print()
    return
  }

  const prevTitle = document.title

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    document.title = prevTitle
    iframe.remove()
  }

  let printed = false
  const triggerPrint = () => {
    if (printed) return
    printed = true
    document.title = pdfFileTitle
    win.addEventListener("afterprint", cleanup, { once: true })
    try {
      win.focus()
      win.print()
    } catch {
      cleanup()
      window.print()
      return
    }
    window.setTimeout(cleanup, 60_000)
  }

  doc.open()
  doc.write(html)
  doc.close()

  const imgs = Array.from(doc.images)
  if (imgs.length === 0 || imgs.every((img) => img.complete)) {
    window.setTimeout(triggerPrint, 80)
  } else {
    let remaining = imgs.filter((img) => !img.complete).length
    const onSettled = () => {
      remaining -= 1
      if (remaining <= 0) {
        window.setTimeout(triggerPrint, 60)
      }
    }
    for (const img of imgs) {
      if (!img.complete) {
        img.addEventListener("load", onSettled, { once: true })
        img.addEventListener("error", onSettled, { once: true })
      }
    }
    window.setTimeout(triggerPrint, 800)
  }
}

export function printRecordPdf(
  record: HistoryRecord,
  options?: {
    strategicGoals?: MasterStrategicGoal[]
    periods?: Record<string, Period>
    nowMs?: number
  },
): void {
  const html = buildPrintablePdfHtml(record, options)
  const displayCode =
    record.id === "PRATINJAU-SEMENTARA"
      ? `${record.type}_${record.period}`
      : formatDisplayDocumentCode(record)
  const pdfFileTitle = displayCode.replace(/[^\w.-]+/g, "_")
  launchPrintHtmlInIframe(html, pdfFileTitle)
}

export function buildAdminRecapPdfHtml(
  records: HistoryRecord[],
  options?: {
    year?: string
    quarter?: string
    unitFilter?: string
    docTypeLabel?: string
    printedBy?: string
    printedAtText?: string
    logoUrl?: string
  },
): string {
  const now = new Date()
  const printedBy = (options?.printedBy || "Admin").trim() || "Admin"
  const printedDateTime = options?.printedAtText ?? formatPrintDateTime(now)
  const logoSrc =
    options?.logoUrl ??
    (typeof window !== "undefined" && window.location?.origin
      ? `${window.location.origin}/logo-itpln.png`
      : "/logo-itpln.png")

  const periodScopeParts: string[] = []
  if (options?.quarter) periodScopeParts.push(`Triwulan ${options.quarter}`)
  if (options?.year) periodScopeParts.push(`Tahun ${options.year}`)
  const periodScope =
    periodScopeParts.length > 0
      ? periodScopeParts.join(" · ")
      : "Seluruh Tahun & Triwulan"
  const unitScope = options?.unitFilter?.trim() || "Seluruh Unit Kerja ITPLN"
  const docTypeScope =
    options?.docTypeLabel && options.docTypeLabel !== "Semua"
      ? options.docTypeLabel
      : "Sasaran Kinerja & Laporan Triwulan"

  const approvedCount = records.filter(
    (r) => r.status === "Disetujui" && !r.unsubmittedClosed,
  ).length
  const waitingCount = records.filter(
    (r) => r.status === "Menunggu" && !r.unsubmittedClosed,
  ).length
  const revisionCount = records.filter((r) => r.status === "Revisi").length
  const unsubmittedCount = records.filter((r) => Boolean(r.unsubmittedClosed)).length

  const summaryRowsHtml = records
    .map((rec, idx) => {
      const code = formatDisplayDocumentCode(rec)
      const org = resolveOrganization(rec)
      const subUnit = org?.subUnit || rec.subUnit || rec.unit || "-"
      const parentUnit = org?.parentUnit || rec.parentUnit || "-"
      const progCount =
        rec.type === "Sasaran Kinerja"
          ? getSasaranKinerjaDisplayRows(rec).length
          : getTriwulanDisplayRows(rec).length
      const statusText = rec.unsubmittedClosed
        ? "Tidak Terlaporkan"
        : formatStatusLabel(rec.status)
      return `<tr>
        <td class="c-center c-bold">${idx + 1}</td>
        <td>${escapeHtml(code)}</td>
        <td><strong>${escapeHtml(subUnit)}</strong></td>
        <td class="c-center">${escapeHtml(parentUnit)}</td>
        <td class="c-center">${escapeHtml(rec.type)}</td>
        <td class="c-center">${escapeHtml(rec.period)}</td>
        <td class="c-center">${progCount}</td>
        <td class="c-center">${escapeHtml(rec.sentAt || "-")}</td>
        <td class="c-center c-bold">${escapeHtml(statusText)}</td>
      </tr>`
    })
    .join("")

  const safeTitle = `Rekap_Keseluruhan_SIPETRI_${options?.year || "Semua"}_${options?.quarter ? `TW_${options.quarter}` : "Lengkap"}`.replace(
    /[^\w.-]+/g,
    "_",
  )

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8"/>
  <title>${escapeHtml(safeTitle)}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 11mm 12mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: "Times New Roman", Times, Georgia, serif;
      font-size: 10pt;
      line-height: 1.35;
    }
    .pdf-sheet { width: 100%; }
    .pdf-letterhead {
      display: grid;
      grid-template-columns: 62px 1fr 62px;
      align-items: center;
      gap: 12px;
      padding-bottom: 7px;
    }
    .pdf-logo img {
      width: 54px;
      height: 54px;
      object-fit: contain;
      display: block;
    }
    .pdf-letterhead-copy { text-align: center; }
    .pdf-letterhead-copy h1 {
      margin: 0 0 2px;
      font-size: 15pt;
      font-weight: 700;
      color: #0b4f88;
    }
    .pdf-letterhead-copy p {
      margin: 1px 0;
      font-size: 8.8pt;
      color: #1e293b;
    }
    .pdf-rule {
      border-top: 2.2px solid #0b4f88;
      border-bottom: 0.8px solid #0b4f88;
      height: 4px;
      margin: 2px 0 9px;
    }
    .pdf-meta {
      display: grid;
      grid-template-columns: 1.15fr 0.85fr;
      gap: 8px 20px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      padding: 7px 11px;
      margin-bottom: 10px;
      font-family: Arial, Helvetica, sans-serif;
      font-size: 8.4pt;
    }
    .pdf-meta p {
      margin: 2px 0;
      display: grid;
      grid-template-columns: 145px 10px 1fr;
      align-items: baseline;
    }
    .pdf-meta b {
      color: #334155;
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .pdf-meta strong {
      color: #0f172a;
      font-weight: 700;
    }
    .pdf-title {
      text-align: center;
      margin: 6px 0 9px;
      font-family: Arial, Helvetica, sans-serif;
    }
    .pdf-title strong {
      display: block;
      font-size: 11.5pt;
      letter-spacing: 0.03em;
      color: #0f172a;
    }
    .pdf-title span {
      display: block;
      margin-top: 2px;
      font-size: 9pt;
      font-weight: 700;
      color: #334155;
    }
    .pdf-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-family: Arial, Helvetica, sans-serif;
      font-size: 8pt;
      line-height: 1.3;
    }
    .pdf-table thead { display: table-header-group; }
    .pdf-table tr { page-break-inside: avoid; break-inside: avoid; }
    .pdf-table th, .pdf-table td {
      border: 1px solid #1e293b;
      padding: 4px 5px;
      vertical-align: middle;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .pdf-table th {
      background: #bdd7ee;
      font-weight: 700;
      text-align: center;
      color: #0f172a;
    }
    .c-center { text-align: center; }
    .c-bold { font-weight: 700; }
    .pdf-footer {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      border-top: 1px solid #cbd5e1;
      margin-top: 12px;
      padding-top: 5px;
      font-family: Arial, Helvetica, sans-serif;
      font-size: 7.5pt;
      color: #475569;
    }
  </style>
</head>
<body>
  <article class="pdf-sheet">
    <header class="pdf-letterhead">
      <div class="pdf-logo">
        <img src="${escapeHtml(logoSrc)}" alt="Logo ITPLN"/>
      </div>
      <div class="pdf-letterhead-copy">
        <h1>Institut Teknologi Perusahaan Listrik Negara</h1>
        <p>Menara PLN Jalan Lingkar Luar Barat Duri Kosambi Cengkareng</p>
        <p>Website : www.itpln.ac.id / e-Mail : rektorat@itpln.ac.id / Telepon : 0215440342</p>
      </div>
      <div class="pdf-spacer"></div>
    </header>
    <div class="pdf-rule"></div>
    <section class="pdf-meta">
      <div class="meta-col">
        <p><b>CAKUPAN PERIODE</b><span>:</span><strong>${escapeHtml(periodScope)}</strong></p>
        <p><b>CAKUPAN UNIT</b><span>:</span><strong>${escapeHtml(unitScope)}</strong></p>
        <p><b>JENIS DOKUMEN</b><span>:</span><strong>${escapeHtml(docTypeScope)}</strong></p>
      </div>
      <div class="meta-col">
        <p><b>TOTAL DOKUMEN</b><span>:</span><strong>${records.length} (${approvedCount} Sudah Dilaporkan · ${waitingCount} Menunggu · ${revisionCount} Revisi${unsubmittedCount > 0 ? ` · ${unsubmittedCount} Tidak Terlaporkan` : ""})</strong></p>
        <p><b>DICETAK OLEH</b><span>:</span><strong>${escapeHtml(printedBy)}</strong></p>
        <p><b>WAKTU CETAK</b><span>:</span><strong>${escapeHtml(printedDateTime)}</strong></p>
      </div>
    </section>
    <section class="pdf-title">
      <strong>REKAPITULASI KESELURUHAN PELAPORAN KINERJA &amp; TRIWULAN ITPLN</strong>
      <span>${escapeHtml(periodScope.toUpperCase())}</span>
    </section>
    <table class="pdf-table">
      <colgroup>
        <col style="width:4%"/>
        <col style="width:19%"/>
        <col style="width:15%"/>
        <col style="width:10%"/>
        <col style="width:13%"/>
        <col style="width:12%"/>
        <col style="width:8%"/>
        <col style="width:10%"/>
        <col style="width:9%"/>
      </colgroup>
      <thead>
        <tr>
          <th>No</th>
          <th>Kode Dokumen</th>
          <th>Unit Pelapor</th>
          <th>Induk Unit</th>
          <th>Jenis Dokumen</th>
          <th>Periode</th>
          <th>Baris</th>
          <th>Waktu Kirim</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>${summaryRowsHtml || '<tr><td colspan="9" class="c-center">Tidak ada data dokumen pada cakupan ini.</td></tr>'}</tbody>
    </table>
    <footer class="pdf-footer">
      <span>Rekap Keseluruhan Admin · Dicetak oleh: ${escapeHtml(printedBy)}</span>
      <span>Dicetak melalui Sistem Pelaporan Triwulan ITPLN · ${escapeHtml(printedDateTime)}</span>
    </footer>
  </article>
</body>
</html>`
}

export function printAdminRecapPdf(
  records: HistoryRecord[],
  options?: {
    year?: string
    quarter?: string
    unitFilter?: string
    docTypeLabel?: string
    printedBy?: string
  },
): string {
  const html = buildAdminRecapPdfHtml(records, options)
  const pdfFileTitle = `Rekap_Keseluruhan_SIPETRI_${options?.year || "Semua"}_${options?.quarter ? `TW_${options.quarter}` : "Lengkap"}`.replace(
    /[^\w.-]+/g,
    "_",
  )
  launchPrintHtmlInIframe(html, pdfFileTitle)
  return `Jendela cetak Rekap Keseluruhan PDF (${records.length} dokumen) siap disimpan.`
}

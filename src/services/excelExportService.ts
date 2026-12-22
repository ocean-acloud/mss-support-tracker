import * as XLSX from 'xlsx'
import {
  buildAnalyticsSheetData,
  injectNativeChartsIntoXlsx,
  type NativeChartSpec,
} from '../../api/_lib/excelAnalytics'
import { REPORT_COLUMNS, type ReportDocument } from '../types/report'
import { buildReportFileName } from '../utils/fileName'
import { formatMinutes, sumMinutes } from '../utils/time'
import { dateOnlyOf, recordCreatedIso, sortNewestFirst } from '../utils/month'

export { buildReportFileName }

function resolveExportTicketUrl(
  ticketNo: string,
  explicitUrl?: string,
  jiraSiteUrl?: string,
): string {
  const trimmedExplicit = (explicitUrl ?? '').trim()
  if (/^https?:\/\//i.test(trimmedExplicit)) {
    return trimmedExplicit
  }
  const key = ticketNo.trim().toUpperCase()
  const base = (jiraSiteUrl ?? '').trim().replace(/\/+$/, '')
  if (key && /^https?:\/\//i.test(base)) {
    return `${base}/browse/${key}`
  }
  return ''
}

function computeAutoFitColumnWidths(sheetData: ReadonlyArray<ReadonlyArray<string | number>>): Array<{ wch: number }> {
  const columnCount = sheetData[0]?.length ?? 0
  const widths: Array<{ wch: number }> = []

  for (let col = 0; col < columnCount; col++) {
    let maxLen = 6
    for (const row of sheetData) {
      const raw = row[col]
      if (raw === undefined || raw === null) continue
      const str = String(raw)
      for (const line of str.split(/\r?\n/)) {
        if (line.length > maxLen) {
          maxLen = line.length
        }
      }
    }
    widths.push({ wch: Math.min(120, Math.max(8, maxLen + 4)) })
  }

  return widths
}

/**
 * Builds an Excel workbook whose first worksheet preserves the report columns:
 * No. | Service Type | Category | Sub-Category | Task Description | Item / Application | Engineer | Time Spent (h:mm) | Ticket No | Created
 * Rows include every month, sorted by ticket creation date (newest month first).
 * Embeds clickable Jira ticket hyperlinks and auto-fits all column widths to content.
 */
function buildWorkbookAndCharts(
  report: ReportDocument,
  jiraSiteUrl?: string,
): { workbook: XLSX.WorkBook; charts: NativeChartSpec[] } {
  const headerRow: string[] = [...REPORT_COLUMNS]
  const sortedRecords = sortNewestFirst(report.records)

  const dataRows: Array<Array<string | number>> = sortedRecords.map((record, index) => [
    index + 1,
    record.serviceType || '',
    record.category,
    record.subCategory || '',
    record.taskDescription,
    record.itemApplication,
    record.engineer,
    formatMinutes(record.minutes),
    record.ticketNo,
    dateOnlyOf(recordCreatedIso(record)),
  ])

  const totalMinutes = sumMinutes(report.records)
  const totalRow: Array<string | number> = ['', '', '', '', '', '', 'Total', formatMinutes(totalMinutes), '', '']

  const sheetData = [headerRow, ...dataRows, totalRow]
  const worksheet = XLSX.utils.aoa_to_sheet(sheetData)

  // Embed clickable Jira hyperlinks on Ticket No cells
  const ticketColIndex = REPORT_COLUMNS.indexOf('Ticket No')
  if (ticketColIndex >= 0) {
    sortedRecords.forEach((record, idx) => {
      const url = resolveExportTicketUrl(record.ticketNo, record.ticketUrl, jiraSiteUrl)
      if (!url) return
      const cellAddress = XLSX.utils.encode_cell({ r: idx + 1, c: ticketColIndex })
      const cell = worksheet[cellAddress] as XLSX.CellObject | undefined
      if (cell) {
        cell.l = { Target: url, Tooltip: `Open ${record.ticketNo} in Jira` }
      }
    })
  }

  // Expand all columns to fit their full content
  worksheet['!cols'] = computeAutoFitColumnWidths(sheetData)
  // Read-only worksheet protection so downloaded/shared copies discourage manual edits
  worksheet['!protect'] = { selectLockedCells: true, selectUnlockedCells: true }

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Support Report')

  // Second worksheet: Analytics summary tables (with native charts injected in generateExcelBinary)
  const analytics = buildAnalyticsSheetData({
    clientName: report.clientName,
    records: sortedRecords,
  })
  const analyticsSheet = XLSX.utils.aoa_to_sheet(analytics.sheetData)
  analyticsSheet['!cols'] = analytics.cols
  analyticsSheet['!protect'] = { selectLockedCells: true, selectUnlockedCells: true }
  XLSX.utils.book_append_sheet(workbook, analyticsSheet, 'Analytics')

  return { workbook, charts: analytics.charts }
}

export function buildExcelWorkbook(report: ReportDocument, jiraSiteUrl?: string): XLSX.WorkBook {
  return buildWorkbookAndCharts(report, jiraSiteUrl).workbook
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

export interface GeneratedExcelArtifact {
  fileName: string
  bytes: Uint8Array
  blob: Blob
  base64: string
}

export function generateExcelBinary(
  report: ReportDocument,
  prefix = 'MSS-Report',
  jiraSiteUrl?: string,
): GeneratedExcelArtifact {
  const { workbook, charts } = buildWorkbookAndCharts(report, jiraSiteUrl)
  const rawBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer | Uint8Array
  const baseBytes = rawBuffer instanceof Uint8Array ? rawBuffer : new Uint8Array(rawBuffer)
  const bytes = injectNativeChartsIntoXlsx(baseBytes, charts)
  const blobBytes = new Uint8Array(bytes.byteLength)
  blobBytes.set(bytes)
  const blob = new Blob([blobBytes.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })

  return {
    fileName: buildReportFileName(report, prefix),
    bytes,
    blob,
    base64: uint8ArrayToBase64(bytes),
  }
}

export function downloadExcelReport(
  report: ReportDocument,
  prefix = 'MSS-Report',
  jiraSiteUrl?: string,
): string {
  const { fileName, blob } = generateExcelBinary(report, prefix, jiraSiteUrl)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.style.display = 'none'
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    document.body.removeChild(link)
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return fileName
}

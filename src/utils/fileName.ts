import type { ReportDocument } from '../types/report'

export function sanitizeFilenameSegment(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'Report'
  )
}

export function buildReportFileName(report: ReportDocument, prefix = 'MSS-Report'): string {
  const safePrefix = sanitizeFilenameSegment(prefix)
  const safeClient = sanitizeFilenameSegment(report.clientName)
  const safePeriod = sanitizeFilenameSegment(report.reportPeriod)
  return `${safePrefix}_${safeClient}_${safePeriod}.xlsx`
}

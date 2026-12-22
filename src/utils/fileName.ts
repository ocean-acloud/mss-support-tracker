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

// One workbook per client holds every month; the month lives in each row's Created column.
export function buildReportFileName(report: ReportDocument, prefix = 'MSS-Report'): string {
  const safePrefix = sanitizeFilenameSegment(prefix)
  const safeClient = sanitizeFilenameSegment(report.clientName)
  return `${safePrefix}_${safeClient}.xlsx`
}

/**
 * Builds a direct Excel Online web URL (`?web=1`) for a specific report `.xlsx` file
 * from a SharePoint/OneDrive folder URL (plain path or `onedrive.aspx?id=...`).
 * Never returns a `:f:` folder link.
 */
export function buildDirectOneDriveSheetUrl(baseOrFolderUrl: string, fileName: string): string {
  const rawBase = baseOrFolderUrl.trim()
  const cleanFile = fileName.trim()
  if (!rawBase || !cleanFile || !/^https:\/\/.+/i.test(rawBase)) return ''

  let parsed: URL
  try {
    parsed = new URL(rawBase)
  } catch {
    return ''
  }

  const idParam = parsed.searchParams.get('id')
  if (idParam && idParam.trim()) {
    const segments = idParam.split('/').filter(Boolean)
    if (segments.length > 0 && /\.xlsx$/i.test(segments[segments.length - 1])) {
      segments.pop()
    }
    const encodedFolder = segments.map((s) => encodeURIComponent(s)).join('/')
    return `${parsed.origin}/${encodedFolder}/${encodeURIComponent(cleanFile)}?web=1&action=view`
  }

  if (/\/:x:\//i.test(parsed.pathname)) {
    return rawBase
  }

  if (/\/:f:\//i.test(parsed.pathname)) {
    return ''
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  return `${parsed.origin}${cleanPath}/${encodeURIComponent(cleanFile)}?web=1&action=view`
}

import * as CFB from 'cfb'
import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { buildExcelWorkbook, generateExcelBinary } from '../services/excelExportService'
import { REPORT_COLUMNS, type ReportDocument } from '../types/report'

describe('excelExportService', () => {
  it('generates an xlsx workbook preserving columns, auto-fit widths, ticket hyperlinks, and rolled-over totals', () => {
    const longTask =
      'Investigate and resolve intermittent SAML SSO token assertion failure across regional identity gateways'
    const report: ReportDocument = {
      id: 'rep-1',
      clientName: 'Acme Corp',
      reportPeriod: '2026-12',
      title: 'Monthly MSS Support Report',
      updatedAt: '2026-12-18T00:00:00Z',
      records: [
        {
          id: 'r1',
          serviceType: 'Incident',
          category: 'M365',
          subCategory: 'Exchange Online',
          taskDescription: longTask,
          itemApplication: 'Identity Gateway',
          engineer: 'Marcus Chen',
          minutes: 45,
          ticketNo: 'MSS-1042',
          ticketUrl: 'https://acloud-asia.atlassian.net/browse/MSS-1042',
          timerStartedAt: null,
          ticketCreatedAt: '2026-11-15T10:00:00Z',
          createdAt: '2026-11-15T10:00:00Z',
          updatedAt: '2026-11-15T10:00:00Z',
        },
        {
          id: 'r2',
          serviceType: 'Service requests',
          category: 'M365',
          subCategory: 'Access Provisioning',
          taskDescription: 'Provision audit access',
          itemApplication: 'ERP Finance Portal',
          engineer: 'Sofia Alvarez',
          minutes: 45,
          ticketNo: 'MSS-1045',
          timerStartedAt: null,
          ticketCreatedAt: '2026-12-18T08:00:00Z',
          createdAt: '2026-12-18T08:00:00Z',
          updatedAt: '2026-12-18T08:00:00Z',
        },
      ],
    }

    const artifact = generateExcelBinary(report, 'MSS-Report', 'https://acloud-asia.atlassian.net')
    expect(artifact.fileName).toBe('MSS-Report_Acme-Corp.xlsx')
    expect(artifact.bytes.byteLength).toBeGreaterThan(0)
    expect(artifact.base64.length).toBeGreaterThan(0)

    const workbook = buildExcelWorkbook(report, 'https://acloud-asia.atlassian.net')
    const sheet = workbook.Sheets['Support Report']
    const rows = XLSX.utils.sheet_to_json<Array<string | number>>(sheet, { header: 1 })

    expect(rows[0]).toEqual([...REPORT_COLUMNS])
    // Sorted newest month first: December row comes before November row
    expect(rows[1]).toEqual([
      1,
      'Service requests',
      'M365',
      'Access Provisioning',
      'Provision audit access',
      'ERP Finance Portal',
      'Sofia Alvarez',
      '0:45',
      'MSS-1045',
      '2026-12-18',
    ])
    expect(rows[2]).toEqual([
      2,
      'Incident',
      'M365',
      'Exchange Online',
      longTask,
      'Identity Gateway',
      'Marcus Chen',
      '0:45',
      'MSS-1042',
      '2026-11-15',
    ])

    // Total row rolls 90 minutes into 1:30 under Engineer / Time Spent columns
    expect(rows[3][6]).toBe('Total')
    expect(rows[3][7]).toBe('1:30')

    // Ticket No cells have embedded Jira hyperlinks (following newest-first order)
    const ticketColIndex = REPORT_COLUMNS.indexOf('Ticket No')
    const row1TicketCell = sheet[XLSX.utils.encode_cell({ r: 1, c: ticketColIndex })] as XLSX.CellObject
    const row2TicketCell = sheet[XLSX.utils.encode_cell({ r: 2, c: ticketColIndex })] as XLSX.CellObject
    expect(row1TicketCell.l?.Target).toBe('https://acloud-asia.atlassian.net/browse/MSS-1045')
    expect(row2TicketCell.l?.Target).toBe('https://acloud-asia.atlassian.net/browse/MSS-1042')

    // Auto-fit column width expands to accommodate long task description
    const taskColIndex = REPORT_COLUMNS.indexOf('Task Description')
    const cols = sheet['!cols'] ?? []
    expect(cols[taskColIndex]?.wch).toBeGreaterThanOrEqual(longTask.length)

    // Worksheet carries read-only protection
    expect(sheet['!protect']).toEqual({ selectLockedCells: true, selectUnlockedCells: true })

    // Second worksheet contains Analytics summary tables and native OOXML charts
    expect(workbook.SheetNames).toEqual(['Support Report', 'Analytics'])
    const analyticsRows = XLSX.utils.sheet_to_json<Array<string | number>>(
      workbook.Sheets.Analytics,
      { header: 1 },
    )
    const flatLabels = analyticsRows.map((row) => row[0])
    expect(flatLabels).toContain('Total Time (h:mm)')
    expect(flatLabels).toContain('Time by Month')
    expect(flatLabels).toContain('Dec 2026')
    expect(flatLabels).toContain('Nov 2026')
    expect(flatLabels).toContain('Time by Category')
    expect(flatLabels).toContain('Time by Engineer')
    expect(flatLabels).toContain('Time by Item / Application')

    // Generated .xlsx ZIP embeds native drawing, 4 charts, rels, and content types, and stays valid
    const zip = CFB.read(artifact.bytes, { type: 'array' })
    expect(CFB.find(zip, '/xl/drawings/drawing1.xml')).toBeTruthy()
    expect(CFB.find(zip, '/xl/drawings/_rels/drawing1.xml.rels')).toBeTruthy()
    expect(CFB.find(zip, '/xl/worksheets/_rels/sheet2.xml.rels')).toBeTruthy()
    expect(CFB.find(zip, '/xl/charts/chart1.xml')).toBeTruthy()
    expect(CFB.find(zip, '/xl/charts/chart2.xml')).toBeTruthy()
    expect(CFB.find(zip, '/xl/charts/chart3.xml')).toBeTruthy()
    expect(CFB.find(zip, '/xl/charts/chart4.xml')).toBeTruthy()
    const ctXml = new TextDecoder().decode(
      new Uint8Array(CFB.find(zip, '/[Content_Types].xml')!.content as ArrayLike<number>),
    )
    expect(ctXml).toContain('/xl/drawings/drawing1.xml')
    expect(ctXml).toContain('/xl/charts/chart4.xml')
    const reparsed = XLSX.read(artifact.bytes, { type: 'array' })
    expect(reparsed.SheetNames).toEqual(['Support Report', 'Analytics'])
  })
})

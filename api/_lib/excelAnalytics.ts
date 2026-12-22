import * as CFBNamespace from 'cfb'

// cfb is CommonJS; normalize namespace vs default export across Node ESM, Vite, and bundlers
const CFB = (
  (CFBNamespace as unknown as { read?: unknown }).read
    ? CFBNamespace
    : (CFBNamespace as unknown as { default: typeof CFBNamespace }).default
) as typeof CFBNamespace

export interface AnalyticsInputRecord {
  category: string
  engineer: string
  itemApplication: string
  ticketNo: string
  minutes: number
  ticketCreatedAt?: string
  createdAt: string
}

export interface NativeChartAnchor {
  fromCol: number
  fromRow: number
  toCol: number
  toRow: number
}

export interface NativeChartSpec {
  id: number
  type: 'bar' | 'doughnut'
  title: string
  labelRange: string
  valueRange: string
  labels: string[]
  values: number[]
  anchor: NativeChartAnchor
  color?: string
}

export interface AnalyticsSheetPayload {
  sheetData: Array<Array<string | number>>
  cols: Array<{ wch: number }>
  charts: NativeChartSpec[]
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const SLICE_COLORS = [
  '4F46E5', // indigo-600
  '334155', // slate-700
  '6366F1', // indigo-500
  '64748B', // slate-500
  '818CF8', // indigo-400
  '94A3B8', // slate-400
  '3730A3', // indigo-800
  'CBD5E1', // slate-300
]

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function formatHoursMinutes(totalMinutes: number): string {
  const safe = Number.isFinite(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0
  const h = Math.floor(safe / 60)
  const m = safe % 60
  return `${h}:${String(m).padStart(2, '0')}`
}

function roundHours(totalMinutes: number): number {
  const safe = Number.isFinite(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0
  return Math.round((safe / 60) * 100) / 100
}

function monthKeyFromRecord(rec: AnalyticsInputRecord): string {
  const iso = (rec.ticketCreatedAt || rec.createdAt || '').trim()
  const m = /^(\d{4})-(\d{2})/.exec(iso)
  return m ? `${m[1]}-${m[2]}` : ''
}

function formatMonthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key)
  if (!m) return key || 'Unknown'
  const name = MONTH_NAMES[Number(m[2]) - 1]
  return name ? `${name} ${m[1]}` : key
}

interface GroupedEntry {
  label: string
  minutes: number
  count: number
}

function groupByKey(
  records: ReadonlyArray<AnalyticsInputRecord>,
  selector: (r: AnalyticsInputRecord) => string,
  fallback: string,
): GroupedEntry[] {
  const map = new Map<string, { minutes: number; count: number }>()
  for (const r of records) {
    const label = selector(r).trim() || fallback
    const prev = map.get(label) ?? { minutes: 0, count: 0 }
    prev.minutes += Number.isFinite(r.minutes) ? Math.max(0, Math.round(r.minutes)) : 0
    prev.count += 1
    map.set(label, prev)
  }
  return Array.from(map.entries())
    .map(([label, v]) => ({ label, minutes: v.minutes, count: v.count }))
    .filter((item) => item.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes || a.label.localeCompare(b.label))
}

function groupByMonthNewestFirst(records: ReadonlyArray<AnalyticsInputRecord>): GroupedEntry[] {
  const map = new Map<string, { minutes: number; count: number }>()
  for (const r of records) {
    const key = monthKeyFromRecord(r) || 'UNKNOWN'
    const prev = map.get(key) ?? { minutes: 0, count: 0 }
    prev.minutes += Number.isFinite(r.minutes) ? Math.max(0, Math.round(r.minutes)) : 0
    prev.count += 1
    map.set(key, prev)
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => {
      if (a === 'UNKNOWN') return 1
      if (b === 'UNKNOWN') return -1
      return b.localeCompare(a)
    })
    .map(([key, v]) => ({
      label: key === 'UNKNOWN' ? 'Unknown' : formatMonthLabel(key),
      minutes: v.minutes,
      count: v.count,
    }))
    .filter((item) => item.minutes > 0)
}

export function buildAnalyticsSheetData(params: {
  clientName: string
  records: ReadonlyArray<AnalyticsInputRecord>
}): AnalyticsSheetPayload {
  const records = params.records
  const totalMinutes = records.reduce(
    (acc, r) => acc + (Number.isFinite(r.minutes) ? Math.max(0, Math.round(r.minutes)) : 0),
    0,
  )
  const uniqueTickets = new Set(
    records.map((r) => (r.ticketNo || '').trim().toUpperCase()).filter(Boolean),
  ).size

  const byMonth = groupByMonthNewestFirst(records)
  const byCategory = groupByKey(records, (r) => r.category, 'Uncategorized')
  const byEngineer = groupByKey(records, (r) => r.engineer, 'Unassigned')
  const byApplication = groupByKey(records, (r) => r.itemApplication, 'Unspecified App')

  const sheetData: Array<Array<string | number>> = [
    ['MSS Support Analytics', params.clientName?.trim() || 'All Clients', '', ''],
    ['', '', '', ''],
    ['KPI Summary', 'Value', '', ''],
    ['Total Time (h:mm)', formatHoursMinutes(totalMinutes), '', ''],
    ['Total Hours', roundHours(totalMinutes), '', ''],
    ['Support Records', records.length, '', ''],
    ['Unique Tickets', uniqueTickets, '', ''],
  ]

  const charts: NativeChartSpec[] = []
  let nextChartId = 1

  const anchors: NativeChartAnchor[] = [
    { fromCol: 6, fromRow: 1, toCol: 13, toRow: 15 },  // G2:N16
    { fromCol: 14, fromRow: 1, toCol: 21, toRow: 15 }, // O2:V16
    { fromCol: 6, fromRow: 16, toCol: 13, toRow: 30 }, // G17:N31
    { fromCol: 14, fromRow: 16, toCol: 21, toRow: 30 }, // O17:V31
  ]

  const pushTable = (
    sectionTitle: string,
    labelHeader: string,
    entries: GroupedEntry[],
    chartType: 'bar' | 'doughnut',
    chartTitle: string,
    color?: string,
  ) => {
    sheetData.push(['', '', '', ''])
    sheetData.push([sectionTitle, '', '', ''])
    sheetData.push([labelHeader, 'Hours', 'Time (h:mm)', 'Records'])

    if (entries.length === 0) {
      sheetData.push(['No logged time yet', 0, '0:00', 0])
      return
    }

    const startRow1Based = sheetData.length + 1
    for (const entry of entries) {
      sheetData.push([entry.label, roundHours(entry.minutes), formatHoursMinutes(entry.minutes), entry.count])
    }
    const endRow1Based = sheetData.length

    const anchor = anchors[nextChartId - 1] ?? {
      fromCol: 6,
      fromRow: 1 + (nextChartId - 1) * 15,
      toCol: 13,
      toRow: 15 + (nextChartId - 1) * 15,
    }

    charts.push({
      id: nextChartId++,
      type: chartType,
      title: chartTitle,
      labelRange: `Analytics!$A$${startRow1Based}:$A$${endRow1Based}`,
      valueRange: `Analytics!$B$${startRow1Based}:$B$${endRow1Based}`,
      labels: entries.map((e) => e.label),
      values: entries.map((e) => roundHours(e.minutes)),
      anchor,
      color,
    })
  }

  pushTable('Time by Month', 'Month', byMonth, 'bar', 'Time by Month (Hours)', '4F46E5')
  pushTable('Time by Category', 'Category', byCategory, 'doughnut', 'Time by Category (Hours)')
  pushTable('Time by Engineer', 'Engineer', byEngineer, 'bar', 'Time by Engineer (Hours)', '334155')
  pushTable(
    'Time by Item / Application',
    'Item / Application',
    byApplication,
    'bar',
    'Time by Item / Application (Hours)',
    '6366F1',
  )

  const cols: Array<{ wch: number }> = [0, 1, 2, 3].map((colIdx) => {
    let maxLen = colIdx === 0 ? 24 : 12
    for (const row of sheetData) {
      const val = row[colIdx]
      if (val === undefined || val === null) continue
      const len = String(val).length
      if (len > maxLen) maxLen = len
    }
    return { wch: Math.min(52, maxLen + 4) }
  })

  return { sheetData, cols, charts }
}

function buildStringCacheXml(labels: ReadonlyArray<string>): string {
  const pts = labels
    .map((label, idx) => `<c:pt idx="${idx}"><c:v>${escapeXml(label)}</c:v></c:pt>`)
    .join('')
  return `<c:strCache><c:ptCount val="${labels.length}"/>${pts}</c:strCache>`
}

function buildNumberCacheXml(values: ReadonlyArray<number>): string {
  const pts = values
    .map((val, idx) => `<c:pt idx="${idx}"><c:v>${Number.isFinite(val) ? val : 0}</c:v></c:pt>`)
    .join('')
  return `<c:numCache><c:formatCode>0.00</c:formatCode><c:ptCount val="${values.length}"/>${pts}</c:numCache>`
}

function buildChartXml(chart: NativeChartSpec): string {
  const titleXml = `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200" b="1"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:defRPr></a:pPr><a:r><a:rPr lang="en-US" sz="1200" b="1"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:rPr><a:t>${escapeXml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
  const strRef = `<c:cat><c:strRef><c:f>${escapeXml(chart.labelRange)}</c:f>${buildStringCacheXml(chart.labels)}</c:strRef></c:cat>`
  const valRef = `<c:val><c:numRef><c:f>${escapeXml(chart.valueRange)}</c:f>${buildNumberCacheXml(chart.values)}</c:numRef></c:val>`

  if (chart.type === 'doughnut') {
    const dPts = chart.labels
      .map((_, idx) => {
        const hex = SLICE_COLORS[idx % SLICE_COLORS.length]
        return `<c:dPt><c:idx val="${idx}"/><c:spPr><a:solidFill><a:srgbClr val="${hex}"/></a:solidFill><a:ln w="19050"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`
      })
      .join('')

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<c:roundedCorners val="0"/>` +
      `<c:chart>${titleXml}<c:autoTitleDeleted val="0"/>` +
      `<c:plotArea><c:layout/>` +
      `<c:doughnutChart><c:varyColors val="1"/>` +
      `<c:ser><c:idx val="0"/><c:order val="0"/>` +
      `<c:tx><c:v>Hours</c:v></c:tx>` +
      `${dPts}` +
      `${strRef}${valRef}` +
      `</c:ser>` +
      `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/></c:dLbls>` +
      `<c:firstSliceAng val="0"/><c:holeSize val="60"/>` +
      `</c:doughnutChart></c:plotArea>` +
      `<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>` +
      `<c:plotVisOnly val="1"/>` +
      `</c:chart>` +
      `<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></c:spPr>` +
      `</c:chartSpace>`
    )
  }

  const barHex = chart.color || '4F46E5'
  const catAxId = 100000 + chart.id * 2
  const valAxId = 100001 + chart.id * 2

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<c:roundedCorners val="0"/>` +
    `<c:chart>${titleXml}<c:autoTitleDeleted val="0"/>` +
    `<c:plotArea><c:layout/>` +
    `<c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>` +
    `<c:ser><c:idx val="0"/><c:order val="0"/>` +
    `<c:tx><c:v>Hours</c:v></c:tx>` +
    `<c:spPr><a:solidFill><a:srgbClr val="${barHex}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>` +
    `<c:dLbls><c:numFmt formatCode="0.00" sourceLinked="0"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/></c:dLbls>` +
    `${strRef}${valRef}` +
    `</c:ser>` +
    `<c:gapWidth val="80"/><c:axId val="${catAxId}"/><c:axId val="${valAxId}"/>` +
    `</c:barChart>` +
    `<c:catAx><c:axId val="${catAxId}"/><c:scaling><c:orientation val="maxMin"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>` +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
    `<c:crossAx val="${valAxId}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>` +
    `</c:catAx>` +
    `<c:valAx><c:axId val="${valAxId}"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>` +
    `<c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>` +
    `<c:numFmt formatCode="0.0" sourceLinked="0"/>` +
    `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
    `<c:crossAx val="${catAxId}"/><c:crosses val="autoZero"/><c:crossBetween val="between"/>` +
    `</c:valAx>` +
    `</c:plotArea>` +
    `<c:plotVisOnly val="1"/>` +
    `</c:chart>` +
    `<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></c:spPr>` +
    `</c:chartSpace>`
  )
}

function buildDrawingXml(charts: ReadonlyArray<NativeChartSpec>): string {
  const anchors = charts
    .map((chart, idx) => {
      const rId = `rId${idx + 1}`
      const name = escapeXml(chart.title)
      return (
        `<xdr:twoCellAnchor>` +
        `<xdr:from><xdr:col>${chart.anchor.fromCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${chart.anchor.fromRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
        `<xdr:to><xdr:col>${chart.anchor.toCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${chart.anchor.toRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
        `<xdr:graphicFrame macro="">` +
        `<xdr:nvGraphicFramePr><xdr:cNvPr id="${idx + 2}" name="${name}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
        `<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
        `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">` +
        `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${rId}"/>` +
        `</a:graphicData></a:graphic>` +
        `</xdr:graphicFrame><xdr:clientData/>` +
        `</xdr:twoCellAnchor>`
      )
    })
    .join('')

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `${anchors}</xdr:wsDr>`
  )
}

function buildDrawingRelsXml(charts: ReadonlyArray<NativeChartSpec>): string {
  const rels = charts
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${idx + 1}.xml"/>`,
    )
    .join('')
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`
  )
}

function buildSheetRelsXml(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>` +
    `</Relationships>`
  )
}

/**
 * Injects native OOXML charts linked to the 2nd worksheet (`Analytics`) into an existing .xlsx ZIP.
 * Returns the original bytes unchanged when there are no charts to embed.
 */
export function injectNativeChartsIntoXlsx(
  xlsxBytes: Uint8Array,
  charts: ReadonlyArray<NativeChartSpec>,
): Uint8Array {
  if (charts.length === 0) return xlsxBytes

  const encoder = new TextEncoder()
  const decoder = new TextDecoder('utf-8')
  const zip = CFB.read(xlsxBytes, { type: 'array' })

  const findEntry = (suffix: string) => {
    const normalized = suffix.replace(/^\/+/, '')
    return CFB.find(zip, `/${normalized}`) || CFB.find(zip, `Root Entry/${normalized}`)
  }

  const sheet2 = findEntry('xl/worksheets/sheet2.xml')
  const contentTypes = findEntry('[Content_Types].xml')
  if (!sheet2 || !contentTypes) return xlsxBytes

  // 1. Add chart XML parts
  charts.forEach((chart, idx) => {
    CFB.utils.cfb_add(zip, `xl/charts/chart${idx + 1}.xml`, encoder.encode(buildChartXml(chart)))
  })

  // 2. Add drawing XML + rels + sheet2 rels
  CFB.utils.cfb_add(zip, 'xl/drawings/drawing1.xml', encoder.encode(buildDrawingXml(charts)))
  CFB.utils.cfb_add(
    zip,
    'xl/drawings/_rels/drawing1.xml.rels',
    encoder.encode(buildDrawingRelsXml(charts)),
  )
  CFB.utils.cfb_add(zip, 'xl/worksheets/_rels/sheet2.xml.rels', encoder.encode(buildSheetRelsXml()))

  // 3. Attach <drawing r:id="rId1"/> to sheet2.xml (preserving existing xmlns:r if present)
  let sheetXml = decoder.decode(new Uint8Array(sheet2.content as ArrayLike<number>))
  if (!/xmlns:r=/.test(sheetXml)) {
    sheetXml = sheetXml.replace(
      /<worksheet\b/,
      '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
    )
  }
  if (!/<drawing\b/.test(sheetXml)) {
    sheetXml = sheetXml.replace(/<\/worksheet>/, '<drawing r:id="rId1"/></worksheet>')
  }
  sheet2.content = encoder.encode(sheetXml)

  // 4. Register drawing & chart MIME types in [Content_Types].xml
  let ctXml = decoder.decode(new Uint8Array(contentTypes.content as ArrayLike<number>))
  const overrides: string[] = []
  if (!ctXml.includes('/xl/drawings/drawing1.xml')) {
    overrides.push(
      '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>',
    )
  }
  charts.forEach((_, idx) => {
    const part = `/xl/charts/chart${idx + 1}.xml`
    if (!ctXml.includes(part)) {
      overrides.push(
        `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
      )
    }
  })
  if (overrides.length > 0) {
    ctXml = ctXml.replace(/<\/Types>/, `${overrides.join('')}</Types>`)
    contentTypes.content = encoder.encode(ctXml)
  }

  const out = CFB.write(zip, { type: 'array', fileType: 'zip', compression: true })
  return out instanceof Uint8Array ? out : new Uint8Array(out)
}

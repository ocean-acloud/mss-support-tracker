import type {
  JiraDateRange,
  JiraSpace,
  JiraTicket,
  OneDriveConfig,
  ReportDocument,
  SupportRecord,
} from '../types/report'

export const STORAGE_KEY = 'mss_support_tracking_v1'
export const JIRA_TICKET_CACHE_KEY = 'mss_jira_ticket_cache_v1'
export const JIRA_TICKET_CACHE_TTL_MS = 5 * 60 * 1000
const MAX_CACHED_JIRA_TICKETS = 500

export interface JiraTicketCacheEntry {
  key: string
  savedAt: number
  isCompleteUnfiltered: boolean
  tickets: JiraTicket[]
}

const VALID_DATE_RANGES = new Set<JiraDateRange>(['30d', '90d', '365d', 'all'])

export interface PersistedAppState {
  version: 1
  activeReportId: string
  selectedSpace: string
  selectedCompany: string
  jiraDateRange?: JiraDateRange
  defaultSheetViewUrl?: string
  cachedJiraSiteUrl?: string
  cachedJiraCompaniesV2?: string[]
  cachedJiraSpaces?: JiraSpace[]
  reports: ReportDocument[]
  oneDriveConfig: OneDriveConfig
}

export function createDefaultOneDriveConfig(): OneDriveConfig {
  return {
    enabled: false,
    flowUrl: '',
    folderPath: '/MSS-Reports',
    fileNamePrefix: 'MSS-Report',
  }
}

export function createDefaultReport(now: Date = new Date()): ReportDocument {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const iso = now.toISOString()

  return {
    id: `report-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    clientName: '',
    reportPeriod: `${year}-${month}`,
    title: 'Monthly MSS Support Service Report',
    records: [],
    updatedAt: iso,
  }
}

function isValidRecord(value: unknown): value is SupportRecord {
  if (!value || typeof value !== 'object') return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.id === 'string' &&
    typeof rec.category === 'string' &&
    typeof rec.taskDescription === 'string' &&
    typeof rec.itemApplication === 'string' &&
    typeof rec.engineer === 'string' &&
    typeof rec.minutes === 'number' &&
    Number.isFinite(rec.minutes) &&
    typeof rec.ticketNo === 'string' &&
    (rec.timerStartedAt === null || (typeof rec.timerStartedAt === 'number' && Number.isFinite(rec.timerStartedAt)))
  )
}

function isValidReport(value: unknown): value is ReportDocument {
  if (!value || typeof value !== 'object') return false
  const rep = value as Record<string, unknown>
  return (
    typeof rep.id === 'string' &&
    typeof rep.clientName === 'string' &&
    typeof rep.reportPeriod === 'string' &&
    typeof rep.title === 'string' &&
    Array.isArray(rep.records) &&
    rep.records.every(isValidRecord)
  )
}

export function createFallbackPersistedState(): PersistedAppState {
  const defaultReport = createDefaultReport()
  return {
    version: 1,
    activeReportId: defaultReport.id,
    selectedSpace: 'ALL',
    selectedCompany: '',
    jiraDateRange: '90d',
    reports: [defaultReport],
    oneDriveConfig: createDefaultOneDriveConfig(),
  }
}

export function loadPersistedState(storage: Storage | undefined = globalThis.localStorage): PersistedAppState {
  if (!storage) return createFallbackPersistedState()

  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return createFallbackPersistedState()

    const parsed = JSON.parse(raw) as Partial<PersistedAppState> | null
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.reports)) {
      return createFallbackPersistedState()
    }

    const validReportsRaw = parsed.reports.filter(isValidReport).map((rep) => {
      const rawUrl = typeof rep.sheetViewUrl === 'string' ? rep.sheetViewUrl.trim() : ''
      const isValidFileUrl = /^https:\/\/.+/i.test(rawUrl) && !/\/:f:\//i.test(rawUrl)
      return {
        ...rep,
        sheetViewUrl: isValidFileUrl ? rawUrl : undefined,
        records: rep.records.map((rec) => ({
          ...rec,
          serviceType: typeof rec.serviceType === 'string' ? rec.serviceType : '',
          subCategory: typeof rec.subCategory === 'string' ? rec.subCategory : '',
        })),
      }
    })
    if (validReportsRaw.length === 0) {
      return createFallbackPersistedState()
    }

    const activeExists = validReportsRaw.some((r) => r.id === parsed.activeReportId)
    const activeReportId =
      activeExists && parsed.activeReportId ? parsed.activeReportId : validReportsRaw[0].id

    // Keep all valid reports (including 0-record client reports created while selecting/adding companies)
    const validReports = validReportsRaw
    const activeReport = validReports.find((r) => r.id === activeReportId)

    const selectedSpace =
      typeof parsed.selectedSpace === 'string' && parsed.selectedSpace.trim()
        ? parsed.selectedSpace.trim()
        : 'ALL'

    const selectedCompany =
      typeof parsed.selectedCompany === 'string'
        ? parsed.selectedCompany.trim()
        : activeReport?.clientName.trim() || ''

    const jiraDateRange: JiraDateRange =
      typeof parsed.jiraDateRange === 'string' &&
      VALID_DATE_RANGES.has(parsed.jiraDateRange as JiraDateRange)
        ? (parsed.jiraDateRange as JiraDateRange)
        : '90d'

    const defaultSheetViewUrl =
      typeof parsed.defaultSheetViewUrl === 'string' &&
      /^https:\/\/.+/i.test(parsed.defaultSheetViewUrl.trim())
        ? parsed.defaultSheetViewUrl.trim()
        : undefined

    const cachedJiraSiteUrl =
      typeof parsed.cachedJiraSiteUrl === 'string' && parsed.cachedJiraSiteUrl.trim()
        ? parsed.cachedJiraSiteUrl.trim()
        : undefined

    const cachedJiraCompaniesV2 = Array.isArray(parsed.cachedJiraCompaniesV2)
      ? parsed.cachedJiraCompaniesV2
          .filter((c): c is string => typeof c === 'string' && Boolean(c.trim()))
          .map((c) => c.trim())
      : undefined

    const cachedJiraSpaces = Array.isArray(parsed.cachedJiraSpaces)
      ? parsed.cachedJiraSpaces
          .filter(
            (s): s is JiraSpace =>
              Boolean(s) &&
              typeof s === 'object' &&
              typeof s.key === 'string' &&
              Boolean(s.key.trim()) &&
              typeof s.name === 'string' &&
              Boolean(s.name.trim()),
          )
          .map((s) => ({ key: s.key.trim(), name: s.name.trim() }))
      : undefined

    const defaultOD = createDefaultOneDriveConfig()
    const rawOD = parsed.oneDriveConfig
    const oneDriveConfig: OneDriveConfig =
      rawOD && typeof rawOD === 'object'
        ? {
            enabled: Boolean(rawOD.enabled),
            flowUrl: typeof rawOD.flowUrl === 'string' ? rawOD.flowUrl : defaultOD.flowUrl,
            folderPath: typeof rawOD.folderPath === 'string' ? rawOD.folderPath : defaultOD.folderPath,
            fileNamePrefix:
              typeof rawOD.fileNamePrefix === 'string' ? rawOD.fileNamePrefix : defaultOD.fileNamePrefix,
          }
        : defaultOD

    return {
      version: 1,
      activeReportId,
      selectedSpace,
      selectedCompany,
      jiraDateRange,
      defaultSheetViewUrl,
      cachedJiraSiteUrl,
      cachedJiraCompaniesV2,
      cachedJiraSpaces,
      reports: validReports,
      oneDriveConfig,
    }
  } catch {
    return createFallbackPersistedState()
  }
}

export function savePersistedState(
  state: PersistedAppState,
  storage: Storage | undefined = globalThis.localStorage,
): boolean {
  if (!storage) return false
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state))
    return true
  } catch {
    return false
  }
}

export function loadCachedJiraTickets(
  cacheKey: string,
  storage: Storage | undefined = globalThis.localStorage,
  maxAgeMs: number = JIRA_TICKET_CACHE_TTL_MS,
  nowMs: number = Date.now(),
): { tickets: JiraTicket[]; isCompleteUnfiltered: boolean; savedAt: number } | null {
  if (!storage || !cacheKey) return null
  try {
    const raw = storage.getItem(JIRA_TICKET_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<JiraTicketCacheEntry> | null
    if (
      !parsed ||
      parsed.key !== cacheKey ||
      !Array.isArray(parsed.tickets) ||
      typeof parsed.savedAt !== 'number' ||
      !Number.isFinite(parsed.savedAt)
    ) {
      return null
    }
    if (nowMs < parsed.savedAt || nowMs - parsed.savedAt > maxAgeMs) {
      return null
    }
    return {
      tickets: parsed.tickets,
      isCompleteUnfiltered: Boolean(parsed.isCompleteUnfiltered),
      savedAt: parsed.savedAt,
    }
  } catch {
    return null
  }
}

export function saveCachedJiraTickets(
  cacheKey: string,
  tickets: JiraTicket[],
  isCompleteUnfiltered: boolean,
  storage: Storage | undefined = globalThis.localStorage,
  nowMs: number = Date.now(),
): boolean {
  if (!storage || !cacheKey) return false
  try {
    const entry: JiraTicketCacheEntry = {
      key: cacheKey,
      savedAt: nowMs,
      isCompleteUnfiltered,
      tickets: tickets.slice(0, MAX_CACHED_JIRA_TICKETS),
    }
    storage.setItem(JIRA_TICKET_CACHE_KEY, JSON.stringify(entry))
    return true
  } catch {
    return false
  }
}

export function clearCachedJiraTickets(
  storage: Storage | undefined = globalThis.localStorage,
): void {
  if (!storage) return
  try {
    storage.removeItem(JIRA_TICKET_CACHE_KEY)
  } catch {
    // Ignore storage removal errors
  }
}

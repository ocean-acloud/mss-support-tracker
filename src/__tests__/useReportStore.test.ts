import { describe, expect, it, vi } from 'vitest'
import { JiraSessionService, type JiraExtensionTransport } from '../services/jiraSessionService'
import {
  JIRA_TICKET_CACHE_KEY,
  JIRA_TICKET_CACHE_TTL_MS,
} from '../services/storageService'
import { createReportStore } from '../stores/useReportStore'
import type { JiraMetadata, JiraSessionInfo, JiraTicket } from '../types/report'
import { buildDirectOneDriveSheetUrl } from '../utils/fileName'

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.get(key) ?? null
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, value)
    },
  }
}

function createMockJiraService(): JiraSessionService {
  const tickets: JiraTicket[] = [
    {
      key: 'MSS-101',
      summary: 'Check gateway latency',
      space: 'MSS Service Desk',
      spaceKey: 'MSS',
      company: 'Client A',
      reporter: 'Alex',
      assignee: 'Marcus',
      status: 'Open',
      serviceType: 'Incident',
      category: 'Network',
      subCategory: 'Latency',
      application: 'Gateway',
      priority: 'High',
      updatedAt: '2026-12-18T00:00:00Z',
      loggedMinutes: 45,
    },
    {
      key: 'MSS-102',
      summary: 'Rotate certificate',
      space: 'MSS Service Desk',
      spaceKey: 'MSS',
      company: 'Client A',
      reporter: 'Alex',
      assignee: 'Sofia',
      status: 'Done',
      serviceType: 'Service requests',
      category: 'Security',
      subCategory: 'TLS Certificate',
      application: 'Ingress',
      priority: 'Medium',
      updatedAt: '2026-12-18T00:00:00Z',
      loggedMinutes: 30,
    },
    {
      key: 'OPS-103',
      summary: 'Review access policy',
      space: 'Operations Space',
      spaceKey: 'OPS',
      company: 'Client B',
      reporter: 'Claire',
      assignee: 'Liam',
      status: 'Resolved',
      serviceType: 'Consultation',
      category: 'Access',
      subCategory: 'Policy Review',
      application: 'IAM',
      priority: 'Low',
      updatedAt: '2026-12-18T00:00:00Z',
      loggedMinutes: 60,
    },
  ]

  const transport: JiraExtensionTransport = {
    async getSession(): Promise<JiraSessionInfo> {
      return {
        status: 'connected',
        userDisplayName: 'Test User',
        siteUrl: 'https://test.atlassian.net',
      }
    },
    async fetchMetadata(): Promise<JiraMetadata> {
      return {
        spaces: [
          { key: 'MSS', name: 'MSS Service Desk' },
          { key: 'OPS', name: 'Operations Space' },
        ],
        companies: ['Client A', 'Client B', 'Client C'],
      }
    },
    async fetchTickets(options): Promise<JiraTicket[]> {
      if (options?.spaceKey) {
        return tickets.filter((t) => t.spaceKey === options.spaceKey)
      }
      return tickets
    },
  }

  return new JiraSessionService(transport)
}

describe('useReportStore', () => {
  it('persists records and active running timers across store reload', () => {
    const storage = createMemoryStorage()
    const store1 = createReportStore({ storage })

    const rec = store1.addRecord({
      serviceType: 'Incident',
      category: 'Network',
      subCategory: 'VPN',
      taskDescription: 'Investigate VPN drop',
      itemApplication: 'Corporate VPN',
      engineer: 'Marcus Chen',
      minutes: 30,
      ticketNo: 'MSS-2001',
    })
    expect(rec).not.toBeNull()
    const recId = rec!.id

    const startTime = 1_700_000_000_000
    expect(store1.startTimer(recId, startTime)).toBe(true)
    expect(store1.canEditRecord(recId)).toBe(false)
    expect(store1.canDeleteRecord(recId)).toBe(false)
    store1.dispose()

    // Reload a fresh store instance from the same storage
    const store2 = createReportStore({ storage })
    expect(store2.records.value).toHaveLength(1)
    expect(store2.activeTimerRecord.value?.id).toBe(recId)

    // Stop timer 90 minutes (5,400,000 ms) later -> total = 30 + 90 = 120 (2:00)
    const elapsed = store2.stopTimer(recId, startTime + 5_400_000)
    expect(elapsed).toBe(90)
    expect(store2.totalTimeFormatted.value).toBe('2:00')
    expect(store2.canEditRecord(recId)).toBe(true)

    // Four 3-second start/stop cycles must not inflate into 4 minutes
    for (let i = 0; i < 4; i++) {
      expect(store2.startTimer(recId, startTime)).toBe(true)
      expect(store2.stopTimer(recId, startTime + 3_000)).toBe(0)
    }
    expect(store2.totalTimeFormatted.value).toBe('2:00')
    expect(store2.records.value[0].remainderSeconds).toBe(12)
    expect(store2.liveTotalTimeFormatted.value).toBe('2:00')
    expect(store2.liveTotalRemainderSeconds.value).toBe(12)

    // Inline time update replaces minutes and clears remainderSeconds
    expect(store2.updateRecordTime(recId, 75)).toBe(true)
    expect(store2.liveTotalTimeFormatted.value).toBe('1:15')
    expect(store2.liveTotalRemainderSeconds.value).toBe(0)

    // Resetting record clears minutes, remainderSeconds, and any active timer
    expect(store2.startTimer(recId, startTime)).toBe(true)
    expect(store2.resetRecordTime(recId)).toBe(true)
    expect(store2.records.value[0].minutes).toBe(0)
    expect(store2.records.value[0].remainderSeconds).toBe(0)
    expect(store2.records.value[0].timerStartedAt).toBeNull()
    expect(store2.liveTotalTimeFormatted.value).toBe('0:00')
    store2.dispose()
  })

  it('enforces smart locking while editing and releases export/sync locks on failure', async () => {
    const storage = createMemoryStorage()
    const failingUploader = vi.fn().mockRejectedValue(new Error('Network down'))
    const store = createReportStore({
      storage,
      jiraService: createMockJiraService(),
      oneDriveUploader: failingUploader,
    })

    const r1 = store.addRecord({
      serviceType: 'Maintenance',
      category: 'Infrastructure',
      subCategory: 'OS Patch',
      taskDescription: 'Patch server',
      itemApplication: 'Core API',
      engineer: 'Liam OConnor',
      minutes: 60,
      ticketNo: 'MSS-3001',
    })!
    const r2 = store.addRecord({
      serviceType: 'Incident',
      category: 'Monitoring',
      subCategory: 'Alerting',
      taskDescription: 'Check alerts',
      itemApplication: 'Monitor',
      engineer: 'Sofia Alvarez',
      minutes: 30,
      ticketNo: 'MSS-3002',
    })!

    expect(store.beginEdit(r1.id)).toBe(true)
    expect(store.canEditRecord(r2.id)).toBe(false)
    expect(store.canToggleTimer(r1.id)).toBe(false)
    expect(store.canDeleteRecord(r2.id)).toBe(false)
    expect(
      store.addRecord({
        serviceType: 'Incident',
        category: '',
        subCategory: '',
        taskDescription: 'Blocked',
        itemApplication: '',
        engineer: '',
        minutes: 10,
        ticketNo: '',
      }),
    ).toBeNull()

    store.endEdit(r1.id)
    expect(store.canEditRecord(r2.id)).toBe(true)

    store.updateOneDriveConfig({
      enabled: true,
      flowUrl: 'https://flow.example.com/run',
      folderPath: '/MSS',
      fileNamePrefix: 'MSS-Report',
    })

    const syncOk = await store.syncToOneDrive()
    expect(syncOk).toBe(false)
    // Lock must be released cleanly after failure
    expect(store.locks.isSyncingOneDrive).toBe(false)
    expect(store.isGloballyLocked.value).toBe(false)
    store.dispose()
  })

  it('imports Jira tickets and skips duplicates by ticket number', async () => {
    const storage = createMemoryStorage()
    const store = createReportStore({ storage, jiraService: createMockJiraService() })

    await store.checkJiraSession()
    expect(store.jiraTickets.value.length).toBeGreaterThan(2)

    const firstTwo = store.jiraTickets.value.slice(0, 2)
    const firstImport = store.importJiraTickets(firstTwo)
    expect(firstImport.imported).toBe(2)
    expect(firstImport.skipped).toBe(0)
    expect(store.records.value[0].serviceType).toBe('Incident')
    expect(store.records.value[0].category).toBe('Network')
    expect(store.records.value[0].subCategory).toBe('Latency')
    // Item / Application is intentionally not pulled from Jira and can be typed & saved directly
    expect(store.records.value[0].itemApplication).toBe('')
    expect(store.updateRecordApplication(store.records.value[0].id, 'Core Firewall')).toBe(true)
    expect(store.records.value[0].itemApplication).toBe('Core Firewall')
    expect(store.availableSubCategories.value).toEqual(['Latency', 'Policy Review', 'TLS Certificate'])

    const secondImport = store.importJiraTickets(firstTwo)
    expect(secondImport.imported).toBe(0)
    expect(secondImport.skipped).toBe(2)
    store.dispose()
  })

  it('separates spaces from companies and persists both selected space and company across reload', async () => {
    const storage = createMemoryStorage()
    const store1 = createReportStore({ storage, jiraService: createMockJiraService() })

    await store1.checkJiraSession()
    expect(store1.availableSpaces.value).toEqual(['MSS Service Desk', 'Operations Space'])
    // Spaces must NEVER appear in availableClients (companies)
    expect(store1.availableClients.value).toEqual(['Client A', 'Client B', 'Client C'])

    await store1.selectSpace('MSS Service Desk')
    expect(store1.selectedSpace.value).toBe('MSS Service Desk')
    expect(store1.jiraTickets.value.every((t) => t.space === 'MSS Service Desk')).toBe(true)

    expect(store1.selectClient('Client C')).toBe(true)
    expect(store1.selectedCompany.value).toBe('Client C')
    expect(store1.activeReport.value.clientName).toBe('Client C')
    store1.dispose()

    // Simulate page refresh
    const store2 = createReportStore({ storage, jiraService: createMockJiraService() })
    expect(store2.selectedSpace.value).toBe('MSS Service Desk')
    expect(store2.selectedCompany.value).toBe('Client C')
    expect(store2.activeReport.value.clientName).toBe('Client C')

    // Saved search / custom report names must not pollute Jira company recommendations before Jira loads
    expect(store2.availableClients.value).toEqual([])

    await store2.checkJiraSession()
    expect(store2.jiraTickets.value.every((t) => t.space === 'MSS Service Desk')).toBe(true)
    expect(store2.availableClients.value).toEqual(['Client A', 'Client B', 'Client C'])
    store2.dispose()
  })

  it('unlocks after page 1 and streams older Jira pages in the background', async () => {
    const storage = createMemoryStorage()
    const makeTicket = (key: string): JiraTicket => ({
      key,
      summary: `Ticket ${key}`,
      space: 'MSS Service Desk',
      spaceKey: 'MSS',
      company: 'Client A',
      reporter: 'Alex',
      assignee: 'Marcus',
      status: 'Open',
      serviceType: 'Incident',
      category: 'Network',
      subCategory: 'Latency',
      application: '',
      priority: 'Medium',
      updatedAt: '2026-12-18T00:00:00Z',
      loggedMinutes: 15,
    })

    let resolvePage2!: () => void
    const page2Gate = new Promise<void>((resolve) => {
      resolvePage2 = resolve
    })

    const fetchTicketsPage = vi.fn(async (opts?: { nextPageToken?: string | null }) => {
      if (!opts?.nextPageToken) {
        return {
          tickets: [makeTicket('MSS-1'), makeTicket('MSS-2')],
          nextPageToken: 'cursor-page-2',
          isLast: false,
          activeJql: 'updated >= -90d ORDER BY updated DESC',
        }
      }
      await page2Gate
      return {
        tickets: [makeTicket('MSS-2'), makeTicket('MSS-3')],
        nextPageToken: null,
        isLast: true,
        activeJql: 'updated >= -90d ORDER BY updated DESC',
      }
    })

    const jiraService = new JiraSessionService({
      async getSession() {
        return { status: 'connected', userDisplayName: 'Test User', siteUrl: 'https://test.atlassian.net' }
      },
      async fetchMetadata() {
        return { spaces: [{ key: 'MSS', name: 'MSS Service Desk' }], companies: ['Client A'] }
      },
      async fetchTickets() {
        return []
      },
      fetchTicketsPage,
    })

    const store = createReportStore({ storage, jiraService })
    await store.checkJiraSession()

    // UI must already be unlocked after page 1 while page 2 streams in background
    expect(store.locks.isFetchingJira).toBe(false)
    expect(store.isGloballyLocked.value).toBe(false)
    expect(store.isLoadingMoreJira.value).toBe(true)
    expect(store.jiraTickets.value.map((t) => t.key)).toEqual(['MSS-1', 'MSS-2'])

    resolvePage2()
    await new Promise((r) => setTimeout(r, 20))

    expect(store.isLoadingMoreJira.value).toBe(false)
    // Duplicate MSS-2 across pages must be deduplicated
    expect(store.jiraTickets.value.map((t) => t.key)).toEqual(['MSS-1', 'MSS-2', 'MSS-3'])
    store.dispose()
  })

  it('defaults jiraDateRange to 90d, persists changes, and passes dateRange and company scope', async () => {
    const storage = createMemoryStorage()
    const fetchTicketsPage = vi.fn(async () => ({
      tickets: [],
      nextPageToken: null,
      isLast: true,
      activeJql: '',
      companyScoped: true,
    }))

    const jiraService = new JiraSessionService({
      async getSession() {
        return { status: 'connected', userDisplayName: 'Test User', siteUrl: 'https://test.atlassian.net' }
      },
      async fetchMetadata() {
        return { spaces: [{ key: 'MSS', name: 'MSS Service Desk' }], companies: ['Acme Corp'] }
      },
      async fetchTickets() {
        return []
      },
      fetchTicketsPage,
    })

    const store1 = createReportStore({ storage, jiraService })
    expect(store1.jiraDateRange.value).toBe('90d')
    await store1.checkJiraSession()
    expect(fetchTicketsPage).toHaveBeenCalledWith(
      expect.objectContaining({ dateRange: '90d' }),
    )

    // Unfiltered fetch already completed all pages -> cache shortcut skips redundant company fetch
    const callsBeforeCachedScope = fetchTicketsPage.mock.calls.length
    await store1.setJiraCompanyScope('Acme Corp')
    expect(fetchTicketsPage.mock.calls.length).toBe(callsBeforeCachedScope)

    // Changing dateRange invalidates cache and passes both dateRange and company scope
    await store1.setJiraDateRange('30d')
    expect(fetchTicketsPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateRange: '30d', company: 'Acme Corp' }),
    )
    store1.dispose()

    const store2 = createReportStore({ storage, jiraService })
    expect(store2.jiraDateRange.value).toBe('30d')
    store2.dispose()
  })

  it('persists 0-record client reports, ticket-only companies, and ALL selection across refresh', async () => {
    const storage = createMemoryStorage()
    const jiraService = new JiraSessionService({
      async getSession() {
        return {
          status: 'connected',
          userDisplayName: 'Test User',
          siteUrl: 'https://test.atlassian.net',
        }
      },
      async fetchMetadata() {
        return {
          spaces: [{ key: 'MSS', name: 'MSS Service Desk' }],
          companies: ['Company Alpha', 'Company Beta'],
        }
      },
      async fetchTickets() {
        return []
      },
      async fetchTicketsPage(opts) {
        if (opts?.company === 'Company Beta') {
          return {
            tickets: [
              {
                key: 'MSS-901',
                summary: 'Beta ticket',
                space: 'MSS Service Desk',
                spaceKey: 'MSS',
                company: 'Company Beta',
                companies: ['Company Beta'],
                reporter: 'Alex',
                assignee: 'Marcus',
                status: 'Open',
                serviceType: 'Incident',
                category: 'Network',
                subCategory: 'VPN',
                application: '',
                priority: 'High',
                updatedAt: '2026-12-21T00:00:00Z',
              },
            ],
            nextPageToken: null,
            isLast: true,
            activeJql: '',
            companyScoped: true,
          }
        }
        return {
          tickets: [
            {
              key: 'MSS-900',
              summary: 'Ticket-only company',
              space: 'MSS Service Desk',
              spaceKey: 'MSS',
              company: 'Company Gamma',
              companies: ['Company Gamma'],
              reporter: 'Alex',
              assignee: 'Marcus',
              status: 'Open',
              serviceType: 'Incident',
              category: 'M365',
              subCategory: 'Exchange Online',
              application: '',
              priority: 'Medium',
              updatedAt: '2026-12-21T00:00:00Z',
            },
          ],
          nextPageToken: null,
          isLast: true,
          activeJql: '',
          companyScoped: false,
        }
      },
    })

    const store1 = createReportStore({ storage, jiraService, shareClient: {} })
    await store1.checkJiraSession()
    // Company Gamma discovered from ticket search (not in meta.companies)
    expect(store1.availableClients.value).toEqual(['Company Alpha', 'Company Beta', 'Company Gamma'])

    // Select Company Alpha (0 records), then Company Beta (0 records) -> neither overwritten or dropped
    expect(store1.selectClient('Company Alpha')).toBe(true)
    expect(store1.selectClient('Company Beta')).toBe(true)
    expect(store1.reports.value.map((r) => r.clientName)).toEqual(['Company Alpha', 'Company Beta'])
    expect(store1.selectedCompany.value).toBe('Company Beta')
    store1.dispose()

    // Simulate page refresh while Company Beta is active and ticket fetch is scoped to Company Beta
    const store2 = createReportStore({ storage, jiraService, shareClient: {} })
    expect(store2.reports.value.map((r) => r.clientName)).toEqual(['Company Alpha', 'Company Beta'])
    expect(store2.selectedCompany.value).toBe('Company Beta')
    await store2.checkJiraSession()
    expect(store2.availableClients.value).toEqual(['Company Alpha', 'Company Beta', 'Company Gamma'])
    expect(store2.selectedCompany.value).toBe('Company Beta')

    // Switching to ALL persists explicitly as 'ALL' across refresh
    expect(store2.selectClient('ALL')).toBe(true)
    expect(store2.selectedCompany.value).toBe('ALL')
    store2.dispose()

    const store3 = createReportStore({ storage, jiraService, shareClient: {} })
    expect(store3.selectedCompany.value).toBe('ALL')
    expect(store3.reports.value.map((r) => r.clientName)).toEqual(['Company Alpha', 'Company Beta'])
    store3.dispose()
  })

  it('rejects :f: folder links, accepts :x: file links, and removes reports deleted in OneDrive', async () => {
    const storage = createMemoryStorage()
    let deletedIds: string[] = []
    const store = createReportStore({
      storage,
      shareClient: {
        async listMyServerReports() {
          return {
            webhookConfigured: true,
            deleteCallbackUrl: 'https://app.example.com/api/share/onedrive-callback?event=fileDeleted&sig=abc',
            deletedReportIds: deletedIds,
            items: [],
          }
        },
      },
    })

    expect(store.selectClient('Frontier Wealth')).toBe(true)
    const fwReportId = store.activeReport.value.id

    // Reject folder link (:f:)
    expect(
      store.updateReportSheetViewUrl('https://acloudasia-my.sharepoint.com/:f:/r/personal/ocean/Documents/MSS-Reports'),
    ).toBe(false)
    expect(store.effectiveSheetViewUrl.value).toBe('')

    // Accept direct Excel file link (:x:)
    const xlsxUrl = 'https://acloudasia-my.sharepoint.com/:x:/r/personal/ocean/Documents/MSS-Reports/FW.xlsx'
    expect(store.updateReportSheetViewUrl(xlsxUrl)).toBe(true)
    expect(store.effectiveSheetViewUrl.value).toBe(xlsxUrl)

    // When OneDrive reports that this report's .xlsx was deleted, local report is removed automatically
    deletedIds = [fwReportId]
    await store.syncMyReportsFromServer()
    expect(store.reports.value.some((r) => r.id === fwReportId)).toBe(false)
    expect(store.reports.value).toHaveLength(1)
    expect(store.activeReport.value.clientName).toBe('')
    store.dispose()
  })

  it('builds direct Excel Online ?web=1&action=view URLs from folder URLs and prefers per-report :x: links', async () => {
    expect(
      buildDirectOneDriveSheetUrl(
        'https://acloudasia-my.sharepoint.com/personal/ocean_nguyen_acloud_asia/Documents/MSS-Reports',
        'MSS-Report_Frontier-Wealth.xlsx',
      ),
    ).toBe(
      'https://acloudasia-my.sharepoint.com/personal/ocean_nguyen_acloud_asia/Documents/MSS-Reports/MSS-Report_Frontier-Wealth.xlsx?web=1&action=view',
    )

    expect(
      buildDirectOneDriveSheetUrl(
        'https://acloudasia-my.sharepoint.com/:f:/r/personal/ocean_nguyen_acloud_asia/_layouts/15/onedrive.aspx?id=%2Fpersonal%2Focean%5Fnguyen%5Facloud%5Fasia%2FDocuments%2FMSS%2DReports&share=abc',
        'MSS-Report_Frontier-Wealth.xlsx',
      ),
    ).toBe(
      'https://acloudasia-my.sharepoint.com/personal/ocean_nguyen_acloud_asia/Documents/MSS-Reports/MSS-Report_Frontier-Wealth.xlsx?web=1&action=view',
    )

    const storage = createMemoryStorage()
    const store = createReportStore({
      storage,
      shareClient: {
        async listMyServerReports() {
          return {
            webhookConfigured: false,
            defaultSheetViewUrl:
              'https://acloudasia-my.sharepoint.com/personal/ocean_nguyen_acloud_asia/Documents/MSS-Reports',
            items: [],
          }
        },
      },
    })
    await store.syncMyReportsFromServer()
    // Empty unnamed report does not link to a nonexistent sheet yet
    expect(store.effectiveSheetViewUrl.value).toBe('')

    // Selecting a company immediately resolves to that report's direct .xlsx web URL
    expect(store.selectClient('Frontier Wealth')).toBe(true)
    expect(store.effectiveSheetViewUrl.value).toContain(
      '/Documents/MSS-Reports/MSS-Report_Frontier-Wealth.xlsx',
    )
    expect(store.effectiveSheetViewUrl.value).toMatch(/\.xlsx\?web=1&action=view$/)

    // Tokenized :x: link overrides the path-based URL
    const tokenLink = 'https://acloudasia-my.sharepoint.com/:x:/r/personal/ocean_nguyen_acloud_asia/FW.xlsx'
    expect(store.updateReportSheetViewUrl(tokenLink)).toBe(true)
    expect(store.effectiveSheetViewUrl.value).toBe(tokenLink)
    store.dispose()
  })

  it('restores active report sheet in OneDrive non-blockingly on refresh via ensureOwnerServerSheet', async () => {
    const storage = createMemoryStorage()
    const ensureOwnerServerSheet = vi.fn(async () => ({ ok: true, synced: true }))
    const store = createReportStore({
      storage,
      shareClient: {
        async listMyServerReports() {
          return {
            webhookConfigured: true,
            items: [],
          }
        },
        ensureOwnerServerSheet,
      },
    })

    expect(store.selectClient('Frontier Wealth')).toBe(true)
    await store.syncMyReportsFromServer()
    await new Promise((r) => setTimeout(r, 15))

    expect(ensureOwnerServerSheet).toHaveBeenCalledTimes(1)
    expect(ensureOwnerServerSheet).toHaveBeenCalledWith(
      expect.objectContaining({
        report: expect.objectContaining({ clientName: 'Frontier Wealth' }),
      }),
    )
    expect(store.isGloballyLocked.value).toBe(false)
    store.dispose()
  })

  it('tracks all active timers simultaneously and restores previous record time after reset or edit', () => {
    const store = createReportStore({ storage: createMemoryStorage() })
    const r1 = store.addRecord({
      serviceType: 'Incident',
      category: 'M365',
      subCategory: 'Exchange Online',
      taskDescription: 'Timer one',
      itemApplication: '',
      engineer: 'Ocean',
      minutes: 45,
      ticketNo: 'MSS-201',
    })!
    const r2 = store.addRecord({
      serviceType: 'Incident',
      category: 'M365',
      subCategory: 'Teams',
      taskDescription: 'Timer two',
      itemApplication: '',
      engineer: 'Ocean',
      minutes: 15,
      ticketNo: 'MSS-202',
    })!

    expect(store.startTimer(r1.id, 1_700_000_000_000)).toBe(true)
    expect(store.startTimer(r2.id, 1_700_000_005_000)).toBe(true)
    expect(store.activeTimerRecords.value.map((r) => r.ticketNo)).toEqual(['MSS-201', 'MSS-202'])

    // Reset r1 to 0:00 saves previous 45m; restore brings it back
    expect(store.resetRecordTime(r1.id)).toBe(true)
    expect(store.records.value.find((r) => r.id === r1.id)?.minutes).toBe(0)
    expect(store.records.value.find((r) => r.id === r1.id)?.previousMinutes).toBe(45)

    expect(store.restorePreviousRecordTime(r1.id)).toBe(true)
    expect(store.records.value.find((r) => r.id === r1.id)?.minutes).toBe(45)

    // Manual edit saves previous 45m as well
    expect(store.updateRecordTime(r1.id, 90)).toBe(true)
    expect(store.records.value.find((r) => r.id === r1.id)?.minutes).toBe(90)
    expect(store.records.value.find((r) => r.id === r1.id)?.previousMinutes).toBe(45)

    expect(store.restorePreviousRecordTime(r1.id)).toBe(true)
    expect(store.records.value.find((r) => r.id === r1.id)?.minutes).toBe(45)
    store.dispose()
  })

  it('caches fetched Jira tickets across reload, refreshes on demand, and refetches after TTL expiry', async () => {
    const storage = createMemoryStorage()
    let callCount = 0
    const fetchTicketsPage = vi.fn(async () => {
      callCount++
      return {
        tickets: [
          {
            key: `MSS-50${callCount}`,
            summary: `Cached ticket v${callCount}`,
            space: 'MSS Service Desk',
            spaceKey: 'MSS',
            company: 'Client A',
            reporter: 'Alex',
            assignee: 'Marcus',
            status: 'Open',
            serviceType: 'Incident',
            category: 'Network',
            subCategory: 'Latency',
            application: '',
            priority: 'Medium',
            updatedAt: '2026-12-25T00:00:00Z',
            loggedMinutes: 15,
          },
        ],
        nextPageToken: null,
        isLast: true,
        activeJql: '',
        companyScoped: false,
      }
    })

    const makeService = () =>
      new JiraSessionService({
        async getSession() {
          return {
            status: 'connected',
            userDisplayName: 'Test User',
            siteUrl: 'https://test.atlassian.net',
          }
        },
        async fetchMetadata() {
          return {
            spaces: [{ key: 'MSS', name: 'MSS Service Desk' }],
            companies: ['Client A'],
          }
        },
        async fetchTickets() {
          return []
        },
        fetchTicketsPage,
      })

    // First load fetches from Jira and saves to local cache
    const store1 = createReportStore({ storage, jiraService: makeService() })
    await store1.checkJiraSession()
    expect(fetchTicketsPage).toHaveBeenCalledTimes(1)
    expect(store1.jiraTickets.value.map((t) => t.key)).toEqual(['MSS-501'])
    store1.dispose()

    // Reload within TTL hydrates immediately from cache without fetching Jira again
    const store2 = createReportStore({ storage, jiraService: makeService() })
    await store2.checkJiraSession()
    expect(fetchTicketsPage).toHaveBeenCalledTimes(1)
    expect(store2.jiraTickets.value.map((t) => t.key)).toEqual(['MSS-501'])

    // Manual refresh bypasses cache and overwrites it with fresh Jira results
    await store2.refreshJiraTickets()
    expect(fetchTicketsPage).toHaveBeenCalledTimes(2)
    expect(store2.jiraTickets.value.map((t) => t.key)).toEqual(['MSS-502'])
    store2.dispose()

    // Simulate cache entry older than TTL -> next load refetches from Jira
    const rawCache = storage.getItem(JIRA_TICKET_CACHE_KEY)
    expect(rawCache).not.toBeNull()
    const parsedCache = JSON.parse(rawCache!)
    parsedCache.savedAt = Date.now() - JIRA_TICKET_CACHE_TTL_MS - 1_000
    storage.setItem(JIRA_TICKET_CACHE_KEY, JSON.stringify(parsedCache))

    const store3 = createReportStore({ storage, jiraService: makeService() })
    await store3.checkJiraSession()
    expect(fetchTicketsPage).toHaveBeenCalledTimes(3)
    expect(store3.jiraTickets.value.map((t) => t.key)).toEqual(['MSS-503'])
    store3.dispose()
  })
})

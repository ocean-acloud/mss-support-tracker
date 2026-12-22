import { describe, expect, it } from 'vitest'
import {
  BrowserExtensionJiraTransport,
  JiraSessionService,
  extractFilterOptions,
  filterJiraTickets,
  type JiraExtensionTransport,
} from '../services/jiraSessionService'
import type { JiraMetadata, JiraSessionInfo, JiraTicket } from '../types/report'

const TEST_TICKETS: JiraTicket[] = [
  {
    key: 'MSS-1042',
    summary: 'Investigate SSO SAML assertion timeout',
    space: 'MSS Service Desk',
    spaceKey: 'MSS',
    company: 'Client A',
    reporter: 'Hannah Lee',
    assignee: 'Marcus Chen',
    status: 'Resolved',
    serviceType: 'Incident',
    category: 'M365',
    subCategory: 'Exchange Online',
    application: '',
    priority: 'High',
    updatedAt: '2026-12-16T14:20:00Z',
    createdAt: '2026-12-02T10:00:00Z',
    loggedMinutes: 95,
  },
  {
    key: 'MSS-1048',
    summary: 'Apply quarterly TLS certificate renewal',
    space: 'MSS Service Desk',
    spaceKey: 'MSS',
    company: 'Client A',
    reporter: 'Hannah Lee',
    assignee: 'Liam OConnor',
    status: 'Done',
    serviceType: 'Service requests',
    category: 'Infrastructure',
    subCategory: 'TLS',
    application: '',
    priority: 'Medium',
    updatedAt: '2026-12-14T18:30:00Z',
    createdAt: '2026-11-20T10:00:00Z',
    loggedMinutes: 60,
  },
  {
    key: 'OPS-1051',
    summary: 'Resolve deadlock in nightly inventory sync job',
    space: 'Operations',
    spaceKey: 'OPS',
    company: 'Client B',
    reporter: 'Rachel Kim',
    assignee: 'Marcus Chen',
    status: 'In Progress',
    serviceType: 'Problem',
    category: 'Database',
    subCategory: 'Sync Job',
    application: '',
    priority: 'High',
    updatedAt: '2026-12-17T09:15:00Z',
    createdAt: '2026-12-10T09:00:00Z',
    loggedMinutes: 135,
  },
]

function createMockConnectedTransport(): JiraExtensionTransport {
  return {
    async getSession(): Promise<JiraSessionInfo> {
      return {
        status: 'connected',
        userDisplayName: 'Test Engineer',
        siteUrl: 'https://test.atlassian.net',
      }
    },
    async fetchMetadata(): Promise<JiraMetadata> {
      return {
        spaces: [
          { key: 'MSS', name: 'MSS Service Desk' },
          { key: 'OPS', name: 'Operations' },
        ],
        companies: ['Client A', 'Client B'],
      }
    },
    async fetchTickets(): Promise<JiraTicket[]> {
      return TEST_TICKETS
    },
  }
}

describe('jiraSessionService', () => {
  it('handles missing, expired, and connected session states via swappable transport', async () => {
    const missingTransport: JiraExtensionTransport = {
      async getSession(): Promise<JiraSessionInfo> {
        return { status: 'missing', message: 'Extension not found' }
      },
      async fetchTickets(): Promise<JiraTicket[]> {
        return []
      },
    }

    const service = new JiraSessionService(missingTransport)
    const missing = await service.getSession()
    expect(missing.status).toBe('missing')

    const expiredTransport: JiraExtensionTransport = {
      async getSession(): Promise<JiraSessionInfo> {
        return { status: 'expired', message: 'Session expired' }
      },
      async fetchTickets(): Promise<JiraTicket[]> {
        return []
      },
    }
    service.setTransport(expiredTransport)
    const expired = await service.getSession()
    expect(expired.status).toBe('expired')

    service.setTransport(createMockConnectedTransport())
    const connected = await service.getSession()
    expect(connected.status).toBe('connected')
    const meta = await service.fetchMetadata()
    expect(meta.spaces.map((s) => s.name)).toEqual(['MSS Service Desk', 'Operations'])
    expect(meta.companies).toEqual(['Client A', 'Client B'])
    const tickets = await service.fetchTickets()
    expect(tickets).toHaveLength(3)
  })

  it('filters tickets by space, company, reporter, status, serviceType, category, search, and imported state', async () => {
    const tickets = await createMockConnectedTransport().fetchTickets()
    const options = extractFilterOptions(tickets)

    expect(options.spaces).toEqual(['MSS Service Desk', 'Operations'])
    expect(options.companies).toEqual(['Client A', 'Client B'])
    expect(options.serviceTypes).toEqual(['Incident', 'Problem', 'Service requests'])
    expect(options.assignees).toEqual(['Liam OConnor', 'Marcus Chen'])
    expect(options.reporters).toContain('Hannah Lee')

    const bySpaceAndServiceType = filterJiraTickets(tickets, {
      space: 'MSS Service Desk',
      company: 'Client A',
      reporter: 'Hannah Lee',
      assignee: 'Marcus Chen',
      status: 'ALL',
      serviceType: 'Incident',
      category: 'ALL',
      search: '',
      month: 'ALL',
      hideImported: false,
    })
    expect(bySpaceAndServiceType.map((t) => t.key)).toEqual(['MSS-1042'])

    const hideImported = filterJiraTickets(
      tickets,
      {
        space: 'ALL',
        company: 'Client A',
        reporter: 'Hannah Lee',
        assignee: 'ALL',
        status: 'ALL',
        serviceType: 'ALL',
        category: 'ALL',
        search: '',
        month: 'ALL',
        hideImported: true,
      },
      new Set(['MSS-1042']),
    )
    expect(hideImported.map((t) => t.key)).toEqual(['MSS-1048'])

    const bySearch = filterJiraTickets(tickets, {
      space: 'ALL',
      company: 'ALL',
      reporter: 'ALL',
      assignee: 'ALL',
      status: 'ALL',
      serviceType: 'ALL',
      category: 'ALL',
      search: 'deadlock',
      month: 'ALL',
      hideImported: false,
    })
    expect(bySearch.map((t) => t.key)).toEqual(['OPS-1051'])

    expect(options.months).toEqual(['2026-12', '2026-11'])
    const byMonth = filterJiraTickets(tickets, {
      space: 'ALL',
      company: 'ALL',
      reporter: 'ALL',
      assignee: 'ALL',
      status: 'ALL',
      serviceType: 'ALL',
      category: 'ALL',
      search: '',
      month: '2026-11',
      hideImported: false,
    })
    expect(byMonth.map((t) => t.key)).toEqual(['MSS-1048'])
  })

  it('fails fast via JIRA_PING when no extension content script responds', async () => {
    const transport = new BrowserExtensionJiraTransport(30_000)
    const start = Date.now()
    const info = await transport.getSession()
    const elapsedMs = Date.now() - start
    expect(info.status).toBe('missing')
    expect(info.message).toMatch(/F5/i)
    expect(elapsedMs).toBeLessThan(2000)
  })
})

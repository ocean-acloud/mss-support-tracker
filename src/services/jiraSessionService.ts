import type {
  JiraDateRange,
  JiraFilterState,
  JiraMetadata,
  JiraSessionInfo,
  JiraTicket,
} from '../types/report'
import { listMonthKeys, monthKeyOf } from '../utils/month'

export interface JiraFetchTicketsOptions {
  spaceKey?: string
  company?: string
  dateRange?: JiraDateRange
}

export interface JiraFetchTicketsPageOptions extends JiraFetchTicketsOptions {
  nextPageToken?: string | null
  activeJql?: string | null
}

export interface JiraTicketsPageResult {
  tickets: JiraTicket[]
  nextPageToken: string | null
  isLast: boolean
  activeJql?: string | null
  companyScoped?: boolean
}

export interface JiraFetchMetadataOptions {
  forceRefresh?: boolean
}

/**
 * Isolated transport contract for reading the user's active Jira browser session.
 * Swapping the extension messaging protocol only requires implementing this interface.
 */
export interface JiraExtensionTransport {
  getSession(): Promise<JiraSessionInfo>
  fetchMetadata?(options?: JiraFetchMetadataOptions): Promise<JiraMetadata>
  fetchTickets(options?: JiraFetchTicketsOptions): Promise<JiraTicket[]>
  fetchTicketsPage?(options?: JiraFetchTicketsPageOptions): Promise<JiraTicketsPageResult>
}

export interface InjectedJiraBridge {
  getSession?: () => Promise<Partial<JiraSessionInfo>>
  fetchMetadata?: (options?: JiraFetchMetadataOptions) => Promise<JiraMetadata>
  fetchTickets?: (options?: JiraFetchTicketsOptions) => Promise<JiraTicket[]>
  fetchTicketsPage?: (options?: JiraFetchTicketsPageOptions) => Promise<JiraTicketsPageResult>
}

declare global {
  interface Window {
    __JIRA_SESSION_BRIDGE__?: InjectedJiraBridge
  }
}

const POST_MESSAGE_SOURCE = 'mss-support-tracking'
const EXTENSION_RESPONSE_SOURCE = 'jira-session-extension'
const DEFAULT_TIMEOUT_MS = 30_000
const PING_TIMEOUT_MS = 600
const SESSION_TIMEOUT_MS = 8_000

function normalizeSessionResponse(raw: Partial<JiraSessionInfo> | null | undefined): JiraSessionInfo {
  if (!raw || !raw.status) {
    return {
      status: 'missing',
      message:
        'No active Jira session extension was detected. Install the extension, sign in to Jira in your browser, and click Retry.',
    }
  }

  if (raw.status === 'expired') {
    return {
      status: 'expired',
      userDisplayName: raw.userDisplayName,
      userEmail: raw.userEmail,
      siteUrl: raw.siteUrl,
      expiresAt: raw.expiresAt,
      extensionVersion: raw.extensionVersion,
      fromExtension: raw.fromExtension,
      message:
        raw.message ||
        'Your Jira browser session has expired. Refresh Jira in another tab and click Retry.',
    }
  }

  if (raw.status === 'connected') {
    return {
      status: 'connected',
      userDisplayName: raw.userDisplayName,
      userEmail: raw.userEmail,
      siteUrl: raw.siteUrl,
      expiresAt: raw.expiresAt,
      extensionVersion: raw.extensionVersion,
      fromExtension: raw.fromExtension,
      message: raw.message,
    }
  }

  return {
    status: raw.status,
    userDisplayName: raw.userDisplayName,
    userEmail: raw.userEmail,
    siteUrl: raw.siteUrl,
    expiresAt: raw.expiresAt,
    extensionVersion: raw.extensionVersion,
    fromExtension: raw.fromExtension,
    message:
      raw.message ||
      'Unable to read the Jira browser session. Ensure you are signed in and the extension is enabled.',
  }
}

function sendExtensionPostMessage<T>(
  type: 'JIRA_PING' | 'JIRA_GET_SESSION' | 'JIRA_GET_METADATA' | 'JIRA_FETCH_TICKETS',
  timeoutMs: number,
  payload?: unknown,
): Promise<T | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null)
  }

  const requestId = `jira-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

  return new Promise((resolve) => {
    let settled = false

    const cleanup = () => {
      window.clearTimeout(timer)
      window.removeEventListener('message', handleMessage)
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.source !== window) return
      const data = event.data as
        | { source?: string; requestId?: string; payload?: T; error?: string }
        | null
      if (!data || data.source !== EXTENSION_RESPONSE_SOURCE || data.requestId !== requestId) {
        return
      }
      if (settled) return
      settled = true
      cleanup()
      resolve(data.payload ?? null)
    }

    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      resolve(null)
    }, timeoutMs)

    window.addEventListener('message', handleMessage)
    window.postMessage(
      {
        source: POST_MESSAGE_SOURCE,
        type,
        requestId,
        payload,
      },
      '*',
    )
  })
}

/**
 * Default transport that reads Jira session, spaces/organizations, and tickets
 * from the browser extension without ever prompting for API tokens or credentials.
 */
export class BrowserExtensionJiraTransport implements JiraExtensionTransport {
  private readonly timeoutMs: number

  constructor(timeoutMs: number = DEFAULT_TIMEOUT_MS) {
    this.timeoutMs = timeoutMs
  }

  async getSession(): Promise<JiraSessionInfo> {
    if (typeof window !== 'undefined' && window.__JIRA_SESSION_BRIDGE__?.getSession) {
      try {
        const res = await window.__JIRA_SESSION_BRIDGE__.getSession()
        return normalizeSessionResponse(res)
      } catch (err) {
        return {
          status: 'error',
          message: err instanceof Error ? err.message : 'Failed to communicate with Jira extension bridge.',
        }
      }
    }

    const ping = await sendExtensionPostMessage<{
      ok?: boolean
      invalidated?: boolean
      error?: string
    }>('JIRA_PING', PING_TIMEOUT_MS)

    if (!ping) {
      return {
        status: 'missing',
        message:
          'No active Jira session extension detected. If you just installed or reloaded the extension, press F5 to refresh this browser tab.',
      }
    }

    if (ping.invalidated) {
      return {
        status: 'error',
        message:
          ping.error ||
          'Extension was updated or reloaded. Press F5 to refresh this browser tab once.',
      }
    }

    const payload = await sendExtensionPostMessage<Partial<JiraSessionInfo>>(
      'JIRA_GET_SESSION',
      SESSION_TIMEOUT_MS,
    )
    return normalizeSessionResponse(
      payload ? { ...payload, fromExtension: true } : payload,
    )
  }

  async fetchMetadata(options?: JiraFetchMetadataOptions): Promise<JiraMetadata> {
    if (typeof window !== 'undefined' && window.__JIRA_SESSION_BRIDGE__?.fetchMetadata) {
      const meta = await window.__JIRA_SESSION_BRIDGE__.fetchMetadata(options)
      return {
        spaces: Array.isArray(meta?.spaces) ? meta.spaces : [],
        companies: Array.isArray(meta?.companies) ? meta.companies : [],
      }
    }

    const payload = await sendExtensionPostMessage<Partial<JiraMetadata>>(
      'JIRA_GET_METADATA',
      this.timeoutMs,
      options,
    )
    return {
      spaces: Array.isArray(payload?.spaces) ? payload.spaces : [],
      companies: Array.isArray(payload?.companies) ? payload.companies : [],
    }
  }

  async fetchTickets(options?: JiraFetchTicketsOptions): Promise<JiraTicket[]> {
    if (typeof window !== 'undefined' && window.__JIRA_SESSION_BRIDGE__?.fetchTickets) {
      const tickets = await window.__JIRA_SESSION_BRIDGE__.fetchTickets(options)
      return Array.isArray(tickets) ? tickets : []
    }

    const payload = await sendExtensionPostMessage<
      { tickets?: JiraTicket[]; error?: string | null } | JiraTicket[]
    >('JIRA_FETCH_TICKETS', this.timeoutMs, options)

    if (Array.isArray(payload)) return payload
    if (payload) {
      if (payload.error && (!payload.tickets || payload.tickets.length === 0)) {
        throw new Error(payload.error)
      }
      if (Array.isArray(payload.tickets)) {
        return payload.tickets
      }
    }
    return []
  }

  async fetchTicketsPage(options?: JiraFetchTicketsPageOptions): Promise<JiraTicketsPageResult> {
    if (typeof window !== 'undefined' && window.__JIRA_SESSION_BRIDGE__?.fetchTicketsPage) {
      const res = await window.__JIRA_SESSION_BRIDGE__.fetchTicketsPage(options)
      return {
        tickets: Array.isArray(res?.tickets) ? res.tickets : [],
        nextPageToken: res?.nextPageToken ?? null,
        isLast: res?.isLast ?? !res?.nextPageToken,
        activeJql: res?.activeJql ?? null,
        companyScoped: res?.companyScoped,
      }
    }

    const payload = await sendExtensionPostMessage<
      | {
          tickets?: JiraTicket[]
          nextPageToken?: string | null
          isLast?: boolean
          activeJql?: string | null
          companyScoped?: boolean
          error?: string | null
        }
      | JiraTicket[]
    >('JIRA_FETCH_TICKETS', this.timeoutMs, {
      ...(options ?? {}),
      pageMode: true,
    })

    if (Array.isArray(payload)) {
      return { tickets: payload, nextPageToken: null, isLast: true, activeJql: null }
    }
    if (payload) {
      if (payload.error && (!payload.tickets || payload.tickets.length === 0)) {
        throw new Error(payload.error)
      }
      const tickets = Array.isArray(payload.tickets) ? payload.tickets : []
      const nextPageToken =
        typeof payload.nextPageToken === 'string' && payload.nextPageToken.trim()
          ? payload.nextPageToken
          : null
      const isLast =
        typeof payload.isLast === 'boolean' ? payload.isLast : nextPageToken === null
      return {
        tickets,
        nextPageToken,
        isLast,
        activeJql: typeof payload.activeJql === 'string' ? payload.activeJql : null,
        companyScoped: Boolean(payload.companyScoped),
      }
    }
    return { tickets: [], nextPageToken: null, isLast: true, activeJql: null }
  }
}

export class JiraSessionService {
  private transport: JiraExtensionTransport

  constructor(transport: JiraExtensionTransport = new BrowserExtensionJiraTransport()) {
    this.transport = transport
  }

  setTransport(transport: JiraExtensionTransport): void {
    this.transport = transport
  }

  getSession(): Promise<JiraSessionInfo> {
    return this.transport.getSession()
  }

  fetchMetadata(options?: JiraFetchMetadataOptions): Promise<JiraMetadata> {
    if (this.transport.fetchMetadata) {
      return this.transport.fetchMetadata(options)
    }
    return Promise.resolve({ spaces: [], companies: [] })
  }

  fetchTickets(options?: JiraFetchTicketsOptions): Promise<JiraTicket[]> {
    return this.transport.fetchTickets(options)
  }

  async fetchTicketsPage(options?: JiraFetchTicketsPageOptions): Promise<JiraTicketsPageResult> {
    if (this.transport.fetchTicketsPage) {
      return this.transport.fetchTicketsPage(options)
    }
    const tickets = await this.transport.fetchTickets(options)
    return {
      tickets,
      nextPageToken: null,
      isLast: true,
      activeJql: null,
    }
  }
}

export const jiraSessionService = new JiraSessionService()

export interface JiraFilterOptions {
  spaces: string[]
  companies: string[]
  reporters: string[]
  assignees: string[]
  statuses: string[]
  serviceTypes: string[]
  categories: string[]
  months: string[]
}

export function extractFilterOptions(tickets: ReadonlyArray<JiraTicket>): JiraFilterOptions {
  const uniqueSorted = (values: string[]) =>
    Array.from(new Set(values.map((v) => v.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b))

  return {
    spaces: uniqueSorted(tickets.map((t) => t.space)),
    companies: uniqueSorted(
      tickets.flatMap((t) => (t.companies && t.companies.length > 0 ? t.companies : [t.company])),
    ),
    reporters: uniqueSorted(tickets.map((t) => t.reporter)),
    assignees: uniqueSorted(tickets.map((t) => t.assignee)),
    statuses: uniqueSorted(tickets.map((t) => t.status)),
    serviceTypes: uniqueSorted(tickets.map((t) => t.serviceType ?? '')),
    categories: uniqueSorted(tickets.map((t) => t.category)),
    months: listMonthKeys(tickets.map((t) => monthKeyOf(t.createdAt))),
  }
}

export function filterJiraTickets(
  tickets: ReadonlyArray<JiraTicket>,
  filters: JiraFilterState,
  existingTicketNos: ReadonlySet<string> = new Set(),
): JiraTicket[] {
  const query = filters.search.trim().toLowerCase()

  return tickets.filter((ticket) => {
    if (
      filters.space !== 'ALL' &&
      ticket.space !== filters.space &&
      ticket.spaceKey !== filters.space
    ) {
      return false
    }
    if (filters.company !== 'ALL') {
      const matchesSingle = ticket.company === filters.company
      const matchesMulti = Array.isArray(ticket.companies) && ticket.companies.includes(filters.company)
      if (!matchesSingle && !matchesMulti) return false
    }
    if (filters.reporter !== 'ALL' && ticket.reporter !== filters.reporter) return false
    if (filters.assignee !== 'ALL' && ticket.assignee !== filters.assignee) return false
    if (filters.status !== 'ALL' && ticket.status !== filters.status) return false
    if (filters.serviceType !== 'ALL' && (ticket.serviceType ?? '') !== filters.serviceType) return false
    if (filters.category !== 'ALL' && ticket.category !== filters.category) return false
    if (filters.month && filters.month !== 'ALL' && monthKeyOf(ticket.createdAt) !== filters.month) return false
    if (filters.hideImported && existingTicketNos.has(ticket.key.trim().toUpperCase())) return false

    if (query) {
      const haystack = [
        ticket.key,
        ticket.summary,
        ticket.space,
        ticket.company,
        ticket.reporter,
        ticket.assignee,
        ticket.application,
        ticket.serviceType ?? '',
        ticket.category,
        ticket.subCategory ?? '',
      ]
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(query)) return false
    }

    return true
  })
}

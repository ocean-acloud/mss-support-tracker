import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import {
  buildServerReportExcel,
  checkIpRateLimit,
  generateSessionSecret,
  hashPasscode,
  mergeSharedReports,
  resetRateLimitersForTest,
  setShareAuthCookie,
  signShareAuthCookie,
  verifyPasscode,
  verifyShareAuthCookie,
  type ShareRecord,
  type SharedReportPayload,
} from '../../api/_lib/shareStore'
import shareIndexHandler from '../../api/share/index'
import shareManageHandler from '../../api/share/manage'

function makeMockReq(headers: Record<string, string> = {}): IncomingMessage {
  return {
    headers,
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as IncomingMessage
}

describe('shareStore security primitives', () => {
  it('hashes and verifies passcodes in constant time', () => {
    const hash = hashPasscode('9418')
    expect(hash).toContain(':')
    expect(verifyPasscode('9418', hash)).toBe(true)
    expect(verifyPasscode('0000', hash)).toBe(false)
    expect(verifyPasscode('', hash)).toBe(false)
  })

  it('invalidates existing HttpOnly auth cookies when sessionSecret or token rotates', () => {
    const record: ShareRecord = {
      reportId: 'rep-1',
      token: 'tk_initial',
      revoked: false,
      version: 1,
      report: {
        id: 'rep-1',
        clientName: 'Client A',
        reportPeriod: '2026-12',
        title: 'Report',
        records: [],
        updatedAt: '2026-12-18T00:00:00Z',
      },
      updatedAt: '2026-12-18T00:00:00Z',
      passcodeHash: hashPasscode('1234'),
      sessionSecret: generateSessionSecret(),
    }

    const cookieVal = signShareAuthCookie(record)
    const reqWithCookie = makeMockReq({
      cookie: `mss_share_auth=${encodeURIComponent(cookieVal)}`,
    })
    expect(verifyShareAuthCookie(reqWithCookie, record)).toBe(true)

    // Rotating sessionSecret (e.g. regenerate or passcode change) immediately invalidates old cookie
    const rotated: ShareRecord = {
      ...record,
      token: 'tk_rotated',
      sessionSecret: generateSessionSecret(),
    }
    expect(verifyShareAuthCookie(reqWithCookie, rotated)).toBe(false)
  })

  it('enforces per-IP rate limiting to protect Upstash Redis quota', () => {
    resetRateLimitersForTest()
    const req = makeMockReq({ 'x-forwarded-for': '203.0.113.10' })
    const now = 1_700_000_000_000
    for (let i = 0; i < 60; i++) {
      expect(checkIpRateLimit(req, now).allowed).toBe(true)
    }
    const blocked = checkIpRateLimit(req, now)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0)
  })

  it('merges concurrent edits at record and field level and builds valid server xlsx', () => {
    const baseRecord1 = {
      id: 'r1',
      serviceType: 'Incident',
      category: 'M365',
      subCategory: 'Exchange Online',
      taskDescription: 'Fix mail flow',
      itemApplication: '',
      engineer: 'Ocean',
      minutes: 10,
      remainderSeconds: 0,
      ticketNo: 'MSS-101',
      ticketUrl: 'https://test.atlassian.net/browse/MSS-101',
      timerStartedAt: null,
      createdAt: '2026-12-21T01:00:00Z',
      updatedAt: '2026-12-21T01:00:00Z',
    }
    const baseRecord2 = {
      id: 'r2',
      serviceType: 'Service requests',
      category: 'Access',
      subCategory: 'SSO',
      taskDescription: 'Grant SSO role',
      itemApplication: 'Portal',
      engineer: 'Alex',
      minutes: 20,
      remainderSeconds: 0,
      ticketNo: 'MSS-102',
      timerStartedAt: null,
      createdAt: '2026-12-21T01:00:00Z',
      updatedAt: '2026-12-21T01:00:00Z',
    }

    // Server reflects User B's edits: updated r1 minutes, added r4
    const serverReport: SharedReportPayload = {
      id: 'rep-1',
      clientName: 'Client A',
      reportPeriod: '2026-12',
      title: 'Monthly MSS Report',
      updatedAt: '2026-12-21T02:00:00Z',
      records: [
        { ...baseRecord1, minutes: 45, updatedAt: '2026-12-21T02:00:00Z' },
        baseRecord2,
        {
          ...baseRecord1,
          id: 'r4',
          ticketNo: 'MSS-104',
          taskDescription: 'Added by User B',
          updatedAt: '2026-12-21T02:00:00Z',
        },
      ],
    }

    // Incoming reflects User A's concurrent edits from base: typed r1 itemApplication, deleted r2, added r3
    const incomingReport: SharedReportPayload = {
      id: 'rep-1',
      clientName: 'Client A',
      reportPeriod: '2026-12',
      title: 'Monthly MSS Report',
      updatedAt: '2026-12-21T02:01:00Z',
      records: [
        { ...baseRecord1, itemApplication: 'Exchange Admin', updatedAt: '2026-12-21T02:01:00Z' },
        {
          ...baseRecord1,
          id: 'r3',
          ticketNo: 'MSS-103',
          taskDescription: 'Added by User A',
          updatedAt: '2026-12-21T02:01:00Z',
        },
      ],
    }

    const merged = mergeSharedReports({
      serverReport,
      incomingReport,
      baseRecords: [baseRecord1, baseRecord2],
      deletedRecordIds: ['r2'],
      nowIso: '2026-12-21T02:02:00Z',
    })

    const mergedIds = (merged.records as Array<{ id: string }>).map((r) => r.id)
    expect(mergedIds).toEqual(['r1', 'r4', 'r3'])
    const r1 = (merged.records as Array<{ id: string; minutes: number; itemApplication: string }>).find(
      (r) => r.id === 'r1',
    )!
    expect(r1.minutes).toBe(45)
    expect(r1.itemApplication).toBe('Exchange Admin')

    const excel = buildServerReportExcel(merged)
    expect(excel.fileName).toBe('MSS-Report_Client-A_2026-12.xlsx')
    expect(excel.excelBase64.length).toBeGreaterThan(20)
    expect(excel.totalTime).toBe('1:05')
  })

  it('keeps multiple passcode-protected report tokens valid in the same cookie', () => {
    const recA: ShareRecord = {
      reportId: 'rep-a',
      token: 'tk_alpha',
      revoked: false,
      version: 1,
      report: { id: 'rep-a', clientName: 'A', reportPeriod: '2026-12', title: 'A', records: [], updatedAt: '' },
      updatedAt: '',
      passcodeHash: hashPasscode('1111'),
      sessionSecret: generateSessionSecret(),
    }
    const recB: ShareRecord = {
      reportId: 'rep-b',
      token: 'tk_beta',
      revoked: false,
      version: 1,
      report: { id: 'rep-b', clientName: 'B', reportPeriod: '2026-12', title: 'B', records: [], updatedAt: '' },
      updatedAt: '',
      passcodeHash: hashPasscode('2222'),
      sessionSecret: generateSessionSecret(),
    }

    let cookieHeader = ''
    let rawHeader: string[] = []
    const makeRes = () =>
      ({
        getHeader() {
          return rawHeader.length > 0 ? rawHeader : undefined
        },
        setHeader(_name: string, val: string | string[]) {
          rawHeader = Array.isArray(val) ? val : [val]
          cookieHeader = rawHeader.map((entry) => entry.split(';')[0]).join('; ')
        },
      }) as unknown as ServerResponse

    setShareAuthCookie(makeMockReq(), makeRes(), recA)
    setShareAuthCookie(makeMockReq({ cookie: cookieHeader }), makeRes(), recB)

    const combinedReq = makeMockReq({ cookie: cookieHeader })
    expect(verifyShareAuthCookie(combinedReq, recA)).toBe(true)
    expect(verifyShareAuthCookie(combinedReq, recB)).toBe(true)
  })

  it('persists creator defaultSheetViewUrl, serves it on share GET/sinceVersion, and preserves report.sheetViewUrl on merge', async () => {
    const mergedWithLink = mergeSharedReports({
      serverReport: {
        id: 'rep-link',
        clientName: 'Client Link',
        reportPeriod: '2026-12',
        title: 'Report',
        records: [],
        updatedAt: '2026-12-21T01:00:00Z',
        sheetViewUrl: 'https://onedrive.live.com/view-report-xlsx',
      },
      incomingReport: {
        id: 'rep-link',
        clientName: 'Client Link',
        reportPeriod: '2026-12',
        title: 'Report',
        records: [],
        updatedAt: '2026-12-21T01:05:00Z',
      },
    })
    expect(mergedWithLink.sheetViewUrl).toBe('https://onedrive.live.com/view-report-xlsx')

    // Isolated in-memory Upstash Redis mock so local .mss-local-share.json is never touched
    const kv = new Map<string, string>()
    const sets = new Map<string, Set<string>>()
    const origUrl = process.env.UPSTASH_REDIS_REST_URL
    const origToken = process.env.UPSTASH_REDIS_REST_TOKEN
    const origFetch = globalThis.fetch
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-redis.local'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token'
    globalThis.fetch = vi.fn(async (_url, init) => {
      const args = JSON.parse(String(init?.body ?? '[]')) as string[]
      const [cmd, key, val] = args
      let result: unknown = null
      if (cmd === 'GET') result = kv.get(key) ?? null
      if (cmd === 'SET') {
        kv.set(key, val)
        result = 'OK'
      }
      if (cmd === 'DEL') {
        kv.delete(key)
        result = 1
      }
      if (cmd === 'SADD') {
        const s = sets.get(key) ?? new Set<string>()
        s.add(val)
        sets.set(key, s)
        result = 1
      }
      if (cmd === 'SMEMBERS') {
        result = Array.from(sets.get(key) ?? [])
      }
      return new Response(JSON.stringify({ result }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const invokeHandler = async (
      handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
      reqInput: { method: string; url: string; headers?: Record<string, string>; body?: unknown },
    ) => {
      let statusCode = 200
      let rawBody = ''
      const headers = new Map<string, string | string[]>()
      const req = {
        method: reqInput.method,
        url: reqInput.url,
        headers: reqInput.headers ?? {},
        body: reqInput.body,
        socket: { remoteAddress: '127.0.0.1' },
      } as unknown as IncomingMessage
      const res = {
        get statusCode() {
          return statusCode
        },
        set statusCode(code: number) {
          statusCode = code
        },
        getHeader(name: string) {
          return headers.get(name.toLowerCase())
        },
        setHeader(name: string, value: string | string[]) {
          headers.set(name.toLowerCase(), value)
        },
        end(chunk?: string) {
          rawBody += chunk ?? ''
        },
      } as unknown as ServerResponse
      await handler(req, res)
      return { statusCode, data: JSON.parse(rawBody || '{}') as Record<string, unknown> }
    }

    try {
      const creatorKey = 'ck_testowner1234567890abcdef'
      const report = {
        id: 'rep-sheet-1',
        clientName: 'Client Sheet',
        reportPeriod: '2026-12',
        title: 'Sheet Report',
        records: [],
        updatedAt: '2026-12-21T02:00:00Z',
        sheetViewUrl: 'https://onedrive.live.com/direct-xlsx',
      }

      const created = await invokeHandler(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'create', reportId: report.id, report },
      })
      expect(created.statusCode).toBe(200)
      const token = String(created.data.token)

      const savedDefault = await invokeHandler(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: {
          action: 'setDefaultSheetViewUrl',
          defaultSheetViewUrl: 'https://onedrive.live.com/mss-reports-folder',
        },
      })
      expect(savedDefault.statusCode).toBe(200)
      expect(savedDefault.data.defaultSheetViewUrl).toBe(
        'https://onedrive.live.com/mss-reports-folder',
      )

      // Lightweight sinceVersion poll returns both defaultSheetViewUrl and report sheetViewUrl
      const pollRes = await invokeHandler(shareIndexHandler, {
        method: 'GET',
        url: `/api/share?token=${encodeURIComponent(token)}&sinceVersion=${String(created.data.version)}`,
      })
      expect(pollRes.statusCode).toBe(200)
      expect(pollRes.data.unchanged).toBe(true)
      expect(pollRes.data.defaultSheetViewUrl).toBe(
        'https://onedrive.live.com/mss-reports-folder',
      )
      expect(pollRes.data.sheetViewUrl).toBe('https://onedrive.live.com/direct-xlsx')

      // Guest PUT trying to drop sheetViewUrl keeps the owner's sheetViewUrl intact
      const putRes = await invokeHandler(shareIndexHandler, {
        method: 'PUT',
        url: `/api/share?token=${encodeURIComponent(token)}`,
        body: {
          expectedVersion: created.data.version,
          report: { ...report, sheetViewUrl: undefined },
          skipOneDriveFlow: true,
        },
      })
      expect(putRes.statusCode).toBe(200)
      expect((putRes.data.report as { sheetViewUrl?: string }).sheetViewUrl).toBe(
        'https://onedrive.live.com/direct-xlsx',
      )
    } finally {
      if (origUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL
      else process.env.UPSTASH_REDIS_REST_URL = origUrl
      if (origToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN
      else process.env.UPSTASH_REDIS_REST_TOKEN = origToken
      globalThis.fetch = origFetch
    }
  })
})

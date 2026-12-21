import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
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
})

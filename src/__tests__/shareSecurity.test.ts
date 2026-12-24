import * as CFB from 'cfb'
import * as XLSX from 'xlsx'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import {
  buildFileDeletedCallbackUrl,
  buildServerReportExcel,
  buildSheetLinkCallbackUrl,
  checkIpRateLimit,
  generateSessionSecret,
  hashPasscode,
  isValidSheetFileUrl,
  isRedisConfigured,
  mergeSharedReports,
  resetLocalFallbackForTest,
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
import oneDriveCallbackHandler from '../../api/share/onedrive-callback'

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
    expect(excel.fileName).toBe('MSS-Report_Client-A.xlsx')
    expect(excel.excelBase64.length).toBeGreaterThan(20)
    expect(excel.totalTime).toBe('1:05')
    const serverBytes = new Uint8Array(Buffer.from(excel.excelBase64, 'base64'))
    const serverWb = XLSX.read(serverBytes, { type: 'array' })
    expect(serverWb.SheetNames).toEqual(['Support Report', 'Analytics'])
    const serverZip = CFB.read(serverBytes, { type: 'array' })
    expect(CFB.find(serverZip, '/xl/charts/chart1.xml')).toBeTruthy()
    expect(CFB.find(serverZip, '/xl/drawings/drawing1.xml')).toBeTruthy()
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
      const target = String(_url)
      const execCmd = (args: string[]): unknown => {
        const [cmd, key, val] = args
        if (cmd === 'GET') return kv.get(key) ?? null
        if (cmd === 'MGET') return args.slice(1).map((k) => kv.get(k) ?? null)
        if (cmd === 'SET') {
          kv.set(key, val)
          return 'OK'
        }
        if (cmd === 'DEL') {
          kv.delete(key)
          return 1
        }
        if (cmd === 'SADD') {
          const s = sets.get(key) ?? new Set<string>()
          s.add(val)
          sets.set(key, s)
          return 1
        }
        if (cmd === 'SREM') {
          sets.get(key)?.delete(val)
          return 1
        }
        if (cmd === 'SMEMBERS') {
          return Array.from(sets.get(key) ?? [])
        }
        return null
      }
      const parsedBody = JSON.parse(String(init?.body ?? '[]')) as unknown
      if (target.endsWith('/pipeline') && Array.isArray(parsedBody)) {
        return new Response(
          JSON.stringify(parsedBody.map((c) => ({ result: execCmd(c as string[]) }))),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      const result = execCmd(parsedBody as string[])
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

  it('handles OneDrive sheetLink and fileDeleted callbacks with HMAC verification, :f: rejection, and echo suppression', async () => {
    expect(
      isValidSheetFileUrl('https://acloudasia-my.sharepoint.com/:f:/r/personal/user/Documents/MSS-Reports'),
    ).toBe('')
    expect(
      isValidSheetFileUrl('https://acloudasia-my.sharepoint.com/:x:/r/personal/user/Documents/MSS-Reports/MSS-Report_Frontier-Wealth_2026-12.xlsx'),
    ).toContain('/:x:/')

    const kv = new Map<string, string>()
    const sets = new Map<string, Set<string>>()
    const origUrl = process.env.UPSTASH_REDIS_REST_URL
    const origToken = process.env.UPSTASH_REDIS_REST_TOKEN
    const origWebhook = process.env.TEAMS_WEBHOOK_URL
    const origFetch = globalThis.fetch
    const webhookCalls: Array<Record<string, unknown>> = []

    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-redis.local'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token'
    process.env.TEAMS_WEBHOOK_URL = 'https://mock-teams-webhook.local/trigger'
    globalThis.fetch = vi.fn(async (url, init) => {
      const target = String(url)
      if (target.startsWith('https://mock-teams-webhook.local')) {
        webhookCalls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
        return new Response('accepted', { status: 202 })
      }
      const execCmd = (args: string[]): unknown => {
        const [cmd, key, val] = args
        if (cmd === 'GET') return kv.get(key) ?? null
        if (cmd === 'MGET') return args.slice(1).map((k) => kv.get(k) ?? null)
        if (cmd === 'SET') {
          kv.set(key, val)
          return 'OK'
        }
        if (cmd === 'DEL') {
          kv.delete(key)
          return 1
        }
        if (cmd === 'SADD') {
          const s = sets.get(key) ?? new Set<string>()
          s.add(val)
          sets.set(key, s)
          return 1
        }
        if (cmd === 'SREM') {
          sets.get(key)?.delete(val)
          return 1
        }
        if (cmd === 'SMEMBERS') {
          return Array.from(sets.get(key) ?? [])
        }
        return null
      }
      const parsedBody = JSON.parse(String(init?.body ?? '[]')) as unknown
      if (target.endsWith('/pipeline') && Array.isArray(parsedBody)) {
        return new Response(
          JSON.stringify(parsedBody.map((c) => ({ result: execCmd(c as string[]) }))),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      const result = execCmd(parsedBody as string[])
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
        id: 'rep-cb-1',
        clientName: 'Frontier Wealth',
        reportPeriod: '2026-12',
        title: 'Monthly MSS Report',
        records: [],
        updatedAt: '2026-12-22T01:00:00Z',
      }
      const created = await invokeHandler(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'create', reportId: report.id, report },
      })
      expect(created.statusCode).toBe(200)
      const token = String(created.data.token)
      const sheetCbUrl = new URL(await buildSheetLinkCallbackUrl('https://app.example.com', report.id))

      // Invalid signature rejected
      const badSig = await invokeHandler(oneDriveCallbackHandler, {
        method: 'GET',
        url: `/api/share/onedrive-callback?event=sheetLink&reportId=${report.id}&sig=bad&webUrl=${encodeURIComponent('https://example.sharepoint.com/:x:/s/file.xlsx')}`,
      })
      expect(badSig.statusCode).toBe(403)

      // Folder :f: link rejected
      const folderReject = await invokeHandler(oneDriveCallbackHandler, {
        method: 'GET',
        url: `${sheetCbUrl.pathname}${sheetCbUrl.search}&webUrl=${encodeURIComponent('https://example.sharepoint.com/:f:/s/MSS-Reports')}`,
      })
      expect(folderReject.statusCode).toBe(400)

      // Valid :x: Excel file link accepted and attached to report
      const fileUrl = 'https://example.sharepoint.com/:x:/s/MSS-Report_Frontier-Wealth_2026-12.xlsx'
      const sheetOk = await invokeHandler(oneDriveCallbackHandler, {
        method: 'GET',
        url: `${sheetCbUrl.pathname}${sheetCbUrl.search}&webUrl=${encodeURIComponent(fileUrl)}`,
      })
      expect(sheetOk.statusCode).toBe(200)

      const fetched = await invokeHandler(shareIndexHandler, {
        method: 'GET',
        url: `/api/share?token=${encodeURIComponent(token)}`,
      })
      expect((fetched.data.report as { sheetViewUrl?: string }).sheetViewUrl).toBe(fileUrl)

      // App-initiated delete triggers delete webhook and suppresses OneDrive fileDeleted echo
      const report2 = { ...report, id: 'rep-cb-2', clientName: 'Echo Co' }
      await invokeHandler(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'saveReport', reportId: report2.id, report: report2, skipOneDriveFlow: true },
      })
      const delFromApp = await invokeHandler(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'deleteReport', reportId: report2.id },
      })
      expect(delFromApp.statusCode).toBe(200)
      expect(webhookCalls.some((c) => c.action === 'delete' && c.reportId === 'rep-cb-2')).toBe(true)

      const delCbUrl = new URL(await buildFileDeletedCallbackUrl('https://app.example.com'))
      const echoRes = await invokeHandler(oneDriveCallbackHandler, {
        method: 'GET',
        url: `${delCbUrl.pathname}${delCbUrl.search}&fileName=${encodeURIComponent('MSS-Report_Echo-Co.xlsx')}`,
      })
      expect(echoRes.statusCode).toBe(200)
      expect(echoRes.data.ignored).toBe('app_initiated')

      // External OneDrive delete removes rep-cb-1, revokes its token, and records tombstone
      const extDel = await invokeHandler(oneDriveCallbackHandler, {
        method: 'GET',
        url: `${delCbUrl.pathname}${delCbUrl.search}&fileName=${encodeURIComponent('MSS-Report_Frontier-Wealth.xlsx')}`,
      })
      expect(extDel.statusCode).toBe(200)
      expect(extDel.data.deletedReportIds).toEqual(['rep-cb-1'])

      const revokedGet = await invokeHandler(shareIndexHandler, {
        method: 'GET',
        url: `/api/share?token=${encodeURIComponent(token)}`,
      })
      expect(revokedGet.statusCode).toBe(403)

      const listed = await invokeHandler(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'listMyReports' },
      })
      expect(listed.data.deletedReportIds).toContain('rep-cb-1')

      // ensureSheet on both manage and share endpoints restores .xlsx, and renaming cleans up old file
      const report3 = { ...report, id: 'rep-cb-3', clientName: 'Alpha Co' }
      const c3 = await invokeHandler(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'create', reportId: report3.id, report: report3 },
      })
      const token3 = String(c3.data.token)
      webhookCalls.length = 0

      const ensureOwner = await invokeHandler(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'ensureSheet', reportId: report3.id, report: report3 },
      })
      expect(ensureOwner.statusCode).toBe(200)
      expect(ensureOwner.data.synced).toBe(true)
      expect(
        webhookCalls.some(
          (c) => c.action === 'upsert' && c.fileName === 'MSS-Report_Alpha-Co.xlsx',
        ),
      ).toBe(true)

      webhookCalls.length = 0
      const ensureShared = await invokeHandler(shareIndexHandler, {
        method: 'POST',
        url: `/api/share?token=${encodeURIComponent(token3)}`,
        body: { action: 'ensureSheet' },
      })
      expect(ensureShared.statusCode).toBe(200)
      expect(ensureShared.data.synced).toBe(true)
      expect(
        webhookCalls.some(
          (c) => c.action === 'upsert' && c.fileName === 'MSS-Report_Alpha-Co.xlsx',
        ),
      ).toBe(true)

      // Renaming clientName uploads new filename and deletes old filename in OneDrive
      webhookCalls.length = 0
      const renamed = await invokeHandler(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: {
          action: 'saveReport',
          reportId: report3.id,
          report: { ...report3, clientName: 'Beta Co' },
        },
      })
      expect(renamed.statusCode).toBe(200)
      await new Promise((r) => setTimeout(r, 20))
      expect(
        webhookCalls.some(
          (c) => c.action === 'upsert' && c.fileName === 'MSS-Report_Beta-Co.xlsx',
        ),
      ).toBe(true)
      expect(
        webhookCalls.some(
          (c) => c.action === 'delete' && c.fileName === 'MSS-Report_Alpha-Co.xlsx',
        ),
      ).toBe(true)
    } finally {
      if (origUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL
      else process.env.UPSTASH_REDIS_REST_URL = origUrl
      if (origToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN
      else process.env.UPSTASH_REDIS_REST_TOKEN = origToken
      if (origWebhook === undefined) delete process.env.TEAMS_WEBHOOK_URL
      else process.env.TEAMS_WEBHOOK_URL = origWebhook
      globalThis.fetch = origFetch
    }
  })

  it('detects Vercel Marketplace KV_REST_API_* and custom-prefixed Redis env vars', () => {
    const keys = [
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
      'KV_REST_API_URL',
      'KV_REST_API_TOKEN',
      'CUSTOM_KV_REST_API_URL',
      'CUSTOM_KV_REST_API_TOKEN',
    ]
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
    try {
      for (const k of keys) delete process.env[k]
      expect(isRedisConfigured()).toBe(false)
      process.env.KV_REST_API_URL = 'https://kv.example.upstash.io'
      process.env.KV_REST_API_TOKEN = 'tok'
      expect(isRedisConfigured()).toBe(true)
      delete process.env.KV_REST_API_URL
      delete process.env.KV_REST_API_TOKEN
      process.env.CUSTOM_KV_REST_API_URL = 'https://custom.upstash.io'
      process.env.CUSTOM_KV_REST_API_TOKEN = 'tok2'
      expect(isRedisConfigured()).toBe(true)
      process.env.CUSTOM_KV_REST_API_URL = 'redis://not-rest'
      expect(isRedisConfigured()).toBe(false)
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
    }
  })

  it('never crashes on Vercel without Redis (uses /tmp fallback) and returns JSON 500 on storage errors', async () => {
    const invoke = async (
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
        socket: { remoteAddress: '127.0.0.9' },
      } as unknown as IncomingMessage
      const res = {
        writableEnded: false,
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

    const envKeys = ['VERCEL', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'TEAMS_WEBHOOK_URL']
    const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]))
    const origFetch = globalThis.fetch
    try {
      process.env.VERCEL = '1'
      delete process.env.UPSTASH_REDIS_REST_URL
      delete process.env.UPSTASH_REDIS_REST_TOKEN
      delete process.env.TEAMS_WEBHOOK_URL
      resetLocalFallbackForTest()
      const creatorKey = 'ck_vercelfallback1234567890ab'
      const report = {
        id: 'rep-vercel-tmp',
        clientName: 'Tmp Co',
        reportPeriod: '2026-12',
        title: 'Tmp',
        records: [],
        updatedAt: '2026-12-22T00:00:00Z',
      }
      const saved1 = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'saveReport', reportId: report.id, report, skipOneDriveFlow: true },
      })
      expect(saved1.statusCode).toBe(200)
      const listed = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'listMyReports' },
      })
      expect(listed.data.redisConfigured).toBe(false)
      const del = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'deleteReport', reportId: report.id },
      })
      expect(del.statusCode).toBe(200)

      // Redis outage -> structured JSON 500 instead of an unhandled crash
      process.env.UPSTASH_REDIS_REST_URL = 'https://broken-redis.local'
      process.env.UPSTASH_REDIS_REST_TOKEN = 'x'
      globalThis.fetch = vi.fn(async () => new Response('boom', { status: 500 })) as typeof fetch
      const m = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'saveReport', reportId: report.id, report, skipOneDriveFlow: true },
      })
      expect(m.statusCode).toBe(500)
      expect(String(m.data.error)).toContain('Redis')
      const s = await invoke(shareIndexHandler, { method: 'GET', url: '/api/share?token=tk_x' })
      expect(s.statusCode).toBe(500)
      const c = await invoke(oneDriveCallbackHandler, {
        method: 'GET',
        url: '/api/share/onedrive-callback?event=fileDeleted&sig=abc&fileName=a.xlsx',
      })
      expect([403, 500]).toContain(c.statusCode)
    } finally {
      for (const k of envKeys) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
      globalThis.fetch = origFetch
      resetLocalFallbackForTest()
    }
  })

  it('enforces OWNER_SECRET auth, lockout, cross-origin CSRF checks, and guest OneDrive filename pinning', async () => {
    const kv = new Map<string, string>()
    const sets = new Map<string, Set<string>>()
    const webhookCalls: Array<Record<string, unknown>> = []
    const envKeys = [
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
      'TEAMS_WEBHOOK_URL',
      'OWNER_SECRET',
    ]
    const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]))
    const origFetch = globalThis.fetch

    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-redis.local'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token'
    process.env.TEAMS_WEBHOOK_URL = 'https://mock-teams-webhook.local/trigger'
    process.env.OWNER_SECRET = 'SuperStrongOwnerPass!2026'

    globalThis.fetch = vi.fn(async (url, init) => {
      const target = String(url)
      if (target.startsWith('https://mock-teams-webhook.local')) {
        webhookCalls.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
        return new Response('accepted', { status: 202 })
      }
      const execCmd = (args: string[]): unknown => {
        const [cmd, key, val] = args
        if (cmd === 'GET') return kv.get(key) ?? null
        if (cmd === 'MGET') return args.slice(1).map((k) => kv.get(k) ?? null)
        if (cmd === 'SET') {
          kv.set(key, val)
          return 'OK'
        }
        if (cmd === 'DEL') {
          kv.delete(key)
          return 1
        }
        if (cmd === 'SADD') {
          const s = sets.get(key) ?? new Set<string>()
          s.add(val)
          sets.set(key, s)
          return 1
        }
        if (cmd === 'SREM') {
          sets.get(key)?.delete(val)
          return 1
        }
        if (cmd === 'SMEMBERS') {
          return Array.from(sets.get(key) ?? [])
        }
        return null
      }
      const parsedBody = JSON.parse(String(init?.body ?? '[]')) as unknown
      if (target.endsWith('/pipeline') && Array.isArray(parsedBody)) {
        return new Response(
          JSON.stringify(parsedBody.map((c) => ({ result: execCmd(c as string[]) }))),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ result: execCmd(parsedBody as string[]) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const invoke = async (
      handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
      reqInput: {
        method: string
        url: string
        ip?: string
        headers?: Record<string, string>
        body?: unknown
      },
    ) => {
      let statusCode = 200
      let rawBody = ''
      const resHeaders = new Map<string, string | string[]>()
      const req = {
        method: reqInput.method,
        url: reqInput.url,
        headers: { host: 'app.example.com', ...(reqInput.headers ?? {}) },
        body: reqInput.body,
        socket: { remoteAddress: reqInput.ip ?? '10.0.0.5' },
      } as unknown as IncomingMessage
      const res = {
        writableEnded: false,
        get statusCode() {
          return statusCode
        },
        set statusCode(code: number) {
          statusCode = code
        },
        getHeader(name: string) {
          return resHeaders.get(name.toLowerCase())
        },
        setHeader(name: string, value: string | string[]) {
          resHeaders.set(name.toLowerCase(), value)
        },
        end(chunk?: string) {
          rawBody += chunk ?? ''
        },
      } as unknown as ServerResponse
      await handler(req, res)
      return {
        statusCode,
        data: JSON.parse(rawBody || '{}') as Record<string, unknown>,
        setCookies: ([] as string[]).concat(
          (resHeaders.get('set-cookie') as string | string[] | undefined) ?? [],
        ),
      }
    }

    try {
      resetRateLimitersForTest()
      const creatorKey = 'ck_secureowner1234567890abcd'
      const report = {
        id: 'rep-sec-1',
        clientName: 'Frontier Wealth',
        reportPeriod: '2026-12',
        title: 'Monthly MSS Report',
        records: [],
        updatedAt: '2026-12-22T01:00:00Z',
      }

      // 1. Cross-site Origin is rejected with 403
      const csrf = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { origin: 'https://evil.example.net' },
        body: { action: 'listMyReports' },
      })
      expect(csrf.statusCode).toBe(403)

      // 2. Unauthenticated owner actions return 401 and never trigger OneDrive webhook
      const unauth = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        headers: { 'x-creator-key': creatorKey },
        body: { action: 'saveReport', reportId: report.id, report },
      })
      expect(unauth.statusCode).toBe(401)
      expect(unauth.data.requiresOwnerAuth).toBe(true)
      expect(webhookCalls).toHaveLength(0)

      // 3. Brute-force lockout on ownerLogin (5 failures -> 429)
      for (let i = 0; i < 4; i++) {
        const fail = await invoke(shareManageHandler, {
          method: 'POST',
          url: '/api/share/manage',
          ip: '10.0.0.99',
          body: { action: 'ownerLogin', passphrase: 'wrong' },
        })
        expect(fail.statusCode).toBe(401)
      }
      const locked = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        ip: '10.0.0.99',
        body: { action: 'ownerLogin', passphrase: 'wrong' },
      })
      expect(locked.statusCode).toBe(429)

      // 4. Valid ownerLogin sets HttpOnly; SameSite=Strict cookie
      const loginOk = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        ip: '10.0.0.10',
        body: { action: 'ownerLogin', passphrase: process.env.OWNER_SECRET },
      })
      expect(loginOk.statusCode).toBe(200)
      const ownerCookie = loginOk.setCookies.find((c) => c.startsWith('mss_owner_auth='))
      expect(ownerCookie).toBeTruthy()
      expect(ownerCookie).toContain('HttpOnly')
      expect(ownerCookie).toContain('SameSite=Strict')
      const cookieHeader = ownerCookie!.split(';')[0]

      // 5. Authenticated owner can create report and share link
      const created = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        ip: '10.0.0.10',
        headers: { cookie: cookieHeader, 'x-creator-key': creatorKey },
        body: { action: 'create', reportId: report.id, report },
      })
      expect(created.statusCode).toBe(200)
      const token = String(created.data.token)
      webhookCalls.length = 0

      // 6. Guest PUT cannot tamper with clientName or OneDrive fileName
      const guestPut = await invoke(shareIndexHandler, {
        method: 'PUT',
        url: `/api/share?token=${encodeURIComponent(token)}`,
        ip: '10.0.0.20',
        headers: { origin: 'https://app.example.com' },
        body: {
          expectedVersion: created.data.version,
          fileName: '../../evil.xlsx',
          report: {
            ...report,
            clientName: 'Tampered Client',
            title: 'Tampered Title',
          },
        },
      })
      expect(guestPut.statusCode).toBe(200)
      expect((guestPut.data.report as { clientName: string }).clientName).toBe('Frontier Wealth')
      expect((guestPut.data.report as { title: string }).title).toBe('Monthly MSS Report')
      expect(webhookCalls).toHaveLength(1)
      expect(webhookCalls[0].fileName).toBe('MSS-Report_Frontier-Wealth.xlsx')

      // 7. Create independent view-only link with its own passcode without affecting edit link
      const viewCreated = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        ip: '10.0.0.10',
        headers: { cookie: cookieHeader, 'x-creator-key': creatorKey },
        body: { action: 'createView', reportId: report.id, report, passcode: 'ViewPass-9999' },
      })
      expect(viewCreated.statusCode).toBe(200)
      expect(viewCreated.data.active).toBe(true)
      expect(viewCreated.data.token).toBe(token)
      expect(viewCreated.data.viewActive).toBe(true)
      expect(viewCreated.data.viewHasPasscode).toBe(true)
      const viewToken = String(viewCreated.data.viewToken)
      expect(viewToken).toMatch(/^tkv_/)
      expect(viewToken).not.toBe(token)

      // View-only GET requires its passcode (401), unlocks via POST (200, accessMode: 'view')
      const viewUnauth = await invoke(shareIndexHandler, {
        method: 'GET',
        url: `/api/share?token=${encodeURIComponent(viewToken)}`,
        ip: '10.0.0.30',
      })
      expect(viewUnauth.statusCode).toBe(401)

      const viewUnlock = await invoke(shareIndexHandler, {
        method: 'POST',
        url: `/api/share?token=${encodeURIComponent(viewToken)}`,
        ip: '10.0.0.30',
        headers: { origin: 'https://app.example.com' },
        body: { passcode: 'ViewPass-9999' },
      })
      expect(viewUnlock.statusCode).toBe(200)
      expect(viewUnlock.data.accessMode).toBe('view')
      const viewCookie = viewUnlock.setCookies.find((c) => c.startsWith('mss_share_auth='))!.split(';')[0]

      const viewGet = await invoke(shareIndexHandler, {
        method: 'GET',
        url: `/api/share?token=${encodeURIComponent(viewToken)}`,
        ip: '10.0.0.30',
        headers: { cookie: viewCookie },
      })
      expect(viewGet.statusCode).toBe(200)
      expect(viewGet.data.accessMode).toBe('view')

      // View-only PUT is rejected with 403 even with valid passcode cookie and never triggers webhook
      webhookCalls.length = 0
      const viewPut = await invoke(shareIndexHandler, {
        method: 'PUT',
        url: `/api/share?token=${encodeURIComponent(viewToken)}`,
        ip: '10.0.0.30',
        headers: { origin: 'https://app.example.com', cookie: viewCookie },
        body: { expectedVersion: viewGet.data.version, report },
      })
      expect(viewPut.statusCode).toBe(403)
      expect(webhookCalls).toHaveLength(0)

      // Removing view-only passcode works independently and leaves edit link untouched
      const viewPinRemoved = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        ip: '10.0.0.10',
        headers: { cookie: cookieHeader, 'x-creator-key': creatorKey },
        body: { action: 'setViewPasscode', reportId: report.id, passcode: '' },
      })
      expect(viewPinRemoved.statusCode).toBe(200)
      expect(viewPinRemoved.data.viewHasPasscode).toBe(false)
      expect(viewPinRemoved.data.active).toBe(true)
      expect(viewPinRemoved.data.token).toBe(token)

      // Revoking view-only link keeps edit link 100% active
      const viewRevoked = await invoke(shareManageHandler, {
        method: 'POST',
        url: '/api/share/manage',
        ip: '10.0.0.10',
        headers: { cookie: cookieHeader, 'x-creator-key': creatorKey },
        body: { action: 'revokeView', reportId: report.id },
      })
      expect(viewRevoked.statusCode).toBe(200)
      expect(viewRevoked.data.viewActive).toBe(false)
      expect(viewRevoked.data.active).toBe(true)
      expect(viewRevoked.data.token).toBe(token)

      const revokedViewGet = await invoke(shareIndexHandler, {
        method: 'GET',
        url: `/api/share?token=${encodeURIComponent(viewToken)}`,
        ip: '10.0.0.30',
      })
      expect(revokedViewGet.statusCode).toBe(403)

      const editStillWorks = await invoke(shareIndexHandler, {
        method: 'GET',
        url: `/api/share?token=${encodeURIComponent(token)}`,
        ip: '10.0.0.20',
      })
      expect(editStillWorks.statusCode).toBe(200)
      expect(editStillWorks.data.accessMode).toBe('edit')
    } finally {
      for (const k of envKeys) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
      globalThis.fetch = origFetch
      resetRateLimitersForTest()
    }
  })
})

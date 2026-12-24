import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { promises as fs, readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import * as XLSXNamespace from 'xlsx'
import { buildAnalyticsSheetData, injectNativeChartsIntoXlsx } from './excelAnalytics.js'

// xlsx is CommonJS; normalize namespace vs default export across Node ESM and bundlers
const XLSX = (
  (XLSXNamespace as unknown as { utils?: unknown }).utils
    ? XLSXNamespace
    : (XLSXNamespace as unknown as { default: typeof XLSXNamespace }).default
) as typeof XLSXNamespace

export interface SharedSupportRecord {
  id: string
  serviceType?: string
  category: string
  subCategory?: string
  taskDescription: string
  itemApplication: string
  engineer: string
  minutes: number
  remainderSeconds?: number
  previousMinutes?: number
  previousRemainderSeconds?: number
  ticketNo: string
  ticketUrl?: string
  ticketCreatedAt?: string
  timerStartedAt: number | null
  createdAt: string
  updatedAt: string
}

export interface SharedReportPayload {
  id: string
  clientName: string
  reportPeriod: string
  title: string
  records: SharedSupportRecord[] | unknown[]
  updatedAt: string
  sheetViewUrl?: string
}

export interface ShareRecord {
  reportId: string
  token: string
  revoked: boolean
  viewToken?: string
  viewRevoked?: boolean
  version: number
  report: SharedReportPayload
  updatedAt: string
  passcodeHash?: string
  sessionSecret: string
  viewPasscodeHash?: string
  viewSessionSecret?: string
  creatorHash?: string
  jiraOwnerHash?: string
  defaultSheetViewUrl?: string
  lastSyncedFileName?: string
}

interface PasscodeAttemptRecord {
  failures: number
  lockedUntil: number
}

interface LocalStoreFile {
  reports: Record<string, ShareRecord>
  tokens: Record<string, string>
  ownerReports?: Record<string, string[]>
  deletedOwnerReports?: Record<string, string[]>
  suppressedDeletes?: Record<string, number>
  passcodeAttempts?: Record<string, PasscodeAttemptRecord>
  defaultSheetViewUrls?: Record<string, string>
  localDefaultSheetViewUrl?: string
  localTeamsWebhookUrl?: string
  localFolderPath?: string
}

// Vercel's /var/task is read-only; fall back to /tmp (and finally memory) so writes never crash
const PROJECT_STORE_PATH = path.resolve(process.cwd(), '.mss-local-share.json')
const FALLBACK_TMP_STORE_PATH = path.join(os.tmpdir(), '.mss-local-share.json')
let hasSwitchedToTmpFallback = false
let memoryFallbackStore: LocalStoreFile | null = null

function getLocalStorePath(): string {
  if (process.env.VERCEL || hasSwitchedToTmpFallback) return FALLBACK_TMP_STORE_PATH
  return PROJECT_STORE_PATH
}

export function resetLocalFallbackForTest(): void {
  hasSwitchedToTmpFallback = false
  memoryFallbackStore = null
}
export const SHARE_AUTH_COOKIE = 'mss_share_auth'
export const OWNER_AUTH_COOKIE = 'mss_owner_auth'
export const CREATOR_COOKIE = 'mss_creator_key'
const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024
const CREATOR_KEY_PATTERN = /^ck_[A-Za-z0-9_-]{20,80}$/
const MAX_PASSCODE_ATTEMPTS = 5
const PASSCODE_LOCKOUT_MS = 5 * 60 * 1000
const RATE_LIMIT_WINDOW_MS = 60 * 1000
const RATE_LIMIT_MAX_REQUESTS = 60

// Lightweight in-memory rate limit bucket per client IP to protect Redis quota from bursts
const ipRateBuckets = new Map<string, { count: number; resetAt: number }>()

export function resetRateLimitersForTest(): void {
  ipRateBuckets.clear()
}

export function getClientIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for']
  const raw = Array.isArray(xff) ? xff[0] : xff
  if (raw && raw.trim()) {
    return raw.split(',')[0].trim()
  }
  return req.socket?.remoteAddress || 'unknown'
}

export function checkIpRateLimit(
  req: IncomingMessage,
  nowMs: number = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  const ip = getClientIp(req)
  const existing = ipRateBuckets.get(ip)
  if (!existing || nowMs >= existing.resetAt) {
    ipRateBuckets.set(ip, { count: 1, resetAt: nowMs + RATE_LIMIT_WINDOW_MS })
    return { allowed: true, retryAfterSeconds: 0 }
  }
  existing.count += 1
  if (existing.count > RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000))
    return { allowed: false, retryAfterSeconds }
  }
  return { allowed: true, retryAfterSeconds: 0 }
}

// Accepts UPSTASH_REDIS_REST_*, Vercel Marketplace KV_REST_API_*, and custom-prefixed variants
function getUpstashConfig(): { url: string; token: string } | null {
  const pick = (urlRaw?: string, tokenRaw?: string) => {
    const url = urlRaw?.trim()
    const token = tokenRaw?.trim()
    if (url && token && /^https:\/\//i.test(url)) {
      return { url: url.replace(/\/+$/, ''), token }
    }
    return null
  }
  const direct =
    pick(process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN) ||
    pick(process.env.KV_REST_API_URL, process.env.KV_REST_API_TOKEN)
  if (direct) return direct
  for (const key of Object.keys(process.env)) {
    const m = key.match(/^(.+)_(REDIS_REST|KV_REST_API|REST_API)_URL$/)
    if (!m) continue
    const found = pick(process.env[key], process.env[`${m[1]}_${m[2]}_TOKEN`])
    if (found) return found
  }
  return null
}

export function isRedisConfigured(): boolean {
  return getUpstashConfig() !== null
}

async function upstashCommand(args: Array<string | number>): Promise<unknown> {
  const cfg = getUpstashConfig()
  if (!cfg) throw new Error('Upstash Redis not configured.')
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Redis error HTTP ${res.status}: ${text.slice(0, 120)}`)
  }
  const data = (await res.json()) as { result?: unknown }
  return data.result ?? null
}

async function upstashPipeline(commands: Array<Array<string | number>>): Promise<unknown[]> {
  if (commands.length === 0) return []
  const cfg = getUpstashConfig()
  if (!cfg) throw new Error('Upstash Redis not configured.')
  const res = await fetch(`${cfg.url}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Redis pipeline error HTTP ${res.status}: ${text.slice(0, 120)}`)
  }
  const data = (await res.json()) as Array<{ result?: unknown }>
  return Array.isArray(data) ? data.map((entry) => entry?.result ?? null) : []
}

async function readLocalStore(): Promise<LocalStoreFile> {
  try {
    let raw: string
    try {
      raw = await fs.readFile(getLocalStorePath(), 'utf8')
    } catch (readErr) {
      if (!memoryFallbackStore) throw readErr
      raw = JSON.stringify(memoryFallbackStore)
    }
    const parsed = JSON.parse(raw) as Partial<LocalStoreFile>
    const reports = parsed.reports ?? {}
    for (const rec of Object.values(reports)) {
      if (rec && rec.report && rec.report.sheetViewUrl) {
        const cleanUrl = isValidSheetFileUrl(rec.report.sheetViewUrl)
        rec.report.sheetViewUrl = cleanUrl || undefined
      }
    }
    return {
      reports,
      tokens: parsed.tokens ?? {},
      ownerReports: parsed.ownerReports ?? {},
      deletedOwnerReports: parsed.deletedOwnerReports ?? {},
      suppressedDeletes: parsed.suppressedDeletes ?? {},
      passcodeAttempts: parsed.passcodeAttempts ?? {},
      defaultSheetViewUrls: parsed.defaultSheetViewUrls ?? {},
      localDefaultSheetViewUrl: parsed.localDefaultSheetViewUrl,
      localTeamsWebhookUrl: parsed.localTeamsWebhookUrl,
      localFolderPath: parsed.localFolderPath,
    }
  } catch {
    return {
      reports: {},
      tokens: {},
      ownerReports: {},
      deletedOwnerReports: {},
      suppressedDeletes: {},
      passcodeAttempts: {},
    }
  }
}

async function writeLocalStore(store: LocalStoreFile): Promise<void> {
  const serialized = JSON.stringify(store, null, 2)
  memoryFallbackStore = JSON.parse(serialized) as LocalStoreFile
  try {
    await fs.writeFile(getLocalStorePath(), serialized, 'utf8')
  } catch {
    hasSwitchedToTmpFallback = true
    try {
      await fs.writeFile(FALLBACK_TMP_STORE_PATH, serialized, 'utf8')
    } catch {
      // Keep the in-memory copy; never crash the request on storage write failure
    }
  }
}

export function generateShareToken(): string {
  return `tk_${randomBytes(18).toString('base64url')}`
}

export function generateViewShareToken(): string {
  return `tkv_${randomBytes(18).toString('base64url')}`
}

export function generateSessionSecret(): string {
  return randomBytes(24).toString('base64url')
}

export function hashPasscode(passcode: string): string {
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(passcode, salt, 32).toString('hex')
  return `${salt}:${derived}`
}

export function verifyPasscode(passcode: string, storedHash: string): boolean {
  const parts = storedHash.split(':')
  if (parts.length !== 2) return false
  const [salt, expectedHex] = parts
  if (!salt || !expectedHex) return false
  try {
    const expectedBuf = Buffer.from(expectedHex, 'hex')
    const actualBuf = scryptSync(passcode, salt, 32)
    if (expectedBuf.length !== actualBuf.length) return false
    return timingSafeEqual(expectedBuf, actualBuf)
  } catch {
    return false
  }
}

export function signShareAuthCookie(record: ShareRecord, activeToken?: string): string {
  const isView = Boolean(activeToken && record.viewToken && activeToken === record.viewToken)
  const secret = isView
    ? record.viewSessionSecret || record.sessionSecret || record.viewToken || ''
    : record.sessionSecret || record.token || record.viewToken || ''
  const targetToken = activeToken || record.token
  return createHmac('sha256', secret).update(targetToken).digest('base64url')
}

export function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie
  if (!header) return {}
  const result: Record<string, string> = {}
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=')
    if (eqIdx <= 0) continue
    const key = part.slice(0, eqIdx).trim()
    const val = part.slice(eqIdx + 1).trim()
    if (key) {
      try {
        result[key] = decodeURIComponent(val)
      } catch {
        result[key] = val
      }
    }
  }
  return result
}

function parseAuthCookieEntries(raw: string | undefined): Array<{ token: string; sig: string }> {
  if (!raw) return []
  const entries: Array<{ token: string; sig: string }> = []
  for (const part of raw.split('~')) {
    const dotIdx = part.indexOf('.')
    if (dotIdx <= 0) continue
    const token = part.slice(0, dotIdx).trim()
    const sig = part.slice(dotIdx + 1).trim()
    if (token && sig) {
      entries.push({ token, sig })
    }
  }
  return entries
}

export function verifyShareAuthCookie(
  req: IncomingMessage,
  record: ShareRecord,
  activeToken?: string,
): boolean {
  const isView = Boolean(activeToken && record.viewToken && activeToken === record.viewToken)
  const activeHash = isView ? record.viewPasscodeHash : record.passcodeHash
  if (!activeHash) return true
  const cookies = parseCookies(req)
  const provided = cookies[SHARE_AUTH_COOKIE]
  if (!provided) return false

  const targetToken = activeToken || record.token
  let candidateSig = ''
  if (provided.includes('.')) {
    const entry = parseAuthCookieEntries(provided).find((e) => e.token === targetToken)
    if (!entry) return false
    candidateSig = entry.sig
  } else {
    // Backward-compatible single-signature format
    candidateSig = provided
  }

  const expected = signShareAuthCookie(record, targetToken)
  const a = Buffer.from(candidateSig, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

function isHttpsRequest(req: IncomingMessage): boolean {
  const proto = req.headers['x-forwarded-proto']
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true
  }
  return Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted)
}

function appendSetCookie(res: ServerResponse, cookieStr: string): void {
  const existing = typeof res.getHeader === 'function' ? res.getHeader('Set-Cookie') : undefined
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieStr])
    return
  }
  const list = Array.isArray(existing) ? existing.map(String) : [String(existing)]
  const name = cookieStr.slice(0, cookieStr.indexOf('=') + 1)
  const filtered = list.filter((entry) => !entry.startsWith(name))
  filtered.push(cookieStr)
  res.setHeader('Set-Cookie', filtered)
}

export function hashOwnerIdentifier(raw: string): string {
  return createHmac('sha256', 'mss-owner-index-v1').update(raw).digest('hex')
}

export interface CreatorIdentity {
  creatorKey: string
  creatorHash: string
  jiraOwnerHash?: string
}

export function resolveCreatorIdentity(
  req: IncomingMessage,
  res: ServerResponse,
  jiraIdentity?: string,
): CreatorIdentity {
  const rawHeader = req.headers['x-creator-key']
  const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader
  const cookies = parseCookies(req)
  const cookieVal = cookies[CREATOR_COOKIE]

  let creatorKey = ''
  if (typeof headerVal === 'string' && CREATOR_KEY_PATTERN.test(headerVal.trim())) {
    creatorKey = headerVal.trim()
  } else if (typeof cookieVal === 'string' && CREATOR_KEY_PATTERN.test(cookieVal.trim())) {
    creatorKey = cookieVal.trim()
  } else {
    creatorKey = `ck_${randomBytes(24).toString('base64url')}`
  }

  const parts = [
    `${CREATOR_COOKIE}=${encodeURIComponent(creatorKey)}`,
    'Path=/api/share',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=315360000',
  ]
  if (isHttpsRequest(req)) {
    parts.push('Secure')
  }
  appendSetCookie(res, parts.join('; '))

  const trimmedJira = typeof jiraIdentity === 'string' ? jiraIdentity.trim().toLowerCase() : ''
  const jiraOwnerHash = trimmedJira ? hashOwnerIdentifier(`jira:${trimmedJira}`) : undefined

  return {
    creatorKey,
    creatorHash: hashOwnerIdentifier(creatorKey),
    jiraOwnerHash,
  }
}

export function readCreatorHashOnly(req: IncomingMessage): string | null {
  const rawHeader = req.headers['x-creator-key']
  const headerVal = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader
  const cookies = parseCookies(req)
  const cookieVal = cookies[CREATOR_COOKIE]
  if (typeof headerVal === 'string' && CREATOR_KEY_PATTERN.test(headerVal.trim())) {
    return hashOwnerIdentifier(headerVal.trim())
  }
  if (typeof cookieVal === 'string' && CREATOR_KEY_PATTERN.test(cookieVal.trim())) {
    return hashOwnerIdentifier(cookieVal.trim())
  }
  return null
}

export function isCreatorOfRecord(
  record: ShareRecord,
  identity: { creatorHash: string; jiraOwnerHash?: string },
): boolean {
  if (!record.creatorHash && !record.jiraOwnerHash) {
    // Legacy record created before per-creator ownership; binds on next save
    return true
  }
  if (record.creatorHash && record.creatorHash === identity.creatorHash) {
    return true
  }
  if (identity.jiraOwnerHash && record.jiraOwnerHash && record.jiraOwnerHash === identity.jiraOwnerHash) {
    return true
  }
  return false
}

export function setShareAuthCookie(
  req: IncomingMessage,
  res: ServerResponse,
  record: ShareRecord,
  activeToken?: string,
): void {
  const targetToken = activeToken || record.token
  if (!targetToken) return
  const cookies = parseCookies(req)
  const existing = parseAuthCookieEntries(cookies[SHARE_AUTH_COOKIE]).filter(
    (entry) => entry.token !== targetToken,
  )
  existing.push({ token: targetToken, sig: signShareAuthCookie(record, targetToken) })
  const trimmed = existing.slice(-15)
  const cookieVal = trimmed.map((e) => `${e.token}.${e.sig}`).join('~')
  const parts = [
    `${SHARE_AUTH_COOKIE}=${encodeURIComponent(cookieVal)}`,
    'Path=/api/share',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=315360000',
  ]
  if (isHttpsRequest(req)) {
    parts.push('Secure')
  }
  appendSetCookie(res, parts.join('; '))
}

export function clearShareAuthCookie(req: IncomingMessage, res: ServerResponse): void {
  const parts = [
    `${SHARE_AUTH_COOKIE}=`,
    'Path=/api/share',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
  ]
  if (isHttpsRequest(req)) {
    parts.push('Secure')
  }
  appendSetCookie(res, parts.join('; '))
}

function attemptKey(token: string, ip: string): string {
  return `${token}:${ip}`
}

export async function getPasscodeLockStatus(
  token: string,
  ip: string,
  nowMs: number = Date.now(),
): Promise<{ locked: boolean; retryAfterSeconds: number; failures: number }> {
  const key = attemptKey(token, ip)
  let rec: PasscodeAttemptRecord | null = null

  if (getUpstashConfig()) {
    const raw = await upstashCommand(['GET', `mss:attempts:${key}`])
    if (typeof raw === 'string' && raw) {
      rec = JSON.parse(raw) as PasscodeAttemptRecord
    }
  } else {
    const local = await readLocalStore()
    rec = local.passcodeAttempts?.[key] ?? null
  }

  if (!rec) return { locked: false, retryAfterSeconds: 0, failures: 0 }
  if (rec.lockedUntil > nowMs) {
    return {
      locked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((rec.lockedUntil - nowMs) / 1000)),
      failures: rec.failures,
    }
  }
  return { locked: false, retryAfterSeconds: 0, failures: rec.failures }
}

export async function recordPasscodeFailure(
  token: string,
  ip: string,
  nowMs: number = Date.now(),
): Promise<{ locked: boolean; remainingAttempts: number; retryAfterSeconds: number }> {
  const key = attemptKey(token, ip)
  const current = await getPasscodeLockStatus(token, ip, nowMs)
  const nextFailures = current.failures >= MAX_PASSCODE_ATTEMPTS ? 1 : current.failures + 1
  const locked = nextFailures >= MAX_PASSCODE_ATTEMPTS
  const nextRecord: PasscodeAttemptRecord = {
    failures: nextFailures,
    lockedUntil: locked ? nowMs + PASSCODE_LOCKOUT_MS : 0,
  }

  if (getUpstashConfig()) {
    await upstashCommand(['SET', `mss:attempts:${key}`, JSON.stringify(nextRecord), 'EX', 600])
  } else {
    const local = await readLocalStore()
    local.passcodeAttempts = local.passcodeAttempts ?? {}
    local.passcodeAttempts[key] = nextRecord
    await writeLocalStore(local)
  }

  return {
    locked,
    remainingAttempts: Math.max(0, MAX_PASSCODE_ATTEMPTS - nextFailures),
    retryAfterSeconds: locked ? Math.ceil(PASSCODE_LOCKOUT_MS / 1000) : 0,
  }
}

export async function clearPasscodeFailures(token: string, ip: string): Promise<void> {
  const key = attemptKey(token, ip)
  if (getUpstashConfig()) {
    await upstashCommand(['DEL', `mss:attempts:${key}`])
    return
  }
  const local = await readLocalStore()
  if (local.passcodeAttempts && key in local.passcodeAttempts) {
    delete local.passcodeAttempts[key]
    await writeLocalStore(local)
  }
}

function sanitizeShareRecordUrls(record: ShareRecord): ShareRecord {
  if (record.report && record.report.sheetViewUrl) {
    const valid = isValidSheetFileUrl(record.report.sheetViewUrl)
    return {
      ...record,
      report: {
        ...record.report,
        sheetViewUrl: valid || undefined,
      },
    }
  }
  return record
}

export async function getShareRecordByReportId(reportId: string): Promise<ShareRecord | null> {
  if (getUpstashConfig()) {
    const raw = await upstashCommand(['GET', `mss:report:${reportId}`])
    if (typeof raw !== 'string' || !raw) return null
    return sanitizeShareRecordUrls(JSON.parse(raw) as ShareRecord)
  }
  const local = await readLocalStore()
  const rec = local.reports[reportId]
  return rec ? sanitizeShareRecordUrls(rec) : null
}

export async function resolveShareToken(
  token: string,
): Promise<{ record: ShareRecord; accessMode: 'edit' | 'view' } | null> {
  if (!token) return null
  let reportId: unknown = null
  let record: ShareRecord | null = null
  if (getUpstashConfig()) {
    reportId = await upstashCommand(['GET', `mss:token:${token}`])
    if (typeof reportId !== 'string' || !reportId) return null
    record = await getShareRecordByReportId(reportId)
  } else {
    const local = await readLocalStore()
    reportId = local.tokens[token]
    if (typeof reportId !== 'string' || !reportId) return null
    const raw = local.reports[reportId]
    record = raw ? sanitizeShareRecordUrls(raw) : null
  }
  if (!record) return null
  if (!record.revoked && record.token && record.token === token) {
    return { record, accessMode: 'edit' }
  }
  if (!record.viewRevoked && record.viewToken && record.viewToken === token) {
    return { record, accessMode: 'view' }
  }
  return null
}

export async function getShareRecordByToken(token: string): Promise<ShareRecord | null> {
  const resolved = await resolveShareToken(token)
  return resolved ? resolved.record : null
}

export async function saveShareRecord(
  record: ShareRecord,
  previousToken?: string,
  previousViewToken?: string,
): Promise<void> {
  const sanitized = sanitizeShareRecordUrls(record)
  if (getUpstashConfig()) {
    const cmds: Array<Array<string | number>> = []
    if (previousToken && previousToken !== sanitized.token) {
      cmds.push(['DEL', `mss:token:${previousToken}`])
    }
    if (previousViewToken && previousViewToken !== sanitized.viewToken) {
      cmds.push(['DEL', `mss:token:${previousViewToken}`])
    }
    cmds.push(['SET', `mss:report:${sanitized.reportId}`, JSON.stringify(sanitized)])
    cmds.push(['SADD', 'mss:all_reports', sanitized.reportId])
    if (!sanitized.revoked && sanitized.token) {
      cmds.push(['SET', `mss:token:${sanitized.token}`, sanitized.reportId])
    } else if (sanitized.token) {
      cmds.push(['DEL', `mss:token:${sanitized.token}`])
    }
    if (!sanitized.viewRevoked && sanitized.viewToken) {
      cmds.push(['SET', `mss:token:${sanitized.viewToken}`, sanitized.reportId])
    } else if (sanitized.viewToken) {
      cmds.push(['DEL', `mss:token:${sanitized.viewToken}`])
    }
    await upstashPipeline(cmds)
    return
  }

  const local = await readLocalStore()
  if (previousToken && previousToken !== sanitized.token) {
    delete local.tokens[previousToken]
  }
  if (previousViewToken && previousViewToken !== sanitized.viewToken) {
    delete local.tokens[previousViewToken]
  }
  local.reports[sanitized.reportId] = sanitized
  if (!sanitized.revoked && sanitized.token) {
    local.tokens[sanitized.token] = sanitized.reportId
  } else if (sanitized.token) {
    delete local.tokens[sanitized.token]
  }
  if (!sanitized.viewRevoked && sanitized.viewToken) {
    local.tokens[sanitized.viewToken] = sanitized.reportId
  } else if (sanitized.viewToken) {
    delete local.tokens[sanitized.viewToken]
  }
  await writeLocalStore(local)
}

export async function registerReportForCreator(
  reportId: string,
  creatorHash?: string,
  jiraOwnerHash?: string,
): Promise<void> {
  if (!reportId) return
  if (getUpstashConfig()) {
    const cmds: Array<Array<string | number>> = []
    if (creatorHash) {
      cmds.push(['SADD', `mss:owner:${creatorHash}`, reportId])
    }
    if (jiraOwnerHash) {
      cmds.push(['SADD', `mss:jiraowner:${jiraOwnerHash}`, reportId])
    }
    await upstashPipeline(cmds)
    return
  }

  const local = await readLocalStore()
  local.ownerReports = local.ownerReports ?? {}
  if (creatorHash) {
    const key = `c:${creatorHash}`
    const set = new Set(local.ownerReports[key] ?? [])
    set.add(reportId)
    local.ownerReports[key] = Array.from(set)
  }
  if (jiraOwnerHash) {
    const key = `j:${jiraOwnerHash}`
    const set = new Set(local.ownerReports[key] ?? [])
    set.add(reportId)
    local.ownerReports[key] = Array.from(set)
  }
  await writeLocalStore(local)
}

export async function unregisterReportForCreator(
  reportId: string,
  creatorHash?: string,
  jiraOwnerHash?: string,
): Promise<void> {
  if (!reportId) return
  if (getUpstashConfig()) {
    const cmds: Array<Array<string | number>> = []
    if (creatorHash) {
      cmds.push(['SREM', `mss:owner:${creatorHash}`, reportId])
    }
    if (jiraOwnerHash) {
      cmds.push(['SREM', `mss:jiraowner:${jiraOwnerHash}`, reportId])
    }
    await upstashPipeline(cmds)
    return
  }

  const local = await readLocalStore()
  if (!local.ownerReports) return
  if (creatorHash) {
    const key = `c:${creatorHash}`
    if (local.ownerReports[key]) {
      local.ownerReports[key] = local.ownerReports[key].filter((id) => id !== reportId)
    }
  }
  if (jiraOwnerHash) {
    const key = `j:${jiraOwnerHash}`
    if (local.ownerReports[key]) {
      local.ownerReports[key] = local.ownerReports[key].filter((id) => id !== reportId)
    }
  }
  await writeLocalStore(local)
}

export async function listReportsForCreator(
  identity: { creatorHash: string; jiraOwnerHash?: string },
): Promise<ShareRecord[]> {
  const reportIds = new Set<string>()
  if (getUpstashConfig()) {
    const memberCmds: Array<Array<string | number>> = [
      ['SMEMBERS', `mss:owner:${identity.creatorHash}`],
    ]
    if (identity.jiraOwnerHash) {
      memberCmds.push(['SMEMBERS', `mss:jiraowner:${identity.jiraOwnerHash}`])
    }
    const memberResults = await upstashPipeline(memberCmds)
    for (const list of memberResults) {
      if (Array.isArray(list)) {
        for (const id of list) {
          if (typeof id === 'string' && id) reportIds.add(id)
        }
      }
    }

    const ids = Array.from(reportIds)
    if (ids.length === 0) return []
    const keys = ids.map((id) => `mss:report:${id}`)
    const rawItems = await upstashCommand(['MGET', ...keys])
    const results: ShareRecord[] = []
    if (Array.isArray(rawItems)) {
      for (const raw of rawItems) {
        if (typeof raw !== 'string' || !raw) continue
        try {
          const rec = sanitizeShareRecordUrls(JSON.parse(raw) as ShareRecord)
          if (isCreatorOfRecord(rec, identity)) {
            results.push(rec)
          }
        } catch {
          // Ignore malformed entry
        }
      }
    }
    results.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
    return results
  }

  const local = await readLocalStore()
  const index = local.ownerReports ?? {}
  for (const id of index[`c:${identity.creatorHash}`] ?? []) {
    if (id) reportIds.add(id)
  }
  if (identity.jiraOwnerHash) {
    for (const id of index[`j:${identity.jiraOwnerHash}`] ?? []) {
      if (id) reportIds.add(id)
    }
  }
  // Include legacy unowned records in local dev so existing reports stay discoverable
  for (const rec of Object.values(local.reports)) {
    if (!rec.creatorHash && !rec.jiraOwnerHash) {
      reportIds.add(rec.reportId)
    }
  }

  const results: ShareRecord[] = []
  for (const id of reportIds) {
    const rec = local.reports[id] ? sanitizeShareRecordUrls(local.reports[id]) : null
    if (rec && isCreatorOfRecord(rec, identity)) {
      results.push(rec)
    }
  }
  results.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
  return results
}

export async function deleteShareRecord(reportId: string): Promise<void> {
  const existing = await getShareRecordByReportId(reportId)
  if (!existing) return
  if (getUpstashConfig()) {
    const cmds: Array<Array<string | number>> = []
    if (existing.token) {
      cmds.push(['DEL', `mss:token:${existing.token}`])
    }
    if (existing.viewToken) {
      cmds.push(['DEL', `mss:token:${existing.viewToken}`])
    }
    cmds.push(['DEL', `mss:report:${reportId}`])
    cmds.push(['SREM', 'mss:all_reports', reportId])
    if (existing.creatorHash) {
      cmds.push(['SREM', `mss:owner:${existing.creatorHash}`, reportId])
    }
    if (existing.jiraOwnerHash) {
      cmds.push(['SREM', `mss:jiraowner:${existing.jiraOwnerHash}`, reportId])
    }
    await upstashPipeline(cmds)
    return
  }

  const local = await readLocalStore()
  if (existing.token) {
    delete local.tokens[existing.token]
  }
  if (existing.viewToken) {
    delete local.tokens[existing.viewToken]
  }
  delete local.reports[reportId]
  await writeLocalStore(local)
  await unregisterReportForCreator(reportId, existing.creatorHash, existing.jiraOwnerHash)
}

export async function recordDeletedReportTombstone(
  reportId: string,
  creatorHash?: string,
  jiraOwnerHash?: string,
): Promise<void> {
  if (!reportId) return
  if (getUpstashConfig()) {
    if (creatorHash) {
      await upstashCommand(['SADD', `mss:deleted:${creatorHash}`, reportId])
    }
    if (jiraOwnerHash) {
      await upstashCommand(['SADD', `mss:jiradeleted:${jiraOwnerHash}`, reportId])
    }
    return
  }

  const local = await readLocalStore()
  local.deletedOwnerReports = local.deletedOwnerReports ?? {}
  if (creatorHash) {
    const key = `c:${creatorHash}`
    const set = new Set(local.deletedOwnerReports[key] ?? [])
    set.add(reportId)
    local.deletedOwnerReports[key] = Array.from(set)
  }
  if (jiraOwnerHash) {
    const key = `j:${jiraOwnerHash}`
    const set = new Set(local.deletedOwnerReports[key] ?? [])
    set.add(reportId)
    local.deletedOwnerReports[key] = Array.from(set)
  }
  await writeLocalStore(local)
}

export async function listDeletedReportsForCreator(
  identity: { creatorHash: string; jiraOwnerHash?: string },
): Promise<string[]> {
  const deleted = new Set<string>()
  if (getUpstashConfig()) {
    const byCreator = await upstashCommand(['SMEMBERS', `mss:deleted:${identity.creatorHash}`])
    if (Array.isArray(byCreator)) {
      for (const id of byCreator) {
        if (typeof id === 'string' && id) deleted.add(id)
      }
    }
    if (identity.jiraOwnerHash) {
      const byJira = await upstashCommand(['SMEMBERS', `mss:jiradeleted:${identity.jiraOwnerHash}`])
      if (Array.isArray(byJira)) {
        for (const id of byJira) {
          if (typeof id === 'string' && id) deleted.add(id)
        }
      }
    }
    return Array.from(deleted)
  }

  const local = await readLocalStore()
  const index = local.deletedOwnerReports ?? {}
  for (const id of index[`c:${identity.creatorHash}`] ?? []) {
    if (id) deleted.add(id)
  }
  if (identity.jiraOwnerHash) {
    for (const id of index[`j:${identity.jiraOwnerHash}`] ?? []) {
      if (id) deleted.add(id)
    }
  }
  return Array.from(deleted)
}

export async function listAllShareRecords(): Promise<ShareRecord[]> {
  if (getUpstashConfig()) {
    const ids = await upstashCommand(['SMEMBERS', 'mss:all_reports'])
    if (!Array.isArray(ids)) return []
    const results: ShareRecord[] = []
    for (const id of ids) {
      if (typeof id !== 'string' || !id) continue
      const rec = await getShareRecordByReportId(id)
      if (rec) results.push(rec)
    }
    return results
  }

  const local = await readLocalStore()
  return Object.values(local.reports).map(sanitizeShareRecordUrls)
}

export async function suppressFileDeleteEcho(
  fileName: string,
  ttlMs = 45_000,
): Promise<void> {
  const key = fileName.trim().toLowerCase()
  if (!key) return
  if (getUpstashConfig()) {
    const ttlSeconds = Math.max(1, Math.ceil(ttlMs / 1000))
    await upstashCommand(['SET', `mss:suppress_del:${key}`, '1', 'EX', ttlSeconds])
    return
  }

  const local = await readLocalStore()
  const now = Date.now()
  const map = local.suppressedDeletes ?? {}
  for (const [k, exp] of Object.entries(map)) {
    if (!exp || exp <= now) delete map[k]
  }
  map[key] = now + ttlMs
  local.suppressedDeletes = map
  await writeLocalStore(local)
}

export async function isFileDeleteEchoSuppressed(fileName: string): Promise<boolean> {
  const key = fileName.trim().toLowerCase()
  if (!key) return false
  if (getUpstashConfig()) {
    const val = await upstashCommand(['GET', `mss:suppress_del:${key}`])
    return val !== null && val !== undefined
  }

  const local = await readLocalStore()
  const exp = local.suppressedDeletes?.[key]
  return Boolean(exp && exp > Date.now())
}

export function isValidHttpsUrl(raw: string | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  return /^https:\/\/.+/i.test(trimmed) ? trimmed : ''
}

export function isFolderShareUrl(raw: string | undefined): boolean {
  return /\/:f:\//i.test(typeof raw === 'string' ? raw : '')
}

export function isValidSheetFileUrl(raw: string | undefined): string {
  const valid = isValidHttpsUrl(raw)
  if (!valid || isFolderShareUrl(valid)) return ''
  return valid
}

async function getCallbackHmacSecret(): Promise<string> {
  const webhook = await getServerTeamsWebhook()
  return (
    webhook?.url ||
    process.env.TEAMS_WEBHOOK_URL?.trim() ||
    'mss-local-callback-secret-v1'
  )
}

export async function signOneDriveCallback(purpose: string): Promise<string> {
  const secret = await getCallbackHmacSecret()
  return createHmac('sha256', secret).update(purpose).digest('hex').slice(0, 32)
}

export async function verifyOneDriveCallback(
  purpose: string,
  providedSig: string,
): Promise<boolean> {
  const candidate = (providedSig || '').trim()
  if (!candidate) return false
  const expected = await signOneDriveCallback(purpose)
  const a = Buffer.from(candidate, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export function resolvePublicAppOrigin(req?: IncomingMessage, clientOrigin?: string): string {
  const envOrigin = process.env.PUBLIC_APP_URL?.trim()
  if (envOrigin && /^https?:\/\/.+/i.test(envOrigin)) {
    return envOrigin.replace(/\/+$/, '')
  }

  if (req) {
    const rawProto = req.headers['x-forwarded-proto']
    const proto = (Array.isArray(rawProto) ? rawProto[0] : rawProto || '')
      .split(',')[0]
      .trim()
      .toLowerCase()
    const rawHost = req.headers['x-forwarded-host'] || req.headers.host
    const host = (Array.isArray(rawHost) ? rawHost[0] : rawHost || '')
      .split(',')[0]
      .trim()
    if (proto === 'https' && host) {
      return `https://${host}`.replace(/\/+$/, '')
    }
  }

  if (clientOrigin && /^https?:\/\/.+/i.test(clientOrigin.trim())) {
    return clientOrigin.trim().replace(/\/+$/, '')
  }

  return 'http://localhost:5173'
}

export async function buildSheetLinkCallbackUrl(
  origin: string,
  reportId: string,
): Promise<string> {
  const sig = await signOneDriveCallback(`sheetLink:${reportId}`)
  return `${origin.replace(/\/+$/, '')}/api/share/onedrive-callback?event=sheetLink&reportId=${encodeURIComponent(reportId)}&sig=${sig}`
}

export async function buildFileDeletedCallbackUrl(origin: string): Promise<string> {
  const sig = await signOneDriveCallback('fileDeleted')
  return `${origin.replace(/\/+$/, '')}/api/share/onedrive-callback?event=fileDeleted&sig=${sig}`
}

export function getDefaultOneDriveViewUrl(): string {
  const fromEnv = isValidHttpsUrl(process.env.ONEDRIVE_VIEW_URL)
  if (fromEnv) return fromEnv
  if (process.env.NODE_ENV !== 'production') {
    try {
      const envLocal = readFileSync(path.resolve(process.cwd(), '.env.local'), 'utf8')
      for (const line of envLocal.split(/\r?\n/)) {
        const match = line.match(/^ONEDRIVE_VIEW_URL=(.*)$/)
        if (match) {
          const val = match[1].trim().replace(/^['"]|['"]$/g, '')
          const valid = isValidHttpsUrl(val)
          if (valid) return valid
        }
      }
    } catch {
      // Ignore missing .env.local
    }
  }
  return ''
}

export async function getEffectiveDefaultSheetViewUrl(
  creatorHash?: string,
  record?: ShareRecord | null,
): Promise<string> {
  if (getUpstashConfig()) {
    if (creatorHash) {
      const saved = await upstashCommand(['GET', `mss:sheeturl:${creatorHash}`])
      const validSaved = isValidHttpsUrl(typeof saved === 'string' ? saved : undefined)
      if (validSaved) return validSaved
    }
    const fromRecord = isValidHttpsUrl(record?.defaultSheetViewUrl)
    if (fromRecord) return fromRecord
    return getDefaultOneDriveViewUrl()
  }

  const local = await readLocalStore()
  if (creatorHash) {
    const byCreator = isValidHttpsUrl(local.defaultSheetViewUrls?.[creatorHash])
    if (byCreator) return byCreator
  }
  const fromRecord = isValidHttpsUrl(record?.defaultSheetViewUrl)
  if (fromRecord) return fromRecord
  const localDefault = isValidHttpsUrl(local.localDefaultSheetViewUrl)
  if (localDefault) return localDefault
  return getDefaultOneDriveViewUrl()
}

export async function setCreatorDefaultSheetViewUrl(
  creatorHash: string,
  url: string,
): Promise<string> {
  const trimmed = url.trim()
  if (trimmed && !/^https:\/\/.+/i.test(trimmed)) {
    throw new Error('OneDrive View-Only URL must start with https://')
  }
  const valid = isValidHttpsUrl(trimmed)

  if (getUpstashConfig()) {
    if (valid) {
      await upstashCommand(['SET', `mss:sheeturl:${creatorHash}`, valid])
    } else {
      await upstashCommand(['DEL', `mss:sheeturl:${creatorHash}`])
    }
  } else {
    const local = await readLocalStore()
    local.defaultSheetViewUrls = local.defaultSheetViewUrls ?? {}
    if (valid) {
      local.defaultSheetViewUrls[creatorHash] = valid
      local.localDefaultSheetViewUrl = valid
    } else {
      delete local.defaultSheetViewUrls[creatorHash]
      delete local.localDefaultSheetViewUrl
    }
    await writeLocalStore(local)
  }

  // Propagate immediately to all existing reports owned by this creator so active #share= links inherit it
  const ownedRecords = await listReportsForCreator({ creatorHash })
  for (const rec of ownedRecords) {
    const nextRec: ShareRecord = {
      ...rec,
      defaultSheetViewUrl: valid || undefined,
    }
    await saveShareRecord(nextRec)
  }

  return valid
}

export async function getServerTeamsWebhook(): Promise<{ url: string; folderPath: string } | null> {
  const envUrl = process.env.TEAMS_WEBHOOK_URL?.trim()
  const envFolder = process.env.ONEDRIVE_FOLDER_PATH?.trim() || '/MSS-Reports'
  if (envUrl) {
    return { url: envUrl, folderPath: envFolder }
  }
  if (!getUpstashConfig()) {
    const local = await readLocalStore()
    if (local.localTeamsWebhookUrl?.trim()) {
      return {
        url: local.localTeamsWebhookUrl.trim(),
        folderPath: local.localFolderPath?.trim() || '/MSS-Reports',
      }
    }
  }
  return null
}

export async function setLocalServerTeamsWebhook(url: string, folderPath?: string): Promise<void> {
  const local = await readLocalStore()
  local.localTeamsWebhookUrl = url.trim()
  if (folderPath !== undefined) {
    local.localFolderPath = folderPath.trim() || '/MSS-Reports'
  }
  await writeLocalStore(local)
}

export async function triggerHiddenTeamsWebhook(params: {
  report: SharedReportPayload
  fileName: string
  excelBase64: string
  totalTime: string
  callbackUrl?: string
}): Promise<{ synced: boolean; message?: string }> {
  const webhook = await getServerTeamsWebhook()
  if (!webhook) {
    return { synced: false, message: 'Server Teams Webhook not configured.' }
  }

  const payload = {
    type: 'message',
    action: 'upsert',
    reportId: params.report.id,
    callbackUrl: params.callbackUrl || '',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [
            {
              type: 'TextBlock',
              text: 'MSS Support Report Updated (Shared Sync)',
              weight: 'Bolder',
              size: 'Medium',
            },
            {
              type: 'FactSet',
              facts: [
                { title: 'Client', value: params.report.clientName || 'Untitled' },
                { title: 'Period', value: params.report.reportPeriod },
                { title: 'Total Time', value: params.totalTime },
                { title: 'Records', value: String(params.report.records.length) },
                { title: 'File Name', value: params.fileName },
                { title: 'Target Folder', value: webhook.folderPath },
              ],
            },
          ],
        },
      },
    ],
    fileName: params.fileName,
    folderPath: webhook.folderPath,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    contentBase64: params.excelBase64,
    metadata: {
      clientName: params.report.clientName,
      reportPeriod: params.report.reportPeriod,
      recordCount: params.report.records.length,
      totalTime: params.totalTime,
      uploadedAt: new Date().toISOString(),
    },
  }

  const bodyStr = JSON.stringify(payload)
  let lastError: Error | null = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(webhook.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
      })
      if (res.ok) {
        return {
          synced: true,
          message: `Auto-synced ${params.fileName} to OneDrive (${webhook.folderPath}).`,
        }
      }
      const text = await res.text().catch(() => '')
      lastError = new Error(
        `Hidden Teams webhook returned HTTP ${res.status}${text ? `: ${text.slice(0, 120)}` : ''}`,
      )
      if (attempt === 0 && (res.status === 429 || res.status >= 500)) {
        await new Promise((r) => setTimeout(r, 350))
        continue
      }
      throw lastError
    } catch (err) {
      lastError =
        err instanceof Error ? err : new Error('Hidden Teams webhook request failed.')
      if (attempt === 0 && !(lastError.message.includes('HTTP 4') && !lastError.message.includes('HTTP 429'))) {
        await new Promise((r) => setTimeout(r, 350))
        continue
      }
      throw lastError
    }
  }
  throw lastError ?? new Error('Hidden Teams webhook request failed.')
}

export async function triggerHiddenTeamsWebhookDelete(params: {
  reportId: string
  fileName: string
  clientName?: string
  reportPeriod?: string
}): Promise<{ synced: boolean; message?: string }> {
  const webhook = await getServerTeamsWebhook()
  if (!webhook) {
    return { synced: false, message: 'Server Teams Webhook not configured.' }
  }

  await suppressFileDeleteEcho(params.fileName)

  const payload = {
    type: 'message',
    action: 'delete',
    reportId: params.reportId,
    fileName: params.fileName,
    folderPath: webhook.folderPath,
    contentBase64: '',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [
            {
              type: 'TextBlock',
              text: 'MSS Support Report Deleted',
              weight: 'Bolder',
              size: 'Medium',
            },
            {
              type: 'FactSet',
              facts: [
                { title: 'Client', value: params.clientName || 'Untitled' },
                { title: 'Period', value: params.reportPeriod || '' },
                { title: 'File Name', value: params.fileName },
                { title: 'Target Folder', value: webhook.folderPath },
              ],
            },
          ],
        },
      },
    ],
  }

  const res = await fetch(webhook.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Delete webhook returned HTTP ${res.status}${text ? `: ${text.slice(0, 120)}` : ''}`)
  }

  return {
    synced: true,
    message: `Requested OneDrive delete for ${params.fileName}.`,
  }
}

export async function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const existingBody = (req as IncomingMessage & { body?: unknown }).body
  if (existingBody && typeof existingBody === 'object') {
    return existingBody as T
  }

  const chunks: Buffer[] = []
  let totalBytes = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    totalBytes += buf.length
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      throw new Error('Request payload exceeds maximum allowed size (2 MB).')
    }
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {} as T
  return JSON.parse(raw) as T
}

export function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.end(JSON.stringify(body))
}

const SERVER_REPORT_COLUMNS = [
  'No.',
  'Service Type',
  'Category',
  'Sub-Category',
  'Task Description',
  'Item / Application',
  'Engineer',
  'Time Spent (h:mm)',
  'Ticket No',
  'Created',
] as const

// Newest created first (so newest month first); mirrors src/utils/month.ts
function sortServerRecordsNewestFirst(records: SharedSupportRecord[]): SharedSupportRecord[] {
  const ts = (r: SharedSupportRecord) => {
    const t = Date.parse((r.ticketCreatedAt || r.createdAt || '').trim())
    return Number.isFinite(t) ? t : 0
  }
  return records
    .map((rec, index) => ({ rec, index, t: ts(rec) }))
    .sort((a, b) => b.t - a.t || a.index - b.index)
    .map((entry) => entry.rec)
}

function serverDateOnly(r: SharedSupportRecord): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec((r.ticketCreatedAt || r.createdAt || '').trim())
  return m ? m[1] : ''
}

function sanitizeServerFilenameSegment(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'Report'
  )
}

function formatServerMinutes(totalMinutes: number): string {
  const safe = Number.isFinite(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0
  const h = Math.floor(safe / 60)
  const m = safe % 60
  return `${h}:${String(m).padStart(2, '0')}`
}

function normalizeServerRecord(raw: unknown): SharedSupportRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id.trim()) return null
  return {
    id: r.id,
    serviceType: typeof r.serviceType === 'string' ? r.serviceType : '',
    category: typeof r.category === 'string' ? r.category : '',
    subCategory: typeof r.subCategory === 'string' ? r.subCategory : '',
    taskDescription: typeof r.taskDescription === 'string' ? r.taskDescription : '',
    itemApplication: typeof r.itemApplication === 'string' ? r.itemApplication : '',
    engineer: typeof r.engineer === 'string' ? r.engineer : '',
    minutes: typeof r.minutes === 'number' && Number.isFinite(r.minutes) ? Math.max(0, Math.round(r.minutes)) : 0,
    remainderSeconds:
      typeof r.remainderSeconds === 'number' && Number.isFinite(r.remainderSeconds)
        ? Math.max(0, Math.floor(r.remainderSeconds))
        : 0,
    previousMinutes:
      typeof r.previousMinutes === 'number' && Number.isFinite(r.previousMinutes)
        ? Math.max(0, Math.round(r.previousMinutes))
        : undefined,
    previousRemainderSeconds:
      typeof r.previousRemainderSeconds === 'number' && Number.isFinite(r.previousRemainderSeconds)
        ? Math.max(0, Math.floor(r.previousRemainderSeconds))
        : undefined,
    ticketNo: typeof r.ticketNo === 'string' ? r.ticketNo : '',
    ticketUrl: typeof r.ticketUrl === 'string' ? r.ticketUrl : undefined,
    ticketCreatedAt: typeof r.ticketCreatedAt === 'string' ? r.ticketCreatedAt : undefined,
    timerStartedAt:
      typeof r.timerStartedAt === 'number' && Number.isFinite(r.timerStartedAt)
        ? r.timerStartedAt
        : null,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : '',
  }
}

export function buildServerReportExcel(
  report: SharedReportPayload,
  prefix = 'MSS-Report',
): { fileName: string; excelBase64: string; totalTime: string } {
  const records = sortServerRecordsNewestFirst(
    (Array.isArray(report.records) ? report.records : [])
      .map(normalizeServerRecord)
      .filter((r): r is SharedSupportRecord => r !== null),
  )
  const headerRow: string[] = [...SERVER_REPORT_COLUMNS]
  const dataRows: Array<Array<string | number>> = records.map((rec, idx) => [
    idx + 1,
    rec.serviceType || '',
    rec.category,
    rec.subCategory || '',
    rec.taskDescription,
    rec.itemApplication,
    rec.engineer,
    formatServerMinutes(rec.minutes),
    rec.ticketNo,
    serverDateOnly(rec),
  ])

  const totalMinutes = records.reduce((acc, rec) => acc + rec.minutes, 0)
  const totalTime = formatServerMinutes(totalMinutes)
  const totalRow: Array<string | number> = ['', '', '', '', '', '', 'Total', totalTime, '', '']

  const sheetData = [headerRow, ...dataRows, totalRow]
  const worksheet = XLSX.utils.aoa_to_sheet(sheetData)

  const ticketColIndex = SERVER_REPORT_COLUMNS.indexOf('Ticket No')
  if (ticketColIndex >= 0) {
    records.forEach((rec, idx) => {
      const url = (rec.ticketUrl ?? '').trim()
      if (!/^https?:\/\//i.test(url)) return
      const addr = XLSX.utils.encode_cell({ r: idx + 1, c: ticketColIndex })
      const cell = worksheet[addr] as XLSXNamespace.CellObject | undefined
      if (cell) {
        cell.l = { Target: url, Tooltip: `Open ${rec.ticketNo} in Jira` }
      }
    })
  }

  const widths: Array<{ wch: number }> = []
  for (let col = 0; col < SERVER_REPORT_COLUMNS.length; col++) {
    let maxLen = 6
    for (const row of sheetData) {
      const val = row[col]
      if (val === undefined || val === null) continue
      for (const line of String(val).split(/\r?\n/)) {
        if (line.length > maxLen) maxLen = line.length
      }
    }
    widths.push({ wch: Math.min(120, Math.max(8, maxLen + 4)) })
  }
  worksheet['!cols'] = widths
  // Read-only worksheet protection so downloaded/shared OneDrive copies discourage manual edits
  worksheet['!protect'] = { selectLockedCells: true, selectUnlockedCells: true }

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Support Report')

  const analytics = buildAnalyticsSheetData({
    clientName: report.clientName || 'Report',
    records,
  })
  const analyticsSheet = XLSX.utils.aoa_to_sheet(analytics.sheetData)
  analyticsSheet['!cols'] = analytics.cols
  analyticsSheet['!protect'] = { selectLockedCells: true, selectUnlockedCells: true }
  XLSX.utils.book_append_sheet(workbook, analyticsSheet, 'Analytics')

  const rawArray = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer | Uint8Array
  const baseBytes = rawArray instanceof Uint8Array ? rawArray : new Uint8Array(rawArray)
  const finalBytes = injectNativeChartsIntoXlsx(baseBytes, analytics.charts)
  const excelBase64 = Buffer.from(finalBytes).toString('base64')

  const safePrefix = sanitizeServerFilenameSegment(prefix)
  const safeClient = sanitizeServerFilenameSegment(report.clientName || 'Report')
  return {
    fileName: `${safePrefix}_${safeClient}.xlsx`,
    excelBase64,
    totalTime,
  }
}

const SCALAR_RECORD_FIELDS = [
  'serviceType',
  'category',
  'subCategory',
  'taskDescription',
  'itemApplication',
  'engineer',
  'ticketNo',
  'ticketUrl',
  'ticketCreatedAt',
] as const

function mergeTwoRecords(
  serverRec: SharedSupportRecord,
  incomingRec: SharedSupportRecord,
  baseRec?: SharedSupportRecord,
): SharedSupportRecord {
  const incomingIsNewer = (incomingRec.updatedAt || '') >= (serverRec.updatedAt || '')
  const merged: SharedSupportRecord = {
    ...serverRec,
    id: serverRec.id,
    createdAt: serverRec.createdAt || incomingRec.createdAt,
  }

  for (const field of SCALAR_RECORD_FIELDS) {
    const sVal = serverRec[field] ?? ''
    const iVal = incomingRec[field] ?? ''
    if (baseRec) {
      const bVal = baseRec[field] ?? ''
      const clientChanged = iVal !== bVal
      const serverChanged = sVal !== bVal
      if (clientChanged && !serverChanged) {
        merged[field] = iVal
      } else if (!clientChanged && serverChanged) {
        merged[field] = sVal
      } else if (clientChanged && serverChanged) {
        merged[field] = incomingIsNewer ? iVal : sVal
      } else {
        merged[field] = sVal
      }
    } else {
      merged[field] = incomingIsNewer ? iVal : sVal
    }
  }

  // Merge time fields atomically
  const sTimeSig = `${serverRec.minutes}:${serverRec.remainderSeconds ?? 0}:${serverRec.timerStartedAt ?? ''}`
  const iTimeSig = `${incomingRec.minutes}:${incomingRec.remainderSeconds ?? 0}:${incomingRec.timerStartedAt ?? ''}`
  if (baseRec) {
    const bTimeSig = `${baseRec.minutes}:${baseRec.remainderSeconds ?? 0}:${baseRec.timerStartedAt ?? ''}`
    const clientTimeChanged = iTimeSig !== bTimeSig
    const serverTimeChanged = sTimeSig !== bTimeSig
    if (clientTimeChanged && !serverTimeChanged) {
      merged.minutes = incomingRec.minutes
      merged.remainderSeconds = incomingRec.remainderSeconds ?? 0
      merged.timerStartedAt = incomingRec.timerStartedAt
    } else if (!clientTimeChanged && serverTimeChanged) {
      merged.minutes = serverRec.minutes
      merged.remainderSeconds = serverRec.remainderSeconds ?? 0
      merged.timerStartedAt = serverRec.timerStartedAt
    } else if (clientTimeChanged && serverTimeChanged) {
      const winner = incomingIsNewer ? incomingRec : serverRec
      merged.minutes = winner.minutes
      merged.remainderSeconds = winner.remainderSeconds ?? 0
      merged.timerStartedAt = winner.timerStartedAt
    }
  } else {
    const winner = incomingIsNewer ? incomingRec : serverRec
    merged.minutes = winner.minutes
    merged.remainderSeconds = winner.remainderSeconds ?? 0
    merged.timerStartedAt = winner.timerStartedAt
  }

  merged.updatedAt = incomingIsNewer
    ? incomingRec.updatedAt || serverRec.updatedAt
    : serverRec.updatedAt || incomingRec.updatedAt

  return merged
}

export function mergeSharedReports(params: {
  serverReport: SharedReportPayload
  incomingReport: SharedReportPayload
  baseRecords?: unknown[]
  deletedRecordIds?: string[]
  nowIso?: string
}): SharedReportPayload {
  const serverRecs = (Array.isArray(params.serverReport.records) ? params.serverReport.records : [])
    .map(normalizeServerRecord)
    .filter((r): r is SharedSupportRecord => r !== null)
  const incomingRecs = (Array.isArray(params.incomingReport.records) ? params.incomingReport.records : [])
    .map(normalizeServerRecord)
    .filter((r): r is SharedSupportRecord => r !== null)
  const baseRecs = (Array.isArray(params.baseRecords) ? params.baseRecords : [])
    .map(normalizeServerRecord)
    .filter((r): r is SharedSupportRecord => r !== null)

  const serverById = new Map(serverRecs.map((r) => [r.id, r]))
  const incomingById = new Map(incomingRecs.map((r) => [r.id, r]))
  const baseById = new Map(baseRecs.map((r) => [r.id, r]))
  const deletedSet = new Set(params.deletedRecordIds ?? [])

  const mergedRecords: SharedSupportRecord[] = []
  const ticketToIndex = new Map<string, number>()

  const pushRecord = (rec: SharedSupportRecord) => {
    const idx = mergedRecords.length
    mergedRecords.push(rec)
    const ticketKey = rec.ticketNo.trim().toUpperCase()
    if (ticketKey) ticketToIndex.set(ticketKey, idx)
  }

  for (const sRec of serverRecs) {
    if (deletedSet.has(sRec.id)) {
      const bRec = baseById.get(sRec.id)
      const modifiedOnServer = Boolean(bRec && sRec.updatedAt !== bRec.updatedAt)
      if (!modifiedOnServer) {
        continue
      }
      pushRecord(sRec)
      continue
    }

    const iRec = incomingById.get(sRec.id)
    if (iRec) {
      pushRecord(mergeTwoRecords(sRec, iRec, baseById.get(sRec.id)))
    } else {
      pushRecord(sRec)
    }
  }

  for (const iRec of incomingRecs) {
    if (serverById.has(iRec.id) || baseById.has(iRec.id)) continue
    const ticketKey = iRec.ticketNo.trim().toUpperCase()
    if (ticketKey && ticketToIndex.has(ticketKey)) {
      const existingIdx = ticketToIndex.get(ticketKey)!
      const existing = mergedRecords[existingIdx]
      mergedRecords[existingIdx] = mergeTwoRecords(existing, { ...iRec, id: existing.id }, undefined)
      continue
    }
    pushRecord(iRec)
  }

  return {
    id: params.serverReport.id,
    clientName: params.incomingReport.clientName?.trim() || params.serverReport.clientName,
    reportPeriod: params.incomingReport.reportPeriod?.trim() || params.serverReport.reportPeriod,
    title: params.incomingReport.title?.trim() || params.serverReport.title,
    records: mergedRecords,
    updatedAt: params.nowIso ?? new Date().toISOString(),
    sheetViewUrl: params.serverReport.sheetViewUrl || params.incomingReport.sheetViewUrl || undefined,
  }
}

export function isOwnerAuthConfigured(): boolean {
  return Boolean(process.env.OWNER_SECRET?.trim())
}

function signOwnerAuthCookie(secret: string): string {
  return createHmac('sha256', secret).update('mss-owner-session-v1').digest('base64url')
}

export function verifyOwnerPassphrase(candidate: string): boolean {
  const expected = process.env.OWNER_SECRET?.trim()
  if (!expected) return true
  const trimmed = candidate.trim()
  if (!trimmed) return false
  const a = Buffer.from(trimmed, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export function setOwnerAuthCookie(req: IncomingMessage, res: ServerResponse): void {
  const secret = process.env.OWNER_SECRET?.trim()
  if (!secret) return
  const sig = signOwnerAuthCookie(secret)
  const parts = [
    `${OWNER_AUTH_COOKIE}=${encodeURIComponent(sig)}`,
    'Path=/api/share',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=2592000',
  ]
  if (isHttpsRequest(req)) {
    parts.push('Secure')
  }
  appendSetCookie(res, parts.join('; '))
}

export function clearOwnerAuthCookie(req: IncomingMessage, res: ServerResponse): void {
  const parts = [
    `${OWNER_AUTH_COOKIE}=`,
    'Path=/api/share',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=0',
  ]
  if (isHttpsRequest(req)) {
    parts.push('Secure')
  }
  appendSetCookie(res, parts.join('; '))
}

export function verifyOwnerAccess(req: IncomingMessage): boolean {
  const expected = process.env.OWNER_SECRET?.trim()
  if (!expected) return true

  const rawHeader = req.headers['x-owner-key']
  const providedHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader
  if (typeof providedHeader === 'string' && providedHeader.trim()) {
    const a = Buffer.from(providedHeader.trim(), 'utf8')
    const b = Buffer.from(expected, 'utf8')
    if (a.length === b.length && timingSafeEqual(a, b)) return true
  }

  const cookies = parseCookies(req)
  const cookieSig = cookies[OWNER_AUTH_COOKIE]
  if (cookieSig) {
    const expectedSig = signOwnerAuthCookie(expected)
    const a = Buffer.from(cookieSig, 'utf8')
    const b = Buffer.from(expectedSig, 'utf8')
    if (a.length === b.length && timingSafeEqual(a, b)) return true
  }

  return false
}

export function verifySameOrigin(req: IncomingMessage): boolean {
  const rawOrigin = req.headers.origin
  const origin = (Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin || '').trim()
  if (!origin) return true
  const rawHost = req.headers['x-forwarded-host'] || req.headers.host
  const host = (Array.isArray(rawHost) ? rawHost[0] : rawHost || '').split(',')[0].trim().toLowerCase()
  if (!host) return true
  try {
    return new URL(origin).host.toLowerCase() === host
  } catch {
    return false
  }
}

export function sanitizeSafeFileName(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return ''
  const base = trimmed.replace(/\\/g, '/').split('/').pop() ?? ''
  if (!base || base === '.' || base === '..' || base.includes('..')) return ''
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1F]/g, '').trim()
  if (!cleaned || !/\.xlsx$/i.test(cleaned)) return ''
  return cleaned
}

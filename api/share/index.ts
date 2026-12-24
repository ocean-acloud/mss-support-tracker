import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  buildServerReportExcel,
  buildSheetLinkCallbackUrl,
  checkIpRateLimit,
  clearPasscodeFailures,
  clearShareAuthCookie,
  getClientIp,
  getEffectiveDefaultSheetViewUrl,
  getPasscodeLockStatus,
  getServerTeamsWebhook,
  mergeSharedReports,
  readCreatorHashOnly,
  readJsonBody,
  recordPasscodeFailure,
  resolvePublicAppOrigin,
  resolveShareToken,
  saveShareRecord,
  sendJson,
  setShareAuthCookie,
  triggerHiddenTeamsWebhook,
  triggerHiddenTeamsWebhookDelete,
  verifyPasscode,
  verifySameOrigin,
  verifyShareAuthCookie,
  type SharedReportPayload,
} from '../_lib/shareStore.js'

interface PutShareBody {
  expectedVersion?: number
  report?: SharedReportPayload
  baseRecords?: unknown[]
  deletedRecordIds?: string[]
  fileName?: string
  excelBase64?: string
  totalTime?: string
  skipOneDriveFlow?: boolean
}

interface PostAuthBody {
  action?: 'ensureSheet'
  passcode?: string
}

function getQueryToken(req: IncomingMessage): string {
  const url = new URL(req.url ?? '/', 'http://localhost')
  return (url.searchParams.get('token') ?? '').trim()
}

// Top-level error boundary: never let an exception crash the serverless function
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    await handleShareRequest(req, res)
  } catch (err) {
    if (!res.writableEnded) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error.' })
    }
  }
}

async function handleShareRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Lightweight per-IP rate limiting before hitting Upstash Redis
  const rate = checkIpRateLimit(req)
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSeconds))
    sendJson(res, 429, {
      error: `Too many requests. Try again in ${rate.retryAfterSeconds} seconds.`,
    })
    return
  }

  const token = getQueryToken(req)
  if (!token) {
    sendJson(res, 400, { error: 'Missing share token.' })
    return
  }

  const resolved = await resolveShareToken(token)
  if (!resolved) {
    clearShareAuthCookie(req, res)
    sendJson(res, 403, { error: 'This share link is invalid or has been revoked.' })
    return
  }
  const { record, accessMode } = resolved

  const webhook = await getServerTeamsWebhook()
  const webhookConfigured = Boolean(webhook)
  const defaultSheetViewUrl = await getEffectiveDefaultSheetViewUrl(record.creatorHash, record)
  const activePasscodeHash =
    accessMode === 'view' ? record.viewPasscodeHash : record.passcodeHash
  const hasPasscode = Boolean(activePasscodeHash)
  const clientIp = getClientIp(req)

  // POST /api/share?token=... verifies passcode & sets persistent HttpOnly; SameSite=Strict cookie
  if (req.method === 'POST') {
    if (!verifySameOrigin(req)) {
      sendJson(res, 403, { error: 'Cross-origin request denied.' })
      return
    }
    let body: PostAuthBody
    try {
      body = await readJsonBody<PostAuthBody>(req)
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON request body.' })
      return
    }

    if (body.action === 'ensureSheet') {
      if (accessMode === 'view') {
        sendJson(res, 200, { ok: true, synced: false, version: record.version, accessMode })
        return
      }
      const reqCreatorHash = readCreatorHashOnly(req)
      const hasCreatorBypass = Boolean(
        reqCreatorHash && record.creatorHash && reqCreatorHash === record.creatorHash,
      )
      if (activePasscodeHash && !verifyShareAuthCookie(req, record, token) && !hasCreatorBypass) {
        sendJson(res, 401, {
          error: 'Passcode required to access this shared report.',
          passcodeRequired: true,
          clientName: record.report.clientName,
        })
        return
      }
      const hasContent =
        Boolean(record.report.clientName?.trim()) ||
        (Array.isArray(record.report.records) && record.report.records.length > 0)
      if (!webhookConfigured || !hasContent) {
        sendJson(res, 200, { ok: true, synced: false, version: record.version })
        return
      }
      try {
        const origin = resolvePublicAppOrigin(req)
        const callbackUrl = await buildSheetLinkCallbackUrl(origin, record.reportId)
        const serverExcel = buildServerReportExcel(record.report)
        if (record.lastSyncedFileName !== serverExcel.fileName) {
          await saveShareRecord({ ...record, lastSyncedFileName: serverExcel.fileName })
        }
        const flowResult = await triggerHiddenTeamsWebhook({
          report: record.report,
          fileName: serverExcel.fileName,
          excelBase64: serverExcel.excelBase64,
          totalTime: serverExcel.totalTime,
          callbackUrl,
        })
        sendJson(res, 200, {
          ok: flowResult.synced,
          synced: flowResult.synced,
          version: record.version,
        })
      } catch {
        sendJson(res, 200, { ok: true, synced: false, version: record.version })
      }
      return
    }

    if (!activePasscodeHash) {
      sendJson(res, 200, {
        report: record.report,
        version: record.version,
        updatedAt: record.updatedAt,
        webhookConfigured,
        defaultSheetViewUrl,
        hasPasscode: false,
        accessMode,
      })
      return
    }

    const lockStatus = await getPasscodeLockStatus(token, clientIp)
    if (lockStatus.locked) {
      res.setHeader('Retry-After', String(lockStatus.retryAfterSeconds))
      sendJson(res, 429, {
        error: `Too many failed passcode attempts. Try again in ${Math.ceil(lockStatus.retryAfterSeconds / 60)} minute(s).`,
        passcodeRequired: true,
      })
      return
    }

    const candidate = typeof body.passcode === 'string' ? body.passcode : ''
    if (!candidate || !verifyPasscode(candidate, activePasscodeHash)) {
      const failure = await recordPasscodeFailure(token, clientIp)
      if (failure.locked) {
        res.setHeader('Retry-After', String(failure.retryAfterSeconds))
        sendJson(res, 429, {
          error: 'Too many failed passcode attempts. Locked for 5 minutes.',
          passcodeRequired: true,
        })
        return
      }
      sendJson(res, 401, {
        error: `Incorrect passcode (${failure.remainingAttempts} attempt${failure.remainingAttempts === 1 ? '' : 's'} remaining).`,
        passcodeRequired: true,
        remainingAttempts: failure.remainingAttempts,
      })
      return
    }

    await clearPasscodeFailures(token, clientIp)
    setShareAuthCookie(req, res, record, token)
    sendJson(res, 200, {
      report: record.report,
      version: record.version,
      updatedAt: record.updatedAt,
      webhookConfigured,
      defaultSheetViewUrl,
      hasPasscode: true,
      accessMode,
    })
    return
  }

  // Enforce passcode cookie OR creator identity authorization for GET & PUT
  const reqCreatorHash = readCreatorHashOnly(req)
  const hasCreatorBypass = Boolean(
    reqCreatorHash && record.creatorHash && reqCreatorHash === record.creatorHash,
  )
  const hasValidCookie = verifyShareAuthCookie(req, record, token)
  if (activePasscodeHash && !hasValidCookie && !hasCreatorBypass) {
    clearShareAuthCookie(req, res)
    sendJson(res, 401, {
      error: 'Passcode required to access this shared report.',
      passcodeRequired: true,
      clientName: record.report.clientName,
    })
    return
  }
  if (activePasscodeHash && hasCreatorBypass && !hasValidCookie) {
    setShareAuthCookie(req, res, record, token)
  }

  if (req.method === 'GET') {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost')
    const sinceVersionRaw = reqUrl.searchParams.get('sinceVersion')
    if (sinceVersionRaw !== null && Number(sinceVersionRaw) === record.version) {
      sendJson(res, 200, {
        unchanged: true,
        version: record.version,
        updatedAt: record.updatedAt,
        webhookConfigured,
        defaultSheetViewUrl,
        sheetViewUrl: record.report.sheetViewUrl,
        hasPasscode,
        accessMode,
      })
      return
    }
    sendJson(res, 200, {
      report: record.report,
      version: record.version,
      updatedAt: record.updatedAt,
      webhookConfigured,
      defaultSheetViewUrl,
      hasPasscode,
      accessMode,
    })
    return
  }

  if (req.method === 'PUT') {
    if (accessMode === 'view') {
      sendJson(res, 403, { error: 'This is a view-only share link. Editing is not permitted.' })
      return
    }
    if (!verifySameOrigin(req)) {
      sendJson(res, 403, { error: 'Cross-origin request denied.' })
      return
    }
    let body: PutShareBody
    try {
      body = await readJsonBody<PutShareBody>(req)
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON request body.' })
      return
    }

    if (!body.report || typeof body.report !== 'object') {
      sendJson(res, 400, { error: 'Missing report payload.' })
      return
    }

    const nowIso = new Date().toISOString()
    const isVersionBehind =
      typeof body.expectedVersion === 'number' && body.expectedVersion !== record.version
    const resolvedReport = isVersionBehind
      ? mergeSharedReports({
          serverReport: record.report,
          incomingReport: body.report,
          baseRecords: body.baseRecords,
          deletedRecordIds: body.deletedRecordIds,
          nowIso,
        })
      : {
          ...body.report,
          id: record.reportId,
          updatedAt: nowIso,
        }
    // Guests cannot rename report metadata or overwrite arbitrary OneDrive filenames
    if (!hasCreatorBypass) {
      resolvedReport.clientName = record.report.clientName
      resolvedReport.reportPeriod = record.report.reportPeriod
      resolvedReport.title = record.report.title
      resolvedReport.sheetViewUrl = record.report.sheetViewUrl || undefined
    }

    const previousFileName = record.lastSyncedFileName?.trim() || ''
    const resolvedFileName = buildServerReportExcel(resolvedReport).fileName
    const nextVersion = record.version + 1
    const nextRecord = {
      ...record,
      version: nextVersion,
      report: resolvedReport,
      updatedAt: nowIso,
      lastSyncedFileName: resolvedFileName,
    }
    await saveShareRecord(nextRecord)

    let syncedToFlow = false
    let flowError = false
    let flowMessage: string | undefined
    if (webhookConfigured && !body.skipOneDriveFlow) {
      try {
        const origin = resolvePublicAppOrigin(req)
        const callbackUrl = await buildSheetLinkCallbackUrl(origin, record.reportId)
        const serverExcel = buildServerReportExcel(nextRecord.report)
        const flowResult = await triggerHiddenTeamsWebhook({
          report: nextRecord.report,
          fileName: resolvedFileName,
          excelBase64: isVersionBehind || !body.excelBase64 ? serverExcel.excelBase64 : body.excelBase64,
          totalTime: serverExcel.totalTime,
          callbackUrl,
        })
        syncedToFlow = flowResult.synced
        flowMessage = flowResult.message
        if (
          syncedToFlow &&
          previousFileName &&
          previousFileName.toLowerCase() !== resolvedFileName.trim().toLowerCase()
        ) {
          void triggerHiddenTeamsWebhookDelete({
            reportId: record.reportId,
            fileName: previousFileName,
            clientName: record.report.clientName,
            reportPeriod: record.report.reportPeriod,
          }).catch(() => {})
        }
      } catch (err) {
        flowError = true
        flowMessage = err instanceof Error ? err.message : 'Hidden flow sync failed.'
      }
    }

    sendJson(res, 200, {
      report: nextRecord.report,
      version: nextRecord.version,
      updatedAt: nextRecord.updatedAt,
      webhookConfigured,
      defaultSheetViewUrl,
      hasPasscode,
      merged: isVersionBehind,
      syncedToFlow,
      flowError,
      flowMessage,
    })
    return
  }

  sendJson(res, 405, { error: 'Method not allowed' })
}

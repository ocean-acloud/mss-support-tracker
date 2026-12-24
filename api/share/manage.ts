import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  buildFileDeletedCallbackUrl,
  buildServerReportExcel,
  buildSheetLinkCallbackUrl,
  checkIpRateLimit,
  clearOwnerAuthCookie,
  clearPasscodeFailures,
  deleteShareRecord,
  generateSessionSecret,
  generateShareToken,
  generateViewShareToken,
  getClientIp,
  getEffectiveDefaultSheetViewUrl,
  getPasscodeLockStatus,
  getServerTeamsWebhook,
  getShareRecordByReportId,
  hashPasscode,
  isCreatorOfRecord,
  isOwnerAuthConfigured,
  isRedisConfigured,
  isValidSheetFileUrl,
  listDeletedReportsForCreator,
  listReportsForCreator,
  readJsonBody,
  recordDeletedReportTombstone,
  recordPasscodeFailure,
  registerReportForCreator,
  resolveCreatorIdentity,
  resolvePublicAppOrigin,
  sanitizeSafeFileName,
  saveShareRecord,
  sendJson,
  setCreatorDefaultSheetViewUrl,
  setLocalServerTeamsWebhook,
  setOwnerAuthCookie,
  setShareAuthCookie,
  triggerHiddenTeamsWebhook,
  triggerHiddenTeamsWebhookDelete,
  verifyOwnerAccess,
  verifyOwnerPassphrase,
  verifySameOrigin,
  type ShareRecord,
  type SharedReportPayload,
} from '../_lib/shareStore.js'

interface ManageRequestBody {
  action?:
    | 'status'
    | 'ownerLogin'
    | 'ownerLogout'
    | 'listMyReports'
    | 'saveReport'
    | 'ensureSheet'
    | 'deleteReport'
    | 'create'
    | 'regenerate'
    | 'revoke'
    | 'createView'
    | 'regenerateView'
    | 'revokeView'
    | 'setPasscode'
    | 'setViewPasscode'
    | 'setDefaultSheetViewUrl'
    | 'setLocalWebhook'
    | 'pushOneDrive'
  reportId?: string
  report?: SharedReportPayload
  passcode?: string
  passphrase?: string
  defaultSheetViewUrl?: string
  webhookUrl?: string
  folderPath?: string
  fileName?: string
  excelBase64?: string
  totalTime?: string
  skipOneDriveFlow?: boolean
  jiraIdentity?: string
  clientOrigin?: string
}

function buildStatusPayload(
  record: ShareRecord | null,
  webhookConfigured: boolean,
  defaultSheetViewUrl: string,
  deleteCallbackUrl?: string,
) {
  return {
    exists: Boolean(record),
    active: Boolean(record && !record.revoked && record.token),
    token: record && !record.revoked ? record.token : null,
    viewActive: Boolean(record && !record.viewRevoked && record.viewToken),
    viewToken: record && !record.viewRevoked && record.viewToken ? record.viewToken : null,
    version: record?.version ?? 0,
    updatedAt: record?.updatedAt ?? null,
    hasPasscode: Boolean(record?.passcodeHash),
    viewHasPasscode: Boolean(record?.viewPasscodeHash),
    webhookConfigured,
    defaultSheetViewUrl,
    deleteCallbackUrl,
    redisConfigured: isRedisConfigured(),
    requiresOwnerKey: false,
  }
}

async function syncExcelToWebhookBestEffort(
  report: SharedReportPayload,
  body: ManageRequestBody,
  callbackUrl?: string,
): Promise<{ synced: boolean; fileName: string; message?: string }> {
  const serverExcel =
    body.excelBase64 && body.fileName
      ? {
          fileName: body.fileName,
          excelBase64: body.excelBase64,
          totalTime: body.totalTime || '0:00',
        }
      : buildServerReportExcel(report)
  const resolvedFileName = body.fileName || serverExcel.fileName
  const res = await triggerHiddenTeamsWebhook({
    report,
    fileName: resolvedFileName,
    excelBase64: serverExcel.excelBase64,
    totalTime: serverExcel.totalTime,
    callbackUrl,
  })
  return { ...res, fileName: resolvedFileName }
}

// Top-level error boundary: never let an exception crash the serverless function
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    await handleManageRequest(req, res)
  } catch (err) {
    if (!res.writableEnded) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error.' })
    }
  }
}

async function handleManageRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }

  if (!verifySameOrigin(req)) {
    sendJson(res, 403, { error: 'Cross-origin request denied.' })
    return
  }

  const rate = checkIpRateLimit(req)
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSeconds))
    sendJson(res, 429, {
      error: `Too many requests. Try again in ${rate.retryAfterSeconds} seconds.`,
    })
    return
  }

  let body: ManageRequestBody
  try {
    body = await readJsonBody<ManageRequestBody>(req)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON request body.'
    sendJson(res, message.includes('maximum allowed size') ? 413 : 400, { error: message })
    return
  }

  const webhook = await getServerTeamsWebhook()
  const webhookConfigured = Boolean(webhook)
  const action = body.action
  const clientIp = getClientIp(req)

  if (action === 'ownerLogout') {
    clearOwnerAuthCookie(req, res)
    sendJson(res, 200, { ok: true })
    return
  }

  if (action === 'ownerLogin') {
    if (!isOwnerAuthConfigured()) {
      sendJson(res, 200, { ok: true, authenticated: true, webhookConfigured })
      return
    }
    const lockStatus = await getPasscodeLockStatus('__owner__', clientIp)
    if (lockStatus.locked) {
      res.setHeader('Retry-After', String(lockStatus.retryAfterSeconds))
      sendJson(res, 429, {
        error: `Too many failed attempts. Try again in ${Math.ceil(lockStatus.retryAfterSeconds / 60)} minute(s).`,
        requiresOwnerAuth: true,
      })
      return
    }
    const candidate = typeof body.passphrase === 'string' ? body.passphrase : ''
    if (!verifyOwnerPassphrase(candidate)) {
      const failure = await recordPasscodeFailure('__owner__', clientIp)
      if (failure.locked) {
        res.setHeader('Retry-After', String(failure.retryAfterSeconds))
        sendJson(res, 429, {
          error: 'Too many failed attempts. Locked for 5 minutes.',
          requiresOwnerAuth: true,
        })
        return
      }
      sendJson(res, 401, {
        error: `Incorrect owner passphrase (${failure.remainingAttempts} attempt${failure.remainingAttempts === 1 ? '' : 's'} remaining).`,
        requiresOwnerAuth: true,
        webhookConfigured,
      })
      return
    }
    await clearPasscodeFailures('__owner__', clientIp)
    setOwnerAuthCookie(req, res)
    sendJson(res, 200, { ok: true, authenticated: true, webhookConfigured })
    return
  }

  if (!verifyOwnerAccess(req)) {
    sendJson(res, 401, {
      error: 'Owner authentication required.',
      requiresOwnerAuth: true,
      requiresOwnerKey: true,
      webhookConfigured,
    })
    return
  }

  const safeRequestedFileName = sanitizeSafeFileName(body.fileName)
  const sanitizedBody: ManageRequestBody = {
    ...body,
    fileName: safeRequestedFileName || undefined,
  }
  const identity = resolveCreatorIdentity(req, res, body.jiraIdentity)
  const origin = resolvePublicAppOrigin(req, body.clientOrigin)
  const deleteCallbackUrl = await buildFileDeletedCallbackUrl(origin)

  if (action === 'listMyReports') {
    const records = await listReportsForCreator(identity)
    const deletedReportIds = await listDeletedReportsForCreator(identity)
    const defaultSheetViewUrl = await getEffectiveDefaultSheetViewUrl(identity.creatorHash)
    for (const rec of records) {
      if (!rec.revoked && rec.token && rec.passcodeHash) {
        setShareAuthCookie(req, res, rec)
      }
    }
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      webhookConfigured,
      redisConfigured: isRedisConfigured(),
      defaultSheetViewUrl,
      deleteCallbackUrl,
      deletedReportIds,
      items: records.map((rec) => ({
        report: rec.report,
        status: buildStatusPayload(
          rec,
          webhookConfigured,
          rec.defaultSheetViewUrl || defaultSheetViewUrl,
          deleteCallbackUrl,
        ),
      })),
    })
    return
  }

  if (action === 'setDefaultSheetViewUrl') {
    const rawUrl = (body.defaultSheetViewUrl ?? '').trim()
    if (rawUrl && !/^https:\/\/.+/i.test(rawUrl)) {
      sendJson(res, 400, { error: 'OneDrive View-Only URL must start with https://.' })
      return
    }
    try {
      const savedUrl = await setCreatorDefaultSheetViewUrl(identity.creatorHash, rawUrl)
      sendJson(res, 200, {
        creatorKey: identity.creatorKey,
        ok: true,
        defaultSheetViewUrl: savedUrl,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save OneDrive sheet link.'
      sendJson(res, 400, { error: message })
    }
    return
  }

  if (action === 'setLocalWebhook') {
    if (process.env.TEAMS_WEBHOOK_URL?.trim()) {
      sendJson(res, 400, { error: 'Webhook is managed via TEAMS_WEBHOOK_URL environment variable.' })
      return
    }
    const url = (body.webhookUrl ?? '').trim()
    if (url && !/^https:\/\/.+/i.test(url)) {
      sendJson(res, 400, { error: 'Teams Webhook URL must use HTTPS.' })
      return
    }
    await setLocalServerTeamsWebhook(url, body.folderPath)
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ok: true,
      webhookConfigured: Boolean(url),
    })
    return
  }

  const reportId = (body.reportId ?? body.report?.id ?? '').trim()
  if (!reportId) {
    sendJson(res, 400, { error: 'reportId is required.' })
    return
  }

  const existing = await getShareRecordByReportId(reportId)
  if (existing && !isCreatorOfRecord(existing, identity)) {
    sendJson(res, 403, { error: 'You do not have permission to manage this report.' })
    return
  }

  const creatorHash = existing?.creatorHash || identity.creatorHash
  const jiraOwnerHash = identity.jiraOwnerHash || existing?.jiraOwnerHash
  const defaultSheetViewUrl = await getEffectiveDefaultSheetViewUrl(creatorHash, existing)

  const previousFileName = existing?.lastSyncedFileName?.trim() || ''

  if (action === 'ensureSheet') {
    const targetReport = existing?.report ?? body.report
    const hasContent =
      targetReport &&
      (Boolean(targetReport.clientName?.trim()) ||
        (Array.isArray(targetReport.records) && targetReport.records.length > 0))
    if (!targetReport || !hasContent || !webhookConfigured) {
      sendJson(res, 200, {
        creatorKey: identity.creatorKey,
        ok: true,
        synced: false,
      })
      return
    }

    const resolvedFileName =
      safeRequestedFileName ||
      buildServerReportExcel(targetReport).fileName

    if (!existing) {
      const nowIso = new Date().toISOString()
      const cleanSheetUrl = isValidSheetFileUrl(targetReport.sheetViewUrl) || undefined
      const nextRecord: ShareRecord = {
        reportId,
        token: '',
        revoked: true,
        version: 1,
        report: {
          ...targetReport,
          id: reportId,
          sheetViewUrl: cleanSheetUrl,
          updatedAt: targetReport.updatedAt || nowIso,
        },
        updatedAt: nowIso,
        sessionSecret: generateSessionSecret(),
        creatorHash,
        jiraOwnerHash,
        defaultSheetViewUrl: defaultSheetViewUrl || undefined,
        lastSyncedFileName: resolvedFileName,
      }
      await saveShareRecord(nextRecord)
      await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    } else if (existing.lastSyncedFileName !== resolvedFileName) {
      await saveShareRecord({ ...existing, lastSyncedFileName: resolvedFileName })
    }

    try {
      const callbackUrl = await buildSheetLinkCallbackUrl(origin, reportId)
      const result = await syncExcelToWebhookBestEffort(
        targetReport,
        { ...sanitizedBody, fileName: resolvedFileName },
        callbackUrl,
      )
      sendJson(res, 200, {
        creatorKey: identity.creatorKey,
        ok: result.synced,
        synced: result.synced,
      })
    } catch {
      sendJson(res, 200, {
        creatorKey: identity.creatorKey,
        ok: true,
        synced: false,
      })
    }
    return
  }

  if (action === 'saveReport' || action === 'pushOneDrive') {
    if (!body.report) {
      sendJson(res, 400, { error: 'report payload is required.' })
      return
    }
    if (action === 'pushOneDrive' && !webhookConfigured) {
      sendJson(res, 400, { error: 'Server TEAMS_WEBHOOK_URL is not configured.' })
      return
    }

    const nowIso = new Date().toISOString()
    const cleanSheetUrl = isValidSheetFileUrl(body.report.sheetViewUrl) || undefined
    const resolvedFileName =
      safeRequestedFileName ||
      buildServerReportExcel(body.report).fileName
    const nextRecord: ShareRecord = existing
      ? {
          ...existing,
          version: existing.version + 1,
          report: {
            ...body.report,
            id: reportId,
            sheetViewUrl: cleanSheetUrl ?? existing.report.sheetViewUrl,
            updatedAt: nowIso,
          },
          updatedAt: nowIso,
          creatorHash,
          jiraOwnerHash,
          defaultSheetViewUrl: defaultSheetViewUrl || undefined,
          lastSyncedFileName: resolvedFileName,
        }
      : {
          reportId,
          token: '',
          revoked: true,
          version: 1,
          report: {
            ...body.report,
            id: reportId,
            sheetViewUrl: cleanSheetUrl,
            updatedAt: nowIso,
          },
          updatedAt: nowIso,
          sessionSecret: generateSessionSecret(),
          creatorHash,
          jiraOwnerHash,
          defaultSheetViewUrl: defaultSheetViewUrl || undefined,
          lastSyncedFileName: resolvedFileName,
        }

    await saveShareRecord(nextRecord)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    if (!nextRecord.revoked && nextRecord.token && nextRecord.passcodeHash) {
      setShareAuthCookie(req, res, nextRecord)
    }

    if (webhookConfigured && !body.skipOneDriveFlow) {
      try {
        const callbackUrl = await buildSheetLinkCallbackUrl(origin, reportId)
        const result = await syncExcelToWebhookBestEffort(nextRecord.report, sanitizedBody, callbackUrl)
        if (
          result.synced &&
          previousFileName &&
          previousFileName.toLowerCase() !== result.fileName.trim().toLowerCase()
        ) {
          void triggerHiddenTeamsWebhookDelete({
            reportId,
            fileName: previousFileName,
            clientName: existing?.report.clientName,
            reportPeriod: existing?.report.reportPeriod,
          }).catch(() => {})
        }
        sendJson(res, 200, {
          creatorKey: identity.creatorKey,
          ok: result.synced,
          synced: result.synced,
          message: result.message || 'Pushed report to OneDrive.',
        })
        return
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to push report to OneDrive.'
        if (action === 'pushOneDrive') {
          sendJson(res, 502, { error: message })
          return
        }
        sendJson(res, 200, {
          creatorKey: identity.creatorKey,
          ok: true,
          synced: false,
          message,
        })
        return
      }
    }

    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ok: true,
      synced: false,
      message: 'Report saved to your workspace.',
    })
    return
  }

  if (action === 'deleteReport') {
    const targetFileName =
      existing?.lastSyncedFileName ||
      (existing ? buildServerReportExcel(existing.report).fileName : safeRequestedFileName)
    await recordDeletedReportTombstone(reportId, creatorHash, jiraOwnerHash)
    await deleteShareRecord(reportId)
    let deletedInOneDrive = false
    if (webhookConfigured && targetFileName) {
      try {
        const delRes = await triggerHiddenTeamsWebhookDelete({
          reportId,
          fileName: targetFileName,
          clientName: existing?.report.clientName,
          reportPeriod: existing?.report.reportPeriod,
        })
        deletedInOneDrive = delRes.synced
      } catch {
        // Non-fatal; report and share link are already removed locally and on server
      }
    }
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ok: true,
      deletedInOneDrive,
    })
    return
  }

  if (action === 'status') {
    if (existing && !existing.revoked && existing.token && existing.passcodeHash) {
      setShareAuthCookie(req, res, existing)
    }
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(existing, webhookConfigured, defaultSheetViewUrl, deleteCallbackUrl),
    })
    return
  }

  if (action === 'create') {
    if (!body.report) {
      sendJson(res, 400, { error: 'report payload is required.' })
      return
    }
    const cleanSheetUrl = isValidSheetFileUrl(body.report.sheetViewUrl) || undefined
    const resolvedFileName =
      safeRequestedFileName ||
      buildServerReportExcel(body.report).fileName

    if (existing && !existing.revoked && existing.token) {
      const updatedExisting: ShareRecord = {
        ...existing,
        version: existing.version + 1,
        report: {
          ...body.report,
          id: reportId,
          sheetViewUrl: cleanSheetUrl ?? existing.report.sheetViewUrl,
        },
        updatedAt: new Date().toISOString(),
        creatorHash,
        jiraOwnerHash,
        defaultSheetViewUrl: defaultSheetViewUrl || undefined,
        lastSyncedFileName: resolvedFileName,
      }
      await saveShareRecord(updatedExisting)
      await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
      if (updatedExisting.passcodeHash) {
        setShareAuthCookie(req, res, updatedExisting)
      }
      if (webhookConfigured) {
        try {
          const callbackUrl = await buildSheetLinkCallbackUrl(origin, reportId)
          const resSync = await syncExcelToWebhookBestEffort(updatedExisting.report, sanitizedBody, callbackUrl)
          if (
            resSync.synced &&
            previousFileName &&
            previousFileName.toLowerCase() !== resSync.fileName.trim().toLowerCase()
          ) {
            void triggerHiddenTeamsWebhookDelete({
              reportId,
              fileName: previousFileName,
              clientName: existing?.report.clientName,
              reportPeriod: existing?.report.reportPeriod,
            }).catch(() => {})
          }
        } catch {
          // Non-fatal initial sync
        }
      }
      sendJson(res, 200, {
        creatorKey: identity.creatorKey,
        ...buildStatusPayload(updatedExisting, webhookConfigured, defaultSheetViewUrl, deleteCallbackUrl),
      })
      return
    }

    const passcode = (body.passcode ?? '').trim()
    const nextPasscodeHash = passcode ? hashPasscode(passcode) : existing?.passcodeHash
    const nowIso = new Date().toISOString()
    const nextRecord: ShareRecord = {
      reportId,
      token: generateShareToken(),
      revoked: false,
      version: (existing?.version ?? 0) + 1,
      report: {
        ...body.report,
        id: reportId,
        sheetViewUrl: cleanSheetUrl ?? existing?.report.sheetViewUrl,
      },
      updatedAt: nowIso,
      passcodeHash: nextPasscodeHash,
      sessionSecret: generateSessionSecret(),
      creatorHash,
      jiraOwnerHash,
      defaultSheetViewUrl: defaultSheetViewUrl || undefined,
      lastSyncedFileName: resolvedFileName,
    }
    await saveShareRecord(nextRecord, existing?.token)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    if (nextRecord.passcodeHash) {
      setShareAuthCookie(req, res, nextRecord)
    }
    if (webhookConfigured) {
      try {
        const callbackUrl = await buildSheetLinkCallbackUrl(origin, reportId)
        await syncExcelToWebhookBestEffort(nextRecord.report, sanitizedBody, callbackUrl)
      } catch {
        // Non-fatal initial sync
      }
    }
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(nextRecord, webhookConfigured, defaultSheetViewUrl, deleteCallbackUrl),
    })
    return
  }

  if (action === 'regenerate') {
    if (!body.report && !existing) {
      sendJson(res, 400, { error: 'report payload is required to regenerate link.' })
      return
    }

    const rawPasscode = body.passcode
    let nextPasscodeHash = existing?.passcodeHash
    if (typeof rawPasscode === 'string') {
      nextPasscodeHash = rawPasscode.trim() ? hashPasscode(rawPasscode.trim()) : undefined
    }

    const sourceReport = body.report ?? existing!.report
    const cleanSheetUrl = isValidSheetFileUrl(sourceReport.sheetViewUrl) || undefined
    const resolvedFileName =
      safeRequestedFileName ||
      buildServerReportExcel(sourceReport).fileName
    const nowIso = new Date().toISOString()
    const prevToken = existing?.token
    const nextRecord: ShareRecord = {
      reportId,
      token: generateShareToken(),
      revoked: false,
      version: (existing?.version ?? 0) + 1,
      report: {
        ...sourceReport,
        id: reportId,
        sheetViewUrl: cleanSheetUrl ?? existing?.report.sheetViewUrl,
      },
      updatedAt: nowIso,
      passcodeHash: nextPasscodeHash,
      sessionSecret: generateSessionSecret(),
      creatorHash,
      jiraOwnerHash,
      defaultSheetViewUrl: defaultSheetViewUrl || undefined,
      lastSyncedFileName: resolvedFileName,
    }
    await saveShareRecord(nextRecord, prevToken)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    if (nextRecord.passcodeHash) {
      setShareAuthCookie(req, res, nextRecord)
    }
    if (webhookConfigured) {
      try {
        const callbackUrl = await buildSheetLinkCallbackUrl(origin, reportId)
        const resSync = await syncExcelToWebhookBestEffort(nextRecord.report, sanitizedBody, callbackUrl)
        if (
          resSync.synced &&
          previousFileName &&
          previousFileName.toLowerCase() !== resSync.fileName.trim().toLowerCase()
        ) {
          void triggerHiddenTeamsWebhookDelete({
            reportId,
            fileName: previousFileName,
            clientName: existing?.report.clientName,
            reportPeriod: existing?.report.reportPeriod,
          }).catch(() => {})
        }
      } catch {
        // Non-fatal initial sync
      }
    }
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(nextRecord, webhookConfigured, defaultSheetViewUrl, deleteCallbackUrl),
    })
    return
  }

  if (action === 'setPasscode') {
    if (!existing || existing.revoked || !existing.token) {
      sendJson(res, 400, { error: 'Generate an active share link first.' })
      return
    }
    const trimmedPasscode = (body.passcode ?? '').trim()
    const nextRecord: ShareRecord = {
      ...existing,
      passcodeHash: trimmedPasscode ? hashPasscode(trimmedPasscode) : undefined,
      sessionSecret: generateSessionSecret(),
      updatedAt: new Date().toISOString(),
      creatorHash,
      jiraOwnerHash,
      defaultSheetViewUrl: defaultSheetViewUrl || undefined,
    }
    await saveShareRecord(nextRecord)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    if (nextRecord.passcodeHash) {
      setShareAuthCookie(req, res, nextRecord)
    }
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(nextRecord, webhookConfigured, defaultSheetViewUrl, deleteCallbackUrl),
    })
    return
  }

  if (action === 'createView' || action === 'regenerateView') {
    const sourceReport = body.report ?? existing?.report
    if (!sourceReport) {
      sendJson(res, 400, { error: 'report payload is required to create a view-only link.' })
      return
    }
    if (action === 'createView' && existing && !existing.viewRevoked && existing.viewToken) {
      sendJson(res, 200, {
        creatorKey: identity.creatorKey,
        ...buildStatusPayload(existing, webhookConfigured, defaultSheetViewUrl, deleteCallbackUrl),
      })
      return
    }

    const cleanSheetUrl = isValidSheetFileUrl(sourceReport.sheetViewUrl) || undefined
    const resolvedFileName =
      safeRequestedFileName ||
      existing?.lastSyncedFileName ||
      buildServerReportExcel(sourceReport).fileName
    const nowIso = new Date().toISOString()
    const prevViewToken = existing?.viewToken
    const rawPasscode = body.passcode
    let nextViewPasscodeHash = existing?.viewPasscodeHash
    if (action === 'createView') {
      const trimmed = (rawPasscode ?? '').trim()
      if (trimmed) nextViewPasscodeHash = hashPasscode(trimmed)
    } else if (typeof rawPasscode === 'string') {
      nextViewPasscodeHash = rawPasscode.trim() ? hashPasscode(rawPasscode.trim()) : undefined
    }
    const nextRecord: ShareRecord = existing
      ? {
          ...existing,
          viewToken: generateViewShareToken(),
          viewRevoked: false,
          viewPasscodeHash: nextViewPasscodeHash,
          viewSessionSecret: generateSessionSecret(),
          updatedAt: nowIso,
          creatorHash,
          jiraOwnerHash,
          defaultSheetViewUrl: defaultSheetViewUrl || undefined,
          lastSyncedFileName: resolvedFileName,
        }
      : {
          reportId,
          token: '',
          revoked: true,
          viewToken: generateViewShareToken(),
          viewRevoked: false,
          viewPasscodeHash: nextViewPasscodeHash,
          viewSessionSecret: generateSessionSecret(),
          version: 1,
          report: {
            ...sourceReport,
            id: reportId,
            sheetViewUrl: cleanSheetUrl,
            updatedAt: nowIso,
          },
          updatedAt: nowIso,
          sessionSecret: generateSessionSecret(),
          creatorHash,
          jiraOwnerHash,
          defaultSheetViewUrl: defaultSheetViewUrl || undefined,
          lastSyncedFileName: resolvedFileName,
        }
    await saveShareRecord(nextRecord, undefined, prevViewToken)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(nextRecord, webhookConfigured, defaultSheetViewUrl, deleteCallbackUrl),
    })
    return
  }

  if (action === 'setViewPasscode') {
    if (!existing || existing.viewRevoked || !existing.viewToken) {
      sendJson(res, 400, { error: 'Generate an active view-only share link first.' })
      return
    }
    const trimmedPasscode = (body.passcode ?? '').trim()
    const nextRecord: ShareRecord = {
      ...existing,
      viewPasscodeHash: trimmedPasscode ? hashPasscode(trimmedPasscode) : undefined,
      viewSessionSecret: generateSessionSecret(),
      updatedAt: new Date().toISOString(),
      creatorHash,
      jiraOwnerHash,
      defaultSheetViewUrl: defaultSheetViewUrl || undefined,
    }
    await saveShareRecord(nextRecord)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(nextRecord, webhookConfigured, defaultSheetViewUrl, deleteCallbackUrl),
    })
    return
  }

  if (action === 'revokeView') {
    if (!existing) {
      sendJson(res, 200, {
        creatorKey: identity.creatorKey,
        ...buildStatusPayload(null, webhookConfigured, defaultSheetViewUrl, deleteCallbackUrl),
      })
      return
    }
    const prevViewToken = existing.viewToken
    const nextRecord: ShareRecord = {
      ...existing,
      viewRevoked: true,
      viewToken: '',
      updatedAt: new Date().toISOString(),
      creatorHash,
      jiraOwnerHash,
      defaultSheetViewUrl: defaultSheetViewUrl || undefined,
    }
    await saveShareRecord(nextRecord, undefined, prevViewToken)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(nextRecord, webhookConfigured, defaultSheetViewUrl, deleteCallbackUrl),
    })
    return
  }

  if (action === 'revoke') {
    if (!existing) {
      sendJson(res, 200, {
        creatorKey: identity.creatorKey,
        ...buildStatusPayload(null, webhookConfigured, defaultSheetViewUrl),
      })
      return
    }

    const prevToken = existing.token
    const nextRecord: ShareRecord = {
      ...existing,
      revoked: true,
      token: '',
      sessionSecret: existing.viewToken && !existing.viewRevoked ? existing.sessionSecret : generateSessionSecret(),
      updatedAt: new Date().toISOString(),
      creatorHash,
      jiraOwnerHash,
      defaultSheetViewUrl: defaultSheetViewUrl || undefined,
    }
    await saveShareRecord(nextRecord, prevToken)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(nextRecord, webhookConfigured, defaultSheetViewUrl),
    })
    return
  }

  sendJson(res, 400, { error: 'Unsupported action.' })
}

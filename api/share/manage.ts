import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  buildServerReportExcel,
  deleteShareRecord,
  generateSessionSecret,
  generateShareToken,
  getEffectiveDefaultSheetViewUrl,
  getServerTeamsWebhook,
  getShareRecordByReportId,
  hashPasscode,
  isCreatorOfRecord,
  listReportsForCreator,
  readJsonBody,
  registerReportForCreator,
  resolveCreatorIdentity,
  saveShareRecord,
  sendJson,
  setCreatorDefaultSheetViewUrl,
  setLocalServerTeamsWebhook,
  setShareAuthCookie,
  triggerHiddenTeamsWebhook,
  type ShareRecord,
  type SharedReportPayload,
} from '../_lib/shareStore.js'

interface ManageRequestBody {
  action?:
    | 'status'
    | 'listMyReports'
    | 'saveReport'
    | 'deleteReport'
    | 'create'
    | 'regenerate'
    | 'revoke'
    | 'setPasscode'
    | 'setDefaultSheetViewUrl'
    | 'setLocalWebhook'
    | 'pushOneDrive'
  reportId?: string
  report?: SharedReportPayload
  passcode?: string
  defaultSheetViewUrl?: string
  webhookUrl?: string
  folderPath?: string
  fileName?: string
  excelBase64?: string
  totalTime?: string
  skipOneDriveFlow?: boolean
  jiraIdentity?: string
}

function buildStatusPayload(
  record: ShareRecord | null,
  webhookConfigured: boolean,
  defaultSheetViewUrl: string,
) {
  return {
    exists: Boolean(record),
    active: Boolean(record && !record.revoked && record.token),
    token: record && !record.revoked ? record.token : null,
    version: record?.version ?? 0,
    updatedAt: record?.updatedAt ?? null,
    hasPasscode: Boolean(record?.passcodeHash),
    webhookConfigured,
    defaultSheetViewUrl,
    requiresOwnerKey: false,
  }
}

async function syncExcelToWebhookBestEffort(
  report: SharedReportPayload,
  body: ManageRequestBody,
): Promise<{ synced: boolean; message?: string }> {
  const serverExcel =
    body.excelBase64 && body.fileName
      ? {
          fileName: body.fileName,
          excelBase64: body.excelBase64,
          totalTime: body.totalTime || '0:00',
        }
      : buildServerReportExcel(report)
  return triggerHiddenTeamsWebhook({
    report,
    fileName: body.fileName || serverExcel.fileName,
    excelBase64: serverExcel.excelBase64,
    totalTime: serverExcel.totalTime,
  })
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }

  let body: ManageRequestBody
  try {
    body = await readJsonBody<ManageRequestBody>(req)
  } catch {
    sendJson(res, 400, { error: 'Invalid JSON request body.' })
    return
  }

  const webhook = await getServerTeamsWebhook()
  const webhookConfigured = Boolean(webhook)
  const identity = resolveCreatorIdentity(req, res, body.jiraIdentity)
  const action = body.action

  if (action === 'listMyReports') {
    const records = await listReportsForCreator(identity)
    const defaultSheetViewUrl = await getEffectiveDefaultSheetViewUrl(identity.creatorHash)
    for (const rec of records) {
      if (!rec.revoked && rec.token && rec.passcodeHash) {
        setShareAuthCookie(req, res, rec)
      }
    }
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      webhookConfigured,
      defaultSheetViewUrl,
      items: records.map((rec) => ({
        report: rec.report,
        status: buildStatusPayload(rec, webhookConfigured, rec.defaultSheetViewUrl || defaultSheetViewUrl),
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
    const nextRecord: ShareRecord = existing
      ? {
          ...existing,
          version: existing.version + 1,
          report: {
            ...body.report,
            id: reportId,
            updatedAt: nowIso,
          },
          updatedAt: nowIso,
          creatorHash,
          jiraOwnerHash,
          defaultSheetViewUrl: defaultSheetViewUrl || undefined,
        }
      : {
          reportId,
          token: '',
          revoked: true,
          version: 1,
          report: {
            ...body.report,
            id: reportId,
            updatedAt: nowIso,
          },
          updatedAt: nowIso,
          sessionSecret: generateSessionSecret(),
          creatorHash,
          jiraOwnerHash,
          defaultSheetViewUrl: defaultSheetViewUrl || undefined,
        }

    await saveShareRecord(nextRecord)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    if (!nextRecord.revoked && nextRecord.token && nextRecord.passcodeHash) {
      setShareAuthCookie(req, res, nextRecord)
    }

    if (webhookConfigured && !body.skipOneDriveFlow) {
      try {
        const result = await syncExcelToWebhookBestEffort(nextRecord.report, body)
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
    await deleteShareRecord(reportId)
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ok: true,
    })
    return
  }

  if (action === 'status') {
    if (existing && !existing.revoked && existing.token && existing.passcodeHash) {
      setShareAuthCookie(req, res, existing)
    }
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(existing, webhookConfigured, defaultSheetViewUrl),
    })
    return
  }

  if (action === 'create') {
    if (!body.report) {
      sendJson(res, 400, { error: 'report payload is required.' })
      return
    }

    if (existing && !existing.revoked && existing.token) {
      const updatedExisting: ShareRecord = {
        ...existing,
        version: existing.version + 1,
        report: body.report,
        updatedAt: new Date().toISOString(),
        creatorHash,
        jiraOwnerHash,
        defaultSheetViewUrl: defaultSheetViewUrl || undefined,
      }
      await saveShareRecord(updatedExisting)
      await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
      if (updatedExisting.passcodeHash) {
        setShareAuthCookie(req, res, updatedExisting)
      }
      if (webhookConfigured) {
        try {
          await syncExcelToWebhookBestEffort(updatedExisting.report, body)
        } catch {
          // Non-fatal initial sync
        }
      }
      sendJson(res, 200, {
        creatorKey: identity.creatorKey,
        ...buildStatusPayload(updatedExisting, webhookConfigured, defaultSheetViewUrl),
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
      report: body.report,
      updatedAt: nowIso,
      passcodeHash: nextPasscodeHash,
      sessionSecret: generateSessionSecret(),
      creatorHash,
      jiraOwnerHash,
      defaultSheetViewUrl: defaultSheetViewUrl || undefined,
    }
    await saveShareRecord(nextRecord, existing?.token)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    if (nextRecord.passcodeHash) {
      setShareAuthCookie(req, res, nextRecord)
    }
    if (webhookConfigured) {
      try {
        await syncExcelToWebhookBestEffort(nextRecord.report, body)
      } catch {
        // Non-fatal initial sync
      }
    }
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(nextRecord, webhookConfigured, defaultSheetViewUrl),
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

    const nowIso = new Date().toISOString()
    const prevToken = existing?.token
    const nextRecord: ShareRecord = {
      reportId,
      token: generateShareToken(),
      revoked: false,
      version: (existing?.version ?? 0) + 1,
      report: body.report ?? existing!.report,
      updatedAt: nowIso,
      passcodeHash: nextPasscodeHash,
      sessionSecret: generateSessionSecret(),
      creatorHash,
      jiraOwnerHash,
      defaultSheetViewUrl: defaultSheetViewUrl || undefined,
    }
    await saveShareRecord(nextRecord, prevToken)
    await registerReportForCreator(reportId, creatorHash, jiraOwnerHash)
    if (nextRecord.passcodeHash) {
      setShareAuthCookie(req, res, nextRecord)
    }
    if (webhookConfigured) {
      try {
        await syncExcelToWebhookBestEffort(nextRecord.report, body)
      } catch {
        // Non-fatal initial sync
      }
    }
    sendJson(res, 200, {
      creatorKey: identity.creatorKey,
      ...buildStatusPayload(nextRecord, webhookConfigured, defaultSheetViewUrl),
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
      ...buildStatusPayload(nextRecord, webhookConfigured, defaultSheetViewUrl),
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
      sessionSecret: generateSessionSecret(),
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

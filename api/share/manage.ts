import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  buildServerReportExcel,
  generateSessionSecret,
  generateShareToken,
  getServerTeamsWebhook,
  getShareRecordByReportId,
  hashPasscode,
  readJsonBody,
  saveShareRecord,
  sendJson,
  setLocalServerTeamsWebhook,
  setShareAuthCookie,
  triggerHiddenTeamsWebhook,
  verifyOwnerAccess,
  type ShareRecord,
  type SharedReportPayload,
} from '../_lib/shareStore.js'

interface ManageRequestBody {
  action?: 'status' | 'create' | 'regenerate' | 'revoke' | 'setPasscode' | 'setLocalWebhook' | 'pushOneDrive'
  reportId?: string
  report?: SharedReportPayload
  passcode?: string
  webhookUrl?: string
  folderPath?: string
  fileName?: string
  excelBase64?: string
  totalTime?: string
}

function buildStatusPayload(
  record: ShareRecord | null,
  webhookConfigured: boolean,
  requiresOwnerKey?: boolean,
) {
  return {
    exists: Boolean(record),
    active: Boolean(record && !record.revoked && record.token),
    token: record && !record.revoked ? record.token : null,
    version: record?.version ?? 0,
    updatedAt: record?.updatedAt ?? null,
    hasPasscode: Boolean(record?.passcodeHash),
    webhookConfigured,
    ...(requiresOwnerKey !== undefined ? { requiresOwnerKey } : {}),
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }

  const webhook = await getServerTeamsWebhook()
  const webhookConfigured = Boolean(webhook)

  if (!verifyOwnerAccess(req)) {
    sendJson(res, 401, {
      error: 'Invalid or missing owner key.',
      requiresOwnerKey: true,
      webhookConfigured,
    })
    return
  }

  let body: ManageRequestBody
  try {
    body = await readJsonBody<ManageRequestBody>(req)
  } catch {
    sendJson(res, 400, { error: 'Invalid JSON request body.' })
    return
  }

  const action = body.action

  if (action === 'pushOneDrive') {
    if (!body.report) {
      sendJson(res, 400, { error: 'report payload is required.' })
      return
    }
    if (!webhookConfigured) {
      sendJson(res, 400, { error: 'Server TEAMS_WEBHOOK_URL is not configured.' })
      return
    }
    try {
      const serverExcel =
        body.excelBase64 && body.fileName
          ? {
              fileName: body.fileName,
              excelBase64: body.excelBase64,
              totalTime: body.totalTime || '0:00',
            }
          : buildServerReportExcel(body.report)
      const result = await triggerHiddenTeamsWebhook({
        report: body.report,
        fileName: body.fileName || serverExcel.fileName,
        excelBase64: serverExcel.excelBase64,
        totalTime: serverExcel.totalTime,
      })
      sendJson(res, 200, {
        ok: result.synced,
        synced: result.synced,
        message: result.message || 'Pushed report to OneDrive.',
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to push report to OneDrive.'
      sendJson(res, 502, { error: message })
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
      ok: true,
      webhookConfigured: Boolean(url),
    })
    return
  }

  const reportId = (body.reportId ?? '').trim()
  if (!reportId) {
    sendJson(res, 400, { error: 'reportId is required.' })
    return
  }

  const existing = await getShareRecordByReportId(reportId)

  if (action === 'status') {
    if (existing && !existing.revoked && existing.token && existing.passcodeHash) {
      setShareAuthCookie(req, res, existing)
    }
    // Owner access was already verified above, so requiresOwnerKey is false
    sendJson(res, 200, buildStatusPayload(existing, webhookConfigured, false))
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
      }
      await saveShareRecord(updatedExisting)
      if (updatedExisting.passcodeHash) {
        setShareAuthCookie(req, res, updatedExisting)
      }
      if (webhookConfigured) {
        try {
          const excel =
            body.excelBase64 && body.fileName
              ? {
                  fileName: body.fileName,
                  excelBase64: body.excelBase64,
                  totalTime: body.totalTime || '0:00',
                }
              : buildServerReportExcel(updatedExisting.report)
          await triggerHiddenTeamsWebhook({
            report: updatedExisting.report,
            fileName: body.fileName || excel.fileName,
            excelBase64: excel.excelBase64,
            totalTime: excel.totalTime,
          })
        } catch {
          // Non-fatal initial sync
        }
      }
      sendJson(res, 200, buildStatusPayload(updatedExisting, webhookConfigured, false))
      return
    }

    const passcode = (body.passcode ?? '').trim()
    const nextPasscodeHash = passcode
      ? hashPasscode(passcode)
      : existing?.passcodeHash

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
    }
    await saveShareRecord(nextRecord, existing?.token)
    if (nextRecord.passcodeHash) {
      setShareAuthCookie(req, res, nextRecord)
    }
    if (webhookConfigured) {
      try {
        const excel =
          body.excelBase64 && body.fileName
            ? {
                fileName: body.fileName,
                excelBase64: body.excelBase64,
                totalTime: body.totalTime || '0:00',
              }
            : buildServerReportExcel(nextRecord.report)
        await triggerHiddenTeamsWebhook({
          report: nextRecord.report,
          fileName: body.fileName || excel.fileName,
          excelBase64: excel.excelBase64,
          totalTime: excel.totalTime,
        })
      } catch {
        // Non-fatal initial sync
      }
    }
    sendJson(res, 200, buildStatusPayload(nextRecord, webhookConfigured, false))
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
      // Rotate sessionSecret so every previously authorized guest cookie is immediately invalidated
      sessionSecret: generateSessionSecret(),
    }
    await saveShareRecord(nextRecord, prevToken)
    if (nextRecord.passcodeHash) {
      setShareAuthCookie(req, res, nextRecord)
    }
    if (webhookConfigured) {
      try {
        const excel =
          body.excelBase64 && body.fileName
            ? {
                fileName: body.fileName,
                excelBase64: body.excelBase64,
                totalTime: body.totalTime || '0:00',
              }
            : buildServerReportExcel(nextRecord.report)
        await triggerHiddenTeamsWebhook({
          report: nextRecord.report,
          fileName: body.fileName || excel.fileName,
          excelBase64: excel.excelBase64,
          totalTime: excel.totalTime,
        })
      } catch {
        // Non-fatal initial sync
      }
    }
    sendJson(res, 200, buildStatusPayload(nextRecord, webhookConfigured, false))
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
      // Rotate sessionSecret whenever passcode changes so existing guest sessions must re-verify
      sessionSecret: generateSessionSecret(),
      updatedAt: new Date().toISOString(),
    }
    await saveShareRecord(nextRecord)
    if (nextRecord.passcodeHash) {
      setShareAuthCookie(req, res, nextRecord)
    }
    sendJson(res, 200, buildStatusPayload(nextRecord, webhookConfigured, false))
    return
  }

  if (action === 'revoke') {
    if (!existing) {
      sendJson(res, 200, buildStatusPayload(null, webhookConfigured))
      return
    }

    const prevToken = existing.token
    const nextRecord: ShareRecord = {
      ...existing,
      revoked: true,
      token: '',
      sessionSecret: generateSessionSecret(),
      updatedAt: new Date().toISOString(),
    }
    await saveShareRecord(nextRecord, prevToken)
    sendJson(res, 200, buildStatusPayload(nextRecord, webhookConfigured))
    return
  }

  sendJson(res, 400, { error: 'Unsupported action.' })
}

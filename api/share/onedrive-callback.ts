import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  buildServerReportExcel,
  deleteShareRecord,
  getShareRecordByReportId,
  isFileDeleteEchoSuppressed,
  isValidSheetFileUrl,
  listAllShareRecords,
  readJsonBody,
  recordDeletedReportTombstone,
  saveShareRecord,
  sendJson,
  verifyOneDriveCallback,
} from '../_lib/shareStore.js'

interface CallbackBody {
  event?: string
  reportId?: string
  sig?: string
  webUrl?: string
  fileName?: string
}

function extractBaseName(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, '/')
  const parts = normalized.split('/')
  return (parts[parts.length - 1] ?? '').trim()
}

// Top-level error boundary: never let an exception crash the serverless function
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    await handleCallbackRequest(req, res)
  } catch (err) {
    if (!res.writableEnded) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error.' })
    }
  }
}

async function handleCallbackRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }

  const reqUrl = new URL(req.url ?? '/', 'http://localhost')
  let body: CallbackBody = {}
  if (req.method === 'POST') {
    try {
      body = await readJsonBody<CallbackBody>(req)
    } catch {
      body = {}
    }
  }

  const event = (reqUrl.searchParams.get('event') ?? body.event ?? '').trim()
  const sig = (reqUrl.searchParams.get('sig') ?? body.sig ?? '').trim()

  if (event === 'sheetLink') {
    const reportId = (reqUrl.searchParams.get('reportId') ?? body.reportId ?? '').trim()
    if (!reportId) {
      sendJson(res, 400, { error: 'Missing reportId.' })
      return
    }
    const validSig = await verifyOneDriveCallback(`sheetLink:${reportId}`, sig)
    if (!validSig) {
      sendJson(res, 403, { error: 'Invalid callback signature.' })
      return
    }

    const rawWebUrl = (reqUrl.searchParams.get('webUrl') ?? body.webUrl ?? '').trim()
    const validUrl = isValidSheetFileUrl(rawWebUrl)
    if (!validUrl) {
      sendJson(res, 400, {
        error: 'webUrl must be an HTTPS Excel file link (not a OneDrive folder link).',
      })
      return
    }

    const record = await getShareRecordByReportId(reportId)
    if (!record) {
      sendJson(res, 404, { error: 'Report not found.' })
      return
    }

    const nowIso = new Date().toISOString()
    await saveShareRecord({
      ...record,
      report: {
        ...record.report,
        sheetViewUrl: validUrl,
        updatedAt: nowIso,
      },
      updatedAt: nowIso,
    })

    sendJson(res, 200, {
      ok: true,
      event: 'sheetLink',
      reportId,
      sheetViewUrl: validUrl,
    })
    return
  }

  if (event === 'fileDeleted') {
    const validSig = await verifyOneDriveCallback('fileDeleted', sig)
    if (!validSig) {
      sendJson(res, 403, { error: 'Invalid callback signature.' })
      return
    }

    const rawFileName = (reqUrl.searchParams.get('fileName') ?? body.fileName ?? '').trim()
    const baseName = extractBaseName(rawFileName)
    const lowerName = baseName.toLowerCase()

    if (
      !baseName ||
      baseName.startsWith('.') ||
      baseName.startsWith('~$') ||
      lowerName === '.mss-sync.json' ||
      !lowerName.endsWith('.xlsx')
    ) {
      sendJson(res, 200, { ok: true, ignored: true })
      return
    }

    if (await isFileDeleteEchoSuppressed(baseName)) {
      sendJson(res, 200, { ok: true, ignored: 'app_initiated' })
      return
    }

    const allRecords = await listAllShareRecords()
    const deletedReportIds: string[] = []
    for (const rec of allRecords) {
      const candidateFileName = (
        rec.lastSyncedFileName || buildServerReportExcel(rec.report).fileName
      )
        .trim()
        .toLowerCase()
      if (candidateFileName === lowerName) {
        await recordDeletedReportTombstone(rec.reportId, rec.creatorHash, rec.jiraOwnerHash)
        await deleteShareRecord(rec.reportId)
        deletedReportIds.push(rec.reportId)
      }
    }

    sendJson(res, 200, {
      ok: true,
      event: 'fileDeleted',
      fileName: baseName,
      deletedReportIds,
    })
    return
  }

  sendJson(res, 400, { error: 'Unsupported callback event.' })
}

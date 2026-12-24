import type { ReportDocument, SupportRecord } from '../types/report'

export interface ShareManageStatus {
  exists?: boolean
  active: boolean
  token: string | null
  viewActive?: boolean
  viewToken?: string | null
  version: number
  updatedAt: string | null
  hasPasscode?: boolean
  viewHasPasscode?: boolean
  webhookConfigured: boolean
  defaultSheetViewUrl?: string
  deleteCallbackUrl?: string
  requiresOwnerKey?: boolean
  creatorKey?: string
}

export interface OwnerManagedReportItem {
  report: ReportDocument
  status: ShareManageStatus
}

export interface SharedReportSnapshot {
  report: ReportDocument
  version: number
  updatedAt: string
  webhookConfigured: boolean
  defaultSheetViewUrl?: string
  hasPasscode?: boolean
  accessMode?: 'edit' | 'view'
  merged?: boolean
  syncedToFlow?: boolean
  flowError?: boolean
  flowMessage?: string
}

export interface ShareArtifactPayload {
  fileName: string
  excelBase64?: string
  totalTime?: string
}

export class ShareConflictError extends Error {
  readonly report: ReportDocument
  readonly version: number

  constructor(message: string, report: ReportDocument, version: number) {
    super(message)
    this.name = 'ShareConflictError'
    this.report = report
    this.version = version
  }
}

export class ShareRevokedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ShareRevokedError'
  }
}

export class SharePasscodeRequiredError extends Error {
  readonly clientName?: string

  constructor(message: string, clientName?: string) {
    super(message)
    this.name = 'SharePasscodeRequiredError'
    this.clientName = clientName
  }
}

export class ShareOwnerAuthError extends Error {
  readonly webhookConfigured: boolean

  constructor(message: string, webhookConfigured = false) {
    super(message)
    this.name = 'ShareOwnerAuthError'
    this.webhookConfigured = webhookConfigured
  }
}

function ownerHeaders(creatorKey?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (creatorKey && creatorKey.trim()) {
    headers['x-creator-key'] = creatorKey.trim()
  }
  return headers
}

function getClientOrigin(): string | undefined {
  return typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : undefined
}

async function parseErrorBody(
  res: Response,
  fallback: string,
): Promise<{
  error: string
  passcodeRequired?: boolean
  clientName?: string
  webhookConfigured?: boolean
}> {
  try {
    const data = (await res.json()) as {
      error?: string
      passcodeRequired?: boolean
      clientName?: string
      webhookConfigured?: boolean
    }
    return {
      error: data?.error || fallback,
      passcodeRequired: data?.passcodeRequired,
      clientName: data?.clientName,
      webhookConfigured: data?.webhookConfigured,
    }
  } catch {
    return { error: fallback }
  }
}

export async function ownerLogin(
  passphrase: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ ok: boolean; webhookConfigured?: boolean }> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'ownerLogin',
      passphrase,
      clientOrigin: getClientOrigin(),
    }),
  })
  if (!res.ok) {
    const info = await parseErrorBody(res, `Owner authentication failed (HTTP ${res.status}).`)
    if (res.status === 401) {
      throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
    }
    throw new Error(info.error)
  }
  return (await res.json()) as { ok: boolean; webhookConfigured?: boolean }
}

export async function ownerLogout(fetchFn: typeof fetch = globalThis.fetch): Promise<void> {
  await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'ownerLogout', clientOrigin: getClientOrigin() }),
  }).catch(() => {})
}

export async function listMyServerReports(
  params: { creatorKey?: string; jiraIdentity?: string } = {},
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{
  creatorKey?: string
  webhookConfigured: boolean
  defaultSheetViewUrl?: string
  deleteCallbackUrl?: string
  deletedReportIds?: string[]
  items: OwnerManagedReportItem[]
}> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(params.creatorKey),
    body: JSON.stringify({
      action: 'listMyReports',
      jiraIdentity: params.jiraIdentity,
      clientOrigin: getClientOrigin(),
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to load your reports (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as {
    creatorKey?: string
    webhookConfigured: boolean
    defaultSheetViewUrl?: string
    deleteCallbackUrl?: string
    deletedReportIds?: string[]
    items: OwnerManagedReportItem[]
  }
}

export async function ensureOwnerServerSheet(
  params: {
    report: ReportDocument
    fileName?: string
    creatorKey?: string
    jiraIdentity?: string
  },
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ creatorKey?: string; ok: boolean; synced: boolean }> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(params.creatorKey),
    body: JSON.stringify({
      action: 'ensureSheet',
      reportId: params.report.id,
      report: params.report,
      fileName: params.fileName,
      jiraIdentity: params.jiraIdentity,
      clientOrigin: getClientOrigin(),
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to ensure OneDrive sheet (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as { creatorKey?: string; ok: boolean; synced: boolean }
}

export async function ensureSharedServerSheet(
  token: string,
  ownerKey?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ ok: boolean; synced: boolean; version?: number }> {
  const res = await fetchFn(`/api/share?token=${encodeURIComponent(token)}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(ownerKey),
    body: JSON.stringify({ action: 'ensureSheet' }),
  })
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to ensure shared sheet (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as { ok: boolean; synced: boolean; version?: number }
}

export async function saveOwnerServerReport(
  params: {
    report: ReportDocument
    fileName?: string
    totalTime?: string
    skipOneDriveFlow?: boolean
    creatorKey?: string
    jiraIdentity?: string
  },
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ creatorKey?: string; ok: boolean; synced: boolean; message?: string }> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(params.creatorKey),
    body: JSON.stringify({
      action: 'saveReport',
      reportId: params.report.id,
      report: params.report,
      fileName: params.fileName,
      totalTime: params.totalTime,
      skipOneDriveFlow: params.skipOneDriveFlow,
      jiraIdentity: params.jiraIdentity,
      clientOrigin: getClientOrigin(),
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to save report (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as { creatorKey?: string; ok: boolean; synced: boolean; message?: string }
}

export async function deleteOwnerServerReport(
  params: { reportId: string; fileName?: string; creatorKey?: string; jiraIdentity?: string },
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ ok: boolean; deletedInOneDrive?: boolean }> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(params.creatorKey),
    body: JSON.stringify({
      action: 'deleteReport',
      reportId: params.reportId,
      fileName: params.fileName,
      jiraIdentity: params.jiraIdentity,
      clientOrigin: getClientOrigin(),
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to delete report (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as { ok: boolean; deletedInOneDrive?: boolean }
}

export async function getShareStatus(
  reportId: string,
  creatorKey?: string,
  fetchFn: typeof fetch = globalThis.fetch,
  jiraIdentity?: string,
): Promise<ShareManageStatus> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(creatorKey),
    body: JSON.stringify({
      action: 'status',
      reportId,
      jiraIdentity,
      clientOrigin: getClientOrigin(),
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Invalid or missing owner key.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to load share status (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as ShareManageStatus
}

export async function createShareLink(
  report: ReportDocument,
  creatorKey?: string,
  passcode?: string,
  artifact?: ShareArtifactPayload,
  fetchFn: typeof fetch = globalThis.fetch,
  jiraIdentity?: string,
): Promise<ShareManageStatus> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(creatorKey),
    body: JSON.stringify({
      action: 'create',
      reportId: report.id,
      report,
      passcode,
      jiraIdentity,
      clientOrigin: getClientOrigin(),
      ...(artifact ?? {}),
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to create share link (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as ShareManageStatus
}

export async function regenerateShareLink(
  report: ReportDocument,
  creatorKey?: string,
  passcode?: string,
  artifact?: ShareArtifactPayload,
  fetchFn: typeof fetch = globalThis.fetch,
  jiraIdentity?: string,
): Promise<ShareManageStatus> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(creatorKey),
    body: JSON.stringify({
      action: 'regenerate',
      reportId: report.id,
      report,
      passcode,
      jiraIdentity,
      clientOrigin: getClientOrigin(),
      ...(artifact ?? {}),
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to regenerate share link (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as ShareManageStatus
}

export async function updateSharePasscode(
  reportId: string,
  passcode: string,
  ownerKey?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<ShareManageStatus> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(ownerKey),
    body: JSON.stringify({ action: 'setPasscode', reportId, passcode }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to update passcode (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as ShareManageStatus
}

export async function revokeShareLink(
  reportId: string,
  ownerKey?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<ShareManageStatus> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(ownerKey),
    body: JSON.stringify({ action: 'revoke', reportId }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to revoke share link (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as ShareManageStatus
}

export async function createViewShareLink(
  report: ReportDocument,
  creatorKey?: string,
  passcode?: string,
  fetchFn: typeof fetch = globalThis.fetch,
  jiraIdentity?: string,
): Promise<ShareManageStatus> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(creatorKey),
    body: JSON.stringify({
      action: 'createView',
      reportId: report.id,
      report,
      passcode,
      jiraIdentity,
      clientOrigin: getClientOrigin(),
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to create view-only link (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as ShareManageStatus
}

export async function regenerateViewShareLink(
  report: ReportDocument,
  creatorKey?: string,
  passcode?: string,
  fetchFn: typeof fetch = globalThis.fetch,
  jiraIdentity?: string,
): Promise<ShareManageStatus> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(creatorKey),
    body: JSON.stringify({
      action: 'regenerateView',
      reportId: report.id,
      report,
      passcode,
      jiraIdentity,
      clientOrigin: getClientOrigin(),
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to regenerate view-only link (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as ShareManageStatus
}

export async function updateViewSharePasscode(
  reportId: string,
  passcode: string,
  ownerKey?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<ShareManageStatus> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(ownerKey),
    body: JSON.stringify({ action: 'setViewPasscode', reportId, passcode }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to update view-only passcode (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as ShareManageStatus
}

export async function revokeViewShareLink(
  reportId: string,
  ownerKey?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<ShareManageStatus> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(ownerKey),
    body: JSON.stringify({ action: 'revokeView', reportId }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to revoke view-only link (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as ShareManageStatus
}

export async function setDefaultServerSheetViewUrl(
  params: { defaultSheetViewUrl: string; creatorKey?: string; jiraIdentity?: string },
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ creatorKey?: string; ok: boolean; defaultSheetViewUrl: string }> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(params.creatorKey),
    body: JSON.stringify({
      action: 'setDefaultSheetViewUrl',
      defaultSheetViewUrl: params.defaultSheetViewUrl,
      jiraIdentity: params.jiraIdentity,
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Owner authentication required.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to save OneDrive sheet link (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as { creatorKey?: string; ok: boolean; defaultSheetViewUrl: string }
}

export async function setLocalServerWebhook(
  webhookUrl: string,
  folderPath: string,
  ownerKey?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ ok: boolean; webhookConfigured: boolean }> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(ownerKey),
    body: JSON.stringify({ action: 'setLocalWebhook', webhookUrl, folderPath }),
  })
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to save hidden webhook (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as { ok: boolean; webhookConfigured: boolean }
}

export async function pushServerOneDriveReport(
  params: {
    report: ReportDocument
    fileName?: string
    excelBase64?: string
    totalTime?: string
  },
  ownerKey?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<{ ok: boolean; synced: boolean; message: string }> {
  const res = await fetchFn('/api/share/manage', {
    method: 'POST',
    credentials: 'same-origin',
    headers: ownerHeaders(ownerKey),
    body: JSON.stringify({
      action: 'pushOneDrive',
      report: params.report,
      fileName: params.fileName,
      excelBase64: params.excelBase64,
      totalTime: params.totalTime,
    }),
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Invalid or missing owner key.')
    throw new ShareOwnerAuthError(info.error, Boolean(info.webhookConfigured))
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to push report to OneDrive (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as { ok: boolean; synced: boolean; message: string }
}

export async function fetchSharedReport(
  token: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<SharedReportSnapshot> {
  const res = await fetchFn(`/api/share?token=${encodeURIComponent(token)}`, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Passcode required to access this shared report.')
    throw new SharePasscodeRequiredError(info.error, info.clientName)
  }
  if (res.status === 403 || res.status === 404) {
    const info = await parseErrorBody(res, 'This share link is invalid or has been revoked.')
    throw new ShareRevokedError(info.error)
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to load shared report (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as SharedReportSnapshot
}

export async function fetchSharedReportIfChanged(
  token: string,
  sinceVersion: number,
  ownerKey?: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<
  | {
      unchanged: true
      version: number
      updatedAt?: string
      webhookConfigured?: boolean
      defaultSheetViewUrl?: string
      sheetViewUrl?: string
    }
  | ({ unchanged?: false } & SharedReportSnapshot)
> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (ownerKey && ownerKey.trim()) {
    headers['x-creator-key'] = ownerKey.trim()
  }
  const res = await fetchFn(
    `/api/share?token=${encodeURIComponent(token)}&sinceVersion=${encodeURIComponent(String(sinceVersion))}`,
    {
      method: 'GET',
      credentials: 'same-origin',
      headers,
    },
  )
  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Passcode required to access this shared report.')
    throw new SharePasscodeRequiredError(info.error, info.clientName)
  }
  if (res.status === 403 || res.status === 404) {
    const info = await parseErrorBody(res, 'This share link is invalid or has been revoked.')
    throw new ShareRevokedError(info.error)
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to poll shared report (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as
    | {
        unchanged: true
        version: number
        updatedAt?: string
        webhookConfigured?: boolean
        defaultSheetViewUrl?: string
        sheetViewUrl?: string
      }
    | ({ unchanged?: false } & SharedReportSnapshot)
}

export async function verifySharedPasscode(
  token: string,
  passcode: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<SharedReportSnapshot> {
  const res = await fetchFn(`/api/share?token=${encodeURIComponent(token)}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  })
  if (res.status === 403 || res.status === 404) {
    const info = await parseErrorBody(res, 'This share link is invalid or has been revoked.')
    throw new ShareRevokedError(info.error)
  }
  if (res.status === 401 || res.status === 429) {
    const info = await parseErrorBody(res, 'Incorrect passcode.')
    throw new SharePasscodeRequiredError(info.error, info.clientName)
  }
  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to verify passcode (HTTP ${res.status}).`)
    throw new Error(info.error)
  }
  return (await res.json()) as SharedReportSnapshot
}

export async function pushSharedReport(
  params: {
    token: string
    expectedVersion: number
    report: ReportDocument
    baseRecords?: SupportRecord[]
    deletedRecordIds?: string[]
    ownerKey?: string
    fileName?: string
    excelBase64?: string
    totalTime?: string
    skipOneDriveFlow?: boolean
  },
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<SharedReportSnapshot> {
  const res = await fetchFn(`/api/share?token=${encodeURIComponent(params.token)}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: ownerHeaders(params.ownerKey),
    body: JSON.stringify({
      expectedVersion: params.expectedVersion,
      report: params.report,
      baseRecords: params.baseRecords,
      deletedRecordIds: params.deletedRecordIds,
      fileName: params.fileName,
      excelBase64: params.excelBase64,
      totalTime: params.totalTime,
      skipOneDriveFlow: params.skipOneDriveFlow,
    }),
  })

  if (res.status === 401) {
    const info = await parseErrorBody(res, 'Passcode verification required.')
    throw new SharePasscodeRequiredError(info.error, info.clientName)
  }

  if (res.status === 403) {
    const info = await parseErrorBody(res, 'This share link is invalid or has been revoked.')
    throw new ShareRevokedError(info.error)
  }

  if (res.status === 409) {
    const data = (await res.json()) as {
      error?: string
      report: ReportDocument
      version: number
    }
    throw new ShareConflictError(
      data.error || 'Report was updated by another user. Loaded latest version.',
      data.report,
      data.version,
    )
  }

  if (!res.ok) {
    const info = await parseErrorBody(res, `Failed to sync shared report (HTTP ${res.status}).`)
    throw new Error(info.error)
  }

  return (await res.json()) as SharedReportSnapshot
}

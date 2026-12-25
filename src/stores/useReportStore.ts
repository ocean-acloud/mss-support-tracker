import { computed, reactive, ref } from 'vue'
import type { downloadExcelReport as DownloadExcelReportFn } from '../services/excelExportService'
import {
  JiraSessionService,
  jiraSessionService as defaultJiraService,
} from '../services/jiraSessionService'
import { pushReportToOneDrive, validateOneDriveConfig } from '../services/oneDriveService'
import {
  ShareConflictError,
  ShareOwnerAuthError,
  SharePasscodeRequiredError,
  ShareRevokedError,
  createShareLink as apiCreateShareLink,
  createViewShareLink as apiCreateViewShareLink,
  deleteOwnerServerReport as apiDeleteOwnerServerReport,
  ensureOwnerServerSheet as apiEnsureOwnerServerSheet,
  ensureSharedServerSheet as apiEnsureSharedServerSheet,
  fetchSharedReport as apiFetchSharedReport,
  fetchSharedReportIfChanged as apiFetchSharedReportIfChanged,
  getShareStatus as apiGetShareStatus,
  listMyServerReports as apiListMyServerReports,
  ownerLogin as apiOwnerLogin,
  pushServerOneDriveReport as apiPushServerOneDriveReport,
  pushSharedReport as apiPushSharedReport,
  regenerateShareLink as apiRegenerateShareLink,
  regenerateViewShareLink as apiRegenerateViewShareLink,
  revokeShareLink as apiRevokeShareLink,
  revokeViewShareLink as apiRevokeViewShareLink,
  saveOwnerServerReport as apiSaveOwnerServerReport,
  setDefaultServerSheetViewUrl as apiSetDefaultServerSheetViewUrl,
  setLocalServerWebhook as apiSetLocalServerWebhook,
  updateSharePasscode as apiUpdateSharePasscode,
  updateViewSharePasscode as apiUpdateViewSharePasscode,
  verifySharedPasscode as apiVerifySharedPasscode,
  type ShareManageStatus,
  type SharedReportSnapshot,
} from '../services/shareService'
import {
  clearCachedJiraTickets,
  createDefaultReport,
  loadCachedJiraTickets,
  loadPersistedState,
  saveCachedJiraTickets,
  savePersistedState,
} from '../services/storageService'
import {
  DEFAULT_CATEGORIES,
  type JiraDateRange,
  type JiraSessionInfo,
  type JiraSpace,
  type JiraTicket,
  type LockState,
  type OneDriveConfig,
  type ReportDocument,
  type SupportRecord,
  type SupportRecordDraft,
  type ToastMessage,
} from '../types/report'
import { buildDirectOneDriveSheetUrl, buildReportFileName } from '../utils/fileName'
import { accumulateElapsedTime, formatMinutes, sumMinutes } from '../utils/time'

export interface ShareClient {
  getShareStatus: typeof apiGetShareStatus
  listMyServerReports?: typeof apiListMyServerReports
  saveOwnerServerReport?: typeof apiSaveOwnerServerReport
  ensureOwnerServerSheet?: typeof apiEnsureOwnerServerSheet
  ensureSharedServerSheet?: typeof apiEnsureSharedServerSheet
  deleteOwnerServerReport?: typeof apiDeleteOwnerServerReport
  createShareLink: typeof apiCreateShareLink
  createViewShareLink?: typeof apiCreateViewShareLink
  regenerateShareLink: typeof apiRegenerateShareLink
  regenerateViewShareLink?: typeof apiRegenerateViewShareLink
  updateSharePasscode: typeof apiUpdateSharePasscode
  updateViewSharePasscode?: typeof apiUpdateViewSharePasscode
  revokeShareLink: typeof apiRevokeShareLink
  revokeViewShareLink?: typeof apiRevokeViewShareLink
  setDefaultServerSheetViewUrl?: typeof apiSetDefaultServerSheetViewUrl
  setLocalServerWebhook: typeof apiSetLocalServerWebhook
  fetchSharedReport: typeof apiFetchSharedReport
  fetchSharedReportIfChanged?: typeof apiFetchSharedReportIfChanged
  ownerLogin?: typeof apiOwnerLogin
  verifySharedPasscode: typeof apiVerifySharedPasscode
  pushSharedReport: typeof apiPushSharedReport
  pushServerOneDriveReport: typeof apiPushServerOneDriveReport
}

export interface ReportStoreOptions {
  storage?: Storage
  jiraService?: JiraSessionService
  oneDriveUploader?: typeof pushReportToOneDrive
  excelDownloader?: typeof DownloadExcelReportFn
  shareToken?: string | null
  shareClient?: Partial<ShareClient>
  autoSyncDebounceMs?: number
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function readShareTokenFromLocation(): string {
  if (typeof window === 'undefined') return ''
  const rawHash = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash
  if (rawHash) {
    const hashParams = new URLSearchParams(rawHash)
    const fromHash = (hashParams.get('share') ?? '').trim()
    if (fromHash) return fromHash
  }
  // Migrate legacy ?share= query token into #share= hash so it is kept out of URLs/Referer
  const queryParams = new URLSearchParams(window.location.search)
  const fromQuery = (queryParams.get('share') ?? '').trim()
  if (fromQuery) {
    const url = new URL(window.location.href)
    url.searchParams.delete('share')
    url.hash = `share=${encodeURIComponent(fromQuery)}`
    window.history.replaceState({}, '', url.toString())
    return fromQuery
  }
  return ''
}

export function createReportStore(options: ReportStoreOptions = {}) {
  const storage = options.storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined)
  const jiraService = options.jiraService ?? defaultJiraService
  const oneDriveUploader = options.oneDriveUploader ?? pushReportToOneDrive
  const injectedExcelDownloader = options.excelDownloader
  const shareApi: ShareClient = {
    getShareStatus: options.shareClient?.getShareStatus ?? apiGetShareStatus,
    listMyServerReports:
      options.shareClient?.listMyServerReports ??
      (options.shareClient ? undefined : apiListMyServerReports),
    saveOwnerServerReport:
      options.shareClient?.saveOwnerServerReport ??
      (options.shareClient ? undefined : apiSaveOwnerServerReport),
    ensureOwnerServerSheet:
      options.shareClient?.ensureOwnerServerSheet ??
      (options.shareClient ? undefined : apiEnsureOwnerServerSheet),
    ensureSharedServerSheet:
      options.shareClient?.ensureSharedServerSheet ??
      (options.shareClient ? undefined : apiEnsureSharedServerSheet),
    deleteOwnerServerReport:
      options.shareClient?.deleteOwnerServerReport ??
      (options.shareClient ? undefined : apiDeleteOwnerServerReport),
    createShareLink: options.shareClient?.createShareLink ?? apiCreateShareLink,
    createViewShareLink:
      options.shareClient?.createViewShareLink ??
      (options.shareClient ? undefined : apiCreateViewShareLink),
    regenerateShareLink: options.shareClient?.regenerateShareLink ?? apiRegenerateShareLink,
    regenerateViewShareLink:
      options.shareClient?.regenerateViewShareLink ??
      (options.shareClient ? undefined : apiRegenerateViewShareLink),
    updateSharePasscode: options.shareClient?.updateSharePasscode ?? apiUpdateSharePasscode,
    updateViewSharePasscode:
      options.shareClient?.updateViewSharePasscode ??
      (options.shareClient ? undefined : apiUpdateViewSharePasscode),
    revokeShareLink: options.shareClient?.revokeShareLink ?? apiRevokeShareLink,
    revokeViewShareLink:
      options.shareClient?.revokeViewShareLink ??
      (options.shareClient ? undefined : apiRevokeViewShareLink),
    setDefaultServerSheetViewUrl:
      options.shareClient?.setDefaultServerSheetViewUrl ??
      (options.shareClient ? undefined : apiSetDefaultServerSheetViewUrl),
    ownerLogin:
      options.shareClient?.ownerLogin ??
      (options.shareClient ? undefined : apiOwnerLogin),
    setLocalServerWebhook: options.shareClient?.setLocalServerWebhook ?? apiSetLocalServerWebhook,
    fetchSharedReport: options.shareClient?.fetchSharedReport ?? apiFetchSharedReport,
    fetchSharedReportIfChanged:
      options.shareClient?.fetchSharedReportIfChanged ??
      (options.shareClient?.fetchSharedReport ? undefined : apiFetchSharedReportIfChanged),
    verifySharedPasscode: options.shareClient?.verifySharedPasscode ?? apiVerifySharedPasscode,
    pushSharedReport: options.shareClient?.pushSharedReport ?? apiPushSharedReport,
    pushServerOneDriveReport:
      options.shareClient?.pushServerOneDriveReport ?? apiPushServerOneDriveReport,
  }

  const initialShareToken =
    options.shareToken !== undefined
      ? (options.shareToken ?? '').trim()
      : readShareTokenFromLocation()

  const initial = loadPersistedState(storage)

  const reports = ref<ReportDocument[]>(initial.reports)
  const activeReportId = ref<string>(initial.activeReportId)
  const selectedSpace = ref<string>(initial.selectedSpace)
  const selectedCompany = ref<string>(initial.selectedCompany)
  const jiraDateRange = ref<JiraDateRange>(initial.jiraDateRange ?? '90d')
  const jiraCompanyScope = ref<string>(
    initial.selectedCompany && initial.selectedCompany !== 'ALL' ? initial.selectedCompany : 'ALL',
  )
  const isLoadingMoreJira = ref<boolean>(false)
  const oneDriveConfig = ref<OneDriveConfig>(initial.oneDriveConfig)

  const shareToken = ref<string>(initialShareToken)
  const shareAccessMode = ref<'edit' | 'view'>('edit')
  const isSharedMode = computed<boolean>(() => Boolean(shareToken.value))
  const isReadOnlyShared = computed<boolean>(
    () => isSharedMode.value && shareAccessMode.value === 'view',
  )
  const sharedReport = ref<ReportDocument | null>(null)
  const shareVersion = ref<number>(0)
  const shareStatus = ref<'idle' | 'loading' | 'passcode_required' | 'active' | 'revoked' | 'error'>(
    initialShareToken ? 'loading' : 'idle',
  )
  const shareError = ref<string | null>(null)
  const sharePasscodeClientName = ref<string>('')
  const shareHasPasscode = ref<boolean>(false)
  const shareWebhookConfigured = ref<boolean>(false)
  const defaultSheetViewUrl = ref<string>(initial.defaultSheetViewUrl ?? '')
  const deleteCallbackUrl = ref<string>('')
  const cachedJiraSiteUrl = ref<string>(initial.cachedJiraSiteUrl ?? '')
  const cachedJiraCompanies = ref<string[]>(initial.cachedJiraCompaniesV2 ?? [])
  const cachedJiraSpaces = ref<JiraSpace[]>(initial.cachedJiraSpaces ?? [])
  const locallyDeletedIds = new Set<string>()
  const shareUpdatedAt = ref<string | null>(null)
  const deferredRemoteSnapshot = ref<SharedReportSnapshot | null>(null)
  const ownerShareStatus = ref<ShareManageStatus | null>(null)
  const reportShareStatuses = ref<Record<string, ShareManageStatus>>({})
  const ownerAuthRequired = ref<boolean>(false)
  const ownerAuthError = ref<string | null>(null)
  const isUnlockingOwner = ref<boolean>(false)

  function loadOrCreateCreatorKey(): string {
    const existing = (storage?.getItem('mss_creator_key') ?? '').trim()
    if (/^ck_[A-Za-z0-9_-]{20,80}$/.test(existing)) {
      return existing
    }
    const bytes = new Uint8Array(24)
    if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
      globalThis.crypto.getRandomValues(bytes)
    } else {
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = Math.floor(Math.random() * 256)
      }
    }
    const encoded = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
    const generated = `ck_${encoded}`
    try {
      storage?.setItem('mss_creator_key', generated)
    } catch {
      // Ignore storage unavailable errors
    }
    return generated
  }

  const ownerKey = ref<string>(loadOrCreateCreatorKey())
  const isAutoSyncingOneDrive = ref<boolean>(false)
  const baseSharedRecords = ref<SupportRecord[]>([])
  const pendingDeletedRecordIds = new Set<string>()
  const autoSyncDebounceMs = options.autoSyncDebounceMs ?? 120

  const locks = reactive<LockState>({
    editingRecordId: null,
    isExporting: false,
    isSyncingOneDrive: false,
    isFetchingJira: false,
    isImportingJira: false,
    isSyncingShare: false,
  })

  const jiraSession = ref<JiraSessionInfo>({
    status: 'idle',
  })
  const jiraSpaces = ref<JiraSpace[]>([])
  const jiraCompanies = ref<string[]>([])
  const jiraTickets = ref<JiraTicket[]>([])
  const toasts = ref<ToastMessage[]>([])
  const nowMs = ref<number>(Date.now())

  let tickerHandle: ReturnType<typeof setInterval> | null = null
  let autoOneDriveTimer: ReturnType<typeof setTimeout> | null = null
  let pendingAutoOneDriveReportId: string | null = null
  let pendingSharedSync = false
  let pendingSharedSkipFlow = true
  let deferredToastVersion = 0
  const isSyncingSharedInFlight = ref<boolean>(false)
  let isPollingShare = false
  let isSyncingMyReports = false
  let lastSyncedJiraIdentity = ''
  const ensuredSheetTimestamps = new Map<string, number>()
  let jiraFetchGeneration = 0
  let lastCompleteFetchKey = ''

  const shareBroadcast =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mss_share_sync') : null

  function notifySharePeers() {
    try {
      shareBroadcast?.postMessage({ ts: Date.now() })
    } catch {
      // BroadcastChannel closed or unavailable
    }
  }

  function isTextInputFocused(): boolean {
    if (typeof document === 'undefined') return false
    const tag = document.activeElement?.tagName?.toLowerCase()
    return tag === 'input' || tag === 'textarea'
  }

  function describeRemoteDiff(
    prev: ReportDocument | null,
    next: ReportDocument,
    nextVersion: number,
  ): { title: string; detail: string } {
    if (!prev) {
      return { title: 'Shared report loaded', detail: `Synced v${nextVersion}` }
    }

    const prevById = new Map(prev.records.map((r) => [r.id, r]))
    const nextById = new Map(next.records.map((r) => [r.id, r]))

    const added: SupportRecord[] = []
    const removed: SupportRecord[] = []
    const timerStarted: SupportRecord[] = []
    const timerStopped: SupportRecord[] = []
    const edited: SupportRecord[] = []

    for (const nRec of next.records) {
      const pRec = prevById.get(nRec.id)
      if (!pRec) {
        added.push(nRec)
        continue
      }
      if (!pRec.timerStartedAt && nRec.timerStartedAt !== null) {
        timerStarted.push(nRec)
      } else if (pRec.timerStartedAt !== null && nRec.timerStartedAt === null) {
        timerStopped.push(nRec)
      } else if (
        pRec.serviceType !== nRec.serviceType ||
        pRec.category !== nRec.category ||
        pRec.subCategory !== nRec.subCategory ||
        pRec.taskDescription !== nRec.taskDescription ||
        pRec.itemApplication !== nRec.itemApplication ||
        pRec.engineer !== nRec.engineer ||
        pRec.minutes !== nRec.minutes ||
        pRec.ticketNo !== nRec.ticketNo
      ) {
        edited.push(nRec)
      }
    }

    for (const pRec of prev.records) {
      if (!nextById.has(pRec.id)) removed.push(pRec)
    }

    const labelOf = (r: SupportRecord) => r.ticketNo || r.taskDescription || 'entry'

    if (added.length === 1 && removed.length === 0 && edited.length === 0 && timerStarted.length === 0 && timerStopped.length === 0) {
      return {
        title: 'Shared report updated',
        detail: `Record added (${labelOf(added[0])}) · v${nextVersion}`,
      }
    }
    if (added.length > 1 && removed.length === 0 && edited.length === 0) {
      return {
        title: 'Shared report updated',
        detail: `${added.length} records added · v${nextVersion}`,
      }
    }
    if (removed.length === 1 && added.length === 0 && edited.length === 0) {
      return {
        title: 'Shared report updated',
        detail: `Record removed (${labelOf(removed[0])}) · v${nextVersion}`,
      }
    }
    if (timerStarted.length === 1 && added.length === 0 && removed.length === 0 && edited.length === 0) {
      return {
        title: 'Shared report updated',
        detail: `Timer started on ${labelOf(timerStarted[0])} · v${nextVersion}`,
      }
    }
    if (timerStopped.length === 1 && added.length === 0 && removed.length === 0 && edited.length === 0) {
      return {
        title: 'Shared report updated',
        detail: `Timer stopped on ${labelOf(timerStopped[0])} (${formatMinutes(timerStopped[0].minutes)}) · v${nextVersion}`,
      }
    }
    if (edited.length === 1 && added.length === 0 && removed.length === 0) {
      return {
        title: 'Shared report updated',
        detail: `Updated ${labelOf(edited[0])} · v${nextVersion}`,
      }
    }
    if (
      prev.clientName !== next.clientName ||
      prev.reportPeriod !== next.reportPeriod ||
      prev.title !== next.title
    ) {
      return {
        title: 'Shared report updated',
        detail: `Report details updated · v${nextVersion}`,
      }
    }
    return {
      title: 'Shared report updated',
      detail: `Synced latest changes · v${nextVersion}`,
    }
  }

  function clearAutoOneDriveTimer() {
    if (autoOneDriveTimer !== null) {
      clearTimeout(autoOneDriveTimer)
      autoOneDriveTimer = null
    }
  }

  function cloneRecordsSnapshot(recs: ReadonlyArray<SupportRecord>): SupportRecord[] {
    return recs.map((r) => ({ ...r }))
  }

  function currentJiraIdentity(): string | undefined {
    if (jiraSession.value.status !== 'connected') return undefined
    const user = (jiraSession.value.userEmail || jiraSession.value.userDisplayName || '').trim().toLowerCase()
    const site = (jiraSession.value.siteUrl || '').trim().toLowerCase()
    if (!user || !site) return undefined
    return `${user}::${site}`
  }

  function rememberCreatorKey(key: string | undefined) {
    if (!key || !/^ck_[A-Za-z0-9_-]{20,80}$/.test(key)) return
    ownerKey.value = key
    try {
      storage?.setItem('mss_creator_key', key)
    } catch {
      // Ignore storage unavailable errors
    }
  }

  const effectiveSheetViewUrl = computed<string>(() => {
    const rep = activeReport.value
    const repUrl = (rep?.sheetViewUrl ?? '').trim()
    if (/^https:\/\/.+/i.test(repUrl) && !/\/:f:\//i.test(repUrl)) return repUrl

    const defUrl = defaultSheetViewUrl.value.trim()
    if (rep && defUrl && (rep.clientName.trim() || rep.records.length > 0)) {
      const fileName = buildReportFileName(rep, oneDriveConfig.value.fileNamePrefix)
      return buildDirectOneDriveSheetUrl(defUrl, fileName)
    }
    return ''
  })

  function extractCompaniesFromTickets(tickets: ReadonlyArray<JiraTicket>): string[] {
    const found: string[] = []
    for (const t of tickets) {
      if (Array.isArray(t.companies) && t.companies.length > 0) {
        for (const c of t.companies) {
          if (c && c.trim()) found.push(c.trim())
        }
      } else if (t.company && t.company.trim()) {
        found.push(t.company.trim())
      }
    }
    return found
  }

  function rememberDiscoveredJiraCompanies(
    companies: ReadonlyArray<string>,
    siteUrl?: string,
    replaceAll = false,
  ): void {
    const normalizedSite = (siteUrl ?? jiraSession.value.siteUrl ?? '').trim().toLowerCase()
    const siteChanged = Boolean(
      normalizedSite && cachedJiraSiteUrl.value && cachedJiraSiteUrl.value.toLowerCase() !== normalizedSite,
    )
    const baseList = siteChanged || replaceAll ? [] : cachedJiraCompanies.value
    const byLower = new Map<string, string>()
    for (const existing of baseList) {
      const trimmed = existing.trim()
      if (trimmed) byLower.set(trimmed.toLowerCase(), trimmed)
    }
    let changed = siteChanged || replaceAll
    if (normalizedSite && cachedJiraSiteUrl.value.toLowerCase() !== normalizedSite) {
      cachedJiraSiteUrl.value = normalizedSite
      changed = true
    }
    for (const raw of companies) {
      const trimmed = raw.trim()
      if (!trimmed) continue
      const key = trimmed.toLowerCase()
      if (!byLower.has(key)) {
        byLower.set(key, trimmed)
        changed = true
      }
    }
    const merged = Array.from(byLower.values()).sort((a, b) => a.localeCompare(b))
    if (changed) {
      cachedJiraCompanies.value = merged
      persist(false)
    }
    if (jiraSession.value.status === 'connected') {
      if (replaceAll) {
        jiraCompanies.value = merged
      } else {
        const liveByLower = new Map<string, string>()
        for (const c of jiraCompanies.value) {
          const trimmed = c.trim()
          if (trimmed) liveByLower.set(trimmed.toLowerCase(), trimmed)
        }
        for (const c of merged) {
          const key = c.toLowerCase()
          if (!liveByLower.has(key)) liveByLower.set(key, c)
        }
        jiraCompanies.value = Array.from(liveByLower.values()).sort((a, b) => a.localeCompare(b))
      }
    }
  }

  async function ensureActiveSheetInOneDrive(force = false): Promise<void> {
    if (typeof globalThis.fetch !== 'function') return
    if (
      isAutoSyncingOneDrive.value ||
      locks.isSyncingOneDrive ||
      isSyncingSharedInFlight.value ||
      pendingAutoOneDriveReportId !== null
    ) {
      return
    }
    const rep = activeReport.value
    if (!rep || (!rep.clientName.trim() && rep.records.length === 0)) return

    const fileName = buildReportFileName(rep, oneDriveConfig.value.fileNamePrefix)
    const sig = `${rep.id}::${fileName}::${rep.updatedAt}`
    if (!force && Date.now() - (ensuredSheetTimestamps.get(sig) ?? 0) < 20_000) {
      return
    }
    ensuredSheetTimestamps.set(sig, Date.now())

    if (isSharedMode.value) {
      if (
        shareStatus.value === 'active' &&
        shareToken.value &&
        shareWebhookConfigured.value &&
        shareApi.ensureSharedServerSheet
      ) {
        await shareApi.ensureSharedServerSheet(shareToken.value).catch(() => {})
      }
      return
    }

    if (ownerAuthRequired.value) return
    if (!oneDriveConfig.value.enabled && shareWebhookConfigured.value && shareApi.ensureOwnerServerSheet) {
      await shareApi
        .ensureOwnerServerSheet({
          report: rep,
          fileName,
          creatorKey: ownerKey.value,
          jiraIdentity: currentJiraIdentity(),
        })
        .catch((err) => {
          if (err instanceof ShareOwnerAuthError) {
            ownerAuthRequired.value = true
            shareWebhookConfigured.value = err.webhookConfigured
          }
        })
      return
    }

    if (oneDriveConfig.value.enabled && validateOneDriveConfig(oneDriveConfig.value) === null) {
      try {
        const { generateExcelBinary } = await import('../services/excelExportService')
        const artifact = generateExcelBinary(
          rep,
          oneDriveConfig.value.fileNamePrefix,
          jiraSession.value.siteUrl,
        )
        await oneDriveUploader(oneDriveConfig.value, {
          fileName: artifact.fileName,
          base64: artifact.base64,
          clientName: rep.clientName,
          reportPeriod: rep.reportPeriod,
          recordCount: rep.records.length,
          totalTime: formatMinutes(sumMinutes(rep.records)),
        })
      } catch {
        // Non-blocking background restore
      }
    }
  }

  function saveReportToServerQuietly(report: ReportDocument): void {
    if (isSharedMode.value || ownerAuthRequired.value || !shareApi.saveOwnerServerReport) return
    if (typeof globalThis.fetch !== 'function') return
    void shareApi
      .saveOwnerServerReport({
        report,
        creatorKey: ownerKey.value,
        jiraIdentity: currentJiraIdentity(),
        skipOneDriveFlow: true,
      })
      .then((res) => {
        rememberCreatorKey(res.creatorKey)
        notifySharePeers()
      })
      .catch((err) => {
        if (err instanceof ShareOwnerAuthError) {
          ownerAuthRequired.value = true
          shareWebhookConfigured.value = err.webhookConfigured
        }
      })
  }

  function updateReportSheetViewUrl(rawUrl: string): boolean {
    if (isSharedMode.value || isGloballyLocked.value) return false
    const trimmed = rawUrl.trim()
    if (trimmed && !/^https:\/\/.+/i.test(trimmed)) {
      pushToast('warning', 'Invalid link', 'OneDrive View-Only URL must start with https://')
      return false
    }
    if (trimmed && /\/:f:\//i.test(trimmed)) {
      pushToast(
        'warning',
        'Folder link detected',
        'Paste the Excel file Can-view link (:x:), not a folder link (:f:).',
      )
      return false
    }
    activeReport.value.sheetViewUrl = trimmed || undefined
    activeReport.value.updatedAt = new Date().toISOString()
    persist(true)
    pushToast(
      'success',
      trimmed ? 'Direct Excel sheet link saved' : 'Sheet link cleared',
      trimmed ? 'View Sheet now opens this .xlsx file directly.' : undefined,
      2500,
    )
    return true
  }

  async function updateDefaultSheetViewUrl(rawUrl: string): Promise<boolean> {
    if (isSharedMode.value || isGloballyLocked.value) return false
    const trimmed = rawUrl.trim()
    if (trimmed && !/^https:\/\/.+/i.test(trimmed)) {
      pushToast('warning', 'Invalid link', 'OneDrive View-Only URL must start with https://')
      return false
    }
    defaultSheetViewUrl.value = trimmed
    persist(false)
    if (shareApi.setDefaultServerSheetViewUrl && typeof globalThis.fetch === 'function') {
      try {
        const res = await shareApi.setDefaultServerSheetViewUrl({
          defaultSheetViewUrl: trimmed,
          creatorKey: ownerKey.value,
          jiraIdentity: currentJiraIdentity(),
        })
        rememberCreatorKey(res.creatorKey)
        defaultSheetViewUrl.value = res.defaultSheetViewUrl
        persist(false)
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to save default OneDrive link on server.'
        pushToast('warning', 'Saved locally only', msg)
        return true
      }
    }
    pushToast(
      'success',
      trimmed ? 'Default OneDrive link saved' : 'Default OneDrive link cleared',
      trimmed ? 'View Sheet now links directly to OneDrive for all reports.' : undefined,
      2500,
    )
    return true
  }

  function setReportStatus(reportId: string, status: ShareManageStatus) {
    if (status.creatorKey) {
      rememberCreatorKey(status.creatorKey)
    }
    if (typeof status.defaultSheetViewUrl === 'string') {
      defaultSheetViewUrl.value = status.defaultSheetViewUrl
    }
    if (typeof status.deleteCallbackUrl === 'string' && status.deleteCallbackUrl) {
      deleteCallbackUrl.value = status.deleteCallbackUrl
    }
    reportShareStatuses.value = {
      ...reportShareStatuses.value,
      [reportId]: status,
    }
    if (reportId === activeReport.value.id) {
      ownerShareStatus.value = status
    }
  }

  function canAutoPushUnsharedToOneDrive(): boolean {
    if (isSharedMode.value) return false
    if (ownerShareStatus.value?.active && ownerShareStatus.value.token) return false

    if (shareApi.saveOwnerServerReport) {
      return true
    }

    if (!oneDriveConfig.value.enabled && shareWebhookConfigured.value) {
      return true
    }

    if (oneDriveConfig.value.enabled && validateOneDriveConfig(oneDriveConfig.value) === null) {
      return true
    }

    return false
  }

  function scheduleAutoOneDrivePush(reportId: string = activeReport.value.id) {
    pendingAutoOneDriveReportId = reportId
    clearAutoOneDriveTimer()
    autoOneDriveTimer = setTimeout(() => {
      autoOneDriveTimer = null
      void flushAutoOneDrivePush()
    }, autoSyncDebounceMs)
  }

  async function flushAutoOneDrivePush(): Promise<void> {
    if (isAutoSyncingOneDrive.value || locks.isSyncingOneDrive || locks.isExporting) return
    const targetId = pendingAutoOneDriveReportId
    pendingAutoOneDriveReportId = null
    if (!targetId) return

    const targetReport = reports.value.find((r) => r.id === targetId) ?? activeReport.value
    if (!targetReport) return

    isAutoSyncingOneDrive.value = true
    try {
      const fileName = buildReportFileName(targetReport, oneDriveConfig.value.fileNamePrefix)
      const reportTotal = formatMinutes(sumMinutes(targetReport.records))

      if (shareApi.saveOwnerServerReport && !oneDriveConfig.value.enabled) {
        const res = await shareApi.saveOwnerServerReport({
          report: targetReport,
          fileName,
          totalTime: reportTotal,
          creatorKey: ownerKey.value,
          jiraIdentity: currentJiraIdentity(),
        })
        rememberCreatorKey(res.creatorKey)
        if (res.synced) {
          pushToast('success', 'Auto-saved to OneDrive', fileName, 2500)
      notifySharePeers()
        } else {
          pushToast('success', 'Saved to My Reports', targetReport.clientName || fileName, 2000)
        }
        return
      }

      if (!oneDriveConfig.value.enabled && shareWebhookConfigured.value) {
        await shareApi.pushServerOneDriveReport(
          {
            report: targetReport,
            fileName,
            totalTime: reportTotal,
          },
          ownerKey.value,
        )
      } else if (oneDriveConfig.value.enabled) {
        const { generateExcelBinary } = await import('../services/excelExportService')
        const artifact = generateExcelBinary(
          targetReport,
          oneDriveConfig.value.fileNamePrefix,
          jiraSession.value.siteUrl,
        )
        await oneDriveUploader(oneDriveConfig.value, {
          fileName: artifact.fileName,
          base64: artifact.base64,
          clientName: targetReport.clientName,
          reportPeriod: targetReport.reportPeriod,
          recordCount: targetReport.records.length,
          totalTime: reportTotal,
        })
      } else {
        return
      }
      pushToast('success', 'Auto-saved to OneDrive', fileName, 2500)
      notifySharePeers()
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
        if (ownerShareStatus.value) {
          ownerShareStatus.value = { ...ownerShareStatus.value, requiresOwnerKey: true }
        }
        pushToast(
          'warning',
          'Owner passphrase required',
          'Enter your OWNER_SECRET to authorize saving and syncing to OneDrive.',
        )
      } else {
        const msg = err instanceof Error ? err.message : 'Failed to push report to OneDrive.'
        pushToast('error', 'OneDrive auto-sync failed', msg)
      }
    } finally {
      isAutoSyncingOneDrive.value = false
      if (pendingAutoOneDriveReportId !== null) {
        scheduleAutoOneDrivePush(pendingAutoOneDriveReportId)
      }
    }
  }

  function persist(syncToShare = false, opts?: { skipOneDriveFlow?: boolean }) {
    const skipFlow = Boolean(opts?.skipOneDriveFlow)
    if (!isSharedMode.value) {
      savePersistedState(
        {
          version: 1,
          activeReportId: activeReportId.value,
          selectedSpace: selectedSpace.value,
          selectedCompany: selectedCompany.value,
          jiraDateRange: jiraDateRange.value,
          defaultSheetViewUrl: defaultSheetViewUrl.value || undefined,
          cachedJiraSiteUrl: cachedJiraSiteUrl.value || undefined,
          cachedJiraCompaniesV2:
            cachedJiraCompanies.value.length > 0 ? cachedJiraCompanies.value : undefined,
          cachedJiraSpaces:
            cachedJiraSpaces.value.length > 0 ? cachedJiraSpaces.value : undefined,
          reports: reports.value,
          oneDriveConfig: oneDriveConfig.value,
        },
        storage,
      )
      if (syncToShare) {
        if (ownerShareStatus.value?.active && ownerShareStatus.value.token) {
          void syncSharedReport(
            ownerShareStatus.value.token,
            ownerShareStatus.value.version,
            false,
            skipFlow,
          )
        } else if (!skipFlow && canAutoPushUnsharedToOneDrive()) {
          scheduleAutoOneDrivePush(activeReport.value.id)
        } else if (skipFlow && ownerShareStatus.value?.viewActive) {
          saveReportToServerQuietly(activeReport.value)
        }
      }
      return
    }

    if (syncToShare && shareToken.value && shareStatus.value === 'active') {
      void syncSharedReport(shareToken.value, shareVersion.value, false, skipFlow)
    }
  }

  function hasAnyRunningTimer(): boolean {
    if (sharedReport.value?.records.some((r) => r.timerStartedAt !== null)) {
      return true
    }
    return reports.value.some((report) => report.records.some((r) => r.timerStartedAt !== null))
  }

  function ensureTickerRunning() {
    if (hasAnyRunningTimer() && tickerHandle === null) {
      nowMs.value = Date.now()
      tickerHandle = setInterval(() => {
        nowMs.value = Date.now()
      }, 1000)
    } else if (!hasAnyRunningTimer() && tickerHandle !== null) {
      clearInterval(tickerHandle)
      tickerHandle = null
    }
  }

  // Resume ticker immediately if persisted state contained an active timer
  ensureTickerRunning()

  function pushToast(
    type: ToastMessage['type'],
    title: string,
    detail?: string,
    durationMs = 4500,
  ) {
    const id = createId('toast')
    toasts.value.push({ id, type, title, detail })
    if (durationMs > 0 && typeof window !== 'undefined') {
      window.setTimeout(() => {
        dismissToast(id)
      }, durationMs)
    }
  }

  function dismissToast(id: string) {
    toasts.value = toasts.value.filter((t) => t.id !== id)
  }

  const activeReport = computed<ReportDocument>(() => {
    if (isSharedMode.value && sharedReport.value) {
      return sharedReport.value
    }
    const found = reports.value.find((r) => r.id === activeReportId.value)
    if (found) return found
    return reports.value[0]
  })

  const records = computed<SupportRecord[]>(() => activeReport.value?.records ?? [])

  const totalMinutes = computed<number>(() => sumMinutes(records.value))

  const totalTimeFormatted = computed<string>(() => formatMinutes(totalMinutes.value))

  const liveTotalSeconds = computed<number>(() => {
    let total = 0
    for (const r of records.value) {
      const baseMinutes = Number.isFinite(r.minutes) ? Math.max(0, Math.round(r.minutes)) : 0
      const remainder = Number.isFinite(r.remainderSeconds)
        ? Math.max(0, Math.floor(r.remainderSeconds!))
        : 0
      const running =
        r.timerStartedAt !== null
          ? Math.max(0, Math.floor((nowMs.value - r.timerStartedAt) / 1000))
          : 0
      total += baseMinutes * 60 + remainder + running
    }
    return total
  })

  const liveTotalTimeFormatted = computed<string>(() =>
    formatMinutes(Math.floor(liveTotalSeconds.value / 60)),
  )

  const liveTotalRemainderSeconds = computed<number>(() => liveTotalSeconds.value % 60)

  const uniqueTicketCount = computed<number>(() => {
    const set = new Set<string>()
    for (const r of records.value) {
      const normalized = r.ticketNo.trim().toUpperCase()
      if (normalized) set.add(normalized)
    }
    return set.size
  })

  const existingTicketNos = computed<Set<string>>(() => {
    const set = new Set<string>()
    for (const r of records.value) {
      const normalized = r.ticketNo.trim().toUpperCase()
      if (normalized) set.add(normalized)
    }
    return set
  })

  const availableSpaces = computed<string[]>(() => {
    const byLower = new Map<string, string>()
    const register = (raw: string) => {
      const trimmed = raw.trim()
      if (!trimmed || trimmed === 'ALL') return
      const key = trimmed.toLowerCase()
      if (!byLower.has(key)) {
        byLower.set(key, trimmed)
      }
    }
    for (const sp of jiraSpaces.value) {
      register(sp.name)
    }
    for (const ticket of jiraTickets.value) {
      register(ticket.space)
    }
    return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b))
  })

  const availableClients = computed<string[]>(() => {
    const byLower = new Map<string, string>()
    const register = (raw: string) => {
      const trimmed = raw.trim()
      if (!trimmed) return
      const key = trimmed.toLowerCase()
      if (!byLower.has(key)) {
        byLower.set(key, trimmed)
      }
    }
    // Recommend companies strictly from Jira (JSM organizations and ticket company fields),
    // never from saved report/search entries.
    for (const company of jiraCompanies.value) {
      register(company)
    }
    for (const ticket of jiraTickets.value) {
      if (Array.isArray(ticket.companies) && ticket.companies.length > 0) {
        for (const c of ticket.companies) register(c)
      } else {
        register(ticket.company)
      }
    }
    return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b))
  })

  const availableServiceTypes = computed<string[]>(() => {
    const byLower = new Map<string, string>()
    const register = (raw: string | undefined) => {
      if (!raw) return
      const trimmed = raw.trim()
      if (!trimmed) return
      const key = trimmed.toLowerCase()
      if (!byLower.has(key)) {
        byLower.set(key, trimmed)
      }
    }
    for (const ticket of jiraTickets.value) {
      register(ticket.serviceType)
    }
    for (const rec of records.value) {
      register(rec.serviceType)
    }
    for (const def of DEFAULT_CATEGORIES) {
      register(def)
    }
    return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b))
  })

  const availableCategories = computed<string[]>(() => {
    const byLower = new Map<string, string>()
    const register = (raw: string) => {
      const trimmed = raw.trim()
      if (!trimmed) return
      const key = trimmed.toLowerCase()
      if (!byLower.has(key)) {
        byLower.set(key, trimmed)
      }
    }
    for (const ticket of jiraTickets.value) {
      register(ticket.category)
    }
    for (const rec of records.value) {
      register(rec.category)
    }
    for (const def of DEFAULT_CATEGORIES) {
      register(def)
    }
    return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b))
  })

  const availableSubCategories = computed<string[]>(() => {
    const byLower = new Map<string, string>()
    const register = (raw: string | undefined) => {
      if (!raw) return
      const trimmed = raw.trim()
      if (!trimmed) return
      const key = trimmed.toLowerCase()
      if (!byLower.has(key)) {
        byLower.set(key, trimmed)
      }
    }
    for (const ticket of jiraTickets.value) {
      register(ticket.subCategory)
    }
    for (const rec of records.value) {
      register(rec.subCategory)
    }
    return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b))
  })

  const activeTimerRecords = computed<SupportRecord[]>(() => {
    return records.value.filter((r) => r.timerStartedAt !== null)
  })

  const activeTimerRecord = computed<SupportRecord | null>(() => {
    return activeTimerRecords.value[0] ?? null
  })

  const isGloballyLocked = computed<boolean>(() => {
    return (
      locks.isExporting ||
      locks.isSyncingOneDrive ||
      isAutoSyncingOneDrive.value ||
      isSyncingSharedInFlight.value ||
      locks.isImportingJira ||
      locks.isFetchingJira ||
      Boolean(locks.isSyncingShare)
    )
  })

  const activeLockLabel = computed<string | null>(() => {
    if (locks.isSyncingShare || isSyncingSharedInFlight.value) return 'Syncing shared report...'
    if (locks.isExporting) return 'Exporting Excel report...'
    if (locks.isSyncingOneDrive || isAutoSyncingOneDrive.value) return 'Syncing report to OneDrive...'
    if (locks.isImportingJira) return 'Importing Jira tickets...'
    if (locks.isFetchingJira) return 'Reading Jira session...'
    if (locks.editingRecordId !== null) return 'Editing record (controls locked)'
    return null
  })

  function findRecord(recordId: string): SupportRecord | undefined {
    return activeReport.value.records.find((r) => r.id === recordId)
  }

  function canEditRecord(recordId: string): boolean {
    if (isReadOnlyShared.value) return false
    const rec = findRecord(recordId)
    if (!rec) return false
    if (isGloballyLocked.value) return false
    if (rec.timerStartedAt !== null) return false
    if (locks.editingRecordId !== null && locks.editingRecordId !== recordId) return false
    return true
  }

  function canDeleteRecord(recordId: string): boolean {
    if (isReadOnlyShared.value) return false
    const rec = findRecord(recordId)
    if (!rec) return false
    if (isGloballyLocked.value) return false
    if (rec.timerStartedAt !== null) return false
    if (locks.editingRecordId !== null) return false
    return true
  }

  function canToggleTimer(recordId: string): boolean {
    if (isReadOnlyShared.value) return false
    const rec = findRecord(recordId)
    if (!rec) return false
    if (isGloballyLocked.value) return false
    if (locks.editingRecordId === recordId) return false
    return true
  }

  function beginEdit(recordId: string): boolean {
    if (!canEditRecord(recordId)) return false
    locks.editingRecordId = recordId
    return true
  }

  function endEdit(recordId?: string) {
    if (!recordId || locks.editingRecordId === recordId) {
      locks.editingRecordId = null
      flushDeferredRemoteSnapshot()
    }
  }

  function resolveTicketUrl(ticketNo: string, explicitUrl?: string): string {
    const trimmedExplicit = (explicitUrl ?? '').trim()
    if (/^https?:\/\//i.test(trimmedExplicit)) {
      return trimmedExplicit
    }
    const key = ticketNo.trim().toUpperCase()
    const base = (jiraSession.value.siteUrl ?? '').trim().replace(/\/+$/, '')
    if (key && base) {
      return `${base}/browse/${key}`
    }
    return ''
  }

  function addRecord(draft: SupportRecordDraft): SupportRecord | null {
    if (isReadOnlyShared.value || isGloballyLocked.value) {
      pushToast('warning', 'Action locked', 'Wait for the current export or sync to finish.')
      return null
    }
    if (locks.editingRecordId !== null) {
      pushToast('warning', 'Finish editing first', 'Save or cancel the open record before adding a new one.')
      return null
    }

    const nowIso = new Date().toISOString()
    const normalizedTicketNo = draft.ticketNo.trim().toUpperCase()
    const record: SupportRecord = {
      id: createId('rec'),
      serviceType: draft.serviceType.trim(),
      category: draft.category.trim(),
      subCategory: draft.subCategory.trim(),
      taskDescription: draft.taskDescription.trim(),
      itemApplication: draft.itemApplication.trim(),
      engineer: draft.engineer.trim(),
      minutes: Math.max(0, Math.round(draft.minutes)),
      ticketNo: normalizedTicketNo,
      ticketUrl: resolveTicketUrl(normalizedTicketNo),
      ticketCreatedAt: (draft.ticketCreatedAt ?? '').trim() || nowIso,
      timerStartedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    }

    activeReport.value.records.push(record)
    activeReport.value.updatedAt = nowIso
    persist(true)
    pushToast('success', 'Record added', record.ticketNo || record.taskDescription || undefined, 2200)
    return record
  }

  function updateRecord(recordId: string, draft: SupportRecordDraft): boolean {
    const rec = findRecord(recordId)
    if (!rec) return false
    if (isGloballyLocked.value || rec.timerStartedAt !== null) {
      pushToast('warning', 'Record locked', 'Stop any running timer or active export before saving.')
      return false
    }
    if (locks.editingRecordId !== null && locks.editingRecordId !== recordId) {
      pushToast('warning', 'Another record is being edited', 'Close the other editor before saving.')
      return false
    }

    const nowIso = new Date().toISOString()
    rec.serviceType = draft.serviceType.trim()
    rec.category = draft.category.trim()
    rec.subCategory = draft.subCategory.trim()
    rec.taskDescription = draft.taskDescription.trim()
    rec.itemApplication = draft.itemApplication.trim()
    rec.engineer = draft.engineer.trim()
    const nextMinutes = Math.max(0, Math.round(draft.minutes))
    if (nextMinutes !== rec.minutes || (rec.remainderSeconds ?? 0) !== 0) {
      rec.previousMinutes = rec.minutes
      rec.previousRemainderSeconds = rec.remainderSeconds ?? 0
    }
    rec.minutes = nextMinutes
    rec.remainderSeconds = 0
    const normalizedTicketNo = draft.ticketNo.trim().toUpperCase()
    const ticketChanged = rec.ticketNo !== normalizedTicketNo
    rec.ticketNo = normalizedTicketNo
    if (ticketChanged || !rec.ticketUrl) {
      rec.ticketUrl = resolveTicketUrl(normalizedTicketNo)
    }
    if (draft.ticketCreatedAt && draft.ticketCreatedAt.trim()) {
      rec.ticketCreatedAt = draft.ticketCreatedAt.trim()
    }
    rec.updatedAt = nowIso
    activeReport.value.updatedAt = nowIso
    locks.editingRecordId = null
    persist(true)
    return true
  }

  function deleteRecord(recordId: string): boolean {
    if (!canDeleteRecord(recordId)) {
      pushToast('warning', 'Cannot delete record', 'Stop active timers and finish editing before deleting.')
      return false
    }
    const idx = activeReport.value.records.findIndex((r) => r.id === recordId)
    if (idx === -1) return false

    const [removed] = activeReport.value.records.splice(idx, 1)
    activeReport.value.updatedAt = new Date().toISOString()
    pendingDeletedRecordIds.add(recordId)
    persist(true)
    pushToast('info', 'Record deleted', removed?.ticketNo || removed?.taskDescription || undefined, 2200)
    return true
  }

  function startTimer(recordId: string, atMs: number = Date.now()): boolean {
    const rec = findRecord(recordId)
    if (!rec || !canToggleTimer(recordId) || rec.timerStartedAt !== null) {
      return false
    }
    rec.timerStartedAt = atMs
    rec.updatedAt = new Date(atMs).toISOString()
    activeReport.value.updatedAt = rec.updatedAt
    persist(true, { skipOneDriveFlow: true })
    ensureTickerRunning()
    pushToast('info', 'Timer started', rec.ticketNo || rec.taskDescription || undefined, 2200)
    return true
  }

  function stopTimer(recordId: string, atMs: number = Date.now()): number | null {
    const rec = findRecord(recordId)
    if (!rec || !canToggleTimer(recordId) || rec.timerStartedAt === null) {
      return null
    }
    const accumulated = accumulateElapsedTime(
      rec.minutes,
      rec.remainderSeconds ?? 0,
      rec.timerStartedAt,
      atMs,
    )
    if (accumulated.minutes !== rec.minutes || accumulated.remainderSeconds !== (rec.remainderSeconds ?? 0)) {
      rec.previousMinutes = rec.minutes
      rec.previousRemainderSeconds = rec.remainderSeconds ?? 0
    }
    rec.minutes = accumulated.minutes
    rec.remainderSeconds = accumulated.remainderSeconds
    rec.timerStartedAt = null
    rec.updatedAt = new Date(atMs).toISOString()
    activeReport.value.updatedAt = rec.updatedAt
    persist(true)
    ensureTickerRunning()
    pushToast(
      'info',
      'Timer stopped',
      `${rec.ticketNo ? `${rec.ticketNo} · ` : ''}Total ${formatMinutes(rec.minutes)}`,
      2500,
    )
    return accumulated.addedMinutes
  }

  function resetRecordTime(recordId: string): boolean {
    const rec = findRecord(recordId)
    if (!rec || isReadOnlyShared.value) return false
    if (isGloballyLocked.value || locks.editingRecordId !== null) {
      pushToast('warning', 'Action locked', 'Finish editing or active export before resetting time.')
      return false
    }
    if (rec.minutes > 0 || (rec.remainderSeconds ?? 0) > 0) {
      rec.previousMinutes = rec.minutes
      rec.previousRemainderSeconds = rec.remainderSeconds ?? 0
    }
    rec.minutes = 0
    rec.remainderSeconds = 0
    rec.timerStartedAt = null
    const nowIso = new Date().toISOString()
    rec.updatedAt = nowIso
    activeReport.value.updatedAt = nowIso
    persist(true)
    ensureTickerRunning()
    pushToast('info', 'Time reset to 0:00', rec.ticketNo || rec.taskDescription || undefined, 2200)
    return true
  }

  function restorePreviousRecordTime(recordId: string): boolean {
    const rec = findRecord(recordId)
    if (!rec || isReadOnlyShared.value) return false
    if (isGloballyLocked.value || locks.editingRecordId !== null) {
      pushToast('warning', 'Action locked', 'Finish editing or active export before restoring time.')
      return false
    }
    if (typeof rec.previousMinutes !== 'number') return false
    const prevMin = rec.minutes
    const prevRem = rec.remainderSeconds ?? 0
    rec.minutes = Math.max(0, Math.round(rec.previousMinutes))
    rec.remainderSeconds = Math.max(0, Math.floor(rec.previousRemainderSeconds ?? 0))
    rec.previousMinutes = prevMin
    rec.previousRemainderSeconds = prevRem
    rec.timerStartedAt = null
    const nowIso = new Date().toISOString()
    rec.updatedAt = nowIso
    activeReport.value.updatedAt = nowIso
    persist(true)
    ensureTickerRunning()
    pushToast('info', 'Time restored', `${formatMinutes(rec.minutes)}`, 2200)
    return true
  }

  function updateRecordTime(recordId: string, minutes: number): boolean {
    const rec = findRecord(recordId)
    if (!rec) return false
    if (!canEditRecord(recordId)) {
      pushToast('warning', 'Record locked', 'Stop running timer or finish active operation before editing time.')
      return false
    }
    const nextMinutes = Math.max(0, Math.round(minutes))
    if (nextMinutes !== rec.minutes || (rec.remainderSeconds ?? 0) !== 0) {
      rec.previousMinutes = rec.minutes
      rec.previousRemainderSeconds = rec.remainderSeconds ?? 0
    }
    rec.minutes = nextMinutes
    rec.remainderSeconds = 0
    const nowIso = new Date().toISOString()
    rec.updatedAt = nowIso
    activeReport.value.updatedAt = nowIso
    persist(true)
    return true
  }

  function updateRecordApplication(recordId: string, itemApplication: string): boolean {
    const rec = findRecord(recordId)
    if (!rec) return false
    if (!canEditRecord(recordId)) {
      pushToast('warning', 'Record locked', 'Stop running timer or finish active operation before editing.')
      return false
    }
    const trimmed = itemApplication.trim()
    if (rec.itemApplication === trimmed) return true
    rec.itemApplication = trimmed
    const nowIso = new Date().toISOString()
    rec.updatedAt = nowIso
    activeReport.value.updatedAt = nowIso
    persist(true)
    return true
  }

  function createReport(input: { clientName: string; reportPeriod: string; title: string }): ReportDocument | null {
    if (isGloballyLocked.value || locks.editingRecordId !== null) return null
    const base = createDefaultReport()
    base.clientName = input.clientName.trim() || base.clientName
    base.reportPeriod = input.reportPeriod.trim() || base.reportPeriod
    base.title = input.title.trim() || base.title
    reports.value.push(base)
    activeReportId.value = base.id
    selectedCompany.value = base.clientName
    ownerShareStatus.value = null
    baseSharedRecords.value = []
    pendingDeletedRecordIds.clear()
    if (!isSharedMode.value && (shareWebhookConfigured.value || oneDriveConfig.value.enabled)) {
      persist(true)
    } else {
      persist()
      saveReportToServerQuietly(base)
    }
    if (!isSharedMode.value && shareWebhookConfigured.value) {
      void fetchShareStatus()
    }
    return base
  }

  function switchReport(reportId: string): boolean {
    if (isGloballyLocked.value || locks.editingRecordId !== null) {
      pushToast('warning', 'Finish active work', 'Complete editing or active export before switching reports.')
      return false
    }
    const target = reports.value.find((r) => r.id === reportId)
    if (!target) return false
    activeReportId.value = reportId
    selectedCompany.value = target.clientName.trim()
    ownerShareStatus.value = null
    baseSharedRecords.value = []
    pendingDeletedRecordIds.clear()
    persist()
    if (!isSharedMode.value && shareWebhookConfigured.value) {
      void fetchShareStatus()
    }
    void ensureActiveSheetInOneDrive()
    return true
  }

  function resolveSpaceKey(spaceName: string): string | undefined {
    if (!spaceName || spaceName === 'ALL') return undefined
    const lower = spaceName.trim().toLowerCase()
    const fromMeta = jiraSpaces.value.find(
      (s) => s.name.toLowerCase() === lower || s.key.toLowerCase() === lower,
    )
    if (fromMeta) return fromMeta.key
    const fromTicket = jiraTickets.value.find(
      (t) => t.space.toLowerCase() === lower || t.spaceKey.toLowerCase() === lower,
    )
    return fromTicket?.spaceKey || undefined
  }

  function syncImportedRecordCategories(tickets: ReadonlyArray<JiraTicket>) {
    const byKey = new Map<string, JiraTicket>()
    for (const t of tickets) {
      const k = t.key.trim().toUpperCase()
      if (k) byKey.set(k, t)
    }

    let changed = false
    for (const rec of activeReport.value.records) {
      const k = rec.ticketNo.trim().toUpperCase()
      if (!k) continue
      const ticket = byKey.get(k)
      if (!ticket) continue
      const nextService = (ticket.serviceType ?? '').trim()
      const nextCat = ticket.category.trim()
      const nextSub = (ticket.subCategory ?? '').trim()
      const nextUrl = resolveTicketUrl(k, ticket.url)
      const nextCreated = (ticket.createdAt ?? '').trim()
      if (!nextService && !nextCat && !nextSub && !nextUrl && !nextCreated) continue
      if (
        rec.serviceType !== nextService ||
        rec.category !== nextCat ||
        rec.subCategory !== nextSub ||
        (nextCreated && rec.ticketCreatedAt !== nextCreated) ||
        (nextUrl && rec.ticketUrl !== nextUrl)
      ) {
        rec.serviceType = nextService
        rec.category = nextCat
        rec.subCategory = nextSub
        if (nextCreated) rec.ticketCreatedAt = nextCreated
        if (nextUrl) rec.ticketUrl = nextUrl
        rec.updatedAt = new Date().toISOString()
        changed = true
      }
    }

    if (changed) {
      activeReport.value.updatedAt = new Date().toISOString()
      persist(true)
    }
  }

  function buildJiraTicketCacheKey(
    siteUrl: string | undefined,
    spaceKey: string | undefined,
    dateRange: JiraDateRange,
    company: string | undefined,
  ): string {
    return `${(siteUrl || '').trim().toLowerCase()}::${spaceKey || 'ALL'}::${dateRange}::${(company || 'ALL').trim().toLowerCase()}`
  }

  async function loadJiraTicketsStreaming(options?: {
    companyScope?: string
    forceRefresh?: boolean
  }): Promise<void> {
    const gen = ++jiraFetchGeneration
    isLoadingMoreJira.value = false

    const spaceKey = resolveSpaceKey(selectedSpace.value)
    const dateRange = jiraDateRange.value
    const rawCompany = (options?.companyScope ?? jiraCompanyScope.value).trim()
    const company = rawCompany && rawCompany !== 'ALL' ? rawCompany : undefined
    const cacheKey = buildJiraTicketCacheKey(jiraSession.value.siteUrl, spaceKey, dateRange, company)

    if (!options?.forceRefresh) {
      const cached = loadCachedJiraTickets(cacheKey, storage)
      if (cached) {
        jiraTickets.value = cached.tickets
        rememberDiscoveredJiraCompanies(extractCompaniesFromTickets(cached.tickets))
        syncImportedRecordCategories(cached.tickets)
        if (cached.isCompleteUnfiltered) {
          lastCompleteFetchKey = `${spaceKey || 'ALL'}::${dateRange}::ALL`
        }
        locks.isFetchingJira = false
        return
      }
    }

    let firstPage: Awaited<ReturnType<typeof jiraService.fetchTicketsPage>>
    locks.isFetchingJira = true
    try {
      firstPage = await jiraService.fetchTicketsPage({
        spaceKey,
        company,
        dateRange,
      })
      if (gen !== jiraFetchGeneration) return
      jiraTickets.value = firstPage.tickets
      rememberDiscoveredJiraCompanies(extractCompaniesFromTickets(firstPage.tickets))
      syncImportedRecordCategories(firstPage.tickets)
      const isCompletePage1 =
        (!firstPage.companyScoped || !company) &&
        (firstPage.isLast || !firstPage.nextPageToken)
      saveCachedJiraTickets(cacheKey, firstPage.tickets, isCompletePage1, storage)
    } catch (ticketErr) {
      if (gen !== jiraFetchGeneration) return
      const msg =
        ticketErr instanceof Error ? ticketErr.message : 'Unable to fetch tickets from Jira.'
      jiraTickets.value = []
      pushToast('warning', 'Jira ticket search issue', msg)
      return
    } finally {
      if (gen === jiraFetchGeneration) {
        locks.isFetchingJira = false
      }
    }

    if (gen !== jiraFetchGeneration) return

    const canMarkCompleteUnfiltered = !firstPage.companyScoped || !company

    if (firstPage.isLast || !firstPage.nextPageToken) {
      if (canMarkCompleteUnfiltered) {
        lastCompleteFetchKey = `${spaceKey || 'ALL'}::${dateRange}::ALL`
      }
      return
    }

    // Stream remaining pages in the background without locking the UI
    isLoadingMoreJira.value = true
    void (async () => {
      try {
        let nextToken: string | null = firstPage.nextPageToken
        const activeJql = firstPage.activeJql ?? null
        const seenKeys = new Set(jiraTickets.value.map((t) => t.key.trim().toUpperCase()))

        for (let page = 0; page < 29 && nextToken; page++) {
          if (gen !== jiraFetchGeneration) return
          const pageRes = await jiraService.fetchTicketsPage({
            spaceKey,
            company,
            dateRange,
            nextPageToken: nextToken,
            activeJql,
          })
          if (gen !== jiraFetchGeneration) return

          const added: JiraTicket[] = []
          for (const ticket of pageRes.tickets) {
            const normKey = ticket.key.trim().toUpperCase()
            if (normKey && !seenKeys.has(normKey)) {
              seenKeys.add(normKey)
              added.push(ticket)
            }
          }
          if (added.length > 0) {
            jiraTickets.value = [...jiraTickets.value, ...added]
            rememberDiscoveredJiraCompanies(extractCompaniesFromTickets(added))
            syncImportedRecordCategories(added)
          }

          const reachedEnd =
            pageRes.isLast || !pageRes.nextPageToken || pageRes.tickets.length === 0
          saveCachedJiraTickets(
            cacheKey,
            jiraTickets.value,
            reachedEnd && canMarkCompleteUnfiltered,
            storage,
          )

          if (reachedEnd) {
            if (canMarkCompleteUnfiltered) {
              lastCompleteFetchKey = `${spaceKey || 'ALL'}::${dateRange}::ALL`
            }
            break
          }
          nextToken = pageRes.nextPageToken
        }
      } catch (err) {
        if (gen !== jiraFetchGeneration) return
        const msg =
          err instanceof Error ? err.message : 'Stopped loading older Jira tickets.'
        pushToast('warning', 'Partial Jira sync', msg)
      } finally {
        if (gen === jiraFetchGeneration) {
          isLoadingMoreJira.value = false
        }
      }
    })()
  }

  async function selectSpace(spaceName: string): Promise<void> {
    const normalized = spaceName.trim() || 'ALL'
    selectedSpace.value = normalized
    lastCompleteFetchKey = ''
    persist()

    if (jiraSession.value.status === 'connected') {
      await loadJiraTicketsStreaming()
    }
  }

  async function setJiraDateRange(range: JiraDateRange): Promise<void> {
    jiraDateRange.value = range
    lastCompleteFetchKey = ''
    persist()

    if (jiraSession.value.status === 'connected') {
      await loadJiraTicketsStreaming()
    }
  }

  async function setJiraCompanyScope(companyScope: string): Promise<void> {
    const nextScope = companyScope.trim() || 'ALL'
    jiraCompanyScope.value = nextScope

    if (jiraSession.value.status !== 'connected') return

    const spaceKey = resolveSpaceKey(selectedSpace.value)
    if (lastCompleteFetchKey === `${spaceKey || 'ALL'}::${jiraDateRange.value}::ALL`) {
      return
    }

    await loadJiraTicketsStreaming({ companyScope: nextScope })
  }

  function selectClient(clientName: string): boolean {
    const trimmed = clientName.trim()
    if (!trimmed) return false
    if (isGloballyLocked.value || locks.editingRecordId !== null) {
      pushToast('warning', 'Finish active work', 'Complete editing or active export before switching companies.')
      return false
    }

    if (trimmed === 'ALL') {
      selectedCompany.value = 'ALL'
      jiraCompanyScope.value = 'ALL'
      persist()
      if (jiraSession.value.status === 'connected') {
        void setJiraCompanyScope('ALL')
      }
      return true
    }

    selectedCompany.value = trimmed
    jiraCompanyScope.value = trimmed
    const lower = trimmed.toLowerCase()
    const matchingReport = reports.value.find(
      (r) => r.clientName.trim().toLowerCase() === lower,
    )
    let ok = false
    if (matchingReport) {
      activeReportId.value = matchingReport.id
      ownerShareStatus.value = reportShareStatuses.value[matchingReport.id] ?? null
      baseSharedRecords.value = []
      pendingDeletedRecordIds.clear()
      persist()
      if (!isSharedMode.value && shareWebhookConfigured.value) {
        void fetchShareStatus()
      }
      void ensureActiveSheetInOneDrive()
      ok = true
    } else if (
      !activeReport.value.clientName.trim() &&
      activeReport.value.records.length === 0 &&
      !reportShareStatuses.value[activeReport.value.id]?.active
    ) {
      // Only reuse the initial unnamed empty placeholder report; never overwrite another company's report
      activeReport.value.clientName = trimmed
      activeReport.value.updatedAt = new Date().toISOString()
      if (!isSharedMode.value && (shareWebhookConfigured.value || oneDriveConfig.value.enabled)) {
        persist(true)
      } else {
        persist()
        saveReportToServerQuietly(activeReport.value)
      }
      ok = true
    } else {
      const created = createReport({
        clientName: trimmed,
        reportPeriod: activeReport.value.reportPeriod,
        title: activeReport.value.title,
      })
      ok = created !== null
    }

    if (ok && jiraSession.value.status === 'connected') {
      const spaceKey = resolveSpaceKey(selectedSpace.value)
      if (lastCompleteFetchKey !== `${spaceKey || 'ALL'}::${jiraDateRange.value}::ALL`) {
        void setJiraCompanyScope(trimmed)
      }
    }
    return ok
  }

  function updateReportMetadata(input: { clientName: string; reportPeriod: string; title: string }): boolean {
    if (isGloballyLocked.value) return false
    activeReport.value.clientName = input.clientName.trim()
    selectedCompany.value = activeReport.value.clientName
    activeReport.value.reportPeriod = input.reportPeriod.trim() || activeReport.value.reportPeriod
    activeReport.value.title = input.title.trim() || activeReport.value.title
    activeReport.value.updatedAt = new Date().toISOString()
    persist(true)
    return true
  }

  function deleteReport(reportId: string): boolean {
    if (isGloballyLocked.value || locks.editingRecordId !== null) return false
    const target = reports.value.find((r) => r.id === reportId)
    if (!target) return false
    if (target.records.some((r) => r.timerStartedAt !== null)) {
      pushToast('warning', 'Timer running', 'Stop all running timers in this report before deleting it.')
      return false
    }
    const targetFileName = buildReportFileName(target, oneDriveConfig.value.fileNamePrefix)
    locallyDeletedIds.add(reportId)
    reports.value = reports.value.filter((r) => r.id !== reportId)
    const nextStatuses = { ...reportShareStatuses.value }
    delete nextStatuses[reportId]
    reportShareStatuses.value = nextStatuses
    if (reports.value.length === 0) {
      const fresh = createDefaultReport()
      reports.value = [fresh]
      activeReportId.value = fresh.id
      selectedCompany.value = ''
      ownerShareStatus.value = null
    } else if (activeReportId.value === reportId) {
      activeReportId.value = reports.value[0].id
      selectedCompany.value = reports.value[0].clientName.trim()
      ownerShareStatus.value = reportShareStatuses.value[reports.value[0].id] ?? null
    }
    if (!isSharedMode.value && shareApi.deleteOwnerServerReport) {
      void shareApi
        .deleteOwnerServerReport({
          reportId,
          fileName: targetFileName,
          creatorKey: ownerKey.value,
          jiraIdentity: currentJiraIdentity(),
        })
        .catch(() => {
          // Ignore best-effort remote delete failure
        })
    }
    persist()
    ensureTickerRunning()
    return true
  }

  async function checkJiraSession(options?: { forceRefresh?: boolean }): Promise<JiraSessionInfo> {
    if (locks.isFetchingJira) {
      return jiraSession.value
    }
    locks.isFetchingJira = true
    jiraSession.value = { ...jiraSession.value, status: 'checking' }
    let handedOffToStream = false
    try {
      const info = await jiraService.getSession()
      jiraSession.value = info
      if (info.status === 'connected') {
        if (!isSharedMode.value) {
          const jid = currentJiraIdentity()
          if (jid && jid !== lastSyncedJiraIdentity) {
            void syncMyReportsFromServer()
          }
        }
        // Seed spaces & companies previously discovered from this same Jira site so
        // Space resolution takes 0ms and scoped ticket fetches never drop cached companies.
        const normalizedSite = (info.siteUrl ?? '').trim().toLowerCase()
        if (normalizedSite && cachedJiraSiteUrl.value.toLowerCase() === normalizedSite) {
          if (cachedJiraCompanies.value.length > 0) {
            jiraCompanies.value = [...cachedJiraCompanies.value]
          }
          if (cachedJiraSpaces.value.length > 0 && jiraSpaces.value.length === 0) {
            jiraSpaces.value = [...cachedJiraSpaces.value]
          }
        }
        const canResolveSpaceNow =
          selectedSpace.value === 'ALL' || Boolean(resolveSpaceKey(selectedSpace.value))

        const loadMeta = async () => {
          try {
            const meta = await jiraService.fetchMetadata({
              forceRefresh: Boolean(options?.forceRefresh),
            })
            jiraSpaces.value = meta.spaces
            if (meta.spaces.length > 0) {
              cachedJiraSpaces.value = meta.spaces
              persist(false)
            }
            const fromCurrentTickets = extractCompaniesFromTickets(jiraTickets.value)
            const shouldReplaceAll =
              meta.companies.length > 0 && jiraCompanyScope.value === 'ALL'
            rememberDiscoveredJiraCompanies(
              [...meta.companies, ...fromCurrentTickets],
              info.siteUrl,
              shouldReplaceAll,
            )
          } catch {
            jiraSpaces.value = []
          }
        }

        if (canResolveSpaceNow) {
          // Run Page 1 ticket fetch first so "Reading Jira session..." clears immediately
          // without competing for Chrome's 6 connections/origin with metadata calls.
          handedOffToStream = true
          await loadJiraTicketsStreaming({ forceRefresh: Boolean(options?.forceRefresh) })
          await loadMeta()
        } else {
          await loadMeta()
          handedOffToStream = true
          await loadJiraTicketsStreaming({ forceRefresh: Boolean(options?.forceRefresh) })
        }
      } else {
        jiraFetchGeneration++
        isLoadingMoreJira.value = false
        jiraSpaces.value = []
        jiraCompanies.value = []
        jiraTickets.value = []
      }
      return info
    } catch (err) {
      jiraFetchGeneration++
      isLoadingMoreJira.value = false
      const message = err instanceof Error ? err.message : 'Unable to check Jira session.'
      jiraSession.value = { status: 'error', message }
      jiraSpaces.value = []
      jiraCompanies.value = []
      jiraTickets.value = []
      return jiraSession.value
    } finally {
      if (!handedOffToStream) {
        locks.isFetchingJira = false
      }
    }
  }

  async function refreshJiraTickets(): Promise<void> {
    if (locks.isFetchingJira) return
    clearCachedJiraTickets(storage)
    lastCompleteFetchKey = ''
    await checkJiraSession({ forceRefresh: true })
  }

  function importJiraTickets(tickets: ReadonlyArray<JiraTicket>): { imported: number; skipped: number } {
    if (isGloballyLocked.value || locks.isImportingJira) {
      return { imported: 0, skipped: tickets.length }
    }
    if (locks.editingRecordId !== null) {
      pushToast('warning', 'Finish editing first', 'Save or cancel the open record before importing tickets.')
      return { imported: 0, skipped: tickets.length }
    }

    locks.isImportingJira = true
    try {
      const existing = new Set(existingTicketNos.value)
      let imported = 0
      let skipped = 0
      const nowIso = new Date().toISOString()

      for (const ticket of tickets) {
        const normalizedKey = ticket.key.trim().toUpperCase()
        if (!normalizedKey || existing.has(normalizedKey)) {
          skipped++
          continue
        }

        existing.add(normalizedKey)
        activeReport.value.records.push({
          id: createId('rec'),
          serviceType: (ticket.serviceType ?? '').trim(),
          category: ticket.category.trim(),
          subCategory: (ticket.subCategory ?? '').trim(),
          taskDescription: ticket.summary.trim(),
          itemApplication: '',
          engineer: ticket.assignee.trim() || 'Unassigned',
          minutes: Math.max(0, Math.round(ticket.loggedMinutes ?? 0)),
          ticketNo: normalizedKey,
          ticketUrl: resolveTicketUrl(normalizedKey, ticket.url),
          ticketCreatedAt: (ticket.createdAt ?? '').trim() || nowIso,
          timerStartedAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        imported++
      }

      if (imported > 0) {
        if (!activeReport.value.clientName.trim()) {
          const importedCompanies = Array.from(
            new Set(tickets.map((t) => t.company.trim()).filter(Boolean)),
          )
          if (importedCompanies.length === 1) {
            activeReport.value.clientName = importedCompanies[0]
            selectedCompany.value = importedCompanies[0]
          }
        }
        activeReport.value.updatedAt = nowIso
        persist(true)
        pushToast(
          'success',
          `Imported ${imported} ticket${imported === 1 ? '' : 's'}`,
          skipped > 0 ? `${skipped} already present in this report.` : undefined,
        )
      } else if (skipped > 0) {
        pushToast('info', 'No new tickets imported', 'All selected tickets are already in this report.')
      }

      return { imported, skipped }
    } finally {
      locks.isImportingJira = false
    }
  }

  async function exportToExcel(): Promise<string | null> {
    if (isGloballyLocked.value) {
      return null
    }
    if (locks.editingRecordId !== null) {
      pushToast('warning', 'Finish editing first', 'Save or cancel the open record before exporting.')
      return null
    }

    locks.isExporting = true
    try {
      const downloader =
        injectedExcelDownloader ??
        (await import('../services/excelExportService')).downloadExcelReport
      const fileName = downloader(
        activeReport.value,
        oneDriveConfig.value.fileNamePrefix,
        jiraSession.value.siteUrl,
      )
      pushToast('success', 'Excel report downloaded', fileName)
      return fileName
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate Excel workbook.'
      pushToast('error', 'Export failed', message)
      return null
    } finally {
      locks.isExporting = false
      if (pendingAutoOneDriveReportId !== null) {
        scheduleAutoOneDrivePush(pendingAutoOneDriveReportId)
      }
    }
  }

  async function syncToOneDrive(): Promise<boolean> {
    if (isGloballyLocked.value) {
      return false
    }
    if (locks.editingRecordId !== null) {
      pushToast('warning', 'Finish editing first', 'Save or cancel the open record before syncing.')
      return false
    }

    clearAutoOneDriveTimer()
    pendingAutoOneDriveReportId = null

    if (!oneDriveConfig.value.enabled && shareWebhookConfigured.value) {
      locks.isSyncingOneDrive = true
      try {
        const fileName = buildReportFileName(
          activeReport.value,
          oneDriveConfig.value.fileNamePrefix,
        )
        const result = await shareApi.pushServerOneDriveReport(
          {
            report: activeReport.value,
            fileName,
            totalTime: totalTimeFormatted.value,
          },
          ownerKey.value,
        )
        pushToast('success', 'Pushed to OneDrive', result.message)
        return true
      } catch (err) {
        if (err instanceof ShareOwnerAuthError) {
          ownerAuthRequired.value = true
          shareWebhookConfigured.value = err.webhookConfigured
          pushToast(
            'warning',
            'Owner passphrase required',
            'Enter your OWNER_SECRET to authorize OneDrive push.',
          )
          return false
        }
        const message = err instanceof Error ? err.message : 'Failed to push report to OneDrive.'
        pushToast('error', 'OneDrive sync failed', message)
        return false
      } finally {
        locks.isSyncingOneDrive = false
        if (pendingAutoOneDriveReportId !== null) {
          scheduleAutoOneDrivePush(pendingAutoOneDriveReportId)
        }
      }
    }

    const validationError = validateOneDriveConfig(oneDriveConfig.value)
    if (validationError) {
      pushToast('warning', 'OneDrive not configured', validationError)
      return false
    }

    locks.isSyncingOneDrive = true
    try {
      const { generateExcelBinary } = await import('../services/excelExportService')
      const artifact = generateExcelBinary(
        activeReport.value,
        oneDriveConfig.value.fileNamePrefix,
        jiraSession.value.siteUrl,
      )
      const result = await oneDriveUploader(oneDriveConfig.value, {
        fileName: artifact.fileName,
        base64: artifact.base64,
        clientName: activeReport.value.clientName,
        reportPeriod: activeReport.value.reportPeriod,
        recordCount: activeReport.value.records.length,
        totalTime: totalTimeFormatted.value,
      })
      pushToast('success', 'Pushed to OneDrive', result.message)
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to push report to OneDrive.'
      pushToast('error', 'OneDrive sync failed', message)
      return false
    } finally {
      locks.isSyncingOneDrive = false
      if (pendingAutoOneDriveReportId !== null) {
        scheduleAutoOneDrivePush(pendingAutoOneDriveReportId)
      }
    }
  }

  function updateOneDriveConfig(next: OneDriveConfig) {
    oneDriveConfig.value = {
      enabled: Boolean(next.enabled),
      flowUrl: next.flowUrl.trim(),
      folderPath: next.folderPath.trim() || '/MSS-Reports',
      fileNamePrefix: next.fileNamePrefix.trim() || 'MSS-Report',
    }
    persist()
    void ensureActiveSheetInOneDrive(true)
    pushToast('success', 'OneDrive settings saved')
  }

  function setOwnerKey(key: string) {
    rememberCreatorKey(key.trim())
    if (!isSharedMode.value) {
      void fetchShareStatus()
    }
  }

  function applyServerSharedSnapshot(snapshot: {
    report: ReportDocument
    version: number
    updatedAt: string
    webhookConfigured: boolean
    defaultSheetViewUrl?: string
    hasPasscode?: boolean
    accessMode?: 'edit' | 'view'
  }) {
    baseSharedRecords.value = cloneRecordsSnapshot(snapshot.report.records ?? [])
    pendingDeletedRecordIds.clear()
    if (typeof snapshot.hasPasscode === 'boolean') {
      shareHasPasscode.value = snapshot.hasPasscode
    }
    if (typeof snapshot.defaultSheetViewUrl === 'string') {
      defaultSheetViewUrl.value = snapshot.defaultSheetViewUrl
    }

    if (isSharedMode.value) {
      if (snapshot.accessMode === 'view' || snapshot.accessMode === 'edit') {
        shareAccessMode.value = snapshot.accessMode
      }
      sharedReport.value = snapshot.report
      shareVersion.value = snapshot.version
      shareStatus.value = 'active'
      shareError.value = null
      shareUpdatedAt.value = snapshot.updatedAt
      shareWebhookConfigured.value = snapshot.webhookConfigured
      if (snapshot.report.clientName) {
        selectedCompany.value = snapshot.report.clientName
      }
      ensureTickerRunning()
      return
    }

    const idx = reports.value.findIndex((r) => r.id === snapshot.report.id)
    if (idx >= 0) {
      reports.value[idx] = snapshot.report
    }
    if (ownerShareStatus.value) {
      ownerShareStatus.value = {
        ...ownerShareStatus.value,
        version: snapshot.version,
        updatedAt: snapshot.updatedAt,
        webhookConfigured: snapshot.webhookConfigured,
        ...(typeof snapshot.hasPasscode === 'boolean' ? { hasPasscode: snapshot.hasPasscode } : {}),
      }
    }
    persist(false)
    ensureTickerRunning()
  }

  function flushDeferredRemoteSnapshot() {
    if (!deferredRemoteSnapshot.value) return
    if (locks.editingRecordId !== null || isSyncingSharedInFlight.value || pendingSharedSync) return
    const pending = deferredRemoteSnapshot.value
    deferredRemoteSnapshot.value = null
    const currentVersion = isSharedMode.value
      ? shareVersion.value
      : ownerShareStatus.value?.version ?? 0
    if (pending.version !== currentVersion) {
      applyServerSharedSnapshot(pending)
    }
  }

  async function pollSharedReportIfIdle(force = false): Promise<boolean> {
    if (isPollingShare || isSyncingSharedInFlight.value || locks.isSyncingShare || pendingSharedSync) {
      return false
    }
    if (isAutoSyncingOneDrive.value) {
      return false
    }

    const targetToken = isSharedMode.value
      ? shareStatus.value === 'active' ||
        shareStatus.value === 'passcode_required' ||
        shareStatus.value === 'error'
        ? shareToken.value
        : ''
      : ownerShareStatus.value?.active && ownerShareStatus.value.token
        ? ownerShareStatus.value.token
        : ''
    if (!targetToken) return false

    const prevStatus = shareStatus.value
    const currentVersion = isSharedMode.value
      ? prevStatus === 'active'
        ? shareVersion.value
        : -1
      : ownerShareStatus.value?.version ?? 0
    const prevReport = isSharedMode.value ? sharedReport.value : activeReport.value
    const authOwnerKey = !isSharedMode.value ? ownerKey.value : undefined

    isPollingShare = true
    try {
      const res = shareApi.fetchSharedReportIfChanged
        ? await shareApi.fetchSharedReportIfChanged(targetToken, currentVersion, authOwnerKey)
        : await shareApi.fetchSharedReport(targetToken)

      if (
        isSharedMode.value &&
        prevStatus === 'active' &&
        typeof res === 'object' &&
        'hasPasscode' in res &&
        typeof res.hasPasscode === 'boolean' &&
        shareHasPasscode.value &&
        res.hasPasscode === false
      ) {
        shareHasPasscode.value = false
        pushToast('info', 'Passcode removed', 'The owner removed passcode protection from this link.', 3500)
      }

      if (('unchanged' in res && res.unchanged) || !('report' in res)) {
        if (typeof res === 'object' && res !== null) {
          if ('defaultSheetViewUrl' in res && typeof res.defaultSheetViewUrl === 'string') {
            defaultSheetViewUrl.value = res.defaultSheetViewUrl
          }
          if (
            isSharedMode.value &&
            sharedReport.value &&
            'sheetViewUrl' in res &&
            res.sheetViewUrl !== sharedReport.value.sheetViewUrl
          ) {
            sharedReport.value = {
              ...sharedReport.value,
              sheetViewUrl: res.sheetViewUrl || undefined,
            }
          }
        }
        return false
      }

      const isUserEditingField = !force && (locks.editingRecordId !== null || isTextInputFocused())
      if (isUserEditingField && prevStatus === 'active') {
        deferredRemoteSnapshot.value = res
        if (deferredToastVersion !== res.version) {
          deferredToastVersion = res.version
          const diff = describeRemoteDiff(prevReport, res.report, res.version)
          pushToast(
            'info',
            diff.title,
            `${diff.detail} — your active edit will merge automatically.`,
            3500,
          )
        }
        return false
      }

      const isNewVersion = res.version !== currentVersion
      applyServerSharedSnapshot(res)
      deferredRemoteSnapshot.value = null

      if (isSharedMode.value && prevStatus === 'passcode_required') {
        pushToast('success', 'Report unlocked', 'The owner removed the passcode requirement.', 3500)
      } else if (isSharedMode.value && prevStatus === 'error') {
        pushToast('success', 'Connection restored', `Synced shared report (v${res.version}).`, 3000)
      } else if (!force && isNewVersion) {
        const diff = describeRemoteDiff(prevReport, res.report, res.version)
        pushToast('info', diff.title, diff.detail, 3500)
      }
      return true
    } catch (err) {
      if (err instanceof ShareRevokedError) {
        if (isSharedMode.value) {
          const wasRevoked = shareStatus.value === 'revoked'
          locks.editingRecordId = null
          deferredRemoteSnapshot.value = null
          shareStatus.value = 'revoked'
          shareError.value = err.message
          ensureTickerRunning()
          if (!wasRevoked) {
            pushToast(
              'error',
              'Share link revoked',
              'Access to this shared report was revoked or regenerated by the owner.',
            )
          }
        } else if (ownerShareStatus.value?.active) {
          ownerShareStatus.value = { ...ownerShareStatus.value, active: false, token: null }
          pushToast('info', 'Share link inactive', 'This report is no longer shared.')
        }
        return false
      }
      if (err instanceof SharePasscodeRequiredError) {
        if (isSharedMode.value) {
          const wasActive = shareStatus.value === 'active'
          locks.editingRecordId = null
          deferredRemoteSnapshot.value = null
          shareStatus.value = 'passcode_required'
          shareHasPasscode.value = true
          sharePasscodeClientName.value = err.clientName || sharePasscodeClientName.value
          if (wasActive) {
            shareError.value = null
            pushToast(
              'warning',
              'Passcode required',
              'The owner enabled or changed the passcode. Enter the passcode to continue.',
            )
          }
        } else {
          void fetchShareStatus()
        }
        return false
      }
      return false
    } finally {
      isPollingShare = false
    }
  }

  async function loadSharedReport(
    token: string = shareToken.value,
    showFeedback = false,
  ): Promise<boolean> {
    if (!token) return false
    const prevVersion = shareVersion.value
    locks.isSyncingShare = true
    shareStatus.value = 'loading'
    shareError.value = null
    try {
      const snapshot = await shareApi.fetchSharedReport(token)
      applyServerSharedSnapshot(snapshot)
      deferredRemoteSnapshot.value = null
      if (showFeedback) {
        if (snapshot.version === prevVersion) {
          pushToast('info', 'Already up to date', `Version v${snapshot.version}`, 2000)
        } else {
          pushToast('success', 'Pulled latest changes', `Updated to v${snapshot.version}`, 2500)
        }
      }
      void ensureActiveSheetInOneDrive()
      return true
    } catch (err) {
      if (err instanceof SharePasscodeRequiredError) {
        shareStatus.value = 'passcode_required'
        shareHasPasscode.value = true
        sharePasscodeClientName.value = err.clientName || ''
        shareError.value = null
      } else if (err instanceof ShareRevokedError) {
        shareStatus.value = 'revoked'
        shareError.value = err.message
        pushToast('error', 'Share link revoked', err.message)
      } else {
        shareStatus.value = 'error'
        shareError.value = err instanceof Error ? err.message : 'Unable to load shared report.'
      }
      return false
    } finally {
      locks.isSyncingShare = false
    }
  }

  async function unlockSharedReport(passcode: string): Promise<boolean> {
    if (!shareToken.value) return false
    locks.isSyncingShare = true
    shareError.value = null
    try {
      const snapshot = await shareApi.verifySharedPasscode(shareToken.value, passcode)
      applyServerSharedSnapshot(snapshot)
      deferredRemoteSnapshot.value = null
      pushToast('success', 'Report unlocked', snapshot.report.clientName || 'Shared report ready.', 2500)
      void ensureActiveSheetInOneDrive()
      return true
    } catch (err) {
      if (err instanceof SharePasscodeRequiredError) {
        shareStatus.value = 'passcode_required'
        shareError.value = err.message
      } else if (err instanceof ShareRevokedError) {
        shareStatus.value = 'revoked'
        shareError.value = err.message
      } else {
        shareError.value = err instanceof Error ? err.message : 'Unable to verify passcode.'
      }
      return false
    } finally {
      locks.isSyncingShare = false
    }
  }

  async function syncSharedReport(
    targetToken: string = shareToken.value,
    expectedVersion: number = shareVersion.value,
    hasRetriedAuth = false,
    skipOneDriveFlow = false,
  ): Promise<boolean> {
    if (!targetToken || isReadOnlyShared.value) return false
    if (isSyncingSharedInFlight.value || locks.isSyncingShare) {
      pendingSharedSync = true
      pendingSharedSkipFlow = pendingSharedSkipFlow && skipOneDriveFlow
      return false
    }
    isSyncingSharedInFlight.value = true
    isAutoSyncingOneDrive.value = !skipOneDriveFlow
    try {
      const fileName = buildReportFileName(activeReport.value, oneDriveConfig.value.fileNamePrefix)
      const snapshot = await shareApi.pushSharedReport({
        token: targetToken,
        expectedVersion,
        report: activeReport.value,
        baseRecords: cloneRecordsSnapshot(baseSharedRecords.value),
        deletedRecordIds: Array.from(pendingDeletedRecordIds),
        ownerKey: !isSharedMode.value ? ownerKey.value : undefined,
        fileName,
        totalTime: totalTimeFormatted.value,
        skipOneDriveFlow,
      })
      applyServerSharedSnapshot(snapshot)
      deferredRemoteSnapshot.value = null
      notifySharePeers()
      if (snapshot.flowError && snapshot.flowMessage) {
        pushToast('warning', 'OneDrive flow warning', snapshot.flowMessage)
      } else if (snapshot.merged && snapshot.syncedToFlow) {
        pushToast('success', 'Merged & synced to OneDrive', `Combined concurrent edits (v${snapshot.version}).`, 3000)
      } else if (snapshot.merged) {
        pushToast('info', 'Merged concurrent edits', `Combined with another user edit (v${snapshot.version}).`, 3000)
      } else if (snapshot.syncedToFlow) {
        pushToast('success', 'Synced to OneDrive', `Saved & updated Excel (v${snapshot.version}).`, 2500)
      } else if (!skipOneDriveFlow) {
        pushToast('success', 'Changes synced', `Shared report updated (v${snapshot.version}).`, 2200)
      }
      return true
    } catch (err) {
      if (err instanceof SharePasscodeRequiredError) {
        if (isSharedMode.value) {
          shareStatus.value = 'passcode_required'
          shareHasPasscode.value = true
          shareError.value = err.message
          pushToast('warning', 'Passcode required', err.message)
          return false
        }
        if (!hasRetriedAuth) {
          const refreshed = await fetchShareStatus()
          if (refreshed?.active && refreshed.token) {
            isSyncingSharedInFlight.value = false
            isAutoSyncingOneDrive.value = false
            return syncSharedReport(refreshed.token, refreshed.version, true, skipOneDriveFlow)
          }
        }
        pushToast('warning', 'Passcode required', err.message)
        return false
      }
      if (err instanceof ShareRevokedError) {
        if (isSharedMode.value) {
          shareStatus.value = 'revoked'
          shareError.value = err.message
        } else if (ownerShareStatus.value) {
          ownerShareStatus.value = { ...ownerShareStatus.value, active: false, token: null }
        }
        pushToast('error', 'Share link revoked', err.message)
        return false
      }
      if (err instanceof ShareConflictError) {
        applyServerSharedSnapshot({
          report: err.report,
          version: err.version,
          updatedAt: err.report.updatedAt,
          webhookConfigured: shareWebhookConfigured.value,
        })
        pushToast('warning', 'Updated from remote edit', err.message)
        return false
      }
      const msg = err instanceof Error ? err.message : 'Failed to sync shared report.'
      pushToast('error', 'Share sync failed', msg)
      return false
    } finally {
      isSyncingSharedInFlight.value = false
      isAutoSyncingOneDrive.value = false
      if (pendingSharedSync) {
        const nextSkip = pendingSharedSkipFlow
        pendingSharedSync = false
        pendingSharedSkipFlow = true
        const nextToken = isSharedMode.value
          ? shareStatus.value === 'active'
            ? shareToken.value
            : ''
          : ownerShareStatus.value?.active && ownerShareStatus.value.token
            ? ownerShareStatus.value.token
            : ''
        const nextVer = isSharedMode.value
          ? shareVersion.value
          : ownerShareStatus.value?.version ?? 0
        if (nextToken) {
          void syncSharedReport(nextToken, nextVer, false, nextSkip)
        }
      }
    }
  }

  async function syncMyReportsFromServer(): Promise<void> {
    if (isSharedMode.value || !shareApi.listMyServerReports || isSyncingMyReports) return
    isSyncingMyReports = true
    try {
      const jiraId = currentJiraIdentity()
      const res = await shareApi.listMyServerReports({
        creatorKey: ownerKey.value,
        jiraIdentity: jiraId,
      })
      if (jiraId) {
        lastSyncedJiraIdentity = jiraId
      }
      rememberCreatorKey(res.creatorKey)
      shareWebhookConfigured.value = res.webhookConfigured
      if (typeof res.defaultSheetViewUrl === 'string') {
        defaultSheetViewUrl.value = res.defaultSheetViewUrl
      }
      if (typeof res.deleteCallbackUrl === 'string' && res.deleteCallbackUrl) {
        deleteCallbackUrl.value = res.deleteCallbackUrl
      }

      const deletedSet = new Set(Array.isArray(res.deletedReportIds) ? res.deletedReportIds : [])
      let removedRemotelyCount = 0
      let changedLocalList = false
      if (deletedSet.size > 0) {
        const nextStatusesAfterDel = { ...reportShareStatuses.value }
        const kept: ReportDocument[] = []
        for (const r of reports.value) {
          if (deletedSet.has(r.id)) {
            changedLocalList = true
            delete nextStatusesAfterDel[r.id]
            if (!locallyDeletedIds.has(r.id)) {
              removedRemotelyCount += 1
            }
          } else {
            kept.push(r)
          }
        }
        reportShareStatuses.value = nextStatusesAfterDel
        if (changedLocalList) {
          if (kept.length === 0) {
            const fresh = createDefaultReport()
            reports.value = [fresh]
            activeReportId.value = fresh.id
            selectedCompany.value = ''
          } else {
            reports.value = kept
            if (!reports.value.some((r) => r.id === activeReportId.value)) {
              activeReportId.value = reports.value[0].id
              selectedCompany.value = reports.value[0].clientName.trim()
            }
          }
          ownerShareStatus.value = reportShareStatuses.value[activeReportId.value] ?? null
          persist(false)
          ensureTickerRunning()
          if (removedRemotelyCount > 0) {
            pushToast(
              'info',
              removedRemotelyCount === 1 ? 'Report removed' : `${removedRemotelyCount} reports removed`,
              'Its Excel sheet was deleted in OneDrive.',
            )
          }
        }
      }

      const serverItems = Array.isArray(res.items) ? res.items : []
      const serverById = new Map(serverItems.map((item) => [item.report.id, item]))
      const localNewerReports: ReportDocument[] = []

      for (const r of reports.value) {
        if (deletedSet.has(r.id)) continue
        if (!r.clientName.trim() && r.records.length === 0) continue
        const serverItem = serverById.get(r.id)
        if (!serverItem || (r.updatedAt || '') > (serverItem.report.updatedAt || '')) {
          localNewerReports.push(r)
        }
      }

      if (serverItems.length > 0) {
        const nextStatuses = { ...reportShareStatuses.value }
        const byId = new Map(reports.value.map((r, idx) => [r.id, { report: r, idx }]))
        const hasOnlyEmptyPlaceholder =
          reports.value.length === 1 &&
          !reports.value[0].clientName.trim() &&
          reports.value[0].records.length === 0

        const mergedList = hasOnlyEmptyPlaceholder ? [] : [...reports.value]
        for (const item of serverItems) {
          if (deletedSet.has(item.report.id)) continue
          nextStatuses[item.report.id] = item.status
          const existingEntry = hasOnlyEmptyPlaceholder ? undefined : byId.get(item.report.id)
          const serverSheetUrl =
            typeof item.report.sheetViewUrl === 'string' &&
            /^https:\/\/.+/i.test(item.report.sheetViewUrl.trim()) &&
            !/\/:f:\//i.test(item.report.sheetViewUrl)
              ? item.report.sheetViewUrl.trim()
              : undefined
          if (!existingEntry) {
            mergedList.push({ ...item.report, sheetViewUrl: serverSheetUrl })
          } else if ((item.report.updatedAt || '') > (existingEntry.report.updatedAt || '')) {
            mergedList[existingEntry.idx] = {
              ...item.report,
              sheetViewUrl: serverSheetUrl ?? existingEntry.report.sheetViewUrl,
            }
          } else if (serverSheetUrl && existingEntry.report.sheetViewUrl !== serverSheetUrl) {
            mergedList[existingEntry.idx] = {
              ...existingEntry.report,
              sheetViewUrl: serverSheetUrl,
            }
          }
        }

        reportShareStatuses.value = nextStatuses
        if (mergedList.length > 0) {
          reports.value = mergedList
          if (!reports.value.some((r) => r.id === activeReportId.value)) {
            activeReportId.value = reports.value[0].id
            if (!selectedCompany.value) {
              selectedCompany.value = reports.value[0].clientName.trim()
            }
          }
          persist(false)
          ensureTickerRunning()
        }
      }

      ownerShareStatus.value = reportShareStatuses.value[activeReportId.value] ?? null

      // Reconcile any local reports that were missing or newer than server snapshot
      for (const localRep of localNewerReports) {
        if (
          localRep.id === activeReportId.value &&
          (shareWebhookConfigured.value || oneDriveConfig.value.enabled)
        ) {
          if (!oneDriveConfig.value.enabled && shareApi.saveOwnerServerReport) {
            void shareApi
              .saveOwnerServerReport({
                report: localRep,
                fileName: buildReportFileName(localRep, oneDriveConfig.value.fileNamePrefix),
                totalTime: formatMinutes(sumMinutes(localRep.records)),
                creatorKey: ownerKey.value,
                jiraIdentity: jiraId,
              })
              .then((saved) => rememberCreatorKey(saved.creatorKey))
              .catch(() => {})
          }
        } else {
          saveReportToServerQuietly(localRep)
        }
      }

      // Always ensure the active report's .xlsx exists in OneDrive on refresh/startup
      void ensureActiveSheetInOneDrive()
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
      }
      // Ignore offline/initial sync errors
    } finally {
      isSyncingMyReports = false
    }
  }

  async function fetchShareStatus(): Promise<ShareManageStatus | null> {
    if (isSharedMode.value) return null
    try {
      const status = await shareApi.getShareStatus(
        activeReport.value.id,
        ownerKey.value,
        undefined,
        currentJiraIdentity(),
      )
      setReportStatus(activeReport.value.id, status)
      shareWebhookConfigured.value = status.webhookConfigured
      if (status.active && status.token && status.version > 0) {
        void pollSharedReportIfIdle(true)
      }
      return status
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
        ownerShareStatus.value = {
          active: false,
          token: null,
          version: 0,
          updatedAt: null,
          webhookConfigured: err.webhookConfigured,
          requiresOwnerKey: true,
        }
        return ownerShareStatus.value
      }
      const msg = err instanceof Error ? err.message : 'Unable to check share status.'
      pushToast('error', 'Share status failed', msg)
      return null
    }
  }

  async function generateShareLink(passcode?: string): Promise<ShareManageStatus | null> {
    if (isSharedMode.value || isGloballyLocked.value) return null
    locks.isSyncingShare = true
    try {
      const fileName = buildReportFileName(activeReport.value, oneDriveConfig.value.fileNamePrefix)
      const status = await shareApi.createShareLink(
        activeReport.value,
        ownerKey.value,
        passcode,
        { fileName, totalTime: totalTimeFormatted.value },
        undefined,
        currentJiraIdentity(),
      )
      setReportStatus(activeReport.value.id, status)
      shareWebhookConfigured.value = status.webhookConfigured
      baseSharedRecords.value = cloneRecordsSnapshot(activeReport.value.records)
      pendingDeletedRecordIds.clear()
      notifySharePeers()
      pushToast('success', 'Share link ready', 'Anyone with this link can edit this report.')
      return status
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
      }
      const msg = err instanceof Error ? err.message : 'Unable to generate share link.'
      pushToast('error', 'Share failed', msg)
      return null
    } finally {
      locks.isSyncingShare = false
    }
  }

  async function regenerateShareLink(passcode?: string): Promise<ShareManageStatus | null> {
    if (isSharedMode.value || isGloballyLocked.value) return null
    locks.isSyncingShare = true
    try {
      const fileName = buildReportFileName(activeReport.value, oneDriveConfig.value.fileNamePrefix)
      const status = await shareApi.regenerateShareLink(
        activeReport.value,
        ownerKey.value,
        passcode,
        { fileName, totalTime: totalTimeFormatted.value },
        undefined,
        currentJiraIdentity(),
      )
      setReportStatus(activeReport.value.id, status)
      shareWebhookConfigured.value = status.webhookConfigured
      baseSharedRecords.value = cloneRecordsSnapshot(activeReport.value.records)
      pendingDeletedRecordIds.clear()
      notifySharePeers()
      pushToast(
        'success',
        'Share link regenerated',
        'Previous link and saved passcode sessions were invalidated immediately.',
      )
      return status
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
      }
      const msg = err instanceof Error ? err.message : 'Unable to regenerate share link.'
      pushToast('error', 'Regenerate failed', msg)
      return null
    } finally {
      locks.isSyncingShare = false
    }
  }

  async function setSharePasscode(passcode: string): Promise<ShareManageStatus | null> {
    if (isSharedMode.value || isGloballyLocked.value) return null
    locks.isSyncingShare = true
    try {
      const status = await shareApi.updateSharePasscode(
        activeReport.value.id,
        passcode,
        ownerKey.value,
      )
      setReportStatus(activeReport.value.id, status)
      notifySharePeers()
      pushToast(
        'success',
        status.hasPasscode ? 'Passcode updated' : 'Passcode removed',
        status.hasPasscode ? 'Existing guest sessions must enter the new passcode.' : undefined,
      )
      return status
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
      }
      const msg = err instanceof Error ? err.message : 'Unable to update passcode.'
      pushToast('error', 'Passcode update failed', msg)
      return null
    } finally {
      locks.isSyncingShare = false
    }
  }

  async function revokeShareLink(): Promise<boolean> {
    if (isSharedMode.value || isGloballyLocked.value) return false
    locks.isSyncingShare = true
    try {
      const status = await shareApi.revokeShareLink(activeReport.value.id, ownerKey.value)
      setReportStatus(activeReport.value.id, status)
      notifySharePeers()
      pushToast('info', 'Share link revoked', 'Shared edit access has been disabled.')
      return true
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
      }
      const msg = err instanceof Error ? err.message : 'Unable to revoke share link.'
      pushToast('error', 'Revoke failed', msg)
      return false
    } finally {
      locks.isSyncingShare = false
    }
  }

  async function generateViewShareLink(passcode?: string): Promise<ShareManageStatus | null> {
    if (isSharedMode.value || isGloballyLocked.value || !shareApi.createViewShareLink) return null
    locks.isSyncingShare = true
    try {
      const status = await shareApi.createViewShareLink(
        activeReport.value,
        ownerKey.value,
        passcode,
        undefined,
        currentJiraIdentity(),
      )
      setReportStatus(activeReport.value.id, status)
      shareWebhookConfigured.value = status.webhookConfigured
      notifySharePeers()
      pushToast('success', 'View-only link ready', 'Anyone with this link can view updates without editing.')
      return status
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
      }
      const msg = err instanceof Error ? err.message : 'Unable to generate view-only link.'
      pushToast('error', 'View-only share failed', msg)
      return null
    } finally {
      locks.isSyncingShare = false
    }
  }

  async function regenerateViewShareLink(passcode?: string): Promise<ShareManageStatus | null> {
    if (isSharedMode.value || isGloballyLocked.value || !shareApi.regenerateViewShareLink) return null
    locks.isSyncingShare = true
    try {
      const status = await shareApi.regenerateViewShareLink(
        activeReport.value,
        ownerKey.value,
        passcode,
        undefined,
        currentJiraIdentity(),
      )
      setReportStatus(activeReport.value.id, status)
      shareWebhookConfigured.value = status.webhookConfigured
      notifySharePeers()
      pushToast('success', 'View-only link regenerated', 'Previous view-only link was invalidated. Edit links remain unchanged.')
      return status
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
      }
      const msg = err instanceof Error ? err.message : 'Unable to regenerate view-only link.'
      pushToast('error', 'Regenerate failed', msg)
      return null
    } finally {
      locks.isSyncingShare = false
    }
  }

  async function setViewSharePasscode(passcode: string): Promise<ShareManageStatus | null> {
    if (isSharedMode.value || isGloballyLocked.value || !shareApi.updateViewSharePasscode) return null
    locks.isSyncingShare = true
    try {
      const status = await shareApi.updateViewSharePasscode(
        activeReport.value.id,
        passcode,
        ownerKey.value,
      )
      setReportStatus(activeReport.value.id, status)
      notifySharePeers()
      pushToast(
        'success',
        status.viewHasPasscode ? 'View-only passcode updated' : 'View-only passcode removed',
        status.viewHasPasscode ? 'Existing view-only sessions must enter the new passcode.' : undefined,
      )
      return status
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
      }
      const msg = err instanceof Error ? err.message : 'Unable to update view-only passcode.'
      pushToast('error', 'Passcode update failed', msg)
      return null
    } finally {
      locks.isSyncingShare = false
    }
  }

  async function revokeViewShareLink(): Promise<boolean> {
    if (isSharedMode.value || isGloballyLocked.value || !shareApi.revokeViewShareLink) return false
    locks.isSyncingShare = true
    try {
      const status = await shareApi.revokeViewShareLink(activeReport.value.id, ownerKey.value)
      setReportStatus(activeReport.value.id, status)
      notifySharePeers()
      pushToast('info', 'View-only link revoked', 'Edit share links remain unchanged.')
      return true
    } catch (err) {
      if (err instanceof ShareOwnerAuthError) {
        ownerAuthRequired.value = true
        shareWebhookConfigured.value = err.webhookConfigured
      }
      const msg = err instanceof Error ? err.message : 'Unable to revoke view-only link.'
      pushToast('error', 'Revoke failed', msg)
      return false
    } finally {
      locks.isSyncingShare = false
    }
  }

  async function unlockOwnerSession(passphrase: string): Promise<boolean> {
    if (!shareApi.ownerLogin) {
      ownerAuthRequired.value = false
      return true
    }
    isUnlockingOwner.value = true
    ownerAuthError.value = null
    try {
      const res = await shareApi.ownerLogin(passphrase)
      ownerAuthRequired.value = false
      ownerAuthError.value = null
      if (typeof res.webhookConfigured === 'boolean') {
        shareWebhookConfigured.value = res.webhookConfigured
      }
      await syncMyReportsFromServer()
      await fetchShareStatus()
      return true
    } catch (err) {
      ownerAuthRequired.value = true
      ownerAuthError.value = err instanceof Error ? err.message : 'Incorrect owner passphrase.'
      return false
    } finally {
      isUnlockingOwner.value = false
    }
  }

  async function saveHiddenWebhookUrl(url: string, folderPath: string): Promise<boolean> {
    try {
      const res = await shareApi.setLocalServerWebhook(url, folderPath, ownerKey.value)
      shareWebhookConfigured.value = res.webhookConfigured
      if (ownerShareStatus.value) {
        ownerShareStatus.value = {
          ...ownerShareStatus.value,
          webhookConfigured: res.webhookConfigured,
        }
      }
      pushToast(
        'success',
        res.webhookConfigured ? 'Hidden server webhook saved' : 'Hidden server webhook cleared',
      )
      return true
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save hidden webhook.'
      pushToast('error', 'Webhook save failed', msg)
      return false
    }
  }

  function exitSharedMode() {
    shareToken.value = ''
    sharedReport.value = null
    shareStatus.value = 'idle'
    shareError.value = null
    sharePasscodeClientName.value = ''
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.searchParams.delete('share')
      const rawHash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash
      if (rawHash) {
        const hashParams = new URLSearchParams(rawHash)
        hashParams.delete('share')
        const nextHash = hashParams.toString()
        url.hash = nextHash ? `#${nextHash}` : ''
      }
      window.history.replaceState({}, '', url.toString())
    }
  }

  function syncLocationHash() {
    if (typeof window === 'undefined') return
    const nextToken = readShareTokenFromLocation()
    if (nextToken === shareToken.value) return
    if (!nextToken) {
      exitSharedMode()
      return
    }
    shareToken.value = nextToken
    sharedReport.value = null
    shareVersion.value = 0
    deferredRemoteSnapshot.value = null
    void loadSharedReport(nextToken)
  }

  if (shareBroadcast) {
    shareBroadcast.onmessage = () => {
      void pollSharedReportIfIdle()
      if (!isSharedMode.value) {
        void fetchShareStatus()
      }
    }
  }

  function dispose() {
    jiraFetchGeneration++
    isLoadingMoreJira.value = false
    clearAutoOneDriveTimer()
    pendingAutoOneDriveReportId = null
    pendingSharedSync = false
    isSyncingSharedInFlight.value = false
    isAutoSyncingOneDrive.value = false
    deferredRemoteSnapshot.value = null
    try {
      shareBroadcast?.close()
    } catch {
      // Ignore close error
    }
    if (tickerHandle !== null) {
      clearInterval(tickerHandle)
      tickerHandle = null
    }
  }

  return {
    reports,
    activeReportId,
    activeReport,
    selectedSpace,
    selectedCompany,
    jiraDateRange,
    isLoadingMoreJira,
    records,
    totalMinutes,
    totalTimeFormatted,
    liveTotalTimeFormatted,
    liveTotalRemainderSeconds,
    uniqueTicketCount,
    existingTicketNos,
    availableSpaces,
    availableClients,
    availableServiceTypes,
    availableCategories,
    availableSubCategories,
    activeTimerRecord,
    activeTimerRecords,
    oneDriveConfig,
    locks,
    isGloballyLocked,
    activeLockLabel,
    shareToken,
    shareAccessMode,
    isSharedMode,
    isReadOnlyShared,
    isAutoSyncingOneDrive,
    shareVersion,
    shareStatus,
    shareError,
    sharePasscodeClientName,
    shareHasPasscode,
    shareUpdatedAt,
    shareWebhookConfigured,
    defaultSheetViewUrl,
    deleteCallbackUrl,
    effectiveSheetViewUrl,
    ownerShareStatus,
    reportShareStatuses,
    ownerAuthRequired,
    ownerAuthError,
    isUnlockingOwner,
    ownerKey,
    jiraSession,
    jiraTickets,
    toasts,
    nowMs,
    canEditRecord,
    canDeleteRecord,
    canToggleTimer,
    beginEdit,
    endEdit,
    addRecord,
    updateRecord,
    deleteRecord,
    startTimer,
    stopTimer,
    resetRecordTime,
    restorePreviousRecordTime,
    updateRecordTime,
    updateRecordApplication,
    createReport,
    switchReport,
    selectSpace,
    selectClient,
    setJiraDateRange,
    setJiraCompanyScope,
    updateReportMetadata,
    updateReportSheetViewUrl,
    updateDefaultSheetViewUrl,
    deleteReport,
    checkJiraSession,
    refreshJiraTickets,
    importJiraTickets,
    exportToExcel,
    syncToOneDrive,
    updateOneDriveConfig,
    setOwnerKey,
    unlockOwnerSession,
    loadSharedReport,
    unlockSharedReport,
    syncSharedReport,
    pollSharedReportIfIdle,
    flushDeferredRemoteSnapshot,
    syncLocationHash,
    syncMyReportsFromServer,
    fetchShareStatus,
    generateShareLink,
    regenerateShareLink,
    setSharePasscode,
    revokeShareLink,
    generateViewShareLink,
    regenerateViewShareLink,
    setViewSharePasscode,
    revokeViewShareLink,
    saveHiddenWebhookUrl,
    exitSharedMode,
    pushToast,
    dismissToast,
    dispose,
  }
}

let singletonStore: ReturnType<typeof createReportStore> | null = null

export function useReportStore() {
  if (!singletonStore) {
    singletonStore = createReportStore()
  }
  return singletonStore
}

import { describe, expect, it, vi } from 'vitest'
import {
  ShareConflictError,
  ShareOwnerAuthError,
  SharePasscodeRequiredError,
  ShareRevokedError,
  type ShareManageStatus,
  type SharedReportSnapshot,
} from '../services/shareService'
import { createReportStore } from '../stores/useReportStore'
import type { ReportDocument } from '../types/report'

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear() {
      map.clear()
    },
    getItem(key: string) {
      return map.get(key) ?? null
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null
    },
    removeItem(key: string) {
      map.delete(key)
    },
    setItem(key: string, value: string) {
      map.set(key, value)
    },
  }
}

function createInMemoryShareBackend() {
  const records = new Map<
    string,
    {
      reportId: string
      token: string
      revoked: boolean
      version: number
      report: ReportDocument
      updatedAt: string
      passcode?: string
      authorizedSession: boolean
    }
  >()
  const tokens = new Map<string, string>()
  let seq = 1

  return {
    async getShareStatus(reportId: string): Promise<ShareManageStatus> {
      const rec = records.get(reportId)
      return {
        exists: Boolean(rec),
        active: Boolean(rec && !rec.revoked && rec.token),
        token: rec && !rec.revoked ? rec.token : null,
        version: rec?.version ?? 0,
        updatedAt: rec?.updatedAt ?? null,
        hasPasscode: Boolean(rec?.passcode),
        webhookConfigured: true,
      }
    },
    async createShareLink(
      report: ReportDocument,
      _ownerKey?: string,
      passcode?: string,
    ): Promise<ShareManageStatus> {
      const existing = records.get(report.id)
      if (existing && !existing.revoked && existing.token) {
        return {
          active: true,
          token: existing.token,
          version: existing.version,
          updatedAt: existing.updatedAt,
          hasPasscode: Boolean(existing.passcode),
          webhookConfigured: true,
        }
      }
      const token = `tk_test_${seq++}`
      const now = new Date().toISOString()
      const trimmedPin = passcode?.trim() || undefined
      const next = {
        reportId: report.id,
        token,
        revoked: false,
        version: (existing?.version ?? 0) + 1,
        report: JSON.parse(JSON.stringify(report)) as ReportDocument,
        updatedAt: now,
        passcode: trimmedPin,
        authorizedSession: false,
      }
      records.set(report.id, next)
      tokens.set(token, report.id)
      return {
        active: true,
        token,
        version: next.version,
        updatedAt: now,
        hasPasscode: Boolean(trimmedPin),
        webhookConfigured: true,
      }
    },
    async regenerateShareLink(
      report: ReportDocument,
      _ownerKey?: string,
      passcode?: string,
    ): Promise<ShareManageStatus> {
      const existing = records.get(report.id)
      if (existing?.token) tokens.delete(existing.token)
      const token = `tk_test_${seq++}`
      const now = new Date().toISOString()
      const nextPin =
        typeof passcode === 'string' ? passcode.trim() || undefined : existing?.passcode
      const next = {
        reportId: report.id,
        token,
        revoked: false,
        version: (existing?.version ?? 0) + 1,
        report: JSON.parse(JSON.stringify(report)) as ReportDocument,
        updatedAt: now,
        passcode: nextPin,
        authorizedSession: false,
      }
      records.set(report.id, next)
      tokens.set(token, report.id)
      return {
        active: true,
        token,
        version: next.version,
        updatedAt: now,
        hasPasscode: Boolean(nextPin),
        webhookConfigured: true,
      }
    },
    async updateSharePasscode(reportId: string, passcode: string): Promise<ShareManageStatus> {
      const existing = records.get(reportId)
      if (!existing || existing.revoked) throw new Error('No active link')
      existing.passcode = passcode.trim() || undefined
      existing.authorizedSession = false
      return {
        active: true,
        token: existing.token,
        version: existing.version,
        updatedAt: existing.updatedAt,
        hasPasscode: Boolean(existing.passcode),
        webhookConfigured: true,
      }
    },
    async revokeShareLink(reportId: string): Promise<ShareManageStatus> {
      const existing = records.get(reportId)
      if (existing) {
        if (existing.token) tokens.delete(existing.token)
        existing.revoked = true
        existing.token = ''
        existing.authorizedSession = false
      }
      return {
        active: false,
        token: null,
        version: existing?.version ?? 0,
        updatedAt: new Date().toISOString(),
        hasPasscode: Boolean(existing?.passcode),
        webhookConfigured: true,
      }
    },
    async setLocalServerWebhook() {
      return { ok: true, webhookConfigured: true }
    },
    async pushServerOneDriveReport() {
      return { ok: true, synced: true, message: 'Auto-synced via server webhook.' }
    },
    async fetchSharedReport(token: string): Promise<SharedReportSnapshot> {
      const reportId = tokens.get(token)
      const rec = reportId ? records.get(reportId) : undefined
      if (!rec || rec.revoked || rec.token !== token) {
        throw new ShareRevokedError('This share link is invalid or has been revoked.')
      }
      if (rec.passcode && !rec.authorizedSession) {
        throw new SharePasscodeRequiredError('Passcode required.', rec.report.clientName)
      }
      return {
        report: JSON.parse(JSON.stringify(rec.report)) as ReportDocument,
        version: rec.version,
        updatedAt: rec.updatedAt,
        hasPasscode: Boolean(rec.passcode),
        webhookConfigured: true,
      }
    },
    async verifySharedPasscode(token: string, passcode: string): Promise<SharedReportSnapshot> {
      const reportId = tokens.get(token)
      const rec = reportId ? records.get(reportId) : undefined
      if (!rec || rec.revoked || rec.token !== token) {
        throw new ShareRevokedError('This share link is invalid or has been revoked.')
      }
      if (rec.passcode && rec.passcode !== passcode) {
        throw new SharePasscodeRequiredError('Incorrect passcode.', rec.report.clientName)
      }
      rec.authorizedSession = true
      return {
        report: JSON.parse(JSON.stringify(rec.report)) as ReportDocument,
        version: rec.version,
        updatedAt: rec.updatedAt,
        hasPasscode: Boolean(rec.passcode),
        webhookConfigured: true,
      }
    },
    async pushSharedReport(params: {
      token: string
      expectedVersion: number
      report: ReportDocument
    }): Promise<SharedReportSnapshot> {
      const reportId = tokens.get(params.token)
      const rec = reportId ? records.get(reportId) : undefined
      if (!rec || rec.revoked || rec.token !== params.token) {
        throw new ShareRevokedError('This share link is invalid or has been revoked.')
      }
      if (rec.passcode && !rec.authorizedSession) {
        throw new SharePasscodeRequiredError('Passcode required.', rec.report.clientName)
      }
      if (params.expectedVersion !== rec.version) {
        throw new ShareConflictError(
          'Conflict',
          JSON.parse(JSON.stringify(rec.report)) as ReportDocument,
          rec.version,
        )
      }
      rec.version += 1
      rec.report = JSON.parse(JSON.stringify(params.report)) as ReportDocument
      rec.updatedAt = new Date().toISOString()
      return {
        report: JSON.parse(JSON.stringify(rec.report)) as ReportDocument,
        version: rec.version,
        updatedAt: rec.updatedAt,
        hasPasscode: Boolean(rec.passcode),
        webhookConfigured: true,
        syncedToFlow: true,
        flowMessage: 'Auto-synced to OneDrive.',
      }
    },
  }
}

describe('share link lifecycle, passcode auth & 2-way sync', () => {
  it('supports passcode gate, persistent session, 2-way sync, regenerate invalidation, and revoke', async () => {
    const backend = createInMemoryShareBackend()
    const ownerStore = createReportStore({
      storage: createMemoryStorage(),
      shareClient: backend,
    })

    ownerStore.updateReportMetadata({
      clientName: 'Frontier Wealth',
      reportPeriod: '2026-12',
      title: 'Monthly MSS Report',
    })

    const created = await ownerStore.generateShareLink('4829')
    expect(created?.active).toBe(true)
    expect(created?.hasPasscode).toBe(true)
    const token1 = created!.token!

    // Guest opens shared link -> must enter passcode first
    const guestStore = createReportStore({
      storage: createMemoryStorage(),
      shareToken: token1,
      shareClient: backend,
    })
    expect(guestStore.isSharedMode.value).toBe(true)
    expect(await guestStore.loadSharedReport()).toBe(false)
    expect(guestStore.shareStatus.value).toBe('passcode_required')

    // Wrong passcode stays locked
    expect(await guestStore.unlockSharedReport('0000')).toBe(false)
    expect(guestStore.shareStatus.value).toBe('passcode_required')

    // Correct passcode unlocks & persists across refresh
    expect(await guestStore.unlockSharedReport('4829')).toBe(true)
    expect(guestStore.shareStatus.value).toBe('active')
    expect(guestStore.activeReport.value.clientName).toBe('Frontier Wealth')
    expect(await guestStore.loadSharedReport()).toBe(true)

    // Guest adds a record -> auto-syncs to backend
    guestStore.addRecord({
      serviceType: 'Incident',
      category: 'M365',
      subCategory: 'Exchange Online',
      taskDescription: 'Fix mail routing rule',
      itemApplication: 'Exchange',
      engineer: 'Ocean',
      minutes: 45,
      ticketNo: 'MSS-9001',
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(guestStore.shareVersion.value).toBe(2)

    // Owner regenerates link -> old token1 must immediately be rejected
    const regen = await ownerStore.regenerateShareLink()
    const token2 = regen!.token!
    expect(token2).not.toBe(token1)
    expect(await guestStore.loadSharedReport(token1)).toBe(false)
    expect(guestStore.shareStatus.value).toBe('revoked')

    // Revoke link -> token2 must also be rejected
    expect(await ownerStore.revokeShareLink()).toBe(true)
    expect(await guestStore.loadSharedReport(token2)).toBe(false)
    expect(guestStore.shareStatus.value).toBe('revoked')

    ownerStore.dispose()
    guestStore.dispose()
  })

  it('preserves server webhookConfigured on owner 401 and pushes via server endpoint without browser flowUrl', async () => {
    const pushServerOneDriveReport = vi.fn().mockResolvedValue({
      ok: true,
      synced: true,
      message: 'Auto-synced via server TEAMS_WEBHOOK_URL.',
    })
    const store = createReportStore({
      storage: createMemoryStorage(),
      shareClient: {
        async getShareStatus() {
          throw new ShareOwnerAuthError('Invalid owner key', true)
        },
        pushServerOneDriveReport,
      },
    })

    const status = await store.fetchShareStatus()
    expect(status?.requiresOwnerKey).toBe(true)
    expect(status?.webhookConfigured).toBe(true)
    expect(store.ownerShareStatus.value?.webhookConfigured).toBe(true)
    expect(store.shareWebhookConfigured.value).toBe(true)

    // Browser oneDriveConfig is disabled and has no flowUrl
    expect(store.oneDriveConfig.value.enabled).toBe(false)
    expect(store.oneDriveConfig.value.flowUrl).toBe('')

    store.addRecord({
      serviceType: 'Incident',
      category: 'M365',
      subCategory: 'Exchange Online',
      taskDescription: 'Check mail queue',
      itemApplication: 'Exchange',
      engineer: 'Ocean',
      minutes: 30,
      ticketNo: 'MSS-9002',
    })

    const ok = await store.syncToOneDrive()
    expect(ok).toBe(true)
    expect(pushServerOneDriveReport).toHaveBeenCalledTimes(1)
    expect(store.locks.isSyncingOneDrive).toBe(false)
    store.dispose()
  })

  it('auto-pushes unshared owner reports to OneDrive on save and strictly locks UI while in flight', async () => {
    let resolvePush!: () => void
    const pushGate = new Promise<void>((resolve) => {
      resolvePush = resolve
    })
    const pushServerOneDriveReport = vi.fn(async () => {
      await pushGate
      return {
        ok: true,
        synced: true,
        message: 'Auto-synced to OneDrive.',
      }
    })
    const store = createReportStore({
      storage: createMemoryStorage(),
      autoSyncDebounceMs: 10,
      shareClient: {
        async getShareStatus() {
          return {
            active: false,
            token: null,
            version: 0,
            updatedAt: null,
            webhookConfigured: true,
            requiresOwnerKey: false,
          }
        },
        pushServerOneDriveReport,
      },
    })

    await store.fetchShareStatus()
    expect(store.shareWebhookConfigured.value).toBe(true)

    const rec = store.addRecord({
      serviceType: 'Incident',
      category: 'M365',
      subCategory: 'Exchange Online',
      taskDescription: 'Fix mail rule',
      itemApplication: '',
      engineer: 'Ocean',
      minutes: 15,
      ticketNo: 'MSS-9010',
    })!
    // Coalesce rapid synchronous edits into one auto-save
    store.updateRecordApplication(rec.id, 'Exchange Online')

    // Wait for debounce to start the in-flight request
    await new Promise((r) => setTimeout(r, 25))
    expect(pushServerOneDriveReport).toHaveBeenCalledTimes(1)
    expect(store.isAutoSyncingOneDrive.value).toBe(true)
    expect(store.isGloballyLocked.value).toBe(true)
    expect(store.activeLockLabel.value).toBe('Syncing report to OneDrive...')

    // Conflicting edits must be blocked while auto-save is in flight
    const blocked = store.addRecord({
      serviceType: 'Incident',
      category: 'M365',
      subCategory: 'Teams',
      taskDescription: 'Should be blocked',
      itemApplication: '',
      engineer: 'Ocean',
      minutes: 5,
      ticketNo: 'MSS-9011',
    })
    expect(blocked).toBeNull()

    resolvePush()
    await new Promise((r) => setTimeout(r, 20))
    expect(pushServerOneDriveReport).toHaveBeenCalledWith(
      expect.objectContaining({
        report: expect.objectContaining({
          records: [expect.objectContaining({ itemApplication: 'Exchange Online' })],
        }),
      }),
      expect.stringMatching(/^ck_/),
    )
    expect(store.isAutoSyncingOneDrive.value).toBe(false)
    expect(store.isGloballyLocked.value).toBe(false)
    expect(store.activeLockLabel.value).toBeNull()
    store.dispose()
  })

  it('restores a creator reports and share statuses across a fresh browser session without any secret', async () => {
    const savedReport: ReportDocument = {
      id: 'rep-server-1',
      clientName: 'Northwind Holdings',
      reportPeriod: '2026-12',
      title: 'Monthly MSS Support Service Report',
      updatedAt: '2026-12-21T08:00:00Z',
      records: [
        {
          id: 'rec-1',
          serviceType: 'Incident',
          category: 'M365',
          subCategory: 'Exchange Online',
          taskDescription: 'Restore mailbox delegation',
          itemApplication: 'Exchange',
          engineer: 'Ocean',
          minutes: 40,
          ticketNo: 'MSS-5001',
          timerStartedAt: null,
          createdAt: '2026-12-21T08:00:00Z',
          updatedAt: '2026-12-21T08:00:00Z',
        },
      ],
    }

    const freshStore = createReportStore({
      storage: createMemoryStorage(),
      shareClient: {
        async listMyServerReports() {
          return {
            creatorKey: 'ck_persisted_creator_1234567890',
            webhookConfigured: true,
            items: [
              {
                report: savedReport,
                status: {
                  exists: true,
                  active: true,
                  token: 'tk_restored_1',
                  version: 4,
                  updatedAt: '2026-12-21T08:00:00Z',
                  hasPasscode: false,
                  webhookConfigured: true,
                  requiresOwnerKey: false,
                },
              },
            ],
          }
        },
      },
    })

    await freshStore.syncMyReportsFromServer()
    expect(freshStore.reports.value).toHaveLength(1)
    expect(freshStore.activeReport.value.clientName).toBe('Northwind Holdings')
    expect(freshStore.reportShareStatuses.value['rep-server-1']?.active).toBe(true)
    expect(freshStore.ownerShareStatus.value?.version).toBe(4)
    expect(freshStore.shareWebhookConfigured.value).toBe(true)
    freshStore.dispose()
  })

  it('live-syncs record updates, timers, passcode changes, passcode removal, and revoke with toasts', async () => {
    const backend = createInMemoryShareBackend()
    const ownerStore = createReportStore({
      storage: createMemoryStorage(),
      shareClient: backend,
    })

    ownerStore.updateReportMetadata({
      clientName: 'Frontier Wealth',
      reportPeriod: '2026-12',
      title: 'Monthly MSS Report',
    })
    const created = await ownerStore.generateShareLink('')
    const token = created!.token!

    const guestStore = createReportStore({
      storage: createMemoryStorage(),
      shareToken: token,
      shareClient: backend,
    })
    expect(await guestStore.loadSharedReport()).toBe(true)
    expect(guestStore.shareStatus.value).toBe('active')

    // 1. Owner adds a record & starts timer -> guest polls & sees both + toast
    const rec = ownerStore.addRecord({
      serviceType: 'Incident',
      category: 'M365',
      subCategory: 'Exchange Online',
      taskDescription: 'Check transport rule',
      itemApplication: 'Exchange',
      engineer: 'Ocean',
      minutes: 10,
      ticketNo: 'MSS-9100',
    })!
    await new Promise((r) => setTimeout(r, 20))
    expect(await guestStore.pollSharedReportIfIdle()).toBe(true)
    expect(guestStore.records.value.map((r) => r.ticketNo)).toEqual(['MSS-9100'])
    expect(guestStore.toasts.value.some((t) => t.title === 'Shared report updated')).toBe(true)

    ownerStore.startTimer(rec.id, 1_700_000_000_000)
    await new Promise((r) => setTimeout(r, 20))
    expect(await guestStore.pollSharedReportIfIdle()).toBe(true)
    expect(guestStore.records.value[0].timerStartedAt).toBe(1_700_000_000_000)

    // 2. Owner enables passcode -> guest auto-locks & sees warning toast
    await ownerStore.setSharePasscode('7777')
    await guestStore.pollSharedReportIfIdle()
    expect(guestStore.shareStatus.value).toBe('passcode_required')
    expect(guestStore.toasts.value.some((t) => t.title === 'Passcode required')).toBe(true)

    // 3. Owner removes passcode -> guest auto-unlocks back to active & sees toast
    await ownerStore.setSharePasscode('')
    expect(await guestStore.pollSharedReportIfIdle()).toBe(true)
    expect(guestStore.shareStatus.value).toBe('active')
    expect(guestStore.toasts.value.some((t) => t.title === 'Report unlocked')).toBe(true)

    // 4. Owner revokes share link -> guest immediately sees revoked state & toast
    await ownerStore.revokeShareLink()
    await guestStore.pollSharedReportIfIdle()
    expect(guestStore.shareStatus.value).toBe('revoked')
    expect(guestStore.toasts.value.some((t) => t.title === 'Share link revoked')).toBe(true)

    ownerStore.dispose()
    guestStore.dispose()
  })

  it('live-polls updates on view-only shared links while blocking edits', async () => {
    let version = 1
    let serverReport: ReportDocument = {
      id: 'rep-view-1',
      clientName: 'Frontier Wealth',
      reportPeriod: '2026-12',
      title: 'Monthly MSS Report',
      updatedAt: '2026-12-24T01:00:00Z',
      records: [],
    }
    const viewStore = createReportStore({
      storage: createMemoryStorage(),
      shareToken: 'tkv_readonly_live_1',
      shareClient: {
        async fetchSharedReport(): Promise<SharedReportSnapshot> {
          return {
            report: JSON.parse(JSON.stringify(serverReport)) as ReportDocument,
            version,
            updatedAt: serverReport.updatedAt,
            webhookConfigured: true,
            accessMode: 'view',
          }
        },
        async pushSharedReport() {
          throw new Error('View-only store must never push edits')
        },
      },
    })

    expect(await viewStore.loadSharedReport()).toBe(true)
    expect(viewStore.isReadOnlyShared.value).toBe(true)
    expect(viewStore.records.value).toHaveLength(0)

    // Local edits remain strictly blocked
    expect(
      viewStore.addRecord({
        serviceType: 'Incident',
        category: 'M365',
        subCategory: 'Exchange Online',
        taskDescription: 'Blocked edit',
        itemApplication: '',
        engineer: 'Guest',
        minutes: 10,
        ticketNo: 'MSS-9999',
      }),
    ).toBeNull()

    // Remote update arrives -> view-only poll picks it up live with toast
    version = 2
    serverReport = {
      ...serverReport,
      updatedAt: '2026-12-24T01:05:00Z',
      records: [
        {
          id: 'rec-live-1',
          serviceType: 'Incident',
          category: 'M365',
          subCategory: 'Exchange Online',
          taskDescription: 'Added by owner',
          itemApplication: 'Exchange',
          engineer: 'Ocean',
          minutes: 30,
          ticketNo: 'MSS-7777',
          timerStartedAt: null,
          createdAt: '2026-12-24T01:05:00Z',
          updatedAt: '2026-12-24T01:05:00Z',
        },
      ],
    }
    expect(await viewStore.pollSharedReportIfIdle()).toBe(true)
    expect(viewStore.shareVersion.value).toBe(2)
    expect(viewStore.records.value.map((r) => r.ticketNo)).toEqual(['MSS-7777'])
    expect(viewStore.toasts.value.some((t) => t.title === 'Shared report updated')).toBe(true)
    viewStore.dispose()
  })
})

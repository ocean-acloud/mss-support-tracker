<script setup lang="ts">
import { Tab, TabGroup, TabList, TabPanel, TabPanels } from '@headlessui/vue'
import { BarChart3, ClipboardList, Ticket } from 'lucide-vue-next'
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import AppHeader from './components/AppHeader.vue'
import JiraSessionBanner from './components/JiraSessionBanner.vue'
import MonthSelect from './components/MonthSelect.vue'
import ReportTable from './components/ReportTable.vue'
import SummaryStrip from './components/SummaryStrip.vue'
import TableSkeleton from './components/TableSkeleton.vue'
import ToastContainer from './components/ToastContainer.vue'

const AnalyticsPanel = defineAsyncComponent(() => import('./components/AnalyticsPanel.vue'))
const ConfirmDialog = defineAsyncComponent(() => import('./components/ConfirmDialog.vue'))
const JiraImportPanel = defineAsyncComponent(() => import('./components/JiraImportPanel.vue'))
const OneDriveSettingsDialog = defineAsyncComponent(
  () => import('./components/OneDriveSettingsDialog.vue'),
)
const RecordFormDialog = defineAsyncComponent(() => import('./components/RecordFormDialog.vue'))
const ReportSettingsDialog = defineAsyncComponent(
  () => import('./components/ReportSettingsDialog.vue'),
)
const ShareLinkDialog = defineAsyncComponent(() => import('./components/ShareLinkDialog.vue'))
import { useReportStore } from './stores/useReportStore'
import type { JiraTicket, OneDriveConfig, SupportRecord, SupportRecordDraft } from './types/report'
import { ALL_MONTHS, filterByMonth, listMonthKeys, recordMonthKey, sortNewestFirst } from './utils/month'
import { formatElapsedSeconds, formatMinutes } from './utils/time'

const store = useReportStore()

const selectedTab = ref(0)
const selectedMonth = ref<string>(ALL_MONTHS)

watch(
  () => store.activeReport.value.id,
  () => {
    selectedMonth.value = ALL_MONTHS
  },
)

const availableReportMonths = computed<string[]>(() =>
  listMonthKeys(store.records.value.map(recordMonthKey)),
)

const displayedRecords = computed<SupportRecord[]>(() =>
  sortNewestFirst(filterByMonth(store.records.value, selectedMonth.value)),
)

const displayedTotalSeconds = computed<number>(() => {
  let total = 0
  for (const r of displayedRecords.value) {
    const baseMinutes = Number.isFinite(r.minutes) ? Math.max(0, Math.round(r.minutes)) : 0
    const remainder = Number.isFinite(r.remainderSeconds)
      ? Math.max(0, Math.floor(r.remainderSeconds!))
      : 0
    const running =
      r.timerStartedAt !== null
        ? Math.max(0, Math.floor((store.nowMs.value - r.timerStartedAt) / 1000))
        : 0
    total += baseMinutes * 60 + remainder + running
  }
  return total
})

const displayedTotalTimeFormatted = computed<string>(() =>
  formatMinutes(Math.floor(displayedTotalSeconds.value / 60)),
)

const displayedTotalRemainderSeconds = computed<number>(() => displayedTotalSeconds.value % 60)

const displayedUniqueTicketCount = computed<number>(() => {
  const set = new Set<string>()
  for (const r of displayedRecords.value) {
    const normalized = r.ticketNo.trim().toUpperCase()
    if (normalized) set.add(normalized)
  }
  return set.size
})
const isRecordDialogOpen = ref(false)
const editingRecord = ref<SupportRecord | null>(null)
const isOneDriveDialogOpen = ref(false)
const isReportSettingsOpen = ref(false)
const isShareDialogOpen = ref(false)
const passcodeAttempt = ref('')
const ownerPassphraseAttempt = ref('')
const recordToDelete = ref<SupportRecord | null>(null)
const pendingTimerAction = ref<{ action: 'start' | 'stop'; record: SupportRecord } | null>(null)

function requestStartTimer(recordId: string) {
  const rec = store.records.value.find((r) => r.id === recordId)
  if (!rec || !store.canToggleTimer(recordId) || rec.timerStartedAt !== null) return
  pendingTimerAction.value = { action: 'start', record: rec }
}

function requestStopTimer(recordId: string) {
  const rec = store.records.value.find((r) => r.id === recordId)
  if (!rec || !store.canToggleTimer(recordId) || rec.timerStartedAt === null) return
  pendingTimerAction.value = { action: 'stop', record: rec }
}

function confirmTimerAction() {
  const pending = pendingTimerAction.value
  pendingTimerAction.value = null
  if (!pending) return
  if (pending.action === 'start') {
    store.startTimer(pending.record.id)
  } else {
    store.stopTimer(pending.record.id)
  }
}

const timerConfirmTitle = computed(() =>
  pendingTimerAction.value?.action === 'stop' ? 'Stop Timer?' : 'Start Timer?',
)

const timerConfirmMessage = computed(() => {
  const pending = pendingTimerAction.value
  if (!pending) return ''
  const label = pending.record.ticketNo || pending.record.taskDescription || 'this record'
  if (pending.action === 'stop' && pending.record.timerStartedAt !== null) {
    const elapsed = formatElapsedSeconds(pending.record.timerStartedAt, store.nowMs.value)
    return `Stop timer for ${label} (elapsed ${elapsed}) and add the elapsed time to this record?`
  }
  return `Start tracking time for ${label}?`
})

const isMainPageExtensionReady = computed(
  () =>
    store.isSharedMode.value ||
    (store.jiraSession.value.status === 'connected' &&
      Boolean(store.jiraSession.value.fromExtension)),
)

const isMainPageLocked = computed(
  () =>
    !store.isSharedMode.value &&
    (!isMainPageExtensionReady.value || store.ownerAuthRequired.value),
)

async function submitSharedPasscode() {
  if (!passcodeAttempt.value.trim()) return
  const ok = await store.unlockSharedReport(passcodeAttempt.value)
  if (ok) {
    passcodeAttempt.value = ''
  }
}

async function submitOwnerPassphrase() {
  if (!ownerPassphraseAttempt.value.trim()) return
  const ok = await store.unlockOwnerSession(ownerPassphraseAttempt.value)
  if (ok) {
    ownerPassphraseAttempt.value = ''
  }
}

let livePollHandle: ReturnType<typeof setInterval> | null = null
let focusOutTimer: ReturnType<typeof setTimeout> | null = null

watch(
  () => store.isSharedMode.value,
  () => {
    selectedTab.value = 0
  },
)

watch(
  () => store.shareStatus.value,
  (status) => {
    if (store.isSharedMode.value && status !== 'active') {
      isRecordDialogOpen.value = false
      editingRecord.value = null
      recordToDelete.value = null
    }
  },
)

function handleWindowFocusOrVisible() {
  if (typeof document === 'undefined' || document.visibilityState === 'visible') {
    void store.pollSharedReportIfIdle()
  }
}

function handleWindowOnline() {
  void store.pollSharedReportIfIdle()
  if (!store.isSharedMode.value) {
    void store.syncMyReportsFromServer()
  }
}

function handleDocumentFocusOut() {
  if (focusOutTimer !== null) clearTimeout(focusOutTimer)
  focusOutTimer = setTimeout(() => {
    focusOutTimer = null
    store.flushDeferredRemoteSnapshot()
  }, 50)
}

onMounted(() => {
  if (store.isSharedMode.value) {
    void store.loadSharedReport()
  } else {
    void store.syncMyReportsFromServer()
    void store.checkJiraSession()
  }

  livePollHandle = setInterval(() => {
    if (document.visibilityState === 'visible') {
      void store.pollSharedReportIfIdle()
    }
  }, 3_000)
  window.addEventListener('focus', handleWindowFocusOrVisible)
  window.addEventListener('online', handleWindowOnline)
  window.addEventListener('hashchange', store.syncLocationHash)
  document.addEventListener('visibilitychange', handleWindowFocusOrVisible)
  document.addEventListener('focusout', handleDocumentFocusOut)
})

onUnmounted(() => {
  if (livePollHandle !== null) {
    clearInterval(livePollHandle)
    livePollHandle = null
  }
  if (focusOutTimer !== null) {
    clearTimeout(focusOutTimer)
    focusOutTimer = null
  }
  window.removeEventListener('focus', handleWindowFocusOrVisible)
  window.removeEventListener('online', handleWindowOnline)
  window.removeEventListener('hashchange', store.syncLocationHash)
  document.removeEventListener('visibilitychange', handleWindowFocusOrVisible)
  document.removeEventListener('focusout', handleDocumentFocusOut)
})

function openShareDialog() {
  isShareDialogOpen.value = true
  void store.fetchShareStatus()
}

function openAddRecord() {
  if (store.isGloballyLocked.value || store.locks.editingRecordId !== null) return
  editingRecord.value = null
  isRecordDialogOpen.value = true
}

function openEditRecord(record: SupportRecord) {
  if (!store.beginEdit(record.id)) return
  editingRecord.value = record
  isRecordDialogOpen.value = true
}

function closeRecordDialog() {
  if (editingRecord.value) {
    store.endEdit(editingRecord.value.id)
  }
  isRecordDialogOpen.value = false
  editingRecord.value = null
}

function handleSaveRecord(payload: { id: string | null; draft: SupportRecordDraft }) {
  if (payload.id) {
    const ok = store.updateRecord(payload.id, payload.draft)
    if (ok) {
      isRecordDialogOpen.value = false
      editingRecord.value = null
    }
  } else {
    const created = store.addRecord(payload.draft)
    if (created) {
      isRecordDialogOpen.value = false
    }
  }
}

function requestDeleteRecord(record: SupportRecord) {
  if (!store.canDeleteRecord(record.id)) return
  recordToDelete.value = record
}

function confirmDeleteRecord() {
  if (recordToDelete.value) {
    store.deleteRecord(recordToDelete.value.id)
  }
  recordToDelete.value = null
}

function handleImportJiraTickets(tickets: JiraTicket[]) {
  const result = store.importJiraTickets(tickets)
  if (result.imported > 0) {
    selectedTab.value = 0
  }
}

function handleSaveOneDriveConfig(config: OneDriveConfig) {
  store.updateOneDriveConfig(config)
  isOneDriveDialogOpen.value = false
}

function handleDeleteReport(reportId: string) {
  const deleted = store.deleteReport(reportId)
  if (deleted) {
    isReportSettingsOpen.value = false
  }
}

function handleOpenSharedSheet() {
  if (store.isSharedMode.value) {
    store.pushToast(
      'info',
      'Excel sheet link not ready yet',
      'Ask the report owner to save the report or configure ONEDRIVE_VIEW_URL on the server.',
    )
    return
  }
  if (
    !store.activeReport.value.clientName.trim() &&
    store.activeReport.value.records.length === 0
  ) {
    store.pushToast(
      'info',
      'Select a company first',
      'Choose a company or add a record to open its Excel sheet in OneDrive.',
    )
    return
  }
  store.pushToast(
    'info',
    'Excel sheet link not ready yet',
    'Save the report or set ONEDRIVE_VIEW_URL on the server so View Sheet opens the file directly.',
  )
}
</script>

<template>
  <div class="flex min-h-dvh flex-col bg-slate-50 text-slate-900 md:h-dvh md:overflow-hidden">
    <AppHeader
      :reports="store.reports.value"
      :active-report="store.activeReport.value"
      :available-spaces="store.availableSpaces.value"
      :available-clients="store.availableClients.value"
      :selected-space="store.selectedSpace.value"
      :selected-company="store.selectedCompany.value"
      :one-drive-config="store.oneDriveConfig.value"
      :server-webhook-configured="store.shareWebhookConfigured.value"
      :is-auto-syncing-one-drive="store.isAutoSyncingOneDrive.value"
      :is-globally-locked="store.isGloballyLocked.value"
      :is-editing-record="store.locks.editingRecordId !== null"
      :active-lock-label="store.activeLockLabel.value"
      :is-shared-mode="store.isSharedMode.value"
      :is-read-only-shared="store.isReadOnlyShared.value"
      :is-share-active="Boolean(store.ownerShareStatus.value?.active)"
      :share-status="store.shareStatus.value"
      :share-version="store.shareVersion.value"
      :effective-sheet-view-url="store.effectiveSheetViewUrl.value"
      :is-main-page-locked="isMainPageLocked"
      @select-space="store.selectSpace"
      @select-client="store.selectClient"
      @open-report-settings="isReportSettingsOpen = true"
      @open-share-dialog="openShareDialog"
      @open-shared-sheet="handleOpenSharedSheet"
      @pull-shared-latest="() => store.loadSharedReport(undefined, true)"
      @open-add-record="openAddRecord"
      @export-excel="store.exportToExcel"
      @sync-one-drive="store.syncToOneDrive"
      @open-one-drive-settings="isOneDriveDialogOpen = true"
    />

    <JiraSessionBanner
      v-if="!store.isSharedMode.value && !isMainPageLocked"
      :session="store.jiraSession.value"
      :is-fetching="store.locks.isFetchingJira"
      :is-loading-more="store.isLoadingMoreJira.value"
      :is-globally-locked="store.isGloballyLocked.value"
      :ticket-count="store.jiraTickets.value.length"
      :date-range="store.jiraDateRange.value"
      @retry="store.refreshJiraTickets"
      @change-date-range="store.setJiraDateRange"
    />

    <main
      :inert="store.isGloballyLocked.value"
      :aria-busy="store.isGloballyLocked.value"
      :class="[
        'flex min-h-0 flex-1 flex-col gap-4 w-full px-4 py-4 transition-opacity duration-150 sm:px-6 md:overflow-hidden lg:px-8',
        store.isGloballyLocked.value ? 'pointer-events-none select-none opacity-50' : '',
      ]"
    >
      <TableSkeleton
        v-if="!store.isSharedMode.value && (store.jiraSession.value.status === 'idle' || store.jiraSession.value.status === 'checking')"
        :show-summary="true"
        :rows="6"
        caption="Verifying Jira browser extension..."
        class="min-h-0 flex-1 overflow-y-auto"
      />

      <div
        v-else-if="!store.isSharedMode.value && !isMainPageExtensionReady"
        class="mx-auto max-w-lg rounded-lg border border-amber-200 bg-white p-8 text-center"
      >
        <h2 class="text-base font-semibold text-slate-900">
          Jira Browser Extension Required
        </h2>
        <p class="mt-2 text-sm text-slate-600">
          Access to the main workspace requires the <span class="font-medium text-slate-800">MSS Jira Session Bridge</span> extension
          and an active signed-in Jira Cloud session in this browser.
        </p>
        <p
          v-if="store.jiraSession.value.message"
          class="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
        >
          {{ store.jiraSession.value.message }}
        </p>
        <div class="mt-5 flex justify-center gap-2">
          <button
            type="button"
            :disabled="store.locks.isFetchingJira"
            class="inline-flex h-9 items-center justify-center rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            @click="store.refreshJiraTickets"
          >
            Retry Connection
          </button>
        </div>
      </div>

      <div
        v-else-if="!store.isSharedMode.value && store.ownerAuthRequired.value"
        class="mx-auto max-w-md rounded-lg border border-slate-200 bg-white p-6"
      >
        <h2 class="text-base font-semibold text-slate-900">
          Owner Passphrase Required
        </h2>
        <p class="mt-1 text-xs text-slate-500">
          Enter your server <span class="font-mono font-medium text-slate-700">OWNER_SECRET</span> once per browser to authorize saving reports and syncing to OneDrive.
        </p>

        <form class="mt-4 space-y-3" @submit.prevent="submitOwnerPassphrase">
          <input
            v-model="ownerPassphraseAttempt"
            type="password"
            autocomplete="current-password"
            placeholder="Enter owner passphrase..."
            class="block h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
          />

          <p
            v-if="store.ownerAuthError.value"
            class="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            {{ store.ownerAuthError.value }}
          </p>

          <div class="flex justify-end gap-2">
            <button
              type="submit"
              :disabled="!ownerPassphraseAttempt.trim() || store.isUnlockingOwner.value"
              class="inline-flex h-9 items-center justify-center rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {{ store.isUnlockingOwner.value ? 'Verifying...' : 'Unlock Workspace' }}
            </button>
          </div>
        </form>
      </div>

      <TableSkeleton
        v-else-if="store.isSharedMode.value && store.shareStatus.value === 'loading'"
        :show-summary="true"
        :rows="6"
        caption="Loading shared report..."
        class="min-h-0 flex-1 overflow-y-auto"
      />

      <div
        v-else-if="store.isSharedMode.value && store.shareStatus.value === 'passcode_required'"
        class="mx-auto max-w-md rounded-lg border border-slate-200 bg-white p-6"
      >
        <h2 class="text-base font-semibold text-slate-900">
          Passcode Required
        </h2>
        <p class="mt-1 text-xs text-slate-500">
          Enter the passcode for
          <span class="font-medium text-slate-700">{{ store.sharePasscodeClientName.value || 'this shared report' }}</span>.
          Once verified, this browser remains authorized until the link is revoked or regenerated.
        </p>

        <form class="mt-4 space-y-3" @submit.prevent="submitSharedPasscode">
          <input
            v-model="passcodeAttempt"
            type="password"
            autocomplete="off"
            placeholder="Enter passcode / PIN..."
            class="block h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
          />

          <p
            v-if="store.shareError.value"
            class="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            {{ store.shareError.value }}
          </p>

          <div class="flex justify-end gap-2">
            <button
              type="submit"
              :disabled="!passcodeAttempt.trim() || Boolean(store.locks.isSyncingShare)"
              class="inline-flex h-9 items-center justify-center rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              Unlock Report
            </button>
          </div>
        </form>
      </div>

      <div
        v-else-if="store.isSharedMode.value && (store.shareStatus.value === 'revoked' || store.shareStatus.value === 'error')"
        class="rounded-lg border border-rose-200 bg-white p-8 text-center"
      >
        <h2 class="text-base font-semibold text-slate-900">
          {{ store.shareStatus.value === 'revoked' ? 'Share Link Unavailable' : 'Unable to Load Shared Report' }}
        </h2>
        <p class="mx-auto mt-1 max-w-md text-sm text-slate-600">
          {{ store.shareError.value || 'This share link is invalid or has been revoked by the owner.' }}
        </p>
        <div v-if="store.shareStatus.value === 'error'" class="mt-5 flex justify-center gap-2">
          <button
            type="button"
            class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            @click="() => store.loadSharedReport()"
          >
            Retry
          </button>
        </div>
      </div>

      <template v-else>
        <div class="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 class="text-lg font-semibold text-slate-900">
              {{ store.activeReport.value.title }}
            </h2>
            <p class="text-xs text-slate-500">
              Client: <span class="font-medium text-slate-700">{{ store.activeReport.value.clientName || 'Not set' }}</span>
            </p>
          </div>
          <MonthSelect
            v-model="selectedMonth"
            :months="availableReportMonths"
            :disabled="store.isGloballyLocked.value"
          />
        </div>

      <SummaryStrip
        class="shrink-0"
        :total-time-formatted="displayedTotalTimeFormatted"
        :total-remainder-seconds="displayedTotalRemainderSeconds"
        :record-count="displayedRecords.length"
        :unique-ticket-count="displayedUniqueTicketCount"
        :active-timer-record="store.activeTimerRecord.value"
        :active-timer-records="store.activeTimerRecords.value"
        :now-ms="store.nowMs.value"
      />

      <!-- Shared Mode shows Report & Time Log + Analytics (Jira Tickets remain hidden) -->
      <TabGroup
        as="div"
        class="flex min-h-0 flex-1 flex-col"
        :selected-index="selectedTab"
        @change="(idx: number) => (selectedTab = idx)"
      >
        <TabList class="flex shrink-0 gap-1 border-b border-slate-200">
          <Tab v-slot="{ selected }" as="template">
            <button
              type="button"
              :class="[
                selected
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900',
                'inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium focus:outline-none',
              ]"
            >
              <ClipboardList class="h-4 w-4" aria-hidden="true" />
              <span>Report &amp; Time Log</span>
              <span
                class="rounded-full bg-slate-200/80 px-2 py-0.5 text-xs font-semibold text-slate-700 tabular-nums"
              >
                {{ store.records.value.length }}
              </span>
            </button>
          </Tab>

          <Tab v-if="!store.isSharedMode.value" v-slot="{ selected }" as="template">
            <button
              type="button"
              :class="[
                selected
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900',
                'inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium focus:outline-none',
              ]"
            >
              <Ticket class="h-4 w-4" aria-hidden="true" />
              <span>Jira Tickets</span>
              <span
                v-if="store.jiraTickets.value.length > 0"
                class="rounded-full bg-slate-200/80 px-2 py-0.5 text-xs font-semibold text-slate-700 tabular-nums"
              >
                {{ store.jiraTickets.value.length }}
              </span>
            </button>
          </Tab>

          <Tab v-slot="{ selected }" as="template">
            <button
              type="button"
              :class="[
                selected
                  ? 'border-indigo-600 text-indigo-600'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900',
                'inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium focus:outline-none',
              ]"
            >
              <BarChart3 class="h-4 w-4" aria-hidden="true" />
              <span>Analytics</span>
            </button>
          </Tab>
        </TabList>

        <TabPanels class="mt-3 flex min-h-0 flex-1 flex-col">
          <TabPanel class="flex min-h-0 flex-1 flex-col focus:outline-none">
            <ReportTable
              :records="displayedRecords"
              :total-time-formatted="displayedTotalTimeFormatted"
              :total-remainder-seconds="displayedTotalRemainderSeconds"
              :now-ms="store.nowMs.value"
              :can-edit-record="store.canEditRecord"
              :can-delete-record="store.canDeleteRecord"
              :can-toggle-timer="store.canToggleTimer"
              :editing-record-id="store.locks.editingRecordId"
              :is-globally-locked="store.isGloballyLocked.value"
              :jira-site-url="store.isSharedMode.value ? undefined : store.jiraSession.value.siteUrl"
              :is-shared-mode="store.isSharedMode.value"
              :is-read-only="store.isReadOnlyShared.value"
              :selected-month="selectedMonth"
              :total-record-count="store.records.value.length"
              @start-timer="requestStartTimer"
              @stop-timer="requestStopTimer"
              @reset-time="store.resetRecordTime"
              @restore-previous-time="store.restorePreviousRecordTime"
              @update-time="({ id, minutes }) => store.updateRecordTime(id, minutes)"
              @update-application="({ id, itemApplication }) => store.updateRecordApplication(id, itemApplication)"
              @edit-record="openEditRecord"
              @delete-record="requestDeleteRecord"
              @add-record="openAddRecord"
              @go-to-jira="selectedTab = 1"
              @clear-month="selectedMonth = ALL_MONTHS"
            />
          </TabPanel>

          <TabPanel v-if="!store.isSharedMode.value" class="flex min-h-0 flex-1 flex-col focus:outline-none">
            <JiraImportPanel
              :session="store.jiraSession.value"
              :tickets="store.jiraTickets.value"
              :available-spaces="store.availableSpaces.value"
              :available-companies="store.availableClients.value"
              :selected-space="store.selectedSpace.value"
              :selected-company="store.selectedCompany.value"
              :existing-ticket-nos="store.existingTicketNos.value"
              :is-fetching="store.locks.isFetchingJira"
              :is-loading-more="store.isLoadingMoreJira.value"
              :is-importing="store.locks.isImportingJira"
              :is-globally-locked="store.isGloballyLocked.value"
              :is-shared-mode="store.isSharedMode.value"
              :date-range="store.jiraDateRange.value"
              @retry="store.refreshJiraTickets"
              @select-space="store.selectSpace"
              @select-company="store.selectClient"
              @select-company-scope="store.setJiraCompanyScope"
              @change-date-range="store.setJiraDateRange"
              @import-tickets="handleImportJiraTickets"
            />
          </TabPanel>

          <TabPanel class="min-h-0 flex-1 focus:outline-none md:overflow-y-auto md:pr-1">
            <AnalyticsPanel
              :records="store.records.value"
              :selected-month="selectedMonth"
              @update:selected-month="(m) => (selectedMonth = m)"
            />
          </TabPanel>
        </TabPanels>
      </TabGroup>
      </template>
    </main>

    <!-- Modals & Notifications -->
    <RecordFormDialog
      :open="isRecordDialogOpen"
      :record="editingRecord"
      :available-service-types="store.availableServiceTypes.value"
      :available-categories="store.availableCategories.value"
      :available-sub-categories="store.availableSubCategories.value"
      @close="closeRecordDialog"
      @save="handleSaveRecord"
    />

    <OneDriveSettingsDialog
      :open="isOneDriveDialogOpen"
      :config="store.oneDriveConfig.value"
      @close="isOneDriveDialogOpen = false"
      @save="handleSaveOneDriveConfig"
    />

    <ReportSettingsDialog
      :open="isReportSettingsOpen"
      :active-report="store.activeReport.value"
      :reports="store.reports.value"
      :available-clients="store.availableClients.value"
      :report-share-statuses="store.reportShareStatuses.value"
      @close="isReportSettingsOpen = false"
      @switch-report="(id: string) => { store.switchReport(id); isReportSettingsOpen = false }"
      @manage-share="(id: string) => { if (id !== store.activeReport.value.id) store.switchReport(id); isReportSettingsOpen = false; openShareDialog() }"
      @save-metadata="store.updateReportMetadata"
      @create-report="store.createReport"
      @delete-report="handleDeleteReport"
    />

    <ShareLinkDialog
      :open="isShareDialogOpen"
      :active-report="store.activeReport.value"
      :share-status="store.ownerShareStatus.value"
      :is-busy="Boolean(store.locks.isSyncingShare)"
      :default-folder-path="store.oneDriveConfig.value.folderPath"
      @close="isShareDialogOpen = false"
      @generate="(passcode: string) => store.generateShareLink(passcode)"
      @regenerate="(passcode?: string) => store.regenerateShareLink(passcode)"
      @set-passcode="(passcode: string) => store.setSharePasscode(passcode)"
      @revoke="store.revokeShareLink"
      @generate-view="(passcode: string) => store.generateViewShareLink(passcode)"
      @regenerate-view="(passcode?: string) => store.regenerateViewShareLink(passcode)"
      @set-view-passcode="(passcode: string) => store.setViewSharePasscode(passcode)"
      @revoke-view="store.revokeViewShareLink"
    />

    <ConfirmDialog
      :open="pendingTimerAction !== null"
      :title="timerConfirmTitle"
      :message="timerConfirmMessage"
      :confirm-label="pendingTimerAction?.action === 'stop' ? 'Stop Timer' : 'Start Timer'"
      :destructive="false"
      @confirm="confirmTimerAction"
      @cancel="pendingTimerAction = null"
    />

    <ConfirmDialog
      :open="recordToDelete !== null"
      title="Delete Support Record"
      :message="`Remove '${recordToDelete?.taskDescription || recordToDelete?.ticketNo || 'this record'}' from the report? This cannot be undone.`"
      confirm-label="Delete"
      :destructive="true"
      @confirm="confirmDeleteRecord"
      @cancel="recordToDelete = null"
    />

    <ToastContainer
      :toasts="store.toasts.value"
      @dismiss="store.dismissToast"
    />
  </div>
</template>

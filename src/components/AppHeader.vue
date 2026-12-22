<script setup lang="ts">
import {
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
} from '@headlessui/vue'
import {
  ChevronDown,
  CloudUpload,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  Settings2,
} from 'lucide-vue-next'
import { computed } from 'vue'
import type { OneDriveConfig, ReportDocument } from '../types/report'
import ClientCombobox from './ClientCombobox.vue'

const props = defineProps<{
  reports: ReportDocument[]
  activeReport: ReportDocument
  availableSpaces: string[]
  availableClients: string[]
  selectedSpace: string
  selectedCompany: string
  oneDriveConfig: OneDriveConfig
  serverWebhookConfigured: boolean
  isAutoSyncingOneDrive?: boolean
  isGloballyLocked: boolean
  isEditingRecord: boolean
  activeLockLabel: string | null
  isSharedMode: boolean
  isShareActive: boolean
  shareStatus?: 'idle' | 'loading' | 'passcode_required' | 'active' | 'revoked' | 'error'
  shareVersion?: number
  effectiveSheetViewUrl?: string
}>()

const sharedPillText = computed(() => {
  if (props.shareStatus === 'passcode_required') return 'Shared Report · Locked'
  if (props.shareStatus === 'revoked') return 'Shared Report · Revoked'
  if (props.shareStatus === 'loading') return 'Shared Report · Connecting...'
  if (props.shareStatus === 'error') return 'Shared Report · Offline'
  const label = props.activeReport.clientName || 'Live Sync'
  const ver = props.shareVersion ? ` · v${props.shareVersion}` : ''
  return `Shared Report: ${label}${ver}`
})

const canPushOneDrive = computed(() => props.oneDriveConfig.enabled || props.serverWebhookConfigured)

const pushOneDriveSubtitle = computed(() => {
  if (props.serverWebhookConfigured && !props.oneDriveConfig.enabled) {
    return 'Sync via server Power Automate flow'
  }
  if (props.oneDriveConfig.enabled) {
    return 'Send via custom Teams Webhook'
  }
  return 'Optional integration disabled'
})

const emit = defineEmits<{
  selectSpace: [spaceName: string]
  selectClient: [clientName: string]
  openReportSettings: []
  openShareDialog: []
  openSharedSheet: []
  pullSharedLatest: []
  openAddRecord: []
  exportExcel: []
  syncOneDrive: []
  openOneDriveSettings: []
  openSheetSetup: []
}>()
</script>

<template>
  <header class="border-b border-slate-200 bg-white">
    <div class="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3.5 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
      <!-- Left: App Title + Space & Company Searchable Selectors -->
      <div class="flex flex-wrap items-center gap-3">
        <div class="flex items-center gap-2.5">
          <div class="flex h-8 w-8 items-center justify-center rounded-md bg-indigo-600 text-white">
            <FileSpreadsheet class="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h1 class="text-base font-semibold tracking-tight text-slate-900">
              MSS Support Tracker
            </h1>
            <p class="text-xs text-slate-500">
              Managed Support Services Time &amp; Client Reporting
            </p>
          </div>
        </div>

        <span class="hidden h-6 w-px bg-slate-200 sm:inline-block" aria-hidden="true" />

        <!-- Shared Mode Pill OR Owner Space & Company Comboboxes -->
        <div
          v-if="isSharedMode"
          class="flex flex-wrap items-center gap-2"
        >
          <span
            :class="[
              'inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-medium',
              shareStatus === 'revoked'
                ? 'border-rose-200 bg-rose-50 text-rose-800'
                : shareStatus === 'passcode_required' || shareStatus === 'error'
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-indigo-200 bg-indigo-50 text-indigo-800',
            ]"
          >
            <Link2 class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{{ sharedPillText }}</span>
          </span>

          <button
            v-if="shareStatus === 'active'"
            type="button"
            :disabled="isGloballyLocked"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            @click="emit('pullSharedLatest')"
          >
            <RefreshCw class="h-4 w-4 text-slate-500" aria-hidden="true" />
            <span>Pull Latest</span>
          </button>
        </div>

        <div
          v-else
          :class="[
            'flex flex-wrap items-center gap-2 transition-opacity duration-150',
            isGloballyLocked ? 'pointer-events-none opacity-50' : '',
          ]"
        >
          <div class="w-44 sm:w-48" title="Jira Space">
            <ClientCombobox
              :model-value="selectedSpace"
              :clients="availableSpaces"
              :disabled="isGloballyLocked"
              :allow-all-option="true"
              all-option-label="All Spaces"
              placeholder="Search space..."
              @update:model-value="(val: string) => emit('selectSpace', val)"
            />
          </div>

          <div class="w-48 sm:w-56" title="Company / Client">
            <ClientCombobox
              :model-value="selectedCompany || activeReport.clientName || 'ALL'"
              :clients="availableClients"
              :disabled="isGloballyLocked || isEditingRecord"
              :allow-all-option="true"
              all-option-label="All Companies"
              placeholder="Search company..."
              @update:model-value="(val: string) => emit('selectClient', val)"
            />
          </div>

          <button
            type="button"
            :disabled="isGloballyLocked"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
            title="Manage all your saved reports, switch clients, or open share settings"
            @click="emit('openReportSettings')"
          >
            <Settings2 class="h-4 w-4 text-slate-500" aria-hidden="true" />
            <span class="hidden sm:inline">My Reports</span>
            <span
              class="rounded-full bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums"
            >
              {{ reports.length }}
            </span>
          </button>
        </div>
      </div>

      <!-- Right: Smart Lock Indicator + Share + Export Menu + Add Record -->
      <div class="flex flex-wrap items-center justify-end gap-2">
        <div
          v-if="activeLockLabel"
          class="inline-flex h-9 items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-3 text-xs font-medium text-amber-800"
          role="status"
        >
          <Lock class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{{ activeLockLabel }}</span>
        </div>

        <div
          v-else-if="isAutoSyncingOneDrive"
          class="inline-flex h-9 items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 text-xs font-medium text-emerald-800"
          role="status"
        >
          <RefreshCw class="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span>Syncing to OneDrive...</span>
        </div>

        <a
          v-if="(!isSharedMode || shareStatus === 'active') && effectiveSheetViewUrl && !isGloballyLocked"
          :href="effectiveSheetViewUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600"
          title="Open View-Only Excel sheet in OneDrive"
        >
          <FileSpreadsheet class="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <span class="hidden sm:inline">View Sheet</span>
          <ExternalLink class="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
        </a>

        <button
          v-else-if="!isSharedMode || shareStatus === 'active'"
          type="button"
          :disabled="isGloballyLocked"
          class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
          :title="isSharedMode ? 'OneDrive View-Only link not set yet' : 'Set OneDrive View-Only sheet link'"
          @click="emit('openSharedSheet')"
        >
          <FileSpreadsheet class="h-4 w-4 text-emerald-600" aria-hidden="true" />
          <span class="hidden sm:inline">View Sheet</span>
        </button>

        <button
          v-if="!isSharedMode"
          type="button"
          :disabled="isGloballyLocked"
          class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
          @click="emit('openShareDialog')"
        >
          <Link2 :class="['h-4 w-4', isShareActive ? 'text-emerald-600' : 'text-slate-500']" aria-hidden="true" />
          <span>{{ isShareActive ? 'Shared' : 'Share' }}</span>
        </button>

        <Menu v-if="!isSharedMode || shareStatus === 'active'" as="div" class="relative inline-block text-left">
          <MenuButton
            :disabled="isGloballyLocked || isEditingRecord"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download class="h-4 w-4 text-slate-500" aria-hidden="true" />
            <span>Export</span>
            <ChevronDown class="h-4 w-4 text-slate-400" aria-hidden="true" />
          </MenuButton>

          <transition
            enter-active-class="transition duration-100 ease-out"
            enter-from-class="transform scale-95 opacity-0"
            enter-to-class="transform scale-100 opacity-100"
            leave-active-class="transition duration-75 ease-in"
            leave-from-class="transform scale-100 opacity-100"
            leave-to-class="transform scale-95 opacity-0"
          >
            <MenuItems
              class="absolute right-0 z-30 mt-1.5 w-60 origin-top-right divide-y divide-slate-100 rounded-md border border-slate-200 bg-white shadow-lg focus:outline-none"
            >
              <div class="p-1">
                <MenuItem v-slot="{ active }">
                  <button
                    type="button"
                    :class="[
                      active ? 'bg-slate-100 text-slate-900' : 'text-slate-700',
                      'flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-sm',
                    ]"
                    @click="emit('exportExcel')"
                  >
                    <FileSpreadsheet class="h-4 w-4 text-indigo-600" aria-hidden="true" />
                    <div>
                      <div class="font-medium">Download Excel (.xlsx)</div>
                      <div class="text-xs text-slate-500">Direct client report file</div>
                    </div>
                  </button>
                </MenuItem>

                <MenuItem v-if="!isSharedMode" v-slot="{ active }" :disabled="!canPushOneDrive">
                  <button
                    type="button"
                    :disabled="!canPushOneDrive"
                    :class="[
                      active && canPushOneDrive ? 'bg-slate-100 text-slate-900' : 'text-slate-700',
                      'flex w-full items-center gap-2 rounded px-2.5 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50',
                    ]"
                    @click="emit('syncOneDrive')"
                  >
                    <CloudUpload class="h-4 w-4 text-slate-600" aria-hidden="true" />
                    <div>
                      <div class="font-medium">Push to OneDrive</div>
                      <div class="text-xs text-slate-500">
                        {{ pushOneDriveSubtitle }}
                      </div>
                    </div>
                  </button>
                </MenuItem>
              </div>

              <div v-if="!isSharedMode" class="p-1">
                <MenuItem v-slot="{ active }">
                  <button
                    type="button"
                    :class="[
                      active ? 'bg-slate-100 text-slate-900' : 'text-slate-700',
                      'flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs font-medium',
                    ]"
                    @click="emit('openSheetSetup')"
                  >
                    <FileSpreadsheet class="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    <span>OneDrive Sheet &amp; Flow Setup...</span>
                  </button>
                </MenuItem>
                <MenuItem v-if="!(serverWebhookConfigured && !oneDriveConfig.enabled)" v-slot="{ active }">
                  <button
                    type="button"
                    :class="[
                      active ? 'bg-slate-100 text-slate-900' : 'text-slate-700',
                      'flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs font-medium',
                    ]"
                    @click="emit('openOneDriveSettings')"
                  >
                    <Settings2 class="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span>OneDrive Integration Settings...</span>
                  </button>
                </MenuItem>
              </div>
            </MenuItems>
          </transition>
        </Menu>

        <button
          v-if="!isSharedMode || shareStatus === 'active'"
          type="button"
          :disabled="isGloballyLocked || isEditingRecord"
          class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
          @click="emit('openAddRecord')"
        >
          <Plus class="h-4 w-4" aria-hidden="true" />
          <span>Add Record</span>
        </button>
      </div>
    </div>
  </header>
</template>

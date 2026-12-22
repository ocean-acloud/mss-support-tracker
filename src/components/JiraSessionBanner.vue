<script setup lang="ts">
import {
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from '@headlessui/vue'
import { AlertCircle, Check, CheckCircle2, ChevronDown, RefreshCw } from 'lucide-vue-next'
import { computed } from 'vue'
import {
  JIRA_DATE_RANGE_OPTIONS,
  type JiraDateRange,
  type JiraSessionInfo,
} from '../types/report'

const props = defineProps<{
  session: JiraSessionInfo
  isFetching: boolean
  isLoadingMore?: boolean
  isGloballyLocked?: boolean
  ticketCount: number
  dateRange: JiraDateRange
}>()

const emit = defineEmits<{
  retry: []
  changeDateRange: [range: JiraDateRange]
}>()

const currentRangeLabel = computed(
  () =>
    JIRA_DATE_RANGE_OPTIONS.find((opt) => opt.value === props.dateRange)?.label ?? 'Last 90 days',
)
</script>

<template>
  <section
    aria-label="Jira session status"
    :class="[
      'border-b px-4 py-2.5 transition-opacity duration-150 sm:px-6 lg:px-8',
      session.status === 'connected'
        ? 'border-slate-200 bg-white'
        : 'border-amber-200 bg-amber-50/70',
      isGloballyLocked ? 'pointer-events-none select-none opacity-50' : '',
    ]"
  >
    <div class="mx-auto flex max-w-7xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex items-start gap-2.5 sm:items-center">
        <CheckCircle2
          v-if="session.status === 'connected'"
          class="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 sm:mt-0"
          aria-hidden="true"
        />
        <AlertCircle
          v-else
          class="mt-0.5 h-4 w-4 shrink-0 text-amber-600 sm:mt-0"
          aria-hidden="true"
        />

        <div class="text-xs sm:text-sm">
          <template v-if="session.status === 'connected'">
            <span class="font-medium text-slate-900">Jira Session Connected</span>
            <span class="text-slate-600">
              &mdash;
              {{ session.userDisplayName || session.userEmail || 'Signed-in user' }}
              <template v-if="session.siteUrl"> ({{ session.siteUrl }})</template>
              &middot; {{ ticketCount }} ticket{{ ticketCount === 1 ? '' : 's' }} available
              <span
                v-if="isLoadingMore"
                class="ml-1.5 inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600"
              >
                <RefreshCw class="h-3 w-3 animate-spin" aria-hidden="true" />
                <span>Loading older tickets...</span>
              </span>
              <span
                v-if="session.fromExtension && session.extensionVersion !== '1.1.1'"
                class="ml-1.5 inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800"
              >
                Extension update ready — click Reload on MSS Jira Session Bridge in chrome://extensions
              </span>
            </span>
          </template>

          <template v-else-if="session.status === 'checking'">
            <span class="font-medium text-slate-800">Checking active Jira browser session...</span>
          </template>

          <template v-else>
            <span class="font-medium text-amber-900">
              {{ session.status === 'expired' ? 'Jira session expired.' : 'Jira session unavailable.' }}
            </span>
            <span class="ml-1 text-amber-800">
              {{ session.message || 'Sign in to Jira in your browser and click Retry. Manual entry and saved reports remain available.' }}
            </span>
          </template>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <Listbox
          v-if="session.status === 'connected'"
          :model-value="dateRange"
          :disabled="isFetching || isGloballyLocked"
          @update:model-value="(val: JiraDateRange) => emit('changeDateRange', val)"
        >
          <div class="relative w-36">
            <ListboxButton
              aria-label="Jira ticket date range"
              class="relative h-9 w-full rounded-md border border-slate-300 bg-white pl-3 pr-7 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span class="block truncate">{{ currentRangeLabel }}</span>
              <span class="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2">
                <ChevronDown class="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              </span>
            </ListboxButton>
            <ListboxOptions
              class="absolute right-0 z-30 mt-1 max-h-56 w-40 overflow-auto rounded-md border border-slate-200 bg-white py-1 text-xs shadow-lg focus:outline-none"
            >
              <ListboxOption
                v-for="opt in JIRA_DATE_RANGE_OPTIONS"
                :key="opt.value"
                v-slot="{ active, selected }"
                :value="opt.value"
                as="template"
              >
                <li
                  :class="[
                    active ? 'bg-indigo-50 text-indigo-900' : 'text-slate-800',
                    'relative cursor-pointer py-1.5 pl-7 pr-3',
                  ]"
                >
                  <span :class="[selected ? 'font-semibold' : 'font-normal', 'block truncate']">{{ opt.label }}</span>
                  <span v-if="selected" class="absolute inset-y-0 left-0 flex items-center pl-2 text-indigo-600">
                    <Check class="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </li>
              </ListboxOption>
            </ListboxOptions>
          </div>
        </Listbox>

        <button
          type="button"
          :disabled="isFetching || isGloballyLocked"
          class="inline-flex h-9 min-w-[104px] items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
          @click="emit('retry')"
        >
          <RefreshCw :class="['h-4 w-4', isFetching ? 'animate-spin' : '']" aria-hidden="true" />
          <span>{{ session.status === 'connected' ? 'Refresh' : 'Retry' }}</span>
        </button>
      </div>
    </div>
  </section>
</template>

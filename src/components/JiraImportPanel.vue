<script setup lang="ts">
import {
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
  Switch,
  SwitchGroup,
  SwitchLabel,
} from '@headlessui/vue'
import { Check, ChevronDown, Download, ExternalLink, RefreshCw, Search } from 'lucide-vue-next'
import { computed, reactive, ref, watch } from 'vue'
import { extractFilterOptions, filterJiraTickets } from '../services/jiraSessionService'
import {
  JIRA_DATE_RANGE_OPTIONS,
  type JiraDateRange,
  type JiraFilterState,
  type JiraSessionInfo,
  type JiraTicket,
} from '../types/report'
import { formatMinutes } from '../utils/time'
import { dateOnlyOf } from '../utils/month'
import ClientCombobox from './ClientCombobox.vue'
import MonthSelect from './MonthSelect.vue'
import TablePagination from './TablePagination.vue'
import TableSkeleton from './TableSkeleton.vue'

const props = defineProps<{
  session: JiraSessionInfo
  tickets: JiraTicket[]
  availableSpaces: string[]
  availableCompanies: string[]
  selectedSpace: string
  selectedCompany: string
  existingTicketNos: Set<string>
  isFetching: boolean
  isLoadingMore?: boolean
  isImporting: boolean
  isGloballyLocked: boolean
  isSharedMode?: boolean
  dateRange: JiraDateRange
}>()

const emit = defineEmits<{
  retry: []
  selectSpace: [spaceName: string]
  selectCompany: [companyName: string]
  selectCompanyScope: [companyScope: string]
  changeDateRange: [range: JiraDateRange]
  importTickets: [tickets: JiraTicket[]]
}>()

const currentDateRangeLabel = computed(
  () =>
    JIRA_DATE_RANGE_OPTIONS.find((opt) => opt.value === props.dateRange)?.label ?? 'Last 90 days',
)

const filters = reactive<JiraFilterState>({
  space: props.selectedSpace || 'ALL',
  company: props.selectedCompany || 'ALL',
  reporter: 'ALL',
  assignee: 'ALL',
  status: 'ALL',
  serviceType: 'ALL',
  category: 'ALL',
  search: '',
  month: 'ALL',
  hideImported: false,
})

const selectedKeys = ref<Set<string>>(new Set())
const currentPage = ref(1)
const pageSize = ref<number>(25)

// Keep Jira tab filters synced with persisted Space & Company selection
watch(
  () => props.selectedSpace,
  (next) => {
    filters.space = next || 'ALL'
  },
  { immediate: true },
)

watch(
  () => props.selectedCompany,
  (next) => {
    filters.company = next || 'ALL'
  },
  { immediate: true },
)

const filterOptions = computed(() => extractFilterOptions(props.tickets))

const spaceOptions = computed(() => {
  const set = new Set<string>([...props.availableSpaces, ...filterOptions.value.spaces])
  return Array.from(set).sort((a, b) => a.localeCompare(b))
})

const companyOptions = computed(() => {
  const set = new Set<string>([...props.availableCompanies, ...filterOptions.value.companies])
  return Array.from(set).sort((a, b) => a.localeCompare(b))
})

// Newest created first, so the newest month is always at the top
const filteredTickets = computed(() => {
  const ts = (t: JiraTicket) => {
    const v = Date.parse(t.createdAt ?? '')
    return Number.isFinite(v) ? v : 0
  }
  return filterJiraTickets(props.tickets, filters, props.existingTicketNos)
    .map((ticket, index) => ({ ticket, index, t: ts(ticket) }))
    .sort((a, b) => b.t - a.t || a.index - b.index)
    .map((entry) => entry.ticket)
})

const totalPages = computed(() =>
  pageSize.value <= 0 ? 1 : Math.max(1, Math.ceil(filteredTickets.value.length / pageSize.value)),
)

const paginatedTickets = computed(() => {
  if (pageSize.value <= 0) return filteredTickets.value
  const safePage = Math.min(Math.max(1, currentPage.value), totalPages.value)
  const start = (safePage - 1) * pageSize.value
  return filteredTickets.value.slice(start, start + pageSize.value)
})

watch(
  () => [
    filters.space,
    filters.company,
    filters.reporter,
    filters.assignee,
    filters.status,
    filters.serviceType,
    filters.category,
    filters.search,
    filters.month,
    filters.hideImported,
    props.dateRange,
  ],
  () => {
    currentPage.value = 1
  },
)

watch([() => filteredTickets.value.length, pageSize], () => {
  if (currentPage.value > totalPages.value) {
    currentPage.value = totalPages.value
  }
  if (currentPage.value < 1) {
    currentPage.value = 1
  }
})

// Keep selection aligned with still-existing tickets when list refreshes
watch(
  () => props.tickets,
  (next) => {
    const valid = new Set(next.map((t) => t.key))
    selectedKeys.value = new Set(Array.from(selectedKeys.value).filter((k) => valid.has(k)))
  },
)

const selectableVisibleTickets = computed(() =>
  filteredTickets.value.filter(
    (t) => !props.existingTicketNos.has(t.key.trim().toUpperCase()),
  ),
)

const selectedCount = computed(() => selectedKeys.value.size)

function handleSpaceChange(nextSpace: string) {
  filters.space = nextSpace
  emit('selectSpace', nextSpace)
}

function handleCompanyChange(nextCompany: string) {
  filters.company = nextCompany
  emit('selectCompanyScope', nextCompany)
  if (nextCompany !== 'ALL') {
    emit('selectCompany', nextCompany)
  }
}

function toggleTicket(key: string) {
  const next = new Set(selectedKeys.value)
  if (next.has(key)) {
    next.delete(key)
  } else {
    next.add(key)
  }
  selectedKeys.value = next
}

function selectAllVisible() {
  const next = new Set(selectedKeys.value)
  for (const ticket of selectableVisibleTickets.value) {
    next.add(ticket.key)
  }
  selectedKeys.value = next
}

function clearSelection() {
  selectedKeys.value = new Set()
}

function resetFilters() {
  filters.space = 'ALL'
  filters.company = 'ALL'
  filters.reporter = 'ALL'
  filters.assignee = 'ALL'
  filters.status = 'ALL'
  filters.serviceType = 'ALL'
  filters.category = 'ALL'
  filters.search = ''
  filters.month = 'ALL'
  filters.hideImported = false
  emit('selectCompanyScope', 'ALL')
  emit('selectSpace', 'ALL')
}

function resolveJiraTicketUrl(ticket: JiraTicket): string {
  if (ticket.url && /^https?:\/\//i.test(ticket.url)) {
    return ticket.url
  }
  const key = ticket.key.trim().toUpperCase()
  const base = (props.session.siteUrl ?? '').trim().replace(/\/+$/, '')
  if (key && /^https?:\/\//i.test(base)) {
    return `${base}/browse/${key}`
  }
  return ''
}

function handleImport() {
  const chosen = props.tickets.filter((t) => selectedKeys.value.has(t.key))
  if (chosen.length === 0) return
  emit('importTickets', chosen)
  selectedKeys.value = new Set()
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-3">
    <!-- Filter Toolbar -->
    <div class="shrink-0 rounded-lg border border-slate-200 bg-white p-3.5">
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <!-- Search -->
        <div>
          <label for="jira-search" class="block text-xs font-medium text-slate-600">Search</label>
          <div class="relative mt-1">
            <Search
              class="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="jira-search"
              v-model="filters.search"
              type="text"
              autocomplete="off"
              :disabled="isGloballyLocked || isFetching"
              placeholder="Ticket, summary, app..."
              class="block h-9 w-full rounded-md border border-slate-300 pl-8 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-60"
            />
          </div>
        </div>

        <!-- Space Filter -->
        <div>
          <label class="block text-xs font-medium text-slate-600">Space</label>
          <div class="mt-1">
            <ClientCombobox
              :model-value="filters.space"
              :clients="spaceOptions"
              :disabled="isGloballyLocked || isFetching"
              :allow-all-option="true"
              all-option-label="All Spaces"
              placeholder="Search space..."
              @update:model-value="handleSpaceChange"
            />
          </div>
        </div>

        <!-- Company Filter -->
        <div>
          <label class="block text-xs font-medium text-slate-600">Company</label>
          <div class="mt-1">
            <ClientCombobox
              :model-value="filters.company"
              :clients="companyOptions"
              :disabled="isGloballyLocked || isFetching"
              :allow-all-option="true"
              all-option-label="All Companies"
              placeholder="Search company..."
              @update:model-value="handleCompanyChange"
            />
          </div>
        </div>

        <!-- Reporter Searchable Filter -->
        <div>
          <label class="block text-xs font-medium text-slate-600">Reporter</label>
          <div class="mt-1">
            <ClientCombobox
              v-model="filters.reporter"
              :clients="filterOptions.reporters"
              :disabled="isGloballyLocked || isFetching"
              :allow-all-option="true"
              all-option-label="All Reporters"
              placeholder="Search reporter..."
            />
          </div>
        </div>

        <!-- Assignee Searchable Filter -->
        <div>
          <label class="block text-xs font-medium text-slate-600">Assignee</label>
          <div class="mt-1">
            <ClientCombobox
              v-model="filters.assignee"
              :clients="filterOptions.assignees"
              :disabled="isGloballyLocked || isFetching"
              :allow-all-option="true"
              all-option-label="All Assignees"
              placeholder="Search assignee..."
            />
          </div>
        </div>

        <!-- Status Filter -->
        <div>
          <label class="block text-xs font-medium text-slate-600">Status</label>
          <Listbox v-model="filters.status" :disabled="isGloballyLocked || isFetching">
            <div class="relative mt-1">
              <ListboxButton
                class="relative h-9 w-full rounded-md border border-slate-300 bg-white pl-3 pr-8 text-left text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-60"
              >
                <span class="block truncate">{{ filters.status === 'ALL' ? 'All Statuses' : filters.status }}</span>
                <span class="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2">
                  <ChevronDown class="h-4 w-4 text-slate-400" aria-hidden="true" />
                </span>
              </ListboxButton>
              <ListboxOptions
                class="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg focus:outline-none"
              >
                <ListboxOption v-slot="{ active, selected }" value="ALL" as="template">
                  <li :class="[active ? 'bg-indigo-50 text-indigo-900' : 'text-slate-800', 'relative cursor-pointer py-1.5 pl-8 pr-3']">
                    <span :class="[selected ? 'font-semibold' : 'font-normal', 'block truncate']">All Statuses</span>
                    <span v-if="selected" class="absolute inset-y-0 left-0 flex items-center pl-2 text-indigo-600">
                      <Check class="h-4 w-4" aria-hidden="true" />
                    </span>
                  </li>
                </ListboxOption>
                <ListboxOption
                  v-for="item in filterOptions.statuses"
                  :key="item"
                  v-slot="{ active, selected }"
                  :value="item"
                  as="template"
                >
                  <li :class="[active ? 'bg-indigo-50 text-indigo-900' : 'text-slate-800', 'relative cursor-pointer py-1.5 pl-8 pr-3']">
                    <span :class="[selected ? 'font-semibold' : 'font-normal', 'block truncate']">{{ item }}</span>
                    <span v-if="selected" class="absolute inset-y-0 left-0 flex items-center pl-2 text-indigo-600">
                      <Check class="h-4 w-4" aria-hidden="true" />
                    </span>
                  </li>
                </ListboxOption>
              </ListboxOptions>
            </div>
          </Listbox>
        </div>

        <!-- Month Filter (ticket created) -->
        <div>
          <label class="block text-xs font-medium text-slate-600">Created Month</label>
          <div class="mt-1">
            <MonthSelect
              v-model="filters.month"
              :months="filterOptions.months"
              :disabled="isGloballyLocked || isFetching"
              label="Created"
              class="block [&_button]:w-full"
            />
          </div>
        </div>

        <!-- Service Type Searchable Filter -->
        <div>
          <label class="block text-xs font-medium text-slate-600">Service Type</label>
          <div class="mt-1">
            <ClientCombobox
              v-model="filters.serviceType"
              :clients="filterOptions.serviceTypes"
              :disabled="isGloballyLocked || isFetching"
              :allow-all-option="true"
              all-option-label="All Service Types"
              placeholder="Search service type..."
            />
          </div>
        </div>

        <!-- Category Searchable Filter -->
        <div>
          <label class="block text-xs font-medium text-slate-600">Category</label>
          <div class="mt-1">
            <ClientCombobox
              v-model="filters.category"
              :clients="filterOptions.categories"
              :disabled="isGloballyLocked || isFetching"
              :allow-all-option="true"
              all-option-label="All Categories"
              placeholder="Search category..."
            />
          </div>
        </div>

        <!-- Date Range Filter -->
        <div>
          <label class="block text-xs font-medium text-slate-600">Date Range</label>
          <Listbox
            :model-value="dateRange"
            :disabled="isGloballyLocked || isFetching"
            @update:model-value="(val: JiraDateRange) => emit('changeDateRange', val)"
          >
            <div class="relative mt-1">
              <ListboxButton
                class="relative h-9 w-full rounded-md border border-slate-300 bg-white pl-3 pr-8 text-left text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-60"
              >
                <span class="block truncate">{{ currentDateRangeLabel }}</span>
                <span class="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2">
                  <ChevronDown class="h-4 w-4 text-slate-400" aria-hidden="true" />
                </span>
              </ListboxButton>
              <ListboxOptions
                class="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg focus:outline-none"
              >
                <ListboxOption
                  v-for="opt in JIRA_DATE_RANGE_OPTIONS"
                  :key="opt.value"
                  v-slot="{ active, selected }"
                  :value="opt.value"
                  as="template"
                >
                  <li :class="[active ? 'bg-indigo-50 text-indigo-900' : 'text-slate-800', 'relative cursor-pointer py-1.5 pl-8 pr-3']">
                    <span :class="[selected ? 'font-semibold' : 'font-normal', 'block truncate']">{{ opt.label }}</span>
                    <span v-if="selected" class="absolute inset-y-0 left-0 flex items-center pl-2 text-indigo-600">
                      <Check class="h-4 w-4" aria-hidden="true" />
                    </span>
                  </li>
                </ListboxOption>
              </ListboxOptions>
            </div>
          </Listbox>
        </div>
      </div>

      <div class="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
        <div class="flex flex-wrap items-center gap-4">
          <SwitchGroup as="div" class="flex items-center gap-2">
            <Switch
              v-model="filters.hideImported"
              :disabled="isGloballyLocked || isFetching"
              :class="[
                filters.hideImported ? 'bg-indigo-600' : 'bg-slate-200',
                'relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50',
              ]"
            >
              <span
                :class="[
                  filters.hideImported ? 'translate-x-4' : 'translate-x-0',
                  'pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition',
                ]"
              />
            </Switch>
            <SwitchLabel class="cursor-pointer text-xs font-medium text-slate-700">
              Hide already imported
            </SwitchLabel>
          </SwitchGroup>

          <button
            type="button"
            :disabled="isGloballyLocked || isFetching"
            class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
            @click="resetFilters"
          >
            Reset Filters
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            :disabled="selectableVisibleTickets.length === 0 || isGloballyLocked || isFetching"
            class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
            @click="selectAllVisible"
          >
            Select Visible ({{ selectableVisibleTickets.length }})
          </button>
          <button
            type="button"
            :disabled="selectedCount === 0 || isGloballyLocked || isFetching"
            class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
            @click="clearSelection"
          >
            Clear
          </button>
          <button
            type="button"
            :disabled="selectedCount === 0 || isImporting || isGloballyLocked"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
            @click="handleImport"
          >
            <Download class="h-4 w-4" aria-hidden="true" />
            <span>Import Selected ({{ selectedCount }})</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Ticket List or Session Fallback -->
    <div class="flex min-h-[280px] flex-1 flex-col rounded-lg border border-slate-200 bg-white md:min-h-0">
      <div v-if="session.status !== 'connected'" class="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
        <template v-if="isSharedMode">
          <p class="text-sm font-medium text-slate-900">
            Jira Extension is Optional for Shared Reports
          </p>
          <p class="mx-auto mt-1 max-w-lg text-sm text-slate-500">
            Viewing, editing, and time-tracking in this shared report work without Jira. Only connect the Jira Session Extension if you want to import tickets from your own Jira account.
          </p>
          <div class="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              :disabled="isFetching"
              class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:opacity-50"
              @click="emit('retry')"
            >
              <RefreshCw :class="['h-4 w-4', isFetching ? 'animate-spin' : '']" aria-hidden="true" />
              <span>{{ session.status === 'idle' ? 'Connect Jira Extension' : 'Retry Extension' }}</span>
            </button>
          </div>
        </template>
        <template v-else>
          <p class="text-sm font-medium text-slate-900">
            {{ session.status === 'expired' ? 'Your Jira session has expired' : 'No active Jira session detected' }}
          </p>
          <p class="mx-auto mt-1 max-w-lg text-sm text-slate-500">
            {{ session.message || 'Sign in to Jira in your browser and ensure the Jira Session Bridge extension is installed and enabled.' }}
          </p>
          <div class="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              :disabled="isFetching"
              class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:opacity-50"
              @click="emit('retry')"
            >
              <RefreshCw :class="['h-4 w-4', isFetching ? 'animate-spin' : '']" aria-hidden="true" />
              <span>Retry Extension</span>
            </button>
          </div>
        </template>
      </div>

      <div v-else-if="isFetching && tickets.length === 0" class="min-h-0 flex-1 overflow-y-auto p-4">
        <TableSkeleton :rows="8" caption="Loading Jira tickets..." />
      </div>

      <div v-else-if="filteredTickets.length === 0" class="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
        <p class="text-sm font-medium text-slate-900">No Jira tickets match the current filters</p>
        <p class="mt-1 text-sm text-slate-500">
          Adjust Space, Company, Reporter, Status, or search criteria.
        </p>
      </div>

      <template v-else>
        <div
          v-if="isLoadingMore"
          class="flex shrink-0 items-center gap-2 rounded-t-lg border-b border-slate-200 bg-indigo-50/60 px-3.5 py-2 text-xs text-indigo-800"
        >
          <RefreshCw class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>Showing {{ tickets.length }} tickets so far &mdash; loading older pages in background...</span>
        </div>
        <div
          :class="[
            'min-h-0 flex-1 overflow-auto',
            isLoadingMore ? '' : 'rounded-t-lg',
          ]"
        >
          <table class="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead class="sticky top-0 z-10 bg-slate-50">
            <tr>
              <th scope="col" class="w-10 px-3.5 py-2.5">
                <span class="sr-only">Select</span>
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Ticket
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Created
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Space
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Company
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Service Type
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Category
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Sub-Category
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Summary
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Reporter
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Assignee
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                Status
              </th>
              <th scope="col" class="px-3.5 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-600">
                Logged
              </th>
            </tr>
          </thead>

          <tbody class="divide-y divide-slate-100 bg-white">
            <tr
              v-for="ticket in paginatedTickets"
              :key="ticket.key"
              :class="[
                'transition-colors',
                existingTicketNos.has(ticket.key.trim().toUpperCase())
                  ? 'bg-slate-50/80 text-slate-500'
                  : selectedKeys.has(ticket.key)
                    ? 'bg-indigo-50/50'
                    : 'hover:bg-slate-50',
              ]"
            >
              <td class="px-3.5 py-3">
                <input
                  type="checkbox"
                  :checked="selectedKeys.has(ticket.key)"
                  :disabled="existingTicketNos.has(ticket.key.trim().toUpperCase())"
                  :aria-label="`Select ticket ${ticket.key}`"
                  class="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-40"
                  @change="toggleTicket(ticket.key)"
                />
              </td>
              <td class="whitespace-nowrap px-3.5 py-3 font-mono text-xs font-semibold text-slate-900">
                <a
                  v-if="resolveJiraTicketUrl(ticket)"
                  :href="resolveJiraTicketUrl(ticket)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-700 hover:underline"
                  :title="`Open ${ticket.key} in Jira`"
                >
                  <span>{{ ticket.key }}</span>
                  <ExternalLink class="h-3 w-3 shrink-0" aria-hidden="true" />
                </a>
                <div v-else>{{ ticket.key }}</div>
                <span
                  v-if="existingTicketNos.has(ticket.key.trim().toUpperCase())"
                  class="mt-0.5 inline-block rounded bg-slate-200 px-1.5 py-0.5 font-sans text-[10px] font-medium text-slate-700"
                >
                  Imported
                </span>
              </td>
              <td class="whitespace-nowrap px-3.5 py-3 text-slate-600 tabular-nums">
                {{ dateOnlyOf(ticket.createdAt) || '—' }}
              </td>
              <td class="whitespace-nowrap px-3.5 py-3 text-slate-600">
                {{ ticket.space || '—' }}
              </td>
              <td class="whitespace-nowrap px-3.5 py-3 text-slate-700">
                {{ ticket.company || '—' }}
              </td>
              <td class="whitespace-nowrap px-3.5 py-3">
                <span
                  v-if="ticket.serviceType"
                  class="inline-flex rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700"
                >
                  {{ ticket.serviceType }}
                </span>
                <span v-else class="text-slate-400">—</span>
              </td>
              <td class="whitespace-nowrap px-3.5 py-3">
                <span
                  v-if="ticket.category"
                  class="inline-flex rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-800"
                >
                  {{ ticket.category }}
                </span>
                <span v-else class="text-slate-400">—</span>
              </td>
              <td class="whitespace-nowrap px-3.5 py-3 text-xs text-slate-600">
                {{ ticket.subCategory || '—' }}
              </td>
              <td class="min-w-[220px] max-w-md px-3.5 py-3 text-slate-900">
                <div class="line-clamp-2 leading-snug">{{ ticket.summary }}</div>
              </td>
              <td class="whitespace-nowrap px-3.5 py-3 text-slate-700">
                {{ ticket.reporter }}
              </td>
              <td class="whitespace-nowrap px-3.5 py-3 text-slate-700">
                {{ ticket.assignee }}
              </td>
              <td class="whitespace-nowrap px-3.5 py-3">
                <span class="inline-flex rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700">
                  {{ ticket.status }}
                </span>
              </td>
              <td class="whitespace-nowrap px-3.5 py-3 text-right font-medium text-slate-800 tabular-nums">
                {{ formatMinutes(ticket.loggedMinutes ?? 0) }}
              </td>
            </tr>
          </tbody>
        </table>
        </div>
      </template>

      <TablePagination
        v-if="session.status === 'connected' && filteredTickets.length > 0"
        class="shrink-0"
        :total-items="filteredTickets.length"
        :current-page="currentPage"
        :page-size="pageSize"
        :disabled="isGloballyLocked || isFetching"
        item-label="tickets"
        @update:current-page="(page) => (currentPage = page)"
        @update:page-size="(size) => (pageSize = size)"
      />
    </div>
  </div>
</template>

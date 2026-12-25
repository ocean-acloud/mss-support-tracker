<script setup lang="ts">
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/vue'
import { ExternalLink, Pencil, Play, Plus, RotateCcw, Square, Ticket, Trash2, Undo2 } from 'lucide-vue-next'
import { computed, nextTick, ref, watch } from 'vue'
import { type SupportRecord } from '../types/report'
import { dateOnlyOf, formatMonthLabel, recordCreatedIso } from '../utils/month'
import { formatElapsedSeconds, formatMinutes, parseTimeInput } from '../utils/time'
import TablePagination from './TablePagination.vue'

const props = defineProps<{
  records: SupportRecord[]
  totalTimeFormatted: string
  totalRemainderSeconds: number
  nowMs: number
  canEditRecord: (id: string) => boolean
  canDeleteRecord: (id: string) => boolean
  canToggleTimer: (id: string) => boolean
  editingRecordId: string | null
  isGloballyLocked: boolean
  jiraSiteUrl?: string
  isSharedMode?: boolean
  isReadOnly?: boolean
  selectedMonth?: string
  totalRecordCount?: number
}>()

const emit = defineEmits<{
  startTimer: [id: string]
  stopTimer: [id: string]
  resetTime: [id: string]
  restorePreviousTime: [id: string]
  updateTime: [payload: { id: string; minutes: number }]
  updateApplication: [payload: { id: string; itemApplication: string }]
  editRecord: [record: SupportRecord]
  deleteRecord: [record: SupportRecord]
  addRecord: []
  goToJira: []
  clearMonth: []
}>()

const inlineEditingId = ref<string | null>(null)
const inlineTimeValue = ref('')
const inlineInputRef = ref<HTMLInputElement | null>(null)

const currentPage = ref(1)
const pageSize = ref<number>(25)

const totalPages = computed(() =>
  pageSize.value <= 0 ? 1 : Math.max(1, Math.ceil(props.records.length / pageSize.value)),
)

const pageStartIndex = computed(() => {
  if (pageSize.value <= 0) return 0
  const safePage = Math.min(Math.max(1, currentPage.value), totalPages.value)
  return (safePage - 1) * pageSize.value
})

const paginatedRecords = computed(() => {
  if (pageSize.value <= 0) return props.records
  return props.records.slice(pageStartIndex.value, pageStartIndex.value + pageSize.value)
})

watch([() => props.selectedMonth, () => props.isSharedMode], () => {
  currentPage.value = 1
})

watch([() => props.records.length, pageSize], () => {
  if (currentPage.value > totalPages.value) {
    currentPage.value = totalPages.value
  }
  if (currentPage.value < 1) {
    currentPage.value = 1
  }
})

const resetMenuPos = ref<{ top: number; bottom: number; right: number; openUp: boolean }>({
  top: 0,
  bottom: 0,
  right: 0,
  openUp: false,
})

function captureResetMenuPosition(event: MouseEvent) {
  const el = event.currentTarget as HTMLElement | null
  if (!el || typeof window === 'undefined') return
  const rect = el.getBoundingClientRect()
  const openUp = window.innerHeight - rect.bottom < 110
  resetMenuPos.value = {
    top: Math.round(rect.bottom + 4),
    bottom: Math.round(window.innerHeight - rect.top + 4),
    right: Math.max(8, Math.round(window.innerWidth - rect.right)),
    openUp,
  }
}

async function startInlineTimeEdit(record: SupportRecord) {
  if (!props.canEditRecord(record.id)) return
  inlineEditingId.value = record.id
  inlineTimeValue.value = formatMinutes(record.minutes)
  await nextTick()
  const el = Array.isArray(inlineInputRef.value) ? inlineInputRef.value[0] : inlineInputRef.value
  el?.focus()
  el?.select()
}

function commitInlineTimeEdit(record: SupportRecord) {
  if (inlineEditingId.value !== record.id) return
  const parsed = parseTimeInput(inlineTimeValue.value)
  inlineEditingId.value = null
  if (parsed !== null && parsed !== record.minutes) {
    emit('updateTime', { id: record.id, minutes: parsed })
  }
}

function cancelInlineTimeEdit() {
  inlineEditingId.value = null
}

function handleApplicationCommit(record: SupportRecord, event: Event) {
  const input = event.target as HTMLInputElement | null
  if (!input) return
  const nextVal = input.value.trim()
  if (nextVal !== record.itemApplication) {
    emit('updateApplication', { id: record.id, itemApplication: nextVal })
  }
}

function canResetRecord(record: SupportRecord): boolean {
  if (props.isGloballyLocked || props.editingRecordId !== null || props.isReadOnly) return false
  return record.minutes > 0 || (record.remainderSeconds ?? 0) > 0 || record.timerStartedAt !== null
}

function canRestorePrevious(record: SupportRecord): boolean {
  if (props.isGloballyLocked || props.editingRecordId !== null || props.isReadOnly) return false
  return typeof record.previousMinutes === 'number'
}

function formatPreviousTime(record: SupportRecord): string {
  if (typeof record.previousMinutes !== 'number') return '0:00'
  const base = formatMinutes(record.previousMinutes)
  const rem = record.previousRemainderSeconds ?? 0
  return rem > 0 ? `${base} +${rem}s` : base
}

function resolveTicketLink(record: SupportRecord): string {
  if (record.ticketUrl && /^https?:\/\//i.test(record.ticketUrl)) {
    return record.ticketUrl
  }
  const key = record.ticketNo.trim().toUpperCase()
  const base = (props.jiraSiteUrl ?? '').trim().replace(/\/+$/, '')
  if (key && /^https?:\/\//i.test(base)) {
    return `${base}/browse/${key}`
  }
  return ''
}
</script>

<template>
  <div class="flex min-h-[280px] flex-1 flex-col rounded-lg border border-slate-200 bg-white md:min-h-0">
    <div v-if="records.length === 0" class="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
      <template v-if="selectedMonth && selectedMonth !== 'ALL' && (totalRecordCount ?? 0) > 0">
        <p class="text-sm font-medium text-slate-900">
          No support records for {{ formatMonthLabel(selectedMonth) }}
        </p>
        <p class="mt-1 text-sm text-slate-500">
          Switch the month filter to view records from other months.
        </p>
        <div class="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-1"
            @click="emit('clearMonth')"
          >
            Show all months
          </button>
        </div>
      </template>
      <template v-else>
        <p class="text-sm font-medium text-slate-900">No support records in this report yet</p>
        <p class="mt-1 text-sm text-slate-500">
          {{
            isReadOnly
              ? 'This is a view-only shared report. New entries will appear automatically.'
              : isSharedMode
                ? 'Add a support entry to this shared report. Changes sync automatically.'
                : 'Add a manual support entry or import tickets from your active Jira session.'
          }}
        </p>
        <div v-if="!isReadOnly" class="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-1"
            @click="emit('addRecord')"
          >
            <Plus class="h-4 w-4" aria-hidden="true" />
            <span>Add Record</span>
          </button>
          <button
            v-if="!isSharedMode"
            type="button"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-1"
            @click="emit('goToJira')"
          >
            <Ticket class="h-4 w-4 text-slate-500" aria-hidden="true" />
            <span>Import from Jira</span>
          </button>
        </div>
      </template>
    </div>

    <div v-else class="min-h-0 flex-1 overflow-auto rounded-t-lg">
      <table class="w-full divide-y divide-slate-200 text-left text-sm">
        <thead class="sticky top-0 z-20 bg-slate-50">
          <tr>
            <!-- Single Sticky Left Column: No. | Ticket No | Created (full-height opaque cell, pinned on md+) -->
            <th
              scope="col"
              class="sticky-left-th border-r border-slate-200 p-0 md:sticky md:left-0 md:z-30 md:shadow-[2px_0_4px_-2px_rgba(15,23,42,0.1)]"
            >
              <div class="flex items-stretch">
                <div class="flex w-10 shrink-0 items-center justify-center whitespace-nowrap px-2 py-2.5 text-center text-xs font-semibold uppercase tracking-wide text-slate-600">
                  No.
                </div>
                <div class="flex w-24 shrink-0 items-center whitespace-nowrap px-2 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Ticket No
                </div>
                <div class="flex w-[86px] shrink-0 items-center whitespace-nowrap px-2 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Created
                </div>
              </div>
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
              Service Type
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
              Category
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
              Sub-Category
            </th>
            <th scope="col" class="px-2.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
              Task Description
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
              Item / App
            </th>
            <th scope="col" class="whitespace-nowrap px-2.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
              Engineer
            </th>
            <th
              scope="col"
              :class="[
                isReadOnly ? 'sticky-right-readonly' : 'sticky-right-th',
                'border-l border-indigo-200 p-0 md:sticky md:right-0 md:z-30 md:shadow-[-2px_0_4px_-2px_rgba(15,23,42,0.1)]',
              ]"
            >
              <div class="flex items-stretch">
                <div class="flex w-[104px] shrink-0 items-center justify-end whitespace-nowrap px-3 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-indigo-800 sm:w-28">
                  Time Spent
                </div>
                <div
                  v-if="!isReadOnly"
                  class="flex w-[216px] shrink-0 items-center justify-end whitespace-nowrap px-3 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-600"
                >
                  Timer &amp; Actions
                </div>
              </div>
            </th>
          </tr>
        </thead>

        <tbody class="divide-y divide-slate-100 bg-white">
          <tr
            v-for="(record, idx) in paginatedRecords"
            :key="record.id"
            :class="[
              'group transition-colors',
              editingRecordId === record.id
                ? 'bg-indigo-50/60'
                : record.timerStartedAt !== null
                  ? 'bg-indigo-50/30'
                  : 'hover:bg-slate-50',
            ]"
          >
            <!-- Single Sticky Left Column: No. | Ticket No | Created (full-height opaque cell) -->
            <td
              :class="[
                'border-r border-slate-200 p-0 md:sticky md:left-0 md:z-10 md:shadow-[2px_0_4px_-2px_rgba(15,23,42,0.1)]',
                editingRecordId === record.id || record.timerStartedAt !== null
                  ? 'sticky-left-td-active'
                  : 'sticky-left-td',
              ]"
            >
              <div class="flex items-stretch">
                <div class="flex w-10 shrink-0 items-center justify-center px-2 py-2.5 text-center text-xs font-medium text-slate-500 tabular-nums">
                  {{ pageStartIndex + idx + 1 }}
                </div>
                <div class="flex w-24 shrink-0 items-center whitespace-nowrap px-2 py-2.5 font-mono text-xs font-medium text-slate-700">
                  <a
                    v-if="record.ticketNo && resolveTicketLink(record)"
                    :href="resolveTicketLink(record)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-700 hover:underline"
                    :title="`Open ${record.ticketNo} in Jira`"
                  >
                    <span class="truncate">{{ record.ticketNo }}</span>
                    <ExternalLink class="h-3 w-3 shrink-0" aria-hidden="true" />
                  </a>
                  <span v-else class="truncate">{{ record.ticketNo || '—' }}</span>
                </div>
                <div class="flex w-[86px] shrink-0 items-center whitespace-nowrap px-2 py-2.5 text-xs text-slate-600 tabular-nums">
                  {{ dateOnlyOf(recordCreatedIso(record)) || '—' }}
                </div>
              </div>
            </td>

            <!-- Service Type -->
            <td class="px-2.5 py-2.5">
              <span
                v-if="record.serviceType"
                class="inline-flex items-center rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700"
              >
                {{ record.serviceType }}
              </span>
              <span v-else class="text-slate-400">—</span>
            </td>

            <!-- Category -->
            <td class="px-2.5 py-2.5">
              <span
                v-if="record.category"
                class="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700"
              >
                {{ record.category }}
              </span>
              <span v-else class="text-slate-400">—</span>
            </td>

            <!-- Sub-Category -->
            <td class="px-2.5 py-2.5 text-slate-700">
              <span
                v-if="record.subCategory"
                class="inline-flex items-center rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-600"
              >
                {{ record.subCategory }}
              </span>
              <span v-else class="text-slate-400">—</span>
            </td>

            <!-- Task Description (wraps cleanly to keep table compact) -->
            <td class="min-w-[200px] max-w-[360px] whitespace-normal break-words px-2.5 py-2.5 leading-snug text-slate-900">
              {{ record.taskDescription }}
            </td>

            <!-- Item / Application (compact input in edit mode) -->
            <td class="px-2.5 py-2">
              <span v-if="isReadOnly" class="break-words text-sm text-slate-800">
                {{ record.itemApplication || '—' }}
              </span>
              <input
                v-else
                type="text"
                :value="record.itemApplication"
                :disabled="!canEditRecord(record.id)"
                placeholder="Item / app..."
                aria-label="Item or Application"
                class="h-8 w-36 rounded-md border border-slate-200 bg-white px-2.5 text-sm text-slate-800 placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-60 sm:w-44"
                @keydown.enter="(e: KeyboardEvent) => (e.target as HTMLInputElement).blur()"
                @blur="(e: FocusEvent) => handleApplicationCommit(record, e)"
              />
            </td>

            <!-- Engineer -->
            <td class="whitespace-nowrap px-2.5 py-2.5 text-slate-700">
              {{ record.engineer || '—' }}
            </td>

            <!-- Single Sticky Right Column: Highlighted Time Spent + Timer & Actions (full-height opaque cell) -->
            <td
              :class="[
                isReadOnly
                  ? editingRecordId === record.id || record.timerStartedAt !== null
                    ? 'sticky-right-readonly-active'
                    : 'sticky-right-readonly'
                  : editingRecordId === record.id || record.timerStartedAt !== null
                    ? 'sticky-right-td-active'
                    : 'sticky-right-td',
                'border-l border-indigo-200 p-0 md:sticky md:right-0 md:z-10 md:shadow-[-2px_0_4px_-2px_rgba(15,23,42,0.1)]',
              ]"
            >
              <div class="flex items-stretch">
                <div class="flex w-[104px] shrink-0 items-center justify-end whitespace-nowrap px-3 py-2.5 text-right sm:w-28">
                  <span
                    v-if="isReadOnly"
                    class="inline-flex items-baseline gap-1 font-semibold text-indigo-900 tabular-nums"
                  >
                    <span>{{ formatMinutes(record.minutes) }}</span>
                    <span
                      v-if="(record.remainderSeconds ?? 0) > 0"
                      class="text-[11px] font-normal text-indigo-700"
                    >
                      +{{ record.remainderSeconds }}s
                    </span>
                  </span>
                  <input
                    v-else-if="inlineEditingId === record.id"
                    ref="inlineInputRef"
                    v-model="inlineTimeValue"
                    type="text"
                    aria-label="Edit time spent"
                    placeholder="h:mm"
                    class="h-7 w-20 rounded border border-indigo-500 bg-white px-2 text-right text-sm font-semibold text-indigo-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    @keydown.enter.prevent="commitInlineTimeEdit(record)"
                    @keydown.escape.prevent="cancelInlineTimeEdit"
                    @blur="commitInlineTimeEdit(record)"
                  />
                  <button
                    v-else
                    type="button"
                    :disabled="!canEditRecord(record.id)"
                    :title="canEditRecord(record.id) ? 'Click to edit time (h:mm or minutes)' : 'Stop timer before editing time'"
                    class="inline-flex items-baseline gap-1 rounded px-1.5 py-0.5 font-semibold text-indigo-900 tabular-nums transition hover:bg-indigo-100 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                    @click="startInlineTimeEdit(record)"
                  >
                    <span>{{ formatMinutes(record.minutes) }}</span>
                    <span
                      v-if="(record.remainderSeconds ?? 0) > 0"
                      class="text-[11px] font-normal text-indigo-700"
                    >
                      +{{ record.remainderSeconds }}s
                    </span>
                  </button>
                </div>

                <div
                  v-if="!isReadOnly"
                  class="flex w-[216px] shrink-0 items-center justify-end whitespace-nowrap px-2 py-2 text-right"
                >
              <div class="inline-flex items-center justify-end gap-1">
                <button
                  v-if="record.timerStartedAt === null"
                  type="button"
                  :disabled="!canToggleTimer(record.id)"
                  :title="canToggleTimer(record.id) ? 'Start timer' : 'Controls locked while editing or exporting'"
                  class="inline-flex h-8 min-w-[76px] items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
                  @click="emit('startTimer', record.id)"
                >
                  <Play class="h-3 w-3" aria-hidden="true" />
                  <span>Start</span>
                </button>

                <button
                  v-else
                  type="button"
                  :disabled="!canToggleTimer(record.id)"
                  :title="canToggleTimer(record.id) ? 'Stop timer and log elapsed time' : 'Controls locked'"
                  class="inline-flex h-8 min-w-[76px] items-center justify-center gap-1.5 rounded-md border border-indigo-600 bg-indigo-600 px-2 text-xs font-medium text-white transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
                  @click="emit('stopTimer', record.id)"
                >
                  <Square class="h-3 w-3 fill-current" aria-hidden="true" />
                  <span class="tabular-nums">{{ formatElapsedSeconds(record.timerStartedAt, nowMs) }}</span>
                </button>

                <span class="mx-0.5 h-4 w-px bg-slate-200" aria-hidden="true" />

                <Menu as="div" class="relative inline-block text-left">
                  <MenuButton
                    :disabled="!canResetRecord(record) && !canRestorePrevious(record)"
                    :title="
                      canResetRecord(record) || canRestorePrevious(record)
                        ? 'Reset to 0:00 or restore previous time'
                        : 'Nothing to reset or locked'
                    "
                    class="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-35"
                    aria-label="Reset record time options"
                    @click="captureResetMenuPosition"
                  >
                    <RotateCcw class="h-4 w-4" aria-hidden="true" />
                  </MenuButton>

                  <Teleport to="body">
                    <transition
                      enter-active-class="transition duration-100 ease-out"
                      enter-from-class="transform scale-95 opacity-0"
                      enter-to-class="transform scale-100 opacity-100"
                      leave-active-class="transition duration-75 ease-in"
                      leave-from-class="transform scale-100 opacity-100"
                      leave-to-class="transform scale-95 opacity-0"
                    >
                      <MenuItems
                        :style="
                          resetMenuPos.openUp
                            ? { bottom: `${resetMenuPos.bottom}px`, right: `${resetMenuPos.right}px` }
                            : { top: `${resetMenuPos.top}px`, right: `${resetMenuPos.right}px` }
                        "
                        class="fixed z-50 w-48 origin-top-right rounded-md border border-slate-200 bg-white p-1 text-left shadow-lg focus:outline-none"
                      >
                        <MenuItem v-slot="{ active }" :disabled="!canResetRecord(record)">
                          <button
                            type="button"
                            :disabled="!canResetRecord(record)"
                            :class="[
                              active && canResetRecord(record) ? 'bg-slate-100 text-slate-900' : 'text-slate-700',
                              'flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40',
                            ]"
                            @click="emit('resetTime', record.id)"
                          >
                            <RotateCcw class="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                            <span>Reset to 0:00</span>
                          </button>
                        </MenuItem>
                        <MenuItem v-slot="{ active }" :disabled="!canRestorePrevious(record)">
                          <button
                            type="button"
                            :disabled="!canRestorePrevious(record)"
                            :class="[
                              active && canRestorePrevious(record) ? 'bg-slate-100 text-slate-900' : 'text-slate-700',
                              'flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40',
                            ]"
                            @click="emit('restorePreviousTime', record.id)"
                          >
                            <Undo2 class="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                            <span>
                              {{
                                canRestorePrevious(record)
                                  ? `Previous (${formatPreviousTime(record)})`
                                  : 'No previous value'
                              }}
                            </span>
                          </button>
                        </MenuItem>
                      </MenuItems>
                    </transition>
                  </Teleport>
                </Menu>

                <button
                  type="button"
                  :disabled="!canEditRecord(record.id)"
                  :title="
                    record.timerStartedAt !== null
                      ? 'Stop timer before editing'
                      : canEditRecord(record.id)
                        ? 'Edit record'
                        : 'Locked during active operation'
                  "
                  class="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-35"
                  aria-label="Edit record"
                  @click="emit('editRecord', record)"
                >
                  <Pencil class="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  :disabled="!canDeleteRecord(record.id)"
                  :title="
                    record.timerStartedAt !== null
                      ? 'Stop timer before deleting'
                      : canDeleteRecord(record.id)
                        ? 'Delete record'
                        : 'Locked during active operation'
                  "
                  class="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 focus:outline-none focus:ring-2 focus:ring-rose-600 disabled:cursor-not-allowed disabled:opacity-35"
                  aria-label="Delete record"
                  @click="emit('deleteRecord', record)"
                >
                  <Trash2 class="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              </div>
              </div>
            </td>
          </tr>
        </tbody>

        <tfoot class="sticky bottom-0 z-20 border-t border-slate-200 bg-slate-50">
          <tr>
            <td class="sticky-left-th border-r border-slate-200 p-0 md:sticky md:left-0 md:z-30 md:shadow-[2px_0_4px_-2px_rgba(15,23,42,0.1)]">
              <div class="flex w-[222px] items-center px-3 py-3 text-xs font-medium text-slate-500">
                {{ records.length }} item{{ records.length === 1 ? '' : 's' }}
              </div>
            </td>
            <td colspan="6" class="whitespace-nowrap px-3 py-3 text-right text-xs font-semibold uppercase tracking-wide text-slate-600">
              Total Support Time
            </td>
            <td
              :class="[
                isReadOnly ? 'sticky-right-readonly-active' : 'sticky-right-tfoot',
                'border-l border-indigo-200 p-0 md:sticky md:right-0 md:z-30 md:shadow-[-2px_0_4px_-2px_rgba(15,23,42,0.1)]',
              ]"
            >
              <div class="flex items-stretch">
                <div class="flex w-[104px] shrink-0 items-center justify-end whitespace-nowrap px-3 py-3 text-right text-sm font-bold text-indigo-900 tabular-nums sm:w-28">
                  {{ totalTimeFormatted }}
                  <span
                    v-if="totalRemainderSeconds > 0"
                    class="ml-1 text-xs font-normal text-indigo-700"
                  >
                    +{{ totalRemainderSeconds }}s
                  </span>
                </div>
                <div
                  v-if="!isReadOnly"
                  class="w-[216px] shrink-0 px-3 py-3"
                />
              </div>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>

    <TablePagination
      v-if="records.length > 0"
      class="shrink-0"
      :total-items="records.length"
      :current-page="currentPage"
      :page-size="pageSize"
      :disabled="isGloballyLocked"
      item-label="records"
      @update:current-page="(page) => (currentPage = page)"
      @update:page-size="(size) => (pageSize = size)"
    />
  </div>
</template>

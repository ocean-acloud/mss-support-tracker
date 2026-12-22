<script setup lang="ts">
import { ExternalLink, Pencil, Play, Plus, RotateCcw, Square, Ticket, Trash2 } from 'lucide-vue-next'
import { nextTick, ref } from 'vue'
import { REPORT_COLUMNS, type SupportRecord } from '../types/report'
import { dateOnlyOf, formatMonthLabel, recordCreatedIso } from '../utils/month'
import { formatElapsedSeconds, formatMinutes, parseTimeInput } from '../utils/time'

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
  selectedMonth?: string
  totalRecordCount?: number
}>()

const emit = defineEmits<{
  startTimer: [id: string]
  stopTimer: [id: string]
  resetTime: [id: string]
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
  if (props.isGloballyLocked || props.editingRecordId !== null) return false
  return record.minutes > 0 || (record.remainderSeconds ?? 0) > 0 || record.timerStartedAt !== null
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
  <div class="overflow-hidden rounded-lg border border-slate-200 bg-white">
    <div v-if="records.length === 0" class="px-6 py-14 text-center">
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
            isSharedMode
              ? 'Add a support entry to this shared report. Changes sync automatically.'
              : 'Add a manual support entry or import tickets from your active Jira session.'
          }}
        </p>
        <div class="mt-5 flex flex-wrap items-center justify-center gap-2.5">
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

    <div v-else class="overflow-x-auto">
      <table class="w-max min-w-full divide-y divide-slate-200 text-left text-sm">
        <thead class="bg-slate-50">
          <tr>
            <th
              v-for="col in REPORT_COLUMNS"
              :key="col"
              scope="col"
              :class="[
                'whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600',
                col === 'No.' ? 'w-14 text-center' : '',
                col === 'Time Spent (h:mm)' ? 'text-right' : '',
              ]"
            >
              {{ col }}
            </th>
            <th
              scope="col"
              class="whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-600"
            >
              Timer
            </th>
            <th
              scope="col"
              class="sticky right-0 z-10 whitespace-nowrap border-l border-slate-200 bg-slate-50 px-3.5 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-600"
            >
              Actions
            </th>
          </tr>
        </thead>

        <tbody class="divide-y divide-slate-100 bg-white">
          <tr
            v-for="(record, idx) in records"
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
            <!-- 1. No. -->
            <td class="whitespace-nowrap px-3.5 py-3 text-center text-xs font-medium text-slate-500 tabular-nums">
              {{ idx + 1 }}
            </td>

            <!-- 2. Service Type -->
            <td class="whitespace-nowrap px-3.5 py-3">
              <span
                v-if="record.serviceType"
                class="inline-flex items-center rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700"
              >
                {{ record.serviceType }}
              </span>
              <span v-else class="text-slate-400">—</span>
            </td>

            <!-- 3. Category -->
            <td class="whitespace-nowrap px-3.5 py-3">
              <span
                v-if="record.category"
                class="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700"
              >
                {{ record.category }}
              </span>
              <span v-else class="text-slate-400">—</span>
            </td>

            <!-- 3. Sub-Category -->
            <td class="whitespace-nowrap px-3.5 py-3 text-slate-700">
              <span
                v-if="record.subCategory"
                class="inline-flex items-center rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-600"
              >
                {{ record.subCategory }}
              </span>
              <span v-else class="text-slate-400">—</span>
            </td>

            <!-- 4. Task Description -->
            <td class="whitespace-nowrap px-3.5 py-3 text-slate-900">
              {{ record.taskDescription }}
            </td>

            <!-- 5. Item / Application (Type & Save directly) -->
            <td class="whitespace-nowrap px-3.5 py-2.5">
              <input
                type="text"
                :value="record.itemApplication"
                :size="Math.max(18, (record.itemApplication || '').length + 2)"
                :disabled="!canEditRecord(record.id)"
                placeholder="Type item / app..."
                aria-label="Item or Application"
                class="h-8 w-auto min-w-[180px] rounded-md border border-slate-200 bg-white px-2.5 text-sm text-slate-800 placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-60"
                @keydown.enter="(e: KeyboardEvent) => (e.target as HTMLInputElement).blur()"
                @blur="(e: FocusEvent) => handleApplicationCommit(record, e)"
              />
            </td>

            <!-- 5. Engineer -->
            <td class="whitespace-nowrap px-3.5 py-3 text-slate-700">
              {{ record.engineer || '—' }}
            </td>

            <!-- 6. Time Spent (h:mm) - Inline Editable -->
            <td class="whitespace-nowrap px-3.5 py-3 text-right">
              <input
                v-if="inlineEditingId === record.id"
                ref="inlineInputRef"
                v-model="inlineTimeValue"
                type="text"
                aria-label="Edit time spent"
                placeholder="h:mm"
                class="h-7 w-20 rounded border border-indigo-500 bg-white px-2 text-right text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-600"
                @keydown.enter.prevent="commitInlineTimeEdit(record)"
                @keydown.escape.prevent="cancelInlineTimeEdit"
                @blur="commitInlineTimeEdit(record)"
              />
              <button
                v-else
                type="button"
                :disabled="!canEditRecord(record.id)"
                :title="canEditRecord(record.id) ? 'Click to edit time (h:mm or minutes)' : 'Stop timer before editing time'"
                class="inline-flex items-baseline gap-1 rounded px-1.5 py-0.5 font-semibold text-slate-900 tabular-nums transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                @click="startInlineTimeEdit(record)"
              >
                <span>{{ formatMinutes(record.minutes) }}</span>
                <span
                  v-if="(record.remainderSeconds ?? 0) > 0"
                  class="text-[11px] font-normal text-slate-500"
                >
                  +{{ record.remainderSeconds }}s
                </span>
              </button>
            </td>

            <!-- 7. Ticket No -->
            <td class="whitespace-nowrap px-3.5 py-3 font-mono text-xs font-medium text-slate-700">
              <a
                v-if="record.ticketNo && resolveTicketLink(record)"
                :href="resolveTicketLink(record)"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-700 hover:underline"
                :title="`Open ${record.ticketNo} in Jira`"
              >
                <span>{{ record.ticketNo }}</span>
                <ExternalLink class="h-3 w-3 shrink-0" aria-hidden="true" />
              </a>
              <span v-else>{{ record.ticketNo || '—' }}</span>
            </td>

            <!-- 8. Created -->
            <td class="whitespace-nowrap px-3.5 py-3 text-xs text-slate-600 tabular-nums">
              {{ dateOnlyOf(recordCreatedIso(record)) || '—' }}
            </td>

            <!-- Timer Control -->
            <td class="whitespace-nowrap px-3.5 py-3">
              <button
                v-if="record.timerStartedAt === null"
                type="button"
                :disabled="!canToggleTimer(record.id)"
                :title="canToggleTimer(record.id) ? 'Start timer' : 'Controls locked while editing or exporting'"
                class="inline-flex h-8 min-w-[92px] items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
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
                class="inline-flex h-8 min-w-[92px] items-center justify-center gap-1.5 rounded-md border border-indigo-600 bg-indigo-600 px-2.5 text-xs font-medium text-white transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
                @click="emit('stopTimer', record.id)"
              >
                <Square class="h-3 w-3 fill-current" aria-hidden="true" />
                <span class="tabular-nums">{{ formatElapsedSeconds(record.timerStartedAt, nowMs) }}</span>
              </button>
            </td>

            <!-- Sticky Row Actions (Always Visible) -->
            <td
              :class="[
                'sticky right-0 z-10 whitespace-nowrap border-l border-slate-200 px-3.5 py-3 text-right',
                editingRecordId === record.id
                  ? 'bg-indigo-50'
                  : record.timerStartedAt !== null
                    ? 'bg-indigo-50/90'
                    : 'bg-white group-hover:bg-slate-50',
              ]"
            >
              <div class="inline-flex items-center justify-end gap-1">
                <button
                  type="button"
                  :disabled="!canResetRecord(record)"
                  :title="canResetRecord(record) ? 'Reset time to 0:00' : 'Nothing to reset or locked'"
                  class="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-35"
                  aria-label="Reset record time"
                  @click="emit('resetTime', record.id)"
                >
                  <RotateCcw class="h-4 w-4" aria-hidden="true" />
                </button>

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
            </td>
          </tr>
        </tbody>

        <tfoot class="border-t border-slate-200 bg-slate-50">
          <tr>
            <td colspan="7" class="px-3.5 py-3 text-right text-xs font-semibold uppercase tracking-wide text-slate-600">
              Total Support Time
            </td>
            <td class="whitespace-nowrap px-3.5 py-3 text-right text-sm font-bold text-slate-900 tabular-nums">
              {{ totalTimeFormatted }}
              <span
                v-if="totalRemainderSeconds > 0"
                class="ml-1 text-xs font-normal text-slate-500"
              >
                +{{ totalRemainderSeconds }}s
              </span>
            </td>
            <td colspan="3" class="px-3.5 py-3 text-xs text-slate-500">
              {{ records.length }} item{{ records.length === 1 ? '' : 's' }}
            </td>
            <td class="sticky right-0 z-10 border-l border-slate-200 bg-slate-50 px-3.5 py-3" />
          </tr>
        </tfoot>
      </table>
    </div>
  </div>
</template>

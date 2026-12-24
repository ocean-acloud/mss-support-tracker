<script setup lang="ts">
import { Clock, FileText, Play, Ticket } from 'lucide-vue-next'
import { computed } from 'vue'
import type { SupportRecord } from '../types/report'
import { formatElapsedSeconds } from '../utils/time'

const props = defineProps<{
  totalTimeFormatted: string
  totalRemainderSeconds: number
  recordCount: number
  uniqueTicketCount: number
  activeTimerRecord: SupportRecord | null
  activeTimerRecords?: SupportRecord[]
  nowMs: number
}>()

const runningTimers = computed<SupportRecord[]>(() => {
  if (props.activeTimerRecords) {
    return props.activeTimerRecords.filter((r) => r.timerStartedAt !== null)
  }
  return props.activeTimerRecord && props.activeTimerRecord.timerStartedAt !== null
    ? [props.activeTimerRecord]
    : []
})
</script>

<template>
  <section aria-label="Report summary metrics" class="grid grid-cols-2 gap-3 lg:grid-cols-4">
    <div class="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <div class="flex items-center justify-between text-xs font-medium text-slate-500">
        <span>Total Time (h:mm)</span>
        <Clock class="h-4 w-4 text-indigo-600" aria-hidden="true" />
      </div>
      <div class="mt-1.5 flex items-baseline gap-1.5">
        <span class="text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
          {{ totalTimeFormatted }}
        </span>
        <span
          v-if="totalRemainderSeconds > 0"
          class="text-xs font-medium text-slate-500 tabular-nums"
        >
          +{{ totalRemainderSeconds }}s
        </span>
      </div>
    </div>

    <div class="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <div class="flex items-center justify-between text-xs font-medium text-slate-500">
        <span>Support Records</span>
        <FileText class="h-4 w-4 text-slate-400" aria-hidden="true" />
      </div>
      <div class="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
        {{ recordCount }}
      </div>
    </div>

    <div class="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <div class="flex items-center justify-between text-xs font-medium text-slate-500">
        <span>Unique Tickets</span>
        <Ticket class="h-4 w-4 text-slate-400" aria-hidden="true" />
      </div>
      <div class="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
        {{ uniqueTicketCount }}
      </div>
    </div>

    <div class="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <div class="flex items-center justify-between text-xs font-medium text-slate-500">
        <span>
          Active Timers
          <span
            v-if="runningTimers.length > 1"
            class="ml-1 rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800 tabular-nums"
          >
            {{ runningTimers.length }}
          </span>
        </span>
        <Play
          :class="[
            'h-4 w-4',
            runningTimers.length > 0 ? 'text-indigo-600' : 'text-slate-400',
          ]"
          aria-hidden="true"
        />
      </div>

      <div
        v-if="runningTimers.length === 1 && runningTimers[0].timerStartedAt !== null"
        class="mt-1.5 flex items-baseline gap-2"
      >
        <span class="text-2xl font-semibold tracking-tight text-indigo-600 tabular-nums">
          {{ formatElapsedSeconds(runningTimers[0].timerStartedAt, nowMs) }}
        </span>
        <span class="truncate text-xs font-medium text-slate-500">
          {{ runningTimers[0].ticketNo || runningTimers[0].category || runningTimers[0].taskDescription }}
        </span>
      </div>

      <ul
        v-else-if="runningTimers.length > 1"
        class="mt-1.5 max-h-24 space-y-1 overflow-y-auto pr-1"
      >
        <li
          v-for="rec in runningTimers"
          :key="rec.id"
          class="flex items-center justify-between gap-2 text-xs"
        >
          <span class="truncate font-medium text-slate-600">
            {{ rec.ticketNo || rec.category || rec.taskDescription || 'Untitled' }}
          </span>
          <span
            v-if="rec.timerStartedAt !== null"
            class="shrink-0 font-semibold text-indigo-600 tabular-nums"
          >
            {{ formatElapsedSeconds(rec.timerStartedAt, nowMs) }}
          </span>
        </li>
      </ul>

      <div v-else class="mt-1.5 text-2xl font-semibold tracking-tight text-slate-400">
        None
      </div>
    </div>
  </section>
</template>

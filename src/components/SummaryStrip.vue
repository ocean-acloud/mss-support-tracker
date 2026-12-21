<script setup lang="ts">
import { Clock, FileText, Play, Ticket } from 'lucide-vue-next'
import type { SupportRecord } from '../types/report'
import { formatElapsedSeconds } from '../utils/time'

defineProps<{
  totalTimeFormatted: string
  totalRemainderSeconds: number
  recordCount: number
  uniqueTicketCount: number
  activeTimerRecord: SupportRecord | null
  nowMs: number
}>()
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
        <span>Active Timer</span>
        <Play
          :class="[
            'h-4 w-4',
            activeTimerRecord ? 'text-indigo-600' : 'text-slate-400',
          ]"
          aria-hidden="true"
        />
      </div>
      <div
        v-if="activeTimerRecord && activeTimerRecord.timerStartedAt !== null"
        class="mt-1.5 flex items-baseline gap-2"
      >
        <span class="text-2xl font-semibold tracking-tight text-indigo-600 tabular-nums">
          {{ formatElapsedSeconds(activeTimerRecord.timerStartedAt, nowMs) }}
        </span>
        <span class="truncate text-xs font-medium text-slate-500">
          {{ activeTimerRecord.ticketNo || activeTimerRecord.category }}
        </span>
      </div>
      <div v-else class="mt-1.5 text-2xl font-semibold tracking-tight text-slate-400">
        None
      </div>
    </div>
  </section>
</template>

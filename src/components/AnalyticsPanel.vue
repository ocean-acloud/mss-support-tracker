<script setup lang="ts">
import { Tab, TabGroup, TabList } from '@headlessui/vue'
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
  type ChartData,
  type ChartOptions,
} from 'chart.js'
import { computed, ref } from 'vue'
import { Bar, Doughnut } from 'vue-chartjs'
import type { SupportRecord } from '../types/report'
import { formatMinutes } from '../utils/time'

ChartJS.register(ArcElement, BarElement, CategoryScale, LinearScale, Tooltip, Legend)

const props = defineProps<{
  records: SupportRecord[]
}>()

const thirdChartMode = ref<0 | 1>(0) // 0 = Application, 1 = Ticket

const PALETTE = [
  '#4f46e5', // indigo-600
  '#334155', // slate-700
  '#6366f1', // indigo-500
  '#64748b', // slate-500
  '#818cf8', // indigo-400
  '#94a3b8', // slate-400
  '#3730a3', // indigo-800
  '#cbd5e1', // slate-300
]

interface GroupedTotal {
  label: string
  minutes: number
}

function groupMinutesBy(
  records: ReadonlyArray<SupportRecord>,
  selector: (r: SupportRecord) => string,
  fallbackLabel: string,
): GroupedTotal[] {
  const map = new Map<string, number>()
  for (const record of records) {
    const key = selector(record).trim() || fallbackLabel
    const next = (map.get(key) ?? 0) + Math.max(0, Math.round(record.minutes))
    map.set(key, next)
  }
  return Array.from(map.entries())
    .map(([label, minutes]) => ({ label, minutes }))
    .filter((item) => item.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes)
}

const byCategory = computed(() =>
  groupMinutesBy(props.records, (r) => r.category, 'Uncategorized'),
)

const byEngineer = computed(() =>
  groupMinutesBy(props.records, (r) => r.engineer, 'Unassigned'),
)

const byApplication = computed(() =>
  groupMinutesBy(props.records, (r) => r.itemApplication, 'Unspecified App'),
)

const byTicket = computed(() =>
  groupMinutesBy(props.records, (r) => r.ticketNo, 'No Ticket'),
)

const hasTimeData = computed(() =>
  props.records.some((r) => Math.max(0, Math.round(r.minutes)) > 0),
)

const categoryChartData = computed<ChartData<'doughnut'>>(() => ({
  labels: byCategory.value.map((d) => d.label),
  datasets: [
    {
      data: byCategory.value.map((d) => d.minutes),
      backgroundColor: byCategory.value.map((_, i) => PALETTE[i % PALETTE.length]),
      borderColor: '#ffffff',
      borderWidth: 2,
    },
  ],
}))

const categoryChartOptions: ChartOptions<'doughnut'> = {
  responsive: true,
  maintainAspectRatio: false,
  cutout: '62%',
  plugins: {
    legend: {
      position: 'bottom',
      labels: {
        boxWidth: 10,
        boxHeight: 10,
        padding: 14,
        color: '#475569',
        font: { size: 12 },
      },
    },
    tooltip: {
      callbacks: {
        label(ctx) {
          const val = Number(ctx.raw ?? 0)
          return ` ${ctx.label}: ${formatMinutes(val)} (${val} min)`
        },
      },
    },
  },
}

function buildBarData(items: GroupedTotal[]): ChartData<'bar'> {
  return {
    labels: items.map((d) => d.label),
    datasets: [
      {
        label: 'Minutes',
        data: items.map((d) => d.minutes),
        backgroundColor: '#4f46e5',
        borderRadius: 4,
        barThickness: 20,
      },
    ],
  }
}

const engineerChartData = computed<ChartData<'bar'>>(() => buildBarData(byEngineer.value))

const appOrTicketChartData = computed<ChartData<'bar'>>(() =>
  buildBarData(thirdChartMode.value === 0 ? byApplication.value : byTicket.value),
)

const horizontalBarOptions: ChartOptions<'bar'> = {
  indexAxis: 'y',
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      callbacks: {
        label(ctx) {
          const val = Number(ctx.raw ?? 0)
          return ` Time: ${formatMinutes(val)} (${val} min)`
        },
      },
    },
  },
  scales: {
    x: {
      beginAtZero: true,
      grid: { color: '#f1f5f9' },
      ticks: {
        color: '#64748b',
        font: { size: 11 },
        callback(value) {
          return formatMinutes(Number(value))
        },
      },
    },
    y: {
      grid: { display: false },
      ticks: {
        color: '#334155',
        font: { size: 12 },
      },
    },
  },
}
</script>

<template>
  <div v-if="!hasTimeData" class="rounded-lg border border-slate-200 bg-white px-6 py-14 text-center">
    <p class="text-sm font-medium text-slate-900">No logged time to visualize yet</p>
    <p class="mt-1 text-sm text-slate-500">
      Track time with a record timer or enter minutes manually in the Report &amp; Time Log tab.
    </p>
  </div>

  <div v-else class="grid grid-cols-1 gap-4 lg:grid-cols-2">
    <!-- Category Breakdown -->
    <section class="rounded-lg border border-slate-200 bg-white p-5">
      <div class="flex items-center justify-between">
        <div>
          <h2 class="text-sm font-semibold text-slate-900">Time by Category</h2>
          <p class="text-xs text-slate-500">Distribution across support classifications</p>
        </div>
      </div>
      <div class="mt-4 h-72">
        <Doughnut :data="categoryChartData" :options="categoryChartOptions" />
      </div>
    </section>

    <!-- Engineer Breakdown -->
    <section class="rounded-lg border border-slate-200 bg-white p-5">
      <div>
        <h2 class="text-sm font-semibold text-slate-900">Time by Engineer</h2>
        <p class="text-xs text-slate-500">Total hours and minutes per assignee</p>
      </div>
      <div class="mt-4 h-72">
        <Bar :data="engineerChartData" :options="horizontalBarOptions" />
      </div>
    </section>

    <!-- Application or Ticket Breakdown -->
    <section class="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-2">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 class="text-sm font-semibold text-slate-900">
            {{ thirdChartMode === 0 ? 'Time by Item / Application' : 'Time by Ticket' }}
          </h2>
          <p class="text-xs text-slate-500">
            Switch between application systems and individual ticket numbers
          </p>
        </div>

        <TabGroup
          :selected-index="thirdChartMode"
          @change="(idx: number) => (thirdChartMode = idx === 1 ? 1 : 0)"
        >
          <TabList class="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
            <Tab v-slot="{ selected }" as="template">
              <button
                type="button"
                :class="[
                  selected
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900',
                  'inline-flex h-8 min-w-[116px] items-center justify-center rounded px-3 text-xs font-medium focus:outline-none',
                ]"
              >
                By Application
              </button>
            </Tab>
            <Tab v-slot="{ selected }" as="template">
              <button
                type="button"
                :class="[
                  selected
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900',
                  'inline-flex h-8 min-w-[116px] items-center justify-center rounded px-3 text-xs font-medium focus:outline-none',
                ]"
              >
                By Ticket
              </button>
            </Tab>
          </TabList>
        </TabGroup>
      </div>

      <div class="mt-4 h-72">
        <Bar :data="appOrTicketChartData" :options="horizontalBarOptions" />
      </div>
    </section>
  </div>
</template>

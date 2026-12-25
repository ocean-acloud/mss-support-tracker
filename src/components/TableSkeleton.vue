<script setup lang="ts">
withDefaults(
  defineProps<{
    showSummary?: boolean
    rows?: number
    caption?: string
  }>(),
  {
    showSummary: false,
    rows: 6,
    caption: '',
  },
)
</script>

<template>
  <div class="space-y-4" role="status" aria-live="polite">
    <p v-if="caption" class="text-xs font-medium text-slate-500">
      {{ caption }}
    </p>

    <div v-if="showSummary" class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div
        v-for="card in 4"
        :key="`summary-skeleton-${card}`"
        class="animate-pulse rounded-lg border border-slate-200 bg-white p-4"
      >
        <div class="h-3 w-24 rounded bg-slate-200" />
        <div class="mt-3 h-7 w-20 rounded bg-slate-200" />
      </div>
    </div>

    <div class="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div class="flex animate-pulse items-center gap-4 border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div class="h-3 w-20 rounded bg-slate-200" />
        <div class="h-3 w-20 rounded bg-slate-200" />
        <div class="hidden h-3 w-24 rounded bg-slate-200 sm:block" />
        <div class="h-3 flex-1 rounded bg-slate-200" />
        <div class="h-3 w-16 rounded bg-slate-200" />
      </div>

      <div class="divide-y divide-slate-100">
        <div
          v-for="row in rows"
          :key="`row-skeleton-${row}`"
          class="flex animate-pulse items-center gap-4 px-4 py-3.5"
        >
          <div class="h-3.5 w-20 shrink-0 rounded bg-slate-200" />
          <div class="h-3.5 w-20 shrink-0 rounded bg-slate-100" />
          <div class="hidden h-5 w-24 shrink-0 rounded bg-slate-100 sm:block" />
          <div class="h-3.5 flex-1 rounded bg-slate-100" />
          <div class="h-3.5 w-14 shrink-0 rounded bg-slate-200" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-vue-next'
import type { ToastMessage } from '../types/report'

defineProps<{
  toasts: ToastMessage[]
}>()

const emit = defineEmits<{
  dismiss: [id: string]
}>()
</script>

<template>
  <div
    aria-live="polite"
    class="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
  >
    <div
      v-for="toast in toasts"
      :key="toast.id"
      class="pointer-events-auto flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3.5 shadow-md"
    >
      <CheckCircle2
        v-if="toast.type === 'success'"
        class="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"
        aria-hidden="true"
      />
      <AlertCircle
        v-else-if="toast.type === 'error' || toast.type === 'warning'"
        :class="[
          'mt-0.5 h-4 w-4 shrink-0',
          toast.type === 'error' ? 'text-rose-600' : 'text-amber-600',
        ]"
        aria-hidden="true"
      />
      <Info
        v-else
        class="mt-0.5 h-4 w-4 shrink-0 text-indigo-600"
        aria-hidden="true"
      />

      <div class="min-w-0 flex-1">
        <p class="text-sm font-medium text-slate-900">{{ toast.title }}</p>
        <p v-if="toast.detail" class="mt-0.5 text-xs text-slate-600">{{ toast.detail }}</p>
      </div>

      <button
        type="button"
        class="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
        aria-label="Dismiss notification"
        @click="emit('dismiss', toast.id)"
      >
        <X class="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

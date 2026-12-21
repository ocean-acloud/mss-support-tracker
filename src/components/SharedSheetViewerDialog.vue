<script setup lang="ts">
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  TransitionChild,
  TransitionRoot,
} from '@headlessui/vue'
import { Download, ExternalLink, FileSpreadsheet, Lock, X } from 'lucide-vue-next'
import { ref, watch } from 'vue'
import { REPORT_COLUMNS, type ReportDocument, type SupportRecord } from '../types/report'
import { formatMinutes } from '../utils/time'

const props = defineProps<{
  open: boolean
  activeReport: ReportDocument
  totalTimeFormatted: string
  effectiveSheetViewUrl: string
  defaultSheetViewUrl: string
  isSharedMode: boolean
  jiraSiteUrl?: string
}>()

const emit = defineEmits<{
  close: []
  exportExcel: []
  saveSheetViewUrl: [url: string]
}>()

const urlInput = ref('')

watch(
  () => [props.open, props.activeReport.sheetViewUrl] as const,
  ([isOpen, nextUrl]) => {
    if (!isOpen) return
    urlInput.value = nextUrl ?? ''
  },
  { immediate: true },
)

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

function handleSaveLink() {
  emit('saveSheetViewUrl', urlInput.value.trim())
}
</script>

<template>
  <TransitionRoot :show="open" as="template">
    <Dialog as="div" class="relative z-40" @close="emit('close')">
      <TransitionChild
        as="template"
        enter="ease-out duration-150"
        enter-from="opacity-0"
        enter-to="opacity-100"
        leave="ease-in duration-100"
        leave-from="opacity-100"
        leave-to="opacity-0"
      >
        <div class="fixed inset-0 bg-slate-900/45" />
      </TransitionChild>

      <div class="fixed inset-0 overflow-y-auto p-3 sm:p-6">
        <div class="flex min-h-full items-center justify-center">
          <TransitionChild
            as="template"
            enter="ease-out duration-150"
            enter-from="opacity-0 scale-95"
            enter-to="opacity-100 scale-100"
            leave="ease-in duration-100"
            leave-from="opacity-100 scale-100"
            leave-to="opacity-0 scale-95"
          >
            <DialogPanel class="flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-2xl">
              <!-- Header -->
              <div class="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/80 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div class="flex items-start gap-2.5">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-white">
                    <FileSpreadsheet class="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div>
                    <div class="flex flex-wrap items-center gap-2">
                      <DialogTitle class="text-base font-semibold text-slate-900">
                        Shared Excel Sheet
                      </DialogTitle>
                      <span class="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        <Lock class="h-3 w-3 text-slate-500" aria-hidden="true" />
                        <span>View-Only</span>
                      </span>
                    </div>
                    <p class="mt-0.5 text-xs text-slate-500">
                      {{ activeReport.clientName || 'Untitled Client' }} &middot; {{ activeReport.reportPeriod }} &middot; {{ activeReport.records.length }} row{{ activeReport.records.length === 1 ? '' : 's' }}
                    </p>
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                  <a
                    v-if="effectiveSheetViewUrl"
                    :href="effectiveSheetViewUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white transition hover:bg-indigo-700"
                  >
                    <ExternalLink class="h-4 w-4" aria-hidden="true" />
                    <span>Open in OneDrive</span>
                  </a>

                  <button
                    type="button"
                    class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                    @click="emit('exportExcel')"
                  >
                    <Download class="h-4 w-4 text-slate-500" aria-hidden="true" />
                    <span>Download Protected .xlsx</span>
                  </button>

                  <button
                    type="button"
                    aria-label="Close shared sheet viewer"
                    class="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 transition hover:bg-slate-50"
                    @click="emit('close')"
                  >
                    <X class="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <!-- Read-Only Spreadsheet Grid -->
              <div class="flex-1 overflow-auto bg-white">
                <table class="w-max min-w-full border-collapse text-left text-xs">
                  <thead class="sticky top-0 z-10 bg-slate-100">
                    <tr>
                      <th
                        v-for="col in REPORT_COLUMNS"
                        :key="col"
                        scope="col"
                        class="whitespace-nowrap border-b border-r border-slate-200 px-3 py-2 font-semibold text-slate-700 last:border-r-0"
                      >
                        {{ col }}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-if="activeReport.records.length === 0">
                      <td
                        :colspan="REPORT_COLUMNS.length"
                        class="px-6 py-12 text-center text-sm text-slate-500"
                      >
                        No rows in this report yet.
                      </td>
                    </tr>
                    <tr
                      v-for="(record, idx) in activeReport.records"
                      :key="record.id"
                      class="odd:bg-white even:bg-slate-50/40"
                    >
                      <td class="whitespace-nowrap border-b border-r border-slate-200 px-3 py-2 text-center text-slate-600 tabular-nums">
                        {{ idx + 1 }}
                      </td>
                      <td class="whitespace-nowrap border-b border-r border-slate-200 px-3 py-2 text-slate-800">
                        {{ record.serviceType || '' }}
                      </td>
                      <td class="whitespace-nowrap border-b border-r border-slate-200 px-3 py-2 text-slate-800">
                        {{ record.category }}
                      </td>
                      <td class="whitespace-nowrap border-b border-r border-slate-200 px-3 py-2 text-slate-700">
                        {{ record.subCategory || '' }}
                      </td>
                      <td class="whitespace-nowrap border-b border-r border-slate-200 px-3 py-2 text-slate-900">
                        {{ record.taskDescription }}
                      </td>
                      <td class="whitespace-nowrap border-b border-r border-slate-200 px-3 py-2 text-slate-800">
                        {{ record.itemApplication }}
                      </td>
                      <td class="whitespace-nowrap border-b border-r border-slate-200 px-3 py-2 text-slate-800">
                        {{ record.engineer }}
                      </td>
                      <td class="whitespace-nowrap border-b border-r border-slate-200 px-3 py-2 text-right font-semibold text-slate-900 tabular-nums">
                        {{ formatMinutes(record.minutes) }}
                      </td>
                      <td class="whitespace-nowrap border-b border-slate-200 px-3 py-2 font-mono text-slate-700">
                        <a
                          v-if="record.ticketNo && resolveTicketLink(record)"
                          :href="resolveTicketLink(record)"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                        >
                          <span>{{ record.ticketNo }}</span>
                          <ExternalLink class="h-3 w-3" aria-hidden="true" />
                        </a>
                        <span v-else>{{ record.ticketNo }}</span>
                      </td>
                    </tr>
                  </tbody>
                  <tfoot v-if="activeReport.records.length > 0" class="sticky bottom-0 bg-slate-100">
                    <tr>
                      <td colspan="6" class="border-r border-t border-slate-300 px-3 py-2" />
                      <td class="border-r border-t border-slate-300 px-3 py-2 font-semibold text-slate-900">
                        Total
                      </td>
                      <td class="border-r border-t border-slate-300 px-3 py-2 text-right font-bold text-slate-900 tabular-nums">
                        {{ totalTimeFormatted }}
                      </td>
                      <td class="border-t border-slate-300 px-3 py-2" />
                    </tr>
                  </tfoot>
                </table>
              </div>

              <!-- Owner-only OneDrive View-Only URL setup -->
              <div
                v-if="!isSharedMode"
                class="border-t border-slate-200 bg-slate-50 px-5 py-3"
              >
                <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <label for="sheet-view-url-input" class="shrink-0 text-xs font-medium text-slate-700">
                    OneDrive View-Only Link:
                  </label>
                  <input
                    id="sheet-view-url-input"
                    v-model="urlInput"
                    type="url"
                    autocomplete="off"
                    :placeholder="defaultSheetViewUrl ? `Default: ${defaultSheetViewUrl}` : 'Paste OneDrive Can-view URL (https://...)'"
                    class="h-9 min-w-[200px] flex-1 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                  <button
                    type="button"
                    class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    @click="handleSaveLink"
                  >
                    Save Link
                  </button>
                </div>
                <p class="mt-1.5 text-[11px] text-slate-500">
                  Tip: Share the file or <code class="font-mono">/MSS-Reports</code> folder in OneDrive as <strong>Can view</strong> and paste its link here so all users can click <strong>Open in OneDrive</strong> directly.
                </p>
              </div>
            </DialogPanel>
          </TransitionChild>
        </div>
      </div>
    </Dialog>
  </TransitionRoot>
</template>

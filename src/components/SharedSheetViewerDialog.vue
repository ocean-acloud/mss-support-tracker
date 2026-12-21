<script setup lang="ts">
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  TransitionChild,
  TransitionRoot,
} from '@headlessui/vue'
import { ExternalLink, FileSpreadsheet, X } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { ReportDocument } from '../types/report'

const props = defineProps<{
  open: boolean
  activeReport: ReportDocument
  defaultSheetViewUrl: string
  folderPath?: string
}>()

const emit = defineEmits<{
  close: []
  saveLinks: [payload: { defaultUrl: string; reportUrl: string; openAfter: boolean }]
}>()

const defaultUrlInput = ref('')
const reportUrlInput = ref('')

watch(
  () => [props.open, props.defaultSheetViewUrl, props.activeReport.sheetViewUrl] as const,
  ([isOpen, nextDefault, nextReport]) => {
    if (!isOpen) return
    defaultUrlInput.value = nextDefault ?? ''
    reportUrlInput.value = nextReport ?? ''
  },
  { immediate: true },
)

const resolvedPreviewUrl = computed(() => {
  const report = reportUrlInput.value.trim()
  if (/^https:\/\/.+/i.test(report)) return report
  const def = defaultUrlInput.value.trim()
  if (/^https:\/\/.+/i.test(def)) return def
  return ''
})

function handleSave(openAfter: boolean) {
  emit('saveLinks', {
    defaultUrl: defaultUrlInput.value.trim(),
    reportUrl: reportUrlInput.value.trim(),
    openAfter,
  })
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

      <div class="fixed inset-0 overflow-y-auto p-4">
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
            <DialogPanel class="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
              <div class="flex items-start justify-between gap-3">
                <div class="flex items-start gap-2.5">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-white">
                    <FileSpreadsheet class="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div>
                    <DialogTitle class="text-base font-semibold text-slate-900">
                      OneDrive View-Only Sheet Link
                    </DialogTitle>
                    <p class="mt-0.5 text-xs text-slate-500">
                      Power Automate pushes protected <code class="font-mono">.xlsx</code> files to
                      <code class="font-mono">{{ folderPath || '/MSS-Reports' }}</code>.
                      Paste your OneDrive <strong>Can view</strong> link so <strong>View Sheet</strong> opens the live sheet directly for you and shared users.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close OneDrive sheet link dialog"
                  class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 transition hover:bg-slate-50"
                  @click="emit('close')"
                >
                  <X class="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div class="mt-5 space-y-4">
                <div>
                  <label for="default-sheet-view-url" class="block text-xs font-medium text-slate-700">
                    Default OneDrive Folder Link (All Reports)
                  </label>
                  <input
                    id="default-sheet-view-url"
                    v-model="defaultUrlInput"
                    type="url"
                    autocomplete="off"
                    placeholder="https://... (Can-view link to /MSS-Reports folder)"
                    class="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                  <p class="mt-1 text-[11px] text-slate-500">
                    Set once to cover every report automatically.
                  </p>
                </div>

                <div>
                  <label for="report-sheet-view-url" class="block text-xs font-medium text-slate-700">
                    This Report's Direct .xlsx Link (Optional Override)
                  </label>
                  <input
                    id="report-sheet-view-url"
                    v-model="reportUrlInput"
                    type="url"
                    autocomplete="off"
                    :placeholder="`https://... (Excel Online Can-view link for ${activeReport.clientName || 'this report'})`"
                    class="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                  <p class="mt-1 text-[11px] text-slate-500">
                    Overrides the folder link for {{ activeReport.clientName || 'this report' }} only.
                  </p>
                </div>
              </div>

              <div class="mt-6 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                  @click="emit('close')"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                  @click="handleSave(false)"
                >
                  Save
                </button>
                <button
                  type="button"
                  :disabled="!resolvedPreviewUrl"
                  class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                  @click="handleSave(true)"
                >
                  <ExternalLink class="h-4 w-4" aria-hidden="true" />
                  <span>Save &amp; Open in OneDrive</span>
                </button>
              </div>
            </DialogPanel>
          </TransitionChild>
        </div>
      </div>
    </Dialog>
  </TransitionRoot>
</template>

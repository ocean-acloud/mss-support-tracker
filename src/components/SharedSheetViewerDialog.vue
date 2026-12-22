<script setup lang="ts">
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  TransitionChild,
  TransitionRoot,
} from '@headlessui/vue'
import { Check, Copy, ExternalLink, FileSpreadsheet, X } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { ReportDocument } from '../types/report'

const props = defineProps<{
  open: boolean
  activeReport: ReportDocument
  deleteCallbackUrl?: string
  folderPath?: string
}>()

const emit = defineEmits<{
  close: []
  saveLink: [payload: { reportUrl: string; openAfter: boolean }]
}>()

const reportUrlInput = ref('')
const copiedKey = ref<string | null>(null)

watch(
  () => [props.open, props.activeReport.sheetViewUrl] as const,
  ([isOpen, nextReport]) => {
    if (!isOpen) return
    reportUrlInput.value = nextReport ?? ''
    copiedKey.value = null
  },
  { immediate: true },
)

const isFolderInput = computed(() => /\/:f:\//i.test(reportUrlInput.value))

const resolvedPreviewUrl = computed(() => {
  const report = reportUrlInput.value.trim()
  if (/^https:\/\/.+/i.test(report) && !/\/:f:\//i.test(report)) return report
  return ''
})

const upsertCallbackExpr =
  "concat(triggerBody()?['callbackUrl'], '&webUrl=', encodeUriComponent(outputs('Create_share_link')?['body/WebUrl']))"

const deleteCallbackExpr = computed(() => {
  const base = props.deleteCallbackUrl || 'https://<your-app>/api/share/onedrive-callback?event=fileDeleted&sig=<sig>'
  return `concat('${base}&fileName=', encodeUriComponent(triggerOutputs()?['body/{FilenameWithExtension}']))`
})

async function copyText(key: string, text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copiedKey.value = key
    window.setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null
    }, 1800)
  } catch {
    // Clipboard unavailable
  }
}

function handleSave(openAfter: boolean) {
  emit('saveLink', {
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
            <DialogPanel class="w-full max-w-xl rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
              <div class="flex items-start justify-between gap-3">
                <div class="flex items-start gap-2.5">
                  <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-white">
                    <FileSpreadsheet class="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div>
                    <DialogTitle class="text-base font-semibold text-slate-900">
                      Direct Excel Sheet Link (View-Only)
                    </DialogTitle>
                    <p class="mt-0.5 text-xs text-slate-500">
                      Each report links strictly to its own <code class="font-mono">.xlsx</code> file inside
                      <code class="font-mono">{{ folderPath || '/MSS-Reports' }}</code> — never a folder.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close Excel sheet link dialog"
                  class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 transition hover:bg-slate-50"
                  @click="emit('close')"
                >
                  <X class="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div class="mt-5 space-y-4">
                <div>
                  <div class="flex items-center justify-between gap-2">
                    <label for="report-sheet-view-url" class="block text-xs font-medium text-slate-700">
                      Direct .xlsx Sheet Link for {{ activeReport.clientName || 'this report' }}
                    </label>
                    <span
                      v-if="activeReport.sheetViewUrl && !/\/:f:\//i.test(activeReport.sheetViewUrl)"
                      class="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800"
                    >
                      Linked to .xlsx
                    </span>
                  </div>
                  <input
                    id="report-sheet-view-url"
                    v-model="reportUrlInput"
                    type="url"
                    autocomplete="off"
                    placeholder="https://.../:x:/... (Excel Online Can-view link, auto-filled by Power Automate)"
                    class="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                  <p v-if="isFolderInput" class="mt-1 text-[11px] font-medium text-amber-700">
                    Folder link detected (:f:). Paste the Excel file Can-view link (:x:) instead.
                  </p>
                  <p v-else class="mt-1 text-[11px] text-slate-500">
                    Auto-populated whenever Power Automate creates or updates the file, or paste a manual Excel Online Can-view link to override.
                  </p>
                </div>

                <!-- Automated 2-Way OneDrive & Sheet Link Setup (Non-Premium) -->
                <div class="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <p class="font-semibold text-slate-800">
                    Automated 2-Way OneDrive &amp; Sheet Link Setup (Non-Premium)
                  </p>

                  <div class="space-y-1">
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-medium text-slate-700">
                        1. Main Teams Webhook Flow (auto-link + delete in OneDrive)
                      </span>
                      <button
                        type="button"
                        class="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        @click="copyText('upsert', upsertCallbackExpr)"
                      >
                        <Check v-if="copiedKey === 'upsert'" class="h-3 w-3 text-emerald-600" aria-hidden="true" />
                        <Copy v-else class="h-3 w-3 text-slate-500" aria-hidden="true" />
                        <span>{{ copiedKey === 'upsert' ? 'Copied' : 'Copy' }}</span>
                      </button>
                    </div>
                    <p class="text-[11px] text-slate-600">
                      Add Condition <code class="font-mono">triggerBody()?['action']</code> equals <code class="font-mono">delete</code> &rarr; OneDrive <strong>Delete file</strong>. Otherwise: <strong>Create file</strong> &rarr; <strong>Create share link</strong> (View) &rarr; <strong>Upload file from URL</strong> with Source URL:
                    </p>
                    <code class="block overflow-x-auto rounded border border-slate-200 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-700">{{ upsertCallbackExpr }}</code>
                  </div>

                  <div class="space-y-1 border-t border-slate-200 pt-2.5">
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-medium text-slate-700">
                        2. OneDrive File-Deleted Flow (auto-remove report in app)
                      </span>
                      <button
                        type="button"
                        class="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        @click="copyText('delete', deleteCallbackExpr)"
                      >
                        <Check v-if="copiedKey === 'delete'" class="h-3 w-3 text-emerald-600" aria-hidden="true" />
                        <Copy v-else class="h-3 w-3 text-slate-500" aria-hidden="true" />
                        <span>{{ copiedKey === 'delete' ? 'Copied' : 'Copy' }}</span>
                      </button>
                    </div>
                    <p class="text-[11px] text-slate-600">
                      Trigger: SharePoint <strong>When a file is deleted</strong> on <code class="font-mono">{{ folderPath || '/MSS-Reports' }}</code> &rarr; OneDrive <strong>Upload file from URL</strong> (temp path <code class="font-mono">/MSS-Reports/.mss-sync.json</code>, Overwrite: Yes) with Source URL:
                    </p>
                    <code class="block overflow-x-auto rounded border border-slate-200 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-700">{{ deleteCallbackExpr }}</code>
                  </div>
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
                  :disabled="isFolderInput"
                  class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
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
                  <span>Save &amp; Open Sheet</span>
                </button>
              </div>
            </DialogPanel>
          </TransitionChild>
        </div>
      </div>
    </Dialog>
  </TransitionRoot>
</template>

<script setup lang="ts">
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  TransitionChild,
  TransitionRoot,
} from '@headlessui/vue'
import { Check, Copy, ExternalLink, KeyRound, Link2, RefreshCw, Trash2 } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { ShareManageStatus } from '../services/shareService'
import type { ReportDocument } from '../types/report'

const props = defineProps<{
  open: boolean
  activeReport: ReportDocument
  shareStatus: ShareManageStatus | null
  isBusy: boolean
  defaultFolderPath: string
  defaultSheetViewUrl?: string
  effectiveSheetViewUrl?: string
}>()

const emit = defineEmits<{
  close: []
  generate: [passcode: string]
  regenerate: [passcode?: string]
  setPasscode: [passcode: string]
  revoke: []
  saveSheetViewUrl: [url: string]
  saveDefaultSheetViewUrl: [url: string]
}>()

const copied = ref(false)
const passcodeInput = ref('')
const defaultSheetUrlInput = ref('')
const sheetUrlInput = ref('')

watch(
  () => [props.open, props.defaultSheetViewUrl, props.activeReport.sheetViewUrl] as const,
  ([isOpen, nextDefault, nextReport]) => {
    if (!isOpen) return
    copied.value = false
    passcodeInput.value = ''
    defaultSheetUrlInput.value = nextDefault ?? ''
    sheetUrlInput.value = nextReport ?? ''
  },
  { immediate: true },
)

const shareUrl = computed(() => {
  if (!props.shareStatus?.active || !props.shareStatus.token) return ''
  const hashPart = `#share=${encodeURIComponent(props.shareStatus.token)}`
  if (typeof window === 'undefined') return `/${hashPart}`
  const url = new URL(window.location.href)
  url.search = ''
  url.hash = hashPart
  return url.toString()
})

async function copyLink() {
  if (!shareUrl.value) return
  try {
    await navigator.clipboard.writeText(shareUrl.value)
    copied.value = true
    window.setTimeout(() => {
      copied.value = false
    }, 2000)
  } catch {
    // Clipboard unavailable
  }
}

function handleGenerate() {
  emit('generate', passcodeInput.value.trim())
  passcodeInput.value = ''
}

function handleUpdatePasscode() {
  emit('setPasscode', passcodeInput.value.trim())
  passcodeInput.value = ''
}

function handleClearPasscode() {
  emit('setPasscode', '')
  passcodeInput.value = ''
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
        <div class="fixed inset-0 bg-slate-900/40" />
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
              <DialogTitle class="text-base font-semibold text-slate-900">
                Share Report &amp; Auto-Sync Link
              </DialogTitle>
              <p class="mt-1 text-xs text-slate-500">
                Anyone opening this hash-protected link can edit records directly in this app for
                <span class="font-medium text-slate-700">{{ activeReport.clientName || 'this report' }}</span>.
                Changes sync back here and automatically trigger your hidden server-side Teams Webhook flow.
              </p>

              <!-- Share Status & URL -->
              <div class="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <Link2 class="h-4 w-4 text-indigo-600" aria-hidden="true" />
                    <span>
                      {{ shareStatus?.active ? 'Active Share Link' : 'Not Shared Yet' }}
                    </span>
                  </div>
                  <div v-if="shareStatus?.active" class="flex items-center gap-1.5">
                    <span
                      :class="[
                        'rounded px-2 py-0.5 text-[11px] font-medium',
                        shareStatus.hasPasscode
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-slate-200 text-slate-700',
                      ]"
                    >
                      {{ shareStatus.hasPasscode ? 'Passcode Protected' : 'No Passcode' }}
                    </span>
                    <span class="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                      v{{ shareStatus.version }}
                    </span>
                  </div>
                </div>

                <div v-if="shareStatus?.active && shareUrl" class="mt-3 space-y-3">
                  <div class="flex items-center gap-2">
                    <input
                      type="text"
                      readonly
                      :value="shareUrl"
                      aria-label="Share link URL"
                      class="block h-9 flex-1 rounded-md border border-slate-300 bg-white px-3 font-mono text-xs text-slate-700 focus:outline-none"
                      @focus="($event.target as HTMLInputElement).select()"
                    />
                    <button
                      type="button"
                      class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      @click="copyLink"
                    >
                      <Check v-if="copied" class="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <Copy v-else class="h-4 w-4 text-slate-500" aria-hidden="true" />
                      <span>{{ copied ? 'Copied' : 'Copy' }}</span>
                    </button>
                  </div>

                  <!-- Passcode / PIN control for active link -->
                  <div class="rounded border border-slate-200 bg-white p-2.5">
                    <label for="share-passcode-active" class="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                      <KeyRound class="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      <span>{{ shareStatus.hasPasscode ? 'Change or Remove Passcode / PIN' : 'Set Passcode / PIN (Recommended)' }}</span>
                    </label>
                    <div class="mt-1.5 flex flex-wrap gap-2">
                      <input
                        id="share-passcode-active"
                        v-model="passcodeInput"
                        type="password"
                        autocomplete="new-password"
                        placeholder="Enter new passcode / PIN..."
                        class="h-9 min-w-[160px] flex-1 rounded-md border border-slate-300 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                      <button
                        type="button"
                        :disabled="!passcodeInput.trim() || isBusy"
                        class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
                        @click="handleUpdatePasscode"
                      >
                        Set PIN
                      </button>
                      <button
                        v-if="shareStatus.hasPasscode"
                        type="button"
                        :disabled="isBusy"
                        class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                        @click="handleClearPasscode"
                      >
                        Remove PIN
                      </button>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-2">
                    <a
                      :href="shareUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ExternalLink class="h-4 w-4 text-slate-500" aria-hidden="true" />
                      <span>Open Shared Link</span>
                    </a>

                    <button
                      type="button"
                      :disabled="isBusy"
                      class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      @click="emit('regenerate', passcodeInput.trim() || undefined)"
                    >
                      <RefreshCw :class="['h-4 w-4 text-slate-500', isBusy ? 'animate-spin' : '']" aria-hidden="true" />
                      <span>Regenerate</span>
                    </button>

                    <button
                      type="button"
                      :disabled="isBusy"
                      class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-white px-3.5 text-sm font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      @click="emit('revoke')"
                    >
                      <Trash2 class="h-4 w-4" aria-hidden="true" />
                      <span>Revoke</span>
                    </button>
                  </div>
                </div>

                <div v-else class="mt-3 space-y-2.5">
                  <div>
                    <label for="share-passcode-new" class="block text-xs font-medium text-slate-700">
                      Passcode / PIN (optional, recommended)
                    </label>
                    <input
                      id="share-passcode-new"
                      v-model="passcodeInput"
                      type="password"
                      autocomplete="new-password"
                      placeholder="Enter passcode for shared users..."
                      class="mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                  <button
                    type="button"
                    :disabled="isBusy"
                    class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    @click="handleGenerate"
                  >
                    <Link2 class="h-4 w-4" aria-hidden="true" />
                    <span>Generate Share Link</span>
                  </button>
                </div>
              </div>

              <!-- OneDrive Auto-Sync (Server Environment) -->
              <div class="mt-4 space-y-3 border-t border-slate-200 pt-4">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    OneDrive Auto-Sync (Server Environment)
                  </span>
                  <span
                    :class="[
                      'rounded px-2 py-0.5 text-[11px] font-medium',
                      shareStatus?.webhookConfigured
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800',
                    ]"
                  >
                    {{ shareStatus?.webhookConfigured ? 'Active (Hidden on Server)' : 'Not Configured' }}
                  </span>
                </div>

                <p class="text-xs text-slate-500">
                  <template v-if="shareStatus?.webhookConfigured">
                    Configured on the server via <code class="font-mono text-slate-700">TEAMS_WEBHOOK_URL</code>. End users never see this URL, and every shared edit updates the Excel file in OneDrive automatically.
                  </template>
                  <template v-else>
                    Set <code class="font-mono text-slate-700">TEAMS_WEBHOOK_URL</code> in <code class="font-mono text-slate-700">.env.local</code> (local) or Vercel Project Environment Variables (production) to auto-update OneDrive on shared edits.
                  </template>
                </p>

                <div class="space-y-2.5 rounded border border-slate-200 bg-slate-50 p-2.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-medium text-slate-700">
                      OneDrive View-Only Sheet Links
                    </span>
                    <a
                      v-if="effectiveSheetViewUrl"
                      :href="effectiveSheetViewUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex h-7 items-center gap-1 rounded border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <ExternalLink class="h-3 w-3 text-slate-500" aria-hidden="true" />
                      <span>Open Sheet</span>
                    </a>
                  </div>

                  <div>
                    <label for="share-default-sheet-view-url" class="block text-[11px] font-medium text-slate-600">
                      Default OneDrive Folder Link (All Reports)
                    </label>
                    <div class="mt-1 flex gap-2">
                      <input
                        id="share-default-sheet-view-url"
                        v-model="defaultSheetUrlInput"
                        type="url"
                        autocomplete="off"
                        placeholder="Paste OneDrive Can-view folder URL (https://...)"
                        class="h-9 flex-1 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                      <button
                        type="button"
                        class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                        @click="emit('saveDefaultSheetViewUrl', defaultSheetUrlInput.trim())"
                      >
                        Save
                      </button>
                    </div>
                  </div>

                  <div>
                    <label for="share-sheet-view-url" class="block text-[11px] font-medium text-slate-600">
                      This Report's Direct .xlsx Link (Optional Override)
                    </label>
                    <div class="mt-1 flex gap-2">
                      <input
                        id="share-sheet-view-url"
                        v-model="sheetUrlInput"
                        type="url"
                        autocomplete="off"
                        :placeholder="defaultSheetViewUrl ? `Default: ${defaultSheetViewUrl}` : 'Paste Excel Online Can-view URL (https://...)'"
                        class="h-9 flex-1 rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                      <button
                        type="button"
                        class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                        @click="emit('saveSheetViewUrl', sheetUrlInput.trim())"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                </div>

                <p class="text-xs text-slate-500">
                  Tip: In OneDrive, share your <code class="font-mono text-slate-700">{{ defaultFolderPath || '/MSS-Reports' }}</code> folder as <strong>View-Only</strong> so everyone reads the live Excel sheet while all edits happen safely through this app.
                </p>
              </div>

              <div class="mt-5 flex justify-end">
                <button
                  type="button"
                  class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  @click="emit('close')"
                >
                  Close
                </button>
              </div>
            </DialogPanel>
          </TransitionChild>
        </div>
      </div>
    </Dialog>
  </TransitionRoot>
</template>

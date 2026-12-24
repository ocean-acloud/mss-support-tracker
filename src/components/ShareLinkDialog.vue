<script setup lang="ts">
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  TransitionChild,
  TransitionRoot,
} from '@headlessui/vue'
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  RefreshCw,
  Shuffle,
  Trash2,
} from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import type { ShareManageStatus } from '../services/shareService'
import type { ReportDocument } from '../types/report'

const props = defineProps<{
  open: boolean
  activeReport: ReportDocument
  shareStatus: ShareManageStatus | null
  isBusy: boolean
  defaultFolderPath: string
}>()

const emit = defineEmits<{
  close: []
  generate: [passcode: string]
  regenerate: [passcode?: string]
  setPasscode: [passcode: string]
  revoke: []
  generateView: [passcode: string]
  regenerateView: [passcode?: string]
  setViewPasscode: [passcode: string]
  revokeView: []
}>()

const PASSCODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

function generateRandomPasscode(): string {
  const bytes = new Uint8Array(12)
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  let raw = ''
  for (let i = 0; i < bytes.length; i++) {
    raw += PASSCODE_ALPHABET[bytes[i] % PASSCODE_ALPHABET.length]
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`
}

type CopiedKey = 'share' | 'view' | 'editPass' | 'viewPass'

const copiedKey = ref<CopiedKey | null>(null)
const passcodeInput = ref('')
const viewPasscodeInput = ref('')
const showPasscode = ref(true)
const showViewPasscode = ref(true)

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    copiedKey.value = null
    showPasscode.value = true
    showViewPasscode.value = true
    passcodeInput.value = props.shareStatus?.active ? '' : generateRandomPasscode()
    viewPasscodeInput.value = props.shareStatus?.viewActive ? '' : generateRandomPasscode()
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

const viewShareUrl = computed(() => {
  if (!props.shareStatus?.viewActive || !props.shareStatus.viewToken) return ''
  const hashPart = `#share=${encodeURIComponent(props.shareStatus.viewToken)}`
  if (typeof window === 'undefined') return `/${hashPart}`
  const url = new URL(window.location.href)
  url.search = ''
  url.hash = hashPart
  return url.toString()
})

async function copyText(value: string, key: CopiedKey) {
  if (!value) return
  try {
    await navigator.clipboard.writeText(value)
    copiedKey.value = key
    window.setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null
    }, 2000)
  } catch {
    // Clipboard unavailable
  }
}

function handleFillRandomEditPassword() {
  passcodeInput.value = generateRandomPasscode()
  showPasscode.value = true
}

function handleFillRandomViewPassword() {
  viewPasscodeInput.value = generateRandomPasscode()
  showViewPasscode.value = true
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

function handleGenerateView() {
  emit('generateView', viewPasscodeInput.value.trim())
  viewPasscodeInput.value = ''
}

function handleUpdateViewPasscode() {
  emit('setViewPasscode', viewPasscodeInput.value.trim())
  viewPasscodeInput.value = ''
}

function handleClearViewPasscode() {
  emit('setViewPasscode', '')
  viewPasscodeInput.value = ''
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
                Share Report &amp; Auto-Sync Links
              </DialogTitle>
              <p class="mt-1 text-xs text-slate-500">
                Create an editable link or a separate view-only link for
                <span class="font-medium text-slate-700">{{ activeReport.clientName || 'this report' }}</span>.
                Random passwords are generated automatically — copy and share them separately with recipients.
              </p>

              <!-- Edit Share Link -->
              <div class="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <Link2 class="h-4 w-4 text-indigo-600" aria-hidden="true" />
                    <span>
                      {{ shareStatus?.active ? 'Active Edit Link' : 'Edit Share Link (Not Shared Yet)' }}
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
                      aria-label="Edit share link URL"
                      class="block h-9 flex-1 rounded-md border border-slate-300 bg-white px-3 font-mono text-xs text-slate-700 focus:outline-none"
                      @focus="($event.target as HTMLInputElement).select()"
                    />
                    <button
                      type="button"
                      class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      @click="copyText(shareUrl, 'share')"
                    >
                      <Check v-if="copiedKey === 'share'" class="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <Copy v-else class="h-4 w-4 text-slate-500" aria-hidden="true" />
                      <span>{{ copiedKey === 'share' ? 'Copied' : 'Copy' }}</span>
                    </button>
                  </div>

                  <!-- Passcode / Password control for active edit link -->
                  <div class="rounded border border-slate-200 bg-white p-2.5">
                    <label for="share-passcode-active" class="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                      <KeyRound class="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      <span>{{ shareStatus.hasPasscode ? 'Change or Remove Password' : 'Set Password (Recommended)' }}</span>
                    </label>
                    <div class="mt-1.5 flex items-center gap-1.5">
                      <input
                        id="share-passcode-active"
                        v-model="passcodeInput"
                        :type="showPasscode ? 'text' : 'password'"
                        autocomplete="new-password"
                        placeholder="Click Generate or type password..."
                        class="h-9 min-w-0 flex-1 rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                      <button
                        type="button"
                        title="Generate random password"
                        aria-label="Generate random edit password"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                        @click="handleFillRandomEditPassword"
                      >
                        <Shuffle class="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        :title="showPasscode ? 'Hide password' : 'Show password'"
                        aria-label="Toggle edit password visibility"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                        @click="showPasscode = !showPasscode"
                      >
                        <EyeOff v-if="showPasscode" class="h-4 w-4" aria-hidden="true" />
                        <Eye v-else class="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        :disabled="!passcodeInput.trim()"
                        title="Copy password"
                        aria-label="Copy edit password"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                        @click="copyText(passcodeInput.trim(), 'editPass')"
                      >
                        <Check v-if="copiedKey === 'editPass'" class="h-4 w-4 text-emerald-600" aria-hidden="true" />
                        <Copy v-else class="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <div class="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        :disabled="!passcodeInput.trim() || isBusy"
                        class="inline-flex h-8 items-center justify-center rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
                        @click="handleUpdatePasscode"
                      >
                        Set Password
                      </button>
                      <button
                        v-if="shareStatus.hasPasscode"
                        type="button"
                        :disabled="isBusy"
                        class="inline-flex h-8 items-center justify-center rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                        @click="handleClearPasscode"
                      >
                        Remove Password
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
                      <span>Open Edit Link</span>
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
                      Password (auto-generated, clear for no password)
                    </label>
                    <div class="mt-1 flex items-center gap-1.5">
                      <input
                        id="share-passcode-new"
                        v-model="passcodeInput"
                        :type="showPasscode ? 'text' : 'password'"
                        autocomplete="new-password"
                        placeholder="Optional password for edit users..."
                        class="block h-9 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                      <button
                        type="button"
                        title="Generate random password"
                        aria-label="Generate random edit password"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                        @click="handleFillRandomEditPassword"
                      >
                        <Shuffle class="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        :title="showPasscode ? 'Hide password' : 'Show password'"
                        aria-label="Toggle edit password visibility"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                        @click="showPasscode = !showPasscode"
                      >
                        <EyeOff v-if="showPasscode" class="h-4 w-4" aria-hidden="true" />
                        <Eye v-else class="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        :disabled="!passcodeInput.trim()"
                        title="Copy password"
                        aria-label="Copy edit password"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                        @click="copyText(passcodeInput.trim(), 'editPass')"
                      >
                        <Check v-if="copiedKey === 'editPass'" class="h-4 w-4 text-emerald-600" aria-hidden="true" />
                        <Copy v-else class="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    :disabled="isBusy"
                    class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    @click="handleGenerate"
                  >
                    <Link2 class="h-4 w-4" aria-hidden="true" />
                    <span>Generate Edit Link</span>
                  </button>
                </div>
              </div>

              <!-- View-Only Share Link (independent from Edit link) -->
              <div class="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <Link2 class="h-4 w-4 text-slate-500" aria-hidden="true" />
                    <span>
                      {{ shareStatus?.viewActive ? 'View-Only Share Link' : 'View-Only Share Link (Not Created)' }}
                    </span>
                  </div>
                  <div v-if="shareStatus?.viewActive" class="flex items-center gap-1.5">
                    <span
                      :class="[
                        'rounded px-2 py-0.5 text-[11px] font-medium',
                        shareStatus.viewHasPasscode
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-slate-200 text-slate-700',
                      ]"
                    >
                      {{ shareStatus.viewHasPasscode ? 'Passcode Protected' : 'No Passcode' }}
                    </span>
                    <span class="rounded bg-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                      Read-Only
                    </span>
                  </div>
                </div>
                <p class="mt-1 text-xs text-slate-500">
                  Separate link that lets recipients view live updates and analytics without editing. Does not affect your existing edit link.
                </p>

                <div v-if="shareStatus?.viewActive && viewShareUrl" class="mt-3 space-y-3">
                  <div class="flex items-center gap-2">
                    <input
                      type="text"
                      readonly
                      :value="viewShareUrl"
                      aria-label="View-only share link URL"
                      class="block h-9 flex-1 rounded-md border border-slate-300 bg-white px-3 font-mono text-xs text-slate-700 focus:outline-none"
                      @focus="($event.target as HTMLInputElement).select()"
                    />
                    <button
                      type="button"
                      class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      @click="copyText(viewShareUrl, 'view')"
                    >
                      <Check v-if="copiedKey === 'view'" class="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      <Copy v-else class="h-4 w-4 text-slate-500" aria-hidden="true" />
                      <span>{{ copiedKey === 'view' ? 'Copied' : 'Copy' }}</span>
                    </button>
                  </div>

                  <!-- Password control for active view-only link -->
                  <div class="rounded border border-slate-200 bg-white p-2.5">
                    <label for="view-passcode-active" class="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                      <KeyRound class="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      <span>{{ shareStatus.viewHasPasscode ? 'Change or Remove Password' : 'Set Password (Recommended)' }}</span>
                    </label>
                    <div class="mt-1.5 flex items-center gap-1.5">
                      <input
                        id="view-passcode-active"
                        v-model="viewPasscodeInput"
                        :type="showViewPasscode ? 'text' : 'password'"
                        autocomplete="new-password"
                        placeholder="Click Generate or type password..."
                        class="h-9 min-w-0 flex-1 rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                      <button
                        type="button"
                        title="Generate random password"
                        aria-label="Generate random view-only password"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                        @click="handleFillRandomViewPassword"
                      >
                        <Shuffle class="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        :title="showViewPasscode ? 'Hide password' : 'Show password'"
                        aria-label="Toggle view-only password visibility"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                        @click="showViewPasscode = !showViewPasscode"
                      >
                        <EyeOff v-if="showViewPasscode" class="h-4 w-4" aria-hidden="true" />
                        <Eye v-else class="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        :disabled="!viewPasscodeInput.trim()"
                        title="Copy password"
                        aria-label="Copy view-only password"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                        @click="copyText(viewPasscodeInput.trim(), 'viewPass')"
                      >
                        <Check v-if="copiedKey === 'viewPass'" class="h-4 w-4 text-emerald-600" aria-hidden="true" />
                        <Copy v-else class="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <div class="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        :disabled="!viewPasscodeInput.trim() || isBusy"
                        class="inline-flex h-8 items-center justify-center rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
                        @click="handleUpdateViewPasscode"
                      >
                        Set Password
                      </button>
                      <button
                        v-if="shareStatus.viewHasPasscode"
                        type="button"
                        :disabled="isBusy"
                        class="inline-flex h-8 items-center justify-center rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
                        @click="handleClearViewPasscode"
                      >
                        Remove Password
                      </button>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-2">
                    <a
                      :href="viewShareUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ExternalLink class="h-4 w-4 text-slate-500" aria-hidden="true" />
                      <span>Open View-Only</span>
                    </a>

                    <button
                      type="button"
                      :disabled="isBusy"
                      class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      @click="emit('regenerateView', viewPasscodeInput.trim() || undefined)"
                    >
                      <RefreshCw :class="['h-4 w-4 text-slate-500', isBusy ? 'animate-spin' : '']" aria-hidden="true" />
                      <span>Regenerate</span>
                    </button>

                    <button
                      type="button"
                      :disabled="isBusy"
                      class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-white px-3.5 text-sm font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      @click="emit('revokeView')"
                    >
                      <Trash2 class="h-4 w-4" aria-hidden="true" />
                      <span>Revoke</span>
                    </button>
                  </div>
                </div>

                <div v-else class="mt-3 space-y-2.5">
                  <div>
                    <label for="view-passcode-new" class="block text-xs font-medium text-slate-700">
                      Password (auto-generated, clear for no password)
                    </label>
                    <div class="mt-1 flex items-center gap-1.5">
                      <input
                        id="view-passcode-new"
                        v-model="viewPasscodeInput"
                        :type="showViewPasscode ? 'text' : 'password'"
                        autocomplete="new-password"
                        placeholder="Optional password for view-only users..."
                        class="block h-9 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                      <button
                        type="button"
                        title="Generate random password"
                        aria-label="Generate random view-only password"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                        @click="handleFillRandomViewPassword"
                      >
                        <Shuffle class="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        :title="showViewPasscode ? 'Hide password' : 'Show password'"
                        aria-label="Toggle view-only password visibility"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                        @click="showViewPasscode = !showViewPasscode"
                      >
                        <EyeOff v-if="showViewPasscode" class="h-4 w-4" aria-hidden="true" />
                        <Eye v-else class="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        :disabled="!viewPasscodeInput.trim()"
                        title="Copy password"
                        aria-label="Copy view-only password"
                        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                        @click="copyText(viewPasscodeInput.trim(), 'viewPass')"
                      >
                        <Check v-if="copiedKey === 'viewPass'" class="h-4 w-4 text-emerald-600" aria-hidden="true" />
                        <Copy v-else class="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    :disabled="isBusy"
                    class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    @click="handleGenerateView"
                  >
                    <Link2 class="h-4 w-4 text-slate-500" aria-hidden="true" />
                    <span>Generate View-Only Link</span>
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

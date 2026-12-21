<script setup lang="ts">
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  Switch,
  SwitchGroup,
  SwitchLabel,
  TransitionChild,
  TransitionRoot,
} from '@headlessui/vue'
import { reactive, ref, watch } from 'vue'
import { validateOneDriveConfig } from '../services/oneDriveService'
import type { OneDriveConfig } from '../types/report'

const props = defineProps<{
  open: boolean
  config: OneDriveConfig
}>()

const emit = defineEmits<{
  close: []
  save: [config: OneDriveConfig]
}>()

const form = reactive<OneDriveConfig>({
  enabled: false,
  flowUrl: '',
  folderPath: '/MSS-Reports',
  fileNamePrefix: 'MSS-Report',
})

const errorMessage = ref<string | null>(null)

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    form.enabled = props.config.enabled
    form.flowUrl = props.config.flowUrl
    form.folderPath = props.config.folderPath
    form.fileNamePrefix = props.config.fileNamePrefix
    errorMessage.value = null
  },
  { immediate: true },
)

function handleSave() {
  if (form.enabled) {
    const err = validateOneDriveConfig(form)
    if (err) {
      errorMessage.value = err
      return
    }
  }
  errorMessage.value = null
  emit('save', { ...form })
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
                Optional OneDrive Integration
              </DialogTitle>
              <p class="mt-1 text-xs text-slate-500">
                Push exported Excel (.xlsx) reports to OneDrive via a non-premium Power Automate Teams Webhook flow ("When a Teams webhook request is received"). Local Excel downloads always work without this integration.
              </p>

              <form class="mt-4 space-y-4" @submit.prevent="handleSave">
                <SwitchGroup as="div" class="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <div>
                    <SwitchLabel class="text-sm font-medium text-slate-900">
                      Enable OneDrive Push
                    </SwitchLabel>
                    <p class="text-xs text-slate-500">
                      Unlocks "Push to OneDrive" in the Export menu
                    </p>
                  </div>
                  <Switch
                    v-model="form.enabled"
                    :class="[
                      form.enabled ? 'bg-indigo-600' : 'bg-slate-300',
                      'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-1',
                    ]"
                  >
                    <span
                      :class="[
                        form.enabled ? 'translate-x-5' : 'translate-x-0',
                        'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition',
                      ]"
                    />
                  </Switch>
                </SwitchGroup>

                <div>
                  <label for="od-flow-url" class="block text-xs font-medium text-slate-700">
                    Power Automate Teams Webhook URL (Non-Premium)
                  </label>
                  <input
                    id="od-flow-url"
                    v-model="form.flowUrl"
                    type="url"
                    placeholder="https://prod-xx.westus.logic.azure.com:443/workflows/.../triggers/When_a_Teams_webhook_request_is_received/..."
                    class="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                </div>

                <div class="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                  <p class="font-medium text-slate-800">Power Automate OneDrive "Create file" expressions:</p>
                  <ul class="mt-1.5 space-y-1 font-mono text-[11px] text-slate-700">
                    <li>Folder Path: <span class="text-indigo-700">triggerBody()?['folderPath']</span></li>
                    <li>File Name: <span class="text-indigo-700">triggerBody()?['fileName']</span></li>
                    <li>File Content: <span class="text-indigo-700">base64ToBinary(triggerBody()?['contentBase64'])</span></li>
                  </ul>
                </div>

                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label for="od-folder" class="block text-xs font-medium text-slate-700">
                      Target OneDrive Folder
                    </label>
                    <input
                      id="od-folder"
                      v-model="form.folderPath"
                      type="text"
                      placeholder="/MSS-Reports"
                      class="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>

                  <div>
                    <label for="od-prefix" class="block text-xs font-medium text-slate-700">
                      Export Filename Prefix
                    </label>
                    <input
                      id="od-prefix"
                      v-model="form.fileNamePrefix"
                      type="text"
                      placeholder="MSS-Report"
                      class="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                </div>

                <p
                  v-if="errorMessage"
                  class="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                >
                  {{ errorMessage }}
                </p>

                <div class="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    @click="emit('close')"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    class="inline-flex h-9 items-center justify-center rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  >
                    Save Settings
                  </button>
                </div>
              </form>
            </DialogPanel>
          </TransitionChild>
        </div>
      </div>
    </Dialog>
  </TransitionRoot>
</template>

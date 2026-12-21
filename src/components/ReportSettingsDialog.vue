<script setup lang="ts">
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  TransitionChild,
  TransitionRoot,
} from '@headlessui/vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import { reactive, watch } from 'vue'
import type { ReportDocument } from '../types/report'
import ClientCombobox from './ClientCombobox.vue'

const props = defineProps<{
  open: boolean
  activeReport: ReportDocument
  reports: ReportDocument[]
  availableClients: string[]
}>()

const emit = defineEmits<{
  close: []
  saveMetadata: [payload: { clientName: string; reportPeriod: string; title: string }]
  createReport: [payload: { clientName: string; reportPeriod: string; title: string }]
  deleteReport: [reportId: string]
}>()

const editForm = reactive({
  clientName: '',
  reportPeriod: '',
  title: '',
})

const newForm = reactive({
  clientName: '',
  reportPeriod: '',
  title: 'Monthly MSS Support Service Report',
})

watch(
  () => [props.open, props.activeReport] as const,
  ([isOpen, rep]) => {
    if (!isOpen) return
    editForm.clientName = rep.clientName
    editForm.reportPeriod = rep.reportPeriod
    editForm.title = rep.title

    const now = new Date()
    newForm.clientName = ''
    newForm.reportPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    newForm.title = 'Monthly MSS Support Service Report'
  },
  { immediate: true },
)

function handleSaveActive() {
  emit('saveMetadata', { ...editForm })
  emit('close')
}

function handleCreateNew() {
  if (!newForm.clientName.trim()) return
  emit('createReport', { ...newForm })
  emit('close')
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
                Report Setup &amp; Client Reports
              </DialogTitle>

              <!-- Current Report Metadata -->
              <form class="mt-4 space-y-3 border-b border-slate-200 pb-5" @submit.prevent="handleSaveActive">
                <h3 class="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Active Report Details
                </h3>
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label class="block text-xs font-medium text-slate-700">
                      Client Name
                    </label>
                    <div class="mt-1">
                      <ClientCombobox
                        v-model="editForm.clientName"
                        :clients="availableClients"
                        :allow-create="true"
                        placeholder="Search or enter client..."
                      />
                    </div>
                  </div>

                  <div>
                    <label for="rep-period" class="block text-xs font-medium text-slate-700">
                      Report Period
                    </label>
                    <input
                      id="rep-period"
                      v-model="editForm.reportPeriod"
                      type="text"
                      required
                      placeholder="YYYY-MM"
                      class="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                </div>

                <div>
                  <label for="rep-title" class="block text-xs font-medium text-slate-700">
                    Report Title
                  </label>
                  <input
                    id="rep-title"
                    v-model="editForm.title"
                    type="text"
                    class="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                </div>

                <div class="flex items-center justify-between pt-1">
                  <button
                    v-if="reports.length > 1"
                    type="button"
                    class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-white px-3.5 text-sm font-medium text-rose-600 hover:bg-rose-50 focus:outline-none focus:ring-2 focus:ring-rose-600"
                    @click="emit('deleteReport', activeReport.id)"
                  >
                    <Trash2 class="h-4 w-4" aria-hidden="true" />
                    <span>Delete This Report</span>
                  </button>
                  <span v-else />
                  <button
                    type="submit"
                    class="inline-flex h-9 items-center justify-center rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  >
                    Update Current Report
                  </button>
                </div>
              </form>

              <!-- Create New Client Report -->
              <form class="mt-4 space-y-3" @submit.prevent="handleCreateNew">
                <h3 class="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Create New Client Report
                </h3>
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label class="block text-xs font-medium text-slate-700">
                      New Client Name
                    </label>
                    <div class="mt-1">
                      <ClientCombobox
                        v-model="newForm.clientName"
                        :clients="availableClients"
                        :allow-create="true"
                        placeholder="Search or enter client..."
                      />
                    </div>
                  </div>
                  <div>
                    <label for="new-rep-period" class="block text-xs font-medium text-slate-700">
                      Period
                    </label>
                    <input
                      id="new-rep-period"
                      v-model="newForm.reportPeriod"
                      type="text"
                      placeholder="YYYY-MM"
                      class="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                </div>
                <div class="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    @click="emit('close')"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    :disabled="!newForm.clientName.trim()"
                    class="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-indigo-600 bg-white px-3.5 text-sm font-medium text-indigo-600 hover:bg-indigo-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Plus class="h-4 w-4" aria-hidden="true" />
                    <span>Create &amp; Switch</span>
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

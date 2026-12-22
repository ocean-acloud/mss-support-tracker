<script setup lang="ts">
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  TransitionChild,
  TransitionRoot,
} from '@headlessui/vue'
import { computed, ref, watch } from 'vue'
import { DEFAULT_CATEGORIES, type SupportRecord, type SupportRecordDraft } from '../types/report'
import { dateOnlyOf, recordCreatedIso } from '../utils/month'
import { formatMinutes, parseTimeInput } from '../utils/time'
import ClientCombobox from './ClientCombobox.vue'

const props = defineProps<{
  open: boolean
  record: SupportRecord | null
  availableServiceTypes: string[]
  availableCategories: string[]
  availableSubCategories: string[]
}>()

const emit = defineEmits<{
  close: []
  save: [payload: { id: string | null; draft: SupportRecordDraft }]
}>()

const serviceType = ref<string>(DEFAULT_CATEGORIES[0])
const category = ref<string>('')
const subCategory = ref<string>('')
const taskDescription = ref('')
const itemApplication = ref('')
const engineer = ref('')
const timeInput = ref('0:00')
const ticketNo = ref('')
const ticketCreatedDate = ref('')
const validationError = ref<string | null>(null)

const isEditing = computed(() => props.record !== null)

const parsedMinutesPreview = computed(() => parseTimeInput(timeInput.value))

watch(
  () => [props.open, props.record] as const,
  ([isOpen, rec]) => {
    if (!isOpen) return
    validationError.value = null
    if (rec) {
      serviceType.value = rec.serviceType || ''
      category.value = rec.category || ''
      subCategory.value = rec.subCategory || ''
      taskDescription.value = rec.taskDescription
      itemApplication.value = rec.itemApplication
      engineer.value = rec.engineer
      timeInput.value = formatMinutes(rec.minutes)
      ticketNo.value = rec.ticketNo
      ticketCreatedDate.value = dateOnlyOf(recordCreatedIso(rec))
    } else {
      serviceType.value = props.availableServiceTypes[0] || DEFAULT_CATEGORIES[0]
      category.value = ''
      subCategory.value = ''
      taskDescription.value = ''
      itemApplication.value = ''
      engineer.value = ''
      timeInput.value = '0:00'
      ticketNo.value = ''
      ticketCreatedDate.value = dateOnlyOf(new Date().toISOString())
    }
  },
  { immediate: true },
)

const serviceTypeOptions = computed(() => {
  const set = new Set<string>([...props.availableServiceTypes, ...DEFAULT_CATEGORIES])
  if (serviceType.value.trim()) set.add(serviceType.value.trim())
  return Array.from(set).sort((a, b) => a.localeCompare(b))
})

const categoryOptions = computed(() => {
  const set = new Set<string>(props.availableCategories)
  if (category.value.trim()) set.add(category.value.trim())
  return Array.from(set).sort((a, b) => a.localeCompare(b))
})

const subCategoryOptions = computed(() => {
  const set = new Set<string>(props.availableSubCategories)
  if (subCategory.value.trim()) set.add(subCategory.value.trim())
  return Array.from(set).sort((a, b) => a.localeCompare(b))
})

function handleSubmit() {
  if (!taskDescription.value.trim()) {
    validationError.value = 'Task Description is required.'
    return
  }

  const parsedMinutes = parseTimeInput(timeInput.value)
  if (parsedMinutes === null) {
    validationError.value = 'Enter Time Spent as h:mm (e.g. 1:30), minutes (e.g. 90), or 1h 30m.'
    return
  }

  emit('save', {
    id: props.record ? props.record.id : null,
    draft: {
      serviceType: serviceType.value.trim(),
      category: category.value.trim(),
      subCategory: subCategory.value.trim(),
      taskDescription: taskDescription.value.trim(),
      itemApplication: itemApplication.value.trim(),
      engineer: engineer.value.trim(),
      minutes: parsedMinutes,
      ticketNo: ticketNo.value.trim().toUpperCase(),
      ticketCreatedAt: ticketCreatedDate.value ? `${ticketCreatedDate.value}T00:00:00.000Z` : undefined,
    },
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
                {{ isEditing ? 'Edit Support Record' : 'Add Support Record' }}
              </DialogTitle>
              <p class="mt-1 text-xs text-slate-500">
                Fields follow the standard client service report columns.
              </p>

              <form class="mt-4 space-y-4" @submit.prevent="handleSubmit">
                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <!-- Service Type -->
                  <div>
                    <label class="block text-xs font-medium text-slate-700">Service Type</label>
                    <div class="mt-1">
                      <ClientCombobox
                        v-model="serviceType"
                        :clients="serviceTypeOptions"
                        :allow-create="true"
                        placeholder="Select or enter service type..."
                      />
                    </div>
                  </div>

                  <!-- Ticket No -->
                  <div>
                    <label for="rec-ticket" class="block text-xs font-medium text-slate-700">
                      Ticket No
                    </label>
                    <input
                      id="rec-ticket"
                      v-model="ticketNo"
                      type="text"
                      placeholder="e.g. MSS-1042"
                      class="mt-1 block h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                </div>

                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <!-- Category -->
                  <div>
                    <label class="block text-xs font-medium text-slate-700">Category</label>
                    <div class="mt-1">
                      <ClientCombobox
                        v-model="category"
                        :clients="categoryOptions"
                        :allow-create="true"
                        placeholder="Select or enter category..."
                      />
                    </div>
                  </div>

                  <!-- Sub-Category -->
                  <div>
                    <label class="block text-xs font-medium text-slate-700">Sub-Category</label>
                    <div class="mt-1">
                      <ClientCombobox
                        v-model="subCategory"
                        :clients="subCategoryOptions"
                        :allow-create="true"
                        placeholder="Select or enter sub-category..."
                      />
                    </div>
                  </div>
                </div>

                <!-- Task Description -->
                <div>
                  <label for="rec-description" class="block text-xs font-medium text-slate-700">
                    Task Description <span class="text-rose-600">*</span>
                  </label>
                  <textarea
                    id="rec-description"
                    v-model="taskDescription"
                    rows="3"
                    placeholder="Describe the support activity performed for the client"
                    class="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                </div>

                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <!-- Item / Application -->
                  <div>
                    <label for="rec-app" class="block text-xs font-medium text-slate-700">
                      Item / Application
                    </label>
                    <input
                      id="rec-app"
                      v-model="itemApplication"
                      type="text"
                      placeholder="e.g. Identity Gateway"
                      class="mt-1 block h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>

                  <!-- Engineer -->
                  <div>
                    <label for="rec-engineer" class="block text-xs font-medium text-slate-700">
                      Engineer
                    </label>
                    <input
                      id="rec-engineer"
                      v-model="engineer"
                      type="text"
                      placeholder="e.g. Marcus Chen"
                      class="mt-1 block h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                  </div>
                </div>

                <!-- Manual Time Spent & Created Date -->
                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <div class="flex items-center justify-between">
                      <label for="rec-time" class="block text-xs font-medium text-slate-700">
                        Time Spent (h:mm)
                      </label>
                      <span
                        v-if="parsedMinutesPreview !== null"
                        class="text-xs font-medium text-indigo-600 tabular-nums"
                      >
                        Normalized: {{ formatMinutes(parsedMinutesPreview) }}
                      </span>
                    </div>
                    <input
                      id="rec-time"
                      v-model="timeInput"
                      type="text"
                      placeholder="1:30 or 90"
                      class="mt-1 block h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                    <p class="mt-1 text-xs text-slate-500">
                      Accepts h:mm (e.g. 1:30), total minutes (e.g. 90), or 1h 30m. You can also use the row timer.
                    </p>
                  </div>

                  <div>
                    <label for="rec-created" class="block text-xs font-medium text-slate-700">
                      Created Date
                    </label>
                    <input
                      id="rec-created"
                      v-model="ticketCreatedDate"
                      type="date"
                      class="mt-1 block h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 tabular-nums focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                    <p class="mt-1 text-xs text-slate-500">
                      Used for monthly filtering, sorting, and analytics.
                    </p>
                  </div>
                </div>

                <p
                  v-if="validationError"
                  class="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                >
                  {{ validationError }}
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
                    class="inline-flex h-9 items-center justify-center rounded-md bg-indigo-600 px-3.5 text-sm font-medium text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-1"
                  >
                    {{ isEditing ? 'Save Changes' : 'Add Record' }}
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

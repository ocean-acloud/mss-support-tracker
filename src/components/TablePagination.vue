<script setup lang="ts">
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/vue'
import { Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    totalItems: number
    currentPage: number
    pageSize: number
    disabled?: boolean
    itemLabel?: string
  }>(),
  {
    disabled: false,
    itemLabel: 'items',
  },
)

const emit = defineEmits<{
  'update:currentPage': [page: number]
  'update:pageSize': [size: number]
}>()

const pageSizeOptions = [
  { value: 25, label: '25' },
  { value: 50, label: '50' },
  { value: 100, label: '100' },
  { value: 0, label: 'All' },
]

const totalPages = computed(() =>
  props.pageSize <= 0 ? 1 : Math.max(1, Math.ceil(props.totalItems / props.pageSize)),
)

const safePage = computed(() => Math.min(Math.max(1, props.currentPage), totalPages.value))

const startItem = computed(() => {
  if (props.totalItems === 0) return 0
  if (props.pageSize <= 0) return 1
  return (safePage.value - 1) * props.pageSize + 1
})

const endItem = computed(() => {
  if (props.totalItems === 0) return 0
  if (props.pageSize <= 0) return props.totalItems
  return Math.min(props.totalItems, safePage.value * props.pageSize)
})

const currentPageSizeLabel = computed(
  () => pageSizeOptions.find((opt) => opt.value === props.pageSize)?.label ?? 'All',
)

function handlePageSizeChange(nextSize: number) {
  emit('update:pageSize', nextSize)
  emit('update:currentPage', 1)
}

function goToPrevious() {
  if (props.disabled || safePage.value <= 1) return
  emit('update:currentPage', safePage.value - 1)
}

function goToNext() {
  if (props.disabled || safePage.value >= totalPages.value) return
  emit('update:currentPage', safePage.value + 1)
}
</script>

<template>
  <div
    class="flex flex-wrap items-center justify-between gap-3 rounded-b-lg border-t border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600"
  >
    <p class="tabular-nums">
      Showing
      <span class="font-medium text-slate-900">{{ startItem }}-{{ endItem }}</span>
      of
      <span class="font-medium text-slate-900">{{ totalItems }}</span>
      {{ itemLabel }}
    </p>

    <div class="flex flex-wrap items-center gap-3">
      <div class="flex items-center gap-2">
        <span class="text-slate-500">Rows per page</span>
        <Listbox
          :model-value="pageSize"
          :disabled="disabled"
          @update:model-value="handlePageSizeChange"
        >
          <div class="relative">
            <ListboxButton
              class="relative inline-flex h-8 min-w-[68px] items-center justify-between gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span class="tabular-nums">{{ currentPageSizeLabel }}</span>
              <ChevronDown class="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            </ListboxButton>

            <transition
              enter-active-class="transition duration-100 ease-out"
              enter-from-class="transform scale-95 opacity-0"
              enter-to-class="transform scale-100 opacity-100"
              leave-active-class="transition duration-75 ease-in"
              leave-from-class="transform scale-100 opacity-100"
              leave-to-class="transform scale-95 opacity-0"
            >
              <ListboxOptions
                class="absolute bottom-full right-0 z-30 mb-1 w-24 origin-bottom-right rounded-md border border-slate-200 bg-white py-1 text-xs shadow-lg focus:outline-none"
              >
                <ListboxOption
                  v-for="opt in pageSizeOptions"
                  :key="opt.value"
                  v-slot="{ active, selected }"
                  :value="opt.value"
                  as="template"
                >
                  <li
                    :class="[
                      active ? 'bg-indigo-50 text-indigo-900' : 'text-slate-700',
                      'relative cursor-pointer select-none py-1.5 pl-7 pr-2.5',
                    ]"
                  >
                    <span :class="[selected ? 'font-semibold' : 'font-normal', 'block tabular-nums']">
                      {{ opt.label }}
                    </span>
                    <span
                      v-if="selected"
                      class="absolute inset-y-0 left-0 flex items-center pl-2 text-indigo-600"
                    >
                      <Check class="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </li>
                </ListboxOption>
              </ListboxOptions>
            </transition>
          </div>
        </Listbox>
      </div>

      <span class="text-slate-500 tabular-nums">
        Page <span class="font-medium text-slate-900">{{ safePage }}</span> of
        <span class="font-medium text-slate-900">{{ totalPages }}</span>
      </span>

      <div class="inline-flex items-center gap-1">
        <button
          type="button"
          :disabled="disabled || totalPages <= 1 || safePage <= 1"
          aria-label="Previous page"
          class="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
          @click="goToPrevious"
        >
          <ChevronLeft class="h-3.5 w-3.5" aria-hidden="true" />
          <span>Previous</span>
        </button>
        <button
          type="button"
          :disabled="disabled || totalPages <= 1 || safePage >= totalPages"
          aria-label="Next page"
          class="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:opacity-45"
          @click="goToNext"
        >
          <span>Next</span>
          <ChevronRight class="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  </div>
</template>

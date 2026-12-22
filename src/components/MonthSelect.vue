<script setup lang="ts">
import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/vue'
import { Check, ChevronDown } from 'lucide-vue-next'
import { computed } from 'vue'
import { ALL_MONTHS, formatMonthLabel } from '../utils/month'

const props = withDefaults(
  defineProps<{
    modelValue: string
    months: string[]
    disabled?: boolean
    label?: string
    allLabel?: string
  }>(),
  { disabled: false, label: 'Month', allLabel: 'All months' },
)

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const current = computed(() => (props.modelValue && props.modelValue !== ALL_MONTHS ? props.modelValue : ALL_MONTHS))
const currentLabel = computed(() => (current.value === ALL_MONTHS ? props.allLabel : formatMonthLabel(current.value)))
</script>

<template>
  <Listbox :model-value="current" :disabled="disabled" @update:model-value="(v: string) => emit('update:modelValue', v)">
    <div class="relative">
      <ListboxButton
        :aria-label="label"
        class="relative inline-flex h-9 min-w-[160px] items-center rounded-md border border-slate-300 bg-white pl-3 pr-8 text-left text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-60"
      >
        <span class="mr-1.5 text-xs font-medium text-slate-500">{{ label }}:</span>
        <span class="block truncate">{{ currentLabel }}</span>
        <span class="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2">
          <ChevronDown class="h-4 w-4 text-slate-400" aria-hidden="true" />
        </span>
      </ListboxButton>
      <ListboxOptions
        class="absolute z-20 mt-1 max-h-60 min-w-full overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg focus:outline-none"
      >
        <ListboxOption v-slot="{ active, selected }" :value="ALL_MONTHS" as="template">
          <li :class="[active ? 'bg-indigo-50 text-indigo-900' : 'text-slate-800', 'relative cursor-pointer whitespace-nowrap py-1.5 pl-8 pr-3']">
            <span :class="[selected ? 'font-semibold' : 'font-normal', 'block truncate']">{{ allLabel }}</span>
            <span v-if="selected" class="absolute inset-y-0 left-0 flex items-center pl-2 text-indigo-600">
              <Check class="h-4 w-4" aria-hidden="true" />
            </span>
          </li>
        </ListboxOption>
        <ListboxOption v-for="m in months" :key="m" v-slot="{ active, selected }" :value="m" as="template">
          <li :class="[active ? 'bg-indigo-50 text-indigo-900' : 'text-slate-800', 'relative cursor-pointer whitespace-nowrap py-1.5 pl-8 pr-3']">
            <span :class="[selected ? 'font-semibold' : 'font-normal', 'block truncate']">{{ formatMonthLabel(m) }}</span>
            <span v-if="selected" class="absolute inset-y-0 left-0 flex items-center pl-2 text-indigo-600">
              <Check class="h-4 w-4" aria-hidden="true" />
            </span>
          </li>
        </ListboxOption>
      </ListboxOptions>
    </div>
  </Listbox>
</template>

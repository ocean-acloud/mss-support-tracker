<script setup lang="ts">
import {
  Combobox,
  ComboboxButton,
  ComboboxInput,
  ComboboxOption,
  ComboboxOptions,
} from '@headlessui/vue'
import { Check, ChevronsUpDown, Plus, Search } from 'lucide-vue-next'
import { computed, ref } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue: string
    clients: string[]
    placeholder?: string
    disabled?: boolean
    allowAllOption?: boolean
    allOptionLabel?: string
    allowCreate?: boolean
    inputClass?: string
  }>(),
  {
    placeholder: 'Search or select client...',
    disabled: false,
    allowAllOption: false,
    allOptionLabel: 'All Clients',
    allowCreate: false,
    inputClass: '',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const query = ref('')
const comboboxButtonRef = ref<{ $el?: HTMLElement; el?: HTMLElement } | null>(null)

const filteredClients = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return props.clients
  return props.clients.filter((c) => c.toLowerCase().includes(q))
})

const showCreateOption = computed(() => {
  if (!props.allowCreate) return false
  const trimmed = query.value.trim()
  if (!trimmed) return false
  const lower = trimmed.toLowerCase()
  return !props.clients.some((c) => c.toLowerCase() === lower)
})

const effectivePlaceholder = computed(() => {
  if (props.allowAllOption && props.modelValue === 'ALL') {
    return props.allOptionLabel
  }
  return props.placeholder
})

function formatDisplay(val: unknown): string {
  if (typeof val !== 'string') return ''
  if (props.allowAllOption && val === 'ALL') {
    return ''
  }
  return val
}

function handleSelect(next: string | null) {
  if (typeof next !== 'string') return
  query.value = ''
  emit('update:modelValue', next)
}

function openIfClosed(isOpen: boolean) {
  if (isOpen || props.disabled) return
  const buttonEl = comboboxButtonRef.value?.$el ?? comboboxButtonRef.value?.el
  buttonEl?.click()
}

function handleInputClick(event: MouseEvent, isOpen: boolean) {
  openIfClosed(isOpen)
  const target = event.target as HTMLInputElement | null
  if (target && target.value) {
    target.select()
  }
}
</script>

<template>
  <Combobox
    v-slot="{ open }"
    :model-value="modelValue"
    :disabled="disabled"
    nullable
    @update:model-value="handleSelect"
  >
    <div class="relative">
      <div class="relative flex items-center">
        <Search
          class="pointer-events-none absolute left-2.5 h-4 w-4 text-slate-400"
          aria-hidden="true"
        />
        <ComboboxInput
          :display-value="formatDisplay"
          :placeholder="effectivePlaceholder"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck="false"
          :class="[
            'h-9 w-full cursor-pointer rounded-md border border-slate-300 bg-white pl-8 pr-8 text-sm text-slate-900 placeholder:text-slate-500 focus:cursor-text focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-600 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-60',
            inputClass,
          ]"
          @click="(e: MouseEvent) => handleInputClick(e, open)"
          @change="query = $event.target.value"
        />
        <ComboboxButton
          ref="comboboxButtonRef"
          class="absolute inset-y-0 right-0 flex items-center pr-2 text-slate-400 hover:text-slate-600 disabled:cursor-not-allowed"
          aria-label="Toggle list"
        >
          <ChevronsUpDown class="h-4 w-4" aria-hidden="true" />
        </ComboboxButton>
      </div>

      <transition
        leave-active-class="transition duration-100 ease-in"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
        @after-leave="query = ''"
      >
        <ComboboxOptions
          class="absolute z-30 mt-1 max-h-60 w-full min-w-[220px] overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg focus:outline-none"
        >
          <ComboboxOption
            v-if="allowAllOption && (!query.trim() || allOptionLabel.toLowerCase().includes(query.trim().toLowerCase()))"
            v-slot="{ active, selected }"
            value="ALL"
            as="template"
          >
            <li
              :class="[
                active ? 'bg-indigo-50 text-indigo-900' : 'text-slate-800',
                'relative cursor-pointer select-none py-2 pl-8 pr-3',
              ]"
            >
              <span :class="[selected ? 'font-semibold' : 'font-normal', 'block truncate']">
                {{ allOptionLabel }}
              </span>
              <span
                v-if="selected"
                class="absolute inset-y-0 left-0 flex items-center pl-2.5 text-indigo-600"
              >
                <Check class="h-4 w-4" aria-hidden="true" />
              </span>
            </li>
          </ComboboxOption>

          <ComboboxOption
            v-for="client in filteredClients"
            :key="client"
            v-slot="{ active, selected }"
            :value="client"
            as="template"
          >
            <li
              :class="[
                active ? 'bg-indigo-50 text-indigo-900' : 'text-slate-800',
                'relative cursor-pointer select-none py-2 pl-8 pr-3',
              ]"
            >
              <span :class="[selected ? 'font-semibold' : 'font-normal', 'block truncate']">
                {{ client }}
              </span>
              <span
                v-if="selected"
                class="absolute inset-y-0 left-0 flex items-center pl-2.5 text-indigo-600"
              >
                <Check class="h-4 w-4" aria-hidden="true" />
              </span>
            </li>
          </ComboboxOption>

          <ComboboxOption
            v-if="showCreateOption"
            v-slot="{ active }"
            :value="query.trim()"
            as="template"
          >
            <li
              :class="[
                active ? 'bg-indigo-50 text-indigo-900' : 'text-indigo-700',
                'relative flex cursor-pointer select-none items-center gap-1.5 border-t border-slate-100 py-2 pl-3 pr-3 font-medium',
              ]"
            >
              <Plus class="h-4 w-4 shrink-0" aria-hidden="true" />
              <span class="truncate">Use "{{ query.trim() }}"</span>
            </li>
          </ComboboxOption>

          <li
            v-if="filteredClients.length === 0 && !showCreateOption && !allowAllOption"
            class="px-3 py-2 text-xs text-slate-500"
          >
            {{ allowCreate ? 'No matching results. Type a name to create one.' : 'No matching results.' }}
          </li>
        </ComboboxOptions>
      </transition>
    </div>
  </Combobox>
</template>

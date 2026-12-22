<script setup lang="ts">
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/vue'
import { Check, Monitor, Moon, Sun } from 'lucide-vue-next'
import { computed } from 'vue'
import { useTheme, type ThemeMode } from '../composables/useTheme'

const { themeMode, setThemeMode } = useTheme()

const OPTIONS: ReadonlyArray<{ value: ThemeMode; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

const currentLabel = computed(() => OPTIONS.find((o) => o.value === themeMode.value)?.label ?? 'System')
</script>

<template>
  <Menu as="div" class="relative inline-block text-left">
    <MenuButton
      aria-label="Theme"
      :title="`Theme: ${currentLabel}`"
      class="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-1"
    >
      <Sun v-if="themeMode === 'light'" class="h-4 w-4 text-slate-600" aria-hidden="true" />
      <Moon v-else-if="themeMode === 'dark'" class="h-4 w-4 text-indigo-400" aria-hidden="true" />
      <Monitor v-else class="h-4 w-4 text-slate-600" aria-hidden="true" />
    </MenuButton>

    <transition
      enter-active-class="transition duration-100 ease-out"
      enter-from-class="transform scale-95 opacity-0"
      enter-to-class="transform scale-100 opacity-100"
      leave-active-class="transition duration-75 ease-in"
      leave-from-class="transform scale-100 opacity-100"
      leave-to-class="transform scale-95 opacity-0"
    >
      <MenuItems
        class="absolute right-0 z-30 mt-1.5 w-36 origin-top-right rounded-md border border-slate-200 bg-white p-1 shadow-lg focus:outline-none"
      >
        <MenuItem
          v-for="opt in OPTIONS"
          :key="opt.value"
          v-slot="{ active }"
        >
          <button
            type="button"
            :class="[
              active ? 'bg-slate-100 text-slate-900' : 'text-slate-700',
              'flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-sm',
            ]"
            @click="setThemeMode(opt.value)"
          >
            <span class="inline-flex items-center gap-2">
              <Sun v-if="opt.value === 'light'" class="h-4 w-4 text-slate-500" aria-hidden="true" />
              <Moon v-else-if="opt.value === 'dark'" class="h-4 w-4 text-slate-500" aria-hidden="true" />
              <Monitor v-else class="h-4 w-4 text-slate-500" aria-hidden="true" />
              <span :class="themeMode === opt.value ? 'font-medium' : ''">{{ opt.label }}</span>
            </span>
            <Check
              v-if="themeMode === opt.value"
              class="h-4 w-4 text-indigo-600"
              aria-hidden="true"
            />
          </button>
        </MenuItem>
      </MenuItems>
    </transition>
  </Menu>
</template>

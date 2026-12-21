<script setup lang="ts">
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  TransitionChild,
  TransitionRoot,
} from '@headlessui/vue'

defineProps<{
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  destructive?: boolean
}>()

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()
</script>

<template>
  <TransitionRoot :show="open" as="template">
    <Dialog as="div" class="relative z-50" @close="emit('cancel')">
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
            <DialogPanel class="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-xl">
              <DialogTitle class="text-base font-semibold text-slate-900">
                {{ title }}
              </DialogTitle>
              <p class="mt-2 text-sm text-slate-600">
                {{ message }}
              </p>

              <div class="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  class="inline-flex h-9 items-center justify-center rounded-md border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  @click="emit('cancel')"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  :class="[
                    'inline-flex h-9 items-center justify-center rounded-md px-3.5 text-sm font-medium text-white focus:outline-none focus:ring-2 focus:ring-offset-1',
                    destructive
                      ? 'bg-rose-600 hover:bg-rose-700 focus:ring-rose-600'
                      : 'bg-indigo-600 hover:bg-indigo-700 focus:ring-indigo-600',
                  ]"
                  @click="emit('confirm')"
                >
                  {{ confirmLabel || 'Confirm' }}
                </button>
              </div>
            </DialogPanel>
          </TransitionChild>
        </div>
      </div>
    </Dialog>
  </TransitionRoot>
</template>

<script setup lang="ts">
import type { LibraryEntry } from '~/composables/useLibrary'

defineProps<{
  entries: LibraryEntry[]
  activeId: string | null
  disabled?: boolean
}>()
const emit = defineEmits<{ select: [id: string], remove: [id: string] }>()
</script>

<template>
  <nav class="border-t border-line bg-panel px-3 py-2" aria-label="開いている写真">
    <ul class="flex gap-2 overflow-x-auto pb-1">
      <li v-for="entry in entries" :key="entry.id" class="group relative shrink-0">
        <button
          type="button"
          class="block h-16 w-24 overflow-hidden rounded border-2 bg-stage disabled:cursor-wait"
          :class="entry.id === activeId ? 'border-accent' : 'border-transparent hover:border-line'"
          :aria-current="entry.id === activeId ? 'true' : undefined"
          :aria-label="`${entry.name}${entry.edited ? '（調整済み）' : ''}`"
          :title="entry.name"
          :disabled="disabled"
          @click="emit('select', entry.id)"
        >
          <img v-if="entry.thumb" :src="entry.thumb" alt="" class="h-full w-full object-cover">
          <span v-else class="grid h-full place-items-center px-1 text-[10px] text-dim">{{ entry.thumb === '' ? entry.name : '読み込み中…' }}</span>
        </button>
        <span v-if="entry.edited" class="pointer-events-none absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[10px] text-accent" aria-hidden="true">調整済み</span>
        <button
          v-if="entry.id !== activeId"
          type="button"
          class="absolute -top-1 -right-1 hidden size-5 place-items-center rounded-full bg-line text-xs group-hover:grid group-focus-within:grid"
          :aria-label="`${entry.name}を一覧から外す`"
          title="一覧から外す（調整は端末に残ります）"
          @click="emit('remove', entry.id)"
        >
          ×
        </button>
      </li>
    </ul>
  </nav>
</template>

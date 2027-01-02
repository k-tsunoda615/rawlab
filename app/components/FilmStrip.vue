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
  <nav class="shrink-0 border-t border-line bg-panel px-3 pt-2 pb-[calc(0.5rem+var(--dock-space))]" aria-label="開いている写真">
    <ul class="flex gap-2 overflow-x-auto overscroll-x-contain pb-1">
      <li v-for="entry in entries" :key="entry.id" class="group relative w-28 shrink-0">
        <button
          type="button"
          class="block w-full text-left disabled:cursor-wait"
          :aria-current="entry.id === activeId ? 'true' : undefined"
          :aria-label="`${entry.name}${entry.error ? '（開けません）' : entry.edited ? '（調整済み）' : ''}`"
          :title="entry.error ? `${entry.name}: ${entry.error}` : entry.name"
          :disabled="disabled"
          @click="emit('select', entry.id)"
        >
          <span
            class="relative block h-16 overflow-hidden rounded border-2 bg-stage land:h-11"
            :class="entry.id === activeId ? 'border-accent' : 'border-transparent group-hover:border-line'"
          >
            <span v-if="entry.error" class="grid h-full place-items-center bg-[#5a2a24] text-xs">開けません</span>
            <img v-else-if="entry.thumb" :src="entry.thumb" alt="" class="h-full w-full object-cover">
            <span v-else class="grid h-full place-items-center text-xs text-dim">{{ entry.thumb === '' ? '画像なし' : '読み込み中…' }}</span>
            <span v-if="entry.edited && !entry.error" class="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[10px] text-accent" aria-hidden="true">調整済み</span>
          </span>
          <span
            class="mt-1 block h-[2lh] text-[11px] leading-tight break-all land:h-[1lh] land:overflow-hidden"
            :class="entry.id === activeId ? 'text-ink' : 'text-dim'"
          >
            <span class="land:hidden">{{ shortenName(entry.name, 30) }}</span>
            <span class="hidden land:inline">{{ shortenName(entry.name, 16) }}</span>
          </span>
        </button>
        <button
          v-if="entry.id !== activeId || entry.error"
          type="button"
          class="absolute top-0 right-0 hidden size-6 place-items-center rounded-bl-md rounded-tr bg-black/70 text-sm group-focus-within:grid group-hover:grid pointer-coarse:grid pointer-coarse:size-8"
          :aria-label="`${entry.name}を一覧から外す`"
          title="一覧から外す（調整は端末に残ります）"
          :disabled="disabled"
          @click="emit('remove', entry.id)"
        >
          ×
        </button>
      </li>
    </ul>
  </nav>
</template>

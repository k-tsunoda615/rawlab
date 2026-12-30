<script setup lang="ts">
import type { SettingChange, SettingKey } from '~/utils/adjustments'

defineProps<{
  changes: SettingChange[]
  /** 行ごとに元に戻すボタンを出す */
  revertable?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ revert: [key: SettingKey] }>()
</script>

<template>
  <ul class="space-y-1 text-sm">
    <li v-for="change in changes" :key="change.key" class="flex items-center gap-2">
      <span class="min-w-0 flex-1 truncate">{{ change.label }}</span>
      <span class="tabular-nums text-dim line-through decoration-dim/60">{{ formatSetting(change.key, change.from) }}</span>
      <span class="text-dim" aria-label="から">→</span>
      <span class="w-12 text-right tabular-nums" :class="change.to > change.from ? 'text-up' : 'text-down'">
        {{ formatSetting(change.key, change.to) }}
      </span>
      <button
        v-if="revertable"
        type="button"
        class="rounded px-1 text-dim hover:text-ink disabled:opacity-40"
        :disabled="disabled"
        :aria-label="`${change.label}を元に戻す`"
        title="この項目だけ元に戻す"
        @click="emit('revert', change.key)"
      >
        ↺
      </button>
    </li>
  </ul>
</template>

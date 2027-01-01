<script setup lang="ts">
const props = withDefaults(defineProps<{
  label: string
  min?: number
  max?: number
  step?: number
  initial?: number
  track?: string
  disabled?: boolean
}>(), { min: -100, max: 100, step: 1, initial: 0 })

const model = defineModel<number>({ required: true })
const id = useId()

const text = computed(() => {
  const value = props.step < 1 ? model.value.toFixed(2) : String(model.value)
  return model.value > 0 ? `+${value}` : value
})
const reset = () => {
  model.value = props.initial
}
</script>

<template>
  <div>
    <div class="flex items-baseline justify-between text-sm">
      <label :for="id">{{ label }}</label>
      <button
        type="button"
        class="value-button -mr-1 rounded px-1 tabular-nums hover:text-ink disabled:opacity-40"
        :class="model === initial ? 'text-dim' : 'text-accent'"
        :disabled="disabled"
        :aria-label="`${label}を元に戻す（現在 ${text}）`"
        title="クリックで元に戻す"
        @click="reset"
      >
        {{ text }}
      </button>
    </div>
    <input
      :id="id"
      v-model.number="model"
      type="range"
      class="range"
      :style="track ? { '--track': 'transparent', 'backgroundImage': `linear-gradient(to right, ${track})` } : undefined"
      :min="min"
      :max="max"
      :step="step"
      :disabled="disabled"
      @dblclick="reset"
    >
  </div>
</template>

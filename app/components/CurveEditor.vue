<script setup lang="ts">
import { CURVE_CHANNELS, CURVE_LIMIT, CURVE_POINTS, curveFunction, curveKey, type CurveChannel, type CurveKey } from '~/utils/curve'
import type { DevelopSettings } from '~/utils/develop'
import type { Histogram } from '~/utils/histogram'

const props = defineProps<{ settings: DevelopSettings, histogram: Histogram | null, disabled?: boolean }>()
const emit = defineEmits<{ change: [key: CurveKey, value: number] }>()

const SIZE = 100
const channel = ref<CurveChannel>('All')
const current = computed(() => CURVE_CHANNELS.find(c => c.id === channel.value)!)
const svg = useTemplateRef<SVGSVGElement>('svg')

const points = computed(() => CURVE_POINTS.map((p) => {
  const key = curveKey(channel.value, p.id)
  const value = props.settings[key]
  return { ...p, key, value, cx: p.x * SIZE, cy: SIZE - Math.min(1, Math.max(0, p.x + value / 100)) * SIZE }
}))
const line = computed(() => {
  const curve = curveFunction(props.settings, channel.value)
  return Array.from({ length: 65 }, (_, i) => `${i ? 'L' : 'M'}${((i / 64) * SIZE).toFixed(1)},${(SIZE - curve(i / 64) * SIZE).toFixed(1)}`).join(' ')
})
const background = computed(() => {
  const h = props.histogram
  if (!h) return ''
  const bins = { All: h.luma, Red: h.r, Green: h.g, Blue: h.b }[channel.value]
  const peak = Math.max(1, ...bins)
  return `M0,${SIZE} ${[...bins].map((v, i) => `L${((i / (bins.length - 1)) * SIZE).toFixed(1)},${(SIZE - Math.sqrt(v / peak) * SIZE).toFixed(1)}`).join(' ')} L${SIZE},${SIZE} Z`
})

const set = (key: CurveKey, value: number) =>
  emit('change', key, Math.round(Math.min(CURVE_LIMIT, Math.max(-CURVE_LIMIT, value))))

const dragging = ref<typeof CURVE_POINTS[number] | null>(null)
const place = (event: PointerEvent) => {
  const box = svg.value!.getBoundingClientRect()
  return {
    x: (event.clientX - box.left) / box.width,
    y: Math.min(1, Math.max(0, 1 - (event.clientY - box.top) / box.height)),
  }
}
const onMove = (event: PointerEvent) => {
  if (dragging.value) set(curveKey(channel.value, dragging.value.id), (place(event).y - dragging.value.x) * 100)
}
const onDown = (event: PointerEvent) => {
  if (props.disabled) return
  const { x } = place(event)
  dragging.value = CURVE_POINTS[Math.min(4, Math.max(0, Math.round(x * 4)))]!
  svg.value!.setPointerCapture(event.pointerId)
  onMove(event)
}
const onKey = (event: KeyboardEvent, key: CurveKey, value: number) => {
  const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[event.key]
  if (props.disabled || (!step && event.key !== 'Home')) return
  event.preventDefault()
  set(key, step ? value + step : 0)
}
</script>

<template>
  <div class="space-y-2">
    <div class="flex gap-1" role="radiogroup" aria-label="カーブの色">
      <button
        v-for="c in CURVE_CHANNELS"
        :key="c.id"
        type="button"
        role="radio"
        :aria-checked="channel === c.id"
        class="flex-1 rounded-md border py-1 text-sm"
        :class="channel === c.id ? 'border-line bg-line text-ink' : 'border-transparent text-dim hover:text-ink'"
        @click="channel = c.id"
      >
        {{ c.label }}
      </button>
    </div>
    <div class="mx-auto w-48 px-2 py-2 wide:w-full">
      <svg
        ref="svg"
        :viewBox="`0 0 ${SIZE} ${SIZE}`"
        class="block aspect-square w-full touch-none overflow-visible rounded bg-stage"
        :class="disabled ? 'opacity-40' : 'cursor-ns-resize'"
        role="group"
        :aria-label="`トーンカーブ（${current.label}）`"
        @pointerdown="onDown"
        @pointermove="onMove"
        @pointerup="dragging = null"
        @pointercancel="dragging = null"
      >
        <path :d="background" :fill="current.color" fill-opacity="0.18" />
        <path d="M25,0V100 M50,0V100 M75,0V100 M0,25H100 M0,50H100 M0,75H100" stroke="#fff" stroke-opacity="0.08" stroke-width="0.5" />
        <path d="M0,100 L100,0" stroke="#fff" stroke-opacity="0.2" stroke-width="0.5" stroke-dasharray="2 2" />
        <path :d="line" fill="none" :stroke="current.color" stroke-width="1.2" />
        <circle
          v-for="p in points"
          :key="p.key"
          :cx="p.cx"
          :cy="p.cy"
          r="2.6"
          fill="#fff"
          class="outline-none focus-visible:stroke-accent focus-visible:stroke-2"
          role="slider"
          :tabindex="disabled ? -1 : 0"
          :aria-label="`カーブ ${current.label}の${p.label}`"
          :aria-valuemin="-CURVE_LIMIT"
          :aria-valuemax="CURVE_LIMIT"
          :aria-valuenow="p.value"
          @keydown="onKey($event, p.key, p.value)"
          @dblclick="!disabled && set(p.key, 0)"
        />
      </svg>
    </div>
    <p class="text-xs text-dim">点を上下に動かします。左が暗い所、右が明るい所です。ダブルクリックで元に戻ります。</p>
  </div>
</template>

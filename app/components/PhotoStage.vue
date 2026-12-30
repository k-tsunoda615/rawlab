<script setup lang="ts">
export type ViewMode = 'single' | 'split' | 'side'

const props = defineProps<{
  /** プレビュー画像の大きさ。写真がなければnull */
  size: { width: number, height: number } | null
  mode: ViewMode
  /** 押している間の「調整前」表示 */
  comparing: boolean
  label: string
}>()

const stage = useTemplateRef<HTMLDivElement>('stage')
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const before = useTemplateRef<HTMLCanvasElement>('before')
defineExpose({ canvas, before })

const box = ref({ width: 0, height: 0 })
let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    if (entry) box.value = { width: entry.contentRect.width, height: entry.contentRect.height }
  })
  if (stage.value) observer.observe(stage.value)
})
onBeforeUnmount(() => observer?.disconnect())

const GAP = 12

const fit = (width: number, height: number) => {
  if (!props.size || width <= 0 || height <= 0) return { width: 0, height: 0 }
  const scale = Math.min(width / props.size.width, height / props.size.height)
  return { width: Math.floor(props.size.width * scale), height: Math.floor(props.size.height * scale) }
}

/** 調整後(after)と調整前(before)の置き場所 */
const layout = computed(() => {
  const { width, height } = box.value
  if (props.mode === 'side') {
    const across = fit((width - GAP) / 2, height)
    const stacked = fit(width, (height - GAP) / 2)
    const horizontal = across.width * across.height >= stacked.width * stacked.height
    const one = horizontal ? across : stacked
    const totalW = horizontal ? one.width * 2 + GAP : one.width
    const totalH = horizontal ? one.height : one.height * 2 + GAP
    const left = (width - totalW) / 2
    const top = (height - totalH) / 2
    return {
      before: { left, top, ...one },
      after: horizontal ? { left: left + one.width + GAP, top, ...one } : { left, top: top + one.height + GAP, ...one },
      horizontal,
    }
  }
  const one = fit(width, height)
  const place = { left: (width - one.width) / 2, top: (height - one.height) / 2, ...one }
  return { before: place, after: place, horizontal: true }
})

const px = (r: { left: number, top: number, width: number, height: number }) => ({
  left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
})

// 分割表示の境目(左から何割を調整前にするか)
const split = ref(0.5)
const dragging = ref(false)
const moveSplit = (event: PointerEvent) => {
  const rect = layout.value.after
  const stageRect = stage.value?.getBoundingClientRect()
  if (!stageRect || rect.width <= 0) return
  split.value = Math.min(1, Math.max(0, (event.clientX - stageRect.left - rect.left) / rect.width))
}
const onPointerDown = (event: PointerEvent) => {
  dragging.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  moveSplit(event)
}
const onKey = (event: KeyboardEvent) => {
  const step = event.shiftKey ? 0.1 : 0.02
  if (event.key === 'ArrowLeft') split.value = Math.max(0, split.value - step)
  else if (event.key === 'ArrowRight') split.value = Math.min(1, split.value + step)
  else return
  event.preventDefault()
}

const beforeStyle = computed(() => {
  const style: Record<string, string> = px(layout.value.before)
  if (props.mode === 'split') style.clipPath = `inset(0 ${(1 - split.value) * 100}% 0 0)`
  return style
})
const showBefore = computed(() => !!props.size && props.mode !== 'single' && !props.comparing)
</script>

<template>
  <div ref="stage" class="relative h-full w-full select-none">
    <canvas
      v-show="size"
      ref="canvas"
      class="absolute"
      :style="px(layout.after)"
      role="img"
      :aria-label="label"
    />
    <canvas
      v-show="showBefore"
      ref="before"
      class="pointer-events-none absolute"
      :style="beforeStyle"
      aria-hidden="true"
    />
    <template v-if="size && !comparing">
      <template v-if="mode === 'split'">
        <div
          class="absolute z-10 w-8 -translate-x-1/2 cursor-ew-resize touch-none"
          :style="{ left: `${layout.after.left + layout.after.width * split}px`, top: `${layout.after.top}px`, height: `${layout.after.height}px` }"
          role="slider"
          tabindex="0"
          aria-label="調整前と調整後の境目"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="Math.round(split * 100)"
          @pointerdown="onPointerDown"
          @pointermove="dragging && moveSplit($event)"
          @pointerup="dragging = false"
          @pointercancel="dragging = false"
          @keydown="onKey"
        >
          <div class="mx-auto h-full w-0.5 bg-ink/80 shadow-[0_0_0_1px_rgba(0,0,0,0.4)]" />
          <div class="absolute top-1/2 left-1/2 grid size-7 -translate-1/2 place-items-center rounded-full border border-black/40 bg-ink text-xs text-black">
            ⇆
          </div>
        </div>
        <span class="tag" :style="{ left: `${layout.after.left + 8}px`, top: `${layout.after.top + 8}px` }">調整前</span>
        <span class="tag" :style="{ left: `${layout.after.left + layout.after.width - 8}px`, top: `${layout.after.top + 8}px`, transform: 'translateX(-100%)' }">調整後</span>
      </template>
      <template v-else-if="mode === 'side'">
        <span class="tag" :style="{ left: `${layout.before.left + 8}px`, top: `${layout.before.top + 8}px` }">調整前</span>
        <span class="tag" :style="{ left: `${layout.after.left + 8}px`, top: `${layout.after.top + 8}px` }">調整後</span>
      </template>
    </template>
    <span
      v-if="size && comparing"
      class="tag"
      :style="{ left: `${layout.after.left + 8}px`, top: `${layout.after.top + 8}px` }"
    >調整前</span>
  </div>
</template>

<style scoped>
.tag {
  position: absolute;
  z-index: 5;
  pointer-events: none;
  border-radius: 4px;
  background: rgb(0 0 0 / 0.6);
  padding: 2px 8px;
  font-size: 12px;
  white-space: nowrap;
  color: var(--color-ink);
}
</style>

<script setup lang="ts">
import { clampRect, type NormalizedRect } from '~/utils/geometry'

const props = defineProps<{
  /** 枠を重ねる画像の、画面上の大きさ(CSSピクセル) */
  frame: { width: number, height: number }
  /** 画素で見た縦横比(幅÷高さ)。null なら自由 */
  aspect: number | null
}>()
const rect = defineModel<NormalizedRect>({ required: true })

type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const HANDLES: Exclude<Handle, 'move'>[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const MIN = 0.05
const HANDLE_LABELS: Record<Exclude<Handle, 'move'>, string> = { nw: '左上', n: '上', ne: '右上', e: '右', se: '右下', s: '下', sw: '左下', w: '左' }

let drag: { handle: Handle, startX: number, startY: number, start: NormalizedRect } | null = null

const onDown = (handle: Handle, event: PointerEvent) => {
  event.preventDefault()
  event.stopPropagation()
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  drag = { handle, startX: event.clientX, startY: event.clientY, start: { ...rect.value } }
}

/** 縦横比を保ったまま、動かした角の反対側を固定して大きさを変える */
const resize = (start: NormalizedRect, handle: Exclude<Handle, 'move'>, dx: number, dy: number): NormalizedRect => {
  let left = start.x
  let top = start.y
  let right = start.x + start.width
  let bottom = start.y + start.height
  if (handle.includes('w')) left = Math.min(right - MIN, Math.max(0, left + dx))
  if (handle.includes('e')) right = Math.max(left + MIN, Math.min(1, right + dx))
  if (handle.includes('n')) top = Math.min(bottom - MIN, Math.max(0, top + dy))
  if (handle.includes('s')) bottom = Math.max(top + MIN, Math.min(1, bottom + dy))
  let next = { x: left, y: top, width: right - left, height: bottom - top }
  if (props.aspect) {
    // 正規化座標での縦横比
    const ratio = props.aspect * props.frame.height / props.frame.width
    const horizontalOnly = handle === 'e' || handle === 'w'
    const verticalOnly = handle === 'n' || handle === 's'
    let width = next.width
    let height = next.height
    if (horizontalOnly) height = width / ratio
    else if (verticalOnly) width = height * ratio
    else if (width / height > ratio) width = height * ratio
    else height = width / ratio
    // 枠の外にはみ出すなら、収まるまで縮める
    const anchorX = handle.includes('w') ? right : handle.includes('e') ? left : start.x + start.width / 2
    const anchorY = handle.includes('n') ? bottom : handle.includes('s') ? top : start.y + start.height / 2
    const roomX = handle.includes('w') ? anchorX : handle.includes('e') ? 1 - anchorX : 2 * Math.min(anchorX, 1 - anchorX)
    const roomY = handle.includes('n') ? anchorY : handle.includes('s') ? 1 - anchorY : 2 * Math.min(anchorY, 1 - anchorY)
    const shrink = Math.min(1, roomX / width, roomY / height)
    width *= shrink
    height *= shrink
    const x = handle.includes('w') ? anchorX - width : handle.includes('e') ? anchorX : anchorX - width / 2
    const y = handle.includes('n') ? anchorY - height : handle.includes('s') ? anchorY : anchorY - height / 2
    next = { x, y, width, height }
  }
  return clampRect(next, Math.min(MIN, next.width, next.height))
}

const onMove = (event: PointerEvent) => {
  if (!drag || props.frame.width <= 0) return
  const dx = (event.clientX - drag.startX) / props.frame.width
  const dy = (event.clientY - drag.startY) / props.frame.height
  const { start, handle } = drag
  rect.value = handle === 'move'
    ? { ...start, x: Math.min(1 - start.width, Math.max(0, start.x + dx)), y: Math.min(1 - start.height, Math.max(0, start.y + dy)) }
    : resize(start, handle, dx, dy)
}
const onUp = () => {
  drag = null
}

const onKey = (event: KeyboardEvent) => {
  const step = event.shiftKey ? 0.05 : 0.01
  const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
  const move = moves[event.key]
  if (!move) return
  event.preventDefault()
  const r = rect.value
  rect.value = clampRect({ ...r, x: r.x + move[0], y: r.y + move[1] }, Math.min(MIN, r.width, r.height))
}

const box = computed(() => ({
  left: `${rect.value.x * 100}%`,
  top: `${rect.value.y * 100}%`,
  width: `${rect.value.width * 100}%`,
  height: `${rect.value.height * 100}%`,
}))
const handleStyle = (h: string) => ({
  left: h.includes('w') ? '0%' : h.includes('e') ? '100%' : '50%',
  top: h.includes('n') ? '0%' : h.includes('s') ? '100%' : '50%',
  cursor: `${h}-resize`,
})
</script>

<template>
  <!-- 枠の外の影と、端のつまみの外側を切り落とす。hidden だと、はみ出したつまみの分だけ中身が横にずれて動くので clip にする -->
  <div class="absolute inset-0 overflow-clip" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp">
    <div
      class="crop absolute touch-none cursor-move outline-none"
      :style="box"
      role="group"
      tabindex="0"
      aria-label="切り抜く範囲。ドラッグか矢印キーで動かす"
      @pointerdown="onDown('move', $event)"
      @keydown="onKey"
    >
      <div class="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
        <div v-for="n in 9" :key="n" class="border-[0.5px] border-white/30" />
      </div>
      <div
        v-for="h in HANDLES"
        :key="h"
        class="absolute z-10 size-6 pointer-coarse:size-10 -translate-1/2 touch-none"
        :style="handleStyle(h)"
        :aria-label="`切り抜きの${HANDLE_LABELS[h]}の辺・角`"
        @pointerdown="onDown(h, $event)"
      >
        <div class="absolute top-1/2 left-1/2 size-3 -translate-1/2 rounded-sm border border-black/50 bg-ink" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.crop {
  box-shadow: 0 0 0 9999px rgb(0 0 0 / 0.55);
  border: 1px solid rgb(255 255 255 / 0.9);
}
.crop:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
</style>

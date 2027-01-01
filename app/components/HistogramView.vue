<script setup lang="ts">
import type { Histogram } from '~/utils/histogram'

const props = defineProps<{ histogram: Histogram | null }>()

const WIDTH = 256
const HEIGHT = 72

/** 端の極端な山で全体がつぶれないよう、平方根で縦を圧縮する */
const path = (bins: Uint32Array, peak: number) => {
  const step = WIDTH / (bins.length - 1)
  const points = [...bins].map((v, i) => `${(i * step).toFixed(1)},${(HEIGHT - Math.sqrt(v / peak) * HEIGHT).toFixed(1)}`)
  return `M0,${HEIGHT} L${points.join(' L')} L${WIDTH},${HEIGHT} Z`
}

const paths = computed(() => {
  const h = props.histogram
  if (!h) return null
  const peak = Math.max(1, ...h.r, ...h.g, ...h.b)
  return { r: path(h.r, peak), g: path(h.g, peak), b: path(h.b, peak) }
})

const percent = (v: number) => (v >= 0.001 ? `${(v * 100).toFixed(1)}%` : '0%')
</script>

<template>
  <figure class="space-y-1">
    <svg
      :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
      preserveAspectRatio="none"
      class="block h-11 w-full wide:h-18 rounded bg-stage"
      role="img"
      :aria-label="histogram ? `ヒストグラム。白飛び ${percent(histogram.clippedHighlights)}、黒つぶれ ${percent(histogram.clippedShadows)}` : 'ヒストグラム'"
    >
      <g v-if="paths" style="mix-blend-mode: screen">
        <path :d="paths.r" fill="#d0473f" fill-opacity="0.75" />
        <path :d="paths.g" fill="#4fae55" fill-opacity="0.75" />
        <path :d="paths.b" fill="#4f7fd6" fill-opacity="0.75" />
      </g>
    </svg>
    <figcaption v-if="histogram" class="flex justify-between text-xs tabular-nums text-dim">
      <span :class="histogram.clippedShadows > 0.01 && 'text-accent'">黒つぶれ {{ percent(histogram.clippedShadows) }}</span>
      <span :class="histogram.clippedHighlights > 0.01 && 'text-accent'">白飛び {{ percent(histogram.clippedHighlights) }}</span>
    </figcaption>
  </figure>
</template>

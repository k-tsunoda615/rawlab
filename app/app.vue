<script setup lang="ts">
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const { settings, initial, photo, status, error, comparing, open, save, reset } = useDevelop(canvas)

const longEdge = ref(4096)
const quality = ref(90)
const dragging = ref(false)
const disabled = computed(() => !photo.value || status.value !== 'idle')

const onPick = (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) open(file)
}
const onDrop = (event: DragEvent) => {
  dragging.value = false
  const file = event.dataTransfer?.files[0]
  if (file) open(file)
}

const details = computed(() => {
  if (!photo.value) return ''
  const { image, info } = photo.value
  const shutter = info.shutter >= 0.4 ? `${Number(info.shutter.toFixed(1))}秒` : `1/${Math.round(1 / info.shutter)}秒`
  return [
    info.camera,
    `${image.width}×${image.height}`,
    info.focalLength > 0 && `${Math.round(info.focalLength)}mm`,
    info.aperture > 0 && `f/${Number(info.aperture.toFixed(1))}`,
    info.shutter > 0 && shutter,
    info.iso > 0 && `ISO ${Math.round(info.iso)}`,
  ].filter(Boolean).join('  ')
})
</script>

<template>
  <div
    class="flex h-dvh flex-col md:flex-row"
    @dragover.prevent="dragging = true"
    @dragleave.self="dragging = false"
    @drop.prevent="onDrop"
  >
    <main class="relative flex min-h-0 flex-1 flex-col" :class="dragging && 'ring-2 ring-inset ring-accent'">
      <div class="relative min-h-0 flex-1 p-3 md:p-6">
        <canvas
          v-show="photo"
          ref="canvas"
          class="h-full w-full object-contain"
          role="img"
          :aria-label="photo ? `${photo.name} のプレビュー` : undefined"
        />
        <div v-if="!photo" class="absolute inset-0 grid place-items-center p-6">
          <p v-if="status === 'loading'" role="status">RAWを現像しています…</p>
          <div v-else class="max-w-md text-center">
            <h1 class="text-2xl font-semibold">RAWファイルを開く</h1>
            <p class="mt-3 text-balance text-dim">
              写真は端末内だけで処理し、外部には送信しません。
            </p>
            <label class="mt-6 inline-block cursor-pointer rounded-md bg-accent px-5 py-2.5 font-semibold text-black focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
              ファイルを選ぶ
              <input type="file" class="sr-only" data-testid="file" @change="onPick">
            </label>
            <p class="mt-3 hidden text-sm text-dim md:block">ここにドロップしても開けます</p>
          </div>
        </div>
      </div>
      <p v-if="error" role="alert" class="mx-3 mb-3 rounded-md bg-[#5a2a24] px-4 py-3 text-sm">{{ error }}</p>
      <div v-if="photo" class="flex items-center gap-3 border-t border-line px-4 py-2 text-sm">
        <div class="min-w-0 flex-1">
          <p class="truncate">{{ photo.name }}</p>
          <p class="truncate text-dim">{{ details }}</p>
        </div>
        <button
          type="button"
          class="shrink-0 touch-none select-none rounded-md border border-line px-3 py-1.5 active:bg-line"
          :aria-pressed="comparing"
          @pointerdown="comparing = true"
          @pointerup="comparing = false"
          @pointerleave="comparing = false"
          @pointercancel="comparing = false"
          @keydown.space.prevent="comparing = true"
          @keyup.space="comparing = false"
          @blur="comparing = false"
          @contextmenu.prevent
        >
          押して調整前
        </button>
        <label class="shrink-0 cursor-pointer rounded-md border border-line px-3 py-1.5 focus-within:outline-2 focus-within:outline-accent">
          別の写真
          <input type="file" class="sr-only" :disabled="status !== 'idle'" @change="onPick">
        </label>
      </div>
    </main>

    <aside class="flex max-h-[48dvh] shrink-0 flex-col border-t border-line bg-panel md:max-h-none md:w-80 md:border-t-0 md:border-l">
      <div class="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">
        <section class="space-y-3" aria-labelledby="light">
          <div class="flex items-center justify-between">
            <h2 id="light" class="font-semibold">明るさ</h2>
            <button type="button" class="text-sm text-dim hover:text-ink disabled:opacity-40" :disabled="disabled" @click="reset">
              すべて元に戻す
            </button>
          </div>
          <AdjustSlider v-model="settings.exposure" label="露出" :min="-5" :max="5" :step="0.05" :initial="initial.exposure" :disabled="disabled" />
          <AdjustSlider v-model="settings.highlights" label="ハイライト" :disabled="disabled" />
          <AdjustSlider v-model="settings.shadows" label="シャドウ" :disabled="disabled" />
          <AdjustSlider v-model="settings.contrast" label="コントラスト" :disabled="disabled" />
        </section>
        <section class="space-y-3 border-t border-line pt-5" aria-labelledby="color">
          <h2 id="color" class="font-semibold">色</h2>
          <AdjustSlider v-model="settings.temperature" label="色温度" track="#5b8fd6, #777, #dba03f" :disabled="disabled" />
          <AdjustSlider v-model="settings.tint" label="色かぶり" track="#57a65c, #777, #c25fb4" :disabled="disabled" />
          <AdjustSlider v-model="settings.saturation" label="彩度" :disabled="disabled" />
        </section>
      </div>
      <form class="border-t border-line p-5" @submit.prevent="save({ longEdge, quality: quality / 100 })">
        <div class="flex gap-3 text-sm">
          <label class="flex-1">
            <span class="text-dim">長辺</span>
            <select v-model.number="longEdge" class="mt-1 block w-full rounded-md border border-line bg-stage px-2 py-1.5">
              <option :value="100000">元のサイズ</option>
              <option :value="4096">4096px</option>
              <option :value="2048">2048px</option>
            </select>
          </label>
          <label class="flex-1">
            <span class="text-dim">画質</span>
            <select v-model.number="quality" class="mt-1 block w-full rounded-md border border-line bg-stage px-2 py-1.5">
              <option :value="95">高い（95）</option>
              <option :value="90">標準（90）</option>
              <option :value="80">軽い（80）</option>
            </select>
          </label>
        </div>
        <button type="submit" data-testid="export" class="mt-4 w-full rounded-md bg-accent py-2.5 font-semibold text-black disabled:opacity-40" :disabled="disabled">
          {{ status === 'exporting' ? '書き出しています…' : 'JPEGを書き出す' }}
        </button>
      </form>
    </aside>
  </div>
</template>

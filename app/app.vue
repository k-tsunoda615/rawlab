<script setup lang="ts">
import type { SettingKey } from '~/utils/adjustments'
import type { ViewMode } from '~/components/PhotoStage.vue'

const stage = useTemplateRef<{ canvas: HTMLCanvasElement | null, before: HTMLCanvasElement | null }>('stage')
const {
  settings, initial, photo, meta, metaOptions, status, error, comparing, histogram, hasSky,
  canUndo, canRedo, undo, redo, open, save, apply, natural, curved, reset,
} = useDevelop(computed(() => stage.value?.canvas), computed(() => stage.value?.before))

const longEdge = ref(4096)
const quality = ref(90)
const dragging = ref(false)
const view = ref<ViewMode>('single')
const tab = ref<'adjust' | 'info'>('adjust')
const disabled = computed(() => !photo.value || status.value !== 'idle')

const VIEWS: { value: ViewMode, label: string, hint: string }[] = [
  { value: 'single', label: '1枚', hint: '調整後だけを表示' },
  { value: 'split', label: '分割', hint: '境目を動かして調整前と比べる' },
  { value: 'side', label: '並べる', hint: '調整前と調整後を並べる' },
]
const lightAdjustments = ADJUSTMENTS.filter(a => a.group === 'light')
const colorAdjustments = ADJUSTMENTS.filter(a => a.group === 'color')

const changes = computed(() => diffSettings(initial.value, { ...settings }))
// 細かい調整は折りたたみ、変えた件数だけを見せる
const detailGroups = computed(() => ([
  { group: 'clean', title: 'かすみとノイズ', note: 'ノイズ除去の効果は、縮小した画面では分かりにくく、元のサイズで書き出すとよく分かります。' },
  { group: 'sky', title: '空', note: photo.value && !hasSky.value ? 'この写真では空を見つけられませんでした。' : '' },
  { group: 'band', title: '色ごと', note: '青は空や海、緑は草木、オレンジは肌や砂に効きます。' },
] as const).map((g) => {
  const items = ADJUSTMENTS.filter(a => a.group === g.group)
  return { ...g, items, changed: changes.value.filter(c => items.some(a => a.key === c.key)).length }
}))
const curveChanged = computed(() => changes.value.filter(c => adjustmentOf(c.key).group === 'curve').length)
const revert = (key: SettingKey) => apply({ ...settings, [key]: initial.value[key] })

const outputSize = computed(() => {
  if (!photo.value) return ''
  const { width, height } = fitSize(photo.value.image.width, photo.value.image.height, longEdge.value)
  return `${width}×${height}`
})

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

const details = computed(() => (photo.value ? [cameraName(meta), shootingSummary(meta)].filter(Boolean).join('  ') : ''))

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
    && !(target instanceof HTMLInputElement && ['range', 'checkbox', 'radio'].includes(target.type))

// JIS配列のMacでは、調整前を見るキー（\）が ¥ として届く
const COMPARE_KEYS = ['\\', '¥']
const onKeydown = (event: KeyboardEvent) => {
  if (!photo.value || typing(event.target)) return
  const mod = event.metaKey || event.ctrlKey
  if (mod && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    if (event.shiftKey) redo()
    else undo()
  }
  else if (mod && event.key.toLowerCase() === 'y') {
    event.preventDefault()
    redo()
  }
  else if (COMPARE_KEYS.includes(event.key) && !mod) {
    comparing.value = true
  }
}
const onKeyup = (event: KeyboardEvent) => {
  if (COMPARE_KEYS.includes(event.key)) comparing.value = false
}
const onBlur = () => (comparing.value = false)
onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('keyup', onKeyup)
  window.addEventListener('blur', onBlur)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('keyup', onKeyup)
  window.removeEventListener('blur', onBlur)
})
</script>

<template>
  <div
    class="flex h-dvh flex-col"
    @dragover.prevent="dragging = true"
    @dragleave.self="dragging = false"
    @drop.prevent="onDrop"
  >
    <header class="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-panel px-3 text-sm sm:gap-3">
      <span class="font-semibold tracking-wide">rawlab</span>
      <div v-if="photo" class="hidden min-w-0 flex-1 items-baseline gap-3 sm:flex">
        <span class="truncate">{{ photo.name }}</span>
        <span class="truncate text-xs text-dim">{{ details }}</span>
      </div>
      <div v-else class="flex-1" />

      <template v-if="photo">
        <div class="ml-auto flex items-center gap-1">
          <button type="button" class="icon-button" :disabled="disabled || !canUndo" title="取り消す（⌘Z / Ctrl+Z）" aria-label="取り消す" @click="undo">↶</button>
          <button type="button" class="icon-button" :disabled="disabled || !canRedo" title="やり直す（⇧⌘Z / Ctrl+Y）" aria-label="やり直す" @click="redo">↷</button>
        </div>
        <div class="flex shrink-0 whitespace-nowrap rounded-md border border-line p-0.5" role="radiogroup" aria-label="比べ方">
          <button
            v-for="v in VIEWS"
            :key="v.value"
            type="button"
            role="radio"
            class="rounded px-1.5 py-1 sm:px-2.5"
            :class="view === v.value ? 'bg-line text-ink' : 'text-dim hover:text-ink'"
            :aria-checked="view === v.value"
            :title="v.hint"
            @click="view = v.value"
          >
            {{ v.label }}
          </button>
        </div>
        <button
          type="button"
          class="hidden shrink-0 touch-none select-none rounded-md border border-line px-3 py-1.5 active:bg-line sm:block"
          :aria-pressed="comparing"
          title="押している間、調整前を表示（\ キーでも可）"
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
      </template>
      <label
        class="shrink-0 cursor-pointer rounded-md border border-line px-2 py-1.5 sm:px-3 focus-within:outline-2 focus-within:outline-accent"
        :class="photo ? '' : 'ml-auto'"
      >
        {{ photo ? '別の写真' : '開く' }}
        <input type="file" class="sr-only" :disabled="status !== 'idle'" @change="onPick">
      </label>
    </header>

    <div class="flex min-h-0 flex-1 flex-col md:flex-row">
      <main class="relative flex min-h-0 flex-1 flex-col" :class="dragging && 'ring-2 ring-inset ring-accent'">
        <div class="relative min-h-0 flex-1 p-3 md:p-6">
          <PhotoStage
            ref="stage"
            :size="photo?.preview ?? null"
            :mode="view"
            :comparing="comparing"
            :label="photo ? `${photo.name} のプレビュー` : ''"
          />
          <div v-if="!photo" class="absolute inset-0 grid place-items-center p-6">
            <div v-if="status === 'loading'" role="status" class="flex flex-col items-center gap-3">
              <span class="size-8 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden="true" />
              RAWを現像しています…
            </div>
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
          <div v-if="status === 'exporting'" class="absolute inset-x-0 top-4 flex justify-center" role="status">
            <span class="rounded-full bg-black/70 px-4 py-1.5 text-sm">JPEGを書き出しています…</span>
          </div>
        </div>
        <div v-if="error" role="alert" class="mx-3 mb-3 flex items-start gap-3 rounded-md bg-[#5a2a24] px-4 py-3 text-sm">
          <p class="flex-1">{{ error }}</p>
          <button type="button" class="text-dim hover:text-ink" aria-label="エラーを閉じる" @click="error = ''">×</button>
        </div>
      </main>

      <aside class="flex max-h-[52dvh] shrink-0 flex-col border-t border-line bg-panel md:max-h-none md:w-84 md:border-t-0 md:border-l">
        <div class="flex border-b border-line text-sm" role="tablist" aria-label="パネル">
          <button
            v-for="t in [{ value: 'adjust', label: '調整' }, { value: 'info', label: '情報' }] as const"
            :key="t.value"
            type="button"
            role="tab"
            class="flex-1 border-b-2 py-2.5"
            :class="tab === t.value ? 'border-accent text-ink' : 'border-transparent text-dim hover:text-ink'"
            :aria-selected="tab === t.value"
            @click="tab = t.value"
          >
            {{ t.label }}
          </button>
        </div>

        <div v-show="tab === 'adjust'" class="min-h-0 flex-1 space-y-6 overflow-y-auto p-5" role="tabpanel">
          <HistogramView :histogram="photo ? histogram : null" />
          <div>
            <button
              type="button"
              class="w-full rounded-md border border-accent py-2 font-semibold text-accent hover:bg-accent hover:text-black disabled:opacity-40"
              :disabled="disabled"
              @click="apply(natural())"
            >
              目で見た印象に近づける
            </button>
            <p class="mt-2 text-xs text-dim">明暗差・かすみ・ノイズ・空の色を、写真に合わせてまとめて整えます。</p>
            <button
              type="button"
              class="mt-3 w-full rounded-md border border-line py-2 text-sm hover:bg-line disabled:opacity-40"
              :disabled="disabled"
              @click="apply(curved())"
            >
              カーブを自動で整える
            </button>
            <p class="mt-2 text-xs text-dim">RGBのヒストグラムから、明暗の幅と色かぶりを整えます。</p>
          </div>
          <AskAdjust
            :natural="natural"
            :curved="curved"
            :settings="settings"
            :initial="initial"
            :histogram="histogram"
            :has-sky="hasSky"
            :disabled="disabled"
            @apply="apply"
          />
          <section class="space-y-3 border-t border-line pt-5" aria-labelledby="light">
            <div class="flex items-center justify-between">
              <h2 id="light" class="font-semibold">明るさ</h2>
              <button type="button" class="text-sm text-dim hover:text-ink disabled:opacity-40" :disabled="disabled || !changes.length" @click="reset">
                すべて元に戻す
              </button>
            </div>
            <AdjustSlider
              v-for="a in lightAdjustments"
              :key="a.key"
              v-model="settings[a.key]"
              :label="a.label"
              :min="a.min"
              :max="a.max"
              :step="a.step"
              :initial="initial[a.key]"
              :disabled="disabled"
            />
          </section>
          <section class="space-y-3 border-t border-line pt-5" aria-labelledby="color">
            <h2 id="color" class="font-semibold">色</h2>
            <AdjustSlider
              v-for="a in colorAdjustments"
              :key="a.key"
              v-model="settings[a.key]"
              :label="a.label"
              :min="a.min"
              :max="a.max"
              :step="a.step"
              :track="a.track"
              :initial="initial[a.key]"
              :disabled="disabled"
            />
          </section>
          <details class="border-t border-line pt-5">
            <summary class="cursor-pointer font-semibold">
              トーンカーブ
              <span v-if="curveChanged" class="ml-1 text-sm font-normal text-accent">{{ curveChanged }}件変更</span>
            </summary>
            <CurveEditor
              class="mt-3"
              :settings="settings"
              :histogram="photo ? histogram : null"
              :disabled="disabled"
              @change="(key, value) => { settings[key] = value }"
            />
          </details>
          <details v-for="g in detailGroups" :key="g.title" class="border-t border-line pt-5">
            <summary class="cursor-pointer font-semibold">
              {{ g.title }}
              <span v-if="g.changed" class="ml-1 text-sm font-normal text-accent">{{ g.changed }}件変更</span>
            </summary>
            <div class="mt-3 space-y-3">
              <p v-if="g.note" class="text-sm text-dim">{{ g.note }}</p>
              <AdjustSlider
                v-for="a in g.items"
                :key="a.key"
                v-model="settings[a.key]"
                :label="a.label"
                :min="a.min"
                :max="a.max"
                :step="a.step"
                :track="a.track"
                :initial="initial[a.key]"
                :disabled="disabled || (a.group === 'sky' && !hasSky)"
              />
            </div>
          </details>
          <section class="space-y-2 border-t border-line pt-5" aria-labelledby="changes">
            <h2 id="changes" class="font-semibold">変更点</h2>
            <ChangeList v-if="changes.length" :changes="changes" revertable :disabled="disabled" @revert="revert" />
            <p v-else class="text-sm text-dim">開いた直後から変えた項目がここに並びます。</p>
          </section>
        </div>

        <div v-show="tab === 'info'" class="min-h-0 flex-1 overflow-y-auto p-5" role="tabpanel">
          <MetaPanel v-if="photo" :meta="meta" :options="metaOptions" :size="photo.image" :disabled="status !== 'idle'" />
          <p v-else class="text-sm text-dim">写真を開くと、撮影情報を確認・編集できます。</p>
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
          <p v-if="photo" class="mt-2 text-xs text-dim tabular-nums">
            {{ outputSize }}・{{ metaOptions.include ? (metaOptions.includeGps && meta.gps ? '撮影情報と位置情報を残す' : '撮影情報を残す') : 'メタ情報なし' }}
          </p>
          <button type="submit" data-testid="export" class="mt-3 w-full rounded-md bg-accent py-2.5 font-semibold text-black disabled:opacity-40" :disabled="disabled">
            {{ status === 'exporting' ? '書き出しています…' : 'JPEGを書き出す' }}
          </button>
        </form>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { SettingKey } from '~/utils/adjustments'
import type { ViewMode } from '~/components/PhotoStage.vue'

import { ANGLE_LIMIT, defaultGeometry, fitAspect, geometrySize, rotateCrop, straightenedSize } from '~/utils/geometry'
import {
  CUSTOM_MAX, CUSTOM_MIN, FORMATS, LONG_EDGE_CHOICES, WEBP_MAX_EDGE,
  canEncode, limitLongEdge, resolveLongEdge, type ExportFormat, type ExportOptions, type LongEdgeChoice,
} from '~/utils/exportFormat'

const stage = useTemplateRef<{
  canvas: HTMLCanvasElement | null
  before: HTMLCanvasElement | null
  zoom: HTMLCanvasElement | null
  box: { width: number, height: number }
}>('stage')
const develop = useDevelop({
  canvas: computed(() => stage.value?.canvas),
  before: computed(() => stage.value?.before),
  zoom: computed(() => stage.value?.zoom),
  box: computed(() => stage.value?.box),
})
const {
  settings, initial, photo, meta, metaOptions, status, error, comparing, histogram, hasSky,
  geometry, editingCrop, zoom, zoomSize, preparing, hasGeometry, clipWarning,
  canUndo, canRedo, undo, redo, save, apply, natural, curved, reset,
  toggleZoom, closeZoom, panZoom,
} = develop
const library = useLibrary(develop)
const { entries, activeId, active, exportable, clipboard, presets, batch, switching } = library
const busy = computed(() => status.value !== 'idle' || batch.running || switching.value)
const presetName = ref('')
const chosenPreset = ref('')
const savePreset = async () => {
  await library.savePreset(presetName.value)
  chosenPreset.value = presetName.value.trim()
  presetName.value = ''
}
const applyChosenPreset = () => {
  const preset = presets.value.find(p => p.name === chosenPreset.value)
  if (preset) library.applyPreset(preset)
}

const longEdgeChoice = ref<LongEdgeChoice>('4096')
const customLongEdge = ref(3000)
const quality = ref(90)
const format = ref<ExportFormat>('jpeg')
/** WebPを作れないブラウザ(Safari、iPhone・iPadのブラウザ)では選べなくする */
const webpSupported = ref(true)
onMounted(async () => {
  webpSupported.value = await canEncode('webp')
  if (!webpSupported.value && format.value === 'webp') format.value = 'jpeg'
})
/** 自由入力が範囲外なら null。書き出せなくする */
const longEdge = computed(() => resolveLongEdge(longEdgeChoice.value, customLongEdge.value))
const exportOptions = computed<ExportOptions | null>(() =>
  longEdge.value === null ? null : { longEdge: longEdge.value, quality: quality.value / 100, format: format.value })
const exportLabel = computed(() => `${FORMATS[format.value].label}を書き出す`)
const dragging = ref(false)
const view = ref<ViewMode>('single')
const TABS = [{ value: 'adjust', label: '調整' }, { value: 'crop', label: '切り抜き' }, { value: 'info', label: '情報' }] as const
const EXPORT_TAB = { value: 'export', label: '書き出し' } as const
type Tab = (typeof TABS)[number]['value'] | 'export'
const tab = ref<Tab>('adjust')
const disabled = computed(() => !photo.value || busy.value)

// スマホでは、調整も書き出しも1つのシートに入れて切り替える。広い画面では書き出しの欄を常に出す
const sheet = useSheet()
const { compact } = sheet
const compactTabs = [...TABS, EXPORT_TAB]
/** 写真を切り替えている間は、シートを開いたままにする */
const sheetShown = computed(() => sheet.open.value && (!!photo.value || busy.value))
/** 今見えている欄。スマホでシートを閉じていれば null */
const panel = computed<Tab | null>(() => {
  if (!compact.value) return tab.value === 'export' ? 'adjust' : tab.value
  return sheetShown.value ? tab.value : null
})
/** 下に浮かせたボタンが、写真の表示にかぶるか。シートか写真の一覧が出ていれば、かぶるのはそちら */
const dockOverStage = computed(() => compact.value && entries.value.length === 1 && !sheetShown.value)
/** 下のボタン。開いている欄をもう一度押すと閉じる */
const pressTab = (value: Tab) => {
  if (panel.value === value) return sheet.close()
  tab.value = value
  sheet.show()
}

// 「切り抜き」の欄を開いている間は枠を編集する。閉じると切り抜いた結果を表示する
watch(panel, (value) => {
  editingCrop.value = value === 'crop'
  if (value === 'crop') closeZoom()
})
watch(photo, (value) => {
  if (!value) return
  editingCrop.value = panel.value === 'crop'
})

/** 画素で見た縦横比。null は自由 */
const aspectChoice = ref<'free' | 'original' | '1:1' | '4:5' | '3:2' | '16:9'>('free')
const portrait = ref(false)
const ASPECTS = [
  { value: 'free', label: '自由' },
  { value: 'original', label: '元の比率' },
  { value: '1:1', label: '1:1' },
  { value: '4:5', label: '4:5' },
  { value: '3:2', label: '3:2' },
  { value: '16:9', label: '16:9' },
] as const
/** 傾き補正後(切り抜き前)の大きさ。枠の縦横比の基準 */
const frame = computed(() => {
  if (!photo.value) return { width: 1, height: 1 }
  return straightenedSize(photo.value.image.width, photo.value.image.height, geometry)
})
const aspect = computed(() => {
  const choice = aspectChoice.value
  if (choice === 'free') return null
  const value = choice === 'original'
    ? Math.max(frame.value.width, frame.value.height) / Math.min(frame.value.width, frame.value.height)
    : (([w, h]) => w! / h!)(choice.split(':').map(Number))
  const landscape = frame.value.width >= frame.value.height
  // 正方形以外は、写真の向きに合わせる。「縦横を入れ替え」で逆にできる
  return value === 1 ? 1 : (landscape !== portrait.value ? Math.max(value, 1 / value) : Math.min(value, 1 / value))
})
watch(aspect, (value) => {
  geometry.crop = fitAspect(geometry.crop, value, frame.value)
})
const rotate = (clockwise: boolean) => {
  geometry.quarter = (geometry.quarter + (clockwise ? 1 : 3)) % 4
  geometry.crop = rotateCrop(geometry.crop, clockwise)
}
const resetGeometry = () => {
  Object.assign(geometry, defaultGeometry())
  aspectChoice.value = 'free'
  portrait.value = false
}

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
  { group: 'detail', title: 'シャープ', note: '輪郭をくっきりさせます。効き目は等倍表示（Z キー）で確かめてください。縮小した画面ではほとんど見えません。マスクを上げると、空や肌など平らな所にはかけません。' },
  { group: 'sky', title: '空', note: photo.value && !hasSky.value ? 'この写真では空を見つけられませんでした。' : '' },
  { group: 'band', title: '色ごと', note: '青は空や海、緑は草木、オレンジは肌や砂に効きます。' },
] as const).map((g) => {
  const items = ADJUSTMENTS.filter(a => a.group === g.group)
  return { ...g, items, changed: changes.value.filter(c => items.some(a => a.key === c.key)).length }
}))
const curveChanged = computed(() => changes.value.filter(c => adjustmentOf(c.key).group === 'curve').length)
const revert = (key: SettingKey) => apply({ ...settings, [key]: initial.value[key] })

/** 切り抜いたあとの大きさ */
const croppedSize = computed(() =>
  photo.value ? geometrySize(photo.value.image.width, photo.value.image.height, geometry) : null)
const outputSize = computed(() => {
  if (!croppedSize.value || longEdge.value === null) return ''
  const { width, height } = fitSize(croppedSize.value.width, croppedSize.value.height, limitLongEdge(longEdge.value, format.value))
  return `${width}×${height}`
})
/** 長辺の指定について、知らせておくこと */
const longEdgeNote = computed(() => {
  if (longEdge.value === null) return `${CUSTOM_MIN}〜${CUSTOM_MAX}の整数を入れてください`
  const source = croppedSize.value && Math.max(croppedSize.value.width, croppedSize.value.height)
  if (format.value === 'webp' && longEdge.value > WEBP_MAX_EDGE && (!source || source > WEBP_MAX_EDGE)) {
    return `WebPは長辺${WEBP_MAX_EDGE}pxまでなので、そこまで縮めます`
  }
  if (longEdgeChoice.value === 'custom' && source && longEdge.value > source) return '元より大きくはしません（元のまま書き出します）'
  return ''
})

const onPick = (event: Event) => {
  const input = event.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  if (files.length) void library.addFiles(files)
}
const onDrop = (event: DragEvent) => {
  dragging.value = false
  const files = [...(event.dataTransfer?.files ?? [])]
  if (files.length) void library.addFiles(files)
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
  else if (event.key.toLowerCase() === 'z' && !mod && !event.altKey) {
    toggleZoom()
  }
  else if (event.key === 'Escape' && zoom.active) {
    closeZoom()
  }
  else if (event.key.toLowerCase() === 'j' && !mod) {
    clipWarning.value = !clipWarning.value
  }
  else if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && event.altKey && entries.value.length > 1) {
    // Alt + 左右で前後の写真へ
    event.preventDefault()
    const index = entries.value.findIndex(e => e.id === activeId.value)
    const next = entries.value[(index + (event.key === 'ArrowRight' ? 1 : -1) + entries.value.length) % entries.value.length]
    if (next) void library.select(next.id)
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
    class="relative flex h-dvh flex-col overflow-hidden pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"
    @dragover.prevent="dragging = true"
    @dragleave.self="dragging = false"
    @drop.prevent="onDrop"
  >
    <header class="flex h-12 shrink-0 items-center gap-2 border-b border-line bg-panel px-3 text-sm max-[22rem]:gap-1 max-[22rem]:px-2 wide:gap-3">
      <span class="font-semibold tracking-wide">genzo</span>
      <div v-if="photo && !compact" class="flex min-w-0 flex-1 items-baseline gap-3">
        <span class="truncate">{{ photo.name }}</span>
        <span class="truncate text-xs text-dim">{{ details }}</span>
      </div>
      <div v-else class="flex-1" />

      <template v-if="photo">
        <div class="ml-auto flex items-center wide:gap-1">
          <button type="button" class="icon-button" :disabled="disabled || !canUndo" title="取り消す（⌘Z / Ctrl+Z）" aria-label="取り消す" @click="undo">↶</button>
          <button type="button" class="icon-button" :disabled="disabled || !canRedo" title="やり直す（⇧⌘Z / Ctrl+Y）" aria-label="やり直す" @click="redo">↷</button>
        </div>
        <select v-if="compact" v-model="view" class="h-9 min-w-14 rounded-md border border-line bg-stage px-1.5 pointer-coarse:h-11" aria-label="比べ方">
          <option v-for="v in VIEWS" :key="v.value" :value="v.value">{{ v.label }}</option>
        </select>
        <div v-else class="flex shrink-0 whitespace-nowrap rounded-md border border-line p-0.5" role="radiogroup" aria-label="比べ方">
          <button
            v-for="v in VIEWS"
            :key="v.value"
            type="button"
            role="radio"
            class="rounded px-2.5 py-1"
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
          class="shrink-0 rounded-md border px-2.5 py-1.5 disabled:opacity-40 pointer-coarse:min-h-11"
          :class="zoom.active ? 'border-accent text-accent' : 'border-line'"
          :aria-pressed="zoom.active"
          :disabled="disabled || editingCrop"
          title="元の大きさで表示（Z キー、写真をダブルクリックでも可）"
          @click="toggleZoom()"
        >
          等倍
        </button>
        <button
          v-if="!compact"
          type="button"
          class="shrink-0 touch-none select-none rounded-md border border-line px-3 py-1.5 active:bg-line"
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
        class="relative flex shrink-0 cursor-pointer items-center rounded-md border border-line px-2.5 py-1.5 pointer-coarse:min-h-11 wide:px-3 focus-within:outline-2 focus-within:outline-accent"
        :class="photo ? '' : 'ml-auto'"
      >
        {{ !entries.length ? '開く' : compact ? '追加' : '写真を追加' }}
        <input type="file" class="sr-only" multiple :disabled="busy" @change="onPick">
      </label>
    </header>

    <div class="flex min-h-0 flex-1 flex-col land:flex-row land:pb-[env(safe-area-inset-bottom)] wide:flex-row wide:pb-[env(safe-area-inset-bottom)]">
      <main class="relative flex min-h-0 min-w-0 flex-1 flex-col bg-stage" :class="dragging && 'ring-2 ring-inset ring-accent'">
        <!-- 切り抜きの枠は端から離す。端に近いと、Safariの「戻る」の操作とぶつかる -->
        <div
          class="relative min-h-0 flex-1 overflow-hidden wide:p-6"
          :class="panel === 'crop' ? 'p-5' : 'p-2'"
          :style="{ '--stage-clear': dockOverStage ? 'var(--dock-space)' : '0px' }"
        >
          <PhotoStage
            ref="stage"
            v-model:crop="geometry.crop"
            :size="photo?.preview ?? null"
            :mode="view"
            :comparing="comparing"
            :label="photo ? `${photo.name} のプレビュー` : ''"
            :zoomed="zoom.active"
            :zoom-size="zoomSize"
            :cropping="editingCrop && !!photo"
            :aspect="aspect"
            @zoom-at="toggleZoom"
            @pan="panZoom"
          />
          <div v-if="!photo" class="absolute inset-0 grid place-items-center overflow-y-auto p-6 pb-[calc(1.5rem+var(--stage-clear))] land:py-2">
            <div v-if="busy" role="status" class="flex flex-col items-center gap-3">
              <span class="size-8 animate-spin rounded-full border-2 border-line border-t-accent" aria-hidden="true" />
              RAWを現像しています…
            </div>
            <div v-else class="max-w-md text-center">
              <div v-if="active?.error" role="alert">
                <h1 class="text-xl font-semibold">この写真は開けませんでした</h1>
                <p class="mt-3 text-sm break-all">{{ active.name }}</p>
                <p class="mt-2 text-sm text-balance text-dim">{{ active.error }}</p>
              </div>
              <template v-else>
                <h1 class="text-2xl font-semibold">RAWファイルを開く</h1>
                <p class="mt-3 text-balance text-dim land:mt-2">
                  <span class="inline-block">写真は端末内だけで処理し、</span><span class="inline-block">外部には送信しません。</span>
                </p>
              </template>
              <div class="mt-6 flex flex-wrap items-center justify-center gap-3 land:mt-3">
                <label class="relative inline-block cursor-pointer rounded-md bg-accent px-5 py-2.5 font-semibold text-black focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink">
                  {{ active?.error ? '別のファイルを選ぶ' : 'ファイルを選ぶ' }}
                  <input type="file" class="sr-only" data-testid="file" multiple @change="onPick">
                </label>
                <button
                  v-if="active?.error && entries.length > 1"
                  type="button"
                  class="rounded-md border border-line px-4 py-2.5 hover:bg-line"
                  @click="library.removeEntry(active.id)"
                >
                  一覧から外す
                </button>
              </div>
              <p class="mt-3 hidden text-sm text-dim wide:block">ここにドロップしても開けます。何枚でも選べます</p>
            </div>
          </div>
          <div v-if="status !== 'idle' && photo || preparing || batch.running" class="absolute inset-x-0 top-4 flex justify-center" role="status">
            <span class="rounded-full bg-black/70 px-4 py-1.5 text-sm">
              {{ batch.running ? `まとめて書き出しています… ${batch.done}/${batch.total}` : preparing || (status === 'loading' ? 'RAWを現像しています…' : '書き出しています…') }}
            </span>
          </div>
          <!-- 写真の上に重ね、ほかの欄を押し下げない -->
          <div v-if="error" role="alert" class="absolute inset-x-3 bottom-[calc(0.75rem+var(--stage-clear))] z-20 mx-auto flex max-w-xl items-start rounded-md bg-[#5a2a24] text-sm shadow-lg">
            <p class="min-w-0 flex-1 py-3 pl-4 break-words">{{ error }}</p>
            <button type="button" class="grid size-11 shrink-0 place-items-center text-lg text-ink" aria-label="エラーを閉じる" @click="error = ''">×</button>
          </div>
        </div>
        <FilmStrip
          v-if="entries.length > 1"
          v-show="!compact || !sheetShown"
          :entries="entries"
          :active-id="activeId"
          :disabled="busy"
          @select="library.select"
          @remove="library.removeEntry"
        />
      </main>

      <aside
        v-show="!compact || sheetShown"
        id="panel"
        class="panel flex h-[calc(var(--sheet)+var(--sheet-under))] shrink-0 flex-col border-t border-line bg-panel land:h-auto land:w-76 land:border-t-0 land:border-l wide:h-auto wide:w-84 wide:border-t-0 wide:border-l"
        :style="{ '--sheet': sheet.height.value }"
      >
        <button
          v-if="compact"
          type="button"
          class="grid h-7 shrink-0 touch-none place-items-center land:hidden"
          style="min-height: 28px"
          aria-label="シートを閉じる（上下にドラッグで高さを変える）"
          v-on="sheet.handle"
        >
          <span class="h-1 w-10 rounded-full bg-[#777]" aria-hidden="true" />
        </button>
        <div v-if="!compact" class="flex border-b border-line text-sm" role="tablist" aria-label="パネル">
          <button
            v-for="t in TABS"
            :key="t.value"
            type="button"
            role="tab"
            class="flex-1 border-b-2 py-2.5"
            :class="panel === t.value ? 'border-accent text-ink' : 'border-transparent text-dim hover:text-ink'"
            :aria-selected="panel === t.value"
            @click="tab = t.value"
          >
            {{ t.label }}
          </button>
        </div>

        <div v-show="panel === 'adjust'" class="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 pt-2 pb-[calc(1.25rem+var(--dock-space))] scroll-pb-(--dock-space) land:pt-4 wide:p-5" role="tabpanel">
          <p v-if="active?.restored" class="rounded-md bg-stage px-3 py-2 text-xs text-dim">
            前回この写真に加えた調整を戻しました。調整は端末内に自動で保存しています。
          </p>
          <div>
            <HistogramView :histogram="photo ? histogram : null" />
            <label class="mt-2 flex items-center gap-2 text-xs text-dim">
              <input v-model="clipWarning" type="checkbox" class="accent-accent" :disabled="disabled">
              <span>白飛びを赤、黒つぶれを青で写真に示す{{ compact ? '' : '（J キー）' }}</span>
            </label>
          </div>
          <div>
            <button
              type="button"
              class="button-accent"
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
          <section class="space-y-3 border-t border-line pt-5" aria-labelledby="reuse">
            <h2 id="reuse" class="font-semibold">調整のコピーとプリセット</h2>
            <div class="flex flex-wrap gap-2 text-sm">
              <button type="button" class="rounded-md border border-line px-3 py-1.5 hover:bg-line disabled:opacity-40" :disabled="disabled" @click="library.copy">調整をコピー</button>
              <button type="button" class="rounded-md border border-line px-3 py-1.5 hover:bg-line disabled:opacity-40" :disabled="disabled || !clipboard" @click="library.pasteHere">この写真に貼り付け</button>
              <button
                v-if="entries.length > 1"
                type="button"
                class="rounded-md border border-line px-3 py-1.5 hover:bg-line disabled:opacity-40"
                :disabled="disabled || !clipboard"
                @click="library.pasteAll"
              >
                すべての写真に貼り付け（{{ entries.length }}枚）
              </button>
            </div>
            <p class="text-xs text-dim">コピーするのはスライダーとカーブの値です。向きと切り抜きは写真ごとのままです。</p>
            <div v-if="presets.length" class="flex gap-2 text-sm">
              <select v-model="chosenPreset" class="min-w-0 flex-1 rounded-md border border-line bg-stage px-2 py-1.5" aria-label="プリセット">
                <option value="" disabled>プリセットを選ぶ</option>
                <option v-for="p in presets" :key="p.name" :value="p.name">{{ p.name }}</option>
              </select>
              <button type="button" class="rounded-md border border-line px-3 py-1.5 hover:bg-line disabled:opacity-40" :disabled="disabled || !chosenPreset" @click="applyChosenPreset">当てる</button>
              <button
                type="button"
                class="rounded-md px-2 py-1.5 text-dim hover:text-ink disabled:opacity-40"
                :disabled="!chosenPreset"
                :aria-label="`プリセット「${chosenPreset}」を消す`"
                title="このプリセットを消す"
                @click="library.deletePreset(chosenPreset).then(() => (chosenPreset = ''))"
              >
                消す
              </button>
            </div>
            <form class="flex gap-2 text-sm" @submit.prevent="savePreset">
              <input
                v-model="presetName"
                type="text"
                maxlength="40"
                class="min-w-0 flex-1 rounded-md border border-line bg-stage px-2 py-1.5 placeholder:text-dim/70"
                placeholder="プリセットの名前"
                aria-label="プリセットの名前"
                :disabled="disabled"
              >
              <button type="submit" class="rounded-md border border-line px-3 py-1.5 hover:bg-line disabled:opacity-40" :disabled="disabled || !presetName.trim()">今の調整を保存</button>
            </form>
            <p class="text-xs text-dim">プリセットは露出を含みません。当てても、写真ごとの露出はそのままです。</p>
          </section>
        </div>

        <div v-show="panel === 'crop'" class="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 pt-2 pb-[calc(1.25rem+var(--dock-space))] scroll-pb-(--dock-space) land:pt-4 wide:p-5" role="tabpanel">
          <template v-if="photo">
            <section class="space-y-3" aria-labelledby="rotate">
              <h2 id="rotate" class="font-semibold">向き</h2>
              <div class="flex gap-2">
                <button type="button" class="flex-1 rounded-md border border-line py-1.5 text-sm hover:bg-line disabled:opacity-40" :disabled="disabled" @click="rotate(false)">↺ 左に90°</button>
                <button type="button" class="flex-1 rounded-md border border-line py-1.5 text-sm hover:bg-line disabled:opacity-40" :disabled="disabled" @click="rotate(true)">右に90° ↻</button>
              </div>
              <AdjustSlider v-model="geometry.angle" label="傾き補正" :min="-ANGLE_LIMIT" :max="ANGLE_LIMIT" :step="0.1" :initial="0" :disabled="disabled" />
              <p class="text-xs text-dim">傾けた分だけ、四隅に何もない部分が出ないよう内側で切り抜きます。</p>
            </section>
            <section class="space-y-3 border-t border-line pt-5" aria-labelledby="aspect">
              <h2 id="aspect" class="font-semibold">切り抜き</h2>
              <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="縦横比">
                <button
                  v-for="a in ASPECTS"
                  :key="a.value"
                  type="button"
                  role="radio"
                  class="rounded-full border px-2.5 py-0.5 text-xs"
                  :class="aspectChoice === a.value ? 'border-accent text-accent' : 'border-line text-dim hover:text-ink'"
                  :aria-checked="aspectChoice === a.value"
                  :disabled="disabled"
                  @click="aspectChoice = a.value"
                >
                  {{ a.label }}
                </button>
              </div>
              <label v-if="aspectChoice !== 'free' && aspectChoice !== '1:1'" class="flex items-center gap-2 text-sm">
                <input v-model="portrait" type="checkbox" class="accent-accent" :disabled="disabled">
                縦横を入れ替える
              </label>
              <p class="text-xs text-dim">写真の上の枠をドラッグして範囲を決めます。タブを移ると、切り抜いた結果が表示されます。</p>
              <p class="text-xs text-dim tabular-nums">書き出しの大きさ: {{ outputSize || '—' }}</p>
            </section>
            <button
              type="button"
              class="w-full rounded-md border border-line py-2 text-sm hover:bg-line disabled:opacity-40"
              :disabled="disabled || !hasGeometry"
              @click="resetGeometry"
            >
              向きと切り抜きを元に戻す
            </button>
          </template>
          <p v-else class="text-sm text-dim">写真を開くと、回転・傾き補正・切り抜きができます。</p>
        </div>

        <div v-show="panel === 'info'" class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-2 pb-[calc(1.25rem+var(--dock-space))] scroll-pb-(--dock-space) land:pt-4 wide:p-5" role="tabpanel">
          <MetaPanel v-if="photo" :meta="meta" :options="metaOptions" :size="photo.image" :uncropped="photo.uncropped" :disabled="status !== 'idle'" />
          <p v-else class="text-sm text-dim">写真を開くと、撮影情報を確認・編集できます。</p>
        </div>

        <form
          v-show="!compact || panel === 'export'"
          class="min-h-0 overflow-y-auto overscroll-contain px-4 pt-2 pb-[calc(1.25rem+var(--dock-space))] scroll-pb-(--dock-space) land:pt-4 wide:shrink-0 wide:border-t wide:border-line wide:p-5"
          @submit.prevent="exportOptions && save(exportOptions)">
          <div class="grid grid-cols-[5fr_7fr_6fr] gap-2 text-sm land:grid-cols-2 wide:grid-cols-2 wide:gap-3">
            <label>
              <span class="text-dim">形式</span>
              <select v-model="format" data-testid="format" class="mt-1 block w-full rounded-md border border-line bg-stage px-2 py-1.5">
                <option value="jpeg">JPEG</option>
                <option value="webp" :disabled="!webpSupported">{{ webpSupported ? 'WebP' : 'WebP（このブラウザは未対応）' }}</option>
              </select>
            </label>
            <label>
              <span class="text-dim">画質</span>
              <select v-model.number="quality" class="mt-1 block w-full rounded-md border border-line bg-stage px-2 py-1.5">
                <option :value="95">高い（95）</option>
                <option :value="90">標準（90）</option>
                <option :value="80">軽い（80）</option>
              </select>
            </label>
            <label :class="longEdgeChoice === 'custom' ? '' : 'land:col-span-2 wide:col-span-2'">
              <span class="text-dim">長辺</span>
              <select v-model="longEdgeChoice" class="mt-1 block w-full rounded-md border border-line bg-stage px-2 py-1.5">
                <option v-for="choice in LONG_EDGE_CHOICES" :key="choice.value" :value="choice.value">{{ choice.label }}</option>
              </select>
            </label>
            <label v-if="longEdgeChoice === 'custom'" class="col-span-3 land:col-span-1 wide:col-span-1">
              <span class="text-dim">長辺（px）</span>
              <input
                v-model.number="customLongEdge"
                type="number"
                inputmode="numeric"
                :min="CUSTOM_MIN"
                :max="CUSTOM_MAX"
                step="1"
                class="mt-1 block w-full rounded-md border border-line bg-stage px-2 py-1.5 tabular-nums"
                :aria-invalid="longEdge === null"
              >
            </label>
          </div>
          <p v-if="!webpSupported" class="mt-2 text-xs text-dim">
            このブラウザで書き出せるのはJPEGだけです（WebPはパソコンのChromeなどで）。
          </p>
          <p v-if="longEdgeNote" class="mt-2 text-xs" :class="longEdge === null ? 'text-accent' : 'text-dim'" :role="longEdge === null ? 'alert' : undefined">
            {{ longEdgeNote }}
          </p>
          <p v-if="photo && outputSize" class="mt-2 text-xs text-dim tabular-nums">
            {{ outputSize }}・{{ FORMATS[format].label }}・{{ metaOptions.include ? (metaOptions.includeGps && meta.gps ? '撮影情報と位置情報を残す' : '撮影情報を残す') : 'メタ情報なし' }}
          </p>
          <button type="submit" data-testid="export" class="button-primary mt-3" :disabled="disabled || !exportOptions">
            {{ status === 'exporting' ? '書き出しています…' : exportLabel }}
          </button>
          <p v-if="!photo && !busy" class="mt-2 text-center text-xs text-dim">写真を開くと書き出せます。</p>
          <template v-if="exportable.length > 1">
            <button
              type="button"
              data-testid="export-all"
              class="button-accent mt-2 text-sm"
              :disabled="disabled || !exportOptions"
              @click="exportOptions && library.exportAll(exportOptions)"
            >
              {{ batch.running ? `書き出しています… ${batch.done}/${batch.total}` : `すべて${FORMATS[format].label}で書き出す（${exportable.length}枚）` }}
            </button>
            <p class="mt-1 text-xs text-dim">一括書き出しも、上の形式・長辺・画質で書き出します。</p>
            <p v-if="batch.failed.length && !batch.running" class="mt-2 text-xs text-accent" role="alert">
              書き出せなかった写真: {{ batch.failed.join('、') }}
            </p>
          </template>
        </form>
      </aside>

      <DockTabs
        v-if="compact && entries.length"
        :tabs="compactTabs"
        :current="panel"
        controls="panel"
        :disabled="!photo && !busy"
        @press="pressTab"
      />
    </div>
  </div>
</template>

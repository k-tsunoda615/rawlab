import { autoCurve } from '~/utils/autoCurve'
import { defaultCurve } from '~/utils/curve'
import { emptyMeta, type MetaExportOptions, type PhotoMeta } from '~/utils/metadata'
import { defaultSettings, estimateExposure, type DevelopSettings, type LinearImage } from '~/utils/develop'
import { computeHistogram, type Histogram } from '~/utils/histogram'
import type { Renderer } from '~/utils/renderer'
import { findLocal } from '~/utils/local'
import { naturalLook, type PhotoMaps } from '~/utils/natural'
import { estimateNoise } from '~/utils/noise'
import { findSky } from '~/utils/sky'

const PREVIEW_LONG_EDGE = 2048
const HISTOGRAM_LONG_EDGE = 320
const HISTOGRAM_INTERVAL = 90
const HISTORY_DELAY = 350

const saveBlob = (blob: Blob, name: string) => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

// 処理でメインスレッドが止まる前に、状態表示を画面へ反映させる
const nextPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve)))

export const useDevelop = (
  canvas: Readonly<Ref<HTMLCanvasElement | null | undefined>>,
  beforeCanvas: Readonly<Ref<HTMLCanvasElement | null | undefined>>,
) => {
  const settings = reactive<DevelopSettings>(defaultSettings())
  const initial = ref<DevelopSettings>(defaultSettings())
  const photo = shallowRef<{ name: string, image: LinearImage, preview: { width: number, height: number } } | null>(null)
  const meta = reactive<PhotoMeta>(emptyMeta())
  const metaOptions = reactive<MetaExportOptions>({ include: true, includeGps: false })
  const status = ref<'idle' | 'loading' | 'exporting'>('idle')
  const error = ref('')
  const comparing = ref(false)
  const histogram = shallowRef<Histogram | null>(null)
  /** 書き出しでもプレビューと同じ範囲を使い、見た目を揃える */
  const maps = shallowRef<PhotoMaps | null>(null)
  const hasSky = computed(() => !!maps.value?.sky.coverage)
  /** 元の大きさの写真のノイズ。縮小したプレビューでは目立たないため別に測る */
  let photoNoise = 0

  let renderer: Renderer | null = null
  let preview: LinearImage | null = null
  let frame = 0
  let beforeDirty = true

  // 取り消し・やり直し。スライダーを動かし終えたところで1件にまとめる
  const history = createHistory(defaultSettings())
  const historyVersion = ref(0)
  let historyTimer: ReturnType<typeof setTimeout> | undefined
  const commitNow = () => {
    clearTimeout(historyTimer)
    if (history.commit({ ...settings })) historyVersion.value++
  }
  const canUndo = computed(() => historyVersion.value >= 0 && history.canUndo())
  const canRedo = computed(() => historyVersion.value >= 0 && history.canRedo())
  const restore = (next: DevelopSettings) => {
    Object.assign(settings, next)
    historyVersion.value++
  }
  const undo = () => {
    commitNow()
    restore(history.undo())
  }
  const redo = () => {
    commitNow()
    restore(history.redo())
  }

  // ヒストグラムは縮小コピーから作る。描画と同じフレームで読まないと中身が消える
  const histogramCanvas = import.meta.client ? document.createElement('canvas') : null
  const readSmall = (source: HTMLCanvasElement) => {
    const target = histogramCanvas!
    const size = fitSize(source.width, source.height, HISTOGRAM_LONG_EDGE)
    target.width = size.width
    target.height = size.height
    const context = target.getContext('2d', { willReadFrequently: true })
    if (!context) return null
    context.drawImage(source, 0, 0, size.width, size.height)
    return context.getImageData(0, 0, size.width, size.height)
  }
  let histogramAt = 0
  let histogramTimer: ReturnType<typeof setTimeout> | undefined
  const updateHistogram = (source: HTMLCanvasElement) => {
    const now = performance.now()
    clearTimeout(histogramTimer)
    if (now - histogramAt < HISTOGRAM_INTERVAL) {
      histogramTimer = setTimeout(() => draw(), HISTOGRAM_INTERVAL)
      return
    }
    histogramAt = now
    const pixels = readSmall(source)
    if (pixels) histogram.value = computeHistogram(pixels.data)
  }

  const copyBefore = (source: HTMLCanvasElement) => {
    const target = beforeCanvas.value
    if (!target) return
    target.width = source.width
    target.height = source.height
    target.getContext('2d')?.drawImage(source, 0, 0)
    beforeDirty = false
  }

  const draw = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!preview || !renderer || !canvas.value) return
      if (beforeDirty) {
        renderer.render(initial.value)
        copyBefore(canvas.value)
      }
      renderer.render(comparing.value ? initial.value : { ...settings })
      if (!comparing.value) updateHistogram(canvas.value)
    })
  }

  const setupRenderer = () => {
    if (!canvas.value) return
    renderer = createRenderer(canvas.value)
    if (preview) {
      renderer.load(preview)
      renderer.setMaps(maps.value)
      beforeDirty = true
      draw()
    }
  }

  const fail = (cause: unknown, message: string) => {
    console.error(cause)
    error.value = `${message}（${cause instanceof Error ? cause.message : String(cause)}）`
  }

  const open = async (file: File) => {
    if (status.value !== 'idle') return
    status.value = 'loading'
    error.value = ''
    // 前の写真を先に手放し、2枚分のメモリを同時に使わない
    photo.value = null
    preview = null
    maps.value = null
    histogram.value = null
    await nextPaint()
    try {
      const decoded = await decodeRaw(file)
      preview = downscale(decoded.image, PREVIEW_LONG_EDGE)
      maps.value = { sky: findSky(preview), local: findLocal(preview), noise: estimateNoise(preview) }
      photoNoise = estimateNoise(decoded.image)
      initial.value = { ...defaultSettings(), exposure: estimateExposure(preview) }
      Object.assign(settings, initial.value)
      history.reset(initial.value)
      historyVersion.value++
      // 作成者と著作権は写真をまたいで引き継ぐ。RAWに入っていればそちらを使う
      const { artist, copyright } = meta
      Object.assign(meta, decoded.meta, {
        artist: decoded.meta.artist || artist,
        copyright: decoded.meta.copyright || copyright,
      })
      metaOptions.includeGps = false
      beforeDirty = true
      if (!renderer) setupRenderer()
      else {
        renderer.load(preview)
        renderer.setMaps(maps.value)
      }
      photo.value = { name: file.name, image: decoded.image, preview: { width: preview.width, height: preview.height } }
      draw()
    }
    catch (cause) {
      fail(cause, `${file.name} を開けませんでした。RAWファイルか、対応機種かを確認してください`)
    }
    finally {
      status.value = 'idle'
    }
  }

  const save = async (options: { longEdge: number, quality: number }) => {
    if (!photo.value || status.value !== 'idle') return
    status.value = 'exporting'
    error.value = ''
    await nextPaint()
    try {
      const blob = await exportJpeg(photo.value.image, { ...settings }, options, maps.value, {
        values: { ...meta },
        options: { ...metaOptions },
      })
      saveBlob(blob, `${photo.value.name.replace(/\.[^.]+$/, '')}.jpg`)
    }
    catch (cause) {
      fail(cause, 'JPEGを書き出せませんでした')
    }
    finally {
      status.value = 'idle'
    }
  }

  /** 言葉での調整などで、まとめて値を変える。取り消しは1回で戻る */
  const apply = (next: DevelopSettings) => {
    commitNow()
    Object.assign(settings, next)
    commitNow()
  }

  /** 目で見た印象に近づけた設定。写真がなければ今のまま */
  const natural = () => (maps.value ? naturalLook({ ...settings }, maps.value, photoNoise) : { ...settings })

  /** 今の調整にカーブだけをかけ直した設定。カーブを外した状態のヒストグラムから決めるので、何度押しても同じ結果になる */
  const curved = (): DevelopSettings => {
    if (!preview || !renderer || !canvas.value) return { ...settings }
    renderer.render({ ...settings, ...defaultCurve() })
    const pixels = readSmall(canvas.value)
    draw()
    const sky = maps.value?.sky
    if (!pixels || !sky) return { ...settings }
    const isSky = (i: number) => {
      const x = Math.floor(((i % pixels.width) / pixels.width) * sky.width)
      const y = Math.floor((Math.floor(i / pixels.width) / pixels.height) * sky.height)
      return sky.data[(y * sky.width + x) * 4 + 3]! > 0.5
    }
    return { ...settings, ...autoCurve(pixels.data, isSky) }
  }

  const reset = () => apply(initial.value)

  const onLost = (event: Event) => event.preventDefault()

  onMounted(() => {
    try {
      setupRenderer()
    }
    catch (cause) {
      fail(cause, '画像を表示できません')
    }
    canvas.value?.addEventListener('webglcontextlost', onLost)
    canvas.value?.addEventListener('webglcontextrestored', setupRenderer)
  })
  onBeforeUnmount(() => {
    cancelAnimationFrame(frame)
    clearTimeout(historyTimer)
    clearTimeout(histogramTimer)
    renderer?.dispose()
  })
  watch([settings, comparing], draw)
  watch(settings, () => {
    clearTimeout(historyTimer)
    historyTimer = setTimeout(commitNow, HISTORY_DELAY)
  })

  return {
    settings, initial, photo, meta, metaOptions, status, error, comparing, histogram, hasSky,
    canUndo, canRedo, undo, redo, open, save, apply, natural, curved, reset,
  }
}

import { autoCurve } from '~/utils/autoCurve'
import { defaultCurve } from '~/utils/curve'
import { emptyMeta, type MetaExportOptions, type PhotoMeta } from '~/utils/metadata'
import { defaultSettings, estimateExposure, type DevelopSettings, type LinearImage } from '~/utils/develop'
import { computeHistogram, type Histogram } from '~/utils/histogram'
import type { Renderer } from '~/utils/renderer'
import { measureMaps, naturalLook, type PhotoMaps } from '~/utils/natural'
import { estimateNoise } from '~/utils/noise'
import { FULL, applyGeometry, defaultGeometry, isIdentity, type Geometry } from '~/utils/geometry'
import type { PhotoState } from '~/utils/library'
import { FORMATS, exportName, type ExportOptions } from '~/utils/exportFormat'

const PREVIEW_LONG_EDGE = 2048
const HISTOGRAM_LONG_EDGE = 320
const HISTOGRAM_INTERVAL = 90
const HISTORY_DELAY = 350
/** 等倍表示で一度に描く大きさの上限。GPUの上限と書き出しのタイルに合わせる */
const ZOOM_TILE = 2048

const saveBlob = (blob: Blob, name: string) => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

// 処理でメインスレッドが止まる前に、状態表示を画面へ反映させる
const nextPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve)))

export interface StageCanvases {
  canvas: Readonly<Ref<HTMLCanvasElement | null | undefined>>
  before: Readonly<Ref<HTMLCanvasElement | null | undefined>>
  zoom: Readonly<Ref<HTMLCanvasElement | null | undefined>>
  /** 写真を表示する場所の大きさ(CSSピクセル) */
  box: Readonly<Ref<{ width: number, height: number } | null | undefined>>
}

export const useDevelop = ({ canvas, before: beforeCanvas, zoom: zoomCanvas, box }: StageCanvases) => {
  const settings = reactive<DevelopSettings>(defaultSettings())
  const initial = ref<DevelopSettings>(defaultSettings())
  const photo = shallowRef<{
    name: string
    /** カメラ推奨の範囲で切り抜いた、元の大きさの画像 */
    image: LinearImage
    /** 表示中のプレビューの大きさ(向きと切り抜きをかけた後) */
    preview: { width: number, height: number }
    /** カメラ推奨の範囲で切り抜く前の大きさ。切り抜いていなければ null */
    uncropped: { width: number, height: number } | null
  } | null>(null)
  /** 向きと切り抜き。調整の取り消しとは別に持つ */
  const geometry = reactive<Geometry>(defaultGeometry())
  /** 切り抜きの枠を編集している間は、切り抜く前の全体を表示する */
  const editingCrop = ref(false)
  const zoom = reactive({ active: false, x: 0.5, y: 0.5 })
  const zoomSize = ref<{ width: number, height: number } | null>(null)
  const preparing = ref('')
  const meta = reactive<PhotoMeta>(emptyMeta())
  const metaOptions = reactive<MetaExportOptions>({ include: true, includeGps: false })
  const status = ref<'idle' | 'loading' | 'exporting'>('idle')
  const error = ref('')
  const comparing = ref(false)
  /** 白飛び・黒つぶれの部分に色を付けて表示する(画面だけ) */
  const clipWarning = ref(false)
  const histogram = shallowRef<Histogram | null>(null)
  /** 書き出しでもプレビューと同じ範囲を使い、見た目を揃える */
  const maps = shallowRef<PhotoMaps | null>(null)
  const hasSky = computed(() => !!maps.value?.sky.coverage)
  /** 元の大きさの写真のノイズ。縮小したプレビューでは目立たないため別に測る */
  let photoNoise = 0

  let renderer: Renderer | null = null
  /** 縮小しただけの画像。向きと切り抜きはここからかけ直す */
  let base: LinearImage | null = null
  /** プレビューの、元の大きさに対する縮小率。シャープの半径を揃えるのに使う */
  let previewScale = 1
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

  // 等倍表示。元の大きさの画像から、画面に見えている部分だけを同じ描画器で描く
  let zoomRenderer: Renderer | null = null
  let zoomImage: LinearImage | null = null
  let zoomRegion = ''
  let zoomMapsSet = false

  const drawZoom = () => {
    const target = zoomCanvas.value
    if (!zoom.active || !zoomImage || !target || !maps.value) return
    if (!zoomRenderer) zoomRenderer = createRenderer(target)
    if (!zoomMapsSet) {
      // ノイズは元の大きさで測った値を使う
      zoomRenderer.setMaps({ ...maps.value, noise: photoNoise })
      zoomMapsSet = true
      zoomRegion = ''
    }
    const ratio = globalThis.devicePixelRatio || 1
    const view = box.value ?? { width: 800, height: 600 }
    const width = Math.max(1, Math.min(ZOOM_TILE, zoomImage.width, Math.round(view.width * ratio)))
    const height = Math.max(1, Math.min(ZOOM_TILE, zoomImage.height, Math.round(view.height * ratio)))
    const x = Math.round(Math.min(zoomImage.width - width, Math.max(0, zoom.x * zoomImage.width - width / 2)))
    const y = Math.round(Math.min(zoomImage.height - height, Math.max(0, zoom.y * zoomImage.height - height / 2)))
    const key = `${x},${y},${width},${height}`
    if (key !== zoomRegion) {
      zoomRenderer.load(zoomImage, { x, y, width, height })
      zoomRegion = key
      zoomSize.value = { width: width / ratio, height: height / ratio }
    }
    zoomRenderer.render(comparing.value ? initial.value : { ...settings }, { clipWarning: clipWarning.value && !comparing.value, scale: 1 })
  }

  const draw = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!preview || !renderer || !canvas.value) return
      if (beforeDirty) {
        renderer.render(initial.value)
        copyBefore(canvas.value)
      }
      renderer.render(comparing.value ? initial.value : { ...settings }, { clipWarning: clipWarning.value && !comparing.value, scale: previewScale })
      if (!comparing.value && !clipWarning.value) updateHistogram(canvas.value)
      drawZoom()
    })
  }

  const closeZoom = () => {
    zoom.active = false
    zoomImage = null
    zoomRegion = ''
    zoomSize.value = null
  }

  /** 等倍表示にする。point は表示中の写真の上の位置(0〜1) */
  const openZoom = async (point?: { x: number, y: number }) => {
    if (!photo.value || status.value !== 'idle' || editingCrop.value) return
    if (point) Object.assign(zoom, point)
    if (!zoomImage) {
      preparing.value = '等倍表示を準備しています…'
      await nextPaint()
      try {
        zoomImage = applyGeometry(photo.value.image, { ...geometry, crop: { ...geometry.crop } })
      }
      finally {
        preparing.value = ''
      }
    }
    zoom.active = true
    zoomMapsSet = false
    draw()
  }

  const toggleZoom = (point?: { x: number, y: number }) => (zoom.active ? closeZoom() : openZoom(point))

  /** 等倍表示をドラッグした量(CSSピクセル)だけ動かす */
  const panZoom = (dx: number, dy: number) => {
    if (!zoomImage) return
    const ratio = globalThis.devicePixelRatio || 1
    zoom.x = Math.min(1, Math.max(0, zoom.x - (dx * ratio) / zoomImage.width))
    zoom.y = Math.min(1, Math.max(0, zoom.y - (dy * ratio) / zoomImage.height))
    draw()
  }

  /** 向きと切り抜きをかけ直してプレビューを作る。空・明るさ・ノイズの地図も、見えている範囲で測り直す */
  const rebuildPreview = () => {
    if (!base || !photo.value) return
    const shown = editingCrop.value ? { ...geometry, crop: { ...FULL } } : { ...geometry, crop: { ...geometry.crop } }
    preview = applyGeometry(base, shown)
    maps.value = measureMaps(preview)
    renderer?.load(preview)
    renderer?.setMaps(maps.value)
    beforeDirty = true
    closeZoom()
    photo.value = { ...photo.value, preview: { width: preview.width, height: preview.height } }
    draw()
  }
  let rebuildFrame = 0
  const scheduleRebuild = () => {
    cancelAnimationFrame(rebuildFrame)
    rebuildFrame = requestAnimationFrame(rebuildPreview)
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

  /**
   * 写真を開く。restore があれば保存していた調整・向き・メタ情報に戻し、
   * paste があれば調整だけをその値にする(別の写真からの貼り付け)。
   */
  const open = async (file: File, { restore, paste }: { restore?: PhotoState | null, paste?: DevelopSettings | null } = {}) => {
    if (status.value !== 'idle') return
    status.value = 'loading'
    error.value = ''
    // 前の写真を先に手放し、2枚分のメモリを同時に使わない
    photo.value = null
    base = null
    preview = null
    maps.value = null
    histogram.value = null
    closeZoom()
    editingCrop.value = false
    Object.assign(geometry, defaultGeometry())
    await nextPaint()
    try {
      const decoded = await decodeRaw(file)
      base = downscale(decoded.image, PREVIEW_LONG_EDGE)
      previewScale = base.width / decoded.image.width
      preview = base
      maps.value = measureMaps(preview)
      photoNoise = estimateNoise(decoded.image)
      initial.value = restore ? { ...restore.initial } : { ...defaultSettings(), exposure: estimateExposure(preview) }
      Object.assign(settings, initial.value)
      history.reset(initial.value)
      if (restore || paste) {
        Object.assign(settings, paste ?? restore!.settings)
        history.commit({ ...settings })
      }
      historyVersion.value++
      if (restore) Object.assign(geometry, { ...restore.geometry, crop: { ...restore.geometry.crop } })
      // 作成者と著作権は写真をまたいで引き継ぐ。RAWに入っていればそちらを使う
      const { artist, copyright } = meta
      Object.assign(meta, decoded.meta, {
        artist: decoded.meta.artist || artist,
        copyright: decoded.meta.copyright || copyright,
      }, restore?.meta ?? {})
      metaOptions.includeGps = false
      beforeDirty = true
      if (!renderer) setupRenderer()
      else {
        renderer.load(preview)
        renderer.setMaps(maps.value)
      }
      photo.value = {
        name: file.name,
        image: decoded.image,
        preview: { width: preview.width, height: preview.height },
        uncropped: decoded.uncropped,
      }
      draw()
    }
    catch (cause) {
      const kind = plainImageKind(file.name)
      if (kind) {
        console.error(cause)
        error.value = `${kind}はRAWではないため開けません。DNG・PEF・ARW・CR3などのRAWファイルを選んでください。`
      }
      else {
        fail(cause, 'RAWファイルか、対応機種かを確認してください')
      }
    }
    finally {
      status.value = 'idle'
    }
  }

  const save = async (options: ExportOptions) => {
    if (!photo.value || status.value !== 'idle') return
    status.value = 'exporting'
    error.value = ''
    await nextPaint()
    try {
      const shape = { ...geometry, crop: { ...geometry.crop } }
      // 枠の編集中は全体を表示しているので、地図は切り抜いた範囲で測り直す
      const exportMaps = editingCrop.value && base ? measureMaps(applyGeometry(base, shape)) : maps.value
      const blob = await exportImage(photo.value.image, { ...settings }, options, exportMaps, {
        values: { ...meta },
        options: { ...metaOptions },
      }, shape)
      saveBlob(blob, exportName(photo.value.name, options.format))
    }
    catch (cause) {
      fail(cause, `${FORMATS[options.format].label}を書き出せませんでした`)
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
    renderer.render({ ...settings, ...defaultCurve() }, { scale: previewScale })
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

  /** 今の写真の調整を保存できる形で取り出す */
  const snapshot = (): PhotoState => ({
    settings: { ...settings },
    initial: { ...initial.value },
    geometry: { ...geometry, crop: { ...geometry.crop } },
    meta: { takenAt: meta.takenAt, title: meta.title, artist: meta.artist, copyright: meta.copyright },
    savedAt: Date.now(),
  })

  /** 今の調整で描いた小さな画像。一覧に使う */
  const captureThumbnail = () => new Promise<Blob | null>((resolve) => {
    if (!preview || !renderer || !canvas.value) return resolve(null)
    renderer.render({ ...settings }, { scale: previewScale })
    const small = readSmall(canvas.value)
    draw()
    if (!small) return resolve(null)
    const target = document.createElement('canvas')
    target.width = small.width
    target.height = small.height
    target.getContext('2d')?.putImageData(small, 0, 0)
    target.toBlob(resolve, 'image/jpeg', 0.8)
  })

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
    cancelAnimationFrame(rebuildFrame)
    zoomRenderer?.dispose()
    clearTimeout(historyTimer)
    clearTimeout(histogramTimer)
    renderer?.dispose()
  })
  watch([settings, comparing, clipWarning], draw)
  // 枠の編集中は全体を表示しているので、枠を動かしただけでは作り直さない
  watch(
    () => [geometry.quarter, geometry.angle, editingCrop.value, editingCrop.value || JSON.stringify(geometry.crop)],
    scheduleRebuild,
  )
  watch(box, () => zoom.active && draw())
  watch(settings, () => {
    clearTimeout(historyTimer)
    historyTimer = setTimeout(commitNow, HISTORY_DELAY)
  })

  return {
    settings, initial, photo, meta, metaOptions, status, error, comparing, histogram, hasSky,
    geometry, editingCrop, zoom, zoomSize, preparing, clipWarning, snapshot, captureThumbnail,
    canUndo, canRedo, undo, redo, open, save, apply, natural, curved, reset,
    toggleZoom, closeZoom, panZoom,
    hasGeometry: computed(() => !isIdentity(geometry)),
  }
}

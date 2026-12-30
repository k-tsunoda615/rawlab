import type { PhotoInfo } from '~/utils/decodeRaw'
import { defaultSettings, estimateExposure, type DevelopSettings, type LinearImage } from '~/utils/develop'
import type { Renderer } from '~/utils/renderer'

const PREVIEW_LONG_EDGE = 2048

const saveBlob = (blob: Blob, name: string) => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

// 処理でメインスレッドが止まる前に、状態表示を画面へ反映させる
const nextPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve)))

export const useDevelop = (canvas: Readonly<Ref<HTMLCanvasElement | null>>) => {
  const settings = reactive<DevelopSettings>(defaultSettings())
  const initial = ref<DevelopSettings>(defaultSettings())
  const photo = shallowRef<{ name: string, image: LinearImage, info: PhotoInfo } | null>(null)
  const status = ref<'idle' | 'loading' | 'exporting'>('idle')
  const error = ref('')
  const comparing = ref(false)

  let renderer: Renderer | null = null
  let preview: LinearImage | null = null
  let frame = 0

  const draw = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (preview) renderer?.render(comparing.value ? initial.value : { ...settings })
    })
  }

  const setupRenderer = () => {
    if (!canvas.value) return
    renderer = createRenderer(canvas.value)
    if (preview) {
      renderer.load(preview)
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
    await nextPaint()
    try {
      const { image, info } = await decodeRaw(file)
      preview = downscale(image, PREVIEW_LONG_EDGE)
      initial.value = { ...defaultSettings(), exposure: estimateExposure(preview) }
      Object.assign(settings, initial.value)
      if (!renderer) setupRenderer()
      else renderer.load(preview)
      photo.value = { name: file.name, image, info }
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
      const blob = await exportJpeg(photo.value.image, { ...settings }, options)
      saveBlob(blob, `${photo.value.name.replace(/\.[^.]+$/, '')}.jpg`)
    }
    catch (cause) {
      fail(cause, 'JPEGを書き出せませんでした')
    }
    finally {
      status.value = 'idle'
    }
  }

  const reset = () => Object.assign(settings, initial.value)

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
    renderer?.dispose()
  })
  watch([settings, comparing], draw)

  return { settings, initial, photo, status, error, comparing, open, save, reset }
}

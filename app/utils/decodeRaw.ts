import type LibRawClass from 'libraw-wasm'
import type { LinearImage } from './develop'
import { cameraCrop, cropImage, type CropSource } from './geometry'
import { metaFromLibRaw, type LibRawMeta, type PhotoMeta } from './metadata'

const whiteBalanceSpread = (multipliers: number[] | undefined) => {
  const rgb = multipliers?.slice(0, 3) ?? []
  if (rgb.length < 3 || rgb.some(v => !(v > 0))) return null
  return Math.max(...rgb) / Math.min(...rgb)
}

export interface DecodedRaw {
  image: LinearImage
  meta: PhotoMeta
  /** カメラ推奨の範囲で切り抜く前の大きさ。切り抜かなかったら null */
  uncropped: { width: number, height: number } | null
}

const loadLibRaw = async () => {
  if (!globalThis.crossOriginIsolated) {
    throw new Error('ページの配信設定(COOP/COEPヘッダー)が不足しているため、RAWを読み込めません')
  }
  const url = new URL('/libraw/index.js', location.origin).href
  const { default: LibRaw } = await import(/* @vite-ignore */ url) as { default: typeof LibRawClass }
  return LibRaw
}

const THUMB_LONG_EDGE = 320

/**
 * RAWに入っている小さなJPEGを、一覧用の画像にする。現像はしないので速い。
 * 向きはカメラの記録に合わせて回す。取り出せなければ null。
 */
export const decodeThumbnail = async (file: File): Promise<Blob | null> => {
  const LibRaw = await loadLibRaw()
  const raw = new LibRaw()
  try {
    await raw.open(new Uint8Array(await file.arrayBuffer()), { halfSize: true, userQual: 0 })
    const [thumb, meta] = await Promise.all([raw.thumbnailData(), raw.metadata(false)])
    if (!thumb?.data?.length || thumb.format !== 'jpeg') return null
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(thumb.data)], { type: 'image/jpeg' }))
    const turn = meta?.flip === 6 ? 90 : meta?.flip === 5 ? -90 : meta?.flip === 3 ? 180 : 0
    const scale = Math.min(1, THUMB_LONG_EDGE / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = turn % 180 ? h : w
    canvas.height = turn % 180 ? w : h
    const context = canvas.getContext('2d')
    if (!context) return null
    context.translate(canvas.width / 2, canvas.height / 2)
    context.rotate((turn * Math.PI) / 180)
    context.drawImage(bitmap, -w / 2, -h / 2, w, h)
    bitmap.close()
    return await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8))
  }
  catch {
    return null
  }
  finally {
    raw.dispose()
  }
}

export const decodeRaw = async (file: File): Promise<DecodedRaw> => {
  const LibRaw = await loadLibRaw()
  // デコード後にWASMのメモリ(数百MB)を確実に返すため、1枚ごとに作り捨てる
  const raw = new LibRaw()
  try {
    await raw.open(new Uint8Array(await file.arrayBuffer()), {
      outputBps: 16,
      outputColor: 8, // Rec.2020。sRGBに切り詰めず、彩度の高い色を残す
      gamm: [1, 1], // リニアのまま受け取る
      noAutoBright: true,
      useCameraWb: true,
      highlight: 2, // 飛んだチャンネルを残りのチャンネルから補う
      userQual: 3, // AHD
    })
    const meta = await raw.metadata(true)
    const decoded = await raw.imageData()
    if (!meta || !decoded?.data || decoded.colors !== 3 || decoded.bits !== 16) {
      throw new Error('対応していない形式です')
    }
    // highlight: 2 はWB倍率の最大値で正規化されて暗くなるので、その分を後で戻す
    const color = meta.color_data
    const gain = whiteBalanceSpread(color?.cam_mul) ?? whiteBalanceSpread(color?.pre_mul) ?? 1
    const full = { width: decoded.width, height: decoded.height, data: decoded.data as Uint16Array, gain }
    // センサー端の余分な画素を、カメラ内JPEGと同じ範囲で除く
    const crop = cameraCrop(meta as unknown as CropSource, full)
    return {
      image: crop ? cropImage(full, crop) : full,
      meta: metaFromLibRaw(meta as LibRawMeta),
      uncropped: crop ? { width: full.width, height: full.height } : null,
    }
  }
  finally {
    raw.dispose()
  }
}

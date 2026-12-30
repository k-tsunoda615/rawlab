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

export const decodeRaw = async (file: File): Promise<DecodedRaw> => {
  if (!globalThis.crossOriginIsolated) {
    throw new Error('ページの配信設定(COOP/COEPヘッダー)が不足しているため、RAWを読み込めません')
  }
  const url = new URL('/libraw/index.js', location.origin).href
  const { default: LibRaw } = await import(/* @vite-ignore */ url) as { default: typeof LibRawClass }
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

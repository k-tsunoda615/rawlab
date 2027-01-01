import type { DevelopSettings, LinearImage } from './develop'
import { buildExif, buildExifTiff, insertExif, insertWebpExif } from './exif'
import { FORMATS, limitLongEdge, type ExportOptions } from './exportFormat'
import { applyGeometry, defaultGeometry, geometrySize, isIdentity, type Geometry } from './geometry'
import type { MetaExportOptions, PhotoMeta } from './metadata'
import { createRenderer } from './renderer'
import { downscale } from './resample'
import type { PhotoMaps } from './natural'
import { estimateNoise } from './noise'

const TILE = 2048

/**
 * 向きと切り抜きをかけ、長辺を longEdge 以下にした画像を作る。
 * 先に縮小してから向きを変えるので、元のサイズの写真をもう1枚作らずに済む。
 */
export const fitGeometry = (source: LinearImage, geometry: Geometry | undefined, longEdge: number) => {
  if (!geometry || isIdentity(geometry)) return downscale(source, longEdge)
  const out = geometrySize(source.width, source.height, geometry)
  const factor = Math.min(1, longEdge / Math.max(out.width, out.height))
  const base = factor < 1 ? downscale(source, Math.round(Math.max(source.width, source.height) * factor)) : source
  return applyGeometry(base, geometry)
}

/** GPUの上限を超えないよう、タイルに分けて描画してから、JPEGかWebPにする */
export const exportImage = async (
  source: LinearImage,
  settings: DevelopSettings,
  { longEdge, quality, format }: ExportOptions,
  maps: PhotoMaps | null,
  meta?: { values: PhotoMeta, options: MetaExportOptions },
  geometry?: Geometry,
) => {
  const image = fitGeometry(source, geometry, limitLongEdge(longEdge, format))
  // シャープの半径は元の大きさの画素で決めるので、縮小した分を渡す
  const scale = image.width / geometrySize(source.width, source.height, geometry ?? defaultGeometry()).width
  const output = document.createElement('canvas')
  output.width = image.width
  output.height = image.height
  const context = output.getContext('2d', { alpha: false })
  if (!context) throw new Error('この大きさの画像は書き出せません。サイズを小さくしてください')

  const tile = document.createElement('canvas')
  const renderer = createRenderer(tile)
  try {
    // ノイズの大きさは縮小で変わるので、書き出す大きさで測り直す
    renderer.setMaps(maps && { ...maps, noise: settings.denoise ? estimateNoise(image) : 0 })
    for (let y = 0; y < image.height; y += TILE) {
      for (let x = 0; x < image.width; x += TILE) {
        renderer.load(image, {
          x, y,
          width: Math.min(TILE, image.width - x),
          height: Math.min(TILE, image.height - y),
        })
        renderer.render(settings, { scale })
        context.drawImage(tile, x, y)
      }
    }
  }
  finally {
    renderer.dispose()
  }

  const { mime, label } = FORMATS[format]
  const blob = await new Promise<Blob | null>(resolve => output.toBlob(resolve, mime, quality))
  output.width = 0
  if (!blob) throw new Error('この大きさの画像は書き出せません。サイズを小さくしてください')
  // 作れない形式を頼むと、ブラウザは黙ってPNGを返す
  if (blob.type !== mime) throw new Error(`このブラウザは${label}で書き出せません`)
  if (!meta) return blob
  const size = { width: image.width, height: image.height }
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const out = format === 'webp'
    ? insertWebpExif(bytes, buildExifTiff(meta.values, meta.options, size), size)
    : insertExif(bytes, buildExif(meta.values, meta.options, size))
  return new Blob([out], { type: mime })
}

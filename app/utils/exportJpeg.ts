import type { DevelopSettings, LinearImage } from './develop'
import { buildExif, insertExif } from './exif'
import type { MetaExportOptions, PhotoMeta } from './metadata'
import { createRenderer } from './renderer'
import { downscale } from './resample'
import type { PhotoMaps } from './natural'
import { estimateNoise } from './noise'

const TILE = 2048

/** GPUの上限を超えないよう、タイルに分けて描画してからJPEGにする */
export const exportJpeg = async (
  source: LinearImage,
  settings: DevelopSettings,
  { longEdge, quality }: { longEdge: number, quality: number },
  maps: PhotoMaps | null,
  meta?: { values: PhotoMeta, options: MetaExportOptions },
) => {
  const image = downscale(source, longEdge)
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
        renderer.render(settings)
        context.drawImage(tile, x, y)
      }
    }
  }
  finally {
    renderer.dispose()
  }

  const blob = await new Promise<Blob | null>(resolve => output.toBlob(resolve, 'image/jpeg', quality))
  output.width = 0
  if (!blob) throw new Error('この大きさの画像は書き出せません。サイズを小さくしてください')
  if (!meta) return blob
  const app1 = buildExif(meta.values, meta.options, { width: image.width, height: image.height })
  const jpeg = insertExif(new Uint8Array(await blob.arrayBuffer()), app1)
  return new Blob([jpeg], { type: 'image/jpeg' })
}

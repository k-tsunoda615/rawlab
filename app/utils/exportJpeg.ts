import type { DevelopSettings, LinearImage } from './develop'
import { createRenderer } from './renderer'
import { downscale } from './resample'

const TILE = 2048

/** GPUの上限を超えないよう、タイルに分けて描画してからJPEGにする */
export const exportJpeg = async (
  source: LinearImage,
  settings: DevelopSettings,
  { longEdge, quality }: { longEdge: number, quality: number },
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
  return blob
}

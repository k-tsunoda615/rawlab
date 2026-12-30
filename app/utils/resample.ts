import type { LinearImage } from './develop'

export const fitSize = (width: number, height: number, longEdge: number) => {
  const scale = Math.min(1, longEdge / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** 出力1画素が覆う範囲の、入力画素の位置と重み */
const coverage = (from: number, to: number) => {
  const ratio = from / to
  return Array.from({ length: to }, (_, i) => {
    const start = i * ratio
    const end = Math.min(from, (i + 1) * ratio)
    const first = Math.floor(start)
    const last = Math.min(from, Math.ceil(end - 1e-9))
    const weights = Array.from(
      { length: last - first },
      (_, k) => (Math.min(end, first + k + 1) - Math.max(start, first + k)) / (end - start),
    )
    return { first, weights }
  })
}

/** 面積平均で縮小する。リニア値のまま平均するので明るさが変わらない */
export const downscale = (image: LinearImage, longEdge: number): LinearImage => {
  const { width, height } = fitSize(image.width, image.height, longEdge)
  if (width === image.width && height === image.height) return image

  const columns = coverage(image.width, width)
  const rows = coverage(image.height, height)
  const data = new Uint16Array(width * height * 3)
  const line = new Float32Array(image.width * 3)

  for (let y = 0; y < height; y++) {
    const row = rows[y]!
    line.fill(0)
    for (let k = 0; k < row.weights.length; k++) {
      const weight = row.weights[k]!
      const offset = (row.first + k) * image.width * 3
      for (let i = 0; i < line.length; i++) line[i]! += image.data[offset + i]! * weight
    }
    for (let x = 0; x < width; x++) {
      const { first, weights } = columns[x]!
      let r = 0
      let g = 0
      let b = 0
      for (let k = 0; k < weights.length; k++) {
        const weight = weights[k]!
        const i = (first + k) * 3
        r += line[i]! * weight
        g += line[i + 1]! * weight
        b += line[i + 2]! * weight
      }
      const o = (y * width + x) * 3
      data[o] = r + 0.5
      data[o + 1] = g + 0.5
      data[o + 2] = b + 0.5
    }
  }
  return { width, height, data, gain: image.gain }
}

export const BINS = 64

export interface Histogram {
  r: Uint32Array
  g: Uint32Array
  b: Uint32Array
  luma: Uint32Array
  total: number
  /** 真っ黒(0)・真っ白(255)に張り付いた画素の割合 */
  clippedShadows: number
  clippedHighlights: number
}

/** 表示中の画像(sRGB, RGBA 8bit)から、RGBと輝度のヒストグラムを作る */
export const computeHistogram = (rgba: Uint8ClampedArray | Uint8Array): Histogram => {
  const r = new Uint32Array(BINS)
  const g = new Uint32Array(BINS)
  const b = new Uint32Array(BINS)
  const luma = new Uint32Array(BINS)
  let low = 0
  let high = 0
  const shift = 8 - Math.log2(BINS)
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const R = rgba[i]!
    const G = rgba[i + 1]!
    const B = rgba[i + 2]!
    r[R >> shift]!++
    g[G >> shift]!++
    b[B >> shift]!++
    const y = Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B)
    luma[y >> shift]!++
    if (R <= 1 && G <= 1 && B <= 1) low++
    if (R >= 254 || G >= 254 || B >= 254) high++
  }
  const total = Math.floor(rgba.length / 4)
  return {
    r, g, b, luma, total,
    clippedShadows: total ? low / total : 0,
    clippedHighlights: total ? high / total : 0,
  }
}

/** 輝度の分布を、ビンの中心値(0〜1)で表した百分位点 */
export const percentile = (bins: Uint32Array, p: number) => {
  const total = bins.reduce((sum, v) => sum + v, 0)
  if (!total) return 0
  const target = total * p
  let seen = 0
  for (let i = 0; i < bins.length; i++) {
    seen += bins[i]!
    if (seen >= target) return (i + 0.5) / bins.length
  }
  return 1
}

const meanOf = (bins: Uint32Array) => {
  const total = bins.reduce((sum, v) => sum + v, 0)
  if (!total) return 0
  return bins.reduce((sum, v, i) => sum + v * (i + 0.5), 0) / bins.length / total
}

const round3 = (v: number) => Math.round(v * 1000) / 1000

/** 画像そのものの代わりに渡せる、数値だけの明るさと色の要約 */
export const summarizeHistogram = (h: Histogram) => ({
  luma: {
    mean: round3(meanOf(h.luma)),
    p5: round3(percentile(h.luma, 0.05)),
    p50: round3(percentile(h.luma, 0.5)),
    p95: round3(percentile(h.luma, 0.95)),
  },
  channelMean: { r: round3(meanOf(h.r)), g: round3(meanOf(h.g)), b: round3(meanOf(h.b)) },
  clippedShadows: round3(h.clippedShadows),
  clippedHighlights: round3(h.clippedHighlights),
})

export type HistogramSummary = ReturnType<typeof summarizeHistogram>

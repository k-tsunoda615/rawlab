import type { LinearImage } from './develop'
import { downscale } from './resample'

/**
 * 空の範囲と色。写真の上端から、なめらかにつながる青い部分や明るい部分をたどって求める。
 * 小さな画像で大まかな範囲だけを決め、輪郭は renderer.ts が画素ごとに空の色と比べて出す。
 */
export interface SkyMap {
  width: number
  height: number
  /** 画素ごとに [log2輝度, log2(R/G), log2(B/G), 空の範囲(0〜1)]。範囲の外にも近くの空の色を延ばしてある */
  data: Float32Array
  /** 写真に占める空の割合。0なら見つからなかった */
  coverage: number
}

const LONG_EDGE = 256
// これより狭いものは、窓や看板などの見間違いとして捨てる
const MIN_COVERAGE = 0.02
// 隣の画素との差がこれを超えたら、山や建物との境目とみなす
const EDGE_EV = 0.3
const EDGE_CHROMA = 0.22
// 一番明るい空よりこれ以上暗いまとまりは、壁などとみなす
const DARKER_EV = 1.2
// 水平線: 上下 HORIZON_SPAN 行の差が、横並びでそろってこれより暗くなる行
const HORIZON_SPAN = 3
const HORIZON_EV = -0.15

/** 縦横それぞれの移動平均を2回かける */
const blur = (source: Float32Array, width: number, height: number, radius: number) => {
  let from = source
  for (let pass = 0; pass < 2; pass++) {
    for (const [length, lines, step, stride] of [[width, height, 1, width], [height, width, width, 1]] as const) {
      const to = new Float32Array(from.length)
      for (let line = 0; line < lines; line++) {
        const base = line * stride
        let sum = 0
        let count = 0
        for (let i = -radius; i < length; i++) {
          if (i + radius < length) {
            sum += from[base + (i + radius) * step]!
            count++
          }
          if (i - radius - 1 >= 0) {
            sum -= from[base + (i - radius - 1) * step]!
            count--
          }
          if (i >= 0) to[base + i * step] = sum / count
        }
      }
      from = to
    }
  }
  return from
}

export const findSky = (image: LinearImage): SkyMap => {
  const { width, height, data } = downscale(image, LONG_EDGE)
  const size = width * height
  const luma = new Float32Array(size)
  const rg = new Float32Array(size)
  const bg = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    const r = Math.max(data[i * 3]! / 65535, 1e-5)
    const g = Math.max(data[i * 3 + 1]! / 65535, 1e-5)
    const b = Math.max(data[i * 3 + 2]! / 65535, 1e-5)
    luma[i] = Math.log2(0.2627 * r + 0.678 * g + 0.0593 * b)
    rg[i] = Math.log2(r / g)
    bg[i] = Math.log2(b / g)
  }
  const sorted = Float32Array.from(luma).sort()
  const bright = sorted[Math.floor((size - 1) * 0.95)]! - 1
  const middle = sorted[Math.floor((size - 1) * 0.5)]!

  const isCandidate = (i: number) =>
    (bg[i]! > 0.15 && rg[i]! < 0.05 && bg[i]! > -rg[i]! && luma[i]! > middle - 1.5)
    || (luma[i]! > bright && Math.abs(rg[i]!) < 0.35 && bg[i]! > -0.4)

  const region = new Uint8Array(size)
  const neighbors = (i: number) => {
    const x = i % width
    return [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width < size ? i + width : -1]
  }
  const parts: { pixels: number[], luma: number }[] = []
  for (let x = 0; x < width; x++) {
    if (region[x] || !isCandidate(x)) continue
    const pixels = [x]
    region[x] = 1
    let sum = 0
    for (let k = 0; k < pixels.length; k++) {
      const i = pixels[k]!
      sum += luma[i]!
      for (const n of neighbors(i)) {
        if (n < 0 || region[n] || !isCandidate(n)) continue
        if (Math.abs(luma[n]! - luma[i]!) > EDGE_EV) continue
        if (Math.abs(bg[n]! - bg[i]!) > EDGE_CHROMA || Math.abs(rg[n]! - rg[i]!) > EDGE_CHROMA) continue
        region[n] = 1
        pixels.push(n)
      }
    }
    parts.push({ pixels, luma: sum / pixels.length })
  }
  // 数画素だけの明るい点を基準にしない
  const brightest = Math.max(...parts.filter(p => p.pixels.length > size * 0.005).map(p => p.luma))
  for (const part of parts) {
    if (part.luma < brightest - DARKER_EV) for (const i of part.pixels) region[i] = 0
  }

  // 空は下ほど明るく、海は水平線から急に暗くなる。横並びでそろって暗くなる行から下は海とみなす
  for (let y = HORIZON_SPAN; y < height - HORIZON_SPAN; y++) {
    const drops: number[] = []
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const below = i + HORIZON_SPAN * width
      if (region[i] && region[below]) drops.push(luma[below]! - luma[i - HORIZON_SPAN * width]!)
    }
    if (drops.length < width * 0.15) continue
    drops.sort((a, b) => a - b)
    // 8割の列で暗くなっていれば水平線。雲の縁や山の斜面は、列によってばらつく
    if (drops[Math.floor(drops.length * 0.8)]! > HORIZON_EV) continue
    region.fill(0, (y + 1) * width)
    break
  }

  // 空に囲まれた明るい部分は雲とみなして含める
  const seen = Uint8Array.from(region)
  for (let start = 0; start < size; start++) {
    if (seen[start]) continue
    const part = [start]
    seen[start] = 1
    let touchesEdge = false
    let sum = 0
    let around = 0
    let aroundCount = 0
    for (let k = 0; k < part.length; k++) {
      const i = part[k]!
      const x = i % width
      if (x === 0 || x === width - 1 || i >= size - width) touchesEdge = true
      sum += luma[i]!
      for (const n of neighbors(i)) {
        if (n < 0) continue
        if (region[n]) {
          around += luma[n]!
          aroundCount++
        }
        else if (!seen[n]) {
          seen[n] = 1
          part.push(n)
        }
      }
    }
    if (!touchesEdge && aroundCount && sum / part.length > around / aroundCount - 0.2) for (const i of part) region[i] = 2
  }

  // 周りの空の平均と比べて、範囲を整える
  const channels = [luma, rg, bg]
  const average = (radius: number) => {
    const weight = Float32Array.from(region, v => (v ? 1 : 0))
    return {
      total: blur(weight, width, height, radius),
      sums: channels.map(c => blur(c.map((v, i) => v * weight[i]!), width, height, radius)),
    }
  }
  // かすんだ山の日陰は空となめらかにつながる。空は暗い所ほど青いので、暗いのに青くない部分を外す
  for (let pass = 0; pass < 3; pass++) {
    const { total, sums } = average(20)
    for (let i = 0; i < size; i++) {
      if (!region[i]) continue
      const darker = sums[0]![i]! / total[i]! - luma[i]!
      const duller = sums[2]![i]! / total[i]! - bg[i]!
      if (darker > 0.2 && duller > 0.04) region[i] = 0
    }
  }
  // 物に囲まれて上端とつながらない空も、周りの空とほぼ同じ色なら含める
  const lowest = Math.floor(region.findLastIndex(v => v > 0) / width)
  const { total, sums } = average(20)
  for (let i = 0; i < (lowest + 1) * width; i++) {
    if (region[i] || total[i]! < 0.05 || !isCandidate(i)) continue
    const off = channels.map((c, k) => Math.abs(c[i]! - sums[k]![i]! / total[i]!))
    if (off[0]! < 0.2 && off[1]! < 0.08 && off[2]! < 0.08) region[i] = 1
  }

  let count = 0
  for (const v of region) if (v) count++
  const coverage = count / size
  const out = new Float32Array(size * 4)
  if (coverage < MIN_COVERAGE) return { width, height, data: out, coverage: 0 }

  // 空の色を近くへ延ばす。近い範囲の平均を優先し、届かない所は広い範囲の平均で埋める
  const weight = Float32Array.from(region, v => (v ? 1 : 0))
  const levels = [6, 20, 80].map(average)
  const mean = channels.map(c => c.reduce((s, v, i) => s + v * weight[i]!, 0) / count)
  // 輪郭は描画側で決めるので、範囲は少し広げておく
  const near = blur(weight, width, height, 2)
  for (let i = 0; i < size; i++) {
    const level = levels.find(l => l.total[i]! > 0.05)
    for (let c = 0; c < 3; c++) out[i * 4 + c] = level ? level.sums[c]![i]! / level.total[i]! : mean[c]!
    out[i * 4 + 3] = Math.min(1, near[i]! * 2.5)
  }
  return { width, height, data: out, coverage }
}

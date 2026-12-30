import { blur } from './blur'
import { downscale } from './resample'
import type { LinearImage } from './develop'

/**
 * 場所ごとの明るさと、かすみの濃さ。どちらも小さな画像で求め、renderer.ts が画素の輝度と組み合わせて元の輪郭に戻す。
 * 「輪郭を保つぼかし」(guided filter)の係数で持つので、縮小した地図でも境目がにじまない。
 */
export interface LocalMap {
  width: number
  height: number
  /** 画素ごとに [a, b, c, d]。まわりの明るさ(log2) = a×log2輝度 + b、かすみの濃さ(0〜1) = c×log2輝度 + d */
  data: Float32Array
  /** かすみそのものの色 */
  air: [number, number, number]
  /** 写真全体のかすみ具合(0〜1)。遠くまで濃いほど大きい */
  haze: number
  /** 場所ごとの明るさの幅(EV)。逆光や、明るい空と暗い地面で大きくなる */
  spread: number
}

const LONG_EDGE = 256
const RADIUS = 14
// これより小さい明暗(EV)は模様とみなして残し、大きい明暗は場所の違いとみなす
const TEXTURE_EV = 0.5
const DARK_RADIUS = 3

const LUMA = [0.2627, 0.678, 0.0593] as const

/** guide の直線で target を近似する係数を、場所ごとに求める */
const guided = (guide: Float32Array, target: Float32Array, width: number, height: number, epsilon: number) => {
  const mean = (values: Float32Array) => blur(values, width, height, RADIUS, 1)
  const meanGuide = mean(guide)
  const meanTarget = mean(target)
  const meanSquare = mean(guide.map(v => v * v))
  const meanProduct = mean(guide.map((v, i) => v * target[i]!))
  const slope = guide.map((_, i) =>
    (meanProduct[i]! - meanGuide[i]! * meanTarget[i]!) / (Math.max(0, meanSquare[i]! - meanGuide[i]! ** 2) + epsilon))
  const offset = guide.map((_, i) => meanTarget[i]! - slope[i]! * meanGuide[i]!)
  return { slope: mean(slope), offset: mean(offset) }
}

/** 縦横の範囲の最小値 */
const erode = (source: Float32Array, width: number, height: number, radius: number) => {
  const pass = (from: Float32Array, step: number, position: (i: number) => number, length: number) =>
    from.map((_, i) => {
      const at = position(i)
      let low = Infinity
      for (let k = Math.max(-radius, -at); k <= Math.min(radius, length - 1 - at); k++) low = Math.min(low, from[i + k * step]!)
      return low
    })
  return pass(pass(source, 1, i => i % width, width), width, i => Math.floor(i / width), height)
}

const percentile = (values: Float32Array, p: number) => Float32Array.from(values).sort()[Math.floor((values.length - 1) * p)]!

export const findLocal = (image: LinearImage): LocalMap => {
  const { width, height, data } = downscale(image, LONG_EDGE)
  const size = width * height
  const channels = [0, 1, 2].map(c => Float32Array.from({ length: size }, (_, i) => Math.max(data[i * 3 + c]! / 65535, 1e-5)))
  const luma = Float32Array.from({ length: size }, (_, i) =>
    Math.log2(channels[0]![i]! * LUMA[0] + channels[1]![i]! * LUMA[1] + channels[2]![i]! * LUMA[2]))

  // かすみのない場所では、RGBのどれかがほぼ0になる。3つとも明るい場所ほどかすんでいるとみなす
  const darkest = (scale: readonly number[]) => erode(
    Float32Array.from({ length: size }, (_, i) => Math.min(...channels.map((c, k) => c[i]! / scale[k]!))),
    width, height, DARK_RADIUS,
  )
  const dark = darkest([1, 1, 1])
  const limit = percentile(dark, 0.99)
  const air = channels.map((c) => {
    let sum = 0
    let count = 0
    for (let i = 0; i < size; i++) {
      if (dark[i]! < limit) continue
      sum += c[i]!
      count++
    }
    return Math.max(sum / count, 1e-3)
  }) as [number, number, number]
  const density = darkest(air).map(v => Math.min(1, v))

  const base = guided(luma, luma, width, height, TEXTURE_EV ** 2)
  const veil = guided(luma, density, width, height, 0.02)
  const out = new Float32Array(size * 4)
  const around = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    out.set([base.slope[i]!, base.offset[i]!, veil.slope[i]!, veil.offset[i]!], i * 4)
    around[i] = base.slope[i]! * luma[i]! + base.offset[i]!
  }
  return {
    width, height, data: out, air,
    // 空は晴れていても濃く出るので、手前から中ほどにあたる暗い側の値で見る
    haze: percentile(density, 0.3),
    spread: percentile(around, 0.95) - percentile(around, 0.05),
  }
}

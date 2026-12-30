import { CURVE_POINTS, curveKey, defaultCurve, type CurveSettings } from './curve'

// 両端をここまで広げる。真っ黒・真っ白に張り付かせない
const BLACK = 0.03
const WHITE = 0.97
const MIDDLE = 0.45
// 夜景や霧を、普通の明るさの写真に変えてしまわないための上限
const MAX_BLACK_SHIFT = 0.07
const MAX_WHITE_SHIFT = 0.12
const MAX_MIDDLE_SHIFT = 0.05
// もともとの色を「色かぶり」と間違えても、大きく崩れない量に抑える
const CAST_STRENGTH = 0.6
const MAX_CAST = 0.04
const NEUTRAL = 0.18
const MIN_NEUTRAL = 0.02

const limit = (v: number, max: number) => Math.min(max, Math.max(-max, v))
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/**
 * カーブをかける前の表示画像(sRGB, RGBA 8bit)のヒストグラムから、カーブを決める。
 * 全体: 使われていない両端を詰めて明暗の幅を広げ、中央の明るさを少し整える。
 * 赤・緑・青: 灰色に近い画素のRGBがずれていれば、明るさの段階ごとに揃える。
 * 夕空や薄い青空は灰色に近くても本来の色なので、isSky の画素は色の判定に使わない。
 */
export const autoCurve = (rgba: Uint8ClampedArray | Uint8Array, isSky: (index: number) => boolean = () => false): CurveSettings => {
  const result = defaultCurve()
  const total = Math.floor(rgba.length / 4)
  if (!total) return result

  const bins = new Uint32Array(256)
  // 暗部・中間・明部ごとの、灰色に近い画素の [重み, 赤, 緑, 青のずれ]
  const zones = [0.25, 0.5, 0.75].map(x => ({ x, sums: [0, 0, 0, 0] }))
  for (let i = 0; i < total; i++) {
    const [r, g, b] = [rgba[i * 4]! / 255, rgba[i * 4 + 1]! / 255, rgba[i * 4 + 2]! / 255]
    const y = luma(r, g, b)
    bins[Math.round(y * 255)]!++
    const high = Math.max(r, g, b)
    if (high > 0.97 || y < 0.06 || (high - Math.min(r, g, b)) / high > NEUTRAL || isSky(i)) continue
    for (const { x, sums } of zones) {
      const weight = Math.max(0, 1 - Math.abs(y - x) / 0.25)
      if (!weight) continue
      for (const [k, v] of [1, r - y, g - y, b - y].entries()) sums[k]! += v * weight
    }
  }
  const at = (p: number) => {
    let seen = 0
    for (let i = 0; i < 256; i++) {
      seen += bins[i]!
      if (seen >= total * p) return i / 255
    }
    return 1
  }

  const black = Math.min(Math.max(at(0.005) - BLACK, 0), MAX_BLACK_SHIFT)
  const white = Math.min(Math.max(WHITE - at(0.995), 0), MAX_WHITE_SHIFT)
  const levels = (x: number) => (x - black) / (1 - black - white)
  const lift = limit((MIDDLE - levels(at(0.5))) * 0.3, MAX_MIDDLE_SHIFT)
  for (const { id, x } of CURVE_POINTS) {
    const y = levels(x)
    result[curveKey('All', id)] = Math.round((y + lift * 4 * x * (1 - x) - x) * 100)
  }

  for (const [k, channel] of (['Red', 'Green', 'Blue'] as const).entries()) {
    for (const [z, { sums }] of zones.entries()) {
      if (sums[0]! < total * MIN_NEUTRAL) continue
      const shift = limit((-sums[k + 1]! / sums[0]!) * CAST_STRENGTH, MAX_CAST)
      // -0 を残さない
      result[curveKey(channel, CURVE_POINTS[z + 1]!.id)] = Math.round(shift * 100) || 0
    }
  }
  return result
}

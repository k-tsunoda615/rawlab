/**
 * トーンカーブ。画面に出す直前の値(sRGB, 0〜1)を、横5か所の点を通るなめらかな線で置き換える。
 * 点の値は斜めの直線からのずれ(%)で持つので、全部0なら何も変わらない。
 */
export const CURVE_CHANNELS = [
  { id: 'All', label: '全体', color: '#d8d8d8' },
  { id: 'Red', label: '赤', color: '#e0665e' },
  { id: 'Green', label: '緑', color: '#5fbf66' },
  { id: 'Blue', label: '青', color: '#6a97ea' },
] as const
export const CURVE_POINTS = [
  { id: 0, x: 0, label: '黒' },
  { id: 1, x: 0.25, label: '暗部' },
  { id: 2, x: 0.5, label: '中間' },
  { id: 3, x: 0.75, label: '明部' },
  { id: 4, x: 1, label: '白' },
] as const
export const CURVE_LIMIT = 50
export const CURVE_LUT_SIZE = 256

export type CurveChannel = typeof CURVE_CHANNELS[number]['id']
export type CurveKey = `curve${CurveChannel}${typeof CURVE_POINTS[number]['id']}`
export type CurveSettings = Record<CurveKey, number>

export const curveKey = (channel: CurveChannel, point: typeof CURVE_POINTS[number]['id']): CurveKey => `curve${channel}${point}`

export const CURVE_KEYS: readonly CurveKey[] = CURVE_CHANNELS.flatMap(c => CURVE_POINTS.map(p => curveKey(c.id, p.id)))

export const defaultCurve = () => Object.fromEntries(CURVE_KEYS.map(key => [key, 0])) as CurveSettings

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** 5つの点を通る線。途中で上下に波打たないよう傾きを抑える(monotone cubic) */
export const curveFunction = (settings: CurveSettings, channel: CurveChannel) => {
  const xs = CURVE_POINTS.map(p => p.x)
  const ys = CURVE_POINTS.map(p => p.x + settings[curveKey(channel, p.id)] / 100)
  // 点の上下が入れ替わると明暗が反転するので、右の点は左の点より下げない
  for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i]!, ys[i - 1]!)
  const step = xs[1]!
  const slopes = ys.slice(1).map((y, i) => (y - ys[i]!) / step)
  const tangents = ys.map((_, i) => {
    const before = slopes[i - 1]
    const after = slopes[i]
    if (before === undefined) return after!
    if (after === undefined) return before
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after)
  })
  return (x: number) => {
    const i = Math.min(slopes.length - 1, Math.floor(clamp01(x) / step))
    const t = (clamp01(x) - xs[i]!) / step
    const t2 = t * t
    const t3 = t2 * t
    return clamp01(
      (2 * t3 - 3 * t2 + 1) * ys[i]! + (t3 - 2 * t2 + t) * step * tangents[i]!
      + (3 * t2 - 2 * t3) * ys[i + 1]! + (t3 - t2) * step * tangents[i + 1]!,
    )
  }
}

export const hasCurve = (settings: CurveSettings) => CURVE_KEYS.some(key => settings[key] !== 0)

/** 全体のカーブに続けて色別のカーブをかけた、RGBAの参照表 */
export const buildCurveLut = (settings: CurveSettings) => {
  const all = curveFunction(settings, 'All')
  const channels = (['Red', 'Green', 'Blue'] as const).map(c => curveFunction(settings, c))
  const lut = new Float32Array(CURVE_LUT_SIZE * 4)
  for (let i = 0; i < CURVE_LUT_SIZE; i++) {
    const v = all(i / (CURVE_LUT_SIZE - 1))
    lut.set([...channels.map(c => c(v)), 1], i * 4)
  }
  return lut
}

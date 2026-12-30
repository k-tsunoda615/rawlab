import { describe, expect, it } from 'vitest'
import { ASK_ADJUSTMENTS } from '../app/utils/adjustments'
import { isCurveRequest, isResetRequest } from '../app/utils/askAdjust'
import { autoCurve } from '../app/utils/autoCurve'
import { CURVE_KEYS, buildCurveLut, curveFunction, defaultCurve, hasCurve } from '../app/utils/curve'
import { defaultSettings } from '../app/utils/develop'
import { OUTPUT_FORMAT, userMessage } from '../worker/ask'

const pixels = (count: number, color: (t: number) => [number, number, number]) =>
  Uint8ClampedArray.from(Array.from({ length: count }, (_, i) => [...color(i / (count - 1)).map(v => v * 255), 255]).flat())

describe('トーンカーブ', () => {
  it('点が全部0なら何も変えない', () => {
    const curve = curveFunction(defaultCurve(), 'All')
    for (const x of [0, 0.1, 0.33, 0.5, 0.9, 1]) expect(curve(x)).toBeCloseTo(x, 6)
    expect(hasCurve(defaultCurve())).toBe(false)
  })

  it('点を通り、極端に動かしても明暗が反転しない', () => {
    const settings = { ...defaultCurve(), curveAll1: 50, curveAll2: -50, curveAll3: 10 }
    const curve = curveFunction(settings, 'All')
    expect(curve(0.25)).toBeCloseTo(0.75, 5)
    for (let i = 1; i <= 100; i++) expect(curve(i / 100)).toBeGreaterThanOrEqual(curve((i - 1) / 100) - 1e-9)
  })

  it('色別のカーブはその色だけに効く', () => {
    const lut = buildCurveLut({ ...defaultCurve(), curveRed2: 10 })
    const middle = 128 * 4
    expect(lut[middle]).toBeGreaterThan(0.58)
    expect(lut[middle + 1]).toBeCloseTo(128 / 255, 4)
  })
})

describe('カーブの自動補正', () => {
  const apply = (rgba: Uint8ClampedArray) => ({ curve: autoCurve(rgba), lut: buildCurveLut(autoCurve(rgba)) })

  it('眠い写真は、明暗の幅を広げる', () => {
    const { curve, lut } = apply(pixels(2000, t => Array(3).fill(0.1 + t * 0.75) as [number, number, number]))
    expect(curve.curveAll0).toBeLessThan(0)
    expect(curve.curveAll4).toBeGreaterThan(0)
    expect(lut[26 * 4]).toBeLessThan(0.08)
    expect(lut[217 * 4]).toBeGreaterThan(0.92)
  })

  it('幅を使い切っている写真は、ほとんど動かさない', () => {
    const { curve } = apply(pixels(2000, t => [t, t, t]))
    for (const key of CURVE_KEYS) expect(Math.abs(curve[key]), key).toBeLessThanOrEqual(2)
  })

  it('灰色の色かぶりを減らし、鮮やかな色だけの写真では色を変えない', () => {
    const { curve } = apply(pixels(2000, t => [t * 0.98, t * 0.94, t * 0.88]))
    expect(curve.curveBlue2).toBeGreaterThan(0)
    expect(curve.curveRed2).toBeLessThan(0)
    const cast = pixels(2000, t => [t * 0.98, t * 0.94, t * 0.88])
    expect(autoCurve(cast, () => true).curveBlue2).toBe(0)
    const sunset = apply(pixels(2000, t => [t, t * 0.6, t * 0.3])).curve
    for (const key of CURVE_KEYS.filter(k => !k.startsWith('curveAll'))) expect(sunset[key], key).toBe(0)
  })
})

describe('言葉での指示', () => {
  it('カーブと、元に戻すだけの指示を見分ける', () => {
    for (const text of ['カーブを自動で整えて', 'ヒストグラムに合わせて調整して', '自動補正して', '自動で調整']) expect(isCurveRequest(text), text).toBe(true)
    for (const text of ['カーブを自動で整えて、暖かく', '自動', '明るく']) expect(isCurveRequest(text), text).toBe(false)
    for (const text of ['元に戻して', '全部リセットして']) expect(isResetRequest(text), text).toBe(true)
    expect(isResetRequest('空だけ元に戻して')).toBe(false)
  })

  it('カーブの点はClaudeに送らず、答えさせない', () => {
    const settings = defaultSettings()
    const ranges = Object.fromEntries(Object.keys(settings).map(k => [k, { min: 0, max: 1 }])) as never
    expect(userMessage({ instruction: '明るく', current: settings, initial: settings, ranges, histogram: null })).not.toContain('curve')
    expect(JSON.stringify(OUTPUT_FORMAT)).not.toContain('curve')
    expect(ASK_ADJUSTMENTS.length).toBeGreaterThan(10)
  })
})

import { describe, expect, it } from 'vitest'
import {
  applyGeometry, cameraCrop, clampRect, cropImage, defaultGeometry, fitAspect, geometrySize, rotateCrop, straightenScale,
} from '../app/utils/geometry'

/** 画素ごとに番号(R=番号、G=0、B=0)を入れた画像 */
const numbered = (width: number, height: number) => {
  const data = new Uint16Array(width * height * 3)
  for (let i = 0; i < width * height; i++) data[i * 3] = i + 1
  return { width, height, data, gain: 1 }
}
const reds = (image: { data: Uint16Array }) => [...image.data].filter((_, i) => i % 3 === 0)

describe('向き', () => {
  // 1 2 3
  // 4 5 6
  const image = numbered(3, 2)

  it('右に90度回す', () => {
    const out = applyGeometry(image, { ...defaultGeometry(), quarter: 1 })
    expect([out.width, out.height]).toEqual([2, 3])
    expect(reds(out)).toEqual([4, 1, 5, 2, 6, 3])
  })

  it('180度と左に90度', () => {
    expect(reds(applyGeometry(image, { ...defaultGeometry(), quarter: 2 }))).toEqual([6, 5, 4, 3, 2, 1])
    expect(reds(applyGeometry(image, { ...defaultGeometry(), quarter: 3 }))).toEqual([3, 6, 2, 5, 1, 4])
  })

  it('切り抜きは傾き補正後の画像に対する割合で決まる', () => {
    const out = applyGeometry(numbered(4, 4), { ...defaultGeometry(), crop: { x: 0.5, y: 0.25, width: 0.5, height: 0.5 } })
    expect([out.width, out.height]).toEqual([2, 2])
    expect(reds(out)).toEqual([7, 8, 11, 12])
  })

  it('何も変えなければ同じ画像を返す', () => {
    expect(applyGeometry(image, defaultGeometry())).toBe(image)
  })
})

describe('傾き補正', () => {
  it('傾けても、元と同じ縦横比で内側に収める', () => {
    expect(straightenScale(600, 400, 0)).toBe(1)
    const scale = straightenScale(600, 400, 5)
    expect(scale).toBeLessThan(1)
    const size = geometrySize(600, 400, { ...defaultGeometry(), angle: 5 })
    expect(size.width / size.height).toBeCloseTo(1.5, 1)
  })

  it('一様な画像は傾けても一様なまま(端に何もない画素が出ない)', () => {
    const data = new Uint16Array(60 * 40 * 3).fill(30000)
    const out = applyGeometry({ width: 60, height: 40, data, gain: 1 }, { ...defaultGeometry(), angle: -8 })
    expect([...out.data].every(v => Math.abs(v - 30000) <= 1)).toBe(true)
  })
})

describe('カメラ推奨の切り抜き', () => {
  const base = { width: 7376, height: 4932, raw_width: 7392, raw_height: 4950, left_margin: 8, top_margin: 6 }

  it('RAW全体基準の値を、有効画素の範囲の座標に直す', () => {
    const crop = cameraCrop({ ...base, raw_inset_crops: [{ cleft: 16, ctop: 16, cwidth: 7360, cheight: 4912 }] }, { width: 7376, height: 4932 })
    expect(crop).toEqual({ x: 8, y: 10, width: 7360, height: 4912 })
  })

  it('縦位置(右に90度)の写真では範囲も回す', () => {
    const crop = cameraCrop({ ...base, flip: 6, raw_inset_crops: [{ cleft: 16, ctop: 16, cwidth: 7360, cheight: 4912 }] }, { width: 4932, height: 7376 })
    expect(crop).toEqual({ x: 4932 - 10 - 4912, y: 8, width: 4912, height: 7360 })
  })

  it('値がない・大きく切る・出力と合わないときは使わない', () => {
    expect(cameraCrop(base, { width: 7376, height: 4932 })).toBeNull()
    expect(cameraCrop({ ...base, raw_inset_crops: [{ cleft: 0, ctop: 0, cwidth: 4000, cheight: 4000 }] }, { width: 7376, height: 4932 })).toBeNull()
    expect(cameraCrop({ ...base, raw_inset_crops: [{ cleft: 16, ctop: 16, cwidth: 7360, cheight: 4912 }] }, { width: 4932, height: 7376 })).toBeNull()
  })

  it('画素の範囲を切り出す', () => {
    const out = cropImage(numbered(4, 3), { x: 1, y: 1, width: 2, height: 2 })
    expect(reds(out)).toEqual([6, 7, 10, 11])
  })
})

describe('切り抜き枠', () => {
  it('縦横比に合わせて、中心を保ったまま縮める', () => {
    const r = fitAspect({ x: 0, y: 0, width: 1, height: 1 }, 1, { width: 600, height: 400 })
    expect(r.width * 600).toBeCloseTo(400)
    expect(r.height).toBeCloseTo(1)
    expect(r.x + r.width / 2).toBeCloseTo(0.5)
  })

  it('90度回すと枠も回り、4回で元に戻る', () => {
    const r = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }
    let s = r
    for (let i = 0; i < 4; i++) s = rotateCrop(s, true)
    expect(s.x).toBeCloseTo(r.x)
    expect(s.y).toBeCloseTo(r.y)
    const back = rotateCrop(rotateCrop(r, true), false)
    for (const k of ['x', 'y', 'width', 'height'] as const) expect(back[k]).toBeCloseTo(r[k])
  })

  it('はみ出しを収める', () => {
    expect(clampRect({ x: 0.9, y: -0.1, width: 0.3, height: 0.01 })).toEqual({ x: 0.7, y: 0, width: 0.3, height: 0.05 })
  })
})

import { describe, expect, it } from 'vitest'
import {
  COLOR_BANDS, LUT_MAX_EV, LUT_MIN_EV, bandAmounts, buildToneLut, channelGains, defaultSettings, displayCurve, estimateExposure, toneOffset,
} from '../app/utils/develop'
import { downscale, fitSize } from '../app/utils/resample'

describe('トーン', () => {
  it('どの設定でも、明るい画素が暗い画素より暗くなることはない', () => {
    for (const highlights of [-100, 0, 100]) {
      for (const shadows of [-100, 0, 100]) {
        for (const contrast of [-100, 0, 100]) {
          const s = { ...defaultSettings(), highlights, shadows, contrast }
          let previous = 0
          for (let ev = LUT_MIN_EV; ev <= LUT_MAX_EV; ev += 0.05) {
            const y = displayCurve(2 ** (ev + toneOffset(ev, s)), contrast)
            expect(y).toBeGreaterThanOrEqual(previous)
            previous = y
          }
        }
      }
    }
  })

  it('参照表は黒を0、白を1以下に収める', () => {
    const lut = buildToneLut(defaultSettings())
    expect(lut[1]).toBe(0)
    expect(lut.at(-1)).toBeLessThanOrEqual(1)
    expect(lut.at(-1)).toBeGreaterThan(0.99)
  })

  it('ハイライトとシャドウは、それぞれの明るさの範囲だけに効く', () => {
    expect(toneOffset(0, { ...defaultSettings(), highlights: -100 })).toBeLessThan(-0.5)
    expect(toneOffset(-7, { ...defaultSettings(), highlights: -100 })).toBeCloseTo(0)
    expect(toneOffset(-6, { ...defaultSettings(), shadows: 100 })).toBeGreaterThan(0.5)
    expect(toneOffset(0, { ...defaultSettings(), shadows: 100 })).toBeCloseTo(0)
  })
})

describe('倍率', () => {
  it('露出+1で2倍、ホワイトバランスで輝度は変わらない', () => {
    expect(channelGains({ ...defaultSettings(), exposure: 1 }, 1)[1]).toBeCloseTo(2)
    const [r, g, b] = channelGains({ ...defaultSettings(), temperature: 80, tint: -40 }, 1)
    expect(r * 0.2627 + g * 0.678 + b * 0.0593).toBeCloseTo(1)
    expect(r).toBeGreaterThan(b)
  })

  it('自動露出は暗い画像を持ち上げる', () => {
    const data = new Uint16Array(300).fill(65535 * 0.045)
    expect(estimateExposure({ width: 10, height: 10, data, gain: 1 })).toBeCloseTo(1.2, 1)
  })
})

describe('色ごと', () => {
  it('初期値では何も変えず、青・緑・オレンジの順に渡す', () => {
    expect(bandAmounts(defaultSettings())).toEqual({ saturation: [0, 0, 0], luminance: [0, 0, 0] })
    expect(bandAmounts({ ...defaultSettings(), blueSaturation: 50, orangeLuminance: -20 }))
      .toEqual({ saturation: [0.5, 0, 0], luminance: [0, 0, -0.2] })
  })

  it('色域どうしは、完全に効く範囲が重ならない', () => {
    for (const a of COLOR_BANDS) {
      for (const b of COLOR_BANDS) {
        if (a === b) continue
        const gap = Math.abs(((a.hue - b.hue + 540) % 360) - 180)
        expect(gap).toBeGreaterThanOrEqual(a.full + b.zero)
      }
    }
  })
})

describe('縮小', () => {
  it('縦横比を保ち、拡大はしない', () => {
    expect(fitSize(6000, 4000, 3000)).toEqual({ width: 3000, height: 2000 })
    expect(fitSize(800, 600, 3000)).toEqual({ width: 800, height: 600 })
  })

  it('端数のある縮小でも一様な画像は一様なまま', () => {
    const image = { width: 101, height: 67, data: new Uint16Array(101 * 67 * 3).fill(60000), gain: 2 }
    const small = downscale(image, 40)
    expect(small.width).toBe(40)
    expect(small.gain).toBe(2)
    expect([...small.data].every(v => Math.abs(v - 60000) <= 1)).toBe(true)
  })

  it('2×2画素を平均する', () => {
    const data = new Uint16Array([0, 0, 0, 100, 200, 300, 100, 200, 300, 200, 400, 600])
    expect([...downscale({ width: 2, height: 2, data, gain: 1 }, 1).data]).toEqual([100, 200, 300])
  })
})

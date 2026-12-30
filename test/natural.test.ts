import { describe, expect, it } from 'vitest'
import { isNaturalRequest } from '../app/utils/askAdjust'
import { defaultSettings } from '../app/utils/develop'
import { findLocal } from '../app/utils/local'
import { naturalLook } from '../app/utils/natural'
import { estimateNoise } from '../app/utils/noise'
import { findSky } from '../app/utils/sky'

const WIDTH = 160
const HEIGHT = 120
type Rgb = [number, number, number]

const paint = (color: (x: number, y: number) => Rgb) => {
  const data = new Uint16Array(WIDTH * HEIGHT * 3)
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) color(x, y).forEach((v, c) => { data[(y * WIDTH + x) * 3 + c] = Math.min(1, Math.max(0, v)) * 65535 })
  }
  return { width: WIDTH, height: HEIGHT, data, gain: 1 }
}
/** 場所(x, y)で、輝度evの画素のまわりの明るさ */
const around = (map: ReturnType<typeof findLocal>, x: number, y: number, ev: number) => {
  const i = (y * map.width + x) * 4
  return map.data[i]! * ev + map.data[i + 1]!
}

describe('場所ごとの明るさ', () => {
  it('細かい模様はならし、明るい場所と暗い場所の境目は残す', () => {
    // 上が明るく下が暗い。どちらにも±0.2EVの模様がある
    const ev = (x: number, y: number) => (y < 60 ? -1 : -5) + (x % 2 ? 0.2 : -0.2)
    const map = findLocal(paint((x, y) => Array(3).fill(2 ** ev(x, y)) as Rgb))
    expect(Math.abs(around(map, 80, 20, -0.8) - around(map, 80, 20, -1.2))).toBeLessThan(0.1)
    expect(around(map, 80, 57, -1)).toBeCloseTo(-1, 0)
    expect(around(map, 80, 62, -5)).toBeCloseTo(-5, 0)
    expect(map.spread).toBeGreaterThan(3)
  })

  it('かすんだ写真を、くっきりした写真と見分ける', () => {
    const scene = (x: number, y: number): Rgb => ((x >> 3) + (y >> 3)) % 2 ? [0.3, 0.1, 0.01] : [0.02, 0.15, 0.05]
    const clear = findLocal(paint((x, y) => (y < 20 ? [0.6, 0.65, 0.7] : scene(x, y))))
    const hazy = findLocal(paint((x, y) => (y < 20 ? [0.6, 0.65, 0.7] : scene(x, y).map(v => v * 0.4 + 0.65 * 0.6) as Rgb)))
    expect(clear.haze).toBeLessThan(0.15)
    expect(hazy.haze).toBeGreaterThan(0.45)
  })
})

describe('ノイズの大きさ', () => {
  it('明るさに関わらず、加えたノイズに近い値になる', () => {
    let seed = 1
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const normal = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random())
    const noisy = (level: number) => estimateNoise(paint(() => Array(3).fill((Math.sqrt(level) + normal() * 0.02) ** 2) as Rgb))
    expect(noisy(0.05)).toBeGreaterThan(0.014)
    expect(noisy(0.05)).toBeLessThan(0.024)
    expect(noisy(0.5) / noisy(0.05)).toBeCloseTo(1, 0)
    expect(estimateNoise(paint(() => [0.2, 0.2, 0.2]))).toBe(0)
  })
})

describe('目で見た印象に近づける', () => {
  const look = (sky: Rgb, noise = 0) => {
    const image = paint((_, y) => (y < 60 ? sky : [0.03, 0.03, 0.015]))
    return naturalLook({ ...defaultSettings(), exposure: 0.5, temperature: 10 }, { sky: findSky(image), local: findLocal(image) }, noise)
  }

  it('青空だけを濃くし、曇り空は青くしない', () => {
    expect(look([0.3, 0.4, 0.7]).skyBlue).toBeGreaterThan(0)
    expect(look([0.7, 0.7, 0.7]).skyBlue).toBe(0)
  })

  it('明暗差があれば縮め、ノイズは多いときだけ取り、露出と色温度は変えない', () => {
    const next = look([0.3, 0.4, 0.7])
    expect(next.balance).toBeGreaterThan(20)
    expect(next.denoise).toBe(0)
    expect(look([0.3, 0.4, 0.7], 0.02).denoise).toBeGreaterThan(40)
    expect(next).toMatchObject({ exposure: 0.5, temperature: 10 })
  })

  it('「目で見た感じに」だけの指示を見分ける', () => {
    for (const text of ['目で見た感じにして', '目で見た感じで', '目で見た印象に近づけて', '見たままにして']) expect(isNaturalRequest(text), text).toBe(true)
    for (const text of ['目で見た感じで、少し暖かく', '空を青くして', '明るく']) expect(isNaturalRequest(text), text).toBe(false)
  })
})

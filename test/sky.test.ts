import { describe, expect, it } from 'vitest'
import { findSky } from '../app/utils/sky'

const WIDTH = 120
const HEIGHT = 80
type Rgb = [number, number, number]
const BLUE: Rgb = [0.3, 0.4, 0.7]
const GROUND: Rgb = [0.12, 0.1, 0.06]

const paint = (color: (x: number, y: number) => Rgb) => {
  const data = new Uint16Array(WIDTH * HEIGHT * 3)
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) color(x, y).forEach((v, c) => { data[(y * WIDTH + x) * 3 + c] = v * 65535 })
  }
  return findSky({ width: WIDTH, height: HEIGHT, data, gain: 1 })
}
const at = (sky: ReturnType<typeof findSky>, x: number, y: number) => sky.data[(y * sky.width + x) * 4 + 3]!

describe('空の判別', () => {
  it('上端からつながる青い部分だけを空とし、離れた青い物は含めない', () => {
    const sky = paint((x, y) => (y < 40 || (x > 50 && x < 70 && y > 60 && y < 75) ? BLUE : GROUND))
    expect(sky.coverage).toBeCloseTo(0.5, 1)
    expect(at(sky, 60, 10)).toBe(1)
    expect(at(sky, 60, 67)).toBe(0)
  })

  it('白く飛んだ空と、空に囲まれた雲も含める', () => {
    expect(paint((_, y) => (y < 40 ? [1, 1, 1] : GROUND)).coverage).toBeCloseTo(0.5, 1)
    const cloudy = paint((x, y) => (y < 40 ? (x > 40 && x < 60 && y > 10 && y < 25 ? [0.9, 0.9, 0.9] : BLUE) : GROUND))
    expect(at(cloudy, 50, 17)).toBe(1)
  })

  it('かすんだ水平線の下の海と、暗い壁は含めない', () => {
    const sea = paint((_, y) => BLUE.map(v => v * (y < 38 ? 1 : y > 43 ? 0.5 : 1 - (y - 38) * 0.09)) as Rgb)
    expect(sea.coverage).toBeGreaterThan(0.4)
    expect(sea.coverage).toBeLessThan(0.6)
    const wall = paint((x, y) => (y > 60 ? GROUND : x < 60 ? [0.07, 0.08, 0.1] : [0.6, 0.65, 0.75]))
    expect(at(wall, 20, 20)).toBe(0)
    expect(at(wall, 100, 20)).toBe(1)
  })

  it('なめらかにつながる灰色の山は外し、物に囲まれた空は含める', () => {
    const haze: Rgb = [0.27, 0.3, 0.38]
    const hill = paint((x, y) => {
      if (y > 60) return GROUND
      const t = x > 40 && x < 80 ? Math.min(1, Math.max(0, (y - 30) / 12)) : 0
      return BLUE.map((v, c) => v * (1 - t) + haze[c]! * t) as Rgb
    })
    expect(at(hill, 60, 10)).toBe(1)
    expect(at(hill, 60, 52)).toBe(0)
    const framed = paint((x, y) => (y > 60 || (x > 40 && x < 80 && y > 20 && !(x > 52 && x < 68 && y > 32 && y < 48)) ? GROUND : BLUE))
    expect(at(framed, 60, 40)).toBe(1)
    expect(at(framed, 45, 40)).toBeLessThan(0.5)
  })

  it('空がなければ見つからなかったとする', () => {
    expect(paint(() => GROUND).coverage).toBe(0)
    // 上端まで木の葉のように細かく明暗が入れ替わる
    expect(paint((x, y) => ((x + y) % 2 ? GROUND : [0.02, 0.03, 0.01])).coverage).toBe(0)
  })
})

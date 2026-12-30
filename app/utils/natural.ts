import { clampSetting } from './adjustments'
import type { DevelopSettings, LinearImage } from './develop'
import { findLocal, type LocalMap } from './local'
import { estimateNoise } from './noise'
import { findSky, type SkyMap } from './sky'

/** 写真を端末内で測った結果。描画と、自動の調整量に使う */
export interface PhotoMaps {
  sky: SkyMap
  local: LocalMap
  /** 描画する画像のノイズの大きさ */
  noise: number
}

/** 空の範囲・場所ごとの明るさ・ノイズを、表示する画像で測る */
export const measureMaps = (image: LinearImage): PhotoMaps => ({ sky: findSky(image), local: findLocal(image), noise: estimateNoise(image) })

const ramp = (value: number, from: number, to: number, max: number) =>
  Math.min(1, Math.max(0, (value - from) / (to - from))) * max

/** 空の平均の青さ log2(B/G)。曇り空はほぼ0になる */
const skyBlueness = ({ data, coverage }: SkyMap) => {
  if (!coverage) return 0
  let sum = 0
  let total = 0
  for (let i = 0; i < data.length; i += 4) {
    sum += data[i + 2]! * data[i + 3]!
    total += data[i + 3]!
  }
  return sum / total
}

/**
 * 目で見た印象に近づける。スマホのカメラが撮影時にしていることを、写真に合わせた量で行う。
 * 明暗差を場所ごとに縮め、かすみとノイズを取り、空・草木・肌を記憶の色へ少し寄せる。
 * noise は元の大きさの写真で測った値。
 */
export const naturalLook = (current: DevelopSettings, { sky, local }: Pick<PhotoMaps, 'sky' | 'local'>, noise: number): DevelopSettings => {
  // 曇り空を青くすると見た印象から離れるので、もともと青い空だけを濃くする
  const blue = ramp(skyBlueness(sky), 0.1, 0.4, 1)
  const look: Partial<DevelopSettings> = {
    balance: 20 + ramp(local.spread, 2, 6, 40),
    dehaze: ramp(local.haze, 0.05, 0.3, 35),
    denoise: ramp(noise, 0.004, 0.02, 70),
    contrast: 10,
    saturation: 8,
    skyBlue: blue * 20,
    skyLuminance: blue * -10,
    greenSaturation: 12,
    orangeSaturation: 6,
  }
  const next = { ...current }
  for (const [key, value] of Object.entries(look) as [keyof DevelopSettings, number][]) next[key] = clampSetting(key, value)
  return next
}

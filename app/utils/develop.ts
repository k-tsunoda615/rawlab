import { defaultCurve, type CurveSettings } from './curve'

/** 現像設定。露出はEV、それ以外は -100〜100 */
export interface DevelopSettings extends CurveSettings {
  exposure: number
  temperature: number
  tint: number
  /** 場所ごとの明暗差を縮める量(0〜100)。部分ごとのメリハリは残す */
  balance: number
  highlights: number
  shadows: number
  contrast: number
  saturation: number
  /** かすみ・ノイズを取る強さ(0〜100) */
  dehaze: number
  denoise: number
  /** シャープの量(0〜150)・半径(元の大きさでの画素)・マスク(0〜100、平らな所にかけない強さ) */
  sharpenAmount: number
  sharpenRadius: number
  sharpenMasking: number
  /** 自動で見つけた空だけに効く青さと明るさ */
  skyBlue: number
  skyLuminance: number
  /** 色域ごとの鮮やかさと明るさ。その色の部分だけに効く */
  blueSaturation: number
  blueLuminance: number
  greenSaturation: number
  greenLuminance: number
  orangeSaturation: number
  orangeLuminance: number
}

export const defaultSettings = (): DevelopSettings => ({
  exposure: 0,
  temperature: 0,
  tint: 0,
  balance: 0,
  highlights: 0,
  shadows: 0,
  contrast: 0,
  saturation: 0,
  dehaze: 0,
  denoise: 0,
  sharpenAmount: 0,
  sharpenRadius: 1,
  sharpenMasking: 0,
  skyBlue: 0,
  skyLuminance: 0,
  blueSaturation: 0,
  blueLuminance: 0,
  greenSaturation: 0,
  greenLuminance: 0,
  orangeSaturation: 0,
  orangeLuminance: 0,
  ...defaultCurve(),
})

/**
 * 色域の中心の色相(度)と幅。中心から full 度までは完全に効き、zero 度で効かなくなる。
 * 青は空と海、緑は草木、オレンジは肌・砂・夕日を想定する。
 */
export const COLOR_BANDS = [
  { hue: 220, full: 40, zero: 60 },
  { hue: 105, full: 40, zero: 60 },
  { hue: 25, full: 20, zero: 40 },
] as const

/** 色域ごと(青・緑・オレンジ)の、鮮やかさの増減(-1〜1)と明るさの増減(EV) */
export const bandAmounts = (s: DevelopSettings) => ({
  saturation: [s.blueSaturation / 100, s.greenSaturation / 100, s.orangeSaturation / 100] as [number, number, number],
  luminance: [s.blueLuminance / 100, s.greenLuminance / 100, s.orangeLuminance / 100] as [number, number, number],
})

/** 16bitリニアRGB(Rec.2020)の画像 */
export interface LinearImage {
  width: number
  height: number
  data: Uint16Array
  /** ハイライト復元のためデコード時に下げた明るさを戻す倍率 */
  gain: number
}

// トーンの参照表はlog2(値)を横軸に取り、暗部の精度を確保する
export const LUT_SIZE = 1024
export const LUT_MIN_EV = -14
export const LUT_MAX_EV = 6

export const MIDDLE_GRAY = 0.18
const BASE_CONTRAST = 1.15
const SHOULDER_START = 0.6
// 最暗部のノイズが浮いて黒が濁るのを抑える
const TOE = 0.004
// 夜景などの意図した暗さを残すため、自動露出は推定値の一部だけ効かせる
const AUTO_EXPOSURE_STRENGTH = 0.6

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** 輝度(log2)に対するハイライト/シャドウの補正量(EV) */
export const toneOffset = (ev: number, s: DevelopSettings) => {
  const stops = ev - Math.log2(MIDDLE_GRAY)
  const highlightMask = smoothstep(-0.5, 3.5, stops)
  // 真っ黒は持ち上げず、黒の締まりを残す
  const shadowMask = (1 - smoothstep(-5, 0.5, stops)) * smoothstep(-12, -5, stops)
  return (s.highlights / 100) * 1.6 * highlightMask + (s.shadows / 100) * 1.8 * shadowMask
}

export const encodeSrgb = (v: number) =>
  v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055

/** 黒の締め → コントラスト → 白側の圧縮 → sRGBエンコード */
export const displayCurve = (v: number, contrast: number) => {
  const power = BASE_CONTRAST * 2 ** ((contrast / 100) * 0.7)
  const toe = (v * v) / (v + TOE)
  const x = MIDDLE_GRAY * (toe / MIDDLE_GRAY) ** power
  const room = 1 - SHOULDER_START
  const y = x <= SHOULDER_START ? x : SHOULDER_START + room * (1 - Math.exp(-(x - SHOULDER_START) / room))
  return encodeSrgb(Math.min(1, y))
}

/** R: 輝度から決まる倍率、G: 各チャンネルの表示値 */
export const buildToneLut = (s: DevelopSettings) => {
  const lut = new Float32Array(LUT_SIZE * 2)
  for (let i = 0; i < LUT_SIZE; i++) {
    const ev = LUT_MIN_EV + ((LUT_MAX_EV - LUT_MIN_EV) * i) / (LUT_SIZE - 1)
    lut[i * 2] = 2 ** toneOffset(ev, s)
    lut[i * 2 + 1] = i === 0 ? 0 : displayCurve(2 ** ev, s.contrast)
  }
  return lut
}

const LUMA = [0.2627, 0.678, 0.0593] as const

/** 露出とホワイトバランスをまとめたRGBの倍率。WBで明るさは変えない */
export const channelGains = (s: DevelopSettings, baseGain: number): [number, number, number] => {
  const t = (s.temperature / 100) * 0.6
  const g = (s.tint / 100) * 0.35
  const wb = [2 ** t, 2 ** -g, 2 ** -t] as const
  const luma = wb[0] * LUMA[0] + wb[1] * LUMA[1] + wb[2] * LUMA[2]
  const scale = (baseGain * 2 ** s.exposure) / luma
  return [wb[0] * scale, wb[1] * scale, wb[2] * scale]
}

/** 中間調を適正な明るさに寄せる。明るい部分が飛ぶ場合はそこで止める */
export const estimateExposure = ({ data, gain }: LinearImage) => {
  const lumas: number[] = []
  const step = Math.max(1, Math.floor(data.length / 3 / 50_000)) * 3
  for (let i = 0; i + 2 < data.length; i += step) {
    const y = data[i]! * LUMA[0] + data[i + 1]! * LUMA[1] + data[i + 2]! * LUMA[2]
    lumas.push(Math.max((y / 65535) * gain, 1e-5))
  }
  if (!lumas.length) return 0
  lumas.sort((a, b) => a - b)
  const mean = 2 ** (lumas.reduce((sum, v) => sum + Math.log2(v), 0) / lumas.length)
  const bright = lumas[Math.floor((lumas.length - 1) * 0.99)]!
  const ev = Math.min(Math.log2(MIDDLE_GRAY / mean), Math.log2(1.5 / bright)) * AUTO_EXPOSURE_STRENGTH
  return Math.round(Math.min(3, Math.max(-2, ev)) * 20) / 20
}

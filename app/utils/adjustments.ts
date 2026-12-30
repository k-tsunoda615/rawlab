import { CURVE_CHANNELS, CURVE_LIMIT, CURVE_POINTS, curveKey } from './curve'
import type { DevelopSettings } from './develop'

export type SettingKey = keyof DevelopSettings

export interface Adjustment {
  key: SettingKey
  label: string
  group: 'light' | 'color' | 'clean' | 'detail' | 'sky' | 'band' | 'curve'
  min: number
  max: number
  step: number
  /** スライダーの背景。色の向きが分かる操作だけに付ける */
  track?: string
}

/** スライダー・変更点・言葉での調整で共用する、各調整の名前と範囲 */
export const ADJUSTMENTS: readonly Adjustment[] = [
  { key: 'exposure', label: '露出', group: 'light', min: -5, max: 5, step: 0.05 },
  { key: 'balance', label: '明暗のバランス', group: 'light', min: 0, max: 100, step: 1 },
  { key: 'highlights', label: 'ハイライト', group: 'light', min: -100, max: 100, step: 1 },
  { key: 'shadows', label: 'シャドウ', group: 'light', min: -100, max: 100, step: 1 },
  { key: 'contrast', label: 'コントラスト', group: 'light', min: -100, max: 100, step: 1 },
  { key: 'temperature', label: '色温度', group: 'color', min: -100, max: 100, step: 1, track: '#5b8fd6, #777, #dba03f' },
  { key: 'tint', label: '色かぶり', group: 'color', min: -100, max: 100, step: 1, track: '#57a65c, #777, #c25fb4' },
  { key: 'saturation', label: '彩度', group: 'color', min: -100, max: 100, step: 1 },
  { key: 'dehaze', label: 'かすみ除去', group: 'clean', min: 0, max: 100, step: 1 },
  { key: 'denoise', label: 'ノイズ除去', group: 'clean', min: 0, max: 100, step: 1 },
  { key: 'sharpenAmount', label: 'シャープの量', group: 'detail', min: 0, max: 150, step: 1 },
  { key: 'sharpenRadius', label: 'シャープの半径', group: 'detail', min: 0.5, max: 2.5, step: 0.1 },
  { key: 'sharpenMasking', label: 'シャープのマスク', group: 'detail', min: 0, max: 100, step: 1 },
  { key: 'skyBlue', label: '空の青さ', group: 'sky', min: -100, max: 100, step: 1, track: '#777, #3f7fd9' },
  { key: 'skyLuminance', label: '空の明るさ', group: 'sky', min: -100, max: 100, step: 1 },
  { key: 'blueSaturation', label: '青の鮮やかさ', group: 'band', min: -100, max: 100, step: 1, track: '#777, #3f7fd9' },
  { key: 'blueLuminance', label: '青の明るさ', group: 'band', min: -100, max: 100, step: 1 },
  { key: 'greenSaturation', label: '緑の鮮やかさ', group: 'band', min: -100, max: 100, step: 1, track: '#777, #4fa04a' },
  { key: 'greenLuminance', label: '緑の明るさ', group: 'band', min: -100, max: 100, step: 1 },
  { key: 'orangeSaturation', label: 'オレンジの鮮やかさ', group: 'band', min: -100, max: 100, step: 1, track: '#777, #e08a3c' },
  { key: 'orangeLuminance', label: 'オレンジの明るさ', group: 'band', min: -100, max: 100, step: 1 },
  ...CURVE_CHANNELS.flatMap(c => CURVE_POINTS.map((p): Adjustment => ({
    key: curveKey(c.id, p.id), label: `カーブ ${c.label}の${p.label}`, group: 'curve', min: -CURVE_LIMIT, max: CURVE_LIMIT, step: 1,
  }))),
]

/**
 * Claudeに動かしてもらう調整。カーブは点が多く、シャープは等倍で見ないと決められないので、
 * どちらも写真を見ずに決められず含めない
 */
export const ASK_ADJUSTMENTS = ADJUSTMENTS.filter(a => a.group !== 'curve' && a.group !== 'detail')

export const adjustmentOf = (key: SettingKey) => ADJUSTMENTS.find(a => a.key === key)!

/** 範囲に収め、スライダーの刻みに揃える */
export const clampSetting = (key: SettingKey, value: number) => {
  const { min, max, step } = adjustmentOf(key)
  const snapped = Math.round(value / step) * step
  return Number(Math.min(max, Math.max(min, snapped)).toFixed(2))
}

export const formatSetting = (key: SettingKey, value: number) => {
  const text = adjustmentOf(key).step < 1 ? value.toFixed(2) : String(Math.round(value))
  return value > 0 ? `+${text}` : text
}

export interface SettingChange {
  key: SettingKey
  label: string
  from: number
  to: number
}

/** 2つの設定の違いを、スライダーの並び順で返す */
export const diffSettings = (from: DevelopSettings, to: DevelopSettings): SettingChange[] =>
  ADJUSTMENTS
    .filter(({ key }) => Math.abs(from[key] - to[key]) > 1e-6)
    .map(({ key, label }) => ({ key, label, from: from[key], to: to[key] }))

export const sameSettings = (a: DevelopSettings, b: DevelopSettings) => diffSettings(a, b).length === 0

/** 書き出しの形式と長辺の決め方 */

export type ExportFormat = 'jpeg' | 'webp'

export const FORMATS: Record<ExportFormat, { mime: string, extension: string, label: string }> = {
  jpeg: { mime: 'image/jpeg', extension: 'jpg', label: 'JPEG' },
  webp: { mime: 'image/webp', extension: 'webp', label: 'WebP' },
}

export interface ExportOptions {
  /** 長辺の上限(px)。元より大きい値は元のまま(拡大しない) */
  longEdge: number
  /** 0〜1 */
  quality: number
  format: ExportFormat
}

/** WebPの規格で決まっている、縦横それぞれの上限 */
export const WEBP_MAX_EDGE = 16383

/** 自由入力で受け付ける長辺の範囲 */
export const CUSTOM_MIN = 16
export const CUSTOM_MAX = 30000

export const LONG_EDGE_CHOICES = [
  { value: 'original', label: '元のまま' },
  { value: '4096', label: '4096px' },
  { value: '2048', label: '2048px' },
  { value: '1440', label: '1440px' },
  { value: 'custom', label: '自由入力' },
] as const
export type LongEdgeChoice = (typeof LONG_EDGE_CHOICES)[number]['value']

export const isValidCustom = (value: number) =>
  Number.isInteger(value) && value >= CUSTOM_MIN && value <= CUSTOM_MAX

/** 選んだ長辺を画素数にする。自由入力が範囲外なら null */
export const resolveLongEdge = (choice: LongEdgeChoice, custom: number): number | null => {
  if (choice === 'original') return Number.POSITIVE_INFINITY
  if (choice === 'custom') return isValidCustom(custom) ? custom : null
  return Number(choice)
}

/** 形式の上限に収めた長辺。WebPは16383pxを超えられない */
export const limitLongEdge = (longEdge: number, format: ExportFormat) =>
  format === 'webp' ? Math.min(longEdge, WEBP_MAX_EDGE) : longEdge

export const exportName = (rawName: string, format: ExportFormat) =>
  `${rawName.replace(/\.[^.]+$/, '')}.${FORMATS[format].extension}`

/**
 * ブラウザがその形式で画像を作れるか。
 * 作れない形式を頼むと、ブラウザは黙ってPNGを返す(SafariのWebPなど)ので、返った形式で確かめる。
 */
export const canEncode = (format: ExportFormat) => new Promise<boolean>((resolve) => {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  canvas.getContext('2d')?.fillRect(0, 0, 1, 1)
  canvas.toBlob(blob => resolve(blob?.type === FORMATS[format].mime), FORMATS[format].mime, 0.9)
})

import { ADJUSTMENTS, clampSetting } from './adjustments'
import { defaultSettings, type DevelopSettings } from './develop'
import { ANGLE_LIMIT, clampRect, defaultGeometry, type Geometry } from './geometry'
import type { PhotoMeta } from './metadata'

/** 書き出し前に編集できるメタ情報。写真ごとに保存する */
export type MetaEdits = Pick<PhotoMeta, 'takenAt' | 'title' | 'artist' | 'copyright'>

/** 1枚の写真の調整。RAW本体は含めない */
export interface PhotoState {
  settings: DevelopSettings
  /** 開いた直後の値(自動露出を含む)。比較と「元に戻す」の基準 */
  initial: DevelopSettings
  geometry: Geometry
  meta: MetaEdits
  /** 保存した時刻(ミリ秒) */
  savedAt: number
}

/** 同じファイルを見分けるための鍵。名前・大きさ・更新日時が同じなら同じ写真とみなす */
export const photoKey = (file: Pick<File, 'name' | 'size' | 'lastModified'>) => `${file.name}|${file.size}|${file.lastModified}`

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'

/** 保存していた値を今の形に合わせる。項目が増えても、足りない分は初期値で埋める */
export const normalizeSettings = (value: unknown): DevelopSettings => {
  const next = defaultSettings()
  if (!isRecord(value)) return next
  for (const { key } of ADJUSTMENTS) {
    const v = value[key]
    if (typeof v === 'number' && Number.isFinite(v)) next[key] = clampSetting(key, v)
  }
  return next
}

export const normalizeGeometry = (value: unknown): Geometry => {
  const g = defaultGeometry()
  if (!isRecord(value)) return g
  if (typeof value.quarter === 'number' && Number.isInteger(value.quarter)) g.quarter = ((value.quarter % 4) + 4) % 4
  if (typeof value.angle === 'number' && Number.isFinite(value.angle)) g.angle = Math.min(ANGLE_LIMIT, Math.max(-ANGLE_LIMIT, value.angle))
  const crop = value.crop
  if (isRecord(crop) && ['x', 'y', 'width', 'height'].every(k => typeof crop[k] === 'number' && Number.isFinite(crop[k]))) {
    g.crop = clampRect(crop as unknown as Geometry['crop'], 0.01)
  }
  return g
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

export const normalizeState = (value: unknown): PhotoState | null => {
  if (!isRecord(value) || !isRecord(value.settings)) return null
  const meta = isRecord(value.meta) ? value.meta : {}
  return {
    settings: normalizeSettings(value.settings),
    initial: normalizeSettings(value.initial),
    geometry: normalizeGeometry(value.geometry),
    meta: {
      takenAt: text(meta.takenAt, 19),
      title: text(meta.title, 300),
      artist: text(meta.artist, 100),
      copyright: text(meta.copyright, 200),
    },
    savedAt: typeof value.savedAt === 'number' ? value.savedAt : 0,
  }
}

/** プリセット。露出は写真ごとに違うので含めない */
export interface Preset {
  name: string
  settings: Omit<DevelopSettings, 'exposure'>
}

export const makePreset = (name: string, settings: DevelopSettings): Preset => {
  const { exposure: _, ...rest } = normalizeSettings(settings)
  return { name: name.trim().slice(0, 40), settings: rest }
}

/** プリセットを当てる。露出は今の写真のまま */
export const applyPreset = (current: DevelopSettings, preset: Preset): DevelopSettings =>
  ({ ...normalizeSettings({ ...current, ...preset.settings }), exposure: current.exposure })

export const normalizePreset = (value: unknown): Preset | null => {
  if (!isRecord(value) || typeof value.name !== 'string' || !value.name.trim()) return null
  return makePreset(value.name, normalizeSettings(value.settings))
}

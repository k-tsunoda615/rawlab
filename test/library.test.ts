import { describe, expect, it } from 'vitest'
import { exportName } from '../app/utils/exportFormat'
import { defaultSettings } from '../app/utils/develop'
import { applyPreset, makePreset, normalizePreset, normalizeState, photoKey } from '../app/utils/library'
import { STORES, loadAll, loadItem, saveItem } from '../app/utils/storage'

describe('写真ごとの保存', () => {
  it('同じ名前・大きさ・更新日時なら同じ写真とみなす', () => {
    const a = { name: 'IMGP0001.PEF', size: 100, lastModified: 1 }
    expect(photoKey(a)).toBe(photoKey({ ...a }))
    expect(photoKey(a)).not.toBe(photoKey({ ...a, lastModified: 2 }))
  })

  it('保存していた値を今の形に合わせ、範囲外や知らない項目は直す', () => {
    const state = normalizeState({
      settings: { exposure: 9, contrast: 20, removedLongAgo: 5 },
      initial: { exposure: 0.4 },
      geometry: { quarter: 5, angle: 40, crop: { x: -1, y: 0, width: 2, height: 0.5 } },
      meta: { title: 'a'.repeat(400), artist: 'tk' },
      savedAt: 3,
    })!
    expect(state.settings.exposure).toBe(5)
    expect(state.settings.contrast).toBe(20)
    expect(state.settings.saturation).toBe(0)
    expect('removedLongAgo' in state.settings).toBe(false)
    expect(state.initial.exposure).toBeCloseTo(0.4)
    expect(state.geometry.quarter).toBe(1)
    expect(state.geometry.angle).toBe(15)
    expect(state.geometry.crop).toEqual({ x: 0, y: 0, width: 1, height: 0.5 })
    expect(state.meta.title.length).toBe(300)
    expect(state.meta.copyright).toBe('')
  })

  it('壊れた値は読まない', () => {
    expect(normalizeState(null)).toBeNull()
    expect(normalizeState({ settings: 'x' })).toBeNull()
  })
})

describe('プリセット', () => {
  it('露出を含めず、当てても露出は今の写真のまま', () => {
    const preset = makePreset('  夕方  ', { ...defaultSettings(), exposure: 2, saturation: 15, temperature: 10 })
    expect(preset.name).toBe('夕方')
    expect('exposure' in preset.settings).toBe(false)
    const applied = applyPreset({ ...defaultSettings(), exposure: -0.5, contrast: 30 }, preset)
    expect(applied.exposure).toBe(-0.5)
    expect(applied.saturation).toBe(15)
    expect(applied.contrast).toBe(0)
  })

  it('名前のないプリセットは読まない', () => {
    expect(normalizePreset({ name: ' ', settings: {} })).toBeNull()
    expect(normalizePreset({ name: 'a', settings: { saturation: 500 } })?.settings.saturation).toBe(100)
  })
})

describe('書き出しと保存先', () => {
  it('RAWの拡張子を、書き出す形式の拡張子にする', () => {
    expect(exportName('IMGP0001.PEF', 'jpeg')).toBe('IMGP0001.jpg')
    expect(exportName('a.b.dng', 'jpeg')).toBe('a.b.jpg')
    expect(exportName('IMGP0001.PEF', 'webp')).toBe('IMGP0001.webp')
  })

  it('IndexedDBがない環境では、保存せずに動く', async () => {
    expect(await saveItem(STORES.photos, 'k', { a: 1 })).toBeUndefined()
    expect(await loadItem(STORES.photos, 'k')).toBeUndefined()
    expect(await loadAll(STORES.presets)).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import { ASK_ADJUSTMENTS } from '../app/utils/adjustments'
import { defaultSettings } from '../app/utils/develop'
import { normalizeSettings } from '../app/utils/library'
import { SHARPEN_SIGMA_LIMIT, sharpenParams } from '../app/utils/renderer'

describe('シャープ', () => {
  it('初めはかけない', () => {
    expect(sharpenParams(defaultSettings(), 1).amount).toBe(0)
  })

  it('半径は元の大きさの画素で決め、縮小した分だけ小さくする', () => {
    const settings = { ...defaultSettings(), sharpenAmount: 100, sharpenRadius: 2 }
    expect(sharpenParams(settings, 1).sigma).toBe(2)
    expect(sharpenParams(settings, 0.5).sigma).toBe(1)
    // 縮小したプレビューでは1画素に満たないのでかけない
    expect(sharpenParams(settings, 0.1).amount).toBe(0)
    // 拡大しても半径は変えず、上限を超えない
    expect(sharpenParams(settings, 3).sigma).toBe(2)
    expect(sharpenParams({ ...settings, sharpenRadius: 9 }, 1).sigma).toBe(SHARPEN_SIGMA_LIMIT)
  })

  it('保存した値になければ初めの値を使い、範囲外は丸める', () => {
    const old = normalizeSettings({ exposure: 0.5 })
    expect(old.sharpenAmount).toBe(0)
    expect(old.sharpenRadius).toBe(1)
    expect(normalizeSettings({ sharpenAmount: 999, sharpenRadius: 0 }).sharpenAmount).toBe(150)
    expect(normalizeSettings({ sharpenRadius: 0 }).sharpenRadius).toBe(0.5)
  })

  it('Claudeには動かさせない', () => {
    expect(ASK_ADJUSTMENTS.some(a => a.key.startsWith('sharpen'))).toBe(false)
  })
})

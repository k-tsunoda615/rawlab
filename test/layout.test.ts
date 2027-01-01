import { describe, expect, it } from 'vitest'
import { plainImageKind, shortenName } from '../app/utils/fileName'
import { SHEET_SIZES, snapSheet } from '../app/utils/layout'

describe('ファイル名の表示', () => {
  it('短い名前はそのまま、長い名前は途中を省いて終わりを残す', () => {
    expect(shortenName('IMGP0001.PEF', 30)).toBe('IMGP0001.PEF')
    const short = shortenName('20260919_164424125_iOS_edited_copy.avif', 16)
    expect([...short]).toHaveLength(16)
    expect(short).toBe('20260…_copy.avif')
  })

  it('RAWではない画像を拡張子で見分ける', () => {
    expect(plainImageKind('20260919_164424125_iOS.avif')).toBe('AVIF')
    expect(plainImageKind('photo.HEIC')).toBe('HEIC')
    expect(plainImageKind('IMGP0001.PEF')).toBeNull()
    expect(plainImageKind('IMG_0001.DNG')).toBeNull()
    expect(plainImageKind('constructor')).toBeNull()
  })
})

describe('下のシート', () => {
  it('離した高さに近い所で止まり、低ければ閉じる', () => {
    expect(snapSheet(0.1)).toBe('closed')
    expect(snapSheet(SHEET_SIZES.half)).toBe('half')
    expect(snapSheet(0.5)).toBe('half')
    expect(snapSheet(0.6)).toBe('tall')
    expect(snapSheet(SHEET_SIZES.tall)).toBe('tall')
  })
})

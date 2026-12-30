import { describe, expect, it } from 'vitest'
import { clampSetting, diffSettings, formatSetting } from '../app/utils/adjustments'
import { buildAskRequest, interpretLocally, withoutSky } from '../app/utils/askAdjust'
import { defaultSettings } from '../app/utils/develop'
import { buildExif, insertExif, toRational } from '../app/utils/exif'
import { computeHistogram, percentile, summarizeHistogram } from '../app/utils/histogram'
import { createHistory } from '../app/utils/history'
import { emptyMeta, metaFromLibRaw, toExifDateTime, toLocalDateTime, type PhotoMeta } from '../app/utils/metadata'

/** テスト用の最小限のEXIF読み取り(ビッグエンディアンのみ) */
const readExif = (jpeg: Uint8Array) => {
  expect([jpeg[0], jpeg[1], jpeg[2], jpeg[3]]).toEqual([0xFF, 0xD8, 0xFF, 0xE1])
  const length = (jpeg[4]! << 8) | jpeg[5]!
  expect(new TextDecoder().decode(jpeg.subarray(6, 12))).toBe('Exif\0\0')
  const tiff = jpeg.subarray(12, 4 + length)
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  expect(view.getUint16(0)).toBe(0x4D4D)
  const readIfd = (offset: number) => {
    const values = new Map<number, string | number | number[]>()
    const count = view.getUint16(offset)
    for (let i = 0; i < count; i++) {
      const at = offset + 2 + i * 12
      const tag = view.getUint16(at)
      const type = view.getUint16(at + 2)
      const n = view.getUint32(at + 4)
      const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 }[type as 1]! * n
      const data = size <= 4 ? at + 8 : view.getUint32(at + 8)
      if (type === 2) values.set(tag, new TextDecoder().decode(tiff.subarray(data, data + n - 1)))
      else if (type === 3) values.set(tag, view.getUint16(data))
      else if (type === 4) values.set(tag, view.getUint32(data))
      else if (type === 5) {
        const list = Array.from({ length: n }, (_, k) => view.getUint32(data + k * 8) / view.getUint32(data + k * 8 + 4))
        values.set(tag, n === 1 ? list[0]! : list)
      }
      else values.set(tag, [...tiff.subarray(data, data + n)])
    }
    return values
  }
  const ifd0 = readIfd(view.getUint32(4))
  const exif = readIfd(ifd0.get(0x8769) as number)
  const gps = ifd0.has(0x8825) ? readIfd(ifd0.get(0x8825) as number) : null
  return { ifd0, exif, gps, rest: jpeg.subarray(4 + length) }
}

const sampleMeta = (): PhotoMeta => ({
  ...emptyMeta(),
  make: 'RICOH IMAGING COMPANY, LTD.',
  model: 'PENTAX K-1 Mark II',
  lens: 'smc PENTAX-FA 43mm F1.9 Limited',
  takenAt: '2026-12-30T16:05:09',
  iso: 200,
  shutter: 1 / 250,
  aperture: 5.6,
  focalLength: 43,
  gps: { latitude: 35.681236, longitude: -139.767125, altitude: 12.5 },
  title: '夕方の駅',
  artist: 'tk',
  copyright: '© 2026 tk',
})

const fakeJpeg = () => new Uint8Array([
  0xFF, 0xD8,
  0xFF, 0xE0, 0x00, 0x06, 0x4A, 0x46, 0x49, 0x46, // APP0 JFIF(短縮)
  0xFF, 0xDB, 0x00, 0x03, 0x00, // DQT
  0xFF, 0xD9,
])

describe('EXIF', () => {
  it('撮影情報と編集した項目を書き込み、読み戻せる', () => {
    const app1 = buildExif(sampleMeta(), { include: true, includeGps: false }, { width: 4096, height: 2731 })
    const { ifd0, exif, gps, rest } = readExif(insertExif(fakeJpeg(), app1))
    expect(ifd0.get(0x010F)).toBe('RICOH IMAGING COMPANY, LTD.')
    expect(ifd0.get(0x0110)).toBe('PENTAX K-1 Mark II')
    expect(ifd0.get(0x010E)).toBe('夕方の駅')
    expect(ifd0.get(0x013B)).toBe('tk')
    expect(ifd0.get(0x8298)).toBe('© 2026 tk')
    expect(ifd0.get(0x0112)).toBe(1)
    expect(ifd0.get(0x0132)).toBe('2026:12:30 16:05:09')
    expect(exif.get(0x9003)).toBe('2026:12:30 16:05:09')
    expect(exif.get(0x829A)).toBeCloseTo(1 / 250)
    expect(exif.get(0x829D)).toBeCloseTo(5.6)
    expect(exif.get(0x8827)).toBe(200)
    expect(exif.get(0x920A)).toBeCloseTo(43)
    expect(exif.get(0xA434)).toBe('smc PENTAX-FA 43mm F1.9 Limited')
    expect(exif.get(0xA002)).toBe(4096)
    expect(exif.get(0xA003)).toBe(2731)
    expect(gps).toBeNull()
    // JFIFは外し、残りの画像データはそのまま
    expect([...rest]).toEqual([0xFF, 0xDB, 0x00, 0x03, 0x00, 0xFF, 0xD9])
  })

  it('位置情報は選んだときだけ入れる', () => {
    const app1 = buildExif(sampleMeta(), { include: true, includeGps: true }, { width: 10, height: 10 })
    const { gps } = readExif(insertExif(fakeJpeg(), app1))
    expect(gps?.get(0x0001)).toBe('N')
    expect(gps?.get(0x0003)).toBe('W')
    const [d, m, s] = gps?.get(0x0004) as number[]
    expect(d! + m! / 60 + s! / 3600).toBeCloseTo(139.767125, 5)
    expect(gps?.get(0x0006)).toBeCloseTo(12.5)
  })

  it('残さない設定では、カメラや日時を入れない', () => {
    const app1 = buildExif(sampleMeta(), { include: false, includeGps: true }, { width: 10, height: 10 })
    const { ifd0, exif, gps } = readExif(insertExif(fakeJpeg(), app1))
    expect(ifd0.has(0x0110)).toBe(false)
    expect(ifd0.has(0x013B)).toBe(false)
    expect(exif.has(0x9003)).toBe(false)
    expect(gps).toBeNull()
  })

  it('既存のEXIFは置き換え、二重にしない', () => {
    const app1 = buildExif(sampleMeta(), { include: true, includeGps: false }, { width: 10, height: 10 })
    const once = insertExif(fakeJpeg(), app1)
    const twice = insertExif(once, app1)
    expect(twice.length).toBe(once.length)
  })

  it('分数への変換', () => {
    expect(toRational(1 / 250)).toEqual([1, 250])
    expect(toRational(1 / 3, 100)).toEqual([1, 3])
    expect(toRational(2.5, 10)).toEqual([25, 10])
  })
})

describe('メタ情報', () => {
  it('LibRawの値から、空の項目と位置情報を整える', () => {
    const meta = metaFromLibRaw({
      camera_make: 'PENTAX',
      camera_model: 'K-1 Mark II\0',
      iso_speed: 400,
      shutter: 0.01,
      aperture: 4,
      focal_len: 24,
      timestamp: new Date(2026, 11, 30, 9, 8, 7),
      desc: '  ',
      artist: 'tk',
      lens: { Lens: '', makernotes: { Lens: 'HD PENTAX-D FA 24-70mm' }, FocalLengthIn35mmFormat: 24 },
      gps_data: { latitude: [35, 30, 0], longitude: [139, 45, 0], altitude: 3, latref: 'N', longref: 'E', altref: 1, gpsparsed: true },
    })
    expect(meta.model).toBe('K-1 Mark II')
    expect(meta.lens).toBe('HD PENTAX-D FA 24-70mm')
    expect(meta.takenAt).toBe('2026-12-30T09:08:07')
    expect(meta.title).toBe('')
    expect(meta.gps?.latitude).toBeCloseTo(35.5)
    expect(meta.gps?.longitude).toBeCloseTo(139.75)
    expect(meta.gps?.altitude).toBe(-3)
  })

  it('撮影日時がない・位置情報がない場合は空にする', () => {
    const meta = metaFromLibRaw({ timestamp: new Date(0), gps_data: { latitude: [0, 0, 0], longitude: [0, 0, 0], altitude: 0, latref: null, longref: null, altref: 0, gpsparsed: false } })
    expect(meta.takenAt).toBe('')
    expect(meta.gps).toBeNull()
  })

  it('日時の形式を変換する', () => {
    expect(toExifDateTime('2026-01-02T03:04')).toBe('2026:01:02 03:04:00')
    expect(toExifDateTime('')).toBe('')
    expect(toLocalDateTime(new Date(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02T03:04:05')
  })
})

describe('変更点と取り消し', () => {
  it('変わった項目だけを、スライダーの順に返す', () => {
    const changes = diffSettings(defaultSettings(), { ...defaultSettings(), saturation: 10, exposure: 0.5 })
    expect(changes.map(c => c.key)).toEqual(['exposure', 'saturation'])
    expect(formatSetting('exposure', 0.5)).toBe('+0.50')
    expect(formatSetting('saturation', -10)).toBe('-10')
  })

  it('範囲と刻みに揃える', () => {
    expect(clampSetting('exposure', 7)).toBe(5)
    expect(clampSetting('exposure', 0.33)).toBe(0.35)
    expect(clampSetting('contrast', -140)).toBe(-100)
  })

  it('取り消し・やり直しができ、途中で変えると先の履歴は消える', () => {
    const history = createHistory(defaultSettings())
    expect(history.commit(defaultSettings())).toBe(false)
    history.commit({ ...defaultSettings(), exposure: 1 })
    history.commit({ ...defaultSettings(), exposure: 2 })
    expect(history.undo().exposure).toBe(1)
    expect(history.undo().exposure).toBe(0)
    expect(history.canUndo()).toBe(false)
    expect(history.redo().exposure).toBe(1)
    history.commit({ ...defaultSettings(), contrast: 5 })
    expect(history.canRedo()).toBe(false)
    expect(history.undo().exposure).toBe(1)
  })
})

describe('ヒストグラム', () => {
  it('白飛び・黒つぶれの割合と分布を数える', () => {
    const rgba = new Uint8Array([
      0, 0, 0, 255,
      255, 255, 255, 255,
      128, 128, 128, 255,
      128, 128, 128, 255,
    ])
    const h = computeHistogram(rgba)
    expect(h.total).toBe(4)
    expect(h.clippedShadows).toBe(0.25)
    expect(h.clippedHighlights).toBe(0.25)
    expect(percentile(h.luma, 0.5)).toBeCloseTo(0.5, 1)
    expect(summarizeHistogram(h).luma.mean).toBeCloseTo(0.5, 1)
  })
})

describe('言葉での調整(端末内)', () => {
  const request = (instruction: string, current = defaultSettings()) =>
    buildAskRequest(instruction, current, defaultSettings(), null)

  it('よくある言い回しを、スライダーの増減にする', () => {
    expect(interpretLocally(request('明るく')).settings.exposure).toBeCloseTo(0.4)
    expect(interpretLocally(request('少し明るく')).settings.exposure).toBeCloseTo(0.2)
    expect(interpretLocally(request('もっと明るく')).settings.exposure).toBeCloseTo(0.65)
    expect(interpretLocally(request('暗すぎる')).settings.exposure).toBeGreaterThan(0)
    expect(interpretLocally(request('明るすぎる')).settings.exposure).toBeLessThan(0)
    const sky = interpretLocally(request('空の白飛びを抑えて、暖かく'))
    expect(sky.settings.highlights).toBeLessThan(0)
    expect(sky.settings.temperature).toBeGreaterThan(0)
    expect(sky.reasons.length).toBe(2)
  })

  it('数値の指示は、相対(符号付き)と絶対(「に」)を区別する', () => {
    const current = { ...defaultSettings(), saturation: 10 }
    expect(interpretLocally(request('彩度を-20', current)).settings.saturation).toBe(-10)
    expect(interpretLocally(request('彩度を３０に', current)).settings.saturation).toBe(30)
    expect(interpretLocally(request('露出+1.2')).settings.exposure).toBeCloseTo(1.2)
  })

  it('空や草木を名指しした指示は、全体の色を変えずにその色だけを動かす', () => {
    const sky = interpretLocally(request('空を青くして')).settings
    expect(sky.skyBlue).toBeGreaterThan(0)
    expect(sky.blueSaturation).toBe(0)
    expect(interpretLocally(request('海を青く')).settings.blueSaturation).toBeGreaterThan(0)
    expect(interpretLocally(request('空を暗く')).settings.exposure).toBe(0)
    expect(sky.temperature).toBe(0)
    expect(sky.saturation).toBe(0)
    const leaf = interpretLocally(request('緑を鮮やかに')).settings
    expect(leaf.greenSaturation).toBeGreaterThan(0)
    expect(leaf.saturation).toBe(0)
    expect(interpretLocally(request('全体を青くして')).settings.temperature).toBeLessThan(0)
    expect(interpretLocally(request('青っぽさを取って')).settings.temperature).toBeGreaterThan(0)
  })

  it('空が見つからない写真では、青い部分の調整に置き換える', () => {
    const { settings, reasons } = withoutSky(interpretLocally(request('空を青くして')), defaultSettings())
    expect(settings.skyBlue).toBe(0)
    expect(settings.blueSaturation).toBeGreaterThan(0)
    expect(reasons.at(-1)).toContain('空を見つけられなかった')
  })

  it('色ごとの数値の指示を、露出と取り違えない', () => {
    const { settings } = interpretLocally(request('青の明るさを-20'))
    expect(settings.blueLuminance).toBe(-20)
    expect(settings.exposure).toBe(0)
  })

  it('範囲を超えない', () => {
    const current = { ...defaultSettings(), saturation: 95 }
    expect(interpretLocally(request('かなり鮮やかに', current)).settings.saturation).toBe(100)
  })

  it('白飛びが多い写真を明るくするときは、ハイライトも抑える', () => {
    const r = request('明るく')
    r.histogram = { luma: { mean: 0.5, p5: 0.1, p50: 0.5, p95: 0.99 }, channelMean: { r: 0.5, g: 0.5, b: 0.5 }, clippedShadows: 0, clippedHighlights: 0.05 }
    expect(interpretLocally(r).settings.highlights).toBeLessThan(0)
  })

  it('分からない指示は何も変えない', () => {
    const result = interpretLocally(request('いい感じに'))
    expect(diffSettings(defaultSettings(), result.settings)).toEqual([])
  })

  it('送る内容に画素やファイル名を含めない', () => {
    const keys = Object.keys(request('明るく')).sort()
    expect(keys).toEqual(['current', 'histogram', 'initial', 'instruction', 'ranges'])
  })
})

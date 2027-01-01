import { describe, expect, it } from 'vitest'
import { buildExif, buildExifTiff, insertWebpExif } from '../app/utils/exif'
import { CUSTOM_MAX, CUSTOM_MIN, WEBP_MAX_EDGE, limitLongEdge, resolveLongEdge } from '../app/utils/exportFormat'
import { fitSize } from '../app/utils/resample'
import { emptyMeta } from '../app/utils/metadata'

const text = (bytes: Uint8Array, at: number, n = 4) => new TextDecoder().decode(bytes.subarray(at, at + n))

/** RIFFのチャンクを順に読む */
const chunksOf = (webp: Uint8Array) => {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength)
  expect(text(webp, 0)).toBe('RIFF')
  expect(text(webp, 8)).toBe('WEBP')
  expect(view.getUint32(4, true)).toBe(webp.length - 8)
  const list: { id: string, data: Uint8Array }[] = []
  for (let at = 12; at < webp.length;) {
    const size = view.getUint32(at + 4, true)
    list.push({ id: text(webp, at), data: webp.subarray(at + 8, at + 8 + size) })
    at += 8 + size + (size % 2)
  }
  return list
}

const riff = (...chunks: [string, number[]][]) => {
  const body = chunks.flatMap(([id, data]) => {
    const size = [data.length & 0xFF, (data.length >> 8) & 0xFF, 0, 0]
    return [...new TextEncoder().encode(id), ...size, ...data, ...(data.length % 2 ? [0] : [])]
  })
  const size = body.length + 4
  return new Uint8Array([
    ...new TextEncoder().encode('RIFF'), size & 0xFF, (size >> 8) & 0xFF, 0, 0,
    ...new TextEncoder().encode('WEBP'), ...body,
  ])
}

const uint24 = (data: Uint8Array, at: number) => data[at]! | (data[at + 1]! << 8) | (data[at + 2]! << 16)

const meta = () => ({ ...emptyMeta(), model: 'PENTAX K-1 Mark II', iso: 200 })

describe('長辺の選び方', () => {
  it('元のまま・決まった値・自由入力を画素数にする', () => {
    expect(resolveLongEdge('original', 0)).toBe(Number.POSITIVE_INFINITY)
    expect(resolveLongEdge('1440', 0)).toBe(1440)
    expect(resolveLongEdge('custom', 3000)).toBe(3000)
  })

  it('自由入力が範囲外や小数なら書き出せない値にする', () => {
    expect(resolveLongEdge('custom', CUSTOM_MIN - 1)).toBeNull()
    expect(resolveLongEdge('custom', CUSTOM_MAX + 1)).toBeNull()
    expect(resolveLongEdge('custom', 1440.5)).toBeNull()
    expect(resolveLongEdge('custom', Number.NaN)).toBeNull()
  })

  it('元より大きい指定では拡大しない', () => {
    expect(fitSize(7360, 4912, 20000)).toEqual({ width: 7360, height: 4912 })
    expect(fitSize(7360, 4912, Number.POSITIVE_INFINITY)).toEqual({ width: 7360, height: 4912 })
    expect(fitSize(4912, 7360, 1440)).toEqual({ width: 961, height: 1440 })
  })

  it('WebPは規格の上限まで縮める', () => {
    expect(limitLongEdge(Number.POSITIVE_INFINITY, 'webp')).toBe(WEBP_MAX_EDGE)
    expect(limitLongEdge(Number.POSITIVE_INFINITY, 'jpeg')).toBe(Number.POSITIVE_INFINITY)
    expect(limitLongEdge(1440, 'webp')).toBe(1440)
  })
})

describe('WebPのEXIF', () => {
  const tiff = buildExifTiff(meta(), { include: true, includeGps: false }, { width: 1440, height: 961 })

  it('JPEGと同じ本体を入れる', () => {
    const app1 = buildExif(meta(), { include: true, includeGps: false }, { width: 1440, height: 961 })
    expect([...app1.subarray(10)]).toEqual([...tiff])
    expect(text(tiff, 0, 2)).toBe('MM')
  })

  it('単純な形(VP8)を拡張の形にして、画像のあとにEXIFを置く', () => {
    const image = [1, 2, 3, 4, 5]
    const out = insertWebpExif(riff(['VP8 ', image]), tiff, { width: 1440, height: 961 })
    const chunks = chunksOf(out)
    expect(chunks.map(c => c.id)).toEqual(['VP8X', 'VP8 ', 'EXIF'])
    const vp8x = chunks[0]!.data
    expect(vp8x.length).toBe(10)
    expect(vp8x[0]).toBe(0x08)
    expect(uint24(vp8x, 4)).toBe(1439)
    expect(uint24(vp8x, 7)).toBe(960)
    expect([...chunks[1]!.data]).toEqual(image)
    expect([...chunks[2]!.data]).toEqual([...tiff])
  })

  it('透明を使う可逆圧縮(VP8L)は、その印も立てる', () => {
    const vp8l = [0x2F, 0, 0, 0, 0x10, 9]
    const out = insertWebpExif(riff(['VP8L', vp8l]), tiff, { width: 1, height: 1 })
    expect(chunksOf(out)[0]!.data[0]).toBe(0x18)
  })

  it('拡張の形ならEXIFの印を足し、古いEXIFは入れ替え、XMPの前に置く', () => {
    const vp8x = [0x04, 0, 0, 0, 9, 0, 0, 9, 0, 0]
    const once = insertWebpExif(riff(['VP8X', vp8x], ['VP8 ', [7, 7]], ['EXIF', [1, 2, 3]], ['XMP ', [8]]), tiff, { width: 10, height: 10 })
    const twice = insertWebpExif(once, tiff, { width: 10, height: 10 })
    const chunks = chunksOf(twice)
    expect(chunks.map(c => c.id)).toEqual(['VP8X', 'VP8 ', 'EXIF', 'XMP '])
    expect(chunks[0]!.data[0]).toBe(0x0C)
    expect([...chunks[2]!.data]).toEqual([...tiff])
  })

  it('WebPでないものは断る', () => {
    expect(() => insertWebpExif(new Uint8Array([0xFF, 0xD8, 0xFF, 0xD9]), tiff, { width: 1, height: 1 })).toThrow()
  })
})

import { toExifDateTime, type MetaExportOptions, type PhotoMeta } from './metadata'

// EXIF(TIFF形式)の型
const ASCII = 2
const SHORT = 3
const LONG = 4
const RATIONAL = 5
const UNDEFINED = 7
const BYTE = 1

interface Entry {
  tag: number
  type: number
  count: number
  /** 値のバイト列(ビッグエンディアン)。4バイト以下なら項目内に、超えたら後ろの領域に置く */
  bytes: Uint8Array
}

const encoder = new TextEncoder()

/** 文字列は終端の0を含める。日本語はUTF-8で入れる(exiftool・macOS・Lightroomは読める) */
const ascii = (tag: number, value: string): Entry => {
  const body = encoder.encode(value)
  const bytes = new Uint8Array(body.length + 1)
  bytes.set(body)
  return { tag, type: ASCII, count: bytes.length, bytes }
}

const shorts = (tag: number, ...values: number[]): Entry => {
  const bytes = new Uint8Array(values.length * 2)
  const view = new DataView(bytes.buffer)
  values.forEach((v, i) => view.setUint16(i * 2, v))
  return { tag, type: SHORT, count: values.length, bytes }
}

const long = (tag: number, value: number): Entry => {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value)
  return { tag, type: LONG, count: 1, bytes }
}

const rationals = (tag: number, ...values: [number, number][]): Entry => {
  const bytes = new Uint8Array(values.length * 8)
  const view = new DataView(bytes.buffer)
  values.forEach(([n, d], i) => {
    view.setUint32(i * 8, n)
    view.setUint32(i * 8 + 4, d)
  })
  return { tag, type: RATIONAL, count: values.length, bytes }
}

const raw = (tag: number, type: number, values: number[]): Entry =>
  ({ tag, type, count: values.length, bytes: new Uint8Array(values) })

/** 露出時間などの小数を分数にする */
export const toRational = (value: number, denominator = 1000): [number, number] => {
  if (value > 0 && value < 1) {
    const inverse = 1 / value
    if (Math.abs(inverse - Math.round(inverse)) < 0.01) return [1, Math.round(inverse)]
  }
  return [Math.round(value * denominator), denominator]
}

const dms = (degrees: number): [number, number][] => {
  const abs = Math.abs(degrees)
  const d = Math.floor(abs)
  const m = Math.floor((abs - d) * 60)
  const s = (abs - d - m / 60) * 3600
  return [[d, 1], [m, 1], [Math.round(s * 1000), 1000]]
}

const ifdSize = (entries: Entry[]) =>
  2 + entries.length * 12 + 4 + entries.reduce((sum, e) => sum + (e.bytes.length > 4 ? e.bytes.length + (e.bytes.length % 2) : 0), 0)

/** 1つのIFDを offset の位置に置く前提で書き込む */
const writeIfd = (out: Uint8Array, offset: number, entries: Entry[]) => {
  const view = new DataView(out.buffer, out.byteOffset)
  const sorted = [...entries].sort((a, b) => a.tag - b.tag)
  view.setUint16(offset, sorted.length)
  let data = offset + 2 + sorted.length * 12 + 4
  sorted.forEach((e, i) => {
    const at = offset + 2 + i * 12
    view.setUint16(at, e.tag)
    view.setUint16(at + 2, e.type)
    view.setUint32(at + 4, e.count)
    if (e.bytes.length <= 4) {
      out.set(e.bytes, at + 8)
    }
    else {
      view.setUint32(at + 8, data)
      out.set(e.bytes, data)
      data += e.bytes.length + (e.bytes.length % 2)
    }
  })
  view.setUint32(offset + 2 + sorted.length * 12, 0) // 次のIFDなし(サムネイルは付けない)
}

/**
 * 書き出しJPEGに入れる EXIF の APP1 セグメントを作る。
 * 画像は回転済みで書き出すので Orientation は常に1にする。
 */
export const buildExif = (
  meta: PhotoMeta,
  { include, includeGps }: MetaExportOptions,
  size: { width: number, height: number },
  software = 'rawlab',
) => {
  const ifd0: Entry[] = [shorts(0x0112, 1), ascii(0x0131, software)]
  const exif: Entry[] = [
    raw(0x9000, UNDEFINED, [...encoder.encode('0232')]),
    shorts(0xA001, 1), // sRGB
    long(0xA002, size.width),
    long(0xA003, size.height),
  ]
  const gps: Entry[] = []

  if (include) {
    if (meta.title) ifd0.push(ascii(0x010E, meta.title))
    if (meta.make) ifd0.push(ascii(0x010F, meta.make))
    if (meta.model) ifd0.push(ascii(0x0110, meta.model))
    if (meta.artist) ifd0.push(ascii(0x013B, meta.artist))
    if (meta.copyright) ifd0.push(ascii(0x8298, meta.copyright))
    const taken = toExifDateTime(meta.takenAt)
    if (taken) {
      ifd0.push(ascii(0x0132, taken))
      exif.push(ascii(0x9003, taken), ascii(0x9004, taken))
    }
    if (meta.shutter > 0) exif.push(rationals(0x829A, toRational(meta.shutter, 100000)))
    if (meta.aperture > 0) exif.push(rationals(0x829D, toRational(meta.aperture, 10)))
    if (meta.iso > 0) exif.push(shorts(0x8827, Math.min(65535, Math.round(meta.iso))))
    if (meta.focalLength > 0) exif.push(rationals(0x920A, toRational(meta.focalLength, 10)))
    if (meta.focalLength35mm > 0) exif.push(shorts(0xA405, Math.min(65535, Math.round(meta.focalLength35mm))))
    if (meta.lens) exif.push(ascii(0xA434, meta.lens))

    if (includeGps && meta.gps) {
      const { latitude, longitude, altitude } = meta.gps
      gps.push(
        raw(0x0000, BYTE, [2, 3, 0, 0]),
        ascii(0x0001, latitude < 0 ? 'S' : 'N'),
        rationals(0x0002, ...dms(latitude)),
        ascii(0x0003, longitude < 0 ? 'W' : 'E'),
        rationals(0x0004, ...dms(longitude)),
      )
      if (altitude !== null) {
        gps.push(raw(0x0005, BYTE, [altitude < 0 ? 1 : 0]), rationals(0x0006, toRational(Math.abs(altitude), 100)))
      }
    }
  }

  // 子IFDへの位置は、先に大きさを確定させてから決める
  ifd0.push(long(0x8769, 0))
  if (gps.length) ifd0.push(long(0x8825, 0))
  const ifd0At = 8
  const exifAt = ifd0At + ifdSize(ifd0)
  const gpsAt = exifAt + ifdSize(exif)
  const setPointer = (tag: number, value: number) => {
    const entry = ifd0.find(e => e.tag === tag)!
    new DataView(entry.bytes.buffer).setUint32(0, value)
  }
  setPointer(0x8769, exifAt)
  if (gps.length) setPointer(0x8825, gpsAt)

  const tiffLength = gpsAt + (gps.length ? ifdSize(gps) : 0)
  const header = encoder.encode('Exif\0\0')
  const segmentLength = 2 + header.length + tiffLength
  if (segmentLength > 0xFFFF) throw new Error('メタ情報が長すぎます')

  const out = new Uint8Array(2 + segmentLength)
  const view = new DataView(out.buffer)
  view.setUint16(0, 0xFFE1)
  view.setUint16(2, segmentLength)
  out.set(header, 4)
  const tiff = out.subarray(4 + header.length)
  tiff.set([0x4D, 0x4D, 0x00, 0x2A]) // "MM" ビッグエンディアン
  new DataView(tiff.buffer, tiff.byteOffset).setUint32(4, ifd0At)
  writeIfd(tiff, ifd0At, ifd0)
  writeIfd(tiff, exifAt, exif)
  if (gps.length) writeIfd(tiff, gpsAt, gps)
  return out
}

const isExif = (jpeg: Uint8Array, at: number) =>
  jpeg[at + 4] === 0x45 && jpeg[at + 5] === 0x78 && jpeg[at + 6] === 0x69 && jpeg[at + 7] === 0x66

/**
 * JPEGの先頭にEXIFを入れる。ブラウザが付けたJFIF(APP0)と既存のEXIFは外す。
 * EXIFの規格どおり、APP1をSOIの直後に置く。
 */
export const insertExif = (jpeg: Uint8Array, app1: Uint8Array) => {
  if (jpeg[0] !== 0xFF || jpeg[1] !== 0xD8) throw new Error('JPEGではありません')
  const kept: Uint8Array[] = []
  let at = 2
  while (at + 4 <= jpeg.length && jpeg[at] === 0xFF && jpeg[at + 1]! >= 0xE0 && jpeg[at + 1]! <= 0xEF) {
    const length = (jpeg[at + 2]! << 8) | jpeg[at + 3]!
    const marker = jpeg[at + 1]!
    const drop = marker === 0xE0 || (marker === 0xE1 && isExif(jpeg, at))
    if (!drop) kept.push(jpeg.subarray(at, at + 2 + length))
    at += 2 + length
  }
  const rest = jpeg.subarray(at)
  const out = new Uint8Array(2 + app1.length + kept.reduce((s, k) => s + k.length, 0) + rest.length)
  out.set([0xFF, 0xD8])
  let o = 2
  for (const part of [app1, ...kept, rest]) {
    out.set(part, o)
    o += part.length
  }
  return out
}

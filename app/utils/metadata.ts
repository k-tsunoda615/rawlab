/** 位置情報。緯度経度は10進の度。南緯・西経は負 */
export interface GpsPosition {
  latitude: number
  longitude: number
  /** メートル。不明ならnull */
  altitude: number | null
}

/** RAWから読んだ撮影情報と、書き出し前に編集できる項目 */
export interface PhotoMeta {
  make: string
  model: string
  lens: string
  /** 撮影日時。カメラの時計どおりの日時を、タイムゾーンなしで "YYYY-MM-DDTHH:MM:SS" で持つ */
  takenAt: string
  iso: number
  /** 秒 */
  shutter: number
  aperture: number
  focalLength: number
  focalLength35mm: number
  gps: GpsPosition | null
  /** 以下は書き出し前に編集できる */
  title: string
  artist: string
  copyright: string
}

export const emptyMeta = (): PhotoMeta => ({
  make: '', model: '', lens: '', takenAt: '',
  iso: 0, shutter: 0, aperture: 0, focalLength: 0, focalLength35mm: 0,
  gps: null, title: '', artist: '', copyright: '',
})

/** 書き出す画像(JPEG・WebP)に何を残すか */
export interface MetaExportOptions {
  /** 撮影情報(カメラ・レンズ・露出・日時・編集項目)を残す */
  include: boolean
  /** 位置情報を残す。初期値は残さない */
  includeGps: boolean
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

/** Dateの各要素(ローカル時刻)を、タイムゾーンなしの日時文字列にする */
export const toLocalDateTime = (date: Date) =>
  `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`

/** "YYYY-MM-DDTHH:MM(:SS)" を EXIF の "YYYY:MM:DD HH:MM:SS" にする。読めなければ空 */
export const toExifDateTime = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value)
  if (!match) return ''
  const [, y, mo, d, h, mi, s = '00'] = match
  return `${y}:${mo}:${d} ${h}:${mi}:${s}`
}

const dmsToDegrees = ([d, m, s]: readonly number[], ref: string | null | undefined) => {
  const value = (d ?? 0) + (m ?? 0) / 60 + (s ?? 0) / 3600
  return ref === 'S' || ref === 'W' ? -value : value
}

/** libraw-wasm の metadata(true) の必要な部分 */
export interface LibRawMeta {
  camera_make?: string
  camera_model?: string
  iso_speed?: number
  shutter?: number
  aperture?: number
  focal_len?: number
  timestamp?: Date
  desc?: string
  artist?: string
  lens?: { Lens?: string, FocalLengthIn35mmFormat?: number, makernotes?: { Lens?: string } }
  gps_data?: {
    latitude: number[]
    longitude: number[]
    altitude: number
    latref: string | null
    longref: string | null
    altref: number
    gpsparsed: boolean
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value.replace(/\0/g, '').trim() : '')
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

export const metaFromLibRaw = (meta: LibRawMeta): PhotoMeta => {
  const gps = meta.gps_data
  const hasGps = !!gps?.gpsparsed && !!gps.latref && !!gps.longref
  const time = meta.timestamp instanceof Date && meta.timestamp.getTime() > 0 ? meta.timestamp : null
  return {
    ...emptyMeta(),
    make: text(meta.camera_make),
    model: text(meta.camera_model),
    lens: text(meta.lens?.Lens) || text(meta.lens?.makernotes?.Lens),
    // LibRawは撮影日時をブラウザのローカル時刻として解釈するので、ローカルの要素で戻す
    takenAt: time ? toLocalDateTime(time) : '',
    iso: num(meta.iso_speed),
    shutter: num(meta.shutter),
    aperture: num(meta.aperture),
    focalLength: num(meta.focal_len),
    focalLength35mm: num(meta.lens?.FocalLengthIn35mmFormat),
    gps: hasGps
      ? {
          latitude: dmsToDegrees(gps!.latitude, gps!.latref),
          longitude: dmsToDegrees(gps!.longitude, gps!.longref),
          altitude: Number.isFinite(gps!.altitude) && gps!.altitude !== 0
            ? (gps!.altref === 1 ? -gps!.altitude : gps!.altitude)
            : null,
        }
      : null,
    title: text(meta.desc),
    artist: text(meta.artist),
  }
}

export const formatShutter = (seconds: number) =>
  seconds >= 0.4 ? `${Number(seconds.toFixed(1))}秒` : `1/${Math.round(1 / seconds)}秒`

/** 画面の下に出す一行の撮影情報 */
export const shootingSummary = (meta: PhotoMeta) => [
  meta.focalLength > 0 && `${Math.round(meta.focalLength)}mm`,
  meta.aperture > 0 && `f/${Number(meta.aperture.toFixed(1))}`,
  meta.shutter > 0 && formatShutter(meta.shutter),
  meta.iso > 0 && `ISO ${Math.round(meta.iso)}`,
].filter(Boolean).join('  ')

export const cameraName = (meta: PhotoMeta) => {
  // "PENTAX PENTAX K-1" のように型番にメーカー名が入っている機種は重ねない
  if (meta.model.toLowerCase().startsWith(meta.make.toLowerCase())) return meta.model
  return [meta.make, meta.model].filter(Boolean).join(' ')
}

export const formatGps = ({ latitude, longitude }: GpsPosition) =>
  `${Math.abs(latitude).toFixed(5)}°${latitude < 0 ? 'S' : 'N'}  ${Math.abs(longitude).toFixed(5)}°${longitude < 0 ? 'W' : 'E'}`

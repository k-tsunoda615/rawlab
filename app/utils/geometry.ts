import type { LinearImage } from './develop'
import type { Region } from './renderer'

/** 0〜1で表した範囲 */
export interface NormalizedRect { x: number, y: number, width: number, height: number }

/**
 * 写真の向きと切り抜き。順に「90度単位の回転 → 傾き補正 → 切り抜き」をかける。
 * 切り抜きは傾き補正後の画像に対する割合で持つので、プレビューと書き出しで大きさが違っても同じ範囲になる。
 */
export interface Geometry {
  /** 右回りに90度を何回か(0〜3) */
  quarter: number
  /** 傾き補正。度、右回りが正 */
  angle: number
  crop: NormalizedRect
}

export const ANGLE_LIMIT = 15
export const FULL: NormalizedRect = { x: 0, y: 0, width: 1, height: 1 }
export const defaultGeometry = (): Geometry => ({ quarter: 0, angle: 0, crop: { ...FULL } })

export const isFull = (r: NormalizedRect) => r.x <= 1e-6 && r.y <= 1e-6 && r.width >= 1 - 1e-6 && r.height >= 1 - 1e-6
export const isIdentity = (g: Geometry) => g.quarter % 4 === 0 && Math.abs(g.angle) < 1e-6 && isFull(g.crop)
export const sameGeometry = (a: Geometry, b: Geometry) =>
  a.quarter % 4 === b.quarter % 4 && Math.abs(a.angle - b.angle) < 1e-6
  && (['x', 'y', 'width', 'height'] as const).every(k => Math.abs(a.crop[k] - b.crop[k]) < 1e-6)

const quarterOf = (g: Pick<Geometry, 'quarter'>) => ((g.quarter % 4) + 4) % 4

/** 90度単位で回した後の大きさ */
export const quarterSize = (width: number, height: number, quarter: number) =>
  quarter % 2 ? { width: height, height: width } : { width, height }

/** 傾けた画像の内側に収まる、元と同じ縦横比の長方形の倍率 */
export const straightenScale = (width: number, height: number, degrees: number) => {
  const t = Math.abs(degrees) * Math.PI / 180
  const c = Math.cos(t)
  const s = Math.sin(t)
  return Math.min(width / (width * c + height * s), height / (width * s + height * c))
}

/** 傾き補正後(切り抜き前)の大きさ */
export const straightenedSize = (width: number, height: number, g: Pick<Geometry, 'quarter' | 'angle'>) => {
  const q = quarterSize(width, height, quarterOf(g))
  const scale = straightenScale(q.width, q.height, g.angle)
  return { width: q.width * scale, height: q.height * scale }
}

/** 切り抜き後の大きさ(画素) */
export const geometrySize = (width: number, height: number, g: Geometry) => {
  const t = straightenedSize(width, height, g)
  return {
    width: Math.max(1, Math.round(t.width * g.crop.width)),
    height: Math.max(1, Math.round(t.height * g.crop.height)),
  }
}

/**
 * 出力の画素の中心から、元画像の座標(画素の中心が i+0.5)を返す関数を作る。
 * 90度回転・傾き・切り抜きを1つの変換にまとめ、画像を作り直すのは1回だけにする。
 */
export const sourceMapper = (width: number, height: number, g: Geometry) => {
  const quarter = quarterOf(g)
  const q = quarterSize(width, height, quarter)
  const t = straightenedSize(width, height, g)
  const out = geometrySize(width, height, g)
  const rad = g.angle * Math.PI / 180
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  // 切り抜きの左上(傾き補正後の座標)。出力1画素 = 傾き補正後の1単位
  const left = g.crop.x * t.width
  const top = g.crop.y * t.height
  const stepX = (t.width * g.crop.width) / out.width
  const stepY = (t.height * g.crop.height) / out.height
  return (i: number, j: number): [number, number] => {
    // 傾き補正後の座標 → 中心からの位置 → 逆に回して90度回転後の座標へ
    const dx = left + (i + 0.5) * stepX - t.width / 2
    const dy = top + (j + 0.5) * stepY - t.height / 2
    const qx = c * dx + s * dy + q.width / 2
    const qy = -s * dx + c * dy + q.height / 2
    switch (quarter) {
      case 1: return [qy, height - qx]
      case 2: return [width - qx, height - qy]
      case 3: return [width - qy, qx]
      default: return [qx, qy]
    }
  }
}

/** sourceMapper は1次式なので、係数にしておくと画素ごとの計算が足し算だけになる */
const affineOf = (width: number, height: number, g: Geometry) => {
  const map = sourceMapper(width, height, g)
  const [x0, y0] = map(0, 0)
  const [x1, y1] = map(1, 0)
  const [x2, y2] = map(0, 1)
  return { ax: x1 - x0, bx: x2 - x0, cx: x0, ay: y1 - y0, by: y2 - y0, cy: y0 }
}

/** 向きと切り抜きをかけた画像を作る。傾けたときだけ補間し、それ以外は画素をそのまま写す */
export const applyGeometry = (image: LinearImage, g: Geometry): LinearImage => {
  if (isIdentity(g)) return image
  const { width: W, height: H, data: src } = image
  const out = geometrySize(W, H, g)
  const { ax, bx, cx, ay, by, cy } = affineOf(W, H, g)
  const data = new Uint16Array(out.width * out.height * 3)
  const exact = Math.abs(g.angle) < 1e-6
  let o = 0
  for (let j = 0; j < out.height; j++) {
    let sx = bx * j + cx
    let sy = by * j + cy
    for (let i = 0; i < out.width; i++, sx += ax, sy += ay, o += 3) {
      if (exact) {
        const x = Math.min(W - 1, Math.max(0, Math.floor(sx)))
        const y = Math.min(H - 1, Math.max(0, Math.floor(sy)))
        const k = (y * W + x) * 3
        data[o] = src[k]!
        data[o + 1] = src[k + 1]!
        data[o + 2] = src[k + 2]!
        continue
      }
      // 双線形補間。画素の中心が i+0.5 なので半画素ずらす
      const fx = Math.min(W - 1, Math.max(0, sx - 0.5))
      const fy = Math.min(H - 1, Math.max(0, sy - 0.5))
      const x0 = Math.floor(fx)
      const y0 = Math.floor(fy)
      const x1 = Math.min(W - 1, x0 + 1)
      const y1 = Math.min(H - 1, y0 + 1)
      const wx = fx - x0
      const wy = fy - y0
      const a = (y0 * W + x0) * 3
      const b = (y0 * W + x1) * 3
      const c = (y1 * W + x0) * 3
      const d = (y1 * W + x1) * 3
      for (let ch = 0; ch < 3; ch++) {
        const top = src[a + ch]! + (src[b + ch]! - src[a + ch]!) * wx
        const bottom = src[c + ch]! + (src[d + ch]! - src[c + ch]!) * wx
        data[o + ch] = top + (bottom - top) * wy + 0.5
      }
    }
  }
  return { width: out.width, height: out.height, data, gain: image.gain }
}

/** 画素単位の範囲を切り出す。範囲が全体なら同じ画像を返す */
export const cropImage = (image: LinearImage, r: Region): LinearImage => {
  if (r.x === 0 && r.y === 0 && r.width === image.width && r.height === image.height) return image
  const data = new Uint16Array(r.width * r.height * 3)
  for (let y = 0; y < r.height; y++) {
    const from = ((r.y + y) * image.width + r.x) * 3
    data.set(image.data.subarray(from, from + r.width * 3), y * r.width * 3)
  }
  return { width: r.width, height: r.height, data, gain: image.gain }
}

/** LibRawのメタデータのうち、カメラ推奨の切り抜き範囲を求めるのに使う部分 */
export interface CropSource {
  width: number
  height: number
  raw_width?: number
  raw_height?: number
  left_margin?: number
  top_margin?: number
  /** EXIFの向き。0: そのまま、3: 180度、5: 左に90度、6: 右に90度 */
  flip?: number
  raw_inset_crops?: { cleft: number, ctop: number, cwidth: number, cheight: number }[]
}

/**
 * カメラが推奨する切り抜き範囲を、LibRawが回転して出力した画像の座標で返す。
 * センサー端の余分な数画素を除くためのもの。読めない・不自然な値なら null。
 * 座標はRAW全体(余白込み)基準として読み、合わなければ有効画素の範囲基準として読む。
 */
export const cameraCrop = (meta: CropSource, output: { width: number, height: number }): Region | null => {
  const crop = meta.raw_inset_crops?.[0]
  const { width: W, height: H } = meta
  if (!crop || !(W > 0 && H > 0)) return null
  const fits = (x: number, y: number) => x >= 0 && y >= 0 && x + crop.cwidth <= W && y + crop.cheight <= H
  let left = crop.cleft - (meta.left_margin ?? 0)
  let top = crop.ctop - (meta.top_margin ?? 0)
  if (!fits(left, top)) {
    left = crop.cleft
    top = crop.ctop
    if (!fits(left, top)) return null
  }
  // 大きく切る値は推奨範囲ではない(縦横比の切り抜きなど)ので使わない
  if (crop.cwidth * crop.cheight < W * H * 0.9 || crop.cwidth >= 0xFFFF || crop.cheight >= 0xFFFF) return null
  if (crop.cwidth === W && crop.cheight === H) return null
  const rect = { x: left, y: top, width: crop.cwidth, height: crop.cheight }
  const rotated = (() => {
    switch (meta.flip) {
      case 3: return { x: W - rect.x - rect.width, y: H - rect.y - rect.height, width: rect.width, height: rect.height, w: W, h: H }
      case 5: return { x: rect.y, y: W - rect.x - rect.width, width: rect.height, height: rect.width, w: H, h: W }
      case 6: return { x: H - rect.y - rect.height, y: rect.x, width: rect.height, height: rect.width, w: H, h: W }
      default: return { ...rect, w: W, h: H }
    }
  })()
  // 出力の大きさがメタデータと合わなければ、向きの解釈を誤っているかもしれないので使わない
  if (rotated.w !== output.width || rotated.h !== output.height) return null
  return { x: rotated.x, y: rotated.y, width: rotated.width, height: rotated.height }
}

/** 切り抜き枠を縦横比に合わせる。中心と、収まる範囲での大きさを保つ */
export const fitAspect = (r: NormalizedRect, aspect: number | null, frame: { width: number, height: number }): NormalizedRect => {
  if (!aspect) return r
  // 正規化座標の縦横比 → 画素の縦横比
  const pixelW = r.width * frame.width
  const pixelH = r.height * frame.height
  let w = pixelW
  let h = pixelH
  if (w / h > aspect) w = h * aspect
  else h = w / aspect
  const nw = w / frame.width
  const nh = h / frame.height
  const cx = Math.min(1 - nw / 2, Math.max(nw / 2, r.x + r.width / 2))
  const cy = Math.min(1 - nh / 2, Math.max(nh / 2, r.y + r.height / 2))
  return { x: cx - nw / 2, y: cy - nh / 2, width: nw, height: nh }
}

/** 90度回すと、切り抜きの範囲も一緒に回る */
export const rotateCrop = (r: NormalizedRect, clockwise: boolean): NormalizedRect =>
  clockwise
    ? { x: 1 - r.y - r.height, y: r.x, width: r.height, height: r.width }
    : { x: r.y, y: 1 - r.x - r.width, width: r.height, height: r.width }

/** 範囲を0〜1に収め、最小の大きさを保つ */
export const clampRect = (r: NormalizedRect, min = 0.05): NormalizedRect => {
  const width = Math.min(1, Math.max(min, r.width))
  const height = Math.min(1, Math.max(min, r.height))
  return {
    x: Math.min(1 - width, Math.max(0, r.x)),
    y: Math.min(1 - height, Math.max(0, r.y)),
    width,
    height,
  }
}

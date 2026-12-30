import type { LinearImage } from './develop'

const BLOCK = 8
const MAX_BLOCKS = 6000

/**
 * ノイズの大きさ。明るさの平方根で測ると、明るい所と暗い所でほぼ同じ値になる。
 * 写真を小さな升に分け、模様の少ない升のざらつきをノイズとみなす。
 */
export const estimateNoise = ({ width, height, data }: LinearImage) => {
  const columns = Math.floor(width / BLOCK)
  const rows = Math.floor(height / BLOCK)
  const step = Math.max(1, Math.floor((columns * rows) / MAX_BLOCKS))
  const levels: number[] = []
  for (let n = 0; n < columns * rows; n += step) {
    const left = (n % columns) * BLOCK
    const top = Math.floor(n / columns) * BLOCK
    let sum = 0
    let low = Infinity
    let high = 0
    const at = (x: number, y: number) => Math.sqrt(data[((top + y) * width + left + x) * 3 + 1]! / 65535)
    for (let y = 0; y < BLOCK; y++) {
      for (let x = 0; x < BLOCK; x++) {
        const v = at(x, y)
        low = Math.min(low, v)
        high = Math.max(high, v)
        // なだらかな明暗を除くため、2画素離れた相手との差で測る(隣どうしは現像でならされている)
        if (x + 2 < BLOCK) sum += (v - at(x + 2, y)) ** 2
      }
    }
    // 白飛びと黒つぶれにはノイズが残っていない
    if (high > 0.98 || low < 0.01) continue
    levels.push(Math.sqrt(sum / (2 * BLOCK * (BLOCK - 2))))
  }
  if (!levels.length) return 0
  levels.sort((a, b) => a - b)
  return levels[Math.floor((levels.length - 1) * 0.15)]!
}

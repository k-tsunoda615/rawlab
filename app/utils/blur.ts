/** 縦横それぞれの移動平均を passes 回かける。端は範囲内の画素だけで平均する */
export const blur = (source: Float32Array, width: number, height: number, radius: number, passes = 2) => {
  let from = source
  for (let pass = 0; pass < passes; pass++) {
    for (const [length, lines, step, stride] of [[width, height, 1, width], [height, width, width, 1]] as const) {
      const to = new Float32Array(from.length)
      for (let line = 0; line < lines; line++) {
        const base = line * stride
        let sum = 0
        let count = 0
        for (let i = -radius; i < length; i++) {
          if (i + radius < length) {
            sum += from[base + (i + radius) * step]!
            count++
          }
          if (i - radius - 1 >= 0) {
            sum -= from[base + (i - radius - 1) * step]!
            count--
          }
          if (i >= 0) to[base + i * step] = sum / count
        }
      }
      from = to
    }
  }
  return from
}

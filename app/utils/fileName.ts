/** 長いファイル名の途中を省く。連番や拡張子で見分けられるよう、終わりのほうを長めに残す */
export const shortenName = (name: string, max: number) => {
  const letters = [...name]
  if (letters.length <= max) return name
  const head = Math.floor((max - 1) / 3)
  return `${letters.slice(0, head).join('')}…${letters.slice(letters.length - (max - 1 - head)).join('')}`
}

const PLAIN_IMAGES = new Map([
  ['avif', 'AVIF'], ['heic', 'HEIC'], ['heif', 'HEIF'], ['jpg', 'JPEG'], ['jpeg', 'JPEG'], ['png', 'PNG'], ['webp', 'WebP'], ['gif', 'GIF'],
])
/** RAWではないと拡張子で分かる画像なら、その形式の名前。分からなければ null */
export const plainImageKind = (name: string) => PLAIN_IMAGES.get(name.split('.').pop()?.toLowerCase() ?? '') ?? null

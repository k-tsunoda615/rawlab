// libraw-wasm は自分自身をWorkerとして再起動しスレッドを作るため、
// バンドルせず配布物をそのまま /libraw/ から配信する。
import { cp, mkdir, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const src = fileURLToPath(new URL('../node_modules/libraw-wasm/dist/', import.meta.url))
const dest = fileURLToPath(new URL('../public/libraw/', import.meta.url))

await rm(dest, { recursive: true, force: true })
await mkdir(dest, { recursive: true })
for (const name of ['index.js', 'worker.js', 'libraw.js', 'libraw.wasm']) {
  await cp(src + name, dest + name)
}

// 使い方: pnpm build && pnpm e2e <RAWファイル> [保存先]
// Cloudflareと同じ配信環境(wrangler dev)で、読み込み→調整→書き出しを通しで確認する
import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const [file, out = '.output/e2e'] = process.argv.slice(2)
if (!file) throw new Error('RAWファイルを指定してください')
await mkdir(out, { recursive: true })

const port = 8799
const server = spawn('node_modules/.bin/wrangler', ['dev', '--port', String(port)], {
  stdio: 'ignore', detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
})
const origin = `http://localhost:${port}`
let browser
try {
  for (let i = 0; ; i++) {
    const ok = await fetch(origin).then(r => r.ok, () => false)
    if (ok) break
    if (i > 60) throw new Error('サーバーが起動しません')
    await new Promise(r => setTimeout(r, 500))
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    channel: process.env.CHROME_PATH ? undefined : 'chrome',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  // シークレットのない環境では /api/ask が503を返し、端末内の解釈に切り替わる。これは想定どおりなので数えない
  const askNotConfigured = m => m.location().url === `${origin}/api/ask` && m.text().includes('status of 503')
  page.on('console', m => m.type() === 'error' && !askNotConfigured(m) && errors.push(m.text()))
  await page.goto(origin)
  await page.screenshot({ path: `${out}/start.png` })

  const name = basename(file)
  let started = Date.now()
  await page.getByTestId('file').setInputFiles(resolve(file))
  await Promise.race([
    page.getByRole('img', { name }).waitFor({ timeout: 180_000 }),
    page.getByRole('alert').waitFor({ timeout: 180_000 }).then(async () => {
      throw new Error(await page.getByRole('alert').textContent())
    }),
  ])
  console.log(`読み込み ${Date.now() - started}ms`)
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/opened.png` })

  const exportTo = async (path) => {
    started = Date.now()
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 180_000 }), page.getByTestId('export').click()])
    await download.saveAs(path)
    console.log(`書き出し ${Date.now() - started}ms ${path}`)
  }
  await page.getByLabel('長辺', { exact: true }).selectOption('original')
  await exportTo(`${out}/default.jpg`)
  // 書き出したJPEGの先頭にEXIF(APP1)が入っていること
  const head = (await readFile(`${out}/default.jpg`)).subarray(0, 12)
  if (head.readUInt16BE(0) !== 0xFFD8 || head.readUInt16BE(2) !== 0xFFE1 || head.toString('latin1', 6, 10) !== 'Exif') {
    throw new Error('書き出したJPEGにEXIFがありません')
  }
  console.log('EXIF: OK')

  // WebP(長辺1440px)。先頭がRIFF/WEBP、拡張の形(VP8X)でEXIFの印が立ち、EXIFチャンクがあること
  await page.getByTestId('format').selectOption('webp')
  await page.getByLabel('長辺', { exact: true }).selectOption('1440')
  await exportTo(`${out}/small.webp`)
  const webp = await readFile(`${out}/small.webp`)
  if (webp.toString('latin1', 0, 4) !== 'RIFF' || webp.toString('latin1', 8, 16) !== 'WEBPVP8X' || !(webp[20] & 0x08)
    || !webp.includes(Buffer.from('EXIF'))) {
    throw new Error('書き出したWebPにEXIFがありません')
  }
  const longSide = Math.max(1 + webp.readUIntLE(24, 3), 1 + webp.readUIntLE(27, 3))
  if (longSide !== 1440) throw new Error(`WebPの長辺が1440pxではありません（${longSide}px）`)
  console.log('WebP: OK')
  await page.getByTestId('format').selectOption('jpeg')

  // 言葉での調整と、前後比較の表示
  await page.getByLabel('調整の指示').fill('少し明るく、空の白飛びを抑えて')
  await page.getByLabel('調整の指示').press('Enter')
  await page.getByText('取り消す', { exact: true }).waitFor()
  await page.getByRole('radio', { name: '分割' }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${out}/split.png` })
  await page.getByRole('radio', { name: '並べる' }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${out}/side.png` })
  await page.getByRole('radio', { name: '1枚' }).click()
  await page.getByRole('tab', { name: '情報' }).click()
  await page.screenshot({ path: `${out}/info.png` })
  await page.getByRole('tab', { name: '調整' }).click()
  await page.keyboard.press('ControlOrMeta+z')

  // 等倍表示、回転と切り抜き
  await page.getByRole('button', { name: '等倍', exact: true }).click()
  await page.getByRole('img', { name: /（等倍）/ }).waitFor({ timeout: 60_000 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${out}/zoom.png` })
  // シャープは等倍で確かめる
  await page.getByText('シャープ', { exact: true }).click()
  await page.getByRole('slider', { name: 'シャープの量' }).fill('80')
  await page.getByRole('slider', { name: 'シャープのマスク' }).fill('30')
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/zoom-sharpen.png` })
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: '切り抜き' }).click()
  await page.getByRole('button', { name: /右に90°/ }).click()
  await page.getByRole('radio', { name: '1:1' }).click()
  await page.getByRole('slider', { name: '傾き補正' }).fill('2.5')
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/crop.png` })
  await page.getByRole('tab', { name: '調整' }).click()
  await page.waitForTimeout(500)
  await exportTo(`${out}/cropped.jpg`)
  await page.getByRole('tab', { name: '切り抜き' }).click()
  await page.getByRole('button', { name: '向きと切り抜きを元に戻す' }).click()
  await page.getByRole('tab', { name: '調整' }).click()

  // 白飛び・黒つぶれの表示、コピーと貼り付け、プリセット
  await page.keyboard.press('j')
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${out}/clipping.png` })
  await page.keyboard.press('j')
  await page.getByRole('button', { name: '調整をコピー' }).click()
  await page.getByRole('button', { name: 'この写真に貼り付け' }).click()
  await page.getByLabel('プリセットの名前').fill('e2e')
  await page.getByRole('button', { name: '今の調整を保存' }).click()
  await page.getByLabel('プリセット', { exact: true }).selectOption('e2e')
  await page.getByRole('button', { name: '当てる' }).click()
  await page.getByRole('button', { name: /プリセット「e2e」を消す/ }).click()
  for (const [label, value] of [['ハイライト', -80], ['シャドウ', 60], ['色温度', 40], ['彩度', 20]]) {
    await page.getByRole('slider', { name: label }).fill(String(value))
  }
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/adjusted.png` })
  await page.getByLabel('長辺', { exact: true }).selectOption('2048')
  await exportTo(`${out}/adjusted.jpg`)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/mobile.png` })
  // スマホでは、下のボタンでシートを開いて切り替える
  for (const [label, file] of [['調整', 'adjust'], ['切り抜き', 'crop'], ['情報', 'info'], ['書き出し', 'export']]) {
    await page.getByRole('navigation', { name: '調整と書き出し' }).getByRole('button', { name: label }).click()
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${out}/mobile-${file}.png` })
  }
  await page.getByRole('button', { name: /シートを閉じる/ }).click()
  const unexpected = errors.splice(0)

  // RAWでないファイルはエラーを表示し、その後も続けて使えること
  await page.setViewportSize({ width: 1400, height: 900 })
  const picker = page.locator('input[type=file]')
  await picker.first().setInputFiles({ name: 'broken.txt', mimeType: 'text/plain', buffer: Buffer.from('not raw') })
  await page.getByRole('alert').waitFor({ timeout: 30_000 })
  console.log('不正なファイル:', await page.getByRole('alert').textContent())
  await page.getByTestId('file').setInputFiles(resolve(file))
  await page.getByRole('img', { name }).waitFor({ timeout: 180_000 })
  if (await page.getByRole('alert').count()) throw new Error('エラー表示が残っています')
  console.log('エラー後の再読み込み: OK')
  errors.length = 0
  errors.push(...unexpected)
  if (errors.length) throw new Error(errors.join('\n'))
}
finally {
  await browser?.close()
  process.kill(-server.pid)
}

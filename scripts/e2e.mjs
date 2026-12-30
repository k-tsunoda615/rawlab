// 使い方: pnpm build && pnpm e2e <RAWファイル> [保存先]
// Cloudflareと同じ配信環境(wrangler dev)で、読み込み→調整→書き出しを通しで確認する
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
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
  page.on('console', m => m.type() === 'error' && errors.push(m.text()))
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
  await page.getByLabel('長辺').selectOption('100000')
  await exportTo(`${out}/default.jpg`)
  for (const [label, value] of [['ハイライト', -80], ['シャドウ', 60], ['色温度', 40], ['彩度', 20]]) {
    await page.getByRole('slider', { name: label }).fill(String(value))
  }
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/adjusted.png` })
  await page.getByLabel('長辺').selectOption('2048')
  await exportTo(`${out}/adjusted.jpg`)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${out}/mobile.png` })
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

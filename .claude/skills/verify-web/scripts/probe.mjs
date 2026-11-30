// Usage: node probe.mjs <url>
// ダッシュボードが MSW のデータで描画されるかを確かめる。doctor.sh から呼ぶ。
import { chromium } from '@playwright/test'

const url = process.argv[2]
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.goto(`${url}/dashboard`)
  await page.getByRole('heading', { name: 'ダッシュボード' }).waitFor({ timeout: 15000 })
  const controlled = await page.evaluate(() => navigator.serviceWorker.controller !== null)
  if (!controlled) throw new Error('MSW service worker does not control the page')
  // MSW のシードの件数。ページの読み込みごとに初期化されるので、毎回この値になる
  const seed = '10,15,8,10'
  const numbers = page.getByRole('heading', { level: 3 }).filter({ hasText: /^\d+$/ })
  await numbers.nth(3).waitFor({ timeout: 15000 })
  const counts = (await numbers.allTextContents()).join(',')
  if (counts !== seed) throw new Error(`dashboard counts ${counts} do not match the MSW seed ${seed}`)
  console.log(`info dashboard counts ${counts} match the MSW seed`)
} catch (error) {
  console.error(`probe: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  await browser.close()
}

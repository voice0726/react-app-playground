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
  const counts = await page.getByRole('heading', { level: 3 }).filter({ hasText: /^\d+$/ }).allTextContents()
  console.log(`info dashboard counts ${counts.join(',')} (seed: 10,15,8,10)`)
} catch (error) {
  console.error(`probe: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  await browser.close()
}

// Usage: node drive.mjs <run-dir> <journey.mjs> <label>
// journey.mjs は `export default async ({ page, expect, shot, aria, note }) => {}` を返す。
// 証跡は <run-dir>/artifacts/<label>/ に書く（screenshot・ARIA snapshot・API 通信・console エラー・trace）。
import { chromium, expect } from '@playwright/test'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [runDir, journeyPath, label] = process.argv.slice(2)
if (!runDir || !journeyPath || !label) {
  console.error('usage: node drive.mjs <run-dir> <journey.mjs> <label>')
  process.exit(2)
}
// state/env は bash の %q で書かれている。URL は引用の要らない文字だけなので、そのまま読める
const url = readFileSync(join(runDir, 'state', 'env'), 'utf8').match(/^URL=(.*)$/m)?.[1]
if (!url) {
  console.error(`URL not found in ${join(runDir, 'state', 'env')}`)
  process.exit(2)
}
const out = resolve(runDir, 'artifacts', label)
if (existsSync(out)) {
  console.error(`artifacts/${label} already exists; use a new label so evidence from runs does not mix`)
  process.exit(2)
}
mkdirSync(out, { recursive: true })
const network = join(out, 'network.jsonl')
const consoleLog = join(out, 'console-errors.txt')
writeFileSync(network, '')
writeFileSync(consoleLog, '')

const browser = await chromium.launch()
const context = await browser.newContext({ baseURL: url, locale: 'ja-JP', viewport: { width: 1440, height: 1000 } })
await context.tracing.start({ screenshots: true, snapshots: true })
const page = await context.newPage()
page.on('response', (response) => {
  const request = response.request()
  if (!new URL(response.url()).pathname.startsWith('/api/')) return
  appendFileSync(network, `${JSON.stringify({ method: request.method(), url: response.url(), status: response.status(), body: request.postData() ?? null })}\n`)
})
page.on('console', (message) => { if (message.type() === 'error') appendFileSync(consoleLog, `${message.text()}\n`) })
page.on('pageerror', (error) => appendFileSync(consoleLog, `pageerror: ${error.message}\n`))

let step = 0
const name = (n) => `${String(++step).padStart(2, '0')}-${n}`
const helpers = {
  page,
  expect,
  shot: async (n) => { await page.screenshot({ path: join(out, `${name(n)}.png`), fullPage: true }) },
  aria: async (n) => { writeFileSync(join(out, `${name(n)}.aria.yml`), await page.locator('body').ariaSnapshot()) },
  note: (text) => appendFileSync(join(out, 'notes.txt'), `${text}\n`),
}

let failed = false
try {
  const journey = await import(pathToFileURL(resolve(journeyPath)).href)
  await journey.default(helpers)
  console.log(`PASS ${label}`)
} catch (error) {
  failed = true
  await page.screenshot({ path: join(out, 'failure.png'), fullPage: true }).catch(() => {})
  console.error(`FAIL ${label}: ${error instanceof Error ? error.message : String(error)}`)
} finally {
  await context.tracing.stop({ path: join(out, 'trace.zip') })
  await browser.close()
}
console.log(`artifacts: ${out}`)
process.exitCode = failed ? 1 : 0

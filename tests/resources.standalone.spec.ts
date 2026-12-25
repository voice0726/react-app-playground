import { expect, test } from '@playwright/test'

test('ダッシュボードに各リソースの件数を表示する', async ({ page }) => {
  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: 'ダッシュボード' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 3 }).filter({ hasText: /^\d+$/ })).toHaveText(['10', '15', '8', '10'])
  await expect(page.getByRole('heading', { name: '請求の対応状況' })).toBeVisible()
})

test('案件を作成し、顧客情報を表示して編集できる', async ({ page }) => {
  await page.goto('/deals')

  await page.getByRole('button', { name: '新規案件', exact: true }).click()
  await page.getByLabel('タイトル', { exact: true }).fill('E2E 新規案件')
  await page.getByRole('combobox', { name: '顧客', exact: true }).click()
  await page.getByRole('option', { name: 'Acme Corporation', exact: true }).click()
  await page.getByLabel('金額', { exact: true }).fill('123000')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()

  // 既定の並びでは作成した案件が2ページ目に入るため、検索で絞り込んでから開く
  await page.getByLabel('検索', { exact: true }).fill('E2E 新規案件')
  await page.getByRole('button', { name: 'E2E 新規案件 の詳細を見る', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'E2E 新規案件', exact: true })).toBeVisible()
  await expect(page.getByText('Acme Corporation', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: '編集', exact: true }).click()
  await page.getByLabel('タイトル', { exact: true }).fill('E2E 受注案件')
  await page.getByRole('combobox', { name: 'ステータス', exact: true }).click()
  await page.getByRole('option', { name: '受注', exact: true }).click()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()

  await expect(page.getByRole('heading', { name: 'E2E 受注案件', exact: true })).toBeVisible()
  await expect(page.getByText('受注', { exact: true })).toBeVisible()
})

test('受注案件から請求書の下書きを作成できる', async ({ page }) => {
  await page.goto('/deals/deal-002')

  await page.getByRole('button', { name: '請求書の下書きを作成', exact: true }).click()
  await expect(page.getByLabel('顧客 ID', { exact: true })).toHaveValue('customer-002')
  await expect(page.getByLabel('金額', { exact: true })).toHaveValue('¥680,000')
  await page.getByLabel('請求書番号', { exact: true }).fill('INV-E2E-DEAL')
  await page.getByLabel('支払期日', { exact: true }).fill('2099/01/31')
  await page.getByLabel('支払期日', { exact: true }).press('Tab')
  await page.getByRole('button', { name: '保存', exact: true }).click()

  await expect(page).toHaveURL(/\/invoices\/[^/]+$/)
  await expect(page.getByRole('heading', { name: 'INV-E2E-DEAL', exact: true })).toBeVisible()
  await expect(page.getByText('customer-002', { exact: true })).toBeVisible()
  await expect(page.getByText('下書き', { exact: true })).toBeVisible()
})

test('請求書を作成し、送付・支払・キャンセルへ遷移できる', async ({ page }) => {
  await page.goto('/invoices')

  await page.getByRole('button', { name: '新規請求書', exact: true }).click()
  await page.getByLabel('請求書番号', { exact: true }).fill('INV-E2E')
  await page.getByLabel('顧客 ID', { exact: true }).fill('customer-001')
  await page.getByLabel('金額', { exact: true }).fill('123000')
  await page.getByLabel('発行日', { exact: true }).fill('2026/01/01')
  await page.getByLabel('発行日', { exact: true }).press('Tab')
  await page.getByLabel('支払期日', { exact: true }).fill('2026/01/31')
  await page.getByLabel('支払期日', { exact: true }).press('Tab')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()

  await page.getByRole('button', { name: 'INV-E2E の詳細を見る', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'INV-E2E', exact: true })).toBeVisible()

  await page.getByRole('button', { name: '→ 送付済み', exact: true }).click()
  await expect(page.getByText('送付済み', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '→ 支払済み', exact: true }).click()
  await expect(page.getByText('支払済み', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^→/ })).toHaveCount(0)

  await page.getByRole('button', { name: '編集', exact: true }).click()
  await page.getByRole('combobox', { name: 'ステータス', exact: true }).click()
  await page.getByRole('option', { name: 'キャンセル', exact: true }).click()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()

  await expect(page.getByText('キャンセル', { exact: true })).toBeVisible()
})

test('タスクを作成し、選択欄から状態を変更できる', async ({ page }) => {
  await page.goto('/tasks')

  await page.getByRole('button', { name: '未着手にタスクを追加', exact: true }).click()
  await page.getByLabel('タイトル', { exact: true }).fill('E2E 状態選択')
  await page.getByLabel('説明', { exact: true }).fill('選択欄から状態を変更する')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()

  const move = page.getByRole('combobox', { name: 'E2E 状態選択 を移動', exact: true })
  const inProgress = page.waitForResponse((response) => response.url().includes('/api/tasks/') && response.request().method() === 'PATCH')
  await move.selectOption('IN_PROGRESS')
  expect((await inProgress).status()).toBe(200)
  await expect(move).toBeEnabled()
  await expect(move).toHaveValue('IN_PROGRESS')
  const completed = page.waitForResponse((response) => response.url().includes('/api/tasks/') && response.request().method() === 'PATCH')
  await move.selectOption('DONE')
  expect((await completed).status()).toBe(200)
  await expect(move).toBeEnabled()
  await expect(move).toHaveValue('DONE')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('タスクをドラッグして完了へ移動できる', async ({ page }) => {
  await page.goto('/tasks')

  const handle = page.getByRole('button', { name: 'Review Acme contract をドラッグ', exact: true })
  const target = page.getByRole('button', { name: '完了にタスクを追加', exact: true })
  const from = await handle.boundingBox()
  const to = await target.boundingBox()
  if (from === null || to === null) throw new Error('タスクの移動先が表示されていません')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 5 })
  await expect(page.getByText('Review Acme contract', { exact: true })).toHaveCount(2)
  const saved = page.waitForResponse((response) => response.url().endsWith('/api/tasks/task-001') && response.request().method() === 'PATCH')
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 })
  await page.mouse.up()
  expect((await saved).status()).toBe(200)

  await expect(page.getByRole('combobox', { name: 'Review Acme contract を移動', exact: true })).toBeEnabled()
  await expect(page.getByRole('combobox', { name: 'Review Acme contract を移動', exact: true })).toHaveValue('DONE')
})

test('プロジェクトの必須項目を検証し、API 未実装を伝える', async ({ page }) => {
  await page.goto('/projects/new')

  await page.getByRole('button', { name: 'プロジェクトを作成', exact: true }).click()
  await expect(page.getByText('名前を入力してください', { exact: true })).toBeVisible()
  await expect(page.getByText('担当者を入力してください', { exact: true })).toBeVisible()
  await page.getByLabel('名前', { exact: true }).fill('E2E プロジェクト')
  await page.getByLabel('担当者', { exact: true }).fill('担当者')
  await page.getByLabel('開始日', { exact: true }).fill('2026/01/01')
  await page.getByLabel('開始日', { exact: true }).press('Tab')
  await page.getByLabel('ステータス', { exact: true }).fill('計画中')

  await page.getByRole('button', { name: 'プロジェクトを作成', exact: true }).click()
  await expect(page.getByText('プロジェクト API の実装が完了するまで、プロジェクトは作成できません。')).toBeVisible()
})

test('サインアウトするとログイン画面へ戻る', async ({ page }) => {
  await page.goto('/dashboard')

  await page.getByRole('button', { name: 'サインアウト', exact: true }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: 'サインイン', exact: true })).toBeVisible()
})

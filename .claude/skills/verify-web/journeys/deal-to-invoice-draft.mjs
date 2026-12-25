// 案件を受注にすると下書きの作成ボタンが現れ、顧客と金額を引き継いだ請求書が一覧にも載ることを確かめる
export default async ({ page, expect, shot, aria, note }) => {
  const createDraft = page.getByRole('button', { name: '請求書の下書きを作成', exact: true })
  const dialog = page.getByRole('dialog')

  await page.goto('/deals/deal-001')
  await expect(page.getByRole('heading', { name: 'Acme CRM rollout', exact: true })).toBeVisible()
  await expect(createDraft).toHaveCount(0)
  await shot('open-deal')

  await page.getByRole('button', { name: '編集', exact: true }).click()
  await page.getByRole('combobox', { name: 'ステータス', exact: true }).click()
  await page.getByRole('option', { name: '受注', exact: true }).click()
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(createDraft).toBeVisible()
  await shot('won-deal')

  await createDraft.click()
  await expect(dialog.getByLabel('顧客 ID', { exact: true })).toHaveValue('customer-001')
  await expect(dialog.getByLabel('金額', { exact: true })).toHaveValue('¥1,200,000')
  await dialog.getByLabel('請求書番号', { exact: true }).fill('INV-DEAL')
  await dialog.getByLabel('支払期日', { exact: true }).fill('2099/01/31')
  await dialog.getByLabel('支払期日', { exact: true }).press('Tab')
  await shot('draft-form')
  const created = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/invoices'))
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  const response = await created
  note(`POST /api/invoices -> ${response.status()} ${JSON.stringify(await response.json())}`)

  await expect(page.getByRole('heading', { name: 'INV-DEAL', exact: true })).toBeVisible()
  await expect(page.getByText('下書き', { exact: true })).toBeVisible()
  await shot('invoice-detail')
  await aria('invoice-detail')

  await page.getByRole('link', { name: '請求書一覧に戻る', exact: true }).click()
  await expect(page.getByRole('button', { name: 'INV-DEAL の詳細を見る', exact: true })).toBeVisible()
  await shot('invoice-list')
}

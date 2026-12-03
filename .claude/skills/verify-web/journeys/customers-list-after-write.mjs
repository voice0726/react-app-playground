// 顧客の作成・削除の後に一覧が取り直され、末尾ページを越えた URL が末尾ページへ移ることを確かめる
export default async ({ page, expect, shot, aria, note }) => {
  const summary = page.getByText(/件中/)

  await page.goto('/customers')
  await expect(page.getByText('Acme Corporation', { exact: true })).toBeVisible()
  await expect(summary).toHaveText(/^10 件中/)
  await shot('before-create')

  await page.getByRole('button', { name: '新規顧客', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('名前', { exact: true }).fill('Zeta Trading')
  await dialog.getByLabel('メールアドレス', { exact: true }).fill('zeta@example.com')
  await dialog.getByLabel('電話番号', { exact: true }).fill('03-1234-9999')
  const created = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/api/customers'))
  const refetched = page.waitForResponse((r) => r.request().method() === 'GET' && /\/api\/customers\?/.test(r.url()))
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  note(`POST /api/customers -> ${(await created).status()}`)
  const list = await (await refetched).json()
  note(`作成後に取り直した一覧の total: ${list.total}`)
  await expect(dialog).toBeHidden()
  await expect(summary).toHaveText(/^11 件中 1〜10 件/)
  await shot('after-create')

  await page.getByRole('button', { name: '次のページ', exact: true }).click()
  await expect(page).toHaveURL(/page=2/)
  await expect(page.getByText('Zeta Trading', { exact: true })).toBeVisible()
  await shot('page-2')

  await page.getByRole('button', { name: 'Zeta Trading を削除', exact: true }).click()
  const deleted = page.waitForResponse((r) => r.request().method() === 'DELETE')
  await page.getByRole('button', { name: '削除する', exact: true }).click()
  note(`DELETE -> ${(await deleted).status()}`)
  await expect(page).not.toHaveURL(/page=/)
  await expect(summary).toHaveText(/^10 件中 1〜10 件/)
  note(`削除後の URL: ${page.url()}`)
  await shot('after-delete')
  await aria('after-delete')

  // URL の直接入力。再読み込みで MSW はシードの 10 件に戻るので、3 ページ目は範囲外になる
  await page.goto('/customers?page=3')
  await expect(page).not.toHaveURL(/page=/)
  await expect(summary).toHaveText(/^10 件中 1〜10 件/)
  note(`範囲外のページから移った URL: ${page.url()}`)
  await shot('out-of-range-redirected')
}

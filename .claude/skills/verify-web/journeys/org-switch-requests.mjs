// 組織の切り替え（選択欄・組織作成）の後に、前の組織の X-Organization-ID 付き GET が出ないかを確かめる。
// verify-org-switch の withCreate の反例（noRequestForOtherOrg）が実際に起きるかを見るためのもの。
export default async ({ page, expect, shot, note }) => {
  const requests = []
  page.on('request', (r) => {
    if (!new URL(r.url()).pathname.startsWith('/api/')) return
    requests.push({ t: Date.now(), method: r.method(), path: new URL(r.url()).pathname, org: r.headers()['x-organization-id'] ?? null })
  })
  const orgSelect = page.getByRole('combobox', { name: '組織', exact: true })
  const currentOrgRequests = (from) => requests.filter((r) => r.t >= from && r.method === 'GET' && r.org !== null)

  for (const path of ['/tasks', '/dashboard']) {
    await page.goto(path)
    await expect(page.getByRole('button', { name: '組織を作成', exact: true })).toBeEnabled()
    const before = requests.find((r) => r.org !== null)?.org
    await shot(`before-create-on-${path.slice(1)}`)

    await page.getByRole('button', { name: '組織を作成', exact: true }).click()
    await page.getByLabel('組織名', { exact: true }).fill(`検証組織 ${path}`)
    const created = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/organizations' && r.request().method() === 'POST')
    await page.getByRole('button', { name: '作成する', exact: true }).click()
    const response = await created
    const createdAt = Date.now()
    const createdId = (await response.json()).id
    await expect(page).toHaveURL(/\/dashboard/)
    await expect(orgSelect).toHaveValue(`検証組織 ${path}`)
    await page.waitForTimeout(1500)
    await shot(`after-create-on-${path.slice(1)}`)

    const after = currentOrgRequests(createdAt - 50)
    const stale = after.filter((r) => r.org !== createdId)
    note(`create on ${path}: old org=${before} new org=${createdId}`)
    for (const r of after) note(`  ${r.t - createdAt}ms ${r.method} ${r.path} org=${r.org}`)
    note(`  stale GETs after POST: ${stale.length}`)
    requests.length = 0
  }

  // 選択欄からの切り替え。page.goto の再読み込みで MSW のデータが初期化され、作った組織は消えている。
  // sessionStorage の選択が消えた組織を指すので、まず選択欄でシードの組織を選び直す
  await orgSelect.click()
  await page.getByRole('option').first().click()
  await expect(page).toHaveURL(/\/dashboard/)
  await page.getByRole('link', { name: 'タスク', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'タスク', exact: true })).toBeVisible()
  await expect(page.locator('.mantine-Paper-root').first()).toBeVisible()
  await page.waitForTimeout(500)
  const fromOrg = requests.filter((r) => r.org !== null).at(-1)?.org
  const fromName = await orgSelect.inputValue()
  await orgSelect.click()
  const switchedAt = Date.now()
  await page.getByRole('listbox', { name: '組織' }).getByRole('option').filter({ hasNotText: fromName }).first().click()
  const target = await orgSelect.inputValue()
  expect(target).not.toBe(fromName)
  await expect(page).toHaveURL(/\/dashboard/)
  await page.waitForTimeout(1500)
  await shot('after-select-switch')
  const after = currentOrgRequests(switchedAt)
  note(`select switch from org=${fromOrg} to "${target}"`)
  for (const r of after) note(`  ${r.t - switchedAt}ms ${r.method} ${r.path} org=${r.org}`)
  note(`  GETs with org=${fromOrg} after switch: ${after.filter((r) => r.org === fromOrg).length}`)
}

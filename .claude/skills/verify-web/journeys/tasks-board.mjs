// features/tasks-board.md の tasks-move-select と tasks-persist を通す。
export default async ({ page, expect, shot, aria, note }) => {
  const column = (label) => page.locator('.mantine-Paper-root').filter({ has: page.getByRole('heading', { name: label, exact: true }) })
  const card = (title) => page.getByText(title, { exact: true })

  await page.goto('/tasks')
  await expect(page.getByRole('heading', { name: 'タスク', exact: true })).toBeVisible()
  await expect(column('未着手').getByText('Review Acme contract', { exact: true })).toBeVisible()
  await shot('before-move')

  const move = page.getByRole('combobox', { name: 'Review Acme contract を移動', exact: true })
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/tasks/task-001') && r.request().method() === 'PATCH')
  // 保存成功時の invalidate で一覧を取り直す。これをサーバー側の値の読み直しとして使う
  const refetched = saved.then(() => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/tasks' && r.request().method() === 'GET'))
  // saved が失敗すると refetched は await される前に reject する。未処理の rejection で runner が証跡の保存前に落ちないよう、先に受けておく
  refetched.catch(() => {})
  await move.selectOption('IN_PROGRESS')
  const response = await saved
  note(`PATCH /api/tasks/task-001 -> ${response.status()} body=${response.request().postData()}`)
  expect(response.status()).toBe(200)
  await expect(move).toBeEnabled()
  await expect(column('進行中').getByText('Review Acme contract', { exact: true })).toBeVisible()
  await expect(column('未着手').getByText('Review Acme contract', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await shot('after-move')
  await aria('after-move')

  const list = await (await refetched).json()
  const stored = list.find((task) => task.id === 'task-001')
  note(`GET /api/tasks (after PATCH) task-001.status=${stored?.status}`)
  expect(stored?.status).toBe('IN_PROGRESS')

  // 再読み込みは MSW のデータを初期化するため、画面内のナビゲーションで別画面を経由して戻る
  await page.getByRole('link', { name: 'ダッシュボード', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'ダッシュボード', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'タスク', exact: true }).click()
  await expect(column('進行中').getByText('Review Acme contract', { exact: true })).toBeVisible()
  await expect(card('Review Acme contract')).toHaveCount(1)
  await shot('second-view')
  await aria('second-view')
}

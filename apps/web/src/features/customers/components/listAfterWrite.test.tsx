import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { customerSnapshot } from '@/mocks/handlers/customers'
import { MOCK_ORGANIZATION_ID } from '@/mocks/handlers/organizations'
import { listResponse } from '@/mocks/handlers/utils'
import { server } from '@/mocks/server'
import { routeTree } from '@/routeTree.gen'
import { useSessionStore } from '@/lib/stores/session.store'
import type { Customer } from '@/types/customer.types'

// シードの顧客は 10 件で、既定の表示件数 10 件では 1 ページに収まる。1 件作成すると 2 ページになる
const NEW_NAME = 'Zeta Trading'

function renderRoute(path: string) {
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) })
  render(<RouterProvider router={router} />)
  return router
}

function customers(): Customer[] {
  return customerSnapshot(MOCK_ORGANIZATION_ID)
}

function addCustomer(): Customer {
  const customer: Customer = {
    id: 'customer-new',
    name: NEW_NAME,
    email: 'zeta@example.com',
    phone: '03-1234-9999',
    status: 'active',
    createdAt: '2026-12-01T00:00:00.000Z',
  }
  customers().push(customer)
  return customer
}

function deferred() {
  let release!: () => void
  const released = new Promise<void>((resolve) => { release = resolve })
  return { release, released }
}

// サーバーが一覧を読んだ後、応答を返すまで待たせる。待たせるのは最初の 1 回だけ
function holdFirstList(page: number) {
  const gate = deferred()
  let started!: () => void
  const read = new Promise<void>((resolve) => { started = resolve })
  let held = false
  server.use(
    http.get('*/api/customers', async ({ request }) => {
      if (held || new URL(request.url).searchParams.get('page') !== String(page)) return undefined
      held = true
      const response = listResponse(request, [...customers()], {
        sortableFields: ['createdAt'],
        defaultSort: 'createdAt',
        matches: () => true,
      })
      started()
      await gate.released
      return response
    }),
  )
  return { read, release: gate.release }
}

async function submitNewCustomer() {
  fireEvent.click(await screen.findByRole('button', { name: '新規顧客' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('名前'), { target: { value: NEW_NAME } })
  fireEvent.change(within(dialog).getByLabelText('メールアドレス'), { target: { value: 'zeta@example.com' } })
  fireEvent.change(within(dialog).getByLabelText('電話番号'), { target: { value: '03-1234-9999' } })
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
  return dialog
}

describe('作成・削除と重なった一覧の取得', () => {
  beforeEach(() => {
    useSessionStore.getState().setSession({ id: 'test-user', name: 'Test', email: 'test@example.com' })
  })
  afterEach(() => useSessionStore.getState().clearSession())

  it('B1: 初回取得の途中で作成しても、作成後の件数を取り直す', async () => {
    const list = holdFirstList(1)
    renderRoute('/customers')
    await list.read
    await submitNewCustomer()
    // サーバーが保存してから、作成前に読んだ応答を届ける
    await waitFor(() => expect(customers()).toHaveLength(11))
    list.release()

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await screen.findByRole('button', { name: '2 ページ目' })).toBeTruthy()
  })

  it('B4: 保存後に応答が失敗しても、一覧を取り直す', async () => {
    server.use(
      http.post('*/api/customers', () => {
        addCustomer()
        return HttpResponse.json({ message: 'Gateway Timeout' }, { status: 504 })
      }),
    )
    renderRoute('/customers')
    await screen.findByText('Acme Corporation')
    const dialog = await submitNewCustomer()
    expect((await within(dialog).findByRole('alert')).textContent).toContain('顧客を保存できませんでした')

    expect(await screen.findByRole('button', { name: '2 ページ目' })).toBeTruthy()
  })

  it('B3: 作成の応答より先に作成前の件数が届いても、実在するページから移さない', async () => {
    const list = holdFirstList(2)
    const post = deferred()
    const postStarted = deferred()
    server.use(
      http.post('*/api/customers', async () => {
        postStarted.release()
        const customer = addCustomer()
        await post.released
        return HttpResponse.json(customer, { status: 201 })
      }),
    )
    const router = renderRoute('/customers?page=2')
    await list.read
    await submitNewCustomer()
    // フォームの検証は非同期なので、保存中になったこと（POST の到着）を待ってから応答を届ける
    await postStarted.released
    list.release()
    // 作成前の件数（1 ページ分）の応答が届き、描画されるまで待つ
    expect(await screen.findByText('顧客が見つかりません。')).toBeTruthy()
    post.release()

    expect(await screen.findByText(NEW_NAME)).toBeTruthy()
    expect(router.state.location.search).toMatchObject({ page: 2 })
  })

  it('B2: 作成後の取り直しが失敗しても、古い件数を根拠に実在するページから移さない', async () => {
    const router = renderRoute('/customers?page=2')
    await waitFor(() => expect(router.state.location.search.page).toBeUndefined())
    await screen.findByText('Acme Corporation')
    await submitNewCustomer()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    server.use(
      http.get('*/api/customers', ({ request }) =>
        new URL(request.url).searchParams.get('page') === '2'
          ? HttpResponse.json({ message: 'Temporary failure' }, { status: 500 })
          : undefined),
    )
    await router.navigate({ to: '/customers', search: { page: 2 } })

    expect(await screen.findByText('顧客を読み込めませんでした。', undefined, { timeout: 5000 })).toBeTruthy()
    expect(router.state.location.search).toMatchObject({ page: 2 })
  }, 15000)
})

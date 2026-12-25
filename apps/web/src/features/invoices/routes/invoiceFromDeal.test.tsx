import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { format } from 'date-fns'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { queryClient } from '@/lib/queryClient'
import { useSessionStore } from '@/lib/stores/session.store'
import { server } from '@/mocks/server'
import { routeTree } from '@/routeTree.gen'

const buttonName = '請求書の下書きを作成'
const errorMessage = '請求書を作成できませんでした。もう一度お試しください。'

const renderRoute = (entry: string) => {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [entry] }),
  })
  render(<RouterProvider router={router} />)
  return router
}

async function openDraftForm() {
  fireEvent.click(await screen.findByRole('button', { name: buttonName }))
  return screen.findByRole('dialog')
}

function fillAndSave(dialog: HTMLElement) {
  fireEvent.change(within(dialog).getByLabelText('請求書番号'), { target: { value: 'INV-DEAL' } })
  fireEvent.change(within(dialog).getByLabelText('支払期日'), { target: { value: '2099/01/31' } })
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
}

class Signal {
  resolve: () => void = () => {}
  promise = new Promise<void>((resolve) => { this.resolve = resolve })
}

function holdCreateResponse() {
  const released = new Signal()
  const started = new Signal()
  server.use(
    http.post('*/api/invoices', async () => {
      started.resolve()
      await released.promise
      return HttpResponse.json({
        id: 'invoice-001', number: 'INV-DEAL', customerId: 'customer-002', amount: 680000,
        issueDate: '2026-10-10', dueDate: '2099-01-31', status: 'draft',
      }, { status: 201 })
    }),
  )
  return { release: released.resolve, started: started.promise }
}

async function waitForSaved() {
  await waitFor(() =>
    expect(queryClient.getMutationCache().getAll().some((mutation) => mutation.state.status === 'success')).toBe(true))
  await waitFor(() => expect(queryClient.isFetching()).toBe(0))
}

beforeEach(() => {
  queryClient.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } })
  useSessionStore.getState().setSession({ id: 'deal-test-user', name: 'Deal Test', email: 'deal@example.com' })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  useSessionStore.getState().clearSession()
})

describe('案件からの請求書の下書き', () => {
  it('受注案件の顧客と金額を引き継いで下書きを作成し、請求書の詳細へ移る', async () => {
    let requestBody: unknown
    server.use(
      http.post('*/api/invoices', async ({ request }) => {
        requestBody = await request.clone().json()
      }),
    )
    const router = renderRoute('/deals/deal-002')

    const dialog = await openDraftForm()
    const today = new Date()
    expect((within(dialog).getByLabelText('顧客 ID') as HTMLInputElement).value).toBe('customer-002')
    expect((within(dialog).getByLabelText('金額') as HTMLInputElement).value).toBe('¥680,000')
    expect((within(dialog).getByLabelText('発行日') as HTMLInputElement).value).toBe(format(today, 'yyyy/MM/dd'))
    expect((within(dialog).getByLabelText('支払期日') as HTMLInputElement).value).toBe('')
    expect(within(dialog).queryByLabelText('ステータス')).toBeNull()
    fillAndSave(dialog)

    expect(await screen.findByRole('heading', { name: 'INV-DEAL' })).toBeTruthy()
    expect(router.state.location.pathname).toMatch(/^\/invoices\/.+/)
    expect(screen.getByText('下書き')).toBeTruthy()
    expect(requestBody).toEqual({
      number: 'INV-DEAL',
      customerId: 'customer-002',
      amount: 680000,
      issueDate: format(today, 'yyyy-MM-dd'),
      dueDate: '2099-01-31',
      status: 'draft',
    })
  })

  it.each([
    ['商談中', 'deal-001', 'Acme CRM rollout'],
    ['失注', 'deal-003', 'Blue Ridge renewal'],
  ])('%sの案件には作成ボタンを出さない', async (_label, dealId, title) => {
    renderRoute(`/deals/${dealId}`)

    expect(await screen.findByRole('heading', { name: title })).toBeTruthy()
    expect(screen.queryByRole('button', { name: buttonName })).toBeNull()
  })

  it('作成に失敗したら案件の画面に留まり、入力を残してエラーを出す', async () => {
    server.use(http.post('*/api/invoices', () => HttpResponse.json({ message: 'failure' }, { status: 500 })))
    const router = renderRoute('/deals/deal-002')

    const dialog = await openDraftForm()
    fillAndSave(dialog)

    expect(await screen.findByText(errorMessage)).toBeTruthy()
    expect((within(dialog).getByLabelText('請求書番号') as HTMLInputElement).value).toBe('INV-DEAL')
    expect(router.state.location.pathname).toBe('/deals/deal-002')
  })

  it('閉じるアニメーションの途中で開き直しても、前の入力を残さない', async () => {
    renderRoute('/deals/deal-002')

    const dialog = await openDraftForm()
    fireEvent.change(within(dialog).getByLabelText('請求書番号'), { target: { value: 'INV-OLD' } })
    fireEvent.click(dialog.querySelector('header button') as HTMLButtonElement)
    expect(screen.queryByDisplayValue('INV-OLD')).toBeTruthy()
    const reopened = await openDraftForm()

    expect((within(reopened).getByLabelText('請求書番号') as HTMLInputElement).value).toBe('')
  })

  it('保存中に閉じたフォームの結果では画面を移らない', async () => {
    const { release, started } = holdCreateResponse()
    const router = renderRoute('/deals/deal-002')

    const dialog = await openDraftForm()
    fillAndSave(dialog)
    await started
    fireEvent.click(dialog.querySelector('header button') as HTMLButtonElement)
    release()
    await waitForSaved()

    expect(router.state.location.pathname).toBe('/deals/deal-002')
  })

  it('保存中に別の画面へ移ったら、届いた結果で請求書へ引き戻さない', async () => {
    const { release, started } = holdCreateResponse()
    const router = renderRoute('/deals/deal-002')

    const dialog = await openDraftForm()
    fillAndSave(dialog)
    await started
    await router.navigate({ to: '/deals/$dealId', params: { dealId: 'deal-006' } })
    expect(await screen.findByRole('heading', { name: 'Greenfield support upgrade' })).toBeTruthy()
    release()
    await waitForSaved()

    expect(router.state.location.pathname).toBe('/deals/deal-006')
  })
})

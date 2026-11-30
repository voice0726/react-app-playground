import { TestOrganization } from '@/test/organization'
import { MantineProvider } from '@mantine/core'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { delay, HttpResponse, http } from 'msw'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { useTasks } from '@/features/tasks/api/queries'
import { useKanbanStore } from '@/features/tasks/stores/kanban.store'
import { KanbanBoard } from '@/features/tasks/components/KanbanBoard'
import type { Task, TaskStatus } from '@/features/tasks/types'
import { server } from '@/mocks/server'

const tasks: Task[] = [
  { id: 'task-a', title: 'Task A', description: 'First task', status: 'TODO', createdAt: '2026-01-01' },
  { id: 'task-b', title: 'Task B', description: 'Second task', status: 'TODO', createdAt: '2026-01-02' },
]

function renderBoard(board = <KanbanBoard />) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={queryClient}><TestOrganization>
      <MantineProvider>
        {board}
      </MantineProvider>
    </TestOrganization></QueryClientProvider>,
  )
  return { ...view, queryClient }
}

// tasks route と同じく、一覧の query data をボードへ写す
function SyncedBoard() {
  const tasksQuery = useTasks()
  const setTasks = useKanbanStore((state) => state.setTasks)
  useEffect(() => {
    if (tasksQuery.data !== undefined) setTasks(tasksQuery.data)
  }, [setTasks, tasksQuery.data])
  return tasksQuery.data === undefined ? null : <KanbanBoard />
}

// 別画面を経由してタスク画面へ戻ると、ボードは作り直される
function RemountableBoard() {
  const [mount, setMount] = useState(0)
  return (
    <>
      <button type="button" onClick={() => setMount((value) => value + 1)}>remount</button>
      <SyncedBoard key={mount} />
    </>
  )
}

function serverTasks(initial: Task[]) {
  const current = structuredClone(initial)
  return {
    get: () => current,
    set: (id: string, status: TaskStatus) => {
      const task = current.find((item) => item.id === id)
      if (task !== undefined) task.status = status
    },
  }
}

function boardStatus(id: string) {
  return useKanbanStore.getState().tasks.find((task) => task.id === id)?.status
}

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: () => undefined })

async function chooseStatus(taskTitle: string, status: TaskStatus) {
  const select = screen.getByRole('combobox', { name: `${taskTitle} を移動` })
  fireEvent.change(select, { target: { value: status } })
}

beforeEach(() => useKanbanStore.setState({ tasks, activeTaskId: null, pendingMove: null }))
afterEach(() => {
  cleanup()
  server.resetHandlers()
  onlineManager.setOnline(true)
})

describe('KanbanBoard', () => {
  it('blocks another task move while the first save is pending', async () => {
    let patchStarted = false
    let patchCompleted = false
    server.use(
      http.patch('*/api/tasks/:id', async ({ params }) => {
        patchStarted = true
        await delay(100)
        patchCompleted = true
        return HttpResponse.json({ ...tasks[0], id: String(params.id), status: 'IN_PROGRESS' })
      }),
    )
    renderBoard()

    await chooseStatus('Task A', 'IN_PROGRESS')
    await waitFor(() => expect(patchStarted).toBe(true))
    expect(screen.getByRole('combobox', { name: 'Task B を移動' }).hasAttribute('disabled')).toBe(true)
    expect(useKanbanStore.getState().tasks.find((task) => task.id === 'task-a')?.status).toBe('IN_PROGRESS')

    await waitFor(() => expect(patchCompleted).toBe(true))
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Task B を移動' }).hasAttribute('disabled')).toBe(false))
  })

  it('restores only the failed move and accepts a later successful move', async () => {
    let requestCount = 0
    server.use(
      http.patch('*/api/tasks/:id', ({ params, request }) => {
        requestCount += 1
        if (requestCount === 1) return new HttpResponse(null, { status: 500 })
        return request.json().then((body) =>
          HttpResponse.json({ ...tasks[0], id: String(params.id), status: (body as { status: Task['status'] }).status }),
        )
      }),
    )
    renderBoard()

    await chooseStatus('Task A', 'IN_PROGRESS')
    expect((await screen.findByRole('alert')).textContent).toContain('タスクの状態を保存できませんでした')
    expect(useKanbanStore.getState().tasks.map((task) => task.status)).toEqual(['TODO', 'TODO'])

    await chooseStatus('Task A', 'DONE')
    await waitFor(() => expect(useKanbanStore.getState().tasks[0]?.status).toBe('DONE'))
    expect(requestCount).toBe(2)
  })

  it('rolls a failed move back to the list refetched during the save, not the column seen before it', async () => {
    const backend = serverTasks(tasks)
    let patchStarted = false
    server.use(
      http.get('*/api/tasks', () => HttpResponse.json(backend.get())),
      http.patch('*/api/tasks/:id', async () => {
        patchStarted = true
        await delay(100)
        return new HttpResponse(null, { status: 500 })
      }),
    )
    const { queryClient } = renderBoard(<SyncedBoard />)
    await screen.findByRole('combobox', { name: 'Task A を移動' })

    // 画面が TODO を表示している間に、サーバー側では DONE になっている
    backend.set('task-a', 'DONE')
    await chooseStatus('Task A', 'IN_PROGRESS')
    await waitFor(() => expect(patchStarted).toBe(true))
    await queryClient.refetchQueries({ queryKey: ['tasks'] })

    expect((await screen.findByRole('alert')).textContent).toContain('タスクの状態を保存できませんでした')
    await waitFor(() => expect(boardStatus('task-a')).toBe('DONE'))
    expect(screen.getByRole('combobox', { name: 'Task A を移動' }).hasAttribute('disabled')).toBe(false)
  })

  it('shows the saved column when the server applied the move but the response failed', async () => {
    const backend = serverTasks(tasks)
    server.use(
      http.get('*/api/tasks', () => HttpResponse.json(backend.get())),
      http.patch('*/api/tasks/:id', async ({ params, request }) => {
        const body = await request.json() as { status: TaskStatus }
        backend.set(String(params.id), body.status)
        return new HttpResponse(null, { status: 504 })
      }),
    )
    renderBoard(<SyncedBoard />)
    await screen.findByRole('combobox', { name: 'Task A を移動' })

    await chooseStatus('Task A', 'IN_PROGRESS')

    expect((await screen.findByRole('alert')).textContent).toContain('サーバーの最新の状態を表示しています')
    await waitFor(() => expect(boardStatus('task-a')).toBe('IN_PROGRESS'))
    expect(backend.get().find((task) => task.id === 'task-a')?.status).toBe('IN_PROGRESS')
  })

  it('asks for a reload instead of claiming the latest state when the refetch after a failed save also fails', async () => {
    const backend = serverTasks(tasks)
    let listFails = false
    server.use(
      http.get('*/api/tasks', () => (listFails ? new HttpResponse(null, { status: 500 }) : HttpResponse.json(backend.get()))),
      http.patch('*/api/tasks/:id', async ({ params, request }) => {
        const body = await request.json() as { status: TaskStatus }
        backend.set(String(params.id), body.status)
        listFails = true
        return new HttpResponse(null, { status: 504 })
      }),
    )
    renderBoard(<SyncedBoard />)
    await screen.findByRole('combobox', { name: 'Task A を移動' })

    await chooseStatus('Task A', 'IN_PROGRESS')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('最新の状態を取得できなかった')
    expect(alert.textContent).toContain('ページを再読み込みしてください')
    expect(alert.textContent).not.toContain('最新の状態を表示しています')
    expect(boardStatus('task-a')).toBe('TODO')
  })

  it('keeps moves exclusive across a remount and rolls back only the failed task', async () => {
    const backend = serverTasks([tasks[0]!, { ...tasks[1]!, status: 'IN_PROGRESS' }])
    let patchCount = 0
    let failPatch!: () => void
    const patchGate = new Promise<void>((resolve) => {
      failPatch = resolve
    })
    server.use(
      http.get('*/api/tasks', () => HttpResponse.json(backend.get())),
      http.patch('*/api/tasks/:id', async () => {
        patchCount += 1
        await patchGate
        return new HttpResponse(null, { status: 500 })
      }),
    )
    renderBoard(<RemountableBoard />)
    await screen.findByRole('combobox', { name: 'Task A を移動' })

    await chooseStatus('Task A', 'DONE')
    await waitFor(() => expect(patchCount).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: 'remount' }))
    await screen.findByRole('combobox', { name: 'Task B を移動' })

    expect(screen.getByRole('combobox', { name: 'Task B を移動' }).hasAttribute('disabled')).toBe(true)
    await chooseStatus('Task B', 'DONE')
    expect(boardStatus('task-b')).toBe('IN_PROGRESS')

    failPatch()
    await waitFor(() => expect(boardStatus('task-a')).toBe('TODO'))
    expect(boardStatus('task-b')).toBe('IN_PROGRESS')
    expect(patchCount).toBe(1)
  })

  it('shows the list refetched during a successful save instead of the move target', async () => {
    const backend = serverTasks(tasks)
    let patchStarted = false
    let respond!: () => void
    const patchGate = new Promise<void>((resolve) => {
      respond = resolve
    })
    server.use(
      http.get('*/api/tasks', () => HttpResponse.json(backend.get())),
      http.patch('*/api/tasks/:id', async ({ params, request }) => {
        const body = await request.json() as { status: TaskStatus }
        backend.set(String(params.id), body.status)
        patchStarted = true
        await patchGate
        return HttpResponse.json({ ...tasks[0], id: String(params.id), status: body.status })
      }),
    )
    const { queryClient } = renderBoard(<SyncedBoard />)
    await screen.findByRole('combobox', { name: 'Task A を移動' })

    await chooseStatus('Task A', 'DONE')
    await waitFor(() => expect(patchStarted).toBe(true))
    // 応答を待つ間に別の利用者が進行中へ変え、その一覧を取り直す
    backend.set('task-a', 'IN_PROGRESS')
    // 一覧の反映（useEffect の setTasks）まで済ませてから応答を返す
    await act(() => queryClient.refetchQueries({ queryKey: ['tasks'] }))
    expect(boardStatus('task-a')).toBe('DONE')

    respond()
    await waitFor(() => expect(boardStatus('task-a')).toBe('IN_PROGRESS'))
    expect(useKanbanStore.getState().pendingMove).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps a saved move while the refetch after the save is paused offline', async () => {
    const backend = serverTasks(tasks)
    let patchStarted = false
    let respond!: () => void
    const patchGate = new Promise<void>((resolve) => {
      respond = resolve
    })
    server.use(
      http.get('*/api/tasks', () => HttpResponse.json(backend.get())),
      http.patch('*/api/tasks/:id', async ({ params, request }) => {
        const body = await request.json() as { status: TaskStatus }
        backend.set(String(params.id), body.status)
        patchStarted = true
        await patchGate
        return HttpResponse.json({ ...tasks[0], id: String(params.id), status: body.status })
      }),
    )
    const { queryClient } = renderBoard(<SyncedBoard />)
    await screen.findByRole('combobox', { name: 'Task A を移動' })

    await chooseStatus('Task A', 'DONE')
    await waitFor(() => expect(patchStarted).toBe(true))
    onlineManager.setOnline(false)
    respond()
    await waitFor(() => expect(useKanbanStore.getState().pendingMove).toBeNull())
    expect(queryClient.getQueryCache().findAll({ queryKey: ['tasks'] }).map((query) => query.state.fetchStatus)).toContain('paused')
    expect(boardStatus('task-a')).toBe('DONE')

    onlineManager.setOnline(true)
    await waitFor(() => expect(queryClient.isFetching()).toBe(0))
    expect(boardStatus('task-a')).toBe('DONE')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('saves a status selected through the keyboard-accessible native control', async () => {
    server.use(
      http.patch('*/api/tasks/:id', ({ params }) =>
        HttpResponse.json({ ...tasks[0], id: String(params.id), status: 'DONE' }),
      ),
    )
    renderBoard()

    const select = screen.getByRole('combobox', { name: 'Task A を移動' })
    select.focus()
    fireEvent.keyDown(select, { key: 'ArrowDown' })
    fireEvent.change(select, { target: { value: 'DONE' } })

    await waitFor(() => expect(useKanbanStore.getState().tasks[0]?.status).toBe('DONE'))
  })

  it('shows a create error, keeps entered values, and allows retry', async () => {
    let requestCount = 0
    server.use(
      http.post('*/api/tasks', async ({ request }) => {
        requestCount += 1
        const body = await request.json() as { title: string; description: string; status: Task['status'] }
        if (requestCount === 1) return new HttpResponse(null, { status: 500 })
        return HttpResponse.json({ ...body, id: 'task-created', createdAt: '2026-01-03' }, { status: 201 })
      }),
    )
    renderBoard()
    fireEvent.click(screen.getByRole('button', { name: '未着手にタスクを追加' }))
    await screen.findByText('新規タスク(未着手)')
    fireEvent.change(screen.getByLabelText('タイトル'), { target: { value: 'Keep this title' } })
    fireEvent.change(screen.getByLabelText('説明'), { target: { value: 'Retry this task' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    expect((await screen.findByRole('alert')).textContent).toContain('タスクを保存できませんでした')
    expect((screen.getByLabelText('タイトル') as HTMLInputElement).value).toBe('Keep this title')
    expect((screen.getByLabelText('説明') as HTMLTextAreaElement).value).toBe('Retry this task')

    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(requestCount).toBe(2)
  })

  it('clears a create error when closing and reopening the form', async () => {
    let requestCount = 0
    server.use(
      http.post('*/api/tasks', async ({ request }) => {
        requestCount += 1
        const body = await request.json() as { title: string; description: string; status: Task['status'] }
        if (requestCount === 1) return new HttpResponse(null, { status: 500 })
        return HttpResponse.json({ ...body, id: 'task-retried', createdAt: '2026-01-03' }, { status: 201 })
      }),
    )
    renderBoard()

    fireEvent.click(screen.getByRole('button', { name: '未着手にタスクを追加' }))
    await screen.findByText('新規タスク(未着手)')
    fireEvent.change(screen.getByLabelText('タイトル'), { target: { value: 'First attempt' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await screen.findByRole('alert')

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: '未着手にタスクを追加' }))
    await screen.findByText('新規タスク(未着手)')
    expect(screen.queryByRole('alert')).toBeNull()
    expect((screen.getByLabelText('タイトル') as HTMLInputElement).value).toBe('')

    fireEvent.change(screen.getByLabelText('タイトル'), { target: { value: 'Retry attempt' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(requestCount).toBe(2)
  })

  it('keeps a reopened form open when an earlier save completes', async () => {
    let requestCount = 0
    let firstSaveStarted = false
    let firstSaveCompleted = false
    server.use(
      http.post('*/api/tasks', async ({ request }) => {
        requestCount += 1
        const body = await request.json() as { title: string; description: string; status: Task['status'] }
        if (requestCount === 1) {
          firstSaveStarted = true
          await delay(250)
          firstSaveCompleted = true
        }
        return HttpResponse.json({ ...body, id: `task-${requestCount}`, createdAt: '2026-01-03' }, { status: 201 })
      }),
    )
    renderBoard()

    fireEvent.click(screen.getByRole('button', { name: '未着手にタスクを追加' }))
    await screen.findByText('新規タスク(未着手)')
    fireEvent.change(screen.getByLabelText('タイトル'), { target: { value: 'Earlier save' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(firstSaveStarted).toBe(true))

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: '未着手にタスクを追加' }))
    await screen.findByText('新規タスク(未着手)')
    fireEvent.change(screen.getByLabelText('タイトル'), { target: { value: 'New form' } })
    await waitFor(() => expect(firstSaveCompleted).toBe(true))

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect((screen.getByLabelText('タイトル') as HTMLInputElement).value).toBe('New form')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(requestCount).toBe(2)
  })
})

import { useOrganization } from '@/lib/organization'
import { Alert, Modal, SimpleGrid, Stack } from '@mantine/core'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  type DragEndEvent,
  type DragStartEvent,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'

import { useCreateTask, useUpdateTaskStatus } from '@/features/tasks/api/mutations'
import { taskKeys } from '@/features/tasks/api/queries'
import { KanbanColumn } from '@/features/tasks/components/KanbanColumn'
import { TaskCard } from '@/features/tasks/components/TaskCard'
import { TaskForm } from '@/features/tasks/components/TaskForm'
import type { TaskFormValues } from '@/features/tasks/schemas/task.schema'
import { useKanbanStore } from '@/features/tasks/stores/kanban.store'
import { isTaskStatus, taskStatuses, type Task, type TaskStatus } from '@/features/tasks/types'

const columnLabels: Record<TaskStatus, string> = {
  TODO: '未着手',
  IN_PROGRESS: '進行中',
  DONE: '完了',
}

function groupTasks(tasks: Task[]): Record<TaskStatus, Task[]> {
  return {
    TODO: tasks.filter((task) => task.status === 'TODO'),
    IN_PROGRESS: tasks.filter((task) => task.status === 'IN_PROGRESS'),
    DONE: tasks.filter((task) => task.status === 'DONE'),
  }
}

function getTaskStatus(tasks: Task[], id: UniqueIdentifier): TaskStatus | null {
  const droppableId = String(id)

  if (isTaskStatus(droppableId)) {
    return droppableId
  }

  return tasks.find((task) => task.id === droppableId)?.status ?? null
}

export function KanbanBoard() {
  const { canEdit, organization } = useOrganization()
  const queryClient = useQueryClient()
  const tasks = useKanbanStore((state) => state.tasks)
  const activeTaskId = useKanbanStore((state) => state.activeTaskId)
  const setActiveTaskId = useKanbanStore((state) => state.setActiveTaskId)
  const startMove = useKanbanStore((state) => state.startMove)
  const finishMove = useKanbanStore((state) => state.finishMove)
  const isMovePending = useKanbanStore((state) => state.pendingMove !== null)
  const createTask = useCreateTask()
  const updateTaskStatus = useUpdateTaskStatus()
  const [newTaskStatus, setNewTaskStatus] = useState<TaskStatus | null>(null)
  const [failureRefetched, setFailureRefetched] = useState(true)
  const createSession = useRef(0)
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 6,
      },
    }),
  )
  const tasksByStatus = useMemo(() => groupTasks(tasks), [tasks])
  const taskInitialValues = useMemo<TaskFormValues>(
    () => ({ title: '', description: '', status: newTaskStatus ?? 'TODO' }),
    [newTaskStatus],
  )
  const activeTask = activeTaskId === null ? undefined : tasks.find((task) => task.id === activeTaskId)

  const handleDragStart = (event: DragStartEvent) => {
    setActiveTaskId(String(event.active.id))
  }

  const handleOpenCreate = (status: TaskStatus) => {
    createSession.current += 1
    createTask.reset()
    setNewTaskStatus(status)
  }

  const handleCloseCreate = () => {
    createSession.current += 1
    createTask.reset()
    setNewTaskStatus(null)
  }

  const handleStatusChange = async (taskId: string, nextStatus: TaskStatus) => {
    const task = useKanbanStore.getState().tasks.find((item) => item.id === taskId)

    if (!canEdit || task === undefined || task.status === nextStatus || !startMove(taskId, nextStatus)) {
      return
    }

    let saved = false
    try {
      await updateTaskStatus.mutateAsync({ id: taskId, status: nextStatus })
      saved = true
    } catch {
      // 失敗は finally で取り直した一覧の列へ戻す
    } finally {
      // 保存中に重ねていた列の下に、取り直した一覧の列がある。移動前に控えた列は再取得より古いことがある
      const listQuery = queryClient.getQueryState<Task[]>(taskKeys.list(organization.id))
      const latest = listQuery?.data?.find((item) => item.id === taskId)?.status
      // 失敗・オフラインでの保留・非表示中で取り直せていないとき、query data は保存前の一覧のまま無効化が残る
      const refetched = listQuery?.isInvalidated === false
      const fallback = saved ? nextStatus : task.status
      if (!saved) setFailureRefetched(refetched)
      finishMove(taskId, latest === undefined || (saved && !refetched) ? fallback : latest)
    }
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const taskId = String(event.active.id)
    const nextStatus = event.over === null ? null : getTaskStatus(tasks, event.over.id)

    setActiveTaskId(null)

    if (nextStatus !== null) {
      void handleStatusChange(taskId, nextStatus)
    }
  }

  const handleCreate = async (values: TaskFormValues) => {
    const session = createSession.current
    try {
      await createTask.mutateAsync(values)
      if (session === createSession.current) {
        handleCloseCreate()
      }
    } catch {
      return
    }
  }

  return (
    <Stack gap="md">
      {updateTaskStatus.isError ? (
        <Alert color="red" variant="light" role="alert">
          {failureRefetched
            ? 'タスクの状態を保存できませんでした。サーバーの最新の状態を表示しています。'
            : 'タスクの状態を保存できませんでした。サーバーの最新の状態を取得できなかったため、表示が実際と異なる場合があります。ページを再読み込みしてください。'}
        </Alert>
      ) : null}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <SimpleGrid cols={{ base: 1, md: 3 }} spacing="md">
          {taskStatuses.map((status) => (
            <KanbanColumn
              key={status}
              title={columnLabels[status]}
              status={status}
              tasks={tasksByStatus[status]}
              isStatusChangePending={isMovePending}
              onStatusChange={(taskId, nextStatus) => void handleStatusChange(taskId, nextStatus)}
              onAddTask={handleOpenCreate}
            />
          ))}
        </SimpleGrid>
        <DragOverlay>{activeTask === undefined ? null : <TaskCard task={activeTask} isDragOverlay />}</DragOverlay>
      </DndContext>

      <Modal
        opened={canEdit && newTaskStatus !== null}
        onClose={handleCloseCreate}
        title={newTaskStatus === null ? '新規タスク' : `新規タスク(${columnLabels[newTaskStatus]})`}
      >
        <TaskForm
          initialValues={taskInitialValues}
          isSubmitting={createTask.isPending}
          error={createTask.isError ? 'タスクを保存できませんでした。入力内容を確認して再試行してください。' : undefined}
          onSubmit={handleCreate}
        />
      </Modal>
    </Stack>
  )
}

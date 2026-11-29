import { beforeEach, describe, expect, it } from 'vitest'

import type { Task } from '@/features/tasks/types'

import { useKanbanStore } from './kanban.store'

const taskA: Task = {
  id: 'task-a',
  title: 'Task A',
  description: '',
  status: 'TODO',
  createdAt: '2026-01-01T00:00:00.000Z',
}
const taskB: Task = {
  id: 'task-b',
  title: 'Task B',
  description: '',
  status: 'DONE',
  createdAt: '2026-01-01T00:00:00.000Z',
}
const tasks: Task[] = [taskA, taskB]

describe('kanban store', () => {
  beforeEach(() => {
    useKanbanStore.setState({
      tasks: [],
      activeTaskId: null,
      pendingMove: null,
    })
  })

  it('keeps a move being saved when an older list is applied', () => {
    useKanbanStore.getState().setTasks(tasks)
    useKanbanStore.getState().startMove('task-a', 'IN_PROGRESS')
    useKanbanStore.getState().setTasks([{ ...taskA, title: 'Renamed' }, { ...taskB, status: 'TODO' }])

    expect(useKanbanStore.getState().tasks.map((task) => [task.title, task.status])).toEqual([
      ['Renamed', 'IN_PROGRESS'],
      ['Task B', 'TODO'],
    ])
  })

  it('applies lists as they are once the move has finished', () => {
    useKanbanStore.getState().setTasks(tasks)
    useKanbanStore.getState().startMove('task-a', 'IN_PROGRESS')
    useKanbanStore.getState().finishMove()
    useKanbanStore.getState().setTasks(tasks)

    expect(useKanbanStore.getState().tasks).toEqual(tasks)
  })

  it('rolls only the moved task back to the given status when the move fails', () => {
    useKanbanStore.getState().setTasks(tasks)
    useKanbanStore.getState().startMove('task-a', 'IN_PROGRESS')
    useKanbanStore.getState().finishMove('DONE')

    expect(useKanbanStore.getState().tasks.map((task) => task.status)).toEqual(['DONE', 'DONE'])
    expect(useKanbanStore.getState().pendingMove).toBeNull()
  })

  it('tracks the active task id', () => {
    useKanbanStore.getState().setActiveTaskId('task-a')

    expect(useKanbanStore.getState().activeTaskId).toBe('task-a')
  })

  it('moves a task with an optimistic status update', () => {
    useKanbanStore.getState().setTasks(tasks)
    useKanbanStore.getState().moveTask('task-a', 'IN_PROGRESS')

    expect(useKanbanStore.getState().tasks).toEqual([
      {
        ...taskA,
        status: 'IN_PROGRESS',
      },
      taskB,
    ])
  })
})

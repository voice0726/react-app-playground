import { create } from 'zustand'

import type { Task, TaskStatus } from '@/features/tasks/types'

type PendingMove = {
  taskId: string
  status: TaskStatus
}

type KanbanStore = {
  tasks: Task[]
  activeTaskId: string | null
  pendingMove: PendingMove | null
  setTasks: (tasks: Task[]) => void
  setActiveTaskId: (id: string | null) => void
  moveTask: (taskId: string, newStatus: TaskStatus) => void
  startMove: (taskId: string, newStatus: TaskStatus) => boolean
  finishMove: (taskId: string, settledStatus: TaskStatus) => void
}

function withStatus(tasks: Task[], taskId: string, status: TaskStatus): Task[] {
  return tasks.map((task) => (task.id === taskId ? { ...task, status } : task))
}

export const useKanbanStore = create<KanbanStore>()((set, get) => ({
  tasks: [],
  activeTaskId: null,
  pendingMove: null,
  // 一覧の反映は保存の終わりより遅れて届くことがあるので、保存中の移動を上に重ねる
  setTasks: (tasks) =>
    set((state) => ({
      tasks: state.pendingMove === null ? tasks : withStatus(tasks, state.pendingMove.taskId, state.pendingMove.status),
    })),
  setActiveTaskId: (id) => set({ activeTaskId: id }),
  moveTask: (taskId, newStatus) => set((state) => ({ tasks: withStatus(state.tasks, taskId, newStatus) })),
  // ボードの再マウントをまたいでも保存を 1 本に保つため、排他は store に置く
  startMove: (taskId, newStatus) => {
    if (get().pendingMove !== null) return false
    set((state) => ({
      pendingMove: { taskId, status: newStatus },
      tasks: withStatus(state.tasks, taskId, newStatus),
    }))
    return true
  },
  finishMove: (taskId, settledStatus) =>
    set((state) => ({
      pendingMove: state.pendingMove?.taskId === taskId ? null : state.pendingMove,
      tasks: withStatus(state.tasks, taskId, settledStatus),
    })),
}))

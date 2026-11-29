// タスクボードの状態移動の保存（apps/web/src/features/tasks）のモデル。
//
// 対応するコード
//   board     : stores/kanban.store.ts の tasks（moveTask / setTasks）
//   cache     : api/queries.ts の useTasks が持つ query data
//   loadError : useTasks の isError。routes/_authenticated/tasks/route.tsx が
//               「タスクを読み込めませんでした。」を出す
//   lock      : components/KanbanBoard.tsx の statusChangeLock.current
//   saves     : KanbanBoard.tsx handleStatusChange が発行した PATCH（api/mutations.ts useUpdateTaskStatus）
//   fetch     : tasks 一覧の GET。TanStack Query は 1 query につき 1 本だけ取得を走らせる
//   server    : バックエンドが保存している状態
//
// setTasks は route.tsx の useEffect が query data の参照が変わったときだけ呼ぶ。
// TanStack Query は内容の同じデータで参照を置き換えない（structural sharing）。
// そのため、取得結果が cache と同じなら board は変わらない。
module kanbanMove {
  // true: サーバーが保存した後に、クライアントへ失敗として届く応答を許す
  const LOST_RESPONSE: bool
  // true: 一覧の取得が retry 後も失敗することを許す
  const FETCH_FAILURES: bool

  type Board = str -> str
  type Save = { task: str, to: str, from: str, phase: str }
  type Fetch = { state: str, snap: Board }

  // t1 はシードの task-001（未着手）、t2 は task-002（進行中）に当たる
  pure val TASKS = Set("t1", "t2")
  pure val STATUSES = Set("TODO", "IN_PROGRESS", "DONE")
  pure val INIT: Board = Map("t1" -> "TODO", "t2" -> "IN_PROGRESS")
  // snap は state が "read" のときだけ意味を持つ
  pure val IDLE: Fetch = { state: "idle", snap: INIT }

  var server: Board
  var cache: Board
  var loadError: bool
  var board: Board
  var lock: bool
  var saves: Set[Save]
  var fetch: Fetch

  // onSettled の invalidateQueries を待っている保存。refetching は成功、rollingBack は失敗の応答を受けた後
  pure def waitingRefetch(s: Save): bool = s.phase == "refetching" or s.phase == "rollingBack"
  // invalidateQueries の refetch が終わるか取り消されると mutateAsync が settle し、finally が lock を外す
  pure def settled(ss: Set[Save]): Set[Save] = ss.filter(s => not(waitingRefetch(s)))
  def releaseIfSettled(ss: Set[Save]): bool = if (ss.exists(s => waitingRefetch(s))) false else lock
  // catch の巻き戻し: query data にあるそのタスクの列へ戻す
  pure def rollBack(b: Board, c: Board, ss: Set[Save]): Board =
    ss.fold(b, (acc, s) => if (s.phase == "rollingBack") acc.set(s.task, c.get(s.task)) else acc)

  action init = all {
    server' = INIT, cache' = INIT, board' = INIT,
    loadError' = false, lock' = false, saves' = Set(), fetch' = IDLE,
  }

  // KanbanBoard.tsx handleStatusChange: 選択欄の onChange とドラッグの onDragEnd の両方がここに来る
  action move(t: str, target: str): bool = all {
    not(lock),                     // statusChangeLock.current の確認
    board.get(t) != target,      // task.status === nextStatus なら何もしない
    lock' = true,
    board' = board.set(t, target), // moveTask による楽観的更新
    saves' = saves.union(Set({ task: t, to: target, from: board.get(t), phase: "sent" })),
    server' = server, cache' = cache, loadError' = loadError, fetch' = fetch,
  }

  action serverApply(s: Save): bool = all {
    s.phase == "sent",
    server' = server.set(s.task, s.to),
    saves' = saves.exclude(Set(s)).union(Set({ ...s, phase: "applied" })),
    cache' = cache, loadError' = loadError, board' = board, lock' = lock, fetch' = fetch,
  }

  action serverReject(s: Save): bool = all {
    s.phase == "sent",
    saves' = saves.exclude(Set(s)).union(Set({ ...s, phase: "rejected" })),
    server' = server, cache' = cache, loadError' = loadError, board' = board, lock' = lock, fetch' = fetch,
  }

  // useUpdateTaskStatus の onSettled（成功時）: invalidateQueries は実行中の取得を取り消して取り直す。
  // 取り消された取得を待っていた別の保存は、その時点で settle する
  action responseOk(s: Save): bool = all {
    s.phase == "applied",
    saves' = settled(saves.exclude(Set(s))).union(Set({ ...s, phase: "refetching" })),
    fetch' = { state: "sent", snap: fetch.snap },
    server' = server, cache' = cache, loadError' = loadError, board' = board, lock' = lock,
  }

  // useUpdateTaskStatus の onSettled（失敗時）: 成功時と同じく取り直す。mutateAsync の reject は
  // この取得の終わりを待つので、catch の巻き戻しは fetchResolve / fetchFail の一歩で起きる
  action responseError(s: Save): bool = all {
    s.phase == "rejected" or (LOST_RESPONSE and s.phase == "applied"),
    saves' = settled(saves.exclude(Set(s))).union(Set({ ...s, phase: "rollingBack" })),
    fetch' = { state: "sent", snap: fetch.snap },
    server' = server, cache' = cache, loadError' = loadError, board' = board, lock' = lock,
  }

  // フォーカス・再マウント時の refetch。実行中の取得があればそれを共有する（cancelRefetch: false）
  action backgroundFetch: bool = all {
    fetch.state == "idle",
    fetch' = { state: "sent", snap: fetch.snap },
    server' = server, cache' = cache, loadError' = loadError, board' = board, lock' = lock, saves' = saves,
  }

  action fetchRead: bool = all {
    fetch.state == "sent",
    fetch' = { state: "read", snap: server },
    server' = server, cache' = cache, loadError' = loadError, board' = board, lock' = lock, saves' = saves,
  }

  // useEffect -> setTasks(data)。catch の巻き戻しも新しい query data を読むので、両者の順序によらず同じ結果になる
  action fetchResolve: bool = all {
    fetch.state == "read",
    cache' = fetch.snap,
    board' = rollBack(if (fetch.snap != cache) fetch.snap else board, fetch.snap, saves),
    loadError' = false,
    fetch' = IDLE,
    saves' = settled(saves),
    lock' = releaseIfSettled(saves),
    server' = server,
  }

  // retry: 1 の後も失敗。data は残り isError が立つ。invalidateQueries は失敗を握りつぶして resolve する
  action fetchFail: bool = all {
    FETCH_FAILURES,
    fetch.state == "sent" or fetch.state == "read",
    loadError' = true,
    fetch' = IDLE,
    saves' = settled(saves),
    lock' = releaseIfSettled(saves),
    board' = rollBack(board, cache, saves),
    server' = server, cache' = cache,
  }

  action step = any {
    nondet t = TASKS.oneOf()
    nondet target = STATUSES.oneOf()
    move(t, target),
    all {
      saves.size() > 0,
      nondet s = saves.oneOf()
      any { serverApply(s), serverReject(s), responseOk(s), responseError(s) },
    },
    backgroundFetch, fetchRead, fetchResolve, fetchFail,
  }

  // 保存中は次の移動を受け付けない: 同時に走る PATCH は 1 本まで
  val atMostOneSave = saves.size() <= 1
  // 保存も取得も終わり読み込みエラーも出ていないとき、ボードはサーバーの状態と一致する
  val quiescentBoardMatchesServer =
    (saves == Set() and fetch.state == "idle" and not(loadError)) implies board == server
  // lock が外れた直後も同じ。失敗時の「元の状態に戻しました」が事実であることを含む
  val unlockedBoardMatchesServer =
    (not(lock) and fetch.state == "idle" and not(loadError)) implies board == server
}

// 検査の構成。どの構成でどの性質を検査し、何を期待するかは check.sh の expectations にある
module reliable { import kanbanMove(LOST_RESPONSE = false, FETCH_FAILURES = false).* }
module lockCheck { import kanbanMove(LOST_RESPONSE = true, FETCH_FAILURES = true).* }
module fetchFailures { import kanbanMove(LOST_RESPONSE = false, FETCH_FAILURES = true).* }
module lostResponse { import kanbanMove(LOST_RESPONSE = true, FETCH_FAILURES = false).* }

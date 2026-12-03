// 組織の切り替え（apps/web/src/components/OrganizationWorkspace.tsx の activateOrganization）のモデル。
//
// 組織は A と B の 2 つ。状態はすべて 1 つの record `s` に置く。
//
// 対応するコード
//   selected / switching : OrganizationWorkspace の selectedId / switching（useState の最新値）
//   rSel / rSwitching    : 最後に描画された selectedId / switching。React の描画が遅れる分だけ最新値とずれる
//   routerPage / page    : router の遷移先 / 最後に描画された画面（"dashboard" か "tasks"）
//   route                : 描画中の TasksRoute（routes/_authenticated/tasks/route.tsx）の組織。無ければ "none"
//   routeVer             : TasksRoute の useEffect が最後に setTasks に渡した query data の版
//   dash                 : 描画中のダッシュボードの組織。組織ごとの query の代表として扱う
//   tq / tf              : 組織ごとの tasks 一覧の query data の版（-1 は data 無し）/ 取得中か
//   oq / of              : 組織ごとのダッシュボードの query data の有無 / 取得中か
//   notify               : TasksRoute の observer の通知が未処理（notifyManager は setTimeout(0) で通知する）
//   store                : kanban.store.ts の tasks が、どの組織の一覧を持っているか（"none" は空）
//   pm                   : kanban.store.ts の pendingMove が、どの組織のタスクの移動か
//   mutOrg / mutPhase    : KanbanBoard の useUpdateTaskStatus の保存（"req" は応答待ち、"settle" は onSettled の再取得待ち）
//   mutCounted           : その保存が mutation cache にあり queryClient.isMutating() に数えられるか
//   modal / create       : 組織作成のモーダル / createOrganization の状態
//   staleRequest         : 選択中でない組織の X-Organization-ID 付き GET を送ったことがある
//
// 一歩の粒度: 利用者の操作・通信の完了・React の描画を、それぞれ 1 つの macrotask として別の一歩にする。
// microtask だけで続く処理（await cancelQueries、mutation の settle から finally まで）は 1 歩にまとめる。
// その間に利用者の操作は割り込めないためである。
module orgSwitch {
  // true: 組織作成の成功から activateOrganization を呼ぶ経路を含める
  const CREATE: bool
  // true: 選択欄の disabled と onChange の isMutating() === 0 の確認を外す（モデルの感度の確認用）
  const NO_GUARD: bool
  // true: activateOrganization の state の描画が、router の描画・observer の通知による描画・利用者の次の操作より先に走る。
  // react-dom 19.3.1 では次の理由で成り立つ（.claude/skills/verify-org-switch/SKILL.md の「描画順の根拠」）。
  //   - setSwitching・setSelectedId・setOpened はイベントの外で呼ばれ、DefaultLane（32）に入る
  //   - router の store と query の observer は useSyncExternalStore で購読される。その更新は SyncLane（2）になる
  //   - getHighestPriorityLanes は、保留中の SyncLane と DefaultLane を同じ描画にまとめる（lanes & 42）
  //   - router の startTransition の更新は transition lane なので、DefaultLane より後に描画される
  //   - 利用者の操作は、その描画までモーダルの overlay に遮られる。setOpened(false) も同じ描画で反映される
  // false は、他の描画が保留中の state を含まずに走る順序も許す。React の lane の扱いが変わったときに破れる性質を示す
  const RENDER_FIRST: bool

  pure val ORGS = Set("A", "B")
  pure def other(o: str): str = if (o == "A") "B" else "A"

  type S = {
    selected: str, switching: bool, phase: str,
    rSel: str, rSwitching: bool, routerPage: str, page: str,
    route: str, routeVer: int, dash: str,
    tq: str -> int, tf: str -> bool, notify: bool,
    oq: str -> bool, of: str -> bool,
    store: str, pm: str,
    mutOrg: str, mutPhase: str, mutCounted: bool, waitOrg: str,
    modal: bool, create: str, createCounted: bool,
    staleRequest: bool,
  }

  var s: S

  pure def startFetch(st: S, o: str): S =
    { ...st, tf: st.tf.set(o, true), staleRequest: st.staleRequest or o != st.selected }

  // 描画の確定。TasksRoute とダッシュボードの mount と、その描画の useEffect までを 1 歩で行う。
  // 同期 lane の描画では passive effect が commit の直後、描画結果の表示より前に走るためである。
  pure def remount(st: S, sel: str, sw: bool, pg: str): S = {
    val mounted = if (sw) "none" else sel
    val newRoute = if (mounted != "none" and pg == "tasks") mounted else "none"
    val newDash = if (mounted != "none" and pg == "dashboard") mounted else "none"
    val s1 = { ...st, rSel: sel, rSwitching: sw, page: pg, route: newRoute, dash: newDash }
    // OrganizationContext.Provider の key が組織ごとなので、組織が変われば TasksRoute は作り直される
    val s2 =
      if (newRoute == st.route) s1
      else if (newRoute == "none") { ...s1, routeVer: -1, notify: false }
      else if (st.tq.get(newRoute) >= 0)
        { ...s1, store: newRoute, routeVer: st.tq.get(newRoute), notify: false }
      else if (st.tf.get(newRoute)) { ...s1, routeVer: -1, notify: false }
      else { ...startFetch(s1, newRoute), routeVer: -1, notify: false }
    if (newDash != "none" and newDash != st.dash and not(s2.oq.get(newDash)) and not(s2.of.get(newDash)))
      { ...s2, of: s2.of.set(newDash, true), staleRequest: s2.staleRequest or newDash != s2.selected }
    else s2
  }

  // activateOrganization の await cancelQueries から await navigate の手前まで。
  // cancelQueries の完了は microtask だけで届くので、removeQueries 以降と同じ一歩に入れる
  pure def activateBody(st: S, target: str): S = {
    // cancelQueries（revert）。取得中だった TasksRoute の observer には通知が出る
    val wasFetching = st.route != "none" and st.tf.get(st.route)
    {
      ...st,
      tf: ORGS.mapBy(_ => false), of: ORGS.mapBy(_ => false),
      notify: st.notify or wasFetching,
      // removeQueries: organizations 以外の query を消す
      tq: ORGS.mapBy(_ => -1), oq: ORGS.mapBy(_ => false),
      // getMutationCache().clear(): 走っている mutation は止まらず、数えられなくなるだけ
      mutCounted: false, createCounted: false,
      // useKanbanStore.setState({ tasks: [], activeTaskId: null })。pendingMove は消さない
      store: "none",
      selected: target, phase: "navigating", routerPage: "dashboard",
    }
  }

  def guardOk(st: S): bool = NO_GUARD or (not(st.mutCounted) and not(st.createCounted))
  // RENDER_FIRST のとき、selectedId と switching の描画が済むまで、他の描画と利用者の操作を止める。
  // 止めた描画は、コードでは render と同じ描画に入る
  // await navigate が先に終わると setSwitching(true) と setSwitching(false) は 1 回の描画にまとまるので、
  // switching だけでなく selectedId の描画も待つ
  def renderedSwitchOk(st: S): bool = not(RENDER_FIRST) or (st.switching == st.rSwitching and st.selected == st.rSel)

  action init = s' = {
    selected: "A", switching: false, phase: "idle",
    rSel: "A", rSwitching: false, routerPage: "dashboard", page: "dashboard",
    route: "none", routeVer: -1, dash: "A",
    tq: ORGS.mapBy(_ => -1), tf: ORGS.mapBy(_ => false), notify: false,
    oq: ORGS.mapBy(_ => false), of: ORGS.mapBy(o => o == "A"),
    store: "none", pm: "none",
    mutOrg: "none", mutPhase: "none", mutCounted: false, waitOrg: "none",
    modal: false, create: "none", createCounted: false,
    staleRequest: false,
  }

  // ---- 利用者の操作 ----

  // AppNav のリンクでタスクとダッシュボードを行き来する。クリックは同期 lane で描画される
  action userNav(p: str): bool = all {
    not(s.rSwitching), not(s.modal), s.routerPage != p, renderedSwitchOk(s),
    s' = remount({ ...s, routerPage: p }, s.selected, s.switching, p),
  }

  // 組織の選択欄。disabled={mutationCount > 0 || switching} と onChange の isMutating() === 0。
  // クリックは離散イベントなので、setSwitching(true) の描画は cancelQueries の完了より先に microtask で走る
  action selectSwitch: bool = all {
    s.phase == "idle", not(s.rSwitching), not(s.modal), guardOk(s),
    s' = activateBody(remount({ ...s, switching: true }, s.rSel, true, s.page), other(s.rSel)),
  }

  // 「組織を作成」ボタン。disabled は選択欄と同じ
  action openCreate: bool = all {
    CREATE, s.phase == "idle", not(s.rSwitching), not(s.modal), guardOk(s),
    s' = { ...s, modal: true },
  }

  action submitCreate: bool = all {
    s.modal, s.create == "none",
    s' = { ...s, create: "pending", createCounted: true },
  }

  // 保存中のタスクの移動（KanbanBoard の handleStatusChange）。モーダルが開いている間は操作できない
  action move: bool = all {
    s.route != "none", not(s.rSwitching), s.store == s.route, not(s.modal), renderedSwitchOk(s),
    s.pm == "none", // startMove の排他
    s' = { ...s, pm: s.route, mutOrg: s.route, mutPhase: "req", mutCounted: true },
  }

  // ---- 通信の完了 ----

  action createFail: bool = all {
    s.create == "pending",
    s' = { ...s, create: "none", createCounted: false },
  }

  // createOrganization の onSuccess から activateOrganization を呼ぶ。離散イベントの外なので、
  // setSwitching(true) の描画は後の macrotask に回る。作られた組織は other(selected) で表す
  action createSuccess: bool = all {
    s.create == "pending",
    s' = activateBody({ ...s, modal: false, create: "activating", switching: true }, other(s.selected)),
  }

  action fetchResolve(o: str): bool = all {
    s.tf.get(o),
    val v = s.tq.get(o)
    s' = { ...s, tf: s.tf.set(o, false), tq: s.tq.set(o, if (v < 0) 0 else (v + 1) % 3),
           notify: s.notify or s.route == o },
  }

  action fetchFail(o: str): bool = all {
    s.tf.get(o),
    s' = { ...s, tf: s.tf.set(o, false), notify: s.notify or s.route == o },
  }

  action dashResolve(o: str): bool = all {
    s.of.get(o),
    s' = { ...s, of: s.of.set(o, false), oq: s.oq.set(o, true) },
  }

  // フォーカス時の再取得（staleTime 経過後）
  action focusRefetch: bool = all {
    s.route != "none", s.tq.get(s.route) >= 0, not(s.tf.get(s.route)),
    s' = startFetch(s, s.route),
  }

  // PATCH の応答（成否どちらでも）。onSettled の invalidateQueries(taskKeys.all) が、
  // 描画中の tasks 一覧の query を取り直す
  action respond: bool = all {
    s.mutPhase == "req",
    s' = if (s.route != "none") { ...startFetch(s, s.route), mutPhase: "settle", waitOrg: s.route }
         else { ...s, mutPhase: "settle", waitOrg: "none" },
  }

  // invalidateQueries の取り直しが終わると mutation が settle し、finally の finishMove が pendingMove を外す。
  // finishMove の withStatus は、store が別の組織の一覧ならタスク ID が合わず何も変えない
  action settle: bool = all {
    s.mutPhase == "settle", if (s.waitOrg == "none") true else not(s.tf.get(s.waitOrg)),
    s' = { ...s, pm: "none", mutOrg: "none", mutPhase: "none", mutCounted: false, waitOrg: "none" },
  }

  // await navigate の完了。finally の setSwitching(false)
  action navEnd: bool = all {
    s.phase == "navigating",
    s' = { ...s, switching: false, phase: "idle", create: if (s.create == "activating") "none" else s.create },
  }

  // ---- React の描画 ----

  // OrganizationWorkspace の state（switching・selectedId）を反映する描画
  action render: bool = all {
    s.rSel != s.selected or s.rSwitching != s.switching or s.page != s.routerPage,
    s' = remount(s, s.selected, s.switching, s.routerPage),
  }

  // router の store の更新による描画のうち、OrganizationWorkspace の保留中の更新を含まないもの。
  // react-dom 19.3.1 では起きないので、RENDER_FIRST が true の構成では renderedSwitchOk で止める
  action routerRender: bool = all {
    s.page != s.routerPage, renderedSwitchOk(s),
    s' = remount(s, s.rSel, s.rSwitching, s.routerPage),
  }

  // observer の通知（setTimeout(0)）による TasksRoute の描画と、その useEffect の setTasks。
  // query が removeQueries で消えていれば、描画時に query を作り直して取得を始める。
  // 通知は useSyncExternalStore の SyncLane の更新なので、保留中の state があればそれも同じ描画に入る（RENDER_FIRST）
  action notifyRender: bool = all {
    s.notify, s.route != "none", renderedSwitchOk(s),
    val o = s.route
    s' = if (s.tq.get(o) >= 0 and s.tq.get(o) != s.routeVer) { ...s, notify: false, store: o, routeVer: s.tq.get(o) }
         else if (s.tq.get(o) < 0 and not(s.tf.get(o))) { ...startFetch(s, o), notify: false }
         else { ...s, notify: false },
  }

  action step = any {
    nondet p = Set("dashboard", "tasks").oneOf()
    userNav(p),
    selectSwitch, openCreate, submitCreate, move,
    createFail, createSuccess,
    nondet o = ORGS.oneOf()
    any { fetchResolve(o), fetchFail(o), dashResolve(o) },
    focusRefetch, respond, settle, navEnd,
    render, routerRender, notifyRender,
  }

  // ---- 性質 ----

  // 前の組織のタスクの移動が、切り替え後も pendingMove に残らない。
  // 残ると新しい組織のボードで startMove が false を返し、移動が黙って無視される
  val noForeignLock = s.pm == "none" or s.pm == s.selected
  // 前の組織の保存が、切り替え後も走り続けない。
  // 走り続けると、その onSettled と finishMove が新しい組織の画面の上で動く
  val noForeignSave = s.mutPhase == "none" or s.mutOrg == s.selected
  // 切り替えを終えた後、kanban store は選択中の組織の一覧か空だけを持つ
  val storeHoldsOnlySelectedOrg = s.phase == "idle" implies (s.store == "none" or s.store == s.selected)
  // 切り替えを始めた後、前の組織の X-Organization-ID 付きの GET を送らない
  val noRequestForOtherOrg = not(s.staleRequest)
  // 切り替えを終えた後、query cache に前の組織の data も取得中の query も無い
  val cacheHoldsOnlySelectedOrg = s.phase == "idle" implies ORGS.exclude(Set(s.selected)).forall(o =>
    s.tq.get(o) < 0 and not(s.tf.get(o)) and not(s.oq.get(o)) and not(s.of.get(o)))
}

// 検査の構成。どの構成でどの性質を検査し、何を期待するかは check.sh の expectations にある
module selectOnly { import orgSwitch(CREATE = false, NO_GUARD = false, RENDER_FIRST = false).* }
module withCreate { import orgSwitch(CREATE = true, NO_GUARD = false, RENDER_FIRST = true).* }
module withCreateAnyOrder { import orgSwitch(CREATE = true, NO_GUARD = false, RENDER_FIRST = false).* }
module noGuard { import orgSwitch(CREATE = false, NO_GUARD = true, RENDER_FIRST = false).* }

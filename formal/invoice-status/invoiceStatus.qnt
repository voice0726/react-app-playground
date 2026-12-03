// 請求書の状態遷移（apps/web/src/features/invoices）のモデル。
// 詳細画面の 1 件の遷移ボタンと、一覧画面の一括変更を、同じサーバーと query cache の上で扱う。
//
// 対応するコード
//   server     : バックエンドが保存している状態。PATCH は CanTransition（同じ状態への遷移は成功）、
//                一括変更は行ロックの下で全件が from のときだけ全件を to にする（MSW のハンドラも同じ）
//   screen     : 一覧（routes/_authenticated/invoices/route.tsx）か、請求書 i1 の詳細（$invoiceId/route.tsx）か
//   lq         : 一覧の query（api/queries.ts useInvoicePage）。cache は表に出ている状態
//   dq         : i1 の詳細の query（useInvoice）。cache はバッジとボタンの元になる状態
//   bulk       : hooks/useInvoiceBulkActions.ts の state（選択・確認ダイアログ・結果のメッセージ）
//   adv        : components/InvoiceStatusTransition.tsx の InvoiceStatusTransitionContent の state（error・pending）
//   reqs       : 応答の処理が終わっていない PATCH（useAdvanceInvoiceStatus）と POST bulk-status（useBulkInvoiceStatus）
//
// 要求の cur は、発行した画面の state がまだ生きていることを表す。
//   advance : 発行した InvoiceStatusTransitionContent が再マウントされていない。key は [invoiceId, status] なので、
//             詳細の状態が変わるか、画面を離れるか、読み込みエラーの表示に切り替わると false になる
//   bulk    : 発行した visitId が今の state の visitId と同じ（updateCurrent が反映する）。
//             viewKey（ページ・並び・検索・期限超過）が変わるか、一覧を離れると false になる
// latest は requestGeneration が最新であること、mountCur は一覧の useMutation が同じマウントであること（isPending の元）。
//
// mutateAsync は onSettled の invalidateQueries（active な query の取り直し）を待ってから resolve・reject する。
// そのため応答を受けた要求は、成功でも失敗でも refetching になり、待っている取得（waitOn）が全部終わる一歩で settle する。
// outcome は応答の種類（ok: 成功、rejected: 409・404、lost: 通信の失敗）、applied はサーバーで保存済みかを表す。
// 取得は 1 query につき 1 本で、sent（送信済み）→ read（サーバーの値を読んだ）→ resolve（query data に反映）と進む。
module invoiceStatus {
  // true: 応答が失敗として届くことを許す。サーバーに届かなかった場合と、保存した後に応答だけ失われた場合の両方
  const NETWORK_FAILURES: bool
  // true: 一覧・詳細の取得が retry 後も失敗することを許す
  const FETCH_FAILURES: bool
  // true: 遷移ボタンが pending の間は押せない（Mantine Button の loading が disabled にする）。
  // false にすると、requestGeneration だけで重なった要求を正しく扱えるかを見る
  const UI_GUARD: bool
  // 1 回の実行で起きる失敗（応答の失敗と取得の失敗の合計）の上限。状態空間を小さくするため
  const MAX_FAULTS: int

  type Statuses = str -> str
  // id は発行順の番号。reqs は集合なので、同じ内容の要求が 2 本あっても 1 つにまとまらないようにする
  type Req = {
    id: int, kind: str, ids: Set[str], from: str, to: str, phase: str, waitOn: Set[str],
    cur: bool, latest: bool, mountCur: bool, outcome: str, applied: bool,
  }
  type ListQ = { cache: Statuses, fetch: str, snap: Statuses, error: bool, stale: bool }
  type DetailQ = { cache: str, fetch: str, snap: str, error: bool, stale: bool }
  type BulkUi = {
    sel: Set[str], dialog: bool, dIds: Set[str], dFrom: str, dTo: str,
    result: str, resultApplied: bool,
  }
  type AdvUi = { error: bool, pending: bool, errorApplied: bool }
  type St = {
    server: Statuses, screen: str, lq: ListQ, dq: DetailQ, bulk: BulkUi, adv: AdvUi, reqs: Set[Req],
    badStep: bool, silentBulkFailure: bool, faults: int, issued: int,
  }

  // i1 は詳細画面で開く請求書。キャンセル（編集フォームからの変更）はモデルに無い
  pure val INVOICES = Set("i1", "i2")
  pure val DETAIL = "i1"
  // 同時に処理中の要求の上限と、1 回の実行で送る要求の総数の上限（状態空間を小さくするため）
  pure val MAX_REQS = 2
  pure val MAX_ISSUED = 3
  pure val INIT_SERVER: Statuses = Map("i1" -> "draft", "i2" -> "draft")
  pure val EMPTY_BULK: BulkUi = {
    sel: Set(), dialog: false, dIds: Set(), dFrom: "none", dTo: "none", result: "none", resultApplied: false,
  }
  pure val EMPTY_ADV: AdvUi = { error: false, pending: false, errorApplied: false }
  pure val INIT: St = {
    server: INIT_SERVER, screen: "list",
    lq: { cache: INIT_SERVER, fetch: "idle", snap: INIT_SERVER, error: false, stale: false },
    dq: { cache: "draft", fetch: "idle", snap: "draft", error: false, stale: false },
    bulk: EMPTY_BULK, adv: EMPTY_ADV, reqs: Set(),
    badStep: false, silentBulkFailure: false, faults: 0, issued: 0,
  }

  var st: St

  // types/index.ts getNextStatus
  pure def nextStatus(s: str): str = if (s == "draft") "sent" else if (s == "sent") "paid" else "none"
  // バックエンドの CanTransition（cancelled への遷移を除く）
  pure def canTransition(cur: str, nxt: str): bool =
    cur == nxt or (cur == "draft" and nxt == "sent") or (cur == "sent" and nxt == "paid")
  // useInvoiceBulkActions の selectedTransition の from
  pure def bulkFrom(cache: Statuses, sel: Set[str]): str =
    if (sel.size() > 0 and sel.forall(i => cache.get(i) == "draft")) "draft"
    else if (sel.size() > 0 and sel.forall(i => cache.get(i) == "sent")) "sent"
    else "none"

  // observer のある query。一覧の route（InvoicesRoute）は詳細を Outlet で出すときも useInvoicePage を呼ぶので、
  // 一覧の query は詳細画面でも active のまま。詳細の query は詳細画面でだけ active
  pure def activeQueries(s: St): Set[str] = if (s.screen == "list") Set("list") else Set("list", "detail")
  // 一覧の useMutation の isPending
  pure def bulkPendingHere(s: St): bool = s.reqs.exists(r => r.kind == "bulk" and r.mountCur)

  // q の取得が終わるか取り消されて、invalidateQueries の待ちから q が外れる。待ちが空になった要求は mutateAsync が resolve・reject する。
  // advance: 失敗なら catch の setError(true)、finally の setPending(false)。どちらも世代が最新のときだけ。
  // bulk: visitId が同じときだけ反映する。成功と 409・404 は選択を外す。メッセージは成功・失敗・通信の失敗（保存されたか不明）の 3 種
  pure def settleWaiters(s: St, q: str): St = {
    pure val reqs1 = s.reqs.map(r => if (r.phase == "refetching") { ...r, waitOn: r.waitOn.exclude(Set(q)) } else r)
    pure val done = reqs1.filter(r => r.phase == "refetching" and r.waitOn == Set())
    pure val advDone = done.filter(r => r.kind == "advance" and r.cur and r.latest)
    pure val bulkDone = done.filter(r => r.kind == "bulk" and r.cur)
    {
      ...s,
      reqs: reqs1.exclude(done),
      adv: if (advDone.exists(r => r.outcome != "ok"))
             { error: true, pending: false, errorApplied: advDone.exists(r => r.applied) }
           else if (advDone != Set()) { ...s.adv, pending: false }
           else s.adv,
      bulk: if (bulkDone.exists(r => r.outcome == "ok")) { ...s.bulk, sel: Set(), result: "success", resultApplied: false }
            else if (bulkDone.exists(r => r.outcome == "rejected"))
              { ...s.bulk, sel: Set(), result: "error", resultApplied: bulkDone.exists(r => r.applied) }
            else if (bulkDone != Set()) { ...s.bulk, result: "unknown", resultApplied: false }
            else s.bulk,
      silentBulkFailure: s.silentBulkFailure or
        done.exists(r => r.kind == "bulk" and not(r.cur) and r.outcome != "ok" and r.ids.exists(i => s.server.get(i) == r.from)),
    }
  }

  // 実行中の取得を取り消して取り直す。onSettled の refetchAfterWrite（lib/refetchAfterWrite.ts）が cancelQueries の後に
  // invalidateQueries する。取り消された取得を待っていた invalidateQueries はその時点で resolve する
  pure def restartFetch(s: St, q: str): St = {
    pure val s1 = settleWaiters(s, q)
    if (q == "list") { ...s1, lq: { ...s1.lq, fetch: "sent" } } else { ...s1, dq: { ...s1.dq, fetch: "sent" } }
  }

  // refetchAfterWrite(queryClient, invoiceKeys.all): 全部を古いと印を付け、active な query だけ取り直す。
  // inactive な詳細の取得は unmountDetail で取り消し済みなので、cancelQueries が inactive な取得を取り消す場面は無い
  pure def invalidateAll(s: St): St = {
    pure val s1 = { ...s, lq: { ...s.lq, stale: true }, dq: { ...s.dq, stale: true } }
    pure val s2 = restartFetch(s1, "list")
    if (s.screen == "detail") restartFetch(s2, "detail") else s2
  }

  // InvoiceStatusTransitionContent が作り直される。古い要求の応答は新しい state に届かない
  pure def remountAdvance(s: St): St = {
    ...s,
    reqs: s.reqs.map(r => if (r.kind == "advance") { ...r, cur: false, latest: false } else r),
    adv: EMPTY_ADV,
  }

  // viewKey が変わり、useInvoiceBulkActions が emptyState(viewKey) に作り直す
  pure def newVisit(s: St): St = {
    ...s,
    reqs: s.reqs.map(r => if (r.kind == "bulk") { ...r, cur: false } else r),
    bulk: EMPTY_BULK,
  }

  // 詳細のマウント: refetchOnMount は古い印のあるときだけ取り直す
  pure def mountDetail(s: St): St =
    if (s.dq.stale and s.dq.fetch == "idle") { ...s, dq: { ...s.dq, fetch: "sent" } } else s

  // 詳細のアンマウント: queryFn が signal を受け取るので、最後の observer が外れると取得は取り消され、
  // state は取得前に戻る（removeObserver の cancel({ revert: true })）。待っていた invalidateQueries は resolve する
  pure def unmountDetail(s: St): St =
    if (s.dq.fetch == "idle") s else settleWaiters({ ...s, dq: { ...s.dq, fetch: "idle" } }, "detail")

  action init = st' = INIT

  // ---- 一覧画面: useInvoiceBulkActions と InvoiceBulkActions ----

  // 選択欄。一括変更の保存中は無効
  action toggle(i: str): bool = all {
    st.screen == "list",
    not(bulkPendingHere(st)),
    st' = { ...st, bulk: { ...st.bulk, sel: if (st.bulk.sel.contains(i)) st.bulk.sel.exclude(Set(i)) else st.bulk.sel.union(Set(i)) } },
  }

  // 「送付済みにする」「入金済みにする」: openConfirmation。保存中と、選択の状態が揃っていないときは無効
  action openDialog: bool = all {
    st.screen == "list",
    not(bulkPendingHere(st)),
    bulkFrom(st.lq.cache, st.bulk.sel) != "none",
    st' = { ...st, bulk: { ...st.bulk, dialog: true, dIds: st.bulk.sel,
                           dFrom: bulkFrom(st.lq.cache, st.bulk.sel), dTo: nextStatus(bulkFrom(st.lq.cache, st.bulk.sel)) } },
  }

  action closeDialog: bool = all {
    st.screen == "list",
    st.bulk.dialog,
    st' = { ...st, bulk: { ...st.bulk, dialog: false } },
  }

  // 「変更する」: confirm。ダイアログを閉じ、ダイアログの対象と今の選択が一致するときだけ送る
  action confirm: bool = all {
    st.screen == "list",
    st.bulk.dialog,
    if (st.bulk.dIds == st.bulk.sel) all {
      st.reqs.size() < MAX_REQS,
      st.issued < MAX_ISSUED,
      st' = { ...st,
        issued: st.issued + 1,
        bulk: { ...st.bulk, dialog: false, result: "none", resultApplied: false },
        reqs: st.reqs.union(Set({ id: st.issued, kind: "bulk", ids: st.bulk.dIds, from: st.bulk.dFrom, to: st.bulk.dTo, phase: "sent",
                                  waitOn: Set(), cur: true, latest: true, mountCur: true, outcome: "none", applied: false })),
      },
    } else st' = { ...st, bulk: { ...st.bulk, dialog: false } },
  }

  // ページ・並び・検索・期限超過の切り替え。queryKey が変わり、前の一覧の取得は observer が外れて取り消される。
  // 新しい一覧を取得する間は keepPreviousData で前の一覧を表示する（全件が両方の一覧に載ると仮定する）
  action viewChange: bool = all {
    st.screen == "list",
    val s1 = settleWaiters(newVisit(st), "list")
    st' = { ...s1, lq: { ...s1.lq, fetch: "sent" } },
  }

  // ---- 詳細画面: InvoiceStatusTransition ----

  // 「→ 送付済み」「→ 支払済み」: handleAdvance
  action advance: bool = all {
    st.screen == "detail",
    not(st.dq.error),
    nextStatus(st.dq.cache) != "none",
    UI_GUARD implies not(st.adv.pending),
    st.reqs.size() < MAX_REQS,
    st.issued < MAX_ISSUED,
    st' = { ...st,
      issued: st.issued + 1,
      adv: { error: false, pending: true, errorApplied: false },
      reqs: st.reqs.map(r => if (r.kind == "advance") { ...r, latest: false } else r)
              .union(Set({ id: st.issued, kind: "advance", ids: Set(DETAIL), from: st.dq.cache, to: nextStatus(st.dq.cache), phase: "sent",
                           waitOn: Set(), cur: true, latest: true, mountCur: false, outcome: "none", applied: false })),
    },
  }

  // ---- 画面の移動 ----

  // 一覧の目のアイコンで i1 の詳細を開く。InvoiceTable がアンマウントされ、一括変更の state と useMutation は捨てられる
  action goDetail: bool = all {
    st.screen == "list",
    val s1 = { ...newVisit(st), reqs: newVisit(st).reqs.map(r => if (r.kind == "bulk") { ...r, mountCur: false } else r) }
    st' = mountDetail(remountAdvance({ ...s1, screen: "detail" })),
  }

  // 「請求書一覧に戻る」。一覧の query は active のままなので、取り直しは起きない
  action goList: bool = all {
    st.screen == "detail",
    st' = unmountDetail({ ...remountAdvance(st), screen: "list" }),
  }

  // ---- サーバー ----

  action serverHandle(r: Req): bool = all {
    r.phase == "sent",
    if (r.kind == "advance") {
      val cur = st.server.get(DETAIL)
      if (canTransition(cur, r.to))
        st' = { ...st,
          server: st.server.set(DETAIL, r.to),
          reqs: st.reqs.exclude(Set(r)).union(Set({ ...r, phase: "applied" })),
          badStep: st.badStep or (cur != r.from and cur != r.to),
        }
      else st' = { ...st, reqs: st.reqs.exclude(Set(r)).union(Set({ ...r, phase: "rejected" })) }
    } else {
      if (r.ids.forall(i => st.server.get(i) == r.from))
        st' = { ...st,
          server: st.server.keys().mapBy(i => if (r.ids.contains(i)) r.to else st.server.get(i)),
          reqs: st.reqs.exclude(Set(r)).union(Set({ ...r, phase: "applied" })),
        }
      else st' = { ...st, reqs: st.reqs.exclude(Set(r)).union(Set({ ...r, phase: "rejected" })) }
    },
  }

  // ---- 応答 ----

  // 成功の応答: onSettled の invalidateQueries を待つ
  action responseOk(r: Req): bool = all {
    r.phase == "applied",
    val s1 = invalidateAll({ ...st, reqs: st.reqs.exclude(Set(r)) })
    st' = { ...s1, reqs: s1.reqs.union(Set({ ...r, phase: "refetching", waitOn: activeQueries(st), outcome: "ok", applied: true })) },
  }

  // 失敗の応答: 成功と同じく onSettled の invalidateQueries を待つ。rejected は 409（一括では 404 も）、それ以外は通信の失敗
  action responseError(r: Req): bool = all {
    val lost = r.phase == "sent" or r.phase == "applied"
    all {
      r.phase == "rejected" or (NETWORK_FAILURES and st.faults < MAX_FAULTS and lost),
      val s1 = invalidateAll({ ...st, reqs: st.reqs.exclude(Set(r)), faults: if (lost) st.faults + 1 else st.faults })
      st' = { ...s1, reqs: s1.reqs.union(Set({ ...r, phase: "refetching", waitOn: activeQueries(st),
                                               outcome: if (lost) "lost" else "rejected", applied: r.phase == "applied" })) },
    },
  }

  // ---- 取得 ----

  // フォーカス時・staleTime 経過後の再マウント時の refetch。実行中の取得があればそれを共有する
  action backgroundFetch(q: str): bool = all {
    activeQueries(st).contains(q),
    if (q == "list") all { st.lq.fetch == "idle", st' = { ...st, lq: { ...st.lq, fetch: "sent" } } }
    else all { st.dq.fetch == "idle", st' = { ...st, dq: { ...st.dq, fetch: "sent" } } },
  }

  action fetchRead(q: str): bool =
    if (q == "list") all { st.lq.fetch == "sent", st' = { ...st, lq: { ...st.lq, fetch: "read", snap: st.server } } }
    else all { st.dq.fetch == "sent", st' = { ...st, dq: { ...st.dq, fetch: "read", snap: st.server.get(DETAIL) } } }

  // query data の更新。詳細の状態が変わるか、エラーの表示から戻ると、遷移ボタンの state は作り直される
  action fetchResolve(q: str): bool =
    if (q == "list") all {
      st.lq.fetch == "read",
      st' = settleWaiters({ ...st, lq: { ...st.lq, cache: st.lq.snap, fetch: "idle", error: false, stale: false } }, "list"),
    } else all {
      st.dq.fetch == "read",
      val remount = st.screen == "detail" and (st.dq.snap != st.dq.cache or st.dq.error)
      val s0 = { ...st, dq: { ...st.dq, cache: st.dq.snap, fetch: "idle", error: false, stale: false } }
      st' = settleWaiters(if (remount) remountAdvance(s0) else s0, "detail"),
    }

  // retry: 1 の後も失敗。data は残り isError が立つ。invalidateQueries は失敗を握りつぶして resolve する。
  // 詳細では isError で「請求書を読み込めませんでした。」に切り替わり、遷移ボタンはアンマウントされる
  action fetchFail(q: str): bool = all {
    FETCH_FAILURES,
    st.faults < MAX_FAULTS,
    if (q == "list") all {
      st.lq.fetch == "sent" or st.lq.fetch == "read",
      st' = settleWaiters({ ...st, lq: { ...st.lq, fetch: "idle", error: true }, faults: st.faults + 1 }, "list"),
    } else all {
      st.dq.fetch == "sent" or st.dq.fetch == "read",
      val s0 = { ...st, dq: { ...st.dq, fetch: "idle", error: true }, faults: st.faults + 1 }
      st' = settleWaiters(if (st.screen == "detail" and not(st.dq.error)) remountAdvance(s0) else s0, "detail"),
    },
  }

  action step = any {
    nondet i = INVOICES.oneOf()
    toggle(i),
    openDialog, closeDialog, confirm, viewChange, advance, goDetail, goList,
    all {
      st.reqs.size() > 0,
      nondet r = st.reqs.oneOf()
      any { serverHandle(r), responseOk(r), responseError(r) },
    },
    nondet q = Set("list", "detail").oneOf()
    any { backgroundFetch(q), fetchRead(q), fetchResolve(q), fetchFail(q) },
  }

  // ---- 性質 ----

  // サーバーで状態が変わるのは、利用者が画面で見ていた状態からその次の状態へだけ（段を飛ばさない、見ていない状態から動かさない）
  val noUnintendedStep = not(st.badStep)
  // 一覧の同じマウントで、一括変更の要求は同時に 1 本まで
  val atMostOneBulkPerMount = st.reqs.filter(r => r.kind == "bulk" and r.mountCur).size() <= 1
  // 遷移ボタンの loading は、最新の世代の要求が処理中であるときに限り出る
  val advancePendingMatchesLatest =
    st.adv.pending == st.reqs.exists(r => r.kind == "advance" and r.cur and r.latest)
  // 遷移の失敗表示は、最新の世代の要求が終わった後にだけ出る
  val advanceErrorOnlyAfterLatest =
    st.adv.error implies not(st.reqs.exists(r => r.kind == "advance" and r.cur and r.latest))
  // 「更新できませんでした」「一括変更できませんでした」が出ているなら、その要求はサーバーで保存されていない。
  // 通信の失敗の後の一括変更は「保存されたか確認できませんでした」（result の unknown）を出すので、この性質の対象外
  val errorAlertTruthful =
    (st.adv.error implies not(st.adv.errorApplied)) and
    ((st.bulk.result == "error") implies not(st.bulk.resultApplied))
  // 同じことを、一覧と詳細の取得が終わっている状態に限って言う。取り直しの途中で一瞬だけ出る失敗表示は対象外
  val errorAlertTruthfulAfterFetch =
    (st.lq.fetch == "idle" and st.dq.fetch == "idle") implies errorAlertTruthful
  // 一括変更の失敗のうち、対象がまだ変更前の状態のままのものは、利用者に失敗のメッセージが届く
  val bulkFailureReported = not(st.silentBulkFailure)
  // 要求も取得も終わり、古い印も読み込みエラーも無いとき、一覧の表示はサーバーと一致する
  val quiescentListMatchesServer =
    (st.screen == "list" and st.reqs == Set() and st.lq.fetch == "idle" and not(st.lq.error) and not(st.lq.stale))
      implies st.lq.cache == st.server
  // 同じ条件で、詳細の表示はサーバーと一致する
  val quiescentDetailMatchesServer =
    (st.screen == "detail" and st.reqs == Set() and st.dq.fetch == "idle" and not(st.dq.error) and not(st.dq.stale))
      implies st.dq.cache == st.server.get(DETAIL)

  // check.sh が 1 回の全状態検査でまとめて見るための組。破れたら個々の性質で検査し直して、どれが破れたかを見る
  val alwaysSafe = noUnintendedStep and atMostOneBulkPerMount and advancePendingMatchesLatest and advanceErrorOnlyAfterLatest
  val viewsMatchServer = errorAlertTruthfulAfterFetch and quiescentListMatchesServer and quiescentDetailMatchesServer
  val allProperties = alwaysSafe and viewsMatchServer
}

// 検査の構成。どの構成でどの性質を検査し、何を期待するかは check.sh の expectations にある
// 失敗が無く、遷移ボタンの loading も効く構成。I2 の最短の反例を出すために使う
module reliable { import invoiceStatus(NETWORK_FAILURES = false, FETCH_FAILURES = false, UI_GUARD = true, MAX_FAULTS = 0).* }
// 応答の失敗か取得の失敗を 1 回まで許し、遷移ボタンの loading による無効化も外す。
// 失敗の有無と無効化は、どれも取りうる一歩を増やすだけなので、この構成の到達状態は reliable を含む
module faults { import invoiceStatus(NETWORK_FAILURES = true, FETCH_FAILURES = true, UI_GUARD = false, MAX_FAULTS = 1).* }
// faults と同じ失敗を許し、遷移ボタンの loading は効かせる。I3 の反例を実際の画面で起きる手順で出すために使う
module guardedFaults { import invoiceStatus(NETWORK_FAILURES = true, FETCH_FAILURES = true, UI_GUARD = true, MAX_FAULTS = 1).* }

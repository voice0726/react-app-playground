// 一覧の URL 状態と取得（顧客・案件・請求書の一覧）のモデル。
//
// 対応するコード
//   url    : routes/_authenticated/{customers,deals,invoices}/route.tsx の Route.useSearch() から
//            toListRequest（lib/pagination.ts）が作る request。f は検索語・並び順・表示件数・期限超過の組、
//            p はページ。f を変える操作（検索欄の入力・列見出しのクリック・表示件数）は page を消して 1 に戻す
//   cache  : TanStack Query の query cache。queryKey に request を含む（types/queryKeys.ts の page）ので、
//            request ごとに別の entry になる。entry は slot(request) で引く
//   ph     : useQuery の placeholderData: keepPreviousData が出す仮のデータ（isPlaceholderData）
//   lastWD : QueryObserver の #lastQueryWithDefinedData。keepPreviousData に渡る「前のデータ」の出どころ
//   server : バックエンドが返す総件数を、絞り込みごとの最終ページ番号（pageCount）に直したもの
//   mut    : 作成・削除の mutation（features/*/api/mutations.ts）。onSettled の refetchAfterWrite（lib/refetchAfterWrite.ts）で、
//            list の queryKey 全体の実行中の取得を取り消してから invalidate する。mutationKey は list の queryKey 全体で、
//            route は useIsMutating でそれを見る
//   redir  : outOfRangeLastPage が値を返し、route が <Navigate replace> で末尾ページへ移した一歩の記録
//
// 描画中に outOfRangeLastPage が値を返すと、route は <Navigate> だけを描き、その layout effect で URL を置き換える。
// これは利用者の次の操作や通信の到着より前に終わるので、redirectDue の間は redirect 以外の一歩を許さない。
module listUrl {
  // true: 一覧の取得が retry: 1 の後も失敗することを許す
  const FETCH_FAILURES: bool
  // true: サーバーが作成・削除を保存した後に、応答が失敗として届くことを許す
  const LOST_RESPONSE: bool
  // ページ数の上限。2 で末尾ページへの移動を、3 で移動の連鎖を含めて検査する
  const MAX_PAGE: int
  // true: 絞り込みを 2 種にする。MAX_PAGE = 3 と組み合わせると状態数が大きく、10 分では終わらない
  const MULTI_FILTER: bool
  // true: queryKey が page を含む（今のコード）。false は page を外した回帰で、ページ違いの request が同じ entry を共有する
  const KEY_HAS_PAGE: bool

  type Key = { f: str, p: int }
  // fetch: "idle" / "sent"（要求を送った）/ "read"（サーバーが snap を読んだ）
  // req: 実行中の取得が送った request。src: 今のデータを返した request
  // stale: staleTime（60 秒）が過ぎた。invalidated: invalidateQueries を受けた
  type Entry = { has: bool, last: int, src: Key, error: bool, fetch: str, req: Key, snap: int, invalidated: bool, stale: bool }
  type Placeholder = { on: bool, key: Key, last: int }
  // usedInvalidated: 移動の根拠にしたデータが invalidate 済みで、まだ取り直せていない
  type Redirect = { fired: bool, from: Key, to: int, serverLast: int, usedInvalidated: bool }

  // 絞り込みの種類。2 種で「条件を変える」操作を含め、1 種ではページの移動だけを見る
  pure val FILTERS = if (MULTI_FILTER) Set("a", "b") else Set("a")
  // 絞り込みごとのサーバー上の最終ページ。b は MULTI_FILTER のときだけ使う
  pure def serverOf(sa: int, sb: int): str -> int = FILTERS.mapBy(f => if (f == "a") sa else sb)
  // ページは 1..MAX_PAGE。サーバー上の最終ページも同じ範囲で動く
  pure val PAGES = 1.to(MAX_PAGE)
  pure val KEYS: Set[Key] = tuples(FILTERS, PAGES).map(t => { f: t._1, p: t._2 })
  pure val K0: Key = { f: "a", p: 1 }
  pure val EMPTY: Entry = { has: false, last: 1, src: K0, error: false, fetch: "idle", req: K0, snap: 1, invalidated: false, stale: false }
  pure val NO_PH: Placeholder = { on: false, key: K0, last: 1 }
  pure val NO_REDIRECT: Redirect = { fired: false, from: K0, to: 1, serverLast: 1, usedInvalidated: false }

  // request が使う cache の entry。queryKey に含まれない部分は同じ entry に寄る
  pure def slot(k: Key): Key = if (KEY_HAS_PAGE) k else { ...k, p: 1 }
  pure def entryOf(c: Key -> Entry, k: Key): Entry = c.get(slot(k))
  pure def setEntry(c: Key -> Entry, k: Key, e: Entry): Key -> Entry = c.set(slot(k), e)

  var url: Key
  var cache: Key -> Entry
  var ph: Placeholder
  var hasLastWD: bool
  var lastWD: Key
  var server: str -> int
  // "none" / "sent" / "committed"（サーバーは保存したが、応答はまだ届いていない）
  var mut: str
  var redir: Redirect

  pure def fetching(e: Entry): bool = e.fetch != "idle"
  // useQuery の status === 'pending'
  pure def pending(e: Entry): bool = not(e.has) and not(e.error)
  // isStaleByTime: データが無い・invalidate 済み・staleTime 超過のどれか
  pure def isStale(e: Entry): bool = not(e.has) or e.invalidated or e.stale
  // fetchState: 取得を始めると fetchStatus が fetching になり、データが無ければ status が pending に戻る。
  // queryFn は取得を始めた時点の request（k）を送る
  pure def startFetch(e: Entry, k: Key): Entry =
    { ...e, fetch: "sent", req: k, error: if (e.has) e.error else false }

  // QueryObserver.createResult の placeholderData の分岐。
  // 一度仮のデータを出したら、前の結果が仮である間はその値を使い続ける（memoize）
  def nextPh(u: Key, c: Key -> Entry): Placeholder =
    val e = entryOf(c, u)
    if (e.has or not(pending(e))) NO_PH
    else if (ph.on) ph
    else if (hasLastWD) { on: true, key: lastWD, last: entryOf(c, lastWD).last }
    else NO_PH

  // updateResult: 今の query にデータがあれば、それが次の「前のデータ」の出どころになる
  def nextHasLastWD(u: Key, c: Key -> Entry): bool = hasLastWD or entryOf(c, u).has
  def nextLastWD(u: Key, c: Key -> Entry): Key = if (entryOf(c, u).has) u else lastWD

  // outOfRangeLastPage: 取得済み（仮のデータでも取得中でも取得失敗後でもない）のデータで、
  // 作成・削除の保存中でもなく（useIsMutating）、要求ページが末尾を越えたとき
  def redirectDue: bool =
    val e = entryOf(cache, url)
    e.has and not(fetching(e)) and not(e.error) and mut == "none" and url.p > e.last

  // 各一歩の終わりに observer の結果（ph・lastWD）を計算し直す
  // snap と req は取得中だけ意味を持つ。それ以外では既定値にそろえ、同じ状態を 1 つに数える
  pure def normalize(c: Key -> Entry): Key -> Entry =
    c.keys().mapBy(k =>
      val e = c.get(k)
      { ...e, snap: if (e.fetch == "read") e.snap else 1, req: if (fetching(e)) e.req else K0 })

  action commit(u: Key, c: Key -> Entry, s: str -> int, m: str, r: Redirect): bool = all {
    url' = u, cache' = normalize(c), server' = s, mut' = m, redir' = r,
    ph' = nextPh(u, c), hasLastWD' = nextHasLastWD(u, c), lastWD' = nextLastWD(u, c),
  }

  // observer が別の query へ移る。前の query は最後の observer を失い、signal を読んだ取得は
  // cancel({ revert: true }) で取り消される（fetchStatus は idle、データと invalidate の印は取得前のまま）。
  // 移った先は stale なら取得を始める（shouldFetchOptionally）。
  // 同じ entry のままなら observer は query を移らず、取得も始めない
  pure def switchCache(c: Key -> Entry, src: Key, dest: Key): Key -> Entry =
    if (slot(src) == slot(dest)) c
    else
      val left = setEntry(c, src, { ...entryOf(c, src), fetch: "idle" })
      val e = entryOf(left, dest)
      if (isStale(e) and not(fetching(e))) setEntry(left, dest, startFetch(e, dest)) else left

  action init =
    nondet sa = PAGES.oneOf()
    nondet sb = PAGES.oneOf()
    all {
    url' = K0,
    cache' = normalize(setEntry(KEYS.mapBy(k => EMPTY), K0, startFetch(EMPTY, K0))),
    server' = serverOf(sa, sb),
    mut' = "none", redir' = NO_REDIRECT,
    ph' = NO_PH, hasLastWD' = false, lastWD' = K0,
  }

  // 利用者が URL を変える。ページ番号のボタン、検索・並び替え・表示件数（f が変わり p は 1）、
  // ブラウザの戻る・進む、URL の直接入力のどれも、ある request から別の request への移動になる
  action navigate(k: Key): bool = all {
    not(redirectDue),
    k != url,
    commit(k, switchCache(cache, url, k), server, mut, NO_REDIRECT),
  }

  // route.tsx: <Navigate to=... search={{ ...search, page: toPageParam(lastPage) }} replace />
  action redirect: bool = all {
    redirectDue,
    val e = entryOf(cache, url)
    val dest = { f: url.f, p: e.last }
    commit(dest, switchCache(cache, url, dest), server, mut,
      { fired: true, from: url, to: e.last, serverLast: server.get(url.f),
        usedInvalidated: e.invalidated }),
  }

  // サーバーが取得の送った request を読む
  action serve: bool = all {
    not(redirectDue),
    val e = entryOf(cache, url)
    all {
      e.fetch == "sent",
      commit(url, setEntry(cache, url, { ...e, fetch: "read", snap: server.get(e.req.f) }), server, mut, NO_REDIRECT),
    },
  }

  // 取得の成功: データを置き、invalidate の印と staleTime を消す
  action deliver: bool = all {
    not(redirectDue),
    val e = entryOf(cache, url)
    all {
      e.fetch == "read",
      commit(url, setEntry(cache, url,
        { ...e, fetch: "idle", has: true, last: e.snap, src: e.req, error: false, invalidated: false, stale: false }),
        server, mut, NO_REDIRECT),
    },
  }

  // retry: 1 の後も失敗。データは残り、isError が立つ。invalidate の印は残る
  action fetchFail: bool = all {
    FETCH_FAILURES,
    not(redirectDue),
    fetching(entryOf(cache, url)),
    commit(url, setEntry(cache, url, { ...entryOf(cache, url), fetch: "idle", error: true }), server, mut, NO_REDIRECT),
  }

  // staleTime が過ぎる
  action age: bool = all {
    not(redirectDue),
    cache.keys().exists(k => cache.get(k).has and not(cache.get(k).stale)),
    commit(url, cache.keys().mapBy(k => { ...cache.get(k), stale: cache.get(k).has }), server, mut, NO_REDIRECT),
  }

  // refetchOnWindowFocus: stale なら取り直す。実行中の取得があればそれを共有する
  action focus: bool = all {
    not(redirectDue),
    val e = entryOf(cache, url)
    all { isStale(e), not(fetching(e)), commit(url, setEntry(cache, url, startFetch(e, url)), server, mut, NO_REDIRECT) },
  }

  // 作成・削除の要求。確認ダイアログや作成フォームは一覧の画面にある。
  // 仮のデータを出している間も、新規作成ボタンと行の削除ボタンは押せる。
  // 要求の応答を待つ間も、ブラウザの戻る・進むで URL は変わりうる（navigate は mut を見ない）
  action mutStart: bool = all {
    not(redirectDue),
    mut == "none",
    commit(url, cache, server, "sent", NO_REDIRECT),
  }

  // サーバーが保存し、件数が変わる。削除は複数の絞り込みの件数を同時に変えうる
  action mutCommit(sa: int, sb: int): bool = all {
    not(redirectDue),
    mut == "sent",
    commit(url, cache, serverOf(sa, sb), "committed", NO_REDIRECT),
  }

  // onSettled の refetchAfterWrite(xxxKeys.all)。cancelQueries が実行中の取得を取り消し（revert で取得前の状態へ戻す）、
  // invalidateQueries が全 entry に印を付けて表示中の query を取り直す。
  // invalidate だけでは、Query.fetch がデータの無い実行中の取得を取り消さずに共有し、書き込み前の応答が残る（B1）。
  // 取り直しの終わりを待たずに mut を "none" にする。実際の useIsMutating はその終わりまで 0 にならないので、
  // モデルは末尾ページへの移動を実際より早く許す
  action settleMutation: bool = all {
    not(redirectDue),
    mut == "committed",
    val marked = cache.keys().mapBy(k => { ...cache.get(k), invalidated: true })
    commit(url, setEntry(marked, url, startFetch(entryOf(marked, url), url)), server, "none", NO_REDIRECT),
  }

  // 応答の成功。onSettled が取り直す
  action mutInvalidate: bool = settleMutation

  // サーバーは保存したが、応答が失敗として届く。onSettled は成否によらず走るので、成功と同じく取り直す
  action mutLost: bool = all { LOST_RESPONSE, settleMutation }

  action step = any {
    nondet k = KEYS.oneOf()
    navigate(k),
    redirect, serve, deliver, fetchFail, age, focus, mutStart, mutLost, mutInvalidate,
    nondet sa = PAGES.oneOf()
    nondet sb = PAGES.oneOf()
    mutCommit(sa, sb),
  }

  // 画面に出ている一覧を返した request。仮のデータなら isUpdating（aria-busy と半透明）で示される
  def shownKey: Key = if (ph.on) ph.key else entryOf(cache, url).src
  def marked: bool = ph.on

  // 古い応答が今の条件の結果として出ない: 印の無い一覧は、URL の request に対する応答である
  val unmarkedRowsMatchRequest = (not(marked) and entryOf(cache, url).has) implies shownKey == url
  // 末尾ページへの移動は、要求ページより前で 1 以上のページへ向かう。移動の連鎖は必ず止まる
  val redirectMovesBackward = redir.fired implies (1 <= redir.to and redir.to < redir.from.p)
  // 末尾ページへの移動は、その時点でサーバー上でも要求ページが範囲外のときだけ起きる
  val redirectOnlyWhenOutOfRange = redir.fired implies redir.from.p > redir.serverLast
  // 誤った移動（サーバー上では範囲内のページからの移動）は、作成・削除の後に取り直せていない件数、
  // つまり古いと分かっている件数を根拠にしては起きない。B3 の競合（invalidate 前に届いた応答）とは分けて見る
  val noWrongRedirectFromInvalidatedData =
    (redir.fired and redir.from.p <= redir.serverLast) implies not(redir.usedInvalidated)
  // 取得も作成・削除も末尾ページへの移動も終わり、取得エラーも出ていないとき、URL のページはサーバー上の範囲内にある。
  // redirectDue の状態は route が <Navigate> だけを描いている途中で、利用者には一覧が見えない
  val settledPageInRange =
    val e = entryOf(cache, url)
    (mut == "none" and e.has and not(fetching(e)) and not(e.error) and not(redirectDue))
      implies url.p <= server.get(url.f)
  // 同じ条件で、一覧の件数（最終ページ）はサーバーの今の件数と一致する。作成・削除の結果が一覧に出ている
  val settledTotalMatchesServer =
    val e = entryOf(cache, url)
    (mut == "none" and e.has and not(fetching(e)) and not(e.error) and not(redirectDue))
      implies e.last == server.get(url.f)
}

// 検査の構成。どの構成でどの性質を検査し、何を期待するかは check.sh の expectations にある
module reliable {
  import listUrl(FETCH_FAILURES = false, LOST_RESPONSE = false, MAX_PAGE = 2, MULTI_FILTER = true, KEY_HAS_PAGE = true).*
}
module chain {
  import listUrl(FETCH_FAILURES = false, LOST_RESPONSE = false, MAX_PAGE = 3, MULTI_FILTER = false, KEY_HAS_PAGE = true).*
}
module fetchFailures {
  import listUrl(FETCH_FAILURES = true, LOST_RESPONSE = false, MAX_PAGE = 2, MULTI_FILTER = true, KEY_HAS_PAGE = true).*
}
module lostResponse {
  import listUrl(FETCH_FAILURES = false, LOST_RESPONSE = true, MAX_PAGE = 2, MULTI_FILTER = true, KEY_HAS_PAGE = true).*
}
// 回帰の検出用: queryKey から page を外すと、unmarkedRowsMatchRequest が破れることを確かめる
module pageNotInKey {
  import listUrl(FETCH_FAILURES = false, LOST_RESPONSE = false, MAX_PAGE = 2, MULTI_FILTER = false, KEY_HAS_PAGE = false).*
}

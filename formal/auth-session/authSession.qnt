// 認証セッション（起動時の restoreSession、401 での clearSession、サインアウト）のモデル。
// 1 つのタブの、ページ読み込みをまたいだ状態を表す。
//
// 対応するコード
//   status   : lib/stores/session.store.ts の status（setSession / setStatus / clearSession）
//   loc      : 表示中の URL。protected は /_authenticated 配下、login は /login
//   restore  : main.tsx restoreSession の GET /auth/me（lib/auth.ts fetchSession）
//   reqs     : 画面が送る /api/* の要求（lib/apiClient.ts requestJson）。2 本まで
//   logout   : components/AppNav.tsx handleSignOut の POST /auth/logout
//   navPending : handleSignOut の navigate({ to: '/login' }) が URL を変えるまで
//   reload   : handleUnauthorized の window.location.assign('/login') による読み込み待ち
//   alert    : AppNav の「サインアウトできませんでした。」
//   server   : auth-gateway でセッションが有効か
//
// 読み込み（resetPage）で JS の状態は捨てられ、status は loading から始まる。
// setSession を呼ぶのは restoreSession だけで、restoreSession を呼ぶのは読み込み直後だけである。
module authSession {
  // true: main.tsx の BootstrapGate が、status が loading / unavailable の間 RouterProvider を描画しない（今のコード）
  const GATE: bool
  // true: gateway がサインアウトを処理した後に、応答が失敗として届くこと（タイムアウト・通信断）を許す
  const LOST_RESPONSE: bool
  // true: セッションが既に切れているときの POST /auth/logout を、gateway が失敗（!ok）で返すと仮定する
  const LOGOUT_WITHOUT_SESSION_FAILS: bool

  pure val REQS = Set("r1", "r2")
  pure val NO_REQS: str -> str = Map("r1" -> "none", "r2" -> "none")

  var server: bool
  var status: str
  var loc: str
  // idle / sent / 応答の値（authenticated / unauthenticated / unavailable）
  var restore: str
  // 要求ごとに none / sent / ok / 401
  var reqs: str -> str
  // idle / sent / 応答（ok / fail / failSignedOut）。failSignedOut は、失敗として届いたが gateway 側ではセッションが無い
  var logout: str
  var navPending: bool
  var reload: bool
  var alert: bool
  // 以下は性質を書くための記録（ghost）。コードには無い
  var cleared: bool          // この読み込みの中で clearSession が走った
  var overwrote: bool        // restoreSession の結果が loading 以外の status を上書きした
  var earlyRequest: bool     // status が loading の間に /api/* を送った
  var alertWrong: bool       // サインアウトできていたのに「サインアウトできませんでした」を出した

  // 画面（RouterProvider）が描画され、/_authenticated 配下のコンポーネントが要求を送れる
  val routerShown = if (GATE) (status == "authenticated" or status == "unauthenticated") else status != "unavailable"

  action keepGhosts = all { overwrote' = overwrote, earlyRequest' = earlyRequest, alertWrong' = alertWrong }

  // ページの読み込み。main.tsx bootstrap が描画してから restoreSession を始める
  action resetPage(l: str, s: bool): bool = all {
    server' = s, status' = "loading", loc' = l, restore' = "sent", reqs' = NO_REQS,
    logout' = "idle", navPending' = false, reload' = false, alert' = false, cleared' = false,
  }

  // 最初の読み込み。TLA+ への変換は init と step で同じ action を共有できないので、resetPage と同じ内容を書く
  action init = all {
    nondet l = Set("protected", "login").oneOf()
    nondet s = Set(true, false).oneOf()
    all {
      server' = s, status' = "loading", loc' = l, restore' = "sent", reqs' = NO_REQS,
      logout' = "idle", navPending' = false, reload' = false, alert' = false, cleared' = false,
    },
    overwrote' = false, earlyRequest' = false, alertWrong' = false,
  }

  // fetchSession: gateway が /auth/me に答える。unavailable は gateway の停止・タイムアウト
  action restoreAnswer = all {
    restore == "sent",
    nondet down = Set(true, false).oneOf()
    restore' = if (down) "unavailable" else if (server) "authenticated" else "unauthenticated",
    server' = server, status' = status, loc' = loc, reqs' = reqs, logout' = logout,
    navPending' = navPending, reload' = reload, alert' = alert, cleared' = cleared, keepGhosts,
  }

  // restoreSession の後半: setSession / setStatus。
  // gate が開くと router が初めて描画され、/_authenticated の beforeLoad が unauthenticated を /login へ送る
  action restoreApply = all {
    restore != "idle" and restore != "sent",
    status' = restore,
    loc' = if (restore == "unauthenticated" and loc == "protected") "login" else loc,
    restore' = "idle",
    overwrote' = (overwrote or status != "loading"),
    server' = server, reqs' = reqs, logout' = logout, navPending' = navPending, reload' = reload,
    alert' = alert, cleared' = cleared, earlyRequest' = earlyRequest, alertWrong' = alertWrong,
  }

  // 画面のコンポーネントが /api/* を送る。clearSession 後も URL が変わるまでは /_authenticated 配下が描画されたまま残る
  action sendRequest(r: str): bool = all {
    routerShown, loc == "protected", reqs.get(r) == "none",
    reqs' = reqs.set(r, "sent"),
    earlyRequest' = (earlyRequest or status == "loading"),
    server' = server, status' = status, loc' = loc, restore' = restore, logout' = logout,
    navPending' = navPending, reload' = reload, alert' = alert, cleared' = cleared,
    overwrote' = overwrote, alertWrong' = alertWrong,
  }

  // backend が gateway にセッションを問い合わせて答える
  action serverAnswer(r: str): bool = all {
    reqs.get(r) == "sent",
    reqs' = reqs.set(r, if (server) "ok" else "401"),
    server' = server, status' = status, loc' = loc, restore' = restore, logout' = logout,
    navPending' = navPending, reload' = reload, alert' = alert, cleared' = cleared, keepGhosts,
  }

  // requestJson: 401 なら handleUnauthorized が clearSession し、/login 以外なら読み込み直しを予約する
  action receive(r: str): bool = all {
    reqs.get(r) == "ok" or reqs.get(r) == "401",
    val unauthorized = reqs.get(r) == "401"
    all {
      reqs' = reqs.set(r, "none"),
      status' = if (unauthorized) "unauthenticated" else status,
      cleared' = (cleared or unauthorized),
      reload' = (reload or (unauthorized and loc != "login")),
    },
    server' = server, loc' = loc, restore' = restore, logout' = logout,
    navPending' = navPending, alert' = alert, keepGhosts,
  }

  // サインアウトのボタン。送信中は loading で押せない。押すと setFailed(false) で警告を消す
  action logoutClick = all {
    routerShown, loc == "protected", logout == "idle",
    logout' = "sent", alert' = false,
    server' = server, status' = status, loc' = loc, restore' = restore, reqs' = reqs,
    navPending' = navPending, reload' = reload, cleared' = cleared, keepGhosts,
  }

  // gateway が POST /auth/logout を処理する
  action logoutServer = all {
    logout == "sent",
    nondet outage = Set(true, false).oneOf()
    nondet lost = Set(true, false).oneOf()
    any {
      // 503 など、gateway が処理せずに失敗を返す。セッションが別の理由で切れていても、
      // クライアントには知りようがないので alertWrong の対象にしない
      all { outage, server' = server, logout' = "fail" },
      all {
        not(outage), server,
        server' = false,
        logout' = if (LOST_RESPONSE and lost) "failSignedOut" else "ok",
      },
      all {
        not(outage), not(server),
        server' = false,
        logout' = if (LOGOUT_WITHOUT_SESSION_FAILS) "failSignedOut" else "ok",
      },
    },
    status' = status, loc' = loc, restore' = restore, reqs' = reqs,
    navPending' = navPending, reload' = reload, alert' = alert, cleared' = cleared, keepGhosts,
  }

  // handleSignOut の応答処理。ok なら clearSession・queryClient.clear・navigate。失敗なら警告を出す
  action logoutReceive = all {
    logout == "ok" or logout == "fail" or logout == "failSignedOut",
    val ok = logout == "ok"
    all {
      status' = if (ok) "unauthenticated" else status,
      cleared' = (cleared or ok),
      navPending' = (navPending or ok),
      alert' = not(ok),
      alertWrong' = (alertWrong or logout == "failSignedOut"),
    },
    logout' = "idle",
    server' = server, loc' = loc, restore' = restore, reqs' = reqs, reload' = reload,
    overwrote' = overwrote, earlyRequest' = earlyRequest,
  }

  action navigateDone = all {
    navPending,
    loc' = "login", navPending' = false,
    server' = server, status' = status, restore' = restore, reqs' = reqs, logout' = logout,
    reload' = reload, alert' = alert, cleared' = cleared, keepGhosts,
  }

  // window.location.assign('/login') による読み込み。送信中の要求は捨てられる
  action reloadToLogin = all { reload, resetPage("login", server), keepGhosts }

  // 利用者の操作と外部の出来事
  action expire = all {
    server, server' = false,
    status' = status, loc' = loc, restore' = restore, reqs' = reqs, logout' = logout,
    navPending' = navPending, reload' = reload, alert' = alert, cleared' = cleared, keepGhosts,
  }
  // unavailable の「再試行」とブラウザの再読み込み
  action userReload = all { resetPage(loc, server), keepGhosts }
  // /login の「サインイン」: gateway で認証して /dashboard に戻る（ページの読み込み）
  action signIn = all { routerShown, loc == "login", resetPage("protected", true), keepGhosts }

  action step = any {
    restoreAnswer, restoreApply,
    nondet r = REQS.oneOf()
    any { sendRequest(r), serverAnswer(r), receive(r) },
    logoutClick, logoutServer, logoutReceive, navigateDone, reloadToLogin,
    expire, userReload, signIn,
  }

  // restoreSession の結果は、status が loading の間にだけ書かれる（401 やサインアウトの clearSession を上書きしない）
  val restoreNeverOverwrites = not(overwrote)
  // 同じ読み込みの中で一度 clearSession したら、authenticated に戻らない
  val noResurrection = cleared implies status != "authenticated"
  // セッションの復元が終わる前に /api/* を送らない
  val noRequestBeforeRestore = not(earlyRequest)
  // 通信も遷移も読み込み直しも終わったとき、未認証なら /login にいる
  val quiescentUnauthenticatedOnLogin =
    (restore == "idle" and REQS.forall(r => reqs.get(r) == "none") and logout == "idle"
      and not(navPending) and not(reload) and status == "unauthenticated") implies loc == "login"
  // 「サインアウトできませんでした」を出すのは、gateway のセッションが実際に残っているときだけ
  val logoutAlertIsTrue = not(alertWrong)
}

// 検査の構成。どの構成でどの性質を検査し、何を期待するかは check.sh の expectations にある
module current { import authSession(GATE = true, LOST_RESPONSE = false, LOGOUT_WITHOUT_SESSION_FAILS = false).* }
module lostResponse { import authSession(GATE = true, LOST_RESPONSE = true, LOGOUT_WITHOUT_SESSION_FAILS = false).* }
module expiredLogout { import authSession(GATE = true, LOST_RESPONSE = false, LOGOUT_WITHOUT_SESSION_FAILS = true).* }
module noGate { import authSession(GATE = false, LOST_RESPONSE = true, LOGOUT_WITHOUT_SESSION_FAILS = true).* }

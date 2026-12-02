// 詳細画面の編集ダイアログの保存（顧客・案件の詳細 route）のモデル。
//
// 対応するコード（顧客。案件の routes/_authenticated/deals/$dealId/route.tsx も同じ形）
//   route     : routes/_authenticated/customers/$customerId/route.tsx の Route.useParams().customerId
//   comp      : CustomerDetailRoute のインスタンス。route の remountDeps が customerId を返すので、
//               customerId が変わるとインスタンスは作り直される（@tanstack/react-router の Match.tsx）。
//               詳細へのリンクは一覧（CustomerTable.tsx）にしか無いが、ブラウザの履歴メニューで
//               一覧を挟まずに別の顧客の詳細へ直接移れる。そのとき一覧の route は描画されない
//   opened    : useDisclosure の opened。Modal は opened のときだけ CustomerForm を描画する
//   session   : modalSession.current。open と close が 1 増やす
//   formOwner : CustomerForm の useForm が defaultValues に取った顧客。defaultValues は初回の描画でだけ読まれ、
//               initialValues が後で変わってもフォームの値は変わらない
//   error     : submitError。CustomerForm が alert で出す
//   saves     : handleUpdate が発行した PUT（features/customers/api/mutations.ts の useUpdateCustomer）
//   server    : バックエンドが保存している顧客。値はその内容を入力した顧客の ID
//
// handleUpdate は送信時の customerId と modalSession を閉包に持つ。
// 応答の後、session が今の modalSession.current と一致するときだけ close か setSubmitError を呼ぶ。
// 別のインスタンスの閉包が呼ぶ close と setSubmitError は、今の画面に効かない。
module formSaveSession {
  // true: 別の顧客の詳細へ移るとインスタンスを作り直す（route の remountDeps が customerId を返す）。
  //       false は remountDeps が無いときで、詳細の CustomerDetailRoute とフォームがそのまま残る
  const REMOUNT_ON_PARAM: bool
  // true: 応答の反映を session の一致で絞る（handleUpdate の session === modalSession.current）
  const SESSION_GATE: bool

  type Save = { target: str, values: str, session: int, comp: int }
  type Err = { shown: bool, target: str, session: int }

  // c1・c2 はシードの 2 顧客に当たる
  pure val IDS = Set("c1", "c2")
  // 状態を有限にするための session の境界。open と close がそれぞれ 1 増やすので、
  // 1 インスタンスで開けるのは 2 回まで（open・close・open・close で 4 になり、3 回目の open は無い）
  pure val MAX_SESSION = 4
  pure val MAX_COMP = 2
  pure val NO_ERROR: Err = { shown: false, target: "", session: 0 }

  var route: str
  var comp: int
  var opened: bool
  var session: int
  var formOwner: str
  var error: Err
  var saves: Set[Save]
  var server: str -> str

  action init = all {
    route' = "c1", comp' = 0, opened' = false, session' = 0, formOwner' = "c1",
    error' = NO_ERROR, saves' = Set(), server' = Map("c1" -> "c1", "c2" -> "c2"),
  }

  // updateCustomer.isPending: このインスタンスの useUpdateCustomer で応答を待つ保存がある
  def submitting: bool = saves.exists(s => s.comp == comp)

  // 別の顧客の詳細へ移る。一覧を通る移動は一覧の route がインスタンスを消すので、作り直しと同じになる。
  // 履歴メニューで詳細へ直接移る移動は、remountDeps があるときだけ作り直す。
  // 移り先がキャッシュに無いと読み込み中の表示でフォームが外れるが、キャッシュがあれば残るので、残る側を扱う
  action navigate(dest: str): bool = all {
    dest != route,
    route' = dest,
    if (REMOUNT_ON_PARAM) all {
      comp < MAX_COMP,
      comp' = comp + 1, opened' = false, session' = 0, error' = NO_ERROR,
    } else all {
      comp' = comp, opened' = opened, session' = session, error' = error,
    },
    formOwner' = formOwner, saves' = saves, server' = server,
  }

  // 「編集」ボタンの open
  action open: bool = all {
    not(opened), session < MAX_SESSION,
    opened' = true, session' = session + 1, error' = NO_ERROR, formOwner' = route,
    route' = route, comp' = comp, saves' = saves, server' = server,
  }

  // Modal の onClose（× ボタン・Esc・背景のクリック）と、保存成功時の close
  action close: bool = all {
    opened,
    opened' = false, session' = session + 1, error' = NO_ERROR,
    route' = route, comp' = comp, formOwner' = formOwner, saves' = saves, server' = server,
  }

  // CustomerForm の「保存」。loading={isSubmitting} の間は押せない
  action submit: bool = all {
    opened, not(submitting),
    saves' = saves.union(Set({ target: route, values: formOwner, session: session, comp: comp })),
    route' = route, comp' = comp, opened' = opened, session' = session, formOwner' = formOwner,
    error' = error, server' = server,
  }

  def applies(s: Save): bool = s.comp == comp and (not(SESSION_GATE) or s.session == session)

  action respondOk(s: Save): bool = all {
    server' = server.set(s.target, s.values),
    saves' = saves.exclude(Set(s)),
    if (applies(s) and opened)
      all { opened' = false, session' = session + 1, error' = NO_ERROR }
    else all { opened' = opened, session' = session, error' = error },
    route' = route, comp' = comp, formOwner' = formOwner,
  }

  action respondFail(s: Save): bool = all {
    saves' = saves.exclude(Set(s)),
    error' = if (applies(s)) { shown: true, target: s.target, session: s.session } else error,
    route' = route, comp' = comp, opened' = opened, session' = session, formOwner' = formOwner,
    server' = server,
  }

  action step = any {
    nondet dest = IDS.oneOf()
    navigate(dest),
    open, close, submit,
    all {
      saves.size() > 0,
      nondet s = saves.oneOf()
      any { respondOk(s), respondFail(s) },
    },
  }

  // 保存は、ダイアログに入力した顧客の値を、その顧客にだけ書く
  val noCrossWrite = IDS.forall(id => server.get(id) == id)
  // 開いているダイアログに出る保存エラーは、いま開いているダイアログで送った、画面の顧客の保存のものである
  val errorFromOpenForm =
    (opened and error.shown) implies (error.target == route and error.session == session)
}

// 検査の構成。どの構成でどの性質を検査し、何を期待するかは check.sh の expectations にある
module current { import formSaveSession(REMOUNT_ON_PARAM = true, SESSION_GATE = true).* }
// remountDeps を外した変種（この修正の前のコード）。履歴メニューでの直接の移動で破れる
module noRemount { import formSaveSession(REMOUNT_ON_PARAM = false, SESSION_GATE = true).* }
// current から session の照合を外した変種。性質が照合の欠落を検出できることを示す
module noGate { import formSaveSession(REMOUNT_ON_PARAM = true, SESSION_GATE = false).* }

---
name: verify-list-url
description: 顧客・案件・請求書の一覧で、URL の検索・ソート・ページと一覧の取得（keepPreviousData の仮のデータ、古い応答、範囲外ページを末尾へ移す outOfRangeLastPage、作成・削除後の invalidate）を Quint のモデルと TLC で全状態検査する。lib/pagination.ts、各一覧 route の outOfRangeLastPage と Navigate、features/{customers,deals,invoices}/api の一覧 query と mutation の invalidate、types/queryKeys.ts、queryClient の既定値、@tanstack/react-query の版に触れる変更で使う。
---

# verify-list-url

一覧の URL を素早く変えたときと、作成・削除が取得と重なったときに、画面に出る一覧と URL のページがどうなるかを検査する。モデルは `formal/list-url/listUrl.qnt`（Quint）にあり、コードの各部分との対応はその冒頭に書いてある。検査は `quint verify --backend tlc` で TLC が全状態をたどる。

対象は `outOfRangeLastPage` を使う顧客・案件・請求書の 3 一覧である。チケット一覧（`features/tickets`）は別の仕組みでページを補正しており、対象外である。

## 何を保証するか

| 性質（Quint の名前） | 平易な言い方 | 破れたときの害 |
| --- | --- | --- |
| `unmarkedRowsMatchRequest` | 古い応答が、今の検索・ソート・ページの結果として印なしで出ない。前の条件の行を出すときは「更新中」の表示（`aria-busy`・半透明）が付く | 利用者は前の条件の行を今の条件の結果と信じる |
| `redirectMovesBackward` | 末尾ページへの移動は、要求ページより前で 1 以上のページへ向かう | 移動が往復して止まらない、または 0 ページへ移る |
| `redirectOnlyWhenOutOfRange` | 末尾ページへの移動は、その時点でサーバー上でも要求ページが範囲外のときだけ起きる | 実在するページを開いたのに、前のページへ黙って移される |
| `settledPageInRange` | 取得も作成・削除も終わり取得エラーも無いとき、URL のページはサーバー上の範囲内にある | 範囲外の空のページが「見つかりません」と出たまま残る |
| `settledTotalMatchesServer` | 同じとき、一覧の件数（最終ページ）はサーバーの今の件数と一致する | 削除した行や、作成前の件数が出たまま残る |
| `noWrongRedirectFromInvalidatedData` | 誤った移動（サーバー上では範囲内のページからの移動）は、作成・削除の後に取り直せていない件数を根拠にしては起きない | 取り直しの失敗で、実在するページから黙って移される |

「末尾ページへの移動」は、route が `outOfRangeLastPage` の値で `<Navigate replace>` を描き、URL の `page` を置き換えることを指す。移動を描いている途中の状態（モデルの `redirectDue`）では一覧が見えないので、後ろの 2 性質はその状態を除いて見る。

## 実行

```sh
formal/list-url/check.sh
```

構成と性質の組を期待値と照合し、全部 `ok` なら exit 0 を返す。Quint は `pnpm dlx` で 0.33.1 に固定して取得する。初回は Quint が Apalache の配布物と Rust の評価器を `~/.quint/` に取得する。TLC 用の Java は `mise exec` で Temurin 21 を使い、グローバルの mise 設定は変えない。全部で数分かかる。

| 構成（Quint の module） | 前提 | 期待値 |
| --- | --- | --- |
| `reliable` | 今のコードとライブラリのとおり。取得の失敗も応答の喪失も無い。絞り込み 2 種・ページ 1〜2 | `unmarkedRowsMatchRequest`・`redirectMovesBackward`・`noWrongRedirectFromInvalidatedData` が成り立つ。`settledTotalMatchesServer`・`settledPageInRange` は B1 で、`redirectOnlyWhenOutOfRange` は B3 で破れる |
| `chain` | `reliable` を絞り込み 1 種・ページ 1〜3 にしたもの | `unmarkedRowsMatchRequest`・`redirectMovesBackward` が成り立つ（移動の連鎖を含む） |
| `noShare` | invalidate がデータの無い取得も取り消して取り直すと仮定する（B1 を除く） | `redirectOnlyWhenOutOfRange` 以外が成り立つ。`redirectOnlyWhenOutOfRange` は B3 で破れる |
| `fetchFailures` | `noShare` に、取得が retry 後も失敗することを足す | `noWrongRedirectFromInvalidatedData` が B2 で破れる。`settledPageInRange`・`settledTotalMatchesServer` は成り立つ |
| `lostResponse` | `noShare` に、作成・削除がサーバーで保存された後に応答が失敗として届くことを足す | `settledPageInRange`・`settledTotalMatchesServer` が B4 で破れる |

破れる組は、見つかった不具合を `violated` として期待値に固定している。直したら期待値を `pass` に変える。

`verify` は実行のたびに、Apalache が同梱する protobuf についての脆弱性警告を出す。検査の結果には関係しない。

`verify` は実行中に Apalache のサーバーをポート 8822 で開く。別の worktree の検査と同時に走らせると `Address already in use` で失敗し、`check.sh` はその組を `error` と出す。`error` の組は、他の検査が終わってから流し直す。

## 反例の読み方

- `formal/list-url/check.sh <module> <invariant>`: TLC の反例。性質を破る最短の手順になる。変数名は `<module>_listUrl_<変数>` の形で出る。各一歩の action 名（`navigate`・`serve`・`deliver` など）が `State n:` の行に出る
- `formal/list-url/check.sh --trace <module> <invariant>`: 模擬実行の反例。最短とは限らないが、各一歩に `mbt::actionTaken` と `mbt::nondetPicks` が付く
- `formal/list-url/check.sh --typecheck`: モデルを直した後の型検査

報告では、反例を利用者の操作と通信の出来事の手順に直して書く。action とコードの対応は、下の「変更が対象に触れるかの判断」の表にある。

## 見つけた不具合（未修正）

次の 4 件は形式検査で見つかり、2026-12-02 時点で直していない。product code の修正は依頼者の判断を待っている。

**B1: 一覧の初回取得の途中で作成・削除すると、保存前の一覧が新鮮なデータとして最長 60 秒残る。** `reliable/settledTotalMatchesServer`（6 状態）。最も影響が大きい。

1. 利用者が、まだ一度も取得していない条件の一覧を開く。ページ送り・検索語の入力・並び替えのどれでもよい。取得が通信中の間、一覧は前の条件の行を半透明で出す
2. サーバーがその取得を処理し、保存前の件数と行を読む
3. 応答が届く前に、利用者が顧客を作成する。半透明の行の削除ボタンから削除してもよい。どちらのボタンも仮のデータの間は押せる
4. 作成の `onSuccess` が `invalidateQueries` を呼ぶ。表示中の query にはデータがまだ無いので、`Query.fetch` は実行中の取得を取り消さずに共有する
5. 2 の応答が届き、成功として置かれる。invalidate の印も消え、`staleTime` の 60 秒間は再取得されない

害: 作成した行が一覧に出ず、削除した行が一覧に残る。件数とページ数も保存前のままになる。残った行をもう一度削除すると、存在しない行の削除になり失敗すると考えられる（未確認）。末尾ページへの移動も起きない（`settledPageInRange` の反例も同じ根本原因である）。

`@tanstack/query-core` 5.108.4 の `Query.fetch` は、データが無い取得を `cancelRefetch` でも取り消さない（`query.ts` の `this.state.data !== undefined && fetchOptions?.cancelRefetch` の分岐）。この挙動は、`QueryObserver` と `invalidateQueries` だけの一時的な Vitest で確かめた。invalidate の後も保存前の値が `isStale: false`・`isFetching: false` で残った。画面操作での再現は行っていない。

**B2: 取り直しが失敗すると、作成前の件数を根拠に、実在するページから黙って前のページへ移す。** `fetchFailures/noWrongRedirectFromInvalidatedData`（11 状態）。

1. 件数が 1 ページ分のとき、2 ページ目を開く。末尾ページへの移動で 1 ページ目へ戻る。2 ページ目の取得結果（行 0 件、1 ページ分の件数）は cache に残る
2. 顧客を作成し、件数が 2 ページ分になる。invalidate で全ページの cache に印が付く
3. ページ送りで 2 ページ目を開く。取り直しの間は cache の古い結果が出て、一覧は「顧客が見つかりません」になる。この表示に更新中の印は付かない
4. 取り直しが retry 後も失敗する。`isFetching` が false になり、`outOfRangeLastPage` が古い件数で 1 を返す

害: 実在する 2 ページ目を開けず、1 ページ目へ戻される。2 ページ目の古い結果は行が 0 件なので、`failedToRefresh` は false で「一覧を更新できませんでした」も出ない。

**B3: 作成の応答より先に、作成前の件数の応答が届くと、実在するページから前のページへ移す。** `reliable/redirectOnlyWhenOutOfRange`・`noShare/redirectOnlyWhenOutOfRange`（7 状態）。

1. 件数が 1 ページ分のとき、URL の直接入力かブラウザの戻るで 2 ページ目を開く。取得が通信中になる
2. サーバーがその取得を処理し、1 ページ分の件数を読む
3. 利用者が顧客を作成し、サーバーが保存して件数が 2 ページ分になる
4. 作成の応答より先に 2 の応答が届き、1 ページ目へ移される。その後の invalidate は 1 ページ目だけを取り直す

害は小さい。ページ送りには 2 ページ目が出るので、利用者は開き直せる。範囲外のページを開いた直後に作成する手順が要るので、起きにくい。

**B4: 作成・削除がサーバーで保存された後に応答が失敗すると、一覧は保存前のまま残る。** `lostResponse/settledTotalMatchesServer`（6 状態）。タイムアウトや通信断で起きる。invalidate は `onSuccess` にだけあり、失敗の応答では一覧を取り直さない。削除なら「削除できませんでした」が出たまま行が残る。やり直しても、存在しない行の削除として失敗し続けると考えられる（未確認）。タスクボードの F2（verify-kanban-move）と同じ形である。

## 変更が対象に触れるかの判断

次のどれかに触れたら、この検査を実行する。

| ファイル | 関数・箇所 | モデルの対応 |
| --- | --- | --- |
| `apps/web/src/lib/pagination.ts` | `toListRequest`・`outOfRangeLastPage`・`pageCount` | `url`・`redirectDue`・`redirect` |
| `apps/web/src/lib/listSearchSchema.ts` | `page` の検証（2 以上だけ残す） | `PAGES` |
| `apps/web/src/routes/_authenticated/{customers,deals,invoices}/route.tsx` | `outOfRangeLastPage` と `<Navigate replace>`・`pageToShow` | `redirect`・`shownKey` |
| `apps/web/src/features/{customers,deals,invoices}/components/*Table.tsx` | 検索欄・列見出し・`ListPagination` の `navigate`（条件を変えると `page` を消す） | `navigate` |
| `apps/web/src/features/{customers,deals,invoices}/api/queries.ts` | `use*Page` の `queryKey`・`placeholderData: keepPreviousData`・`signal` | `cache`・`ph`・`switchCache` の取り消し |
| `apps/web/src/features/{customers,deals,invoices}/api/mutations.ts` | `onSuccess` の `invalidateQueries({ queryKey: *Keys.all })` | `mutCommit`・`mutInvalidate`・`mutLost` |
| `apps/web/src/types/queryKeys.ts` | `page` が request を key に含むこと | `cache` の key |
| `apps/web/src/lib/queryClient.ts` | `staleTime`・`retry` | `age`・`focus`・`fetchFail` |
| `pnpm-lock.yaml` | `@tanstack/query-core` の版（5.108.4 で確認） | `nextPh` の memoize、`switchCache` の `cancel({ revert: true })`、`mutInvalidate` の取得の共有（`SHARE_INITIAL_FETCH`） |

## 変更したときの手順

1. 差分を上の表と突き合わせ、モデルのどの action が変わるかを決める
2. 意図した変更なら、同じ変更をモデルに入れる。1 回の `await` を挟む処理は、モデルでも別の action に分ける
3. `formal/list-url/check.sh` を実行する
4. `FAIL` なら反例を読み、次のどちらかを判定する
   - 実際のバグ: 反例の手順をコードで再現できる。性質やモデルを弱めて通さず、手順をそのまま報告する
   - モデルの誤り: 反例の手順に、コードでは起きない一歩がある。その一歩に当たるコードの行を示してからモデルを直す
5. B1〜B4 を直したら、モデルにも同じ修正を入れ、該当する組の期待値を `pass` に変えて流す。B1 を直したら `SHARE_INITIAL_FETCH` の構成分けも見直す
6. コードとモデルの対応を確かめ終えたら、下の「同期した commit」を進める

## 範囲と仮定

- 絞り込み（検索語・並び順・表示件数・期限超過の組）2 種とページ 1〜2 の全状態を検査する。`chain` だけページ 1〜3 で、移動の連鎖を含める
- 絞り込みの違いは「別の request で、件数が別に動く」ことだけを表す。検索語の中身や並び順の正しさは検査しない
- 書き手はこの画面 1 つだけ。他の利用者の同時編集はモデルに無い。他の利用者の変更は invalidate を伴わないので、`lostResponse` と同じ形で一覧が古くなると考えられる（未検査）
- `unmarkedRowsMatchRequest` は、queryKey が request を含み、古い request の応答が別の entry に入る構造からほぼ直接従う。queryKey から request の一部を外す変更や、`placeholderData` を変える変更で意味を持つ
- 作成・削除・更新はまとめて「サーバーの件数を変え、成功の応答で list の queryKey 全体を invalidate する」一歩として扱う
- `gcTime`（既定 5 分）による cache の破棄はモデルに無い。破棄された request は「データの無い request」に戻るので、B1 の入口が増える方向に働くと考えられる
- 請求書の `today`（日付が変わると queryKey が変わる）はモデルに無い
- 仮のデータを出している間の `ListPagination` は、仮のデータの `page` と件数で描かれる。「次のページ」は仮のデータのページを基準に動く。この表示は「更新中」の印の下にあるので、性質の対象外にしている

## 同期した commit

`8c50041`（2026-11-30、#138(タスク移動の保存失敗時の巻き戻しと反映遅れの修正)）。上の表のファイルについて、この commit でモデルとの対応を確かめた。表のファイルがこの commit より後に変わっていたら、`git log 8c50041..HEAD -- <表のファイル>` で差分を読み、モデルを見直す。見直してから、この行の commit を進める。

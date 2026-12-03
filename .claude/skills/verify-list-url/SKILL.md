---
name: verify-list-url
description: 顧客・案件・請求書の一覧で、URL の検索・ソート・ページと一覧の取得（keepPreviousData の仮のデータ、古い応答、範囲外ページを末尾へ移す outOfRangeLastPage、作成・削除後の取り直し）を Quint のモデルと TLC で全状態検査する。lib/pagination.ts、lib/refetchAfterWrite.ts、各一覧 route の outOfRangeLastPage・useIsMutating と Navigate、features/{customers,deals,invoices}/api の一覧 query と mutation の onSettled・mutationKey、types/queryKeys.ts、queryClient の既定値、@tanstack/react-query の版に触れる変更で使う。
---

# verify-list-url

一覧の URL を素早く変えたときと、作成・削除が取得と重なったときに、画面に出る一覧と URL のページがどうなるかを検査する。モデルは `formal/list-url/listUrl.qnt`（Quint）にあり、コードの各部分との対応はその冒頭に書いてある。検査は `quint verify --backend tlc` で TLC が全状態をたどる。

対象は `outOfRangeLastPage` を使う顧客・案件・請求書の 3 一覧である。チケット一覧（`features/tickets`）は別の仕組みでページを補正しており、対象外である。

## 何を保証するか

| 性質（Quint の名前） | 平易な言い方 | 破れたときの害 |
| --- | --- | --- |
| `unmarkedRowsMatchRequest` | 古い応答が、今の検索・ソート・ページの結果として印なしで出ない。前の条件の行を出すときは「更新中」の表示（`aria-busy`・半透明）が付く。各 entry が記録した「データを返した request」（`src`）で判定する | 利用者は前の条件の行を今の条件の結果と信じる |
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
| `reliable` | 今のコードとライブラリのとおり。取得の失敗も応答の喪失も無い。絞り込み 2 種・ページ 1〜2 | 6 性質すべてが成り立つ |
| `chain` | `reliable` を絞り込み 1 種・ページ 1〜3 にしたもの | `unmarkedRowsMatchRequest`・`redirectMovesBackward`・`redirectOnlyWhenOutOfRange` が成り立つ（移動の連鎖を含む） |
| `fetchFailures` | `reliable` に、取得が retry 後も失敗することを足す | `redirectMovesBackward` 以外の 5 性質が成り立つ |
| `lostResponse` | `reliable` に、作成・削除がサーバーで保存された後に応答が失敗として届くことを足す | `redirectOnlyWhenOutOfRange`・`settledPageInRange`・`settledTotalMatchesServer` が成り立つ |
| `pageNotInKey` | 回帰の検出用。queryKey から `page` を外し（`KEY_HAS_PAGE = false`）、ページ違いの request が同じ entry を共有する。絞り込み 1 種・ページ 1〜2 | `unmarkedRowsMatchRequest` が破れる（`violated`） |

`pageNotInKey` 以外の期待値はすべて `pass` である。`pageNotInKey` は、性質が queryKey の回帰を検出できることを確かめる組で、`violated` が正しい。反例は「1 ページ目の取得中に 2 ページ目へ移ると、1 ページ目の応答が印なしで 2 ページ目として出る」である。新しい不具合が見つかって直さずに残すときは、その組を `violated` として期待値に固定し、下の「直した不具合」と同じ形で手順を書く。

`verify` は実行のたびに、Apalache が同梱する protobuf についての脆弱性警告を出す。検査の結果には関係しない。

`verify` は実行中に Apalache のサーバーをポート 8822 で開く。別の worktree の検査と同時に走らせると `Address already in use` で失敗し、`check.sh` はその組を `error` と出す。`error` の組は、他の検査が終わってから流し直す。

## 反例の読み方

- `formal/list-url/check.sh <module> <invariant>`: TLC の反例。性質を破る最短の手順になる。変数名は `<module>_listUrl_<変数>` の形で出る。各一歩の action 名（`navigate`・`serve`・`deliver` など）が `State n:` の行に出る
- `formal/list-url/check.sh --trace <module> <invariant>`: 模擬実行の反例。最短とは限らないが、各一歩に `mbt::actionTaken` と `mbt::nondetPicks` が付く
- `formal/list-url/check.sh --typecheck`: モデルを直した後の型検査

報告では、反例を利用者の操作と通信の出来事の手順に直して書く。action とコードの対応は、下の「変更が対象に触れるかの判断」の表にある。

## 直した不具合

次の 4 件は形式検査で見つけ、2026-12-02 に直した。どれも `apps/web/src/features/customers/components/listAfterWrite.test.tsx` に、顧客一覧での再現テストがある。修正を戻すと、括弧内の組が `violated` に戻る。

| 不具合 | 修正 |
| --- | --- |
| B1: 一覧の初回取得の途中で作成・削除すると、保存前の一覧が新鮮なデータとして最長 60 秒残る（`reliable/settledTotalMatchesServer`・`settledPageInRange`） | mutation が `refetchAfterWrite` で、`invalidateQueries` の前に `cancelQueries` を呼ぶ |
| B2: 作成後の取り直しが失敗すると、古い件数を根拠に、実在するページから黙って前のページへ移す（`fetchFailures/noWrongRedirectFromInvalidatedData`） | `outOfRangeLastPage` は `isError` のとき移動先を返さない。一覧は「読み込めませんでした」を出す |
| B3: 作成の応答より先に作成前の件数の応答が届くと、実在するページから前のページへ移す（`reliable/redirectOnlyWhenOutOfRange`） | mutation に一覧の `mutationKey` を付け、route が `useIsMutating` で保存中を見て、保存中は移さない |
| B4: 作成・削除がサーバーで保存された後に応答が失敗すると、一覧は保存前のまま残る（`lostResponse/settledTotalMatchesServer`） | 取り直しを `onSuccess` から `onSettled` へ移し、成否によらず取り直す |

B1 の原因は `@tanstack/query-core` 5.108.4 の `Query.fetch` にある。データが無い実行中の取得は、`cancelRefetch` でも取り消されずに共有される（`query.ts` の `this.state.data !== undefined && fetchOptions?.cancelRefetch` の分岐）。`invalidateQueries` だけに戻すと再発する。

B2・B3 の修正の間、範囲外のページは「見つかりません」か「読み込めませんでした」のまま残る。保存が終わるか取り直しが成功すると、末尾ページへ移る。

## 変更が対象に触れるかの判断

次のどれかに触れたら、この検査を実行する。

| ファイル | 関数・箇所 | モデルの対応 |
| --- | --- | --- |
| `apps/web/src/lib/pagination.ts` | `toListRequest`・`outOfRangeLastPage`・`pageCount` | `url`・`redirectDue`・`redirect` |
| `apps/web/src/lib/listSearchSchema.ts` | `page` の検証（2 以上だけ残す） | `PAGES` |
| `apps/web/src/routes/_authenticated/{customers,deals,invoices}/route.tsx` | `outOfRangeLastPage` と `<Navigate replace>`・`useIsMutating`・`pageToShow` | `redirectDue`・`redirect`・`shownKey` |
| `apps/web/src/features/{customers,deals,invoices}/components/*Table.tsx` | 検索欄・列見出し・`ListPagination` の `navigate`（条件を変えると `page` を消す） | `navigate` |
| `apps/web/src/features/{customers,deals,invoices}/api/queries.ts` | `use*Page` の `queryKey`・`placeholderData: keepPreviousData`・`signal` | `cache`・`ph`・`switchCache` の取り消し |
| `apps/web/src/features/{customers,deals,invoices}/api/mutations.ts` | `mutationKey: *Keys.all`・`onSettled` の `refetchAfterWrite(queryClient, *Keys.all)` | `mut`・`mutCommit`・`settleMutation` |
| `apps/web/src/lib/refetchAfterWrite.ts` | `cancelQueries` の後に `invalidateQueries` | `settleMutation` |
| `apps/web/src/types/queryKeys.ts` | `page` が request を key に含むこと | `cache` の key（`slot`・`KEY_HAS_PAGE`） |
| `apps/web/src/lib/queryClient.ts` | `staleTime`・`retry` | `age`・`focus`・`fetchFail` |
| `pnpm-lock.yaml` | `@tanstack/query-core` の版（5.108.4 で確認） | `nextPh` の memoize、`switchCache` の `cancel({ revert: true })`、`settleMutation` が `cancelQueries` を要すること（データの無い取得の共有） |

## 変更したときの手順

1. 差分を上の表と突き合わせ、モデルのどの action が変わるかを決める
2. 意図した変更なら、同じ変更をモデルに入れる。1 回の `await` を挟む処理は、モデルでも別の action に分ける
3. `formal/list-url/check.sh` を実行する
4. `FAIL` なら反例を読み、次のどちらかを判定する
   - 実際のバグ: 反例の手順をコードで再現できる。性質やモデルを弱めて通さず、手順をそのまま報告する
   - モデルの誤り: 反例の手順に、コードでは起きない一歩がある。その一歩に当たるコードの行を示してからモデルを直す
5. 実際のバグを直したら、モデルにも同じ修正を入れ、該当する組の期待値を `pass` に変えて流す
6. コードとモデルの対応を確かめ終えたら、下の「同期した commit」を進める

## 範囲と仮定

- 絞り込み（検索語・並び順・表示件数・期限超過の組）2 種とページ 1〜2 の全状態を検査する。`chain` だけページ 1〜3 で、移動の連鎖を含める
- 絞り込みの違いは「別の request で、件数が別に動く」ことだけを表す。検索語の中身や並び順の正しさは検査しない
- 書き手はこの画面 1 つだけ。他の利用者の同時編集はモデルに無い。他の利用者の変更は取り直しを伴わないので、`staleTime` の間は一覧が古いままになる（未検査）
- `unmarkedRowsMatchRequest` は、queryKey が request を含み、古い request の応答が別の entry に入る構造からほぼ直接従う。queryKey から request の一部を外す変更や、`placeholderData` を変える変更で意味を持つ
- queryKey の回帰として表すのは `page` を外す場合（`pageNotInKey`）だけである。検索語など他の部分を外す変更は、`slot` を同じ形で変えてから検査する
- 作成・削除・更新はまとめて「サーバーの件数を変え、応答の後に list の queryKey 全体を取り直す」一歩として扱う。同時に走る保存は 1 件までにしている
- サーバーが保存を拒んだ応答（件数が変わらない失敗）はモデルに無い。取り直しは成功と同じく走るので、性質には効かないと考えられる
- モデルは取り直しを始めた時点で保存中を終える（`mut` を `"none"` にする）。実際の `useIsMutating` は取り直しの終わりまで 0 にならないので、モデルは末尾ページへの移動を実際より早く許す。移動についての性質は、実際より厳しい条件で確かめている
- `gcTime`（既定 5 分）による cache の破棄はモデルに無い。破棄された request は「データの無い request」に戻る
- 請求書の `today`（日付が変わると queryKey が変わる）はモデルに無い
- 仮のデータを出している間の `ListPagination` は、仮のデータの `page` と件数で描かれる。「次のページ」は仮のデータのページを基準に動く。この表示は「更新中」の印の下にあるので、性質の対象外にしている

## 同期した commit

`8bd85bf`（2026-12-03、`unmarkedRowsMatchRequest` を取得元で判定する変更）。上の表のファイルについて、この commit でモデルとの対応を確かめた。表のファイルがこの commit より後に変わっていたら、`git log 8bd85bf..HEAD -- <表のファイル>` で差分を読み、モデルを見直す。見直してから、この行の commit を進める。

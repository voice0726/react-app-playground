---
name: verify-invoice-status
description: 請求書の状態遷移（詳細画面の InvoiceStatusTransition の requestGeneration と遷移ボタン、一覧の useInvoiceBulkActions による一括変更）を Quint のモデルと TLC で全状態検査する。apps/web/src/features/invoices の遷移・一括変更・mutation・query、invoices の route、getNextStatus、queryClient の既定値、請求書 API の状態遷移の規則（MSW ハンドラ・バックエンド）、@tanstack/react-query の版に触れる変更で使う。
---

# verify-invoice-status

請求書の状態を進める 2 つの操作について、要求・応答・一覧と詳細の取り直し・画面の移動のあらゆる順序を検査する。2 つの操作は、詳細画面の「→ 送付済み」「→ 支払済み」ボタンと、一覧画面の一括変更である。

モデルは `formal/invoice-status/invoiceStatus.qnt`（Quint）にある。コードの各部分との対応は、モデルの冒頭に書いてある。検査は `quint verify --backend tlc` で、TLC が全状態をたどる。

## 何を保証するか

| 性質（Quint の名前） | 平易な言い方 | 破れたときの害 |
| --- | --- | --- |
| `noUnintendedStep` | サーバーで状態が変わるのは、利用者が画面で見ていた状態からその次の状態へだけ | 1 回の操作で下書きが支払済みまで進む。または見ていない状態から動く |
| `atMostOneBulkPerMount` | 一覧の同じマウントで、一括変更の要求は同時に 1 本まで | 結果のメッセージが別の要求の結果で上書きされる |
| `advancePendingMatchesLatest` | 遷移ボタンの loading は、最新の世代の要求が処理中のときに限り出る | ボタンが回り続けて押せない。または処理中に押せる |
| `advanceErrorOnlyAfterLatest` | 遷移の失敗表示は、最新の世代の要求が終わった後にだけ出る | 古い要求の失敗が、処理中の新しい要求に重なって出る |
| `errorAlertTruthfulAfterFetch` | 一覧と詳細の取得が終わっている間、「更新できませんでした」「一括変更できませんでした」が出ているなら、その要求はサーバーで保存されていない | 保存できたのに失敗と伝わる |
| `quiescentListMatchesServer` | 要求も取得も終わり、古い印も読み込みエラーも無いとき、一覧の表示はサーバーと一致する | 利用者は古い状態を正しいと信じる |
| `quiescentDetailMatchesServer` | 同じ条件で、詳細の表示はサーバーと一致する | 同上 |

`allProperties` は上の 7 つの論理積である。`check.sh` は検査の回数を減らすためにこれを使う。途中の論理積として、`alwaysSafe`（`noUnintendedStep`〜`advanceErrorOnlyAfterLatest`）と `viewsMatchServer`（残りの 3 つ）もある。

次の 2 つは、許容すると決めた挙動を示す性質で、破れることを期待している（「許容している挙動」の I2・I3）。

| 性質（Quint の名前） | 平易な言い方 |
| --- | --- |
| `bulkFailureReported` | 一括変更が失敗し、対象に変更前の状態のままのものが残るなら、利用者に失敗のメッセージが届く |
| `errorAlertTruthful` | `errorAlertTruthfulAfterFetch` から「取得が終わっている間」の条件を外したもの。取り直しの途中でも、失敗表示は事実と合う |

一括変更が通信の失敗で終わったときの「通信に失敗したため、変更が保存されたか確認できませんでした。」は、保存されたとも失敗したとも言わない。そのため `errorAlertTruthful` の対象外である（モデルでは `result` の `unknown`）。

## 実行

```sh
formal/invoice-status/check.sh
```

構成と性質の組 3 個を期待値と照合し、全部 `ok` なら exit 0 を返す。2026-12-03 の計測では全体で約 2 分 20 秒かかった。最も大きい `faults/allProperties` は約 1,970 万状態になる。

道具は `verify-kanban-move` と同じである。Quint は `pnpm dlx` で 0.33.1 に固定し、TLC 用の Java は `mise exec` で Temurin 21 を使う。TLC を選んだのは、2 件 × 3 状態の有限な状態空間を全部たどれば、反例が最短の手順で出るためである。

| 構成（Quint の module） | 前提 | 期待値 |
| --- | --- | --- |
| `faults` | 応答の失敗か取得の失敗を 1 回まで許し、遷移ボタンの loading による無効化も外す | `allProperties` が成り立つ |
| `reliable` | 失敗は起きず、無効化は効く | `bulkFailureReported` は破れる（I2） |
| `guardedFaults` | `faults` と同じ失敗を許し、無効化は効く | `errorAlertTruthful` は破れる（I3） |

`faults` の失敗の許可と無効化の解除は、どれも取りうる一歩を増やすだけである。そのため `faults` の到達状態は `reliable` と `guardedFaults` の到達状態を含み、成り立つべき性質は `faults` だけで検査すれば足りる。`reliable`・`guardedFaults` は、許容している挙動の反例を実際の画面で起きる最短の手順で出すためにある。

`verify` は実行中に Apalache のサーバーをポート 8822 で開く。別の worktree の検査と同時に走ると `Address already in use` で失敗し、`check.sh` はその組を `error` と出す。`error` の組は、他の検査が終わってから `check.sh <module> <invariant>` で流し直す。

`verify` は実行のたびに、Apalache が同梱する protobuf の脆弱性警告を出す。検査の結果には関係しない。

## 反例の読み方

- `formal/invoice-status/check.sh <module> <invariant>`: TLC の反例を出す。性質を破る最短に近い手順になる。TLC は複数の worker で探索するので、反例の状態数は実行ごとに 1 ほど変わることがある。状態は `<module>_invoiceStatus_st` という 1 つのレコードで出る。各一歩の名前は、`toggle`・`advance`・`goDetail` などの action 名か `step` になる
- `formal/invoice-status/check.sh --trace <module> <invariant>`: 模擬実行の反例を出す。最短とは限らないが、各一歩に `mbt::actionTaken` と `mbt::nondetPicks` が付く

論理積（`allProperties` など）が破れたら、構成する性質を 1 つずつ流して、どれが破れたかを特定する。報告では、反例を利用者の操作と通信の出来事の手順に直して書く。各 action とコードの対応は、下の「変更が対象に触れるかの判断」の表にある。

## 直した指摘

**I1: 保存できた後に応答だけ失われると、失敗のメッセージが出て、一覧・詳細は古い状態のまま残る。** 直す前の `useBulkInvoiceStatus` と `useAdvanceInvoiceStatus` は、取り直しを `onSuccess` でしか行わなかった。次のように直した。

- 2 つの mutation は、取り直しを `onSettled` で行う。`mutateAsync` は `onSettled` を待ってから reject するので、失敗の表示を出す時点で一覧と詳細は取り直し済みになる
- 詳細の遷移ボタンは `key` が `[invoiceId, status]` なので、取り直した状態が変わると作り直され、古い失敗表示は消える
- 一括変更は、応答が届かなかったとき（`ApiError` の status 0 か、`ApiError` 以外）に「通信に失敗したため、変更が保存されたか確認できませんでした。一覧の状態を確認してください。」を出す。保存されたかは画面から分からないためである

再現テストは `InvoiceBulkActions.test.tsx` の「保存した後に応答だけ失われた一括変更」と、`invoiceRoutes.test.tsx` の `shows the saved status without an error when the response is lost after saving` にある。

## 許容している挙動

次の 2 件は形式検査で見つかったが、2026-12-03 に仕様として許容すると決めた。`check.sh` はこの 2 件を `violated` として期待している。この 2 件の反例は、不具合として報告しなくてよい。

許容した理由は次のとおりである。

- 一括変更は選んだ請求書を 1 回の要求で送るので、起きうるのは応答を待つ 1 往復の間だけである
- 一括変更と詳細の遷移は、成否によらず一覧と詳細を取り直すので、表示は最終的にサーバーと揃う
- 画面を離れた後も一括変更の失敗を伝える仕組み（全画面の通知など）や、保存中に一覧の操作を止める変更は、得られる効果に比べて複雑さが大きい

次の変更をするときは、許容の前提が崩れるので、この判断を見直す。

- 一括変更を、数件ずつ順に送る形や、応答を長く待つ形に変える（I2 の起きる時間が延びる）
- 取り直しをやめる・遅らせる（表示が最終的にサーバーと揃わなくなる）

**I2: 一括変更の保存中に一覧を離れると、その一括変更の失敗が利用者に伝わらない。** `updateCurrent` は visitId が変わった結果を捨てる。一覧の viewKey（ページ・並び・検索・期限超過）を変えたときや、詳細画面へ移ったときに visitId が変わる。保存中もページ送り・検索・並び替え・目のアイコンは押せる。`reliable` の反例（約 11 状態）は、通信の失敗が無くても起きる手順である。

1. 一覧で下書きの請求書 A と B を選び、「送付済みにする」→「変更する」を押す
2. 一括変更の応答が届く前に、A の目のアイコンで詳細を開き、「→ 送付済み」を押す
3. サーバーは A の PATCH を先に処理し、A を送付済みにする
4. 一括変更は A が下書きでないので 409 になる。B は下書きのまま残る
5. 一覧の state は捨てられているので、どの画面にも失敗のメッセージは出ない

害は、利用者が B を送付済みにしたつもりのまま気付かないことである。一覧に戻れば B の状態は「下書き」と表示されるが、それを見るまで分からない。

**I3: 詳細の遷移の応答が失われた後の取り直しの途中で、別の要求の応答が届くと、保存できたのに「更新できませんでした」が一瞬出る。** 取り直しが終われば消える。`guardedFaults` の反例（約 10 状態）は次の手順である。

1. 一覧で下書きの請求書 A を選び、「送付済みにする」→「変更する」を押す
2. 一括変更の応答が届く前に、A の目のアイコンで詳細を開き、「→ 送付済み」を押す
3. サーバーは 2 つの要求を処理し、A は送付済みになる
   - 一括変更が先なら、PATCH は同じ状態への遷移として成功する
   - PATCH が先なら、一括変更は 409 になる
4. PATCH の応答が通信の失敗として届く。`onSettled` が一覧と詳細の取り直しを始める
5. 一括変更の応答（成功か 409）が届き、その `onSettled` が取り直しをやり直す（`refetchAfterWrite` の `cancelQueries` と `invalidateQueries`）。手順 4 の取り直しを待っていた `invalidateQueries` は、取り消された時点で resolve する
6. 遷移ボタンの `catch` が走り、「請求書のステータスを更新できませんでした。」が出る。バッジはまだ「下書き」のまま
7. やり直した取り直しが届くと、バッジは「送付済み」になり、遷移ボタンが作り直されて失敗表示は消える

害は、取り直しの 1 往復の間だけ、事実と違う失敗表示が出ることである。取得が終わった後の表示は正しい（`errorAlertTruthfulAfterFetch` は成り立つ）。

## 変更が対象に触れるかの判断

次のどれかに触れたら、この検査を実行する。

| ファイル | 関数・箇所 | モデルの対応 |
| --- | --- | --- |
| `apps/web/src/features/invoices/components/InvoiceStatusTransition.tsx` | `key`（`[invoiceId, status]`）、`handleAdvance` の `requestGeneration`・`setError`・`setPending`、Button の `loading` | `advance`・`settleWaiters`・`remountAdvance`・`UI_GUARD` |
| `apps/web/src/features/invoices/hooks/useInvoiceBulkActions.ts` | `selectedTransition`・`setSelected`・`openConfirmation`・`confirm`・`confirmationIsCurrent`・`updateCurrent`（visitId）・`selectionIsInvalid`・`errorMessage` | `toggle`・`openDialog`・`closeDialog`・`confirm`・`newVisit`・`settleWaiters` |
| `apps/web/src/features/invoices/components/InvoiceBulkActions.tsx`・`InvoiceTable.tsx` | 保存中のボタン・選択欄の無効化、`viewKey` | `bulkPendingHere`・`viewChange` |
| `apps/web/src/features/invoices/api/mutations.ts` | `useAdvanceInvoiceStatus`・`useBulkInvoiceStatus` の `onSettled`（`useRefetchInvoices`） | `responseOk`・`responseError`・`invalidateAll` |
| `apps/web/src/lib/refetchAfterWrite.ts` | `cancelQueries` の後に `invalidateQueries` すること | `restartFetch`・`invalidateAll` |
| `apps/web/src/features/invoices/api/queries.ts` | `useInvoicePage`・`useInvoice`（`signal` を受け取ること） | `fetchRead`・`fetchResolve`・`fetchFail`・`unmountDetail` |
| `apps/web/src/features/invoices/types/index.ts` | `getNextStatus` | `nextStatus` |
| `apps/web/src/lib/apiClient.ts` | `requestJson` が通信の失敗を `ApiError(0)` にすること | `responseError` の `lost` |
| `apps/web/src/routes/_authenticated/invoices/route.tsx` | `useInvoicePage` を `Outlet` の前で呼ぶこと（詳細画面でも一覧の query が active） | `activeQueries` |
| `apps/web/src/routes/_authenticated/invoices/$invoiceId/route.tsx` | `isError` で遷移ボタンごと消えること | `fetchFail`・`fetchResolve` の remount |
| `apps/web/src/mocks/handlers/invoices.ts`、バックエンドの `internal/invoice`（`CanTransition`・`UpdateStatuses`） | PATCH の遷移規則、一括変更の全件 from 判定 | `canTransition`・`serverHandle` |
| `apps/web/src/lib/queryClient.ts` | `retry`・`staleTime` | `fetchFail`・`backgroundFetch` |
| `pnpm-lock.yaml` | `@tanstack/query-core` の版（5.108.4 で確認） | `invalidateQueries` の取り消しと active の判定、`mutateAsync` が `onSettled` を待つこと、最後の observer が外れたときの取得の取り消し |

## 変更したときの手順

1. 差分を上の表と突き合わせ、モデルのどの action が変わるかを決める
2. 意図した変更なら、同じ変更をモデルに入れる。1 回の `await` を挟む処理は、モデルでも別の action に分ける
3. `formal/invoice-status/check.sh` を実行する
4. `FAIL` なら反例を読み、次のどちらかを判定する
   - 実際のバグ: 反例の手順をコードで再現できる。性質やモデルを弱めて通さず、手順をそのまま報告する
   - モデルの誤り: 反例の手順に、コードでは起きない一歩がある。その一歩に当たるコードの行を示してからモデルを直す
5. コードとモデルの対応を確かめ終えたら、下の「同期した commit」を進める

モデルの誤りの実例: 最初のモデルは、一覧の query を詳細画面では inactive として扱った。そのため、詳細画面にいる間に古い取得が届いて一覧の古い印を消す、という反例が出た。実際の `InvoicesRoute` は `Outlet` を返す前に `useInvoicePage` を呼ぶので、一覧の query は詳細画面でも active である。加えて queryFn が `signal` を受け取るので、observer が外れた取得は取り消される。モデルをこの 2 点に合わせて直した。

モデルの誤りの実例（2 件目）: 要求の集合 `reqs` で、同じ内容の要求が 1 つにまとまっていた。一括変更を送り、詳細へ移って一覧へ戻り、同じ一括変更をもう一度送る。再び詳細へ移ると、2 本とも `cur` と `mountCur` が false になり、全フィールドが一致して集合の 1 要素になる。一方が成功し他方が 409 になる順序を、モデルが失っていた。`Req` に発行順の `id` を持たせて直した。状態数は約 910 万から約 1,970 万に増え、期待値は変わらなかった。

## 範囲と仮定

- 請求書 2 件（i1・i2、どちらも下書きから始まる）、状態は下書き・送付済み・支払済みの 3 種。詳細画面で開くのは i1 だけ
- 同時に処理中の要求は 2 本まで。1 回の実行で送る要求（一括変更と遷移の合計）は 3 本まで（`MAX_ISSUED`）
- 失敗（応答の失敗と取得の失敗の合計）は 1 回の実行で 1 回まで（`MAX_FAULTS`）
- キャンセルはモデルに無い。キャンセルは編集フォーム（`useUpdateInvoice`）からしか起きず、編集フォームはモデルに無い
- 書き手はこの利用者 1 人の 1 タブだけ。他の利用者・別タブの変更はモデルに無い
- 一覧は 1 ページで、どの viewKey の一覧にも 2 件とも載ると仮定する。期限超過のみ表示などで選択中の請求書が一覧から消えたときの選択の刈り込みは、検査していない
- 選択はモデルでは集合で、`confirmationIsCurrent` の並び順の比較は区別しない
- ダッシュボード・集計の query は、請求書の状態の表示に関わらないので省いた
- `canEdit` は常に true とした（閲覧者の無効化は検査していない）
- 詳細画面から別の請求書の詳細へ直接移る経路（履歴メニュー等）はモデルに無い。詳細で開くのは i1 だけで、詳細を離れるのは一覧へ戻る `goList` だけである。この移動では遷移ボタンの `key` の invoiceId が変わって作り直され、i1 の詳細の取得は observer が外れて取り消される。その点は `goList` の後に `goDetail` するのと同じ扱いになる
- サーバーに届かず失敗した要求は、後から届いて保存されることはないと仮定した。後から保存される場合は、応答だけ失われた場合と同じ形になる
- 5xx の応答は、サーバーで保存されていないと仮定した。モデルの応答の失敗は、通信の失敗（`ApiError` の status 0）だけを表す

`MAX_ISSUED` と `MAX_FAULTS` は、検査を数分で終えるために 2026-12-02 に入れた。この 2 つの上限のため、次の順序は検査していない。

- 4 本目以降の要求が関わる順序。例: 一括変更 2 回と遷移 2 回を続ける。同時に処理中の 2 本を入れ替えながら、3 本を超えて送り続ける
- 失敗が 2 回以上重なる順序。例: 応答が失われた後の取り直しも失敗する。一覧の取得の失敗と詳細の取得の失敗が続く

上限を外した検査（`MAX_ISSUED` なし、失敗の回数は無制限）は、2026-12-02 に I1 を直す前のモデルで行い、約 21 分かかった。その時点で破れた性質は I1・I2 だけだった。上限の外で見落としが疑われるときは、`MAX_ISSUED` を 4、`MAX_FAULTS` を 2 に上げて流す。どちらも 1 段上げるごとに状態数が数倍になる。

## 同期した commit

main（#143 の `refetchAfterWrite` と `mutationKey`）を取り込んだ後の commit（`fix: 請求書の状態遷移のモデルを main の取り直しの共通化に合わせる`）。`git log -1 --format=%h -- formal/invoice-status` で引ける。上の表のファイルについて、この commit でモデルとの対応を確かめた。表のファイルがこの commit より後に変わっていたら、`git log <commit>..HEAD -- <表のファイル>` で差分を読み、モデルを見直す。見直してから、この節の commit を進める。

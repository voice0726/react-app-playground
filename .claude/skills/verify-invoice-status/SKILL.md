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
| `errorAlertTruthful` | 「更新できませんでした」「一括変更できませんでした」が出ているなら、その要求はサーバーで保存されていない | 保存できたのに失敗と伝わる |
| `quiescentListMatchesServer` | 要求も取得も終わり、古い印も読み込みエラーも無いとき、一覧の表示はサーバーと一致する | 利用者は古い状態を正しいと信じる |
| `quiescentDetailMatchesServer` | 同じ条件で、詳細の表示はサーバーと一致する | 同上 |
| `bulkFailureReported` | 一括変更が失敗し、対象に変更前の状態のままのものが残るなら、利用者に失敗のメッセージが届く | 一部の請求書が送付されていないことに気付かない |

`alwaysSafe` は上の 4 つ（`noUnintendedStep`〜`advanceErrorOnlyAfterLatest`）の論理積である。`viewsMatchServer` は `errorAlertTruthful` と 2 つの `quiescent*` の論理積である。どちらも `check.sh` が検査の回数を減らすために使う。

## 実行

```sh
formal/invoice-status/check.sh
```

構成と性質の組 11 個を期待値と照合し、全部 `ok` なら exit 0 を返す。2026-12-02 の計測では全体で約 21 分かかった。最も大きい `allFailures`・`noUiGuard` は約 7,700 万状態になる。

道具は `verify-kanban-move` と同じである。Quint は `pnpm dlx` で 0.33.1 に固定し、TLC 用の Java は `mise exec` で Temurin 21 を使う。TLC を選んだのは、2 件 × 3 状態の有限な状態空間を全部たどれば、反例が最短の手順で出るためである。

| 構成（Quint の module） | 前提 | 期待値 |
| --- | --- | --- |
| `reliable` | 応答は失われず、取得も失敗しない | `alwaysSafe`・`viewsMatchServer` が成り立つ。`bulkFailureReported` は破れる（I2） |
| `fetchFailures` | 一覧・詳細の取得の失敗を許す | `alwaysSafe`・`viewsMatchServer` が成り立つ |
| `networkFailures` | 応答が失敗として届くことを許す（サーバーに届かなかった場合と、保存後に応答だけ失われた場合） | `alwaysSafe` が成り立つ。`errorAlertTruthful` と 2 つの `quiescent*` は破れる（I1） |
| `allFailures` | 両方を許す | `alwaysSafe` が成り立つ |
| `noUiGuard` | 両方を許し、さらに遷移ボタンの loading による無効化を外す | `alwaysSafe` が成り立つ。重なった要求を `requestGeneration` だけで正しく扱える |

`verify` は実行中に Apalache のサーバーをポート 8822 で開く。別の worktree の検査と同時に走ると `Address already in use` で失敗し、`check.sh` はその組を `error` と出す。`error` の組は、他の検査が終わってから `check.sh <module> <invariant>` で流し直す。

`verify` は実行のたびに、Apalache が同梱する protobuf の脆弱性警告を出す。検査の結果には関係しない。

## 反例の読み方

- `formal/invoice-status/check.sh <module> <invariant>`: TLC の反例を出す。性質を破る最短の手順になる。状態は `<module>_invoiceStatus_st` という 1 つのレコードで出る。各一歩の名前は、`toggle`・`advance`・`goDetail` などの action 名か `step` になる
- `formal/invoice-status/check.sh --trace <module> <invariant>`: 模擬実行の反例を出す。最短とは限らないが、各一歩に `mbt::actionTaken` と `mbt::nondetPicks` が付く

論理積（`alwaysSafe`・`viewsMatchServer`）が破れたら、構成する性質を 1 つずつ流して、どれが破れたかを特定する。報告では、反例を利用者の操作と通信の出来事の手順に直して書く。各 action とコードの対応は、下の「変更が対象に触れるかの判断」の表にある。

## 見つかった不具合（未修正）

次の 2 件は形式検査で見つかった。product code は直していない。`check.sh` はこの 2 件を `violated` として期待している。直したら期待値を `pass` に変え、この節を「直した指摘」に書き換える。

**I1: 保存できた後に応答だけ失われると、失敗のメッセージが出て、一覧・詳細は古い状態のまま残る。** タイムアウトや通信断で起きる。`useBulkInvoiceStatus` と `useAdvanceInvoiceStatus` は、取り直しを `onSuccess` でしか行わない。`useInvoiceBulkActions` も、取り直すのは 409・404 のときだけである。一括変更の反例の手順は次のとおり（`networkFailures` の `errorAlertTruthful`、5 状態）。

1. 一覧で下書きの請求書を選び、「送付済みにする」→「変更する」を押す
2. サーバーは送付済みに変える
3. 応答が通信の失敗として届く。「一括変更できませんでした。請求書の状態を確認して、もう一度お試しください。」が出て、選択は残る
4. 一覧は取り直されず、請求書は「下書き」のまま表示される。フォーカスか staleTime 経過で取り直すまで変わらない

詳細画面でも同じことが起きる（`quiescentDetailMatchesServer`、5 状態）。「→ 送付済み」を押し、保存後に応答が失われる。すると「請求書のステータスを更新できませんでした。」が出て、バッジは「下書き」のままになる。

害は、利用者に事実と違う結果が伝わることである。二重の変更は起きない。一括変更をやり直すと、サーバーは from が合わないので 409 を返す。画面は「状態が変更されている請求書があります。」を出して一覧を取り直す。詳細の遷移をやり直すと、PATCH の `status` は同じ状態への遷移になる。`CanTransition` はこれを成功として扱い、何も変えない。

**I2: 一括変更の保存中に一覧を離れると、その一括変更の失敗が利用者に伝わらない。** `updateCurrent` は visitId が変わった結果を捨てる。一覧の viewKey（ページ・並び・検索・期限超過）を変えたときや、詳細画面へ移ったときに visitId が変わる。保存中もページ送り・検索・並び替え・目のアイコンは押せる。`reliable` の反例（10 状態）は、通信の失敗が無くても起きる手順である。

1. 一覧で下書きの請求書 A と B を選び、「送付済みにする」→「変更する」を押す
2. 一括変更の応答が届く前に、A の目のアイコンで詳細を開き、「→ 送付済み」を押す
3. サーバーは A の PATCH を先に処理し、A を送付済みにする
4. 一括変更は A が下書きでないので 409 になる。B は下書きのまま残る
5. 一覧の state は捨てられているので、どの画面にも失敗のメッセージは出ない

`networkFailures` では、手順 2 で詳細を開くだけで起きる（7 状態）。一括変更の応答が通信の失敗として届くと、全件が下書きのまま、何も伝わらない。

害は、利用者が B を送付済みにしたつもりのまま気付かないことである。一覧に戻れば B の状態は「下書き」と表示されるが、それを見るまで分からない。visitId で結果を捨てる動きが仕様どおりなら、失敗だけは画面を離れても伝える（通知を出す等）かを決める必要がある。

## 変更が対象に触れるかの判断

次のどれかに触れたら、この検査を実行する。

| ファイル | 関数・箇所 | モデルの対応 |
| --- | --- | --- |
| `apps/web/src/features/invoices/components/InvoiceStatusTransition.tsx` | `key`（`[invoiceId, status]`）、`handleAdvance` の `requestGeneration`・`setError`・`setPending`、Button の `loading` | `advance`・`responseError`・`settleWaiters`・`remountAdvance`・`UI_GUARD` |
| `apps/web/src/features/invoices/hooks/useInvoiceBulkActions.ts` | `selectedTransition`・`setSelected`・`openConfirmation`・`confirm`・`confirmationIsCurrent`・`updateCurrent`（visitId）・`selectionIsInvalid` | `toggle`・`openDialog`・`closeDialog`・`confirm`・`newVisit`・`responseError` |
| `apps/web/src/features/invoices/components/InvoiceBulkActions.tsx`・`InvoiceTable.tsx` | 保存中のボタン・選択欄の無効化、`viewKey` | `bulkPendingHere`・`viewChange` |
| `apps/web/src/features/invoices/api/mutations.ts` | `useAdvanceInvoiceStatus`・`useBulkInvoiceStatus` の `onSuccess` | `responseOk`・`invalidateAll` |
| `apps/web/src/features/invoices/api/queries.ts` | `useInvoicePage`・`useInvoice`（`signal` を受け取ること） | `fetchRead`・`fetchResolve`・`fetchFail`・`unmountDetail` |
| `apps/web/src/features/invoices/types/index.ts` | `getNextStatus` | `nextStatus` |
| `apps/web/src/routes/_authenticated/invoices/route.tsx` | `useInvoicePage` を `Outlet` の前で呼ぶこと（詳細画面でも一覧の query が active） | `activeQueries` |
| `apps/web/src/routes/_authenticated/invoices/$invoiceId/route.tsx` | `isError` で遷移ボタンごと消えること | `fetchFail`・`fetchResolve` の remount |
| `apps/web/src/mocks/handlers/invoices.ts`、バックエンドの `internal/invoice`（`CanTransition`・`UpdateStatuses`） | PATCH の遷移規則、一括変更の全件 from 判定 | `canTransition`・`serverHandle` |
| `apps/web/src/lib/queryClient.ts` | `retry`・`staleTime` | `fetchFail`・`backgroundFetch` |
| `pnpm-lock.yaml` | `@tanstack/query-core` の版（5.108.4 で確認） | `invalidateQueries` の取り消しと active の判定、`mutateAsync` が `onSuccess` を待つこと、最後の observer が外れたときの取得の取り消し |

## 変更したときの手順

1. 差分を上の表と突き合わせ、モデルのどの action が変わるかを決める
2. 意図した変更なら、同じ変更をモデルに入れる。1 回の `await` を挟む処理は、モデルでも別の action に分ける
3. `formal/invoice-status/check.sh` を実行する
4. `FAIL` なら反例を読み、次のどちらかを判定する
   - 実際のバグ: 反例の手順をコードで再現できる。性質やモデルを弱めて通さず、手順をそのまま報告する
   - モデルの誤り: 反例の手順に、コードでは起きない一歩がある。その一歩に当たるコードの行を示してからモデルを直す
5. コードとモデルの対応を確かめ終えたら、下の「同期した commit」を進める

モデルの誤りの実例: 最初のモデルは、一覧の query を詳細画面では inactive として扱った。そのため、詳細画面にいる間に古い取得が届いて一覧の古い印を消す、という反例が出た。実際の `InvoicesRoute` は `Outlet` を返す前に `useInvoicePage` を呼ぶので、一覧の query は詳細画面でも active である。加えて queryFn が `signal` を受け取るので、observer が外れた取得は取り消される。モデルをこの 2 点に合わせて直した。

## 範囲と仮定

- 請求書 2 件（i1・i2、どちらも下書きから始まる）、状態は下書き・送付済み・支払済みの 3 種。詳細画面で開くのは i1 だけ。同時に処理中の要求は 2 本まで
- キャンセルはモデルに無い。キャンセルは編集フォーム（`useUpdateInvoice`）からしか起きず、編集フォームはモデルに無い
- 書き手はこの利用者 1 人の 1 タブだけ。他の利用者・別タブの変更はモデルに無い
- 一覧は 1 ページで、どの viewKey の一覧にも 2 件とも載ると仮定する。期限超過のみ表示などで選択中の請求書が一覧から消えたときの選択の刈り込みは、検査していない
- 選択はモデルでは集合で、`confirmationIsCurrent` の並び順の比較は区別しない
- ダッシュボード・集計の query は、請求書の状態の表示に関わらないので省いた
- `canEdit` は常に true とした（閲覧者の無効化は検査していない）
- サーバーに届かず失敗した要求は、後から届いて保存されることはないと仮定した。後から保存される場合は、応答だけ失われた場合（I1）と同じ形になる

## 同期した commit

`8c50041`（2026-12-02 時点の main）。上の表のファイルについて、この commit でモデルとの対応を確かめた。表のファイルがこの commit より後に変わっていたら、`git log 8c50041..HEAD -- <表のファイル>` で差分を読み、モデルを見直す。見直してから、この行の commit を進める。

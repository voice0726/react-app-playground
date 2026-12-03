---
name: verify-form-save-session
description: 顧客・案件の詳細画面の編集ダイアログで、保存結果（成功時の close と失敗時の保存エラー）を開いているダイアログと画面の顧客にだけ反映することを、Quint のモデルと TLC で全状態検査する。customers・deals の詳細 route と一覧 route、CustomerForm・DealForm、詳細へのリンク、route の remountDeps に触れる変更で使う。
---

# verify-form-save-session

詳細画面の編集ダイアログについて、開く・閉じる・保存・応答・別の顧客への移動のあらゆる順序を検査する。モデルは `formal/form-save-session/formSaveSession.qnt`（Quint）にある。コードの各部分との対応は、モデルの冒頭に書いてある。検査は `quint verify --backend tlc` で、TLC が全状態をたどる。

AGENTS.md の「繰り返し出た不具合」にある「保存結果は、開いているフォームの対象と一致するときだけ反映する」を、この 2 画面について形式化したものである。

## 何を保証するか

| 性質（Quint の名前） | 平易な言い方 | 破れたときの害 |
| --- | --- | --- |
| `noCrossWrite` | 保存は、ダイアログに入力した顧客の値をその顧客にだけ書く | 別の顧客の名前・連絡先で顧客を上書きし、元の値は戻せない |
| `errorFromOpenForm` | 開いているダイアログに出る保存エラーは、そのダイアログで送った、画面の顧客の保存のものである | 保存できた入力に失敗と出て、利用者がやり直して二重に変更する |

## 実行

```sh
formal/form-save-session/check.sh
```

構成と性質の組 5 つを期待値と照合し、全部 `ok` なら exit 0 を返す。数秒で終わる。Quint は `pnpm dlx` で 0.33.1 に固定して取得する。TLC 用の Java は `mise exec` で Temurin 21 を使う。`verify` は実行中に Apalache のサーバーをポート 8822 で開くので、`formal/kanban-move/check.sh` と同時に走らせると `Address already in use` で `error` になる。

| 構成（Quint の module） | 前提 | 期待値 |
| --- | --- | --- |
| `current` | 今のアプリ。詳細の route の `remountDeps` が ID を返し、別の顧客の詳細へ移ると詳細のインスタンスは作り直される | 2 性質とも成り立つ |
| `noRemount` | `remountDeps` を外した変種。履歴メニューで別の顧客の詳細へ直接移ると、インスタンスとフォームが残る | 2 性質とも違反する |
| `noGate` | `current` から `session === modalSession.current` の照合を外した変種 | `errorFromOpenForm` が違反する |

`noRemount` と `noGate` は、性質がこの 2 つの欠落を検出できることを示すために置いている。

## 反例の読み方

- `formal/form-save-session/check.sh <module> <invariant>`: TLC の反例。性質を破る最短の手順になる。変数は `<module>_formSaveSession_<変数>` の形で出る
- `formal/form-save-session/check.sh --trace <module> <invariant>`: 模擬実行の反例。各一歩に `mbt::actionTaken`（操作名）が付く

`noRemount/noCrossWrite` の反例は次の手順になる。顧客 c2 の詳細で編集を開く。ダイアログを開いたまま、履歴メニューで顧客 c1 の詳細へ直接移る。フォームは c2 の値のまま残る（`useForm` の `defaultValues` は初回の描画でしか読まれない）。保存すると、`handleUpdate` は今の `customerId`（c1）に c2 の値を PUT する。

報告では、反例を利用者の操作と通信の出来事の手順に直して書く。

## 変更が対象に触れるかの判断

次のどれかに触れたら、この検査を実行する。

| ファイル | 関数・箇所 | モデルの対応 |
| --- | --- | --- |
| `apps/web/src/routes/_authenticated/customers/$customerId/route.tsx` | `handleUpdate`・`open`・`close`・`modalSession`・`submitError`・`Modal` | `submit`・`respondOk`・`respondFail`・`open`・`close`・`session`・`error`・`opened` |
| `apps/web/src/routes/_authenticated/deals/$dealId/route.tsx` | 同上（顧客と同じ形） | 同上 |
| 上の 2 つの route の `createFileRoute` | `remountDeps` が顧客は `params.customerId`、案件は `params.dealId` を返すこと | `REMOUNT_ON_PARAM` の下での `navigate` |
| `apps/web/src/features/customers/components/CustomerForm.tsx`・`features/deals/components/DealForm.tsx` | `useForm` の `defaultValues`、`loading={isSubmitting}` | `formOwner`・`submit` の `not(submitting)` |
| `apps/web/src/features/customers/api/mutations.ts`・`features/deals/api/mutations.ts` | `useUpdateCustomer`・`useUpdateDeal` | `saves`・`server` |

詳細どうしは、リンクが無くてもブラウザの履歴メニューで直接移れる。そのため `remountDeps` を外す変更は、`noRemount` の構成に当たる。`remountDeps` は、顧客の route では `({ params }) => params.customerId`、案件の route では `({ params }) => params.dealId` にする（`tickets/$ticketId/route.tsx` と同じ形）。

## 変更したときの手順

1. 差分を上の表と突き合わせ、モデルのどの action が変わるかを決める
2. 意図した変更なら、同じ変更をモデルに入れる。1 回の `await` を挟む処理は、モデルでも別の action に分ける
3. `formal/form-save-session/check.sh` を実行する
4. `FAIL` なら反例を読み、次のどちらかを判定する
   - 実際のバグ: 反例の手順をコードで再現できる。性質やモデルを弱めて通さず、手順をそのまま報告する
   - モデルの誤り: 反例の手順に、コードでは起きない一歩がある。その一歩に当たるコードの行を示してからモデルを直す
5. コードとモデルの対応を確かめ終えたら、下の「同期した commit」を進める

## 範囲と仮定

- 顧客 2 件、詳細のインスタンス 3 つまでの全状態を検査する。`session` は 4 までで、`open` と `close` がそれぞれ 1 増やすので、1 インスタンスでダイアログを開けるのは 2 回までである
- 履歴メニューで移った先の詳細がキャッシュに無いと、読み込み中の表示でフォームが外れる。モデルはフォームが残る側（キャッシュがある場合）を扱う
- 請求書の詳細（`invoices/$invoiceId/route.tsx`）は形が違うので対象外である。`editFormGeneration` を `open` と `handleClose` で進め、エラーを `updateError` で持つ。ただし履歴メニューでの直接の移動は同じように起きるので、`remountDeps: ({ params }) => params.invoiceId` を外さない
- 一覧の新規作成ダイアログ（`customers/route.tsx` の `handleCreate`）は対象外である。作成は既存の顧客を上書きしない
- 保存成功後の一覧・詳細の取り直し（`invalidateQueries`）はモデルに無い。表示の古さは扱わない
- 書き手はこの画面 1 つだけ。他の利用者の同時編集はモデルに無い

## 同期した commit

`0695732`（2026-12-02）。上の表のファイルについて、この commit でモデルとの対応を確かめた。表のファイルがこの commit より後に変わっていたら、`git log 0695732..HEAD -- <表のファイル>` で差分を読み、モデルを見直す。見直してから、この行の commit を進める。

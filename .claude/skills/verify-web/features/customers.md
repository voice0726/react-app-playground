# 顧客

利用者は顧客一覧を検索・ソート・ページングし、その条件は URL に残る。顧客を作成・編集でき、削除は確認ダイアログを経てから行われる。

## Sub-features

- `customers-list-search`: 検索欄で名前を絞り込み、URL の `q` に残す
- `customers-list-sort`: 列見出しで並べ替え、URL の `sort`・`order` に残す
- `customers-list-page`: 2 ページ目以降へ移る
- `customers-create`: 新規作成。必須項目のエラーを出す
- `customers-edit`: 詳細から名前などを編集する
- `customers-delete`: 確認ダイアログのキャンセルと実行

## How to get to it (user POV)

- 左のナビゲーションの `顧客` リンク（`/customers`）
- 一覧の `新規顧客` ボタン
- 行の `<名前> の詳細を見る` ボタン → 詳細（`/customers/<id>`）の `編集` ボタン
- 行の `<名前> を削除` ボタン
- URL を直接開く（`/customers?q=Acme&sort=name&order=asc`）

## Driving it with drive.mjs

Preconditions:

- `doctor.sh` が全項目 `ok`
- シードのまま。顧客は 10 件で、`Acme Corporation` を含む

- **検索.** `getByLabel('検索', { exact: true }).fill('Acme')`。`tbody tr` が 1 行になり、URL に `q=Acme` が付く
- **ソート.** `getByRole('button', { name: '名前', exact: true }).click()`。URL に `sort=name` と `order=asc` が付き、1 列目が `Acme Corporation` から `Vertex Logistics` の昇順になる。もう一度押すと `order=desc`
- **必須項目.** `新規顧客` → 空のまま `保存`。`名前を入力してください`・`有効なメールアドレスを入力してください`・`電話番号を入力してください` が出て、ダイアログは開いたまま
- **作成.** `名前`・`メールアドレス`・`電話番号` を `getByLabel(..., { exact: true })` で入力 → `保存`。`POST /api/customers` が成功し、ダイアログが閉じる。検索欄に名前を入れると行が出る
- **編集.** `<名前> の詳細を見る` → `編集` → `名前` を変更 → `保存`。詳細の見出しが新しい名前になる。`顧客一覧に戻る` リンクで一覧へ戻る
- **削除のキャンセル.** `<名前> を削除` → `キャンセル`。ダイアログが閉じ、行が残る。DELETE は飛ばない
- **削除.** `<名前> を削除` → `削除する`。`DELETE /api/customers/<id>` が成功し、行が消える
- **ページング.** シードの 10 件は既定の `表示件数`（`10 件`）で 1 ページに収まり、ページ移動のボタンはすべて無効である。先に **作成** で 1 件足すと、一覧の下に `11 件中 1〜10 件` が出る。`getByRole('button', { name: '次のページ', exact: true })` で URL に `page=2` が付き、`11 件中 11〜11 件` と作成した 1 行が出る。`前のページ` で `page` が外れる。`表示件数` の選択肢は `10 件`・`20 件`・`50 件`
- **作成・削除後の一覧.** `node $S/scripts/drive.mjs "$run" $S/journeys/customers-list-after-write.mjs <label>`。作成で `11 件中` に、2 ページ目の作成行を削除すると `page` が外れて `10 件中` に戻り、`/customers?page=3` の直接入力は 1 ページ目へ移る
- **Proof.** 操作前後の `shot`、`network.jsonl` の POST・PATCH・DELETE 行、検索で絞った一覧の `aria`

## Gotchas

- 作成した顧客は既定の並びで 2 ページ目に入る。検索で絞ってから開く
- 一覧の末尾ページの最後の 1 件を消すと、`page` パラメータが外れて 1 ページ目に戻る
- 201 文字以上の検索語はバックエンドの制約で 400 になり、`顧客を読み込めませんでした。` が出る。検索欄は残り、語を直せば復帰する
- sort 列は許可リストで検証される。URL を手で書くときは画面が付ける値（`name` など）を使う

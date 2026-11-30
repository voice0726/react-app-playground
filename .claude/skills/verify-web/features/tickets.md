# チケット

利用者はチケットを作成・編集・削除し、詳細でコメントを投稿・編集・削除できる。一覧はタイトルと状態で検索でき、ページと表示件数は URL に残る。

## Sub-features

- `tickets-create`: 新規作成し、詳細の見出し `チケット #<id>` を表示する
- `tickets-edit`: タイトルを変更する
- `tickets-delete`: 確認ダイアログのキャンセルと実行。実行後は一覧へ戻る
- `tickets-comment`: コメントの投稿・編集・削除
- `tickets-list-filter`: タイトルと状態での検索、空の結果からの復帰
- `tickets-list-page`: ページと表示件数を URL（`page`・`pageSize`）に残す
- `tickets-not-found`: 存在しない ID でエラーを出し、一覧へ戻れる

## How to get to it (user POV)

- 左のナビゲーションの `チケット` リンク（`/tickets`）
- `/tickets/new` の作成フォーム
- 存在しない ID の URL を直接開く（`/tickets/999999`）
- 詳細（`/tickets/<id>`）の `編集`・`削除` ボタンとコメント欄
- 一覧のページ番号ボタンと `表示件数` の選択

## Driving it with drive.mjs

Preconditions:

- `doctor.sh` が全項目 `ok`
- シードのまま。チケットは 40 件で、`Login bug`（Open）を含む

- **作成.** `/tickets/new` → `getByLabel('タイトル', { exact: true })` に入力 → `作成する`。`POST /api/tickets` の応答の `id` を `note` に残し、見出し `チケット #<id>` を確かめる
- **コメント.** `getByLabel('コメントを追加')` に入力 → `投稿する`。本文が出る。`コメント <n> を編集` → `getByLabel('コメントを編集', { exact: true })` → `更新する`。`コメント <n> を削除` → ダイアログ内の `削除する`
- **編集.** `編集` → `タイトル` を変更 → `更新する`。新しいタイトルが出る
- **削除.** `削除` → ダイアログ内の `キャンセル` で残ることを確かめる → 再度 `削除` → `削除する`。URL が `/tickets` になる
- **検索.** 一覧で `タイトル` に `Login`、`ステータス` で `Open` を選び `検索する`。1 行（`Login bug`）、`1-1 / 1`。`Closed` に変えると `表示できるチケットがありません`
- **ページング.** `2` ボタンで `11-20 / 40`、URL に `page=2`。`表示件数` で `20` を選ぶと `1-20 / 40`、URL に `pageSize=20`
- **存在しない ID.** `page.goto('/tickets/999999')`。見出しは `チケット #999999` のまま、`alert`「チケットを表示できません」と本文 `Ticket not found` が出る。alert 内の `一覧に戻る` で URL が `/tickets` になり、`1-10 / 40` が出る。`console-errors.txt` には GET の 404 が残るが、これは期待どおりの結果である
- **Proof.** 各操作後の `shot`、`network.jsonl` の POST・PUT・DELETE 行（チケットとコメントの更新は PUT）、作成時の `id`

## Gotchas

- 詳細画面には `削除` ボタンが複数ある（チケットとコメント）。チケットの削除はコメントを消してから押すか、`.first()` で指す
- 一覧の `タイトル` 入力と作成フォームの `タイトル` は別画面の同名ラベルである
- 他人のコメントの編集・削除は 403 になる。MSW の利用者は自分のコメントしか持たない

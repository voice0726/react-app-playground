# タスクボード

利用者はタスクを 未着手・進行中・完了 の 3 列で見て、カードの選択欄かドラッグで列を移せる。移動の保存中は次の移動を受け付けず、保存に失敗したらカードを元の列に戻して画面で伝える。各列からタスクを追加できる。

## Sub-features

- `tasks-move-select`: カードの選択欄（キーボードで操作できる経路）で状態を移す
- `tasks-move-drag`: グリップをドラッグして別の列へ落とす
- `tasks-move-lock`: 保存中は全カードの選択欄とグリップが無効になる
- `tasks-move-rollback`: 保存失敗でカードが元の列に戻り、alert が出る
- `tasks-persist`: 保存後に取り直した一覧が新しい状態を返す
- `tasks-create`: 列の「タスクを追加」から作成し、その列に表示される

## How to get to it (user POV)

- 左のナビゲーションの `タスク` リンク（`/tasks`）
- カードの選択欄 `<タイトル> を移動`
- カードのグリップ `<タイトル> をドラッグ`
- 列見出し横の `<列名>にタスクを追加` ボタン

## Driving it with drive.mjs

Preconditions:

- `doctor.sh` が全項目 `ok`
- シードのまま。`Review Acme contract`（task-001）が未着手にある

- **選択欄で移動.** `getByRole('combobox', { name: 'Review Acme contract を移動', exact: true }).selectOption('IN_PROGRESS')`。`PATCH /api/tasks/task-001` が body `{"status":"IN_PROGRESS"}` で 200 を返し、カードが `進行中` 列に移る。`getByRole('alert')` は 0 件。実行例: `node $S/scripts/drive.mjs "$run" $S/journeys/tasks-board.mjs tasks-board`
- **保存後の値.** PATCH の後に invalidate で `GET /api/tasks` が走る。その応答で task-001 の `status` が `IN_PROGRESS` になっている
- **ドラッグで移動.** グリップ `Review Acme contract をドラッグ` の中心で `mouse.down()`、6px 以上動かしてから `完了にタスクを追加` ボタンの中心まで `steps: 20` で動かして `mouse.up()`。ドラッグ中は DragOverlay でタイトルが 2 つ見える。`PATCH /api/tasks/task-001` が 200、選択欄の値が `DONE` になる
- **保存中の無効化と保存失敗の復元.** MSW モードでは通せない。報告では未検証として書く。根拠は `apps/web/src/features/tasks/components/KanbanBoard.test.tsx`（Vitest）が持つ。理由は Gotchas を参照
- **作成.** `未着手にタスクを追加` → `getByLabel('タイトル', { exact: true })` と `getByLabel('説明', { exact: true })` に入力 → `保存`。ダイアログが閉じ、`未着手` 列の件数が 1 増える
- **Proof.** 移動前・移動後の `shot`、`aria`、`network.jsonl` の PATCH 行、`notes.txt` の再取得値

## Gotchas

- 列には accessible name が無い。列の locator は `.mantine-Paper-root` を見出し（`未着手` など）で絞る
- ドラッグは 6px 動かすまで始まらない（PointerSensor の activationConstraint）。いきなり移動先へ飛ばすとクリック扱いになる
- 同じ状態を選び直しても PATCH は飛ばない。待つと timeout する
- 画面の再読み込みで移動結果は消える（MSW のデータ初期化）。永続化の確認に reload を使わない
- `page.route` で PATCH を遅延・失敗させることはできない。Playwright は service worker（MSW）が応答するリクエストを `page.route` で横取りしない。`serviceWorkers: 'block'` にすると MSW 自体が止まり、画面が読み込めない

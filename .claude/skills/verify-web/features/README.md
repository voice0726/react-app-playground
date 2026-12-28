# Playground CRM verification map

apps/web の利用者向け挙動を確かめるための索引である。操作の前にこの索引を読み、該当する feature ファイルを手順として使う。

## Baseline preconditions

- `launch.sh` で起動し、`doctor.sh` が全項目 `ok` を返していること
- データは MSW のシード（`apps/web/src/mocks/data/seed.ts`）。ダッシュボードの件数は 顧客 10・案件 15・請求書 8・タスク 10
- ログイン中の利用者は `E2E User`（権限: 管理者）。MSW の `/auth/me` が返す固定値である
- この run が起動していない instance は操作しない

## Driving conventions

- 各手順はページを新しく開いた状態（シードのまま）から始まる
- `page.reload()` や `page.goto()` での再読み込みは MSW のデータを初期化する。保存後の確認は、画面内のリンクで移動するか、保存後に取り直した API 応答で行う
- 一覧は staleTime 60 秒でキャッシュされる。別画面から戻っただけでは再取得されない
- 名前は `exact: true` で指す。`削除` と `削除する` のような部分一致の取り違えを防ぐ
- API の失敗や遅延は注入できない（`tasks-board.md` の Gotchas）。異常系は Vitest とバックエンド結合 E2E の範囲として報告する

## Proof and skip reporting

- 操作前・操作後の画面、保存リクエストの status と body、保存後に取り直した値を揃える
- 取り消せない操作（削除）は、確認ダイアログのキャンセル経路と実行経路の両方を通す
- 前提が満たせず通せなかった入口は、試したコマンドと満たせなかった前提を報告する。別の入口で通したことを、その入口の検証として報告しない

## Feature entry contract

各ファイルは H1 と、利用者から見た挙動の 1 段落で始まる。続く H2 は次の 4 つをこの順に置く。

1. `Sub-features`: 短い ID と 1 行の説明
2. `How to get to it (user POV)`: 利用者の入口をすべて
3. `Driving it with drive.mjs`: `Preconditions:` の後に、操作・locator・観測できる結果の組
4. `Gotchas`: 検証を無駄にする・誤らせる落とし穴

## Features

- [タスクボード](./tasks-board.md): 選択欄とドラッグによる状態移動、タスク作成。journey: `journeys/tasks-board.mjs`（選択欄の移動と保存後の再取得）
- [顧客](./customers.md): 一覧の検索・ソート・ページング、作成・編集・削除確認。journey: `journeys/customers-list-after-write.mjs`（作成・削除後の取り直しと末尾ページへの移動）
- [請求書](./invoices.md): 作成と、送付済み・支払済み・キャンセルへの状態遷移。journey: `journeys/deal-to-invoice-draft.mjs`（受注案件からの下書き作成）
- [チケット](./tickets.md): 作成・編集・削除、コメント、一覧の検索・状態フィルタ・ページング
- [セッション](./session.md): サインアウトとログイン画面
- [組織の切り替え](./organization-switch.md): 選択欄と組織作成による切り替え。journey: `journeys/org-switch-requests.mjs`（切り替え後に前の組織の GET が出ないこと）

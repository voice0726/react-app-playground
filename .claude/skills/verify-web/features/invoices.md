# 請求書

利用者は請求書を作成し、詳細画面のボタンで 送付済み → 支払済み と状態を進める。終端状態では遷移ボタンが消える。編集ダイアログからキャンセルにもできる。

## Sub-features

- `invoices-create`: 番号・顧客 ID・金額・発行日・支払期日を入れて作成する
- `invoices-from-deal`: 受注案件の詳細から、顧客 ID・金額を引き継いだ下書きを作成する
- `invoices-send`: `→ 送付済み` で送付済みにする
- `invoices-pay`: `→ 支払済み` で支払済みにし、遷移ボタンが消える
- `invoices-cancel`: 編集ダイアログのステータスでキャンセルにする

## How to get to it (user POV)

- 左のナビゲーションの `請求書` リンク（`/invoices`）
- 一覧の `新規請求書` ボタン
- 受注案件の詳細（`/deals/<id>`）の `請求書の下書きを作成` ボタン
- 行の `<請求書番号> の詳細を見る` ボタン（`/invoices/<id>`）
- 詳細の `→ 送付済み`・`→ 支払済み`・`編集` ボタン

## Driving it with drive.mjs

Preconditions:

- `doctor.sh` が全項目 `ok`
- シードのまま。`INV-E2E` という番号の請求書は無い

- **作成.** `新規請求書` → `請求書番号` に `INV-E2E`、`顧客 ID` に `customer-001`、`金額` に `123000`。`発行日` に `2026/01/01`、`支払期日` に `2026/01/31` を入れ、それぞれ `press('Tab')` で確定 → `保存`。ダイアログが閉じる
- **案件からの下書き.** `node $S/scripts/drive.mjs "$run" $S/journeys/deal-to-invoice-draft.mjs deal-to-invoice-draft`。案件を受注にするとボタンが現れ、保存すると請求書の詳細へ移る
- **送付.** `INV-E2E の詳細を見る` → `→ 送付済み`。`送付済み` が表示される
- **支払.** `→ 支払済み`。`支払済み` が表示され、`getByRole('button', { name: /^→/ })` が 0 件になる
- **キャンセル.** `編集` → `getByRole('combobox', { name: 'ステータス', exact: true })` → option `キャンセル` → `保存`。`キャンセル` が表示される
- **Proof.** 各遷移後の `shot`、`network.jsonl` の状態更新リクエストと status

## Gotchas

- 日付入力は `fill` だけでは確定しない。`Tab` を押してから次へ進む
- 状態更新の成否は画面の文言だけで判断しない。`network.jsonl` の status も見る
- 作成した請求書は再読み込みで消える（MSW のデータ初期化）

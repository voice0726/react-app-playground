# セッション

ログイン中の利用者は画面右上に名前と権限を見て、`サインアウト` でセッションを終え、ログイン画面へ戻る。

## Sub-features

- `session-identity`: ヘッダーに `E2E User` と `権限: 管理者` を表示する
- `session-signout`: サインアウトでログイン画面（`/login`）へ移る

## How to get to it (user POV)

- 認証が必要な任意の画面のヘッダー
- 左下の `サインアウト` ボタン

## Driving it with drive.mjs

Preconditions:

- `doctor.sh` が全項目 `ok`

- **表示.** `/dashboard` を開く。`getByText('E2E User', { exact: true })` と `getByText('権限: 管理者', { exact: true })` が見える
- **サインアウト.** `getByRole('button', { name: 'サインアウト', exact: true }).click()`。`POST /auth/logout` が 204 を返し、URL が `/login`、見出し `サインイン` が出る
- **Proof.** サインアウト前後の `shot`。`network.jsonl` は `/api/*` だけを記録するので、`/auth/logout` は `page.waitForResponse` の結果を `note` に残す

## Gotchas

- MSW の `/auth/me` は常にログイン済みを返す。サインアウト後に再読み込みするとログイン状態へ戻る。サインアウト後の保護画面へのアクセス拒否は、バックエンド結合 E2E（`tests/logout.backend.spec.ts`）で確かめる
- 実際のログイン（ZITADEL）は MSW モードでは通せない

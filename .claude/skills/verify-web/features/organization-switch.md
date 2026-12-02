# 組織の切り替え

利用者は左上の選択欄で組織を切り替え、「組織を作成」で新しい組織を作るとその組織へ切り替わる。切り替えるとダッシュボードへ移り、以降の API 通信は新しい組織の `X-Organization-ID` を付けて送られる。保存中は選択欄と「組織を作成」が無効になる。

## Sub-features

- `org-switch-select`: 選択欄で別の組織を選ぶと、ダッシュボードへ移り新しい組織のデータを取る
- `org-switch-create`: 「組織を作成」から組織を作ると、その組織へ切り替わる
- `org-switch-no-stale-request`: 切り替えの後に、前の組織の `X-Organization-ID` 付きの GET を送らない

## How to get to it (user POV)

- 左上の選択欄 `組織`（role は `combobox`）
- 選択欄の下の `組織を作成` ボタンと、モーダルの `組織名`・`作成する`

## Driving it with drive.mjs

Preconditions: シードの組織が 2 つ以上ある（`管理者の組織`・`編集者の組織` など）。

```sh
node $S/scripts/drive.mjs "$run" $S/journeys/org-switch-requests.mjs org-switch
```

- `/tasks` と `/dashboard` で組織を作成する → URL が `/dashboard` になり、選択欄の値が作った組織名になる
- 選択欄で別の組織を選ぶ → URL が `/dashboard` になる
- 各操作の後の `/api/*` の GET と `X-Organization-ID` を `notes.txt` に残す。前の組織の GET の件数が 0 であることを見る

## Gotchas

- `page.goto()` の再読み込みで MSW のデータが初期化され、作った組織は消える。`sessionStorage` の選択は残るので、再読み込みの後は「選択した組織へのアクセスがありません。」になる。選択欄で組織を選び直してから操作する
- 選択欄の option は描画されていても非表示のものがある。`getByRole('listbox', { name: '組織' })` の中から選ぶ
- 通信の遅延を注入できないので、取得中に切り替える順序はここでは作れない。その順序は `verify-org-switch` のモデルで検査する

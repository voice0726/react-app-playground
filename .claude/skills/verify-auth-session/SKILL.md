---
name: verify-auth-session
description: 認証セッション（main.tsx の restoreSession と BootstrapGate、apiClient.ts の 401 での clearSession と読み込み直し、AppNav のサインアウト）の重なりを Quint のモデルと TLC で全状態検査する。session.store・auth.ts・apiClient.ts・main.tsx・AppNav.tsx・/_authenticated と /login の route、OrganizationWorkspace のセッション依存に触れる変更で使う。
---

# verify-auth-session

起動時のセッション復元と、401 による clearSession・サインアウトが、どの順序で重なっても画面のセッションが矛盾しないかを検査する。モデルは `formal/auth-session/authSession.qnt`（Quint）にあり、コードの各部分との対応はその冒頭に書いてある。検査は `quint verify --backend tlc` で TLC が全状態をたどる。

## 何を保証するか

| 性質（Quint の名前） | 平易な言い方 | 破れたときの害 |
| --- | --- | --- |
| `restoreNeverOverwrites` | `/auth/me` の結果は、status が loading の間にだけ書かれる | 401 やサインアウトで消したセッションを、遅れて届いた復元結果が上書きする |
| `noResurrection` | 同じ読み込みの中で一度 clearSession したら、authenticated に戻らない | サインアウトしたのに、画面がサインイン済みに戻る |
| `noRequestBeforeRestore` | セッションの復元が終わる前に `/api/*` を送らない | 復元前の 401 が clearSession し、その後の復元結果と競合する |
| `quiescentUnauthenticatedOnLogin` | 通信・遷移・読み込み直しが終わったとき、未認証なら `/login` にいる | 未認証のまま業務画面が残る |
| `logoutAlertIsTrue` | 「サインアウトできませんでした」は、gateway にセッションが残っているときだけ出る | 利用者はサインアウトできていないと誤解する |

`restoreNeverOverwrites`・`noResurrection`・`noRequestBeforeRestore` は、`BootstrapGate` が loading の間 `RouterProvider` を描画しないことで成り立つ。`noGate` 構成は、この前提を外すと 3 つとも破れることを示す。

## 実行

repo の root から相対パスで呼ぶ（許可ルールが `formal/*/check.sh` の形で書かれているため）。

```sh
bash formal/auth-session/check.sh
```

構成と性質の組 13 個を期待値と照合し、全部 `ok` なら exit 0 を返す。Quint は `pnpm dlx` で 0.33.1 に固定し、TLC 用の Java は `mise exec` で Temurin 21 を使う。初回の取得と protobuf の脆弱性警告については `verify-kanban-move` と同じである。

| 構成（Quint の module） | 前提 | 期待値 |
| --- | --- | --- |
| `current` | 今のコード。サインアウトの応答は失われない | 5 性質とも成り立つ |
| `lostResponse` | gateway がサインアウトを処理した後、応答が失敗として届くことを許す | `logoutAlertIsTrue` だけ破れる（未修正の指摘 A1） |
| `expiredLogout` | セッション切れの後の `POST /auth/logout` を gateway が失敗で返すと仮定する | `logoutAlertIsTrue` が破れる（仮説 A2） |
| `noGate` | `BootstrapGate` が無いと仮定し、応答の喪失も許す | 上の 3 性質が破れる（前提の確認） |

`verify` は実行中に Apalache のサーバーをポート 8822 で開く。別の検査と同時に走ると `Address already in use` で失敗し、`check.sh` はその組を `error` と出す。`error` の組は、他の検査が終わってから `bash formal/auth-session/check.sh <module> <invariant>` で流し直す。

## 反例の読み方

- `bash formal/auth-session/check.sh <module> <invariant>`: TLC の最短の反例。変数名は `<module>_authSession_<変数>`、各一歩の操作名は `State n: <..._<action> line ...>` に出る
- `bash formal/auth-session/check.sh --trace <module> <invariant>`: 模擬実行の反例。各一歩に `mbt::actionTaken` が付く

報告では、反例を利用者の操作と通信の出来事の手順に直す。action とコードの対応は下の表にある。

## 未修正の指摘

**A1: サインアウトの応答が失われると、サインアウトできたのに失敗の警告が出る。**（`lostResponse`、6 状態）

1. 利用者がサインインした状態で業務画面を開く
2. 「サインアウト」を押す。gateway はセッションを終える
3. 応答がタイムアウトや通信断で届かず、`fetch` が reject する
4. `handleSignOut` の `catch` が「サインアウトできませんでした。もう一度お試しください。」を出す。status は authenticated のままで、業務画面も残る

害: 利用者はサインアウトできていないと考え、共有端末なら操作を続けるか、押し直す。押し直したときの結果は、セッションが無いときの gateway の応答次第である（A2）。次の `/api/*` は 401 になり、`handleUnauthorized` が `/login` へ読み込み直すので、セッションが残り続けることは無い。

**A2（仮説）: セッション切れの後にサインアウトを押すと、失敗の警告が出続ける。**（`expiredLogout`、8 状態）gateway が、セッションの無い `POST /auth/logout` を失敗で返す場合に限る。この応答はリポジトリ内の資料からは確かめられていない。成り立つなら、A1 の後に押し直しても警告が出続け、ボタンでは `/login` へ移れない。

## 変更が対象に触れるかの判断

| ファイル | 関数・箇所 | モデルの対応 |
| --- | --- | --- |
| `apps/web/src/main.tsx` | `restoreSession`・`BootstrapGate`・`bootstrap` | `restoreAnswer`・`restoreApply`・`routerShown`・`resetPage` |
| `apps/web/src/lib/auth.ts` | `fetchSession`（401・5xx・timeout の振り分け） | `restoreAnswer` |
| `apps/web/src/lib/stores/session.store.ts` | `setSession`・`setStatus`・`clearSession` | `status` の更新 |
| `apps/web/src/lib/apiClient.ts` | `requestJson` の 401・`handleUnauthorized` | `serverAnswer`・`receive`・`reloadToLogin` |
| `apps/web/src/components/AppNav.tsx` | `handleSignOut` | `logoutClick`・`logoutServer`・`logoutReceive`・`navigateDone` |
| `apps/web/src/routes/_authenticated/route.tsx` | `beforeLoad` | `restoreApply` の `/login` への移動 |
| `apps/web/src/routes/login/route.tsx` | サインインのボタン | `signIn` |
| `apps/web/src/components/OrganizationWorkspace.tsx` | `key={user?.id}` による再マウントと再取得 | `sendRequest` が clearSession 後も送れること |

## 変更したときの手順

1. 差分を上の表と突き合わせ、モデルのどの action が変わるかを決める
2. 意図した変更なら、同じ変更をモデルに入れる。`await` を挟む処理は別の action に分ける
3. `bash formal/auth-session/check.sh` を実行する
4. `FAIL` なら反例を読み、実際のバグかモデルの誤りかを判定する
   - 実際のバグ: 反例の手順をコードで再現できる。性質を弱めて通さず、手順をそのまま報告する
   - モデルの誤り: コードでは起きない一歩がある。その一歩に当たるコードの行を示してからモデルを直す
5. A1 を直したら、`lostResponse/logoutAlertIsTrue` の期待値を `pass` にする
6. 対応を確かめ終えたら、下の「同期した commit」を進める

## 範囲と仮定

- 1 つのタブだけを扱う。別のタブのサインアウトは、gateway のセッション切れ（`expire`）として表す
- 画面の要求は 2 本まで。要求ごとの API の違いは区別しない
- gate が開いた直後の router の描画と `beforeLoad` は、`restoreApply` と同じ一歩にまとめる。通信を挟まないため
- `queryClient.clear()` による要求の取り消しはモデルに無い。取り消された要求も応答が届きうるとして扱う（過大近似）
- サインインは gateway への全画面の遷移なので、ページの読み込みとして扱う。gateway 側の画面はモデルに無い
- `unavailable` の「再試行」とブラウザの再読み込みは `userReload` にまとめる
- 503 などでサインアウトが処理されなかったときは、セッションが別の理由で切れていても `logoutAlertIsTrue` の対象にしない。クライアントには知りようがないため

## 同期した commit

`8c50041`（2026-12-02 時点の main）。上の表のファイルがこの commit より後に変わっていたら、`git log 8c50041..HEAD -- <表のファイル>` で差分を読み、モデルを見直してから、この行の commit を進める。

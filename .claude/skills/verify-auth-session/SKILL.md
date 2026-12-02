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

構成と性質の組 15 個を期待値と照合し、全部 `ok` なら exit 0 を返す。Quint は `pnpm dlx` で 0.33.1 に固定し、TLC 用の Java は `mise exec` で Temurin 21 を使う。初回の取得と protobuf の脆弱性警告については `verify-kanban-move` と同じである。

| 構成（Quint の module） | 前提 | 期待値 |
| --- | --- | --- |
| `current` | 今のコード。サインアウトの応答は失われない | 5 性質とも成り立つ |
| `lostResponse` | gateway がサインアウトを処理した後、応答が失敗として届くことを許す | 成り立つ（直した指摘 A1） |
| `expiredLogout` | セッション切れの後の `POST /auth/logout` を gateway が失敗で返すと仮定する | 成り立つ（仮説 A2 も同じ修正で閉じる） |
| `beforeConfirm` | A1 の修正前（失敗の後に `/auth/me` で確かめない）。上の 2 つを両方許す | `logoutAlertIsTrue` が破れる（A1 の再現） |
| `noGate` | `BootstrapGate` が無いと仮定し、応答の喪失も許す | 復元にかかわる 3 性質が破れる（前提の確認） |

`verify` は実行中に Apalache のサーバーをポート 8822 で開く。別の検査と同時に走ると `Address already in use` で失敗し、`check.sh` はその組を `error` と出す。`error` の組は、他の検査が終わってから `bash formal/auth-session/check.sh <module> <invariant>` で流し直す。

## 反例の読み方

- `bash formal/auth-session/check.sh <module> <invariant>`: TLC の最短の反例。変数名は `<module>_authSession_<変数>`、各一歩の操作名は `State n: <..._<action> line ...>` に出る
- `bash formal/auth-session/check.sh --trace <module> <invariant>`: 模擬実行の反例。各一歩に `mbt::actionTaken` が付く

報告では、反例を利用者の操作と通信の出来事の手順に直す。action とコードの対応は下の表にある。

## 直した指摘

**A1: サインアウトの応答が失われると、サインアウトできたのに失敗の警告が出る。** 修正前の反例（`beforeConfirm`）の手順は次のとおり。

1. 利用者がサインインした状態で業務画面を開く
2. 「サインアウト」を押す。gateway はセッションを終える
3. 応答がタイムアウトや通信断で届かず、`fetch` が reject する
4. `handleSignOut` の `catch` が「サインアウトできませんでした。もう一度お試しください。」を出す。status は authenticated のままで、業務画面も残る

害は、利用者がサインアウトできていないと誤解することだった。次の `/api/*` が 401 になれば `/login` へ読み込み直すので、セッションが残り続けることは無かった。

**A2（仮説）: セッション切れの後にサインアウトを押すと、失敗の警告が出続ける。** gateway が、セッションの無い `POST /auth/logout` を失敗で返す場合に限る。この応答はリポジトリ内の資料からは確かめられていない。

修正: `AppNav.tsx` の `signOut` は、`POST /auth/logout` が失敗（reject または `!ok`）したら `fetchSession()` で `/auth/me` を確かめる。unauthenticated ならサインアウト済みとして、成功時と同じく clearSession・`queryClient.clear()`・`/login` への遷移をする。authenticated か unavailable なら警告を出す。モデルでは `logoutReceive` が `checking` に移り、`logoutCheck` が確認の結果を反映する。

確認の `/auth/me` も失われた（unavailable）ときは、サインアウトできていても警告が出る。クライアントには確かめようがないので、`logoutAlertIsTrue` の対象から外している。

## 変更が対象に触れるかの判断

| ファイル | 関数・箇所 | モデルの対応 |
| --- | --- | --- |
| `apps/web/src/main.tsx` | `restoreSession`・`BootstrapGate`・`bootstrap` | `restoreAnswer`・`restoreApply`・`routerShown`・`resetPage` |
| `apps/web/src/lib/auth.ts` | `fetchSession`（401・5xx・timeout の振り分け） | `restoreAnswer` |
| `apps/web/src/lib/stores/session.store.ts` | `setSession`・`setStatus`・`clearSession` | `status` の更新 |
| `apps/web/src/lib/apiClient.ts` | `requestJson` の 401・`handleUnauthorized` | `serverAnswer`・`receive`・`reloadToLogin` |
| `apps/web/src/components/AppNav.tsx` | `handleSignOut`・`signOut`（失敗後の `/auth/me`） | `logoutClick`・`logoutServer`・`logoutReceive`・`logoutCheck`・`navigateDone` |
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
5. 対応を確かめ終えたら、下の「同期した commit」を進める

## 範囲と仮定

- 1 つのタブだけを扱う。別のタブのサインアウトは、gateway のセッション切れ（`expire`）として表す
- 画面の要求は 2 本まで。要求ごとの API の違いは区別しない
- gate が開いた直後の router の描画と `beforeLoad` は、`restoreApply` と同じ一歩にまとめる。通信を挟まないため
- `queryClient.clear()` による要求の取り消しはモデルに無い。取り消された要求も応答が届きうるとして扱う（過大近似）
- サインインは gateway への全画面の遷移なので、ページの読み込みとして扱う。gateway 側の画面はモデルに無い
- `unavailable` の「再試行」とブラウザの再読み込みは `userReload` にまとめる
- 503 などでサインアウトが処理されなかったときは、セッションが別の理由で切れていても `logoutAlertIsTrue` の対象にしない。クライアントには知りようがないため
- 失敗後の `/auth/me` の応答と画面への反映は、`logoutCheck` の 1 つの一歩にまとめる。間にセッションが切れても、判断の時点の警告は事実だから

## 同期した commit

A1 を直した commit（件名「fix: サインアウトの応答が失われるとサインアウト済みなのに失敗と表示する不具合を直す」、2026-12-02）。この commit で `AppNav.tsx` の `signOut` とモデルの対応を確かめた。表のほかのファイルは `8c50041` から変わっていない。

表のファイルがこの commit より後に変わっていたら、`git log <この commit>..HEAD -- <表のファイル>` で差分を読み、モデルを見直す。見直してから、この節の commit を進める。commit の hash は `git log --format=%h -1 --grep='サインアウトの応答が失われる'` で引ける。

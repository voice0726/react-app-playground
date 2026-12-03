---
name: verify-org-switch
description: 組織の切り替え（OrganizationWorkspace の activateOrganization。取得の取り消し・query cache と mutation cache の消去・kanban store の消去・保存中の切り替えの禁止・組織作成からの切り替え）を Quint のモデルと TLC で全状態検査する。apps/web/src/components/OrganizationWorkspace.tsx、kanban.store.ts、tasks の保存と route、queryKeys の組織 ID、queryClient の既定値、@tanstack/react-query・react・@tanstack/react-router の版に触れる変更で使う。
---

# verify-org-switch

組織を切り替える操作について、取得・保存・React の描画のあらゆる順序を検査する。モデルは `formal/org-switch/orgSwitch.qnt`（Quint）にあり、コードの各部分との対応はその冒頭に書いてある。検査は `quint verify --backend tlc` で TLC が全状態をたどる。

## 何を保証するか

| 性質（Quint の名前） | 平易な言い方 | 破れたときの害 |
| --- | --- | --- |
| `noForeignLock` | 前の組織のタスクの移動が、切り替え後も `pendingMove` に残らない | 新しい組織のボードで `startMove` が false を返し、移動が黙って無視される |
| `noForeignSave` | 前の組織の保存が、切り替え後も走り続けない | その `onSettled` の再取得と `finishMove` が、新しい組織の画面の上で動く |
| `storeHoldsOnlySelectedOrg` | 切り替えを終えた後、kanban store は選択中の組織の一覧か空だけを持つ | 新しい組織のタスク画面に、前の組織のタスクが混ざる |
| `noRequestForOtherOrg` | 切り替えを始めた後、前の組織の `X-Organization-ID` 付きの GET を送らない | 前の組織のデータを取り直し、cache に残す |
| `cacheHoldsOnlySelectedOrg` | 切り替えを終えた後、query cache に前の組織の data も取得中の query も無い | 前の組織へ戻ったとき、切り替え中に取った古い data が staleTime の間そのまま出る |

## 実行

```sh
formal/org-switch/check.sh
```

構成と性質の組 17 個を期待値と照合し、全部 `ok` なら exit 0 を返す（2026-12-02 に全部 `ok` を確認）。Quint・Apalache・Java の取得は `verify-kanban-move` と同じで、`pnpm dlx` で Quint 0.33.1 を、`mise exec` で Temurin 21 を使う。権限設定が `bash formal/*/check.sh` の形を許可しているので、repo の root から相対パスでこの形で呼ぶ。

| 構成（Quint の module） | 前提 | 期待値 |
| --- | --- | --- |
| `selectOnly` | 切り替えは組織の選択欄からだけ行う | 5 性質とも成り立つ |
| `withCreate` | 組織作成の成功からの切り替えも含める。切り替えの描画が、router の描画・observer の通知による描画・利用者の次の操作より先に走る（`RENDER_FIRST`）。react-dom 19.3.1 で成り立つ | 5 性質とも成り立つ |
| `withCreateAnyOrder` | `withCreate` から描画順の制約を外す。React の lane の扱いが変わった場合を表す | 5 性質とも破れる（下の「描画順の根拠」） |
| `noGuard` | 選択欄の `disabled` と `isMutating() === 0` の確認を外す | `noForeignLock`・`noForeignSave` が破れる。モデルが保存中の切り替えを検出できることの確認である |

## 描画順の根拠

react-dom 19.3.1 では、`withCreateAnyOrder` の反例の順序は起きない。他の描画が起きると、保留中の `setSwitching(true)` と `setSelectedId` も同じ描画で処理されるためである。根拠は次のとおり。

| 事実 | 出典（2026-12-03 に確認） |
| --- | --- |
| 組織作成の成功は離散イベントの外で `activateOrganization` を呼ぶ。そのため `setSwitching`・`setSelectedId`・`setOpened` は DefaultLane（32）に入る | `react-dom-client.*.js` の `requestUpdateLane`・`resolveUpdatePriority`（`window.event` が無ければ `DefaultEventPriority`） |
| `useQuery` の observer は `useSyncExternalStore` で購読する。通知による描画は SyncLane（2）になる | `@tanstack/react-query` 5.108.4 の `useBaseQuery.js`、react-dom の `forceStoreRerender` |
| router の状態は `useRouterState` → `@tanstack/react-store` 0.11.2 の `useSelector` → `useSyncExternalStoreWithSelector` で購読する。更新は SyncLane になる | `@tanstack/react-router` 1.170.46 の `useRouterState.js`、react-store の `useSelector.js` |
| 保留中の SyncLane・InputContinuousLane・DefaultLane は、同じ描画にまとめて処理される | react-dom の `getHighestPriorityLanes`（`lanes & 42` を返す） |
| router の遷移の確定は `React.startTransition` の中で行う。transition lane の描画は DefaultLane の後になる。その中の store の更新も SyncLane である | `@tanstack/react-router` の `Transitioner.js`、`@tanstack/router-core` の `load-client.js` |
| 利用者の操作は、その描画まで組織作成のモーダルの overlay に遮られる。`setOpened(false)` が切り替えの state と同じ描画で反映されるためである | `OrganizationWorkspace.tsx` の `onSuccess` |

`node .claude/skills/verify-org-switch/lane-check.cjs apps/web` で、入っている react-dom の挙動を確かめられる。`NODE_ENV=production` を付けると本番版を確かめる。この script は `OrganizationWorkspace` と同じ形の親子で、保留中の state を含まない子の描画が起きないことを見る。2026-12-03 に、開発版・本番版とも全部 `ok` だった。React の版を上げたら、この script を流し直す。`FAIL` が出たら、`withCreate` の結果は当てにならない。`withCreateAnyOrder` の反例が実際に起きるとして扱う。

`withCreateAnyOrder` は、その描画より先に古い組織の画面が描画される順序を許す。そこで次の反例が出る。

1. タスク画面で一覧の取得中に「組織を作成」を開き、作成する
2. 作成の応答で cache が消え、取得は取り消される。取り消しの通知はまだ描画されていない
3. 切り替えの描画より先に、通知による TasksRoute の描画が走る。消えた query を作り直し、前の組織の一覧を取りに行く（`noRequestForOtherOrg`・`cacheHoldsOnlySelectedOrg`）
4. その応答が store に入り（`storeHoldsOnlySelectedOrg`）、前の組織のタスクを移せる（`noForeignLock`・`noForeignSave`）

モデルの `move` は `pm` と `mutOrg` を同じ組織にし、`settle` は両方を外す。そのため `noForeignLock` と `noForeignSave` は同じ状態で破れる。

`routerRender` だけで `noRequestForOtherOrg` を破る、6 状態の反例もある。router の描画が切り替えの描画より先に走り、前の組織のままダッシュボードを mount する。

2026-12-02 に `verify-web` の `journeys/org-switch-requests.mjs` でも確かめた。タスク画面とダッシュボードの 2 か所で組織を作り、選択欄でも 1 回切り替えた。3 回とも、切り替え後の GET はすべて新しい組織の `X-Organization-ID` だった。前の組織の GET は 0 件だった。MSW では取得の遅延を注入できない。そのため手順 2 の「取得中に作成の応答が届く」順序は、ブラウザでは作れていない。この順序の安全は、上の lane の扱いで示している。Scheduler の MessageChannel と notifyManager の `setTimeout(0)` の先後には依らない。

`verify` は実行中に Apalache のサーバーをポート 8822 で開く。別の検査と同時に走らせると `Address already in use` で失敗し、`check.sh` はその組を `error` と出す。`error` の組は、他の検査が終わってから流し直す。

## 反例の読み方

- `formal/org-switch/check.sh <module> <invariant>`: TLC の反例。性質を破る最短の手順になる。状態は record `s` 1 つで出る
- `formal/org-switch/check.sh --trace <module> <invariant>`: 模擬実行の反例。各一歩に `mbt::actionTaken`（操作名）が付く

報告では、反例を利用者の操作・通信の完了・描画の手順に直して書く。各一歩の名前とコードの対応は、下の表にある。`render`・`routerRender`・`notifyRender` の順序が効いている反例は、「描画順の根拠」に照らして、その順序が起きるかを先に判定する。ブラウザで確かめるには `verify-web` の `journeys/org-switch-requests.mjs` を流し、`notes.txt` で前の組織の `X-Organization-ID` を持つ GET の件数を見る。

## 変更が対象に触れるかの判断

次のどれかに触れたら、この検査を実行する。

| ファイル | 関数・箇所 | モデルの対応 |
| --- | --- | --- |
| `apps/web/src/components/OrganizationWorkspace.tsx` | `activateOrganization` | `selectSwitch`・`createSuccess`・`activateBody`・`navEnd` |
| 同上 | 選択欄の `disabled`・`onChange` の `isMutating()`、「組織を作成」の `disabled` | `guardOk` |
| 同上 | 組織作成の後の切り替えの描画の順序 | `RENDER_FIRST`・`renderedSwitchOk` |
| 同上 | `createOrganization` の `onSuccess`、モーダル | `openCreate`・`submitCreate`・`createSuccess`・`createFail` |
| 同上 | `WorkspaceContent` の `switching` 中の Loader、`OrganizationContext.Provider` の `key` | `remount` |
| `apps/web/src/features/tasks/stores/kanban.store.ts` | `pendingMove`・`startMove`・`finishMove`・`setTasks` | `pm`・`move`・`settle`・`store` |
| `apps/web/src/features/tasks/components/KanbanBoard.tsx` | `handleStatusChange` | `move`・`respond`・`settle` |
| `apps/web/src/features/tasks/api/mutations.ts` | `useUpdateTaskStatus` の `onSettled` | `respond` |
| `apps/web/src/routes/_authenticated/tasks/route.tsx` | `useEffect` の `setTasks` | `remount`・`notifyRender` |
| `apps/web/src/features/*/api/queries.ts` ほか | queryKey に組織 ID を含めること | `tq`・`oq` を組織ごとに持つこと |
| `apps/web/src/lib/queryClient.ts` | `staleTime` | `focusRefetch` |
| `pnpm-lock.yaml` | `@tanstack/query-core`（5.108.4 で確認）・`react`・`react-dom`（19.3.1）の版 | `cancelQueries` の revert、`mutationCache.clear()` が mutation を止めないこと、mutation の `pending` が `mutate` の中で同期に立つこと、observer の通知が `setTimeout(0)` であること、離散イベントの描画が microtask で走ること |
| 同上 | `react-dom`・`@tanstack/react-query`・`@tanstack/react-router`（1.170.46）・`@tanstack/react-store`（0.11.2）の版 | `RENDER_FIRST`。「描画順の根拠」の表を見直し、`lane-check.cjs` を流す |

## 変更したときの手順

1. 差分を上の表と突き合わせ、モデルのどの action が変わるかを決める
2. 意図した変更なら、同じ変更をモデルに入れる。macrotask を挟む処理（通信の完了、描画）は、モデルでも別の action に分ける
3. `formal/org-switch/check.sh` を実行する
4. `FAIL` なら反例を読み、次のどちらかを判定する
   - 実際のバグ: 反例の手順をコードで再現できる。性質やモデルを弱めて通さず、手順をそのまま報告する
   - モデルの誤り: 反例の手順に、コードでは起きない一歩がある。その一歩に当たるコードの行を示してからモデルを直す
5. コードとモデルの対応を確かめ終えたら、下の「同期した commit」を進める

## 範囲と仮定

- 組織は 2 つ。組織作成で作られる組織は「選択中でない方」で表す。作られた組織は data を持たないので、cache を消した後の状態は既存の組織と区別がない
- 組織ごとの query は、tasks 一覧とダッシュボードの 2 つで代表する。顧客・請求書・チケットの一覧と詳細は、queryKey に組織 ID を含む点でダッシュボードと同じ扱いになる
- 保存はタスクの移動（`useUpdateTaskStatus`）だけを持つ。他の mutation も `isMutating()` に数えられる点は同じだが、`pendingMove` のような store の排他は持たない
- 利用者は「組織を作成」を、`useIsMutating` の再描画が追いつく前（`setTimeout(0)` の間）に押せないと仮定する。ボタンの `disabled` は描画済みの値を見るので、その間だけ保存中でも押せる。モーダルを開いた後の送信は保存の有無を確かめない
- モーダルが開いている間、背後のボードは操作できないと仮定する
- `withCreate` は、切り替えの描画（`render`）が router の描画（`routerRender`）・通知による描画（`notifyRender`）・利用者の操作より先に走るとする。react-dom 19.3.1 で成り立つ根拠は「描画順の根拠」にある
- 選択欄からの切り替え（`selectOnly`）は、クリックの描画が microtask で `cancelQueries` の完了より先に走るとして、切り替えの開始と描画を 1 歩にまとめている
- 通信の失敗は一覧の取得だけを持つ。保存の応答は成否を区別しない。`onSettled` は成否どちらでも同じ取り直しをするためである
- 他の利用者による変更、ログアウトや別ユーザーでのログイン、`sessionStorage` の選択の復元は、モデルに無い

## 同期した commit

`8c50041`（2026-12-02 時点の main）。上の表のファイルについて、この commit でモデルとの対応を確かめた。PR #142（組織切り替えの形式検証）のレビュー対応で、選択欄の経路の `switching` をコードに合わせて直したときも、「描画順の根拠」を足したときも、表のファイルはこの commit から変わっていない。表のファイルがこの commit より後に変わっていたら、`git log 8c50041..HEAD -- <表のファイル>` で差分を読み、モデルを見直す。見直してから、この行の commit を進める。

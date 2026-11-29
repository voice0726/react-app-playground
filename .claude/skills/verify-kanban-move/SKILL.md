---
name: verify-kanban-move
description: タスクボードの状態移動の保存（KanbanBoard の handleStatusChange、楽観的更新・保存ロック・失敗時の巻き戻し・一覧の再取得）を Quint のモデルと TLC で全状態検査する。apps/web/src/features/tasks の移動・保存・store・query、tasks route の同期、queryClient の既定値、@tanstack/react-query の版に触れる変更で使う。
---

# verify-kanban-move

タスクボードで列を移す操作について、保存・巻き戻し・一覧の再取得のあらゆる順序を検査する。モデルは `formal/kanban-move/kanbanMove.qnt`（Quint）にあり、コードの各部分との対応はその冒頭に書いてある。検査は `quint verify --backend tlc` で TLC が全状態をたどる。

## 何を保証するか

| 性質（Quint の名前） | 平易な言い方 | 破れたときの害 |
| --- | --- | --- |
| `atMostOneSave` | 移動の保存中は、次の移動を受け付けない | 保存が交差し、後から届いた応答が別の移動の結果で画面を上書きする |
| `quiescentBoardMatchesServer` | 保存も取得も終わり読み込みエラーも出ていないとき、ボードの列はサーバーの状態と一致する | 利用者は保存されていない列を正しいと信じる |
| `unlockedBoardMatchesServer` | 保存が終わってロックが外れた時点でも同じ。失敗時の「元の状態に戻しました」が事実である | 警告の文言が事実と違い、利用者が操作をやり直して二重に変更する |

## 実行

```sh
formal/kanban-move/check.sh
```

構成と性質の組 8 つを期待値と照合し、全部 `ok` なら exit 0 を返す。Quint は `pnpm dlx` で 0.33.1 に固定して取得する。初回は Quint が Apalache の配布物と Rust の評価器を `~/.quint/` に取得する。TLC 用の Java は `mise exec` で Temurin 21 を使い、グローバルの mise 設定は変えない。

| 構成（Quint の module） | 前提 | 期待値 |
| --- | --- | --- |
| `reliable` | 一覧の取得は失敗せず、応答はサーバーで起きたことを伝える | 3 性質とも成り立つ |
| `lockCheck` | 取得失敗と応答の喪失を両方許す | 3 性質とも成り立つ |
| `fetchFailures` | 取得失敗を許す | `quiescentBoardMatchesServer` が成り立つ（直した指摘 F1） |
| `lostResponse` | 応答の喪失を許す | `unlockedBoardMatchesServer` が成り立つ（直した指摘 F2） |

`verify` は実行のたびに、Apalache が同梱する protobuf についての脆弱性警告を出す。検査の結果には関係しない。警告は消さずに残している。

## 反例の読み方

pstack の `/statechart` は Quint に対応していない。`quint compile --target tlaplus` の出力も、Apalache 専用のモジュールに依存し性質の定義を落とすので、`/statechart` には渡せない（2026-11-29 に確認）。反例は次の 2 つで読む。

- `formal/kanban-move/check.sh <module> <invariant>`: TLC の反例。性質を破る最短の手順になる。変数名は `<module>_kanbanMove_<変数>` の形で出て、多くの一歩の操作名は `step` としか出ない
- `formal/kanban-move/check.sh --trace <module> <invariant>`: 模擬実行の反例。最短とは限らないが、各一歩に `mbt::actionTaken`（操作名）と `mbt::nondetPicks`（選ばれたタスク・列・保存）が付く

報告では、反例を利用者の操作と通信の出来事の手順に直して書く。各一歩の名前とコードの対応は、下の「変更が対象に触れるかの判断」の表にある。

## 直した指摘

次の 2 件は形式検査で見つかり、直した。期待値を `violated` に戻すと、修正前のモデルでの反例を再現できる。

**F1: 失敗時の巻き戻しが、保存中に届いた新しい値を上書きする。** 修正前の `handleStatusChange` は移動前の `task.status` を控え、PATCH が失敗するとその値へ戻していた。反例の手順は次のとおり。

1. 一覧の再取得が失敗し、画面に古い列が残る（警告「タスクを読み込めませんでした。」は出ている）
2. 利用者がそのタスクを移す。コードは画面上の古い列を `task.status` として控える
3. 保存中にフォーカス時の再取得が成功し、正しい列に更新される。警告は消える
4. PATCH が失敗し、ボードは控えた古い列へ戻る。警告は出ないが、サーバーとは違う列になる

モデルは書き手が 1 人だけと仮定している。他の利用者が同じタスクを動かす環境では、手順 1 の「画面が古い」状態は取得失敗が無くても起きると考えられる。この点はモデルでは検査していない仮説である。

**F2: サーバーで保存できた後に応答が失敗として届くと、画面だけが元に戻る。** タイムアウトや通信断で起きる。修正前は一覧の取り直しが `onSuccess` にあり、失敗の応答では一覧を取り直さなかった。「元の状態に戻しました」と出たまま、サーバーは移動後の列になっていた。

修正では、`useUpdateTaskStatus` の取り直しを `onSettled` に移して失敗時も一覧を取り直す。`catch` の巻き戻しは、控えた `task.status` ではなく取り直した query data の列へ戻す。`onError` で invalidate するだけでは F1 は直らない。`mutateAsync` の reject は取り直しの完了を待ってから `catch` に来るので、控えた古い列で戻すと、取り直しで正しくなったボードを上書きする。警告の文言は「サーバーの最新の状態を表示しています。」に変えた。F2 では移動後の列が表示されるので、「元の状態に戻しました」は事実と違うためである。

## 変更が対象に触れるかの判断

次のどれかに触れたら、この検査を実行する。

| ファイル | 関数・箇所 | モデルの対応 |
| --- | --- | --- |
| `apps/web/src/features/tasks/components/KanbanBoard.tsx` | `handleStatusChange`・`handleDragEnd`・`statusChangeLock` | `move`・`responseError`・`lock` |
| `apps/web/src/features/tasks/components/TaskCard.tsx` | `TaskStatusSelect` の `onChange` | `move` |
| `apps/web/src/features/tasks/stores/kanban.store.ts` | `moveTask`・`setTasks` | `board` の更新 |
| `apps/web/src/features/tasks/api/mutations.ts` | `useUpdateTaskStatus` の `onSettled` | `responseOk`・`responseError` |
| `apps/web/src/features/tasks/api/queries.ts` | `useTasks` | `fetch`・`cache` |
| `apps/web/src/routes/_authenticated/tasks/route.tsx` | `useEffect` の `setTasks`・`isError` の警告 | `fetchResolve`・`loadError` |
| `apps/web/src/lib/queryClient.ts` | `retry`・`staleTime` | `fetchFail`・`backgroundFetch` |
| `pnpm-lock.yaml` | `@tanstack/query-core` の版（5.108.1 で確認） | `invalidateQueries` の取り消し、`mutateAsync` が `onSuccess` を待つこと、structural sharing |

## 変更したときの手順

1. 差分を上の表と突き合わせ、モデルのどの action が変わるかを決める
2. 意図した変更なら、同じ変更をモデルに入れる。1 回の `await` を挟む処理は、モデルでも別の action に分ける
3. `formal/kanban-move/check.sh` を実行する
4. `FAIL` なら反例を読み、次のどちらかを判定する
   - 実際のバグ: 反例の手順をコードで再現できる。性質やモデルを弱めて通さず、手順をそのまま報告する
   - モデルの誤り: 反例の手順に、コードでは起きない一歩がある。その一歩に当たるコードの行を示してからモデルを直す
5. コードとモデルの対応を確かめ終えたら、下の「同期した commit」を進める

## 範囲と仮定

- タスク 2 件・状態 3 種の全状態を検査する。2026-11-29 に、TLA+ で書いた同じモデルで、`reliable` と `lockCheck` に当たる構成がタスク 3 件でも通ることを確かめた
- 書き手はこの画面 1 つだけ。他の利用者の同時編集はモデルに無い
- `useEffect` による `setTasks` は、取得の完了と同じ一歩として扱う。完了と effect の間に利用者の操作が入る順序は検査していない
- 保存中に選択欄とグリップを無効にする UI（`isStatusChangePending`）はモデルに無い。ロックは handler の `statusChangeLock` だけで成り立つことを確かめている
- ダッシュボードの invalidate、タスク作成フォームはモデルに無い

## 同期した commit

`ca84d52`（2026-11-29、F1・F2 の修正）。上の表のファイルについて、この commit でモデルとの対応を確かめた。表のファイルがこの commit より後に変わっていたら、`git log ca84d52..HEAD -- <表のファイル>` で差分を読み、モデルを見直す。見直してから、この行の commit を進める。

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
| `savingBoardShowsTarget` | 保存の応答が届くまで、移したタスクは移動先の列に表示され続ける | 保存中にカードが元の列へ戻り、利用者は移動が取り消されたと誤解してやり直す |

「画面への反映」は、route の `useEffect` が query data で store を置き換えることを指す。最初の 2 つの性質は、反映が終わった状態だけを見る。

## 実行

```sh
formal/kanban-move/check.sh
```

構成と性質の組 10 個を期待値と照合し、全部 `ok` なら exit 0 を返す。Quint は `pnpm dlx` で 0.33.1 に固定して取得する。初回は Quint が Apalache の配布物と Rust の評価器を `~/.quint/` に取得する。TLC 用の Java は `mise exec` で Temurin 21 を使い、グローバルの mise 設定は変えない。

| 構成（Quint の module） | 前提 | 期待値 |
| --- | --- | --- |
| `reliable` | 一覧の取得は失敗せず、応答はサーバーで起きたことを伝える | 4 性質とも成り立つ（直した指摘 F3） |
| `lockCheck` | 取得失敗と応答の喪失を両方許す | 4 性質とも成り立つ |
| `fetchFailures` | 取得失敗を許す | `quiescentBoardMatchesServer` が成り立つ（直した指摘 F1） |
| `lostResponse` | 応答の喪失を許す | `unlockedBoardMatchesServer` が成り立つ（直した指摘 F2） |

`verify` は実行のたびに、Apalache が同梱する protobuf についての脆弱性警告を出す。検査の結果には関係しない。警告は消さずに残している。

`verify` は実行中に Apalache のサーバーをポート 8822 で開く。別の worktree の検査と同時に走らせると `Address already in use` で失敗し、`check.sh` はその組を `error` と出す。`error` の組は、他の検査が終わってから流し直す。

## 反例の読み方

pstack の `/statechart` は Quint に対応していない。`quint compile --target tlaplus` の出力も、Apalache 専用のモジュールに依存し性質の定義を落とすので、`/statechart` には渡せない（2026-11-29 に確認）。反例は次の 2 つで読む。

- `formal/kanban-move/check.sh <module> <invariant>`: TLC の反例。性質を破る最短の手順になる。変数名は `<module>_kanbanMove_<変数>` の形で出て、多くの一歩の操作名は `step` としか出ない
- `formal/kanban-move/check.sh --trace <module> <invariant>`: 模擬実行の反例。最短とは限らないが、各一歩に `mbt::actionTaken`（操作名）と `mbt::nondetPicks`（選ばれたタスク・列・保存）が付く

報告では、反例を利用者の操作と通信の出来事の手順に直して書く。各一歩の名前とコードの対応は、下の「変更が対象に触れるかの判断」の表にある。

## 直した指摘

次の 3 件は形式検査で見つかり、直した。期待値を `violated` に戻しても、今のモデルでは反例は出ない。修正前の反例を読むには、修正前の commit のモデルで検査する。

**F1: 失敗時の巻き戻しが、保存中に届いた新しい値を上書きする。** 修正前の `handleStatusChange` は移動前の `task.status` を控え、PATCH が失敗するとその値へ戻していた。反例の手順は次のとおり。

1. 一覧の再取得が失敗し、画面に古い列が残る（警告「タスクを読み込めませんでした。」は出ている）
2. 利用者がそのタスクを移す。コードは画面上の古い列を `task.status` として控える
3. 保存中にフォーカス時の再取得が成功し、正しい列に更新される。警告は消える
4. PATCH が失敗し、ボードは控えた古い列へ戻る。警告は出ないが、サーバーとは違う列になる

モデルは書き手が 1 人だけと仮定している。他の利用者が同じタスクを動かす環境では、手順 1 の「画面が古い」状態は取得失敗が無くても起きると考えられる。この点はモデルでは検査していない仮説である。

**F2: サーバーで保存できた後に応答が失敗として届くと、画面だけが元に戻る。** タイムアウトや通信断で起きる。修正前は一覧の取り直しが `onSuccess` にあり、失敗の応答では一覧を取り直さなかった。「元の状態に戻しました」と出たまま、サーバーは移動後の列になっていた。

**F3: ロックが外れてから画面への反映が走るまでの間に移動すると、古い反映がその移動を上書きする。** `mutateAsync` は query data の更新で resolve し、`finally` がロックを外す。`setTasks` を呼ぶ `useEffect` はその後の描画で走る。修正前の反例は 2 つあった。

- `savingBoardShowsTarget`（8 状態）: 1 回目の保存が終わってロックが外れる。反映の前に 2 回目の移動をする。続いて走った 1 回目の反映が、2 回目の楽観的な移動を消す。表示は 2 回目の保存の後の再取得で正しくなる
- `quiescentBoardMatchesServer`・`unlockedBoardMatchesServer`（16 状態）: 同じ隙にもう一度移動し、その保存が失敗する。巻き戻しが、反映前の古い列を控えていたため、反映で正しくなったボードを古い列で上書きする。F1 と同じ根本原因が、取得の失敗なしに起きる

F3 は handler の水準の手順であり、修正前のコードで利用者が画面操作から起こせたかは確かめていない。モデルの `move` は handler のロック（修正前は `statusChangeLock`）だけを見る。修正前の画面では、保存中は選択欄とグリップが `updateTaskStatus.isPending` で無効になり、この無効化はモデルに無い。`isPending` が false になる描画と、反映の `useEffect` の前後関係は確かめていない。後者が先に走るなら、画面からは隙に入れない。下の修正は、画面から入れるかどうかに関わらず handler の水準で F3 の反例を消す。

修正は次の 4 点である。

- `useUpdateTaskStatus` の一覧の取り直しを `onSettled` に移し、失敗の応答でも取り直す（F2）
- 失敗時は、控えた `task.status` ではなく、取り直した query data にあるそのタスクの列へ戻す（F1、F3 の 16 状態の反例）
- 保存中の移動を store の `pendingMove` に控え、`setTasks` はそれを query data の上に重ねて反映する。`finishMove` で外す（F3 の 8 状態の反例）
- `finishMove` は成功時も、取り直した query data の列を置く。取り直せていない（失敗・保留・非表示）ときだけ移動先の列を残す

`onError` で一覧を invalidate するだけでは F1 は直らない。`mutateAsync` の reject は取り直しの完了を待ってから `catch` に来るので、控えた古い列で戻すと、取り直しで正しくなったボードを上書きする。警告の文言は「サーバーの最新の状態を表示しています。」に変えた。F2 では移動後の列が表示されるので、「元の状態に戻しました」は事実と違うためである。

## 変更が対象に触れるかの判断

次のどれかに触れたら、この検査を実行する。

| ファイル | 関数・箇所 | モデルの対応 |
| --- | --- | --- |
| `apps/web/src/features/tasks/components/KanbanBoard.tsx` | `handleStatusChange`・`handleDragEnd` | `move`・`responseError`・`finishMoves` |
| `apps/web/src/features/tasks/components/TaskCard.tsx` | `TaskStatusSelect` の `onChange` | `move` |
| `apps/web/src/features/tasks/stores/kanban.store.ts` | `startMove`（`pendingMove` による排他）・`finishMove`・`setTasks`（`pendingMove` を重ねる） | `lock`・`move`・`finishMoves`・`overlay` |
| `apps/web/src/features/tasks/api/mutations.ts` | `useUpdateTaskStatus` の `onSettled` | `responseOk`・`responseError` |
| `apps/web/src/features/tasks/api/queries.ts` | `useTasks` | `fetch`・`cache` |
| `apps/web/src/routes/_authenticated/tasks/route.tsx` | `useEffect` の `setTasks`・`isError` の警告 | `syncBoard`・`effectPending`・`loadError` |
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

- タスク 2 件・状態 3 種の全状態を検査する。タスク 3 件での検査は、画面への反映を分ける前の TLA+ のモデルで `reliable` と `lockCheck` に当たる構成について行っただけで、今のモデルでは行っていない
- 書き手はこの画面 1 つだけ。他の利用者の同時編集はモデルに無い
- タスクは status だけを持つ。`setTasks` は query data の参照が変わると、status 以外の項目だけが変わった取得でも store を置き換え、保存中の楽観的な移動を一時的に戻す。書き手が 1 人なら、status 以外が変わるのは保存中にタスクを作成した場合に限られる。タスク作成はモデルに無いので、この経路は検査していない
- ロックは store の `pendingMove` で、ボードの再マウントをまたいで残る。モデルはマウントを区別しないので、この共有はモデルの `lock` がそのまま表す。以前はインスタンスごとの `useRef` で、保存中に画面を離れて戻ると次の移動を送れた。そのとき古い保存の失敗処理が、新しい移動のタスクを巻き戻していた
- 保存中に選択欄とグリップを無効にする UI（`isStatusChangePending`）はモデルに無い。`atMostOneSave` は、この UI が無くても `startMove` の確認だけで成り立つ。一方、F3 の反例はこの UI を通らない手順なので、修正前のコードで画面操作から起きたかは未確認である
- 保存中に他の利用者が同じタスクを変えると、成功時の `finishMove` は取り直した一覧の列を置く。他の書き手はモデルに無いので、この経路は単体テストだけで確かめている
- ダッシュボードの invalidate、タスク作成フォームはモデルに無い

## 同期した commit

`1a86376`（2026-11-30、#138 レビュー指摘の修正）。上の表のファイルについて、この commit でモデルとの対応を確かめた。表のファイルがこの commit より後に変わっていたら、`git log 1a86376..HEAD -- <表のファイル>` で差分を読み、モデルを見直す。見直してから、この行の commit を進める。

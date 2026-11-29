---
name: verify-web
description: apps/web（Playground CRM）を MSW モードで専用ポートに起動し、Playwright で利用者と同じ操作をして画面・API 通信の証跡を残す。UI や API 契約に触れた変更が実アプリで動くことを示すとき、E2E を書く前に挙動を確かめるときに使う。実バックエンドとの結合確認には使わない（pnpm test:e2e を使う）。
---

# verify-web

apps/web を MSW のモックデータで起動し、ブラウザで操作して変更が動くことを示す。scripts はすべてリポジトリのどの worktree からでも動く。以下の `$S` は `.claude/skills/verify-web` を指す。

対象は MSW モードの画面操作である。MSW はページ読み込みごとにデータを初期化するため、再読み込みをまたぐ永続化・認証境界・ユーザー間分離はここでは示せない。それらはバックエンド結合 E2E（`pnpm test:e2e`、手順は `docs/local-development.md`）で確かめる。

## Launch

前提は 2 つある。`apps/web/src/routeTree.gen.ts` が無い新しい worktree では、先に `pnpm --filter @playground/web build` を実行する。Chromium が無ければ `pnpm exec playwright install chromium chromium-headless-shell` を実行する。

```sh
S=$(git rev-parse --show-toplevel)/.claude/skills/verify-web
run=$($S/scripts/launch.sh)        # 空きポートを自動で選ぶ。ポートを固定するなら launch.sh 54000
```

起動に失敗すると、`launch.sh` は起動したプロセスグループを止めて exit 1 を返す。Vite のログは run ディレクトリの `state/vite.log` に残り、そのパスを標準エラーに出す。

`launch.sh` は Vite を `VITE_USE_MSW=true` で `127.0.0.1:<port>` に起動し、`/mockServiceWorker.js` が 200 を返したら run ディレクトリ（`.verify-web/<日時>-<port>/`）を標準出力に出す。HTTP が応答しただけでは使える状態とは限らない。続けて必ず Doctor を通す。

起動は run ごとに別ポート・別プロセスグループである。複数の run を並べて動かしてよい。データは各ブラウザページの中にしかないので、run 同士で状態は混ざらない。

## Doctor

```sh
$S/scripts/doctor.sh "$run"
```

読み取りだけで次を確かめ、全項目 `ok` なら exit 0 を返す。

- launch.sh が起動したプロセスが生きている
- ポートの listener がこの run のプロセスグループに属する（他人のサーバーを操作しない）
- HEAD が起動時から動いていない（動いていたら cleanup して起動し直す）
- `/dashboard` がシード値の件数（10,15,8,10）で描画され、MSW の service worker がページを制御している

挙動がおかしいと感じたら、journey を疑う前に Doctor を再実行する。`FAIL` があるインスタンスは操作しない。

## Drive

journey は `export default async ({ page, expect, shot, aria, note }) => {}` を返す ES module である。`drive.mjs` が `baseURL` を run の URL に合わせたページを渡す。

```sh
node $S/scripts/drive.mjs "$run" $S/journeys/tasks-board.mjs tasks-board
```

- `page` / `expect` は `@playwright/test` のもの。`page.goto('/tasks')` のように相対パスで開く
- `shot(name)` は全画面の screenshot、`aria(name)` は body の ARIA snapshot を連番付きで保存する
- `note(text)` は `notes.txt` に 1 行追記する。API の応答値など、画面に出ない根拠を残す
- 同じ run で同じ label の保存先が既にあると、`drive.mjs` は実行せずに exit 2 を返す。やり直すときは label を変える

要素は role と accessible name で指す。`getByRole('button', { name: '新規顧客', exact: true })` や `getByLabel('名前', { exact: true })` の形である。各画面の実際の名前は `features/` の各ファイルにある。CSS クラスや DOM の位置は、ラベルの無い要素（Kanban の列 = `.mantine-Paper-root`）に限って使う。

journey は利用者の操作経路だけを通す。store の直接書き換え・MSW handler の差し替え・テスト用 API の呼び出しはしない。保存系の操作では、画面の変化と、保存後に取り直した API の値の両方を確かめる。

既存の journey は `journeys/` にある。新しい feature を確かめたら、journey をここに足し、`features/` の対応ファイルに実行コマンドを書く。

## Evidence

証跡は `<run>/artifacts/<label>/` に残る。

| ファイル | 内容 |
| --- | --- |
| `NN-<name>.png` / `NN-<name>.aria.yml` | 操作前後の画面と ARIA snapshot |
| `network.jsonl` | `/api/*` の method・URL・status・request body を 1 行 1 件 |
| `console-errors.txt` | console error と未捕捉例外。空であることも証跡になる |
| `notes.txt` | journey が `note()` で残した値 |
| `trace.zip` | Playwright trace。`pnpm exec playwright show-trace <path>` で開く |
| `failure.png` | 失敗時だけ。失敗した瞬間の画面 |

証明として報告するときは、操作前の画面・操作後の画面・保存リクエストとその結果・保存後に取り直した値の 4 点を揃える。最後の画面だけでは足りない。`console-errors.txt` が空でなければ内容も報告する。

## Cleanup

```sh
$S/scripts/cleanup.sh "$run"
```

この run のプロセスグループだけを止め、`<run>/state/` を消す。`<run>/artifacts/` は残る。プロセス名で kill しない。失敗した run の後も必ず実行する。記録した PID が起動時と別のプロセスに使われていたら、止めずに警告を出して exit 1 を返し、`state/` を残す。

古い証跡が不要になったら `.verify-web/<run-id>/` を手で消す。`.verify-web/` は git 管理外である。

## Helpers

| script | 役割 |
| --- | --- |
| `scripts/launch.sh [port]` | Vite（MSW）を起動し run ディレクトリを出す |
| `scripts/doctor.sh <run>` | 操作してよい instance かを読み取りだけで判定する |
| `scripts/probe.mjs <url>` | doctor から呼ぶ。ダッシュボードの描画と MSW の制御を確かめる |
| `scripts/drive.mjs <run> <journey> <label>` | journey を実行し証跡を保存する |
| `scripts/cleanup.sh <run>` | 起動したプロセスだけを止める。証跡は残す |

## Feature map

`features/README.md` が索引である。変更が触れた feature のファイルを読み、そこに書かれた入口をすべて通す。入口の一部だけを通した場合は、通していない入口を報告に書く。

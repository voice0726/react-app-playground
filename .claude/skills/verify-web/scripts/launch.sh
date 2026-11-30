#!/usr/bin/env bash
# Usage: launch.sh [port]
# MSW モードの Vite を専用プロセスグループで起動し、run ディレクトリを標準出力に出す。
# 起動に失敗したら、起動したプロセスグループを止めてから exit 1 する。ログは state/vite.log に残す。
set -euo pipefail

root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
port=${1:-$(node -e "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")}
run_id=${VERIFY_RUN_ID:-$(date +%Y%m%d-%H%M%S)-$port}
run_dir="$root/.verify-web/$run_id"
url="http://127.0.0.1:$port"
timeout_s=60

if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $port is already in use; pick another port" >&2
  exit 1
fi
if [ ! -f "$root/apps/web/src/routeTree.gen.ts" ]; then
  echo "routeTree.gen.ts is missing; run: pnpm --filter @playground/web build" >&2
  exit 1
fi

mkdir -p "$run_dir/state" "$run_dir/artifacts"

# job control で起動したジョブは自身の PID を PGID に持つ。cleanup はこのグループだけを止める。
# pnpm exec は子を別のプロセスグループで起動するため、vite を直接 exec する
set -m
(cd "$root/apps/web" && VITE_USE_MSW=true VITE_DISABLE_DEVTOOLS=true exec node_modules/.bin/vite --host 127.0.0.1 --port "$port" --strictPort) \
  >"$run_dir/state/vite.log" 2>&1 &
pid=$!
set +m

ready=false
stop_on_failure() {
  [ "$ready" = true ] && return
  kill -TERM -- "-$pid" 2>/dev/null || true
  echo "launch failed; stopped pgid $pid. log: $run_dir/state/vite.log" >&2
}
trap stop_on_failure EXIT
trap 'exit 130' INT TERM

# cleanup.sh は STARTED が一致するときだけ止める。PID が別のプロセスに再利用されていたら止めない
{
  printf 'PID=%q\n' "$pid"
  printf 'STARTED=%q\n' "$(ps -o lstart= -p "$pid")"
  printf 'PORT=%q\n' "$port"
  printf 'URL=%q\n' "$url"
  printf 'ROOT=%q\n' "$root"
  printf 'REV=%q\n' "$(git -C "$root" rev-parse HEAD)"
} >"$run_dir/state/env"

while [ "$SECONDS" -lt "$timeout_s" ]; do
  if ! ps -p "$pid" >/dev/null 2>&1; then
    echo "vite exited early; log:" >&2
    cat "$run_dir/state/vite.log" >&2
    exit 1
  fi
  if [ "$(curl -s --connect-timeout 1 --max-time 2 -o /dev/null -w '%{http_code}' "$url/mockServiceWorker.js" || true)" = 200 ]; then
    ready=true
    echo "$run_dir"
    exit 0
  fi
  sleep 1
done

echo "vite did not answer within ${timeout_s}s; log:" >&2
cat "$run_dir/state/vite.log" >&2
exit 1

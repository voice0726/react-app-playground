#!/usr/bin/env bash
# Usage: launch.sh [port]
# MSW モードの Vite を専用プロセスグループで起動し、run ディレクトリを標準出力に出す。
set -euo pipefail

root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
port=${1:-$(node -e "const s=require('node:net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")}
run_id=${VERIFY_RUN_ID:-$(date +%Y%m%d-%H%M%S)-$port}
run_dir="$root/.verify-web/$run_id"
url="http://127.0.0.1:$port"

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

cat >"$run_dir/state/env" <<EOF
PID=$pid
PORT=$port
URL=$url
ROOT=$root
REV=$(git -C "$root" rev-parse HEAD)
EOF

for _ in $(seq 1 60); do
  if ! ps -p "$pid" >/dev/null 2>&1; then
    echo "vite exited early; log:" >&2
    cat "$run_dir/state/vite.log" >&2
    exit 1
  fi
  if [ "$(curl -s -o /dev/null -w '%{http_code}' "$url/mockServiceWorker.js")" = 200 ]; then
    echo "$run_dir"
    exit 0
  fi
  sleep 1
done

echo "vite did not answer within 60s; log:" >&2
cat "$run_dir/state/vite.log" >&2
exit 1

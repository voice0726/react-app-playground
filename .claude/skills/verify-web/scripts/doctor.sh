#!/usr/bin/env bash
# Usage: doctor.sh <run-dir>
# 読み取りだけで、この run の instance を操作してよいかを判定する。全項目 ok なら exit 0。
set -uo pipefail

run_dir=${1:?usage: doctor.sh <run-dir>}
env_file="$run_dir/state/env"
if [ ! -f "$env_file" ]; then
  echo "FAIL state: $env_file not found (not launched by launch.sh, or already cleaned up)"
  exit 1
fi
# shellcheck disable=SC1090
. "$env_file"
status=0
check() { if [ "$1" = ok ]; then echo "ok   $2"; else echo "FAIL $2"; status=1; fi; }

if ps -p "$PID" >/dev/null 2>&1; then check ok "process $PID is running"; else check fail "process $PID is not running"; fi

listeners=$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null || true)
owned=fail
for l in $listeners; do
  [ "$(ps -o pgid= -p "$l" 2>/dev/null | tr -d ' ')" = "$PID" ] && owned=ok
done
check "$owned" "port $PORT is owned by this run (pgid $PID)"

head_rev=$(git -C "$ROOT" rev-parse HEAD)
if [ "$head_rev" = "$REV" ]; then check ok "HEAD $head_rev matches launch"; else check fail "HEAD moved: launched at $REV, now $head_rev (relaunch)"; fi
dirty=$(git -C "$ROOT" status --porcelain -- apps/web | wc -l | tr -d ' ')
echo "info apps/web has $dirty uncommitted change(s); Vite serves the working tree"

if node "$(dirname "$0")/probe.mjs" "$URL"; then check ok "dashboard renders with MSW controlling the page"; else check fail "dashboard probe failed"; fi

exit $status

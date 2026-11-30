#!/usr/bin/env bash
# Usage: cleanup.sh <run-dir>
# この run が起動したプロセスグループだけを止め、state を消す。artifacts は残す。
set -uo pipefail

run_dir=${1:?usage: cleanup.sh <run-dir>}
env_file="$run_dir/state/env"
if [ ! -f "$env_file" ]; then
  echo "nothing to clean: $env_file not found"
  exit 0
fi
# shellcheck disable=SC1090
. "$env_file"

if ps -p "$PID" >/dev/null 2>&1 && [ "$(ps -o lstart= -p "$PID")" != "$STARTED" ]; then
  echo "WARN pid $PID was started at $(ps -o lstart= -p "$PID"), not $STARTED; it is another process. Not stopping it; state kept at $run_dir/state" >&2
  exit 1
fi
if ps -p "$PID" >/dev/null 2>&1 || pgrep -g "$PID" >/dev/null 2>&1; then
  kill -TERM -- "-$PID" 2>/dev/null || true
  for _ in $(seq 1 10); do pgrep -g "$PID" >/dev/null 2>&1 || break; sleep 1; done
  pgrep -g "$PID" >/dev/null 2>&1 && kill -KILL -- "-$PID" 2>/dev/null
fi

if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "WARN port $PORT is still listening; it is not ours anymore, leave it alone" >&2
fi
rm -rf "$run_dir/state"
echo "stopped pgid $PID; artifacts kept at $run_dir/artifacts"

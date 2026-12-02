#!/usr/bin/env bash
# Usage:
#   formal/list-url/check.sh                         構成と性質の組を期待値と照合する。全部期待どおりなら exit 0
#   formal/list-url/check.sh <module> <invariant>    1 構成だけ全状態検査し、反例を含む出力をそのまま出す
#   formal/list-url/check.sh --trace <module> <invariant>
#                                                    模擬実行で反例を探し、各一歩の操作名（mbt::actionTaken）付きで出す
#   formal/list-url/check.sh --typecheck             型検査だけ行う
set -euo pipefail

dir=$(cd "$(dirname "$0")" && pwd)
spec=listUrl.qnt
quint_version=0.33.1
java_tool=java@temurin-21.0.13+9.0.LTS

quint() { (cd "$dir" && pnpm --silent dlx "@informalsystems/quint@$quint_version" "$@"); }

# TLC は全状態を幅優先でたどるので、反例はその性質を破る最短の手順になる
verify() {
  quint typecheck "$spec" >/dev/null
  mise exec "$java_tool" -- bash -c "cd '$dir' && pnpm --silent dlx '@informalsystems/quint@$quint_version' verify '$spec' --backend tlc --main '$1' --invariant '$2'" 2>&1
}

if [ "${1:-}" = "--typecheck" ]; then
  quint typecheck "$spec"
  exit $?
fi
if [ "${1:-}" = "--trace" ]; then
  quint run "$spec" --main "$2" --invariant "$3" --max-samples 10000 --max-steps 25 --backend rust --mbt
  exit 0
fi
# 単独実行は verify の終了コードを返す。性質が破れたときも、検査を実行できなかったときも 0 以外になる
if [ $# -gt 0 ]; then
  verify "$1" "$2"
  exit $?
fi

# 構成|性質|期待値（pass か violated）
expectations=(
  "reliable|unmarkedRowsMatchRequest|pass"
  "reliable|redirectMovesBackward|pass"
  "reliable|redirectOnlyWhenOutOfRange|violated"
  "reliable|noWrongRedirectFromInvalidatedData|pass"
  "reliable|settledPageInRange|violated"
  "reliable|settledTotalMatchesServer|violated"
  "chain|unmarkedRowsMatchRequest|pass"
  "chain|redirectMovesBackward|pass"
  "noShare|unmarkedRowsMatchRequest|pass"
  "noShare|redirectMovesBackward|pass"
  "noShare|redirectOnlyWhenOutOfRange|violated"
  "noShare|noWrongRedirectFromInvalidatedData|pass"
  "noShare|settledPageInRange|pass"
  "noShare|settledTotalMatchesServer|pass"
  "fetchFailures|unmarkedRowsMatchRequest|pass"
  "fetchFailures|redirectOnlyWhenOutOfRange|violated"
  "fetchFailures|noWrongRedirectFromInvalidatedData|violated"
  "fetchFailures|settledPageInRange|pass"
  "fetchFailures|settledTotalMatchesServer|pass"
  "lostResponse|settledPageInRange|violated"
  "lostResponse|settledTotalMatchesServer|violated"
)
status=0
for entry in "${expectations[@]}"; do
  IFS='|' read -r module invariant expected <<<"$entry"
  # 違反を期待する組では verify が 0 以外を返す。判定は出力の文言で行う
  out=$(verify "$module" "$invariant" || true)
  states=$(grep -Eo '[0-9]+ distinct states found' <<<"$out" | tail -1 || true)
  steps=$(grep -Ec '^State [0-9]+:' <<<"$out" || true)
  if grep -q 'No error has been found' <<<"$out"; then
    actual=pass
    detail=$states
  elif grep -q 'is violated' <<<"$out"; then
    actual=violated
    detail="counterexample of $steps states"
  else
    actual=error
    detail=$(tail -3 <<<"$out")
  fi
  if [ "$actual" = "$expected" ]; then
    echo "ok   $module/$invariant: $actual ($detail)"
  else
    echo "FAIL $module/$invariant: expected $expected, got $actual ($detail)"
    echo "     rerun for the trace: $0 $module $invariant"
    status=1
  fi
done
exit $status

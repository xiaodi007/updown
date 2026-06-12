#!/usr/bin/env bash
# One-shot local stack: indexer + api (+ optional web). Survives the Claude session;
# pids in /tmp/updown-*.pid, logs in /tmp/updown-*.log.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

start() {
  local name="$1" dir="$2" cmd="$3"
  local pidfile="/tmp/updown-${name}.pid" log="/tmp/updown-${name}.log"
  if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
    echo "[skip] $name already running (pid $(cat "$pidfile"))"
    return
  fi
  (cd "$ROOT/$dir" && nohup npx $cmd >> "$log" 2>&1 & echo $! > "$pidfile")
  echo "[up]   $name pid $(cat "$pidfile") log $log"
}

case "${1:-up}" in
  up)
    start indexer packages/indexer "tsx src/main.ts"
    start api packages/api "tsx src/main.ts"
    [[ "${WITH_WEB:-0}" == "1" ]] && start web packages/web "next dev"
    echo "ok — tail -f /tmp/updown-indexer.log /tmp/updown-api.log"
    ;;
  down)
    for f in /tmp/updown-*.pid; do
      [[ -f "$f" ]] || continue
      kill "$(cat "$f")" 2>/dev/null && echo "[down] $f" || true
      rm -f "$f"
    done
    ;;
  status)
    for f in /tmp/updown-*.pid; do
      [[ -f "$f" ]] || continue
      if kill -0 "$(cat "$f")" 2>/dev/null; then echo "[ok]   $f $(cat "$f")"; else echo "[dead] $f"; fi
    done
    ;;
  *) echo "usage: dev-up.sh [up|down|status]"; exit 1 ;;
esac

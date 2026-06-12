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
    start keeper packages/keeper "tsx src/main.ts"
    [[ "${WITH_WEB:-0}" == "1" ]] && start web packages/web "next dev"
    echo "ok — tail -f /tmp/updown-indexer.log /tmp/updown-api.log /tmp/updown-keeper.log"
    ;;
  down)
    # pidfiles hold the nohup wrapper — kill the whole descendant tree, or the
    # real npm→tsx→node chain survives as an orphan (bit us on D4-4)
    killtree() {
      local p="$1" c
      for c in $(pgrep -P "$p" 2>/dev/null); do killtree "$c"; done
      kill "$p" 2>/dev/null || true
    }
    for f in /tmp/updown-*.pid; do
      [[ -f "$f" ]] || continue
      killtree "$(cat "$f")" && echo "[down] $f" || true
      rm -f "$f"
    done
    # sweep orphans from older sessions whose pidfiles were overwritten:
    # any tsx main.ts whose cwd lives inside this repo
    for pid in $(pgrep -f "tsx src/main.ts" 2>/dev/null); do
      case "$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | tail -1)" in
        n"$ROOT"*) killtree "$pid"; echo "[down] orphan $pid" ;;
      esac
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

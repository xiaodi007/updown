#!/usr/bin/env bash
# One-shot local stack: indexer + api (+ optional web). Survives the Claude session;
# pids in /tmp/updown-*.pid, logs in /tmp/updown-*.log.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_BIN_DIR="${NODE_BIN_DIR:-$HOME/.nvm/versions/node/v22.22.2/bin}"
[[ -d "$NODE_BIN_DIR" ]] && export PATH="$NODE_BIN_DIR:$PATH"

start() {
  local name="$1" dir="$2" cmd="$3"
  local pidfile="/tmp/updown-${name}.pid" log="/tmp/updown-${name}.log"
  if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
    echo "[skip] $name already running (pid $(cat "$pidfile"))"
    return
  fi
  local bin="${cmd%% *}"
  local args="${cmd#"$bin"}"
  args="${args# }"
  (
    cd "$ROOT/$dir"
    if [[ -x "./node_modules/.bin/$bin" ]]; then
      # shellcheck disable=SC2086 # command fragments are intentional: "src/main.ts", "dev"
      nohup "./node_modules/.bin/$bin" $args < /dev/null >> "$log" 2>&1 &
    else
      # shellcheck disable=SC2086 # command fragments are intentional: "tsx src/main.ts", "next dev"
      nohup pnpm exec $cmd < /dev/null >> "$log" 2>&1 &
    fi
    echo $! > "$pidfile"
  )
  echo "[up]   $name pid $(cat "$pidfile") log $log"
}

killtree() {
  local p="$1" c
  for c in $(pgrep -P "$p" 2>/dev/null); do killtree "$c"; done
  kill "$p" 2>/dev/null || true
}

repo_cwd_pid() {
  local pid="$1"
  [[ "$pid" == "$$" || "$pid" == "$PPID" ]] && return 1
  case "$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | tail -1)" in
    n"$ROOT"*) return 0 ;;
    *) return 1 ;;
  esac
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
    for f in /tmp/updown-*.pid; do
      [[ -f "$f" ]] || continue
      killtree "$(cat "$f")" && echo "[down] $f" || true
      rm -f "$f"
    done
    if command -v screen >/dev/null 2>&1; then
      for pid in $(pgrep -f "SCREEN -dmS updown-" 2>/dev/null); do
        repo_cwd_pid "$pid" && killtree "$pid" && echo "[down] screen $pid"
      done
    fi
    # sweep orphans from older sessions whose pidfiles were overwritten:
    # any tsx main.ts whose cwd lives inside this repo
    for pid in $(pgrep -f "tsx src/main.ts" 2>/dev/null); do
      repo_cwd_pid "$pid" && killtree "$pid" && echo "[down] orphan $pid"
    done
    for pid in $(printf "%s\n%s\n" "$(pgrep -f "next-server" 2>/dev/null || true)" "$(pgrep -f "next dev" 2>/dev/null || true)" | sort -u); do
      [[ -z "$pid" ]] && continue
      repo_cwd_pid "$pid" && killtree "$pid" && echo "[down] orphan web $pid"
    done
    ;;
  status)
    for f in /tmp/updown-*.pid; do
      [[ -f "$f" ]] || continue
      if kill -0 "$(cat "$f")" 2>/dev/null; then echo "[ok]   $f $(cat "$f")"; else echo "[dead] $f"; fi
    done
    for port in 3000 8787; do
      pids="$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
      [[ -z "$pids" ]] && continue
      for pid in $pids; do
        if repo_cwd_pid "$pid"; then
          echo "[port] :$port repo pid $pid"
        else
          echo "[port] :$port external pid $pid"
        fi
      done
    done
    ;;
  *) echo "usage: dev-up.sh [up|down|status]"; exit 1 ;;
esac

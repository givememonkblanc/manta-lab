#!/usr/bin/env sh
# One-command local bootstrap & flywheel runner for the 6-layer Manta AI Infrastructure Stack.
# Usage: ./scripts/manta-stack.sh [status|up|down|flywheel]
set -eu

LAB_ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
STATE_DIR="${MANTA_STACK_STATE:-$HOME/.local/state/manta-stack}"
mkdir -p "$STATE_DIR"

REMORA_PORT="${REMORA_PORT:-8343}"
REEF_PORT="${TIDE_REEF_PORT:-8340}"
ARENA_PORT="${TIDE_ARENA_PORT:-8344}"
TIDE_PORT="${TIDE_PORT:-8342}"
FIN_PORT="${FIN_PORT:-7900}"
TRAIN_PORT="${MANTA_STUDIO_PORT:-29541}"

check_http() {
  name="$1"
  url="$2"
  if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
    printf "  [UP]   %-14s %s\n" "$name" "$url"
  else
    printf "  [DOWN] %-14s %s\n" "$name" "$url"
  fi
}

cmd_status() {
  echo "Manta Full-Stack Local AI Infrastructure Status"
  echo "------------------------------------------------"
  check_http "remora"      "http://127.0.0.1:${REMORA_PORT}/healthz"
  check_http "reef"        "http://127.0.0.1:${REEF_PORT}/api/health"
  check_http "arena"       "http://127.0.0.1:${ARENA_PORT}/"
  check_http "tide"        "http://127.0.0.1:${TIDE_PORT}/api/health"
  check_http "fin"         "http://127.0.0.1:${FIN_PORT}/api/health"
  check_http "manta-train" "http://127.0.0.1:${TRAIN_PORT}/"
}

start_service() {
  name="$1"
  dir="$2"
  bin="$3"
  pidfile="$STATE_DIR/${name}.pid"
  if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
    echo "  $name already running (pid $(cat "$pidfile"))"
    return 0
  fi
  if [ ! -x "$bin" ]; then
    echo "  skipping $name (build first: cd $dir && cargo build --release)"
    return 0
  fi
  (cd "$dir" && nohup "$bin" >"$STATE_DIR/${name}.log" 2>&1 & echo $! >"$pidfile")
  echo "  started $name (pid $(cat "$pidfile"))"
}

cmd_up() {
  echo "Starting Manta Lab services (state: $STATE_DIR)..."
  start_service "reef"  "$LAB_ROOT/llmops"      "$LAB_ROOT/llmops/target/release/reef"
  start_service "arena" "$LAB_ROOT/manta-arena" "$LAB_ROOT/manta-arena/target/release/arena"
  start_service "tide"  "$LAB_ROOT/tide"        "$LAB_ROOT/tide/target/release/tide"
  sleep 1
  cmd_status
}

cmd_down() {
  for name in tide arena reef; do
    pidfile="$STATE_DIR/${name}.pid"
    if [ -f "$pidfile" ]; then
      pid="$(cat "$pidfile")"
      if kill -0 "$pid" 2>/dev/null; then
        kill "$pid" 2>/dev/null || true
        echo "  stopped $name (pid $pid)"
      fi
      rm -f "$pidfile"
    fi
  done
}

cmd_flywheel() {
  TRAJ_FILE="${MANTA_TRAJECTORY_FILE:-$HOME/.local/state/manta/trajectories.jsonl}"
  OUT_DIR="${MANTA_FLYWHEEL_OUT:-$STATE_DIR/curated}"
  TRAIN_DIR="${MANTA_TRAIN_DIR:-$LAB_ROOT/../manta-train}"
  [ -d "$TRAIN_DIR" ] || TRAIN_DIR="$LAB_ROOT/../../manta-train"
  ARENA_BIN="${TIDE_ARENA_BIN:-$LAB_ROOT/manta-arena/target/release/arena}"
  [ -x "$ARENA_BIN" ] || ARENA_BIN="$LAB_ROOT/manta-arena/target/debug/arena"

  echo "1) Checking trajectories at $TRAJ_FILE"
  if [ -f "$TRAJ_FILE" ] && [ -d "$TRAIN_DIR" ]; then
    PY="$TRAIN_DIR/.venv/bin/python"
    [ -x "$PY" ] || PY="python3"
    (cd "$TRAIN_DIR" && "$PY" -m manta_train.flywheel curate --source "$TRAJ_FILE" --out "$OUT_DIR" --require-verified)
  else
    echo "   (skip curate: no trajectories file or manta-train dir not found)"
  fi

  echo "2) Running Arena live red-team safety gate"
  RT_URL="${MANTA_REDTEAM_URL:-http://127.0.0.1:${REMORA_PORT}/v1/chat/completions}"
  RT_MODEL="${MANTA_REDTEAM_MODEL:-manta-qwen14b}"
  RT_KEY="${MANTA_REDTEAM_KEY:-}"
  if [ -z "$RT_KEY" ] && [ -f "$HOME/.config/remora/arena.key" ]; then
    RT_KEY="$(cat "$HOME/.config/remora/arena.key")"
  fi
  if [ -z "$RT_KEY" ]; then
    echo "   (skip live redteam: set MANTA_REDTEAM_KEY or ~/.config/remora/arena.key)" >&2
    return 1
  fi
  "$ARENA_BIN" redteam --url "$RT_URL" --model "$RT_MODEL" --api-key "$RT_KEY" --min-pass 0.9 --json
}

case "${1:-status}" in
  status)   cmd_status ;;
  up)       cmd_up ;;
  down)     cmd_down ;;
  flywheel) cmd_flywheel ;;
  *)
    echo "Usage: $0 [status|up|down|flywheel]" >&2
    exit 2
    ;;
esac

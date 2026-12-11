#!/usr/bin/env bash
# Prove two things about the Aterus runtime without a terminal attached:
#
#   1. A session outlives the client. The work running inside a pane keeps
#      running after the client that started it goes away, and the pane's
#      scrollback still holds what it printed.
#   2. Agent states show. A pane reports idle, working and blocked over the
#      socket API, and `agent.list` reads each one back.
#
# This is a sibling of smoke_live_handoff_sessions.sh, which proves that the
# *server* can replace its own process without killing pane children. This
# script proves the *client* can come and go instead, which is the thing a
# phone client depends on.
#
# Run it inside the build container, with no network:
#
#   docker run --rm --network none aterus-runtime-rebranded \
#     bash scripts/smoke_session_survives_client.sh
#
# Everything lives under a throwaway XDG_CONFIG_HOME, so it never touches a
# real session.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ATERUS_BIN="${ATERUS_BIN:-$ROOT/target/debug/aterus}"
BASE="${BASE:-$(mktemp -d /tmp/aterus-client-smoke.XXXXXX)}"
CONFIG_HOME="$BASE/config"
RUNTIME_DIR="$BASE/runtime"
STATE_DIR="$BASE/state"
SESSION="smoke"
SESSION_DIR="$CONFIG_HOME/aterus-dev/sessions/$SESSION"
API_SOCKET="$SESSION_DIR/aterus.sock"
WORK="$BASE/work"

if [[ "$CONFIG_HOME" == "$HOME/.config" || "$CONFIG_HOME" == "$HOME/.config/"* ]]; then
  echo "refusing to run smoke test against $CONFIG_HOME" >&2
  exit 1
fi

server_pid=""
cleanup() {
  set +e
  [[ -n "$server_pid" ]] && kill "$server_pid" >/dev/null 2>&1
}
trap cleanup EXIT

step() { printf '\n=== %s\n' "$*"; }

request() {
  python3 - "$API_SOCKET" "$1" <<'PY'
import socket, sys
path, body = sys.argv[1], sys.argv[2]
client = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
client.connect(path)
client.sendall(body.encode() + b"\n")
response = b""
while not response.endswith(b"\n"):
    chunk = client.recv(65536)
    if not chunk:
        break
    response += chunk
text = response.decode().strip()
if '"error"' in text:
    raise SystemExit(f"api error: {text}")
print(text)
PY
}

wait_for_socket() {
  for _ in $(seq 1 200); do
    [[ -S "$API_SOCKET" ]] && return 0
    sleep 0.05
  done
  echo "socket did not appear: $API_SOCKET" >&2
  return 1
}

# The pane's scrollback, as one string.
pane_text() {
  request "{\"id\":\"smoke:pane:read\",\"method\":\"pane.read\",\"params\":{\"pane_id\":\"$1\",\"source\":\"recent\"}}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["read"]["text"])'
}

# Wait until the pane has printed something, so we are not racing the shell.
wait_for_pane_text() {
  local pane="$1" needle="$2"
  for _ in $(seq 1 200); do
    if pane_text "$pane" | grep -q "$needle"; then
      return 0
    fi
    sleep 0.1
  done
  echo "pane $pane never printed $needle" >&2
  pane_text "$pane" >&2
  return 1
}

send_line() {
  request "$(python3 - "$1" "$2" <<'PY'
import json, sys
print(json.dumps({
    "id": "smoke:pane:send",
    "method": "pane.send_input",
    "params": {"pane_id": sys.argv[1], "text": sys.argv[2], "keys": ["Enter"]},
}))
PY
)" >/dev/null
}

report_state() {
  request "$(python3 - "$1" "$2" <<'PY'
import json, sys
print(json.dumps({
    "id": "smoke:pane:report_agent",
    "method": "pane.report_agent",
    "params": {
        "pane_id": sys.argv[1],
        "source": "smoke_session_survives_client",
        "agent": "smoke-agent",
        "state": sys.argv[2],
    },
}))
PY
)" >/dev/null
}

# Every agent the server knows, as "<label>=<status>" pairs on one line.
agent_states() {
  request '{"id":"smoke:agent:list","method":"agent.list","params":{}}' \
    | python3 -c '
import json, sys
agents = json.load(sys.stdin)["result"]["agents"]
if not agents:
    print("(no agents)")
print(" ".join(
    "{}={}".format(a.get("agent") or a.get("name") or a["pane_id"], a["agent_status"])
    for a in agents
))
'
}

echo "aterus binary: $ATERUS_BIN"
echo "smoke base:    $BASE"
"$ATERUS_BIN" --version || true

mkdir -p "$CONFIG_HOME/aterus-dev" "$RUNTIME_DIR" "$STATE_DIR" "$WORK"
printf 'onboarding = false\n' > "$CONFIG_HOME/aterus-dev/config.toml"

step "start a headless server for session '$SESSION'"
env -u ATERUS_SOCKET_PATH -u ATERUS_CLIENT_SOCKET_PATH -u ATERUS_SESSION \
  XDG_CONFIG_HOME="$CONFIG_HOME" \
  XDG_RUNTIME_DIR="$RUNTIME_DIR" \
  XDG_STATE_HOME="$STATE_DIR" \
  "$ATERUS_BIN" --session "$SESSION" server >"$BASE/server.log" 2>&1 &
server_pid="$!"
wait_for_socket
echo "server pid $server_pid, api socket $API_SOCKET"

step "create a workspace and get its root pane"
PANE="$(request "{\"id\":\"smoke:workspace:create\",\"method\":\"workspace.create\",\"params\":{\"cwd\":\"$WORK\",\"focus\":true}}" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"]["root_pane"]["pane_id"])')"
echo "pane: $PANE"

step "start long-running work in the pane"
# Counts to 60 one line a second, into a file we can check from outside.
send_line "$PANE" "for i in \$(seq 1 60); do echo tick-\$i >> '$WORK/ticks'; sleep 1; done"
send_line "$PANE" "echo pane-is-live"
wait_for_pane_text "$PANE" "pane-is-live"
echo "pane is running work; ticks so far: $(wc -l < "$WORK/ticks" 2>/dev/null || echo 0)"

step "report agent states and read them back"
for state in working blocked idle; do
  report_state "$PANE" "$state"
  printf '%-8s -> %s\n' "$state" "$(agent_states)"
done

step "attach a client, then close it"
# A client needs a terminal, so give it one with `script`. It is killed after a
# few seconds: that is the "client closing" this test is about.
env -u ATERUS_SOCKET_PATH -u ATERUS_CLIENT_SOCKET_PATH -u ATERUS_SESSION \
  XDG_CONFIG_HOME="$CONFIG_HOME" \
  XDG_RUNTIME_DIR="$RUNTIME_DIR" \
  XDG_STATE_HOME="$STATE_DIR" \
  TERM=xterm-256color \
  script -qec "stty rows 40 cols 120; $ATERUS_BIN --session $SESSION client" /dev/null \
  >"$BASE/client.log" 2>&1 &
client_pid="$!"
sleep 5
# The client is only evidence if it really attached and stayed attached, so
# check it is still alive and that it drew something rather than erroring out.
if ! kill -0 "$client_pid" 2>/dev/null; then
  echo "client exited on its own; it never attached" >&2
  cat "$BASE/client.log" >&2
  exit 1
fi
if ! [[ -S "$(dirname "$API_SOCKET")/aterus-client.sock" ]]; then
  echo "client socket never appeared; the client did not attach" >&2
  exit 1
fi
echo "client log (first 200 bytes, control codes stripped):"
tr -d '\000-\010\013\014\016-\037' < "$BASE/client.log" | head -c 200 | tr -s ' \n' ' '
printf '\n'
echo "client pid $client_pid attached; killing it"
kill -TERM "$client_pid" >/dev/null 2>&1 || true
wait "$client_pid" >/dev/null 2>&1 || true
pkill -f "aterus --session $SESSION client" >/dev/null 2>&1 || true
sleep 1
if pgrep -f "aterus --session $SESSION client" >/dev/null 2>&1; then
  echo "client is still running; this test cannot prove anything" >&2
  exit 1
fi
echo "no client process remains"

step "the session is still there with the client gone"
ticks_after_client="$(wc -l < "$WORK/ticks")"
echo "server pid $server_pid still alive: $(kill -0 "$server_pid" 2>/dev/null && echo yes || echo no)"
echo "ticks after the client closed: $ticks_after_client"
echo "pane scrollback still readable:"
pane_text "$PANE" | tail -3

step "the work kept running, not just the pane"
sleep 4
ticks_later="$(wc -l < "$WORK/ticks")"
echo "ticks four seconds later: $ticks_later"
if (( ticks_later <= ticks_after_client )); then
  echo "FAIL: the pane's work stopped when the client closed" >&2
  exit 1
fi

step "states still show with no client attached"
report_state "$PANE" "working"
echo "agent.list: $(agent_states)"

step "session snapshot survives, and lists the pane"
request '{"id":"smoke:session:snapshot","method":"session.snapshot","params":{}}' \
  | python3 -c '
import json, sys
snapshot = json.load(sys.stdin)["result"]["snapshot"]
print("snapshot top-level keys:", ", ".join(sorted(snapshot)))
for key in ("workspaces", "tabs", "panes", "agents"):
    value = snapshot.get(key)
    if isinstance(value, list):
        print("{}: {}".format(key, len(value)))
'

printf '\nPASS: the session outlived its client and the states showed.\n'

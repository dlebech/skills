#!/usr/bin/env bash
# Checks that start-agent.sh handles agy's blocked folder-trust prompt (and Claude's
# no-status one) without dropping non-trust blocked prompts. Uses a fake hc on PATH;
# starts no real agent.
#
# Usage: bash tests/herdr-app-orchestrator/start-agent-trust.sh
set -uo pipefail

repo=$(cd "$(dirname "$0")/../.." && pwd)
start=$repo/skills/herdr-app-orchestrator/scripts/start-agent.sh
command -v jq >/dev/null || { echo "needs jq" >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/state" "$tmp/repo"
task_file=$tmp/task.md
printf '%s\n' "do the work" >"$task_file"

cat >"$tmp/bin/hc" <<'HC'
#!/usr/bin/env bash
state=$FAKE_HC_STATE
cmd=$1; shift
addr=$(cat "$state/addr")
mode=$(cat "$state/mode")
case $cmd in
  run)
    printf '%s\n' "$@" >"$state/run.argv"
    touch "$state/live"
    echo '{}' ;;
  get)
    [ -e "$state/live" ] || { echo '{"state":"gone"}'; exit 0; }
    if [ -e "$state/keys.log" ] && [ -e "$state/delay" ]; then
      left=$(cat "$state/delay")
      if [ "$left" -gt 1 ]; then
        echo $((left - 1)) >"$state/delay"
      else
        rm -f "$state/delay"
        echo idle >"$state/mode"
      fi
    fi
    case $mode in
      agy-trust|agy-trust-status-only)
        jq -cn --arg a "$addr" '{state:"live",address:$a,status:{app:"antigravity",kind:"permission",msg:"Trust this folder?",state:"blocked"}}' ;;
      agy-trust-screen-only)
        jq -cn --arg a "$addr" '{state:"live",address:$a,status:{app:"antigravity",kind:"permission",msg:"Permission required",state:"blocked"}}' ;;
      other-blocked)
        jq -cn --arg a "$addr" '{state:"live",address:$a,status:{app:"antigravity",kind:"permission",msg:"Allow running shell command?",state:"blocked"}}' ;;
      claude-trust)
        jq -cn --arg a "$addr" '{state:"live",address:$a}' ;;
      idle)
        jq -cn --arg a "$addr" '{state:"live",address:$a,status:{state:"idle"}}' ;;
    esac ;;
  read)
    case $mode in
      agy-trust|agy-trust-screen-only)
        cat <<EOF
Accessing workspace:
$FAKE_REPO
Do you trust the contents of this project?
Antigravity CLI requires permission to read, edit, and execute files here.
> Yes, I trust this folder
  No, exit
EOF
        ;;
      claude-trust)
        echo "Do you trust the files in this folder?" ;;
      other-blocked)
        echo "Allow running shell command?" ;;
    esac ;;
  keys)
    shift # name
    printf '%s\n' "$*" >>"$state/keys.log"
    case $mode:$* in
      agy-trust:enter|agy-trust-status-only:enter|agy-trust-screen-only:enter)
        [ -e "$state/delay" ] || echo idle >"$state/mode" ;;
      claude-trust:"down enter")
        [ -e "$state/delay" ] || echo idle >"$state/mode" ;;
    esac ;;
  send)
    shift # name
    printf '%s\n' "$1" >>"$state/send.log"
    echo '{"started":true}' ;;
  wait)
    exit 0 ;;
esac
HC
chmod +x "$tmp/bin/hc"
for k in agy claude; do printf '#!/bin/sh\nexit 0\n' >"$tmp/bin/$k"; chmod +x "$tmp/bin/$k"; done
export PATH=$tmp/bin:$PATH FAKE_HC_STATE=$tmp/state FAKE_REPO=$tmp/repo START_AGENT_WAIT=3

failed=0
check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got $(printf %q "$2"), want $(printf %q "$3")"; failed=1; fi
}

setup_case() {
  rm -f "$tmp/state/live" "$tmp/state/keys.log" "$tmp/state/send.log" "$tmp/state/delay"
  echo "$1" >"$tmp/state/mode"
  echo "$2" >"$tmp/state/addr"
  [ -z "${3:-}" ] || echo "$3" >"$tmp/state/delay"
}

run_start() {
  out=$(bash "$start" --name a1 --cwd "$tmp/repo" --task-file "$task_file" "$@")
  code=$?
}

# 1. agy blocked trust status + screen with --accept-trust: sends enter, then sends task, prints started.
setup_case agy-trust t1
run_start --kind agy --accept-trust
check "agy --accept-trust: exit 0" "$code" 0
check "agy --accept-trust: output" "$out" "started t1"
check "agy --accept-trust: sent enter" "$(cat "$tmp/state/keys.log" 2>/dev/null)" "enter"
check "agy --accept-trust: sent task" "$(cat "$tmp/state/send.log" 2>/dev/null)" "do the work"

# 2. agy blocked trust status + screen without --accept-trust: prints trust <address>, exits 4, sends no keys.
setup_case agy-trust t2
run_start --kind agy
check "agy no --accept-trust: exit 4" "$code" 4
check "agy no --accept-trust: output" "$out" "trust t2"
check "agy no --accept-trust: no keys sent" "$(cat "$tmp/state/keys.log" 2>/dev/null)" ""
check "agy no --accept-trust: no task sent" "$(cat "$tmp/state/send.log" 2>/dev/null)" ""

# 3. blocked status that is not a trust prompt: prints blocked, exits 5.
setup_case other-blocked t3
run_start --kind agy --accept-trust
check "other blocked: exit 5" "$code" 5
check "other blocked: output" "$out" "blocked t3"
check "other blocked: no keys sent" "$(cat "$tmp/state/keys.log" 2>/dev/null)" ""

# 4. blocked status detected via status msg alone or screen alone.
setup_case agy-trust-status-only t4
run_start --kind agy --accept-trust
check "agy trust msg alone: exit 0 & started" "$code:$out:$(cat "$tmp/state/keys.log" 2>/dev/null)" "0:started t4:enter"

setup_case agy-trust-screen-only t5
run_start --kind agy --accept-trust
check "agy trust screen alone: exit 0 & started" "$code:$out:$(cat "$tmp/state/keys.log" 2>/dev/null)" "0:started t5:enter"

# 5. Claude's no-status trust prompt still uses down enter.
setup_case claude-trust t6
run_start --kind claude --accept-trust
check "claude --accept-trust: exit 0" "$code" 0
check "claude --accept-trust: output" "$out" "started t6"
check "claude --accept-trust: sent down enter" "$(cat "$tmp/state/keys.log" 2>/dev/null)" "down enter"

# 6. agy stays blocked for 3 gets after keys: sends enter only once, then sends task.
setup_case agy-trust t7 3
run_start --kind agy --accept-trust
check "agy delayed clear: exit 0" "$code" 0
check "agy delayed clear: output" "$out" "started t7"
check "agy delayed clear: sent enter once" "$(cat "$tmp/state/keys.log" 2>/dev/null)" "enter"
check "agy delayed clear: sent task" "$(cat "$tmp/state/send.log" 2>/dev/null)" "do the work"

# 7. agy's argv: the shared folder is added, and --settings trusts the cwd and allows hc send.
setup_case idle t8
run_start --kind agy --model m --shared /x
argv=$(cat "$tmp/state/run.argv")
check "agy argv: --add-dir /x" "$(grep -A1 -x -e '--add-dir' <<<"$argv" | tail -1)" "/x"
check "agy argv: --model m" "$(grep -A1 -x -e '--model' <<<"$argv" | tail -1)" "m"
settings=$(grep -A1 -x -e '--settings' <<<"$argv" | tail -1)
check "agy settings: trustedWorkspaces is the cwd" "$(jq -c .trustedWorkspaces <<<"$settings")" "[\"$tmp/repo\"]"
check "agy settings: allows hc send" "$(jq -c .permissions.allow <<<"$settings")" '["command(hc send)"]'
check "agy --print-settings matches" "$(bash "$start" --name a1 --cwd "$tmp/repo" --kind agy --task-file "$task_file" --shared /x --print-settings)" "$settings"

# 8. Without --shared (an orchestrator): no trustedWorkspaces, so its folder's trust is answered and saved the normal way.
setup_case idle t9
run_start --kind agy
settings=$(grep -A1 -x -e '--settings' "$tmp/state/run.argv" | tail -1)
check "agy orchestrator: no trustedWorkspaces" "$(jq -c 'has("trustedWorkspaces")' <<<"$settings")" "false"
check "agy orchestrator: still allows hc send" "$(jq -c .permissions.allow <<<"$settings")" '["command(hc send)"]'
check "agy orchestrator: no --add-dir" "$(grep -c -x -e '--add-dir' "$tmp/state/run.argv")" "0"

exit "$failed"

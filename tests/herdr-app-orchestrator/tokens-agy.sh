#!/usr/bin/env bash
# Checks that tokens.sh counts agy (Antigravity) conversations, against a throwaway agy data
# folder with known token numbers: a repeated step_index, cache reads apart from input, a
# model switch, a line before the run's start, a folder outside the run, the orchestrator's
# `agy <id>` session, and a rerun after lines are appended. No model turns, nothing written
# outside a temporary folder.
#
# Usage: tests/herdr-app-orchestrator/tokens-agy.sh
set -uo pipefail

repo=$(cd "$(dirname "$0")/../.." && pwd)
tokens=$repo/skills/herdr-app-orchestrator/scripts/tokens.sh
command -v python3 >/dev/null && command -v jq >/dev/null || { echo "needs python3 and jq" >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export AGY_DATA_DIR=$tmp/agy CLAUDE_CONFIG_DIR=$tmp/claude PI_CODING_AGENT_DIR=$tmp/pi OPENCODE_DATA_DIR=$tmp/opencode
export HERDR_WORKTREES_ROOT=$tmp/wt
mkdir -p "$AGY_DATA_DIR" "$CLAUDE_CONFIG_DIR" "$PI_CODING_AGENT_DIR"
run=$tmp/run
mkdir -p "$run"
started=2026-12-01T10:00:00.000Z
jq -n --arg s "$started" --arg f "$tmp/repo" '{branch: "feat-x", folder: $f, started: $s}' >"$run/orchestrator.json"
printf 'Status: running\nPrefix: xx\nRepos: repo %s\n' "$tmp/repo" >"$run/plan.md"
echo "agy conv-orch" >"$run/sessions"

wt=$tmp/wt/repo
python3 - "$AGY_DATA_DIR" "$wt" "$tmp/repo" <<'PY'
import json, os, sqlite3, sys
agy, wt, repo = sys.argv[1:4]
c = sqlite3.connect(agy + "/conversation_summaries.db")
c.execute("create table conversation_summaries (conversation_id text primary key, workspace_uris text not null, parent_conversation_id text not null default '')")
def conv(cid, folder, lines):
    c.execute("insert into conversation_summaries (conversation_id, workspace_uris) values (?, ?)", (cid, json.dumps(["file://" + folder])))
    d = "%s/brain/%s/.system_generated/logs" % (agy, cid)
    os.makedirs(d)
    with open(d + "/transcript.jsonl", "w") as f:
        for l in lines: f.write(json.dumps(l) + "\n")
def pr(step, at, i, o, r, model="gemini-x"):
    return {"step_index": step, "source": "MODEL", "type": "PLANNER_RESPONSE", "status": "DONE", "created_at": at,
            "model": model, "input_tokens": i, "cache_read_tokens": r, "output_tokens": o}
user = {"step_index": 0, "source": "USER_EXPLICIT", "type": "USER_INPUT", "created_at": "2026-12-01T10:00:01Z", "content": "hi"}
conv("conv-a", wt + "/xx-t1", [
    user,
    pr(1, "2026-12-01T10:01:00Z", 10, 20, 30),
    pr(1, "2026-12-01T10:01:00Z", 10, 20, 30),                      # the same step again
    pr(4, "2026-12-01T10:02:00Z", 1, 2, 3, model="gemini-y"),       # a model switch
    pr(5, "2026-12-01T09:00:00Z", 1000, 1000, 1000),               # before the run started
])
conv("conv-b", wt + "/feat-x", [pr(1, "2026-12-01T10:03:00Z", 100, 200, 300)])
conv("conv-out", wt + "/other", [pr(1, "2026-12-01T10:03:00Z", 9999, 9999, 9999)])   # not this run's
conv("conv-orch", repo, [pr(1, "2026-12-01T10:04:00Z", 5, 6, 7)])
c.commit()
PY

fail=0
check() { # check <what> <expected> <actual>
  if [ "$2" = "$3" ]; then echo "ok   $1: $3"; else echo "FAIL $1: expected $2, got $3"; fail=1; fi
}
count() { "$tokens" --print "$run" | jq -c "$1"; }

# a: 11 22 33 0   b: 100 200 300 0   orchestrator: 5 6 7 0
check "input (cache reads apart)" 116 "$(count .input)"
check "output" 228 "$(count .output)"
check "cache read" 340 "$(count .cache_read)"
check "cache write" 0 "$(count .cache_write)"
check "total" 684 "$(count .total)"
check "by agent" '[["orchestrator","agy",18],["integration","agy",600],["xx-t1","agy",66]]' \
  "$(count '[.by_agent[] | [.name, .kind, .total]] | sort_by(if .[0] == "orchestrator" then 0 else 1 end, -.[2])')"
check "models of a switching agent" \
  '[{"kind":"agy","model":"gemini-x","input":10,"output":20,"cache_read":30,"cache_write":0},{"kind":"agy","model":"gemini-y","input":1,"output":2,"cache_read":3,"cache_write":0}]' \
  "$(count '.by_agent[] | select(.name == "xx-t1") | .models')"
check "rerun is the same" 684 "$(count .total)"

# Lines appended later are counted once, and the earlier ones are not counted again.
t=$AGY_DATA_DIR/brain/conv-a/.system_generated/logs/transcript.jsonl
jq -nc '{step_index: 6, type: "PLANNER_RESPONSE", created_at: "2026-12-01T10:05:00Z", model: "gemini-y", input_tokens: 1, cache_read_tokens: 1, output_tokens: 1}' >>"$t"
jq -nc '{step_index: 1, type: "PLANNER_RESPONSE", created_at: "2026-12-01T10:01:00Z", model: "gemini-x", input_tokens: 10, cache_read_tokens: 30, output_tokens: 20}' >>"$t"
check "appended lines" 687 "$(count .total)"
check "the cache is read up to the file's end" "$(stat -c %s "$t")" "$(cut -f1 "$run/.tokens/"*conv_a*.at)"

# No database: nothing from agy, and no failure.
rm -rf "$run/.tokens" "$run/sessions"; touch "$run/sessions"
check "no agy data" 0 "$(AGY_DATA_DIR=$tmp/none count .total)"

# One agent name with a claude session and an agy conversation: each model row keeps its own kind, so a
# price is not taken from the agent's dominant kind.
cdir=$CLAUDE_CONFIG_DIR/projects/$(printf '%s' "$wt/xx-t1" | sed 's/[^A-Za-z0-9-]/-/g')
mkdir -p "$cdir"
jq -nc '{type: "assistant", timestamp: "2026-12-01T10:06:00.000Z", message: {id: "m1", model: "claude-opus-5-5",
  usage: {input_tokens: 400, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0}}}' >"$cdir/s1.jsonl"
check "a mixed agent's kind is the larger one" '"claude"' "$(count '.by_agent[] | select(.name == "xx-t1") | .kind')"
check "and each model row has its own kind" '[["claude","claude-opus-5-5"],["agy","gemini-x"],["agy","gemini-y"]]' \
  "$(count '.by_agent[] | select(.name == "xx-t1") | [.models[] | [.kind, .model]]')"
exit $fail

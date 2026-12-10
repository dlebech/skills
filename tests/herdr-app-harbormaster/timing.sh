#!/usr/bin/env bash
# Checks herdr-app/mods/harbormaster/timing.sh on synthetic logs with known answers, in a
# throwaway root (no model turns, no real logs read):
#   - an orchestrator (Claude Code) that waits on its agents with `hc wait`, writes a
#     question.md and waits for the answer (user_wait), then idles while an agent works
#     (agent_wait) and while none does (idle); lines before the run's start, a
#     sub-agent's line and a half-written last line are left out;
#   - an implementer and a reviewer sharing a worktree (Claude Code), told apart by their
#     first prompt; parallel tool calls; a here-document that mentions `npm test` is
#     not a test; a reviewer's time is review, but its test run stays test; its idle
#     time between turns is not counted;
#   - a pi agent, an opencode agent in each of opencode.db's table generations, and one
#     in opencode's older storage/ files;
#   - one category a call: a commit message quoting `npm test` is git, `timeout 300 bash
#     tests/a.sh`, a for loop over tests and a quoted `hc run` of a test are test; sleep
#     is agent_wait for the orchestrator, other for an agent; a question.md written
#     elsewhere (a demo) does not open a question; a call over 30 minutes is
#     capped; waiting on a terminal by name counts as what it runs (a CI watch, a test,
#     an agent), and a foreground `hc run` too; a dialog asking the user is user_wait,
#     not capped; after the orchestrator sets the status finished its time between
#     turns is done_wait, not idle, until it sets another status; a call with no result ends at the next prompt; a <tagged> harness message
#     does not answer an open question;
#   - per-task sums, critical_path, the tokens copied from status.json, the cache (an
#     unchanged rerun gives the same result; a changed file is reread, from where it
#     stopped; a change to the script's logic rereads all; reading in small chunks gives
#     the same result; a killed run's scratch folder is cleaned up), the table on stdin,
#     a log written with spaces in its JSON, and a closed run's end;
#   - agent_wait_by: the orchestrator's agent_wait (an `hc wait`, and its between-turn
#     wait while a reviewer works) split by what its agents did, overlapping agents
#     sharing each second equally, background work (a named `hc run --bg` test job, a
#     run_in_background build until its task-notification) while no agent is at work,
#     and unseen while neither is; the parts add up to agent_wait, at odd milliseconds too;
#   - a reviewer briefed with "# Review" is role rev;
#   - the test rule for php with options before pest or phpunit, and `php artisan test`;
#     `php -l` is lint;
#   - a shell run on a quoted string (bash -c '...', bash -lc "...", sh -c, with
#     -o pipefail or --norc before -c) is the commands in it, directly and as a named
#     `hc run` job waited on, its line over 300 characters too (an escaped quote inside
#     the string is not read: other, as documented); in-shell.sh is a
#     wrapper; a suite script (full-suite.sh, run-tests.sh, <name>-suite.sh) is test, and
#     the orchestrator waiting on its full suite by name is test.
# Needs jq and python3.
set -u
here=$(cd "$(dirname "$0")" && pwd)
script=$here/../../herdr-app/mods/harbormaster/timing.sh
table=$here/../../herdr-app/mods/harbormaster/categories.tsv
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
fails=0
check() { # <what> <expected> <actual>
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected $2, got $3"; fails=$((fails + 1)); fi
}

export CLAUDE_CONFIG_DIR=$T/claude PI_CODING_AGENT_DIR=$T/pi OPENCODE_DATA_DIR=$T/opencode HERDR_WORKTREES_ROOT=$T/wt
run=$T/runs/demo/feat-x
mkdir -p "$run" "$T/wt/demo"
cat >"$run/orchestrator.json" <<EOF
{"terminal": "t1", "folder": "/src/demo", "branch": "feat/x", "kind": "claude", "started": "2026-11-16T10:00:00Z"}
EOF
printf 'Status: running\nPrefix: dx\nRepos: demo /src/demo\n' >"$run/plan.md"
printf 'claude orc-1\ncursor whatever\n' >"$run/sessions"
echo '{"tokens": {"total": 1234, "by_agent": []}}' >"$run/status.json"

python3 -I - "$T" <<'PY'
import json, os, sqlite3, sys
T = sys.argv[1]
RUN = os.path.join(T, "runs", "demo", "feat-x")
def iso(hms, day="2026-11-16"):
    return "%sT%s.000Z" % (day, hms)
def ms(hms):
    h, m, s = map(int, hms.split(":"))
    return 1794787200000 + ((h * 60 + m) * 60 + s) * 1000  # 2026-11-16T00:00:00Z
assert ms("00:00:00") // 1000 == 1794787200
def mangle(p):
    return "".join(c if c.isalnum() or c == "-" else "-" for c in p)

# Claude Code lines.
def user(t, text, **kw):
    return dict(type="user", timestamp=iso(t), isSidechain=False, message=dict(role="user", content=text), **kw)
def use(t, id, name, inp, stop="tool_use"):
    return dict(type="assistant", timestamp=iso(t), isSidechain=False,
                message=dict(id="m" + id, stop_reason=stop, content=[dict(type="tool_use", id=id, name=name, input=inp)]))
def res(t, id):
    return dict(type="user", timestamp=iso(t), isSidechain=False,
                message=dict(role="user", content=[dict(type="tool_result", tool_use_id=id, content="x")]))
def text(t, stop="end_turn"):
    return dict(type="assistant", timestamp=iso(t), isSidechain=False,
                message=dict(id="mt" + t, stop_reason=stop, content=[dict(type="text", text="ok")]))
def write(path, lines, tail="", compact=True):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        for l in lines:
            f.write((json.dumps(l, separators=(",", ":")) if compact else json.dumps(l)) + "\n")
        f.write(tail)

orc = [
    user("09:00:00", "before the run"), text("09:00:05"),
    user("10:00:00", "/herdr-app-orchestrator build it"),
    use("10:00:10", "a", "Bash", {"command": "hc wait --children any --timeout 540"}),
    dict(type="assistant", timestamp=iso("10:01:00"), isSidechain=True, message=dict(id="side", stop_reason="end_turn", content=[])),
    res("10:05:10", "a"),
    use("10:05:20", "b", "Bash", {"command": "R=%s; cat > $R/.question.tmp <<'EOF'\n# Which?\nEOF\nmv $R/.question.tmp $R/question.md" % RUN}),
    res("10:05:21", "b"),
    text("10:05:30"),
    # The harness, not an answer: the question stays open.
    user("10:08:00", "<task-notification>a background job finished</task-notification>"), text("10:08:05"),
    user("10:15:30", "Read and act on /runs/x/inbox/20261116T101530Z-captain.message."),
    use("10:15:32", "s", "Bash", {"command": "sleep 5"}), res("10:15:37", "s"),
    # A demo question.md in another folder: not this run waiting.
    use("10:15:38", "z", "Bash", {"command": "D=~/demo/run; mv $D/.q.tmp $D/question.md"}), res("10:15:39", "z"),
    text("10:15:40"),
    dict(type="queue-operation", operation="enqueue", timestamp=iso("10:20:00"), content='<hc from="t9 impl-dx-t1">done: impl-dx-t1: ok</hc>'),
    text("10:20:05"),
]
proj = os.path.join(T, "claude", "projects", mangle("/src/demo"))
write(os.path.join(proj, "orc-1.jsonl"), orc, '{"type":"assistant","timestamp":"2026-11-16T10:30')
# A sub-agent's transcript: its time is the parent's Agent call, so it is not read.
write(os.path.join(proj, "orc-1", "subagents", "agent-1.jsonl"), [user("10:00:20", "x"), text("10:59:00")])

wt = os.path.join(T, "claude", "projects", mangle(os.path.join(T, "wt", "demo", "dx-t1")))
impl = [
    user("10:00:30", "You are impl-dx-t1. Read the brief."),
    dict(type="assistant", timestamp=iso("10:00:40"), isSidechain=False, message=dict(id="mc", stop_reason="tool_use", content=[
        dict(type="tool_use", id="c", name="Bash", input={"command": "cd /w && npm test", "description": "Run tests"}),
        dict(type="tool_use", id="d", name="Read", input={"file_path": "/w/a.js"})])),
    res("10:00:41", "d"), res("10:02:40", "c"),
    use("10:02:50", "e", "Bash", {"command": "bash -n x.sh; node --check a.js"}), res("10:02:55", "e"),
    use("10:03:00", "f", "Bash", {"command": "git commit -qm wip"}), res("10:03:02", "f"),
    use("10:03:10", "g", "Bash", {"command": "cat > notes.md <<'EOF'\nnpm test\nEOF"}), res("10:03:11", "g"),
    use("10:03:15", "h", "Bash", {"command": "sleep 880"}), res("10:17:55", "h"),
    text("10:18:00"),
]
write(os.path.join(wt, "impl-1.jsonl"), impl)
rev = [
    user("10:20:00", "You are rev-dx-t1. Read the review template."),
    use("10:20:10", "r1", "Bash", {"command": "npm test"}), res("10:21:10", "r1"),
    use("10:21:20", "r2", "Bash", {"command": "git diff feat/x...HEAD"}), res("10:21:22", "r2"),
    text("10:21:30"),
    user("10:50:00", "one more look"), text("10:50:10"),
]
write(os.path.join(wt, "rev-1.jsonl"), rev)
wt5 = os.path.join(T, "claude", "projects", mangle(os.path.join(T, "wt", "demo", "dx-t5")))
t5 = [
    user("10:20:10", "You are impl-dx-t5."),
    use("10:20:20", "A", "Bash", {"command": 'git commit -m "wip; npm test passes"'}), res("10:20:22", "A"),
    use("10:20:30", "B", "Bash", {"command": "timeout 300 bash tests/a.sh"}), res("10:20:40", "B"),
    use("10:20:50", "C", "Bash", {"command": "for f in a b; do bash tests/$f.sh; done"}), res("10:21:00", "C"),
    use("10:21:10", "D", "Bash", {"command": "sleep 30"}), res("10:21:40", "D"),
    use("10:21:50", "E", "Bash", {"command": 'hc run --bg --name x "bash tests/b.sh"'}), res("10:21:55", "E"),
    # 32 minutes: most likely a permission prompt; capped at 30.
    use("10:22:00", "F", "Bash", {"command": "npm test"}), res("10:54:00", "F"),
    # No result: the session was cut off and resumed hours later.
    use("10:54:05", "G", "Bash", {"command": "npm run build"}),
    user("13:00:00", "are you there?"), text("13:00:10"),
]
write(os.path.join(wt5, "impl-5.jsonl"), t5)
# Jobs waited on by name count as what they run; a dialog is user_wait, never capped.
wt6 = os.path.join(T, "claude", "projects", mangle(os.path.join(T, "wt", "demo", "dx-t6")))
t6 = [
    user("11:00:00", "You are impl-dx-t6."),
    use("11:00:10", "J1", "Bash", {"command": 'hc run --bg --no-notify --name ci -- bash -c "sleep 5; gh pr checks 7 --watch" >/dev/null'}), res("11:00:15", "J1"),
    use("11:00:20", "J2", "Bash", {"command": "hc wait ci --timeout 540"}), res("11:02:00", "J2"),
    use("11:02:05", "J3", "Bash", {"command": 'hc run --bg --name w --cwd /w claude "You are x; run npm test"'}), res("11:02:06", "J3"),
    use("11:02:10", "J4", "Bash", {"command": "hc wait w --timeout 540"}), res("11:03:00", "J4"),
    use("11:03:05", "J5", "Bash", {"command": "hc run --name t -- npm test 2>&1 | tail -3"}), res("11:03:45", "J5"),
    use("11:03:50", "J6", "AskUserQuestion", {"questions": [{"question": "Which?"}]}), res("11:43:50", "J6"),
    text("11:44:00"),
]
write(os.path.join(wt6, "impl-6.jsonl"), t6)

# pi
pd = os.path.join(T, "pi", "sessions", "--" + os.path.join(T, "wt", "demo", "dx-t2")[1:].replace("/", "-") + "--")
pi = [
    dict(type="session", id="s1", timestamp=iso("10:05:00"), cwd="x"),
    dict(type="message", id="1", timestamp=iso("10:05:00"), message=dict(role="user", content=[dict(type="text", text="You are impl-dx-t2.")])),
    dict(type="message", id="2", timestamp=iso("10:05:20"), message=dict(role="assistant", stopReason="toolUse", content=[
        dict(type="toolCall", id="p1", name="bash", arguments={"command": "pytest -q"})])),
    dict(type="message", id="3", timestamp=iso("10:06:20"), message=dict(role="toolResult", toolCallId="p1", toolName="bash", content=[])),
    dict(type="message", id="4", timestamp=iso("10:06:30"), message=dict(role="assistant", stopReason="stop", content=[dict(type="text", text="done")])),
]
write(os.path.join(pd, "2026-11-16T10-05-00-000Z_s1.jsonl"), pi, compact=False)

# opencode: both table generations, and the older storage/ files.
od = os.path.join(T, "opencode")
os.makedirs(od)
db = sqlite3.connect(os.path.join(od, "opencode.db"))
db.executescript("""
create table session (id text primary key, directory text, parent_id text);
create table message (id text primary key, session_id text, time_created integer, data text);
create table part (id text primary key, message_id text, session_id text, time_created integer, data text);
create table session_v2 (id text primary key, directory text, parent_id text);
create table session_message (id text primary key, session_id text, type text, seq integer, time_created integer, data text);
""")
d3 = os.path.join(T, "wt", "demo", "dx-t3")
db.execute("insert into session_v2 values ('v2', ?, null)", (d3,))
db.execute("insert into session_v2 values ('v2child', ?, 'v2')", (d3,))
msgs = [
    ("user", ms("10:10:00"), {"time": {"created": ms("10:10:00")}, "text": "You are impl-dx-t3."}),
    ("assistant", ms("10:10:00"), {"time": {"created": ms("10:10:00"), "completed": ms("10:10:20")}, "content": [
        {"type": "tool", "id": "o1", "name": "bash", "state": {"status": "completed", "input": {"command": "npm run build"}},
         "time": {"created": ms("10:10:20"), "completed": ms("10:11:00")}}]}),
    ("assistant", ms("10:11:00"), {"time": {"created": ms("10:11:00"), "completed": ms("10:11:10")}, "content": []}),
    ("idle", ms("10:11:10"), {"time": {"created": ms("10:11:10")}, "outcome": "succeeded"}),
]
for i, (typ, t, data) in enumerate(msgs):
    db.execute("insert into session_message values (?, 'v2', ?, ?, ?, ?)", ("sm%d" % i, typ, i, t, json.dumps(data)))
db.execute("insert into session_message values ('x', 'v2child', 'user', 0, ?, ?)", (ms("10:12:00"), json.dumps({"time": {"created": ms("10:12:00")}, "text": "child"})))
integ = os.path.join(T, "wt", "demo", "feat-x")
db.execute("insert into session values ('v1', ?, null)", (integ,))
db.execute("insert into message values ('u1', 'v1', ?, ?)", (ms("10:30:00"), json.dumps({"role": "user", "time": {"created": ms("10:30:00")}})))
db.execute("insert into message values ('a1', 'v1', ?, ?)", (ms("10:30:00"), json.dumps(
    {"role": "assistant", "time": {"created": ms("10:30:00"), "completed": ms("10:30:40")}, "finish": "stop"})))
db.execute("insert into part values ('p1', 'u1', 'v1', 0, ?)", (json.dumps({"type": "text", "text": "You are fix-dx-final."}),))
db.execute("insert into part values ('p2', 'a1', 'v1', 0, ?)", (json.dumps({"type": "tool", "tool": "bash", "callID": "k1",
    "state": {"status": "completed", "input": {"command": "gh pr checks 7 --watch"}, "time": {"start": ms("10:30:05"), "end": ms("10:30:35")}}}),))
db.commit()
st = os.path.join(od, "storage")
def put(rel, obj):
    p = os.path.join(st, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    json.dump(obj, open(p, "w"))
put("session/proj/ses_s.json", {"id": "ses_s", "directory": os.path.join(T, "wt", "demo", "dx-t4")})
put("message/ses_s/m1.json", {"id": "m1", "role": "user", "time": {"created": ms("10:40:00")}})
put("message/ses_s/m2.json", {"id": "m2", "role": "assistant", "time": {"created": ms("10:40:00"), "completed": ms("10:40:35")}, "finish": "stop"})
put("part/m1/p1.json", {"type": "text", "text": "You are impl-dx-t4."})
put("part/m2/p2.json", {"type": "tool", "tool": "bash", "callID": "s1", "state": {"input": {"command": "eslint ."}, "time": {"start": ms("10:40:10"), "end": ms("10:40:30")}}})
PY

out=$(sh "$script" "$run" "$(cat "$table")") || { echo "FAIL timing.sh exited $?"; exit 1; }
q() { printf '%s' "$out" | jq -c "$@"; }
agent() { q --arg l "$1" '.agents[] | select((.label // .name) == $l) | [.role, .task, .total, .categories]'; }

check "run times" '["2026-11-16T10:00:00Z","2026-11-16T13:00:10Z",10810]' "$(q '[.start, .end, .wall]')"
check "orchestrator" '["orchestrator",null,1085,{"agent_wait":445,"model":43,"other":2,"user_wait":595}]' \
  "$(q '.agents[0] | [.name, .task, .total, (.categories | to_entries | sort_by(.key) | from_entries)]')"
check "orchestrator idle" 120 "$(q .idle)"
check "critical path" '{"agent_wait":445,"idle":120,"model":43,"other":2,"user_wait":595}' "$(q '.critical_path | to_entries | sort_by(.key) | from_entries')"
check "one category a call, capped, orphan" '["impl","t5",1925,{"git":2,"model":68,"other":30,"test":1825}]' "$(agent impl-dx-t5 | jq -c '.[3] |= (to_entries | sort_by(.key) | from_entries)')"
check "jobs and a dialog" '["impl","t6",2640,{"agent_wait":50,"ci_wait":100,"model":44,"other":6,"test":40,"user_wait":2400}]' "$(agent impl-dx-t6 | jq -c '.[3] |= (to_entries | sort_by(.key) | from_entries)')"
check "implementer" '["impl","t1",1050,{"git":2,"lint":5,"model":42,"other":881,"test":120}]' "$(agent impl-dx-t1 | jq -c '.[3] |= (to_entries | sort_by(.key) | from_entries)')"
check "reviewer" '["rev","t1",100,{"review":40,"test":60}]' "$(agent rev-dx-t1 | jq -c '.[3] |= (to_entries | sort_by(.key) | from_entries)')"
check "pi agent" '["impl","t2",90,{"model":30,"test":60}]' "$(agent impl-dx-t2 | jq -c '.[3] |= (to_entries | sort_by(.key) | from_entries)')"
check "opencode v2 agent" '["impl","t3",70,{"build":40,"model":30}]' "$(agent impl-dx-t3 | jq -c '.[3] |= (to_entries | sort_by(.key) | from_entries)')"
check "opencode v1 integration" '["fix",null,40,{"ci_wait":30,"model":10}]' "$(agent fix-dx-final | jq -c '.[3] |= (to_entries | sort_by(.key) | from_entries)')"
check "opencode storage agent" '["impl","t4",35,{"lint":20,"model":15}]' "$(agent impl-dx-t4 | jq -c '.[3] |= (to_entries | sort_by(.key) | from_entries)')"
check "agent names and kinds" '[["orchestrator","claude"],["dx-t6","claude"],["dx-t5","claude"],["dx-t1","claude"],["dx-t1","claude"],["dx-t2","pi"],["dx-t3","opencode"],["integration","opencode"],["dx-t4","opencode"]]' \
  "$(q '[.agents[] | [.name, .kind]]')"
check "run categories" '{"agent_wait":495,"build":40,"ci_wait":130,"git":4,"lint":25,"model":282,"other":919,"review":40,"test":2105,"user_wait":2995}' \
  "$(q '.categories | to_entries | sort_by(.key) | from_entries')"
check "tasks" '[["t6",2640],["t5",1925],["t1",1150],["t2",90],["t3",70],["t4",35]]' "$(q '[.tasks[] | [.id, .total]]')"
check "tokens" 1234 "$(q .tokens.total)"
check "cache written" yes "$( [ -n "$(ls "$run/.timing"/*.sig 2>/dev/null)" ] && echo yes || echo no)"

# Unchanged: the same result, from the cache, with the table on stdin.
again=$(sh "$script" "$run" - <"$table")
check "rerun from cache" "$(q 'del(.updated)')" "$(printf '%s' "$again" | jq -c 'del(.updated)')"
# Calls are classified as they are read: a changed table reclassifies them.
retabled=$(sh "$script" "$run" "$(printf 'build\t^bash$\t^sleep\\b\n'; cat "$table")")
check "table change reclassifies" '[30,null]' "$(printf '%s' "$retabled" | jq -c '.agents[] | select(.label == "impl-dx-t5") | [.categories.build, .categories.other]')"
sh "$script" "$run" "$(cat "$table")" >/dev/null
# Read in 300-byte chunks (most lines are longer): the same result.
small=$(TIMING_CACHE=$T/small TIMING_CHUNK=300 sh "$script" "$run" "$(cat "$table")")
check "small chunks" "$(q 'del(.updated)')" "$(printf '%s' "$small" | jq -c 'del(.updated)')"
# A change to the script's logic (here a comment in its jq) rereads every session; a
# killed run's scratch folder is removed.
mkdir "$run/.timing/.tmp.99999" && touch -d '1 hour ago' "$run/.timing/.tmp.99999"
sigs=$(cat "$run"/.timing/*.sig)
sed 's/^# A call input as text/# A call input, as text/' "$script" >"$T/changed.sh"
changed=$(sh "$T/changed.sh" "$run" "$(cat "$table")")
check "logic change rereads" yes "$([ "$sigs" != "$(cat "$run"/.timing/*.sig)" ] && echo yes || echo no)"
check "logic change result" "$(q 'del(.updated)')" "$(printf '%s' "$changed" | jq -c 'del(.updated)')"
check "stale scratch removed" no "$([ -e "$run/.timing/.tmp.99999" ] && echo yes || echo no)"
# A changed transcript is reread: the pi agent's second turn adds 15 s of model time.
pf=$(ls "$T"/pi/sessions/*/*.jsonl)
# Mark the events read so far (by this script's logic, after the changed copy above):
# a reread from the start would drop the mark.
sh "$script" "$run" "$(cat "$table")" >/dev/null
pev=$(ls "$run"/.timing/*s1_jsonl.ev)
printf '%s\n' '{"t":0,"e":"model","mark":1}' >>"$pev"
printf '%s\n' '{"type":"message","id":"5","timestamp":"2026-11-16T10:07:00.000Z","message":{"role":"user","content":[{"type":"text","text":"again"}]}}' \
  '{"type":"message","id":"6","timestamp":"2026-11-16T10:07:15.000Z","message":{"role":"assistant","stopReason":"stop","content":[]}}' >>"$pf"
check "changed file reread" 105 "$(sh "$script" "$run" "$(cat "$table")" | jq --arg l impl-dx-t2 '.agents[] | select(.label == $l) | .total')"
check "read from where it stopped" '[1,2]' "$(jq -sc '[(map(select(.mark)) | length), (map(select(.e == "end")) | length)]' "$pev")"
# A closed run ends at its closed time: the reviewer's second turn and dx-t4 drop out.
printf '2026-11-16T10:35:00Z\tfinished\n' >"$run/closed"
check "closed run" '["2026-11-16T10:30:40Z",30]' "$(sh "$script" "$run" "$(cat "$table")" | jq -c '[.end, (.agents[] | select(.label == "rev-dx-t1") | .categories.review)]')"
# done_wait: between turns while the orchestrator's status is finished, a side question
# answered included, until it sets another status, and on into its next session; agents
# at work in that time are agent_wait; idle while it is running. Its `hc wait box/ci`
# (named with a machine, --output in single quotes) is the CI watch it started, and an
# unnamed foreground `hc run` of a test is test; set-status.sh with a quoted directory, or
# called through a variable (`S=.../set-status.sh; $S`), counts.
run2=$T/runs/demo/feat-y
mkdir -p "$run2" "$T/wt/demo2"
printf '{"terminal": "t2", "folder": "/src/demo2", "kind": "claude", "started": "2026-11-16T10:00:00Z"}\n' >"$run2/orchestrator.json"
printf 'Status: finished\nPrefix: dy\n' >"$run2/plan.md"
printf 'claude orc-2\nclaude orc-3\n' >"$run2/sessions"
python3 -I - "$T" <<'PY'
import json, os, sys
T = sys.argv[1]
def iso(hms): return "2026-11-16T%s.000Z" % hms
def user(t, text): return dict(type="user", timestamp=iso(t), isSidechain=False, message=dict(role="user", content=text))
def use(t, id, cmd): return dict(type="assistant", timestamp=iso(t), isSidechain=False, message=dict(id="m" + id, stop_reason="tool_use", content=[dict(type="tool_use", id=id, name="Bash", input={"command": cmd})]))
def res(t, id): return dict(type="user", timestamp=iso(t), isSidechain=False, message=dict(role="user", content=[dict(type="tool_result", tool_use_id=id, content="x")]))
def text(t): return dict(type="assistant", timestamp=iso(t), isSidechain=False, message=dict(id="mt" + t, stop_reason="end_turn", content=[dict(type="text", text="ok")]))
def put(folder, name, lines):
    d = os.path.join(T, "claude", "projects", "".join(c if c.isalnum() or c == "-" else "-" for c in folder))
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, name), "w") as f:
        for l in lines: f.write(json.dumps(l) + "\n")
put("/src/demo2", "orc-2.jsonl", [
    user("10:00:00", "/herdr-app-orchestrator x"),
    use("10:00:10", "f1", 'S=/s; $S/set-status.sh /r finished --progress "PRs up"'), res("10:00:11", "f1"), text("10:00:20"),
    user("10:30:20", "why that name?"), text("10:30:30"),
    user("11:00:30", "one more thing"), use("11:00:40", "f2", 'S=/s/set-status.sh; $S /r "running"'), res("11:00:41", "f2"), text("11:00:50"),
    user("11:10:50", "hi"),
    use("11:10:55", "c1", "hc run --bg --name ci -- gh run watch 5 >/dev/null"), res("11:10:56", "c1"),
    use("11:11:00", "c2", "hc wait box/ci --timeout 540 --output 'all green'"), res("11:12:00", "c2"), text("11:12:10"),
    user("11:20:00", "done?"), use("11:20:05", "f3", '/s/set-status.sh "/r dir" finished; hc run -- npm test'), res("11:20:06", "f3"), text("11:20:10"),
])
put("/src/demo2", "orc-3.jsonl", [user("12:00:00", "resume"), text("12:00:10"), user("12:30:10", "merged?"), text("12:30:20")])
put(os.path.join(T, "wt", "demo2", "dy-t1"), "a.jsonl", [user("10:10:00", "You are impl-dy-t1."), text("10:13:00")])
PY
done=$(sh "$script" "$run2" "$(cat "$table")")
check "done_wait" '[{"agent_wait":180,"ci_wait":60,"done_wait":5220,"idle":1070,"model":96,"other":3,"test":1},5220,1070,340]' \
  "$(printf '%s' "$done" | jq -c '[(.critical_path | to_entries | sort_by(.key) | from_entries), .done_wait, .idle, .agents[0].total]')"

# agent_wait_by: what the agents did while the orchestrator waited on them. Its `hc wait`
# (10:00:10–10:10:10): impl-dz-t1 alone (model 120, then test 120), then with impl-dz-t2
# (test and model share 60 s: 30 each; model and model 60), dz-t2 alone (model 120), then
# no agent (unseen 120). Between its turns (10:10:20–10:30:20) a reviewer is busy for
# 300 s (review 240, test 60); the rest is idle, not agent_wait.
run3=$T/runs/demo/feat-z
mkdir -p "$run3" "$T/wt/demo3"
printf '{"terminal": "t3", "folder": "/src/demo3", "kind": "claude", "started": "2026-11-16T10:00:00Z"}\n' >"$run3/orchestrator.json"
printf 'Status: running\nPrefix: dz\n' >"$run3/plan.md"
printf 'claude orc-4\n' >"$run3/sessions"
python3 -I - "$T" <<'PY2'
import json, os, sys
T = sys.argv[1]
def iso(hms): return "2026-11-16T%s.000Z" % hms
def user(t, text): return dict(type="user", timestamp=iso(t), isSidechain=False, message=dict(role="user", content=text))
def use(t, id, cmd): return dict(type="assistant", timestamp=iso(t), isSidechain=False, message=dict(id="m" + id, stop_reason="tool_use", content=[dict(type="tool_use", id=id, name="Bash", input={"command": cmd})]))
def res(t, id): return dict(type="user", timestamp=iso(t), isSidechain=False, message=dict(role="user", content=[dict(type="tool_result", tool_use_id=id, content="x")]))
def text(t): return dict(type="assistant", timestamp=iso(t), isSidechain=False, message=dict(id="mt" + t, stop_reason="end_turn", content=[dict(type="text", text="ok")]))
def put(folder, name, lines):
    d = os.path.join(T, "claude", "projects", "".join(c if c.isalnum() or c == "-" else "-" for c in folder))
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, name), "w") as f:
        for l in lines: f.write(json.dumps(l) + "\n")
wt = os.path.join(T, "wt", "demo3")
put("/src/demo3", "orc-4.jsonl", [
    user("10:00:00", "/herdr-app-orchestrator x"),
    use("10:00:10", "w1", "hc wait --children any --timeout 600"), res("10:10:10", "w1"), text("10:10:20"),
    user("10:30:20", '<hc from="t9 rev-dz-t1">done</hc>'), text("10:30:30"),
])
put(os.path.join(wt, "dz-t1"), "impl.jsonl", [
    user("10:00:10", "You are impl-dz-t1."),
    use("10:02:10", "i1", "php -dmemory_limit=1G vendor/bin/pest --compact tests/X"), res("10:05:10", "i1"), text("10:06:10"),
])
put(os.path.join(wt, "dz-t2"), "impl.jsonl", [user("10:04:10", "You are impl-dz-t2."), text("10:08:10")])
put(os.path.join(wt, "dz-t1"), "rev.jsonl", [
    user("10:15:20", "You are rev-dz-t1."),
    use("10:15:30", "r1", "php artisan test --filter X"), res("10:16:30", "r1"), text("10:20:20"),
])
PY2
by=$(sh "$script" "$run3" "$(cat "$table")")
check "agent_wait_by: hc wait and between turns" '[900,{"model":330,"review":240,"test":210,"unseen":120}]' \
  "$(printf '%s' "$by" | jq -c '[.critical_path.agent_wait, (.agent_wait_by | to_entries | sort_by(.key) | from_entries)]')"
check "agent_wait_by: the php test runs" '[180,60]' "$(printf '%s' "$by" | jq -c '[(.agents[] | select(.label == "impl-dz-t1") | .categories.test), (.agents[] | select(.label == "rev-dz-t1") | .categories.test)]')"
# The other runs: the parts add up to the orchestrator's agent_wait; none without it.
check "agent_wait_by sums" '[true,true]' "$(printf '%s\n%s' "$out" "$done" | jq -sc 'map((.agent_wait_by | add) == .critical_path.agent_wait)')"
check "agent_wait_by: the done run's agent at work" '{"model":180}' "$(printf '%s' "$done" | jq -c .agent_wait_by)"
# No agent session found: the `hc wait` is all unseen (and the between-turn wait is idle).
rm -rf "$T"/claude/projects/*demo3-dz-t*
check "agent_wait_by: no agent seen" '[600,{"unseen":600}]' "$(sh "$script" "$run3" "$(cat "$table")" | jq -c '[.critical_path.agent_wait, .agent_wait_by]')"

# agent_wait_by falls back on background work while no agent is at work. The orchestrator
# starts a test job (`hc run --bg --name suite`, 10:00:10), waits on its agents
# (10:00:20–10:10:20), then on the job by name (test, not agent_wait; it ends the job), then
# on its agents again (10:13:00–10:14:00) with none at work: unseen. Its only agent, a
# reviewer briefed with "# Review" (role rev), works 130 s, runs a build in the background
# (Claude Code's run_in_background) until its <task-notification> at 10:06:30, and works
# 10 s more. In the first wait: review 130 + 10; 10:02:30–10:06:30 the build and the
# suite share (build 120, test 120); then the suite alone (test 220). In another run three
# agents overlap at odd milliseconds in a wait of 10.5 s: the parts still add up to
# agent_wait.
run4=$T/runs/demo/feat-w
mkdir -p "$run4" "$T/wt/demo4"
printf '{"terminal": "t4", "folder": "/src/demo4", "kind": "claude", "started": "2026-11-16T10:00:00Z"}\n' >"$run4/orchestrator.json"
printf 'Status: running\nPrefix: dw\n' >"$run4/plan.md"
printf 'claude orc-5\n' >"$run4/sessions"
python3 -I - "$T" <<'PY2'
import json, os, sys
T = sys.argv[1]
def iso(hms): return "2026-11-16T%s%sZ" % (hms, "" if "." in hms else ".000")
def user(t, text): return dict(type="user", timestamp=iso(t), isSidechain=False, message=dict(role="user", content=text))
def use(t, id, cmd, **kw): return dict(type="assistant", timestamp=iso(t), isSidechain=False, message=dict(id="m" + id, stop_reason="tool_use", content=[dict(type="tool_use", id=id, name="Bash", input=dict(command=cmd, **kw))]))
def res(t, id): return dict(type="user", timestamp=iso(t), isSidechain=False, message=dict(role="user", content=[dict(type="tool_result", tool_use_id=id, content="x")]))
def text(t): return dict(type="assistant", timestamp=iso(t), isSidechain=False, message=dict(id="mt" + t, stop_reason="end_turn", content=[dict(type="text", text="ok")]))
def put(folder, name, lines):
    d = os.path.join(T, "claude", "projects", "".join(c if c.isalnum() or c == "-" else "-" for c in folder))
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, name), "w") as f:
        for l in lines: f.write(json.dumps(l) + "\n")
wt = os.path.join(T, "wt", "demo4")
put("/src/demo4", "orc-5.jsonl", [
    user("10:00:00", "/herdr-app-orchestrator x"),
    use("10:00:10", "j1", "hc run --bg --name suite -- npm test"), res("10:00:10", "j1"),
    use("10:00:20", "w1", "hc wait --children any --timeout 600"), res("10:10:20", "w1"),
    use("10:10:30", "w2", "hc wait suite --timeout 600"), res("10:12:30", "w2"),
    use("10:13:00", "w3", "hc wait --children any --timeout 600"), res("10:14:00", "w3"), text("10:14:10"),
])
put("/src/demo5", "orc-6.jsonl", [
    user("10:20:40", "/herdr-app-orchestrator y"),
    use("10:20:50", "w4", "hc wait --children any"), res("10:21:00.500", "w4"), text("10:21:01"),
])
put(os.path.join(wt, "dw-t1"), "rev.jsonl", [
    user("10:00:20", "# Review — run feat-w, task t1\nRead the diff."),
    use("10:02:20", "b1", "npm run build", run_in_background=True), res("10:02:20", "b1"), text("10:02:30"),
    dict(type="queue-operation", operation="enqueue", timestamp=iso("10:06:30"),
         content="<task-notification>\n<task-id>x1</task-id>\n<tool-use-id>b1</tool-use-id>\n<status>completed</status>\n</task-notification>"),
    text("10:06:40"),
])
wt = os.path.join(T, "wt", "demo5")
put(os.path.join(wt, "dv-t2"), "a.jsonl", [user("10:20:50.100", "You are impl-dv-t2."), text("10:20:55.300")])
put(os.path.join(wt, "dv-t3"), "a.jsonl", [user("10:20:51.700", "You are impl-dv-t3."),
    use("10:20:52.333", "t", "npm test"), res("10:20:58.900", "t"), text("10:20:59.010")])
put(os.path.join(wt, "dv-t4"), "a.jsonl", [user("10:20:50.250", "You are impl-dv-t4."),
    use("10:20:53.111", "l", "eslint ."), res("10:20:57.777", "l"), text("10:21:00.400")])
PY2
bg=$(sh "$script" "$run4" "$(cat "$table")")
check "agent_wait_by: background work" '[660,{"build":120,"review":140,"test":340,"unseen":60}]' \
  "$(printf '%s' "$bg" | jq -c '[.critical_path.agent_wait, (.agent_wait_by | to_entries | sort_by(.key) | from_entries)]')"
check "a # Review prompt is a reviewer" '["rev",{"review":140}]' "$(printf '%s' "$bg" | jq -c '.agents[] | select(.task == "t1") | [.role, .categories]')"
run5=$T/runs/demo/feat-v
mkdir -p "$run5"
printf '{"terminal": "t5", "folder": "/src/demo5", "kind": "claude", "started": "2026-11-16T10:00:00Z"}\n' >"$run5/orchestrator.json"
printf 'Status: running\nPrefix: dv\n' >"$run5/plan.md"
printf 'claude orc-6\n' >"$run5/sessions"
check "agent_wait_by: fractions add up" '[11,3,true]' "$(sh "$script" "$run5" "$(cat "$table")" | jq -c '[.critical_path.agent_wait, (.agent_wait_by | length), ((.agent_wait_by | add) == .critical_path.agent_wait)]')"

# Commands inside a shell's quoted string, and suite scripts. An implementer (from
# 10:05:20, calls back to back): bash -c 'cd x && npm test' 10 s test; bash -lc "pnpm exec
# vitest run" 20 s test; sh -c 'git status' 1 s git; bash -c 'echo hi' 2 s other;
# in-shell.sh npm test 40 s test; bash run-tests.sh 80 s test; an e2e job started as
# hc run --bg --name e2e ... "bash -c '...vitest run...'" and waited on, 160 s test;
# bash my-suite-notes.sh 4 s other (only <name>-suite.sh is a suite); bash -o pipefail -c,
# bash -euo pipefail -c, bash --norc -c: 8, 16, 32 s test; bash -c "echo \"hi\"; npm
# test" 64 s other (an escaped quote inside the string is not read, as documented); a
# job whose `hc run` line is over 300 characters, waited on, 128 s test. The orchestrator
# starts its suite (hc run --bg --name fs -- /x/run/full-suite.sh), waits on its agents
# (10:00:20-10:10:20: no agent for 300 s, so the background suite: test; then the
# implementer), then on fs by name (120 s test, not agent_wait).
run6=$T/runs/demo/feat-u
mkdir -p "$run6" "$T/wt/demo6"
printf '{"terminal": "t6", "folder": "/src/demo6", "kind": "claude", "started": "2026-11-16T10:00:00Z"}\n' >"$run6/orchestrator.json"
printf 'Status: running\nPrefix: du\n' >"$run6/plan.md"
printf 'claude orc-7\n' >"$run6/sessions"
python3 -I - "$T" <<'PY2'
import json, os, sys
T = sys.argv[1]
def iso(hms): return "2026-11-16T%s.000Z" % hms
def user(t, text): return dict(type="user", timestamp=iso(t), isSidechain=False, message=dict(role="user", content=text))
def use(t, id, cmd): return dict(type="assistant", timestamp=iso(t), isSidechain=False, message=dict(id="m" + id, stop_reason="tool_use", content=[dict(type="tool_use", id=id, name="Bash", input={"command": cmd})]))
def res(t, id): return dict(type="user", timestamp=iso(t), isSidechain=False, message=dict(role="user", content=[dict(type="tool_result", tool_use_id=id, content="x")]))
def text(t): return dict(type="assistant", timestamp=iso(t), isSidechain=False, message=dict(id="mt" + t, stop_reason="end_turn", content=[dict(type="text", text="ok")]))
def put(folder, name, lines):
    d = os.path.join(T, "claude", "projects", "".join(c if c.isalnum() or c == "-" else "-" for c in folder))
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, name), "w") as f:
        for l in lines: f.write(json.dumps(l) + "\n")
put("/src/demo6", "orc-7.jsonl", [
    user("10:00:00", "/herdr-app-orchestrator x"),
    use("10:00:10", "j1", "R=/x/run; hc run --bg --name fs --cwd /x -- $R/full-suite.sh >/dev/null"), res("10:00:10", "j1"),
    use("10:00:20", "w1", "hc wait --children any --timeout 600"), res("10:10:20", "w1"),
    use("10:10:30", "w2", "hc wait fs --timeout 540"), res("10:12:30", "w2"), text("10:12:40"),
])
calls = [
    ("bash -c 'cd x && npm test'", 10),
    ('bash -lc "pnpm exec vitest run"', 20),
    ("sh -c 'git status'", 1),
    ("bash -c 'echo hi'", 2),
    ("/x/skills/herdr-app-orchestrator/scripts/in-shell.sh npm test", 40),
    ("bash run-tests.sh", 80),
    ("cd x; S=/tmp/s; P=/n/bin; hc run --bg --name e2e --cwd $PWD \"bash -c 'export PATH=$P:\\$PATH TRUSTED_ORIGINS=http://localhost WEB_URL=http://localhost; pnpm exec vitest run --config ./vitest.config.e2e.ts \\$(cat $S/specs.txt | tr \\\"\\\\n\\\" \\\" \\\") > $S/e2e.txt 2>&1; echo EXIT=\\$? >> $S/e2e.txt'\" >/dev/null", 0),
    ("hc wait e2e --timeout 580 | tail -1", 160),
    ("bash my-suite-notes.sh", 4),
    ("bash -o pipefail -c 'npm test | tail -3'", 8),
    ("bash -euo pipefail -c 'npm test'", 16),
    ("bash --norc -c 'npm test'", 32),
    ('bash -c "echo \\"hi\\"; npm test"', 64),
    ("hc run --bg --name e2e3 --cwd /w/" + "d" * 350 + " -- bash -c 'cd /w/" + "d" * 350 + " && pnpm exec vitest run'", 0),
    ("hc wait e2e3", 128),
]
lines, t = [user("10:05:20", "You are impl-du-t1.")], 10 * 3600 + 5 * 60 + 20
hms = lambda t: "%02d:%02d:%02d" % (t // 3600, t // 60 % 60, t % 60)
for i, (cmd, d) in enumerate(calls):
    lines += [use(hms(t), "c%d" % i, cmd), res(hms(t + d), "c%d" % i)]
    t += d
put(os.path.join(T, "wt", "demo6", "du-t1"), "impl.jsonl", lines + [text(hms(t))])
PY2
wrapped=$(sh "$script" "$run6" "$(cat "$table")")
check "bash -c, in-shell.sh and suite scripts" '{"git":1,"other":70,"test":494}' \
  "$(printf '%s' "$wrapped" | jq -c '.agents[] | select(.label == "impl-du-t1") | .categories | to_entries | sort_by(.key) | from_entries')"
check "waiting on the full suite is test" '[600,120]' "$(printf '%s' "$wrapped" | jq -c '[.critical_path.agent_wait, .critical_path.test]')"
check "agent_wait_by: the background suite, then the implementer" '{"git":1,"other":2,"test":597}' \
  "$(printf '%s' "$wrapped" | jq -c '.agent_wait_by | to_entries | sort_by(.key) | from_entries')"

# Missing pieces: no plan.md, no sessions, no status.json.
rm -f "$run/plan.md" "$run/sessions" "$run/status.json" "$run/closed"
check "bare run" '[1,null]' "$(sh "$script" "$run" "$(cat "$table")" | jq -c '[(.agents | length), .tokens]')"
check "usage" 2 "$(sh "$script" "$run" >/dev/null 2>&1; echo $?)"

# The table's test rule against this repo's own JavaScript test commands, and the other runners.
trule=$(awk -F'\t' '$1 == "test" && $2 ~ /bash/ {print $3}' "$table")
for c in 'node --import ./tests/herdr-app-harbormaster/loader.mjs --test tests/herdr-app-harbormaster/*.test.mjs' 'node --import ./loader.mjs --test stats.test.mjs' \
  'node --test' 'bash tests/herdr-app-captain/runs-live.sh' 'vendor/bin/phpunit' 'composer test' 'pnpm exec vitest run' \
  'full-suite.sh' '/x/run/full-suite.sh' '$R/full-suite.sh' 'bash run-tests.sh' 'sh test-suite.sh' './run-suite.sh' 'run-test.sh x'; do
  check "test rule: $c" true "$(jq -rn --arg c "$c" --arg r "$trule" '$c | test($r)')"
done
for t in AskUserQuestion question; do
  check "dialog rule: $t" user_wait "$(awk -F'\t' -v t="$t" '$1 == "user_wait" { r = tolower($2); if (tolower(t) ~ r) print $1 }' "$table")"
done
for c in 'php -dmemory_limit=1G vendor/bin/pest --compact tests/X' 'php -d memory_limit=1G ./vendor/bin/phpunit' \
  'php -d xdebug.mode=off -dfoo=bar vendor/bin/pest' 'php artisan test' 'php artisan test --filter X' \
  'php -c php.ini vendor/bin/phpunit' 'php -d display_errors vendor/bin/pest' 'php --define k=v vendor/bin/pest' 'php -d memory_limit=1G artisan test'; do
  check "test rule: $c" true "$(jq -rn --arg c "$c" --arg r "$trule" '$c | test($r; "i")')"
done
for c in 'bash my-suite-notes.sh' 'suite.sh' 'run-tests.shx' 'php artisan migrate' 'php -v' 'php script.php' 'php -d x=1 script.php' 'php -l vendor/bin/pest' 'php -r pest' 'php artisan test-data' 'php artisan test:foo'; do
  check "test rule: $c is not a test" false "$(jq -rn --arg c "$c" --arg r "$trule" '$c | test($r; "i")')"
done
lrule=$(awk -F'\t' '$1 == "lint" && $2 ~ /bash/ {print $3}' "$table")
check "lint rule: php -l" true "$(jq -rn --arg r "$lrule" '"php -l vendor/bin/pest" | test($r; "i")')"
check "test rule: node a.js is not a test" false "$(jq -rn --arg r "$trule" '"node a.js; echo --test" | test($r)')"
[ "$(awk -F'\t' '$1 == "install" && $3 ~ /composer/' "$table" | wc -l)" -eq 1 ] || { echo "FAIL composer install rule"; fails=$((fails + 1)); }

[ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }

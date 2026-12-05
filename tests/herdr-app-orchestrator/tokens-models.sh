#!/usr/bin/env bash
# Checks that tokens.sh records each agent's kind and per-model split for Claude Code and
# pi sessions: a mid-run model switch, Claude Code's "<synthetic>" model and a pi provider
# without a model counted under null, a response logged once per content block counted once,
# and a cache from before models were kept (rows without one, .at lines without a format)
# read again whole. Fixture session files in a temporary folder, no model turns.
#
# Usage: tests/herdr-app-orchestrator/tokens-models.sh
set -uo pipefail

repo=$(cd "$(dirname "$0")/../.." && pwd)
tokens=$repo/skills/herdr-app-orchestrator/scripts/tokens.sh
command -v jq >/dev/null || { echo "needs jq" >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export AGY_DATA_DIR=$tmp/agy OPENCODE_DATA_DIR=$tmp/opencode CLAUDE_CONFIG_DIR=$tmp/claude PI_CODING_AGENT_DIR=$tmp/pi HERDR_WORKTREES_ROOT=$tmp/wt
run=$tmp/run
mkdir -p "$run"
jq -n --arg f "$tmp/repo" '{branch: "feat-x", folder: $f, started: "2026-11-16T10:00:00.000Z"}' >"$run/orchestrator.json"
printf 'Status: running\nPrefix: xx\nRepos: repo %s\n' "$tmp/repo" >"$run/plan.md"
echo '{}' >"$run/status.json"

dashed() { printf '%s' "$1" | sed 's/[^A-Za-z0-9-]/-/g'; }
cdir=$CLAUDE_CONFIG_DIR/projects/$(dashed "$tmp/wt/repo/xx-t1")
mkdir -p "$cdir"
# One Claude Code response per line, as it logs one per content block: the same id twice.
cl() { jq -nc --arg id "$1" --arg m "$2" --argjson u "$3" --arg t "$4" \
  '{type: "assistant", timestamp: $t, message: ({id: $id, usage: $u} + (if $m == "" then {} else {model: $m} end))}'; }
u() { jq -nc --argjson i "$1" --argjson o "$2" --argjson r "$3" --argjson w "$4" \
  '{input_tokens: $i, output_tokens: $o, cache_read_input_tokens: $r, cache_creation_input_tokens: $w}'; }
{
  cl m1 claude-opus-5-5 "$(u 10 20 30 40)" 2026-11-16T10:01:00.000Z
  cl m1 claude-opus-5-5 "$(u 10 20 30 40)" 2026-11-16T10:01:00.100Z
  cl m2 claude-sonnet-5-5 "$(u 1 2 3 4)" 2026-11-16T10:02:00.000Z           # /model switch
  cl m3 claude-opus-5-5 "$(u 100 0 0 0)" 2026-11-16T10:03:00.000Z
  cl m4 "<synthetic>" "$(u 5 5 5 5)" 2026-11-16T10:04:00.000Z
  cl m5 claude-opus-5-5 "$(u 9999 9999 9999 9999)" 2026-11-16T09:00:00.000Z   # before the run
} >"$cdir/s1.jsonl"

# pi: assistant messages carry provider and model; a provider without a model is no model.
pdir=$PI_CODING_AGENT_DIR/sessions/--$(printf '%s' "${tmp#/}/wt/repo/xx-t2" | sed 's|/|-|g')--
mkdir -p "$pdir"
pm() { jq -nc --arg id "$1" --arg p "$2" --arg m "$3" '{type: "message", id: $id, timestamp: "2026-11-16T10:05:00.000Z",
  message: ({role: "assistant", usage: {input: 7, output: 8, cacheRead: 9, cacheWrite: 1}}
    + (if $p == "" then {} else {provider: $p} end) + (if $m == "" then {} else {model: $m} end))}'; }
{ pm a1 ollama gemma4:e4b; pm a2 anthropic claude-sonnet-5-5; pm a3 "" ""; pm a4 anthropic ""; } >"$pdir/s.jsonl"

fail=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1: $3"; else echo "FAIL $1: expected $2, got $3"; fail=1; fi; }
count() { "$tokens" --print "$run" | jq -c "$1"; }

t1='.by_agent[] | select(.name == "xx-t1")'
check "claude total, each response once" 230 "$(count "$t1 | .total")"
check "claude kind" '"claude"' "$(count "$t1 | .kind")"
check "claude models: switch, synthetic as null, largest first" \
  '[{"kind":"claude","model":"claude-opus-5-5","input":110,"output":20,"cache_read":30,"cache_write":40},{"kind":"claude","model":null,"input":5,"output":5,"cache_read":5,"cache_write":5},{"kind":"claude","model":"claude-sonnet-5-5","input":1,"output":2,"cache_read":3,"cache_write":4}]' \
  "$(count "$t1 | .models")"
t2='.by_agent[] | select(.name == "xx-t2")'
check "pi kind" '"pi"' "$(count "$t2 | .kind")"
check "pi models: provider/model; none, or a provider alone, as null" '[null,"anthropic/claude-sonnet-5-5","ollama/gemma4:e4b"]' \
  "$(count "$t2 | [.models[].model]")"
check "models sum to every agent's counts" true \
  "$(count '[.by_agent[] | (.models | map(.input) | add) == .input and (.models | map(.output) | add) == .output
    and (.models | map(.cache_read) | add) == .cache_read and (.models | map(.cache_write) | add) == .cache_write] | all')"
check "overall total" 330 "$(count .total)"
echo "sample tokens:"; "$tokens" --print "$run" | jq -c .

# An old cache (rows without a model, .at lines without a format) is read again whole, and the
# count is the same; a deleted session file's old rows stay, under model null.
for f in "$run"/.tokens/*.tsv; do awk -F'\t' 'BEGIN { OFS = "\t" } { print $1, $3, $4, $5, $6 }' "$f" >"$f.old" && mv "$f.old" "$f"; done
for f in "$run"/.tokens/*.at; do awk -F'\t' 'BEGIN { OFS = "\t" } { NF = 7; print }' "$f" >"$f.old" && mv "$f.old" "$f"; done
jq 'del(.by_agent[].models)' "$run/.tokens/tokens.json" >"$run/.tokens/t.json" && mv "$run/.tokens/t.json" "$run/.tokens/tokens.json"
check "an old-format cache is re-read, with models" 3 "$(count "$t1 | .models | length")"
check "and the total is unchanged" 330 "$(count .total)"
for f in "$run"/.tokens/*.tsv; do awk -F'\t' 'BEGIN { OFS = "\t" } { print $1, $3, $4, $5, $6 }' "$f" >"$f.old" && mv "$f.old" "$f"; done
for f in "$run"/.tokens/*.at; do awk -F'\t' 'BEGIN { OFS = "\t" } { NF = 7; print }' "$f" >"$f.old" && mv "$f.old" "$f"; done
rm -f "$cdir/s1.jsonl"
check "old rows of a deleted file still count, model unknown" '[{"kind":"claude","model":null,"input":116,"output":27,"cache_read":38,"cache_write":49}]' \
  "$(count "$t1 | .models")"
exit $fail

// How full each crew agent's context is: the tokens its last model call carried,
// read from the agent's own session file. No status line or hook is needed.
//   Claude Code  ~/.claude/sessions/<pid>.json names the session, whose transcript in
//                ~/.claude/projects/*/<session>.jsonl has each call's usage
//   pi           the newest ~/.pi/agent/sessions/--<cwd>--/*.jsonl (by folder, so a second
//                pi in the same folder can be mistaken for it)
//   opencode     the newest assistant message of any session in the terminal's folder in
//                ~/.local/share/opencode/opencode.db (read-only, with python3; a second
//                opencode in the same folder can be mistaken for it). The terminal's app is
//                taken to be named opencode*: check `hc get` on one if it does not show.
//   agy          the earliest top-level conversation whose workspace is the terminal's folder and that
//                began at or after the terminal (its transcript's first created_at; the newest when
//                none did) in ~/.gemini/antigravity-cli/conversation_summaries.db (read-only, with
//                python3), and the last PLANNER_RESPONSE in the last 4 MB of its
//                brain/<id>/.system_generated/logs/transcript.jsonl:
//                {"type":"PLANNER_RESPONSE","model":"gemini-4-hydrogen-high","input_tokens":11753,
//                "cache_read_tokens":0,"output_tokens":346,...}; tokens are those three added.
//                The terminal's app is
//                `antigravity` in hc; antigravity* and agy* are both accepted.
// Other programs show nothing until a case is added below.

import { exec } from "herdr";

// A read that never answers must not hold the poll (and cache.pending): it times out and the contexts stay as they were.
const READ_TIMEOUT = 8000, READ_TIMEOUT_REMOTE = 20000;

// Prints "<address>\t<tokens>\t<model>" for each address it can read. The addresses
// come in as arguments, never spliced into the text. Each line is parsed as JSON (grep
// only narrows them down): a match can sit inside another entry, a synthetic message
// can carry no usage, and tail -c cuts the first line short. String.raw keeps the
// backslashes, but it is still a template: no "${" or backticks in the shell below.
const SCRIPT = String.raw`
for a; do
  j=$(hc get "$a" --json 2>/dev/null) || continue
  app=$(printf '%s' "$j" | jq -r '.status.app // .agent // empty')
  pid=$(printf '%s' "$j" | jq -r '.foreground.pid // empty')
  cwd=$(printf '%s' "$j" | jq -r '.foreground.cwd // .cwd // empty')
  case $app in
    claude*)
      s=$(jq -r '.sessionId // empty' "$HOME/.claude/sessions/$pid.json" 2>/dev/null)
      [ -n "$s" ] || continue
      for f in "$HOME"/.claude/projects/*/"$s".jsonl; do [ -e "$f" ] && break; done
      [ -e "$f" ] || continue
      tail -c 4000000 "$f" | grep -F '"type":"assistant"' | jq -rR --arg a "$a" 'fromjson?
        | select(.type == "assistant" and .isSidechain != true) | .message
        | ((.usage.input_tokens // 0) + (.usage.cache_creation_input_tokens // 0)
          + (.usage.cache_read_input_tokens // 0) + (.usage.output_tokens // 0)) as $n
        | select($n > 0) | [$a, $n, (.model // "")] | @tsv' 2>/dev/null | tail -1 ;;
    pi)
      d="$HOME/.pi/agent/sessions/--$(printf '%s' "$cwd" | sed 's|^/||; s|/|-|g')--"
      f=$(ls -t "$d"/*.jsonl 2>/dev/null | head -1)
      [ -n "$f" ] || continue
      tail -c 4000000 "$f" | grep -F '"usage"' | jq -rR --arg a "$a" 'fromjson? | .message
        | select(.role == "assistant" and (.usage.totalTokens // 0) > 0)
        | [$a, .usage.totalTokens, (.model // "")] | @tsv' 2>/dev/null | tail -1 ;;
    opencode*)
      python3 - "$a" "$cwd" 2>/dev/null <<'PY'
import json, os, sqlite3, sys
a, cwd = sys.argv[1:3]
path = os.path.join(os.environ.get("OPENCODE_DATA_DIR") or os.path.expanduser("~/.local/share/opencode"), "opencode.db")
if not os.path.exists(path):
    sys.exit()
db = sqlite3.connect("file:" + path + "?mode=ro", uri=True, timeout=5)
tables = {r[0] for r in db.execute("select name from sqlite_master where type = 'table'")}
best = None
# Both table generations: session + message, session_v2 + session_message. Two other readers
# know them: scripts/opencode-usage.py (tokens) and timing.sh (time); change all three together.
for s, m, where in (("session", "message", "data like '%\"assistant\"%'"), ("session_v2", "session_message", "type = 'assistant'")):
    if s not in tables or m not in tables:
        continue
    q = "select time_created, data from %s where %s and session_id in (select id from %s where directory = ?)" % (m, where, s)
    for created, data in db.execute(q, (cwd,)):
        try:
            d = json.loads(data)
        except ValueError:
            continue
        t = d.get("tokens")
        if d.get("role", "assistant") != "assistant" or not isinstance(t, dict):
            continue
        c = t.get("cache") or {}
        n = sum(int(x or 0) for x in (t.get("input"), t.get("output"), t.get("reasoning"), c.get("read"), c.get("write")))
        mod = d.get("modelID") or (d.get("model") or {}).get("id") or ""
        if n > 0 and (best is None or created > best[0]):
            best = (created, n, mod)
if best:
    print("%s\t%d\t%s" % (a, best[1], best[2]))
PY
      ;;
    antigravity*|agy*)
      created=$(printf '%s' "$j" | jq -r '.created_ms // 0')
      python3 - "$a" "$cwd" "$created" 2>/dev/null <<'PY'
import json, os, re, sqlite3, sys
from datetime import datetime
a, cwd, created = sys.argv[1], sys.argv[2], int(sys.argv[3] or 0)
root = os.environ.get("AGY_DATA_DIR") or os.path.expanduser("~/.gemini/antigravity-cli")
path = os.path.join(root, "conversation_summaries.db")
if not os.path.exists(path):
    sys.exit()
db = sqlite3.connect("file:" + path + "?mode=ro", uri=True, timeout=5)
def log(i):
    return os.path.join(root, "brain", i, ".system_generated", "logs", "transcript.jsonl")
def started(i):  # the transcript's first created_at in ms (the fraction can run to nanoseconds), or None
    try:
        with open(log(i)) as f:
            t = json.loads(f.readline())["created_at"].replace("T", " ")
        m = re.match(r"(\S+ [\d:]+)(?:\.(\d{1,6})\d*)?(Z|[+-]\d\d:\d\d)?", t)
        return datetime.fromisoformat("%s.%s%s" % (m.group(1), (m.group(2) or "0").ljust(6, "0"), "+00:00" if m.group(3) in (None, "Z") else m.group(3))).timestamp() * 1000
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None
# workspace_uris is a JSON list of file:// URIs; the times are ISO text, which sorts as time.
rows = [r[0] for r in db.execute("select conversation_id from conversation_summaries where parent_conversation_id = '' "
                                 "and workspace_uris like ? order by last_modified_time desc", ('%"file://' + cwd + '"%',))]
# The orchestrator's conversation, as tokens.sh finds it: the earliest that began at or after the terminal
# (the folder is shared with other agy sessions, whose newer conversations must not win). Without a start
# time (created 0) all qualify; with none that qualifies, nothing is shown rather than another session's.
mine = sorted((t, i) for i in rows for t in [started(i)] if t is not None and t >= created - 999)
row = mine[0][1] if mine else None
if not row:
    sys.exit()
f = log(row)
best = None
if os.path.exists(f):
    with open(f, "rb") as fh:
        # Only the tail: a long conversation's transcript grows without bound. The first line may be cut.
        size = os.fstat(fh.fileno()).st_size
        fh.seek(max(0, size - 4000000))
        for line in fh.read().splitlines()[1 if size > 4000000 else 0:]:
            if b'"PLANNER_RESPONSE"' not in line:
                continue
            try:
                d = json.loads(line)
            except ValueError:
                continue
            if not isinstance(d, dict) or d.get("type") != "PLANNER_RESPONSE":
                continue
            n = sum(int(d.get(k) or 0) for k in ("input_tokens", "cache_read_tokens", "output_tokens"))
            if n > 0:
                best = (n, d.get("model") or "")
if best:
    print("%s\t%d\t%s" % (a, best[0], best[1]))
PY
      ;;
  esac
done
`;

// "<machine>/t12" → machine and the address there; a bare "t12" is this machine.
const splitAddress = (address) => {
  const i = address.lastIndexOf("/");
  return i < 0 ? { on: null, local: address } : { on: address.slice(0, i), local: address.slice(i + 1) };
};

let cache = { at: 0, key: "", contexts: {}, pending: null, pendingKey: "", pendingAt: 0 };
// A read pending longer than this never answers (its exec times out well before): a new one starts.
const STALE_READ = READ_TIMEOUT_REMOTE + 10000;

// { [address]: { tokens, model } } for the given addresses, read at most every 15 s.
// A read under way is another copy's task, which Herdr strands if that copy closes mid-read (data.js
// loadRuns): its promise never settles. So a call takes the last contexts rather than wait on it
// (the next poll finds the new ones), and a read pending past STALE_READ is replaced.
export function loadContexts(addresses) {
  const key = addresses.join(" ");
  if (key === cache.key && Date.now() - cache.at < 15000) return Promise.resolve(cache.contexts);
  if (cache.pending && Date.now() - cache.pendingAt < STALE_READ) return Promise.resolve(cache.contexts);
  cache.pendingKey = key;
  cache.pendingAt = Date.now();
  cache.pending = (async () => {
    const byMachine = new Map();
    for (const a of addresses) {
      const { on, local } = splitAddress(a);
      if (!byMachine.has(on)) byMachine.set(on, []);
      byMachine.get(on).push({ a, local });
    }
    const contexts = {};
    await Promise.all([...byMachine].map(async ([on, list]) => {
      const out = await exec("sh", ["-c", SCRIPT, "sh", ...list.map((x) => x.local)], { on, timeout: on ? READ_TIMEOUT_REMOTE : READ_TIMEOUT }).catch(() => null);
      for (const line of (out?.stdout ?? "").split("\n")) {
        const [local, tokens, model] = line.split("\t");
        const hit = list.find((x) => x.local === local);
        if (hit && Number(tokens) > 0) contexts[hit.a] = { tokens: Number(tokens), model: model || null };
      }
    }));
    cache = { at: Date.now(), key, contexts, pending: null, pendingKey: "" };
    return contexts;
  })().catch(() => {
    cache = { ...cache, pending: null, pendingKey: "" };
    return cache.contexts;
  });
  return cache.pending;
}

// 143217 → "143k", 1200000 → "1.2M".
export const tokenText = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M` : `${Math.round(n / 1000)}k`;

// The headline for a run's tokens: what was fresh (input, output, cache writes) first, then
// the cache reads, which are billed at about a tenth and dominate the total:
// "2.9M tok (+89.5M cached)". `tk` has total, input, output, cacheRead, cacheWrite (or
// snake_case); a count from before the split has only a total and reads "<total> tok":
// a per-agent count says so with `split: false`, the run's total by having all its parts zero. Without cache reads it is just "2.9M tok".
const tkParts = (tk) => {
  const cached = Number(tk.cacheRead ?? tk.cache_read) || 0;
  const write = Number(tk.cacheWrite ?? tk.cache_write) || 0;
  return { cached, write, input: Number(tk.input) || 0, output: Number(tk.output) || 0 };
};
export function tokenHeadline(tk) {
  const p = tkParts(tk);
  if (tk.split === false || (tk.total > 0 && p.input + p.output + p.write + p.cached === 0)) return `${tokenText(tk.total)} tok`;
  const fresh = p.input + p.output + p.write;
  const f = fresh > 0 && fresh < 1000 ? "<1k" : tokenText(fresh);
  return p.cached > 0 ? `${f} tok (+${tokenText(p.cached)} cached)` : `${f} tok`;
}

// tokenHeadline's short form, for a column: "2.9M +89.5M" (fresh, then cache reads).
export function tokenShort(tk) {
  const p = tkParts(tk);
  if (tk.split === false || (tk.total > 0 && p.input + p.output + p.write + p.cached === 0)) return tokenText(tk.total);
  const fresh = p.input + p.output + p.write;
  const f = fresh > 0 && fresh < 1000 ? "<1k" : tokenText(fresh);
  return p.cached > 0 ? `${f} +${tokenText(p.cached)}` : f;
}

// The full breakdown, for the hover over the headline. Budgets count the total.
export function tokenDetail(tk) {
  const n = (v) => Number(v).toLocaleString("en");
  const p = tkParts(tk);
  if (tk.split === false || p.input + p.output + p.write + p.cached === 0) return `${n(tk.total)} tokens in total (no split into input, output and cache)`;
  return [`${n(tk.total)} tokens in total`, `Input ${n(p.input)}`, `Output ${n(p.output)}`, `Cache writes ${n(p.write)}`, `Cache reads ${n(p.cached)}`,
    "Cache reads are billed at about a tenth of input; the budget counts the total."].join("\n");
}

// When a run started, for a Crew card's tooltip: "Started 14 Nov 2026, 09:14". Local time; ""
// without a start (runs from before init-run.sh recorded it).
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const clock = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const day = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
export const startedTip = (ms) => (ms ? `Started ${day(new Date(ms))} ${new Date(ms).getFullYear()}, ${clock(new Date(ms))}` : "");

// How long, for a run's age: "45m", "8h 12m", "2d 3h".
export function spanText(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}

// The run pane's line on when a run started and how long it has gone, or "" without a start:
// "Started today 09:28 · running for 8h 12m", "Started 14 Nov 18:20 · finished after 7h 40m"
// (until its last status update, which set it finished), "… · stopped after 3h 5m" (parked or
// closed before it finished; until it was put away).
export function runAgeText(r, now = Date.now()) {
  if (!r?.started) return "";
  const d = new Date(r.started), n = new Date(now);
  const when = d.toDateString() === n.toDateString() ? `today ${clock(d)}`
    : `${day(d)}${d.getFullYear() === n.getFullYear() ? "" : ` ${d.getFullYear()}`} ${clock(d)}`;
  const age = r.phase === "finished" ? `finished after ${spanText((r.updated ?? now) - r.started)}`
    : r.away ? `stopped after ${spanText((r.away.at ?? now) - r.started)}`
    : `running for ${spanText(now - r.started)}`;
  return `Started ${when} · ${age}`;
}

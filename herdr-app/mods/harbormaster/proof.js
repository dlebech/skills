// A run's proof files: each task's `Proof:` line and the run's `Proof tier:` from plan.md,
// proof.md (claim sections, read by claims.js, and an old run's task sections), and the user's
// say on a claim: proof-accepted.json, proof-outdated.json and the "prove …" inbox line. No herdr
// imports, so it can be run under plain node. The format is in
// skills/herdr-app-orchestrator/references/run-files.md.

// The tier texts live in levels.js, with the other header tags' texts; re-exported here.
export { TIER_TEXT, tierTip } from "./levels.js";

// "T1 — the evidence", "T1: the evidence", "T2" → {tier: 1, text}; null when no T0..T3 leads it.
export function proofOf(s) {
  const m = /^[*_`\s]*T([0-3])\b[*_`]*\s*(?:[—–:-]\s*)?(.*)$/is.exec(s ?? "");
  return m ? { tier: Number(m[1]), text: m[2].replace(/[*_`]+$/, "").trim() } : null;
}

// plan.md's `Proof tier: T2` or `Proof tier: T2 (set by user)` → {tier, byUser}, else null.
export function declaredTier(plan) {
  const m = /^[*_\s]*Proof tier:?[*_\s]*T([0-3])\b(.*)$/im.exec(plan ?? "");
  return m ? { tier: Number(m[1]), byUser: /set by user/i.test(m[2]) } : null;
}

// The run's tier: the declared line, else the highest of its tasks' tiers, else null (nothing named).
export function runTier(plan, tasks) {
  const declared = declaredTier(plan);
  if (declared) return declared;
  const tiers = tasks.filter((t) => t.proof).map((t) => t.proof.tier);
  return tiers.length ? { tier: Math.max(...tiers), byUser: false } : null;
}

// `Files:` (an old run's task sections) and `Shot:` / `Clip:` are comma-separated paths; a note in
// parentheses after a path (it may hold commas) is not part of it. parseMedia keeps the note.
const MEDIA_FILE = /^[^\s,()]+\.\w{1,6}$/;
export const parseFiles = (val) => parseMedia(val).map((m) => m.path);

// A `Shot:` / `Clip:` value → [{path, caption}]: one path and its caption after a dash
// ("c1.png — the run pane, two claims"), or the old comma-separated list, where a note in
// parentheses after a path is its caption ("a.png, b.png (after the drop)"). A caption after a
// dash goes to every path before it ("a.png, b.png — both panes"), after any note of its own
// ("a.png (the pane) — after the drop" → "the pane; after the drop").
export function parseMedia(val) {
  const tail = trailingCaption(val.trim());
  if (tail) {
    const head = mediaList(tail.head);
    if (head.length) return head.map((m) => ({ path: m.path, caption: [m.caption, tail.caption].filter(Boolean).join("; ") }));
  }
  return mediaList(val);
}

// The value split at its first dash outside parentheses that has a space on both sides, or an
// em or en dash right after a media file ("a.png—x"): {head, caption}, else null.
function trailingCaption(v) {
  let depth = 0;
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && /[—–-]/.test(c)) {
      const head = v.slice(0, i), rest = v.slice(i + 1);
      const spaced = /\s$/.test(head) && /^\s/.test(rest);
      const glued = c !== "-" && MEDIA_FILE.test(/[^\s,()]*$/.exec(head)[0]);
      if (spaced || glued) return { head: head.trim(), caption: rest.trim() };
    }
  }
  return null;
}

// The comma-separated list, each path with its notes in parentheses as its caption.
function mediaList(val) {
  const out = [];
  let depth = 0, cur = "";
  for (const c of val) {
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    if (c === "," && depth === 0) { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur);
  // Only the path-looking first word of each entry counts: "a.png (the run pane)" is "a.png".
  return out.map((e) => ({ path: e.replace(/\([^)]*\)?/g, " ").trim().split(/\s+/)[0], caption: [...e.matchAll(/\(([^)]*)\)?/g)].map((x) => x[1].trim()).filter(Boolean).join("; ") }))
    .filter((m) => m.path && MEDIA_FILE.test(m.path));
}

// proof.md → { tier, checks ({state: "green" | "red" | another word, text} or null), claims, tasks, cut }.
// A claim's section is "## C<n> <claim>" (claims.js): `Result: pass | fail | partial | pending — one
// line` (pending: still being gathered, as when a later task takes its screenshots; parseResult
// also takes "proven", "passed", "ok" and "failed"; any other word is kept as `unreadable`), and evidence
// lines, one each: `Shot: <path> — <caption>`, `Clip: <path> — <caption>`, `Test: <name> — pass`,
// `Doc: <path or diff ref> — <caption>`. A claim entry (emptyClaim) keeps shots and clips as paths,
// their captions by path, docs as [{ref, caption}], and what sectionProblem needs to say why a
// section can't be judged: `notes` (lines of other text) and `heading` (a result word that ends the
// heading, "## C7 Drag — proven", which is not a Result: line). An old run's "## <task id> <name>"
// sections go to `tasks` ({tier, checked, result, why, files}); nothing shows them any more.
export const isClaimId = (id) => /^C\d+$/.test(String(id ?? ""));
export const emptyClaim = () => ({ result: null, why: "", unreadable: null, shots: [], tests: [], clips: [], captions: {}, docs: [], notes: 0, heading: null });

// Why a claim's section can't be judged, or null when it can (it has a Result: line) or holds
// nothing: "2 shots, no Result: line", "2 shots, no Result: line (result only in the heading)",
// "result only in the heading, no Result: line", "Result: proved-ish — first word not
// pass/fail/partial/pending".
export function sectionProblem(e) {
  if (!e || e.result) return null;
  if (e.unreadable) return `Result: ${e.unreadable.split(/\s+/)[0]} — first word not pass/fail/partial/pending`;
  const n = (x, one) => (x ? `${x} ${one}${x === 1 ? "" : "s"}` : null);
  const have = [n(e.shots.length, "shot"), n(e.clips.length, "clip"), n(e.tests.length, "test"), n(e.docs.length, "doc")].filter(Boolean);
  if (!have.length && !e.notes && !e.heading) return null;
  if (!have.length && !e.notes) return "result only in the heading, no Result: line";
  return `${have.length ? have.join(", ") : "text"}, no Result: line${e.heading ? " (result only in the heading)" : ""}`;
}

// A `Result:` value → {result: "pass" | "fail" | "partial" | "pending", why}, null when its first
// word is none of them. Agents write the words Harbormaster shows, so "proven", "passed" and "ok"
// are a pass: "proven (T2)" → {result: "pass", why: "(T2)"}.
const RESULT_WORDS = { pass: "pass", passed: "pass", proven: "pass", ok: "pass", fail: "fail", failed: "fail", partial: "partial", pending: "pending" };
export function parseResult(val) {
  const r = /^(\w+)\b[\s—–:-]*(.*)$/.exec(String(val ?? "").trim());
  const result = r && RESULT_WORDS[r[1].toLowerCase()];
  return result ? { result, why: r[2].trim() } : null;
}

// Text under a claim heading that is neither evidence nor a result: not a blank line, a rule
// (`---`, `***`), a subheading (`### Notes`) or a `Ran:` line, which any section may hold.
const isNote = (line) => Boolean(line.trim()) && !/^\s*(?:([-*_])(?:\s*\1){2,}\s*$|#|[-*\s]*Ran:)/i.test(line);

export function parseProofMd(text) {
  const out = { tier: null, checks: null, reviewed: [], tasks: {}, claims: {}, cut: false };
  if (!text) return out;
  let cur = null, claim = null;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const h = /^##\s+(\S+)/.exec(line);
    if (h) {
      cur = claim = null;
      // "## C1: Drag" and "## C1. Drag" are C1, as plan.md's claim lines are read.
      const id = h[1].replace(/[.:)]+$/, "");
      if (isClaimId(id)) {
        claim = out.claims[id] = emptyClaim();
        // "## C3 Drag — pending" is still being gathered, like a `Result: pending` line.
        const word = /\s[—–-]\s*(\w+)\W*$/.exec(line)?.[1];
        const r = word && parseResult(word);
        if (r?.result === "pending") claim.result = "pending";
        else if (r) claim.heading = word;
      }
      else cur = out.tasks[h[1]] = { tier: null, checked: "", result: null, why: "", files: [] };
      continue;
    }
    // `Test:` only: "Tests: 4 passed" is a note, not a test named "4 passed".
    const kv = /^[-*\s]*(Tier|Checks|Reviewed|Checked|Result|Files|Shots?|Test|Clips?|Docs?):\s*(.*)$/i.exec(line);
    if (!kv) {
      if (claim && isNote(line)) claim.notes++;
      continue;
    }
    const key = kv[1].toLowerCase().replace(/^(shot|clip|doc)s$/, "$1"), val = kv[2].trim();
    if (claim) { claimLine(claim, key, val); continue; }
    if (!cur) {
      if (key === "tier") out.tier = proofOf(val)?.tier ?? null;
      // "Checks: green — <what>" / "Checks: red — <what>" (or another word, as "pending — CI":
      // still running), in the header above the first section.
      else if (key === "checks") { const c = /^(\w+)\b[\s—–:-]*(.*)$/.exec(val); if (c) out.checks = { state: c[1].toLowerCase(), text: c[2].trim() }; }
      // "Reviewed: 4ad8528 final review — 9 findings, all fixed", repeatable (claims.js reviewedLine).
      else if (key === "reviewed") { const x = parseReviewed(val); if (x) out.reviewed.push(x); }
      continue;
    }
    if (key === "tier") cur.tier = proofOf(val)?.tier ?? null;
    else if (key === "checked") cur.checked = val;
    else if (key === "files") cur.files = parseFiles(val);
    else if (key === "result") {
      const r = parseResult(val);
      if (r) { cur.result = r.result; cur.why = r.why; }
    }
  }
  return out;
}

// A `Reviewed:` value: "<sha> <which review> — <result>" → {sha, what, result}, null without a
// hex sha first. The result may be empty.
export function parseReviewed(val) {
  const m = /^`?([0-9a-f]{4,40})`?\s+(.*)$/i.exec(val.trim());
  if (!m) return null;
  const [what, ...rest] = m[2].split(/\s+[—–]\s+/);
  return { sha: m[1].toLowerCase(), what: what.trim(), result: rest.join(" — ").trim() };
}

// One line of a claim's section into `e` (emptyClaim()). `Shot:` and `Clip:` take one path and its
// caption, or several paths, comma-separated (parseMedia); `Doc: <ref> — <caption>` (or " - ") one reference,
// which need not be a file in shared/proof (a repo path, a git diff range); `Test: <name> —
// pass|fail[ <anything>]` is one test, its status the first word after the last " — " ("— fail:
// assertion at line 3" fails), else it passed.
function claimLine(e, key, val) {
  if (key === "result") {
    const r = parseResult(val);
    if (r) { e.result = r.result; e.why = r.why; e.unreadable = null; }
    else if (val) e.unreadable = val;
  } else if (key === "shot" || key === "clip") {
    for (const m of parseMedia(val)) {
      (key === "shot" ? e.shots : e.clips).push(m.path);
      if (m.caption) e.captions[m.path] = m.caption;
    }
  } else if (key === "doc") {
    const d = /^(.*?)\s+[—–-]\s+(.*)$/.exec(val);
    const ref = (d ? d[1] : val).replace(/^`(.*)`$/, "$1").trim();
    if (ref) e.docs.push({ ref, caption: d ? d[2].trim() : "" });
  } else if (key === "test") {
    const t = /^(.*)\s[—–-]\s*(pass(?:ed)?|ok|✓|fail(?:ed|s)?|✗)(?=$|[\s:(,;.—–-])/i.exec(val);
    const name = (t ? t[1] : val).trim();
    if (name) e.tests.push({ name, ok: !t || !/^(fail|✗)/i.test(t[2]) });
  }
}

// Whether a task's stage (tasks.js taskStage, data.js shownStage) is one whose proof is still being
// gathered: planned, implementing, in review or fixing; not done, blocked or a stage named by none.
const GATHERING = new Set(["planned", "implement", "review", "fix"]);
export const gatheringStage = (stage) => GATHERING.has(stage);

// proof-outdated.json → { <claim id>: {at, why} }: the claims the user marked Outdated (no longer
// to be proved). Entries that are not objects are left out; a missing or broken file is {}.
export function parseOutdated(text) {
  let v;
  try { v = claimFile(text); } catch { return {}; }
  return Object.fromEntries(Object.entries(v).filter(([, e]) => e && typeof e === "object" && !Array.isArray(e))
    .map(([id, e]) => [id, { at: typeof e.at === "string" ? e.at : null, why: typeof e.why === "string" ? e.why : "" }]));
}

// proof-accepted.json → { <claim id>: {at, result} }, the entries that hold one; anything else
// (missing, broken) is {}. For showing: a broken file accepts nothing.
export function parseAccepted(text) {
  let v;
  try { v = claimFile(text); } catch { return {}; }
  return Object.fromEntries(Object.entries(v).filter(([, e]) => e && typeof e.result === "string"));
}

// proof-accepted.json or proof-outdated.json as written, for changing it: {} when empty or
// missing; throws when it holds something that is not a JSON object, so a hand-edited file is
// never overwritten.
export function claimFile(text) {
  if (!(text ?? "").trim()) return {};
  const v = JSON.parse(text);
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not a JSON object");
  return v;
}

// One of those files after setting one claim's entry (Accept, Outdated) or removing it (null:
// Unaccept, Not outdated), as the text to write. Other entries, and other fields of this one, are
// kept as they are.
export function withEntry(file, id, entry) {
  const out = { ...file };
  if (entry) out[id] = { ...(out[id] && typeof out[id] === "object" ? out[id] : {}), ...entry }; else delete out[id];
  return `${JSON.stringify(out, null, 2)}\n`;
}

// The first line of an Ask to prove (inbox.js claimProveRequest), "prove C2 to T2: <result
// line>", which the orchestrator acts on and pendingProofs() finds.
export const PROVE = /^prove (\S+?)(?: to T([0-3]))?: (.*)$/;

// The asks still waiting: the first lines of the run's unhandled inbox messages (data.js), oldest
// first → Map(claim id → the result line asked about). A claim reads "asked…" only while its result
// line is still that one (claims.js claimRows), and not once the message is renamed .handled.
export function pendingProofs(lines) {
  const out = new Map();
  for (const line of (lines ?? "").split("\n")) {
    const m = PROVE.exec(line.trim());
    if (m) out.set(m[1], m[3]);
  }
  return out;
}

// Whether the proof with signature `sig` was read: `seen` is what was stored when the user last
// opened it. No proof (an empty signature) is never read.
export const proofRead = (seen, sig) => Boolean(sig) && seen === sig;


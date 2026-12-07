// A run's proof as claims: what you can now do, in the spec's words, one per acceptance
// criterion. plan.md's `## Claims` names them at plan time; proof.md's `## C<n>` sections fill
// them in as tasks merge. A claim's evidence is what you look at instead of running the change:
// screenshots, tests by name, clips. A run without claims (an old run) is judged by its checks
// line alone. No herdr imports, so it can be run under plain node. The formats are in
// skills/herdr-app-orchestrator/references/run-files.md.

import { isImage, isVideo } from "./media.js";
import { gatheringStage, emptyClaim, sectionProblem } from "./proof.js";
import { taskStage } from "./tasks.js";
import { asked } from "./inbox.js";

// ---- plan.md ----

// plan.md's `## Claims` → [{id, text, ac, tasks, bar, kind, outdated}], [] for a plan without it (an
// old run). One claim per line, its parts apart by " — ": "C1 Drag a card to reorder — AC 3 —
// tasks t1, t3 — bar T3 — kind ui". AC, tasks, bar, kind and outdated may come in any order or not
// at all (bar null: the run's tier; kind null: ui rules by the bar alone, as before kinds). `kind
// ui|logic|docs|flow` picks the evidence the claim needs (claimNeeds); `outdated` or `outdated:
// <why>` retires it ({why}, else null). Any other part is the claim's own words, so "Save — then
// reload — AC 2" keeps "Save — then reload"; a tag must be the whole part, so "Outdated rows fold"
// stays words.
export function parsePlanClaims(plan) {
  const out = [];
  let inside = false;
  for (const line of (plan ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    if (/^#{1,2}\s/.test(line)) { inside = /^##\s+Claims\b/i.test(line); continue; }
    if (!inside) continue;
    const m = /^\s*(?:[-*]|\d+\.)?\s*[*_`]*(C\d+)[*_`]*[.:)]?\s+(.+)$/.exec(line);
    if (!m) continue;
    const claim = { id: m[1], text: "", ac: null, tasks: [], bar: null, kind: null, outdated: null };
    const words = [];
    for (const part of m[2].split(/\s+[—–]\s+/)) {
      const p = part.trim();
      let x;
      if ((x = /^kind:?\s*(ui|logic|docs|flow)$/i.exec(p))) claim.kind = x[1].toLowerCase();
      else if ((x = /^outdated(?:\s*:\s*(.*))?$/i.exec(p))) claim.outdated = { why: (x[1] ?? "").trim() };
      else if ((x = /^AC\s*(\d[\w.,\s]*)$/i.exec(p))) claim.ac = x[1].trim();
      else if ((x = /^tasks?:?\s+(.+)$/i.exec(p))) claim.tasks = x[1].split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
      else if ((x = /^bar:?\s*T([0-3])$/i.exec(p))) claim.bar = Number(x[1]);
      else words.push(p);
    }
    claim.text = words.join(" — ");
    out.push(claim);
  }
  return out;
}

// ---- the claims as rows ----

// What a claim's bar asks for: T0 and T1 tests, T2 a screenshot (a clip will do), T3 a clip.
export const BAR_NEEDS = ["tests", "tests", "a screenshot", "a clip"];

// A claim's bar: the run's tier, or more when the claim asks for more; never less.
export function barOf(claimBar, runTier) {
  if (claimBar === null && (runTier === null || runTier === undefined)) return null;
  return Math.max(claimBar ?? 0, runTier ?? 0);
}

// What a passing claim of `kind` at bar `tier` still lacks, given its evidence ({tests, docs,
// clips: the video clips, media: shots and clips that show}): {needs (the evidence it asks for, in
// words), missing (true when its pass is below that)}. The kind picks the evidence, the tier its
// strength: ui (and no kind, as before kinds) by the bar, BAR_NEEDS: a screenshot at T2, a clip at
// T3; logic named tests at T1 and up, never a screenshot; docs a Doc: line and flow a clip at any tier.
export function claimNeeds(kind, tier, { tests = [], docs = [], clips = [], media = [] } = {}) {
  if (kind === "logic") return { needs: "tests", missing: (tier ?? 0) >= 1 && tests.length === 0 };
  if (kind === "docs") return { needs: "a doc reference", missing: docs.length === 0 };
  if (kind === "flow") return { needs: "a clip", missing: clips.length === 0 };
  return { needs: BAR_NEEDS[tier] ?? null, missing: tier === 3 ? clips.length === 0 : tier === 2 ? media.length === 0 : false };
}

// The run's claims as rows, every view's one reading. `proof` is run.proof ({claims from
// parsePlanClaims, md, files, accepted, asks, tier}); `run` gives its tasks. `stages`: each of
// run.tasks' stage name in plan.md's order, when the caller knows better (live agents); else
// each task's own state words (tasks.js taskStage). `finished`: the run is finished or put away. A row:
//   id, name (the claim's words), ac, tasks, tier (its bar, barOf), kind (plan.md's, or null)
//   result, why, shots, tests, clips, files (shots and clips that exist, for the thumbnails)
//   captions  {path: caption} of its shots and clips; docs [{ref, caption}], its Doc: lines
//   needs     the evidence its kind and bar ask for, in words ("a screenshot", "tests", "a doc
//             reference", "a clip"; null when nothing names a bar); claimNeeds
//   missing   below its bar: a pass without what `needs` names
//   problem   why its section can't be judged ("2 shots, no Result: line"; proof.js sectionProblem), or null
//   outdated  {by: "plan" | "user", why, at}: retired on its plan.md line, or by the user's Outdated
//             (proof-outdated.json); it is left out of the counts and the verdict
//   accepted  the user's acceptance (proof-accepted.json, by claim id) while its result line holds
//   asked     an Ask to prove waits for this result line
//   pending   still being proved: proof.md says pending, or its tasks are under way and nothing failed
//   state     stateOf()
//   claim     true, so the shared Accept / Ask code (data.js) words it for a claim
export function claimRows(proof, run = {}, stages = null, finished = false) {
  const plan = proof?.claims ?? [];
  const md = proof?.md?.claims ?? {};
  const files = proof?.files ?? null;
  const there = (f) => {
    const m = /^(?:shared\/proof\/)?([^/]+)$/.exec(f);
    return !files || files.length >= 40 || !m || files.includes(m[1]);
  };
  const tasks = run.tasks ?? [];
  const stageAt = (i) => stages?.[i] ?? taskStage(tasks[i]?.state);
  const gatheringOf = (c) => {
    if (finished) return false;
    const idx = c.tasks.map((id) => tasks.findIndex((x) => x.id === id)).filter((i) => i >= 0);
    // A claim that names no task we know waits on the run's tasks as a whole.
    const which = idx.length ? idx : tasks.map((_, i) => i);
    return which.length === 0 || which.some((i) => gatheringStage(stageAt(i)));
  };
  return plan.map((c) => {
    const e = md[c.id] ?? emptyClaim();
    const tier = barOf(c.bar, proof?.tier?.tier ?? null);
    const shots = e.shots.filter(there), clips = e.clips.filter(there);
    const media = [...shots, ...clips].filter((f) => isImage(f) || isVideo(f));
    const docs = e.docs ?? [];
    const { needs, missing } = claimNeeds(c.kind ?? null, tier, { tests: e.tests, docs, clips: clips.filter(isVideo), media });
    const problem = sectionProblem(e);
    const k = {
      id: c.id, name: c.text, ac: c.ac, tasks: c.tasks, tier, kind: c.kind ?? null, claim: true,
      result: e.result, why: e.result ? e.why : e.unreadable ? `Result: ${e.unreadable}` : problem ?? e.why,
      unreadable: e.result ? null : e.unreadable ?? null, problem, shots, tests: e.tests, clips, files: media,
      captions: e.captions ?? {}, docs, needs, missing: e.result === "pass" && missing,
      outdated: outdatedOf(c, proof?.outdated?.[c.id]),
    };
    const line = claimResultLine(k);
    const a = proof?.accepted?.[k.id];
    const pass = isProven(k);
    k.accepted = !pass && a && a.result === line ? a : null;
    k.asked = !pass && !k.accepted && proof?.asks?.get?.(k.id) === line;
    // A section still being gathered (shots in, no Result: line yet) is pending; its problem
    // shows once its tasks are done. Only a Result: line Harbormaster can't read stops it.
    k.pending = !pass && !k.accepted && !finished && !k.unreadable && (k.result === "pending" || (gatheringOf(c) && k.result !== "fail"));
    k.state = stateOf(k);
    return k;
  });
}

// A claim's outdated mark: plan.md's (the orchestrator retired it) wins over the user's.
function outdatedOf(c, user) {
  if (c.outdated) return { by: "plan", why: c.outdated.why ?? "", at: null };
  return user ? { by: "user", why: user.why ?? "", at: user.at ?? null } : null;
}

// A row's one state: "outdated" (no longer to be proved) | "proven" | "accepted" | "pending" |
// "fail" | "below" (a pass under its bar) | "partial" | "unreadable" (its section has evidence or
// text but no Result: line Harbormaster can read, so it says why (`problem`) rather than "not
// proven") | "unproven" (nothing proves it, and nobody is proving it).
export function stateOf(k) {
  if (k.outdated) return "outdated";
  if (isProven(k)) return "proven";
  if (k.accepted) return "accepted";
  if (k.pending) return "pending";
  if (k.result === "fail") return "fail";
  if (k.missing) return "below";
  if (k.unreadable || k.problem) return "unreadable";
  return k.result === "partial" ? "partial" : "unproven";
}

// A pass at or above its bar.
export const isProven = (k) => k.result === "pass" && !k.missing;

// The result as one line, the way an acceptance or an ask records it: "pass — 4 tests
// (needs a screenshot)", "partial — the drop is not shown", "not proven yet".
export function claimResultLine(k) {
  if (!k.result) return k.unreadable ? `unreadable — ${k.unreadable}` : k.problem ? `unreadable — ${k.problem}` : "not proven yet";
  return `${k.result}${k.why ? ` — ${k.why}` : ""}${k.missing ? ` (needs ${needsOf(k)})` : ""}`;
}

// A row's needs text ("a screenshot", "tests"); rows made before kinds (tests, other callers)
// have only their tier. Undefined when nothing names a bar.
export const needsOf = (k) => k.needs ?? BAR_NEEDS[k.tier];

// A row's status word and tone, for its pill: tone "pass" | "fail" | "amber" | "muted" | "dim".
// Below its bar reads "needs a screenshot" / "needs a clip" / "needs a doc reference"; still under
// way "not proven yet".
export function claimPill(k, finished = false) {
  switch (k.state) {
    case "outdated": return { text: "outdated", tone: "dim" };
    case "proven": return { text: "proven", tone: "pass" };
    case "accepted": return { text: "accepted", tone: "muted" };
    case "pending": return { text: "not proven yet", tone: "dim" };
    case "fail": return { text: "fail", tone: "fail" };
    case "below": return { text: `needs ${needsOf(k)}`, tone: "amber" };
    case "partial": return { text: "partial", tone: "amber" };
    case "unreadable": return { text: "can't read result", tone: "amber" };
    default: return { text: finished ? "not proven" : "not proven yet", tone: "amber" };
  }
}

// Why a claim is not proven, in one line, or null: what Harbormaster can't read in its section
// ("2 shots, no Result: line"), what a pass below its bar lacks ("needs a screenshot"), else its
// result's own words, else what would prove it. Still being proved: only a `Result: pending`
// line's words. Proven, accepted and outdated rows have none (outdatedReason says why one is
// outdated). The run pane, the Crew box and the gallery all say this.
export function whyNot(k) {
  if (["proven", "accepted", "outdated"].includes(k.state)) return null;
  if (k.state === "unreadable") return k.problem ?? (k.why || null);
  if (k.state === "pending") return (k.result === "pending" && k.why) || null;
  const needs = needsOf(k) ? `needs ${needsOf(k)}` : null;
  if (k.state === "below") return needs;
  return (k.result && k.why) || needs;
}

// Whether a claim wants a look before a merge: not proven and not being proved (failed, partial,
// below its bar, a section it can't read, or nothing proves it once its tasks are done). An
// accepted or outdated one doesn't.
export const worthALook = (k) => ["fail", "partial", "below", "unreadable", "unproven"].includes(k.state);

// The outdated claims as the one dim line under the others: {count, text: "2 outdated",
// names: "C3 Level walk-up, C9 Old sort", rows}; null with none.
export function outdatedLine(rows) {
  const out = rows.filter((k) => k.state === "outdated");
  if (!out.length) return null;
  return { count: out.length, text: `${out.length} outdated`, names: out.map((k) => `${k.id} ${k.name}`).join(", "), rows: out };
}

// Why a row is outdated, in words: "outdated: replaced by C10" (its plan.md line), "outdated in
// the plan" (no reason given), "you marked it outdated 3m ago". `agoOf` turns a time in ms into "3m ago".
export function outdatedReason(k, agoOf = null) {
  const o = k.outdated;
  if (!o) return null;
  if (o.by === "plan") return o.why ? `outdated: ${o.why}` : "outdated in the plan";
  const at = o.at ? Date.parse(o.at) : NaN;
  return `you marked it outdated${agoOf && !Number.isNaN(at) ? ` ${agoOf(at)}` : ""}${o.why ? `: ${o.why}` : ""}`;
}

// A row's shots and clips with a caption, one line each: [{name (the file name), caption}].
export function captionLines(k) {
  const caps = k.captions ?? {};
  return [...(k.shots ?? []), ...(k.clips ?? [])].filter((f) => caps[f]).map((f) => ({ name: f.split("/").pop(), caption: caps[f] }));
}

// Where a claim comes from, for its unfolded row: "AC 3 · tasks t1, t3 · bar T3 · kind ui".
export const claimWhere = (k) => [k.ac && `AC ${k.ac}`, k.tasks?.length > 0 && `tasks ${k.tasks.join(", ")}`,
  k.tier !== null && k.tier !== undefined && `bar T${k.tier}`, k.kind && `kind ${k.kind}`].filter(Boolean).join(" · ");

// The user's say on a row: Accept or Ask to prove, unless it is proven or still being proved;
// Unaccept once accepted. "asked" while an ask waits. Outdated on every row not outdated (a
// revision can make a proven claim moot too), and its undo, "unoutdate", on one the user marked;
// one outdated on its plan.md line has none, as the orchestrator owns it.
export function claimActions(k) {
  if (k.state === "outdated") return k.outdated?.by === "user" ? ["unoutdate"] : [];
  if (k.state === "proven" || k.state === "pending") return ["outdate"];
  if (k.state === "accepted") return ["unaccept", "outdate"];
  return ["accept", k.asked ? "asked" : "ask", "outdate"];
}

// The Ask to prove message lives in inbox.js; re-exported so imports keep working.
export { claimProveRequest } from "./inbox.js";

// ---- clicks the files don't show yet ----

// The user's Accept, Unaccept, Outdated or its undo shows at once, before the next read of the
// run's files: `said` maps "<run key>:<claim id>" → {kind: "accept" | "unaccept" | "outdate" |
// "unoutdate", line, at}. (An Ask to prove is an inbox message: inbox.js keeps its asked state,
// and withAsked puts it on the rows.) Each entry goes once the files show it, once the claim's
// result line changed, or after `keepMs`. Changes `rows` in place (and drops spent entries from
// `said`); returns them.
const SHOWN = {
  accept: (p, id, s) => p?.accepted?.[id]?.result === s.line,
  unaccept: (p, id) => !p?.accepted?.[id],
  outdate: (p, id) => Boolean(p?.outdated?.[id]),
  unoutdate: (p, id) => !p?.outdated?.[id],
};
export function withSaid(rows, said, runKey, proof, now = Date.now(), keepMs = 15000) {
  for (const k of rows) {
    const key = `${runKey}:${k.id}`, s = said?.get(key);
    if (!s) continue;
    const shown = (SHOWN[s.kind] ?? SHOWN.unaccept)(proof, k.id, s);
    if (shown || now - s.at > keepMs || claimResultLine(k) !== s.line) { said.delete(key); continue; }
    if (s.kind === "accept") { k.accepted = { at: new Date(s.at).toISOString(), result: s.line }; k.asked = false; }
    else if (s.kind === "outdate") { if (!k.outdated) k.outdated = { by: "user", why: "", at: new Date(s.at).toISOString() }; }
    else if (s.kind === "unoutdate") { if (k.outdated?.by === "user") k.outdated = null; }
    else k.accepted = null;
    k.state = stateOf(k);
  }
  return rows;
}

// Marks the rows whose Ask to prove reads "asked…" (inbox.js asked: unread in the run's inbox, or
// clicked under 15 s ago with the result line unchanged). Changes `rows` in place; returns them.
export function withAsked(rows, run, now = Date.now()) {
  for (const k of rows) {
    if (k.asked || k.accepted || k.outdated || isProven(k) || !asked(run, "proof", k.id, k, { now })) continue;
    k.asked = true;
    k.state = stateOf(k);
  }
  return rows;
}

// ---- counting ----

// {total, proven, accepted, pending, fail, look, outdated, first}: `look` the claims worth a look,
// `first` the one the verdict names: the first failed claim, else the first worth a look, else the
// first still being proved, in plan order. Outdated claims count only as `outdated`: `total` is
// the claims still to prove.
export function claimCounts(all) {
  const rows = all.filter((k) => k.state !== "outdated");
  const n = (s) => rows.filter((k) => k.state === s).length;
  return {
    total: rows.length, outdated: all.length - rows.length, proven: n("proven"), accepted: n("accepted"), pending: n("pending"), fail: n("fail"),
    look: rows.filter(worthALook).length,
    first: rows.find((k) => k.state === "fail") ?? rows.find(worthALook) ?? rows.find((k) => k.state === "pending") ?? null,
  };
}

// Every claim proven or accepted, and no check red.
export const claimsClean = (c, checks = null) => c.total > 0 && c.proven + c.accepted === c.total && checks?.state !== "red";

// The whole-branch checks (suite, lint, build, CI) as one line under the claims, from proof.md's
// header `Checks: green — 1497 tests, build, lint, CI`: {text: "Checks ✓ 1497 tests, build, lint, CI",
// tone ("pass" | "fail" | "dim"), tip}; null when proof.md says nothing about them. Any other state
// than green or red (`Checks: pending — CI`) is dim: still running.
export function checksLine(md) {
  const c = md?.checks;
  if (!c) return null;
  const mark = c.state === "green" ? "✓" : c.state === "red" ? "✗" : c.state;
  return { text: `Checks ${mark}${c.text ? ` ${c.text}` : ""}`, tone: c.state === "green" ? "pass" : c.state === "red" ? "fail" : "dim",
    tip: `Whole-branch checks: ${c.state}${c.text ? ` — ${c.text}` : ""}` };
}

// Only whole-branch reviews measure the gap: a task review's sha sits on the task branch, which a squash never makes an ancestor.
export const finalReviews = (md) => (md?.reviewed ?? []).filter((x) => /final/i.test(x.what));

// Which final review is "the" review, for a proof.md whose lines may be in any order. data.js
// refreshReviewed measures every final sha in one git call and picks with pickFinal; the gap it
// stores names the pick, so this finds the line by that sha, from the end like pickFinal's tie
// rule (two final lines at one sha show the later one). A gap read for another set of lines
// (its key differs: a final line was just added) is stale, so it names nothing until the next
// read. Without a gap (not read yet, or git could not tell) the last in file order, as before.
export function finalReview(md, gap = null) {
  const finals = finalReviews(md);
  const sha = gap && (gap.key == null || gap.key === finals.map((x) => x.sha).join(" ")) ? gap.sha : null;
  return (sha && finals.findLast((x) => x.sha.startsWith(sha) || sha.startsWith(x.sha))) || finals[finals.length - 1];
}

// The newest final review on the branch, from `measured` ({sha → {count, anc, same} | null}, what git
// said about each): the ancestor of the branch with the fewest commits since. A sha that is no
// ancestor (a task or squashed commit) or unknown to git measures only when nothing else does, then
// by fewest commits; a tie goes to the later line, and nothing measured gives the last line.
export function pickFinal(finals, measured) {
  const rank = (x) => { const m = measured[x.sha]; return m ? [m.anc ? 0 : 1, m.count] : [2, 0]; };
  let best = null, bestRank = null;
  for (const x of finals) {
    const r = rank(x);
    if (!best || r[0] < bestRank[0] || (r[0] === bestRank[0] && r[1] <= bestRank[1])) { best = x; bestRank = r; }
  }
  return best;
}

// The branch's last review as one quiet line under the checks line, from proof.md's `Reviewed:`
// lines (the latest final, whole-branch review, else the latest one) and `gap`, how far the
// branch has moved since ({sha, count, same}, from data.js refreshReviewed; null when not read yet):
//   {text, tone ("dim" | "amber"), tip, since}
// "Reviewed · final review at 4ad8528" while the branch is still that commit (or its tree), amber
// "Reviewed at 4ad8528 · 5 commits since, not reviewed" after. A gap read for another sha is no gap.
// No Reviewed line: null, except for a finished run with claims, whose dim "not reviewed" says so;
// an old run shows nothing.
export function reviewedLine(md, gap = null, { finished = false, claims = false } = {}) {
  const all = md?.reviewed ?? [];
  const last = finalReview(md, gap);
  const tasks = all.length;
  if (!last && tasks) return { text: "not reviewed (branch)", tone: "dim", tip: `No final review recorded; ${tasks} task ${tasks === 1 ? "review" : "reviews"}`, since: 0 };
  if (!last) return finished && claims ? { text: "not reviewed", tone: "dim", tip: "proof.md has no Reviewed line", since: 0 } : null;
  const g = gap && last.sha.startsWith(gap.sha) || gap && gap.sha?.startsWith(last.sha) ? gap : null;
  const at = last.sha.slice(0, 7), tip = `Reviewed: ${at} ${last.what}${last.result ? ` — ${last.result}` : ""}`;
  if (g && g.same === null) return { text: `Reviewed at ${at}`, tone: "dim", tip: `${tip}\nCould not compare with the branch`, since: 0 };
  if (!g || g.same || !(g.count > 0)) return { text: `Reviewed · ${last.what || "review"} at ${at}`, tone: "dim", tip, since: 0 };
  return { text: `Reviewed at ${at} · ${g.count} ${g.count === 1 ? "commit" : "commits"} since, not reviewed`, tone: "amber", tip, since: g.count };
}

// The same Reviewed data as reviewedLine, as plain facts for the path-to-merge strip (mergepath.js):
// {kind: "none" | "task-only" | "current" | "behind", behind (commits since, when kind is behind), sha,
// compared (false when the branch was not compared yet or could not be)}. Behind only when the gap
// is read for that sha, says not the same and counts commits, as reviewedLine's amber.
export function reviewedState(md, gap = null) {
  const all = md?.reviewed ?? [];
  const last = finalReview(md, gap);
  if (!all.length) return { kind: "none", behind: null, sha: null, compared: false };
  if (!last) return { kind: "task-only", behind: null, sha: null, compared: false };
  const g = gap && (last.sha.startsWith(gap.sha) || gap.sha?.startsWith(last.sha)) ? gap : null;
  const compared = Boolean(g) && g.same !== null;
  if (g && g.same === false && g.count > 0) return { kind: "behind", behind: g.count, sha: last.sha, compared: true };
  return { kind: "current", behind: null, sha: last.sha, compared };
}

// The verdict on top of the Claims section, and on a run's card: "3 of 4 proven · not yet: Drag to
// reorder". {parts: [{text, tone, bold?}], text, tone ("done" | "blocked" | "dim"), tip (the tier,
// the checks, how many are still being proved)}; null without claims. A part's tone is a status
// tone ("pass" | "fail" | "amber" | "muted" | "dim", or null for plain): the count green once every
// claim is proven, the named claim red when it failed, amber when it wants a look, dim while it
// is still being proved; red checks are added, green ones live in the hover and the checks line.
export function claimsVerdict(rows, { tier = null, md = null, reviewed = null } = {}) {
  if (!rows.length) return null;
  const c = claimCounts(rows);
  const rest = c.total - c.proven - c.accepted;
  const checks = checksLine(md);
  const parts = [
    { text: `${c.proven} of ${c.total} proven`, tone: rest === 0 ? "pass" : null, bold: true },
    c.accepted > 0 && { text: `${c.accepted} accepted`, tone: "muted" },
    c.outdated > 0 && { text: `${c.outdated} outdated`, tone: "dim" },
    c.first && { text: `not yet: ${c.first.name}${rest > 1 ? ` +${rest - 1}` : ""}`, tone: c.first.state === "fail" ? "fail" : worthALook(c.first) ? "amber" : "dim" },
    checks?.tone === "fail" && { text: checks.text, tone: "fail" },
    reviewed?.tone === "amber" && { text: `${reviewed.since} ${reviewed.since === 1 ? "commit" : "commits"} not reviewed`, tone: "amber" },
  ].filter(Boolean);
  const red = c.fail > 0 || md?.checks?.state === "red";
  const tip = [tier !== null && tier !== undefined ? `Proof tier T${tier}: each claim's bar unless it asks for more` : null,
    checks?.tip, reviewed?.tip, c.pending ? `${c.pending} still being proved` : null].filter(Boolean).join("\n");
  return { parts, text: parts.map((p) => p.text).join(" · "), tone: red ? "blocked" : claimsClean(c, md?.checks) ? "done" : "dim", tip };
}

// The run pane's Claims header, folded or not: the verdict's first part ("3 of 4 proven", in its
// colour) and, when commits came after the last review (reviewedLine's `since`), how many, as a
// plain fact: neither red nor amber. `parts` are the verdict's parts, painted or not.
export const claimsHead = (parts, reviewed) => [parts[0],
  reviewed?.since > 0 && { text: `${reviewed.since} ${reviewed.since === 1 ? "commit" : "commits"} not reviewed` }].filter(Boolean);

// What stands between the claims and a merge, in words, or null when they are clean:
// "3 of 4 proven, not yet: Drag to reorder", "checks red".
export function claimsGaps(rows, md = null) {
  const c = claimCounts(rows);
  if (claimsClean(c, md?.checks)) return null;
  return [c.total && c.proven + c.accepted < c.total ? `${c.proven} of ${c.total} proven${c.first ? `, not yet: ${c.first.name}` : ""}` : null,
    md?.checks?.state === "red" ? "checks red" : null].filter(Boolean).join(", ") || null;
}

// The read signature (proofseen.js): any change to a claim's result or evidence reads as unread again.
export function claimsSig(rows) {
  return rows.map((k) => `${k.id}|${claimResultLine(k)}|${k.files.join(",")}|${k.tests.map((x) => x.name).join(",")}`).join("\n");
}

// Whether the run's proof is claims (plan.md has `## Claims`): an old run has none.
export const hasClaims = (run) => (run?.proof?.claims?.length ?? 0) > 0;

// A run's proof as the ready check and the Needs-you box judge it: {failed, clean, sig}. A run
// with claims by its claims (failed: a claim failed; clean: claimsClean; sig: claimsSig). An old
// run by its checks line alone, as its pane shows nothing else: failed when red, clean when
// green, its signature the line itself; a run with neither has nothing to read ({sig: ""}).
// `stages` and `finished` as claimRows()'s.
export function proofState(run, stages = null, finished = Boolean(run?.phase === "finished" || run?.away)) {
  if (hasClaims(run)) {
    const rows = claimRows(run.proof, run, stages, finished);
    const c = claimCounts(rows);
    return { failed: c.fail > 0, clean: claimsClean(c, run.proof.md?.checks), sig: claimsSig(rows) };
  }
  const checks = run?.proof?.md?.checks ?? null;
  return { failed: checks?.state === "red", clean: checks?.state === "green", sig: checks ? `checks|${checks.state}|${checks.text}` : "" };
}

// ---- the merge ask ----

// What the Needs-you box's merge item ("review proof → merge") shows of a run's claims (crew.js
// boxClaims keeps the worth-a-look rows of it):
//   { worthALook: [≤ 3 rows], more: n, checks: "Checks ✓ …" | null, reviewed: reviewedLine() | null, verdict: claimsVerdict() }
// (an amber `reviewed` is listed first among the worth-a-look items, by the box)
// The rows are the claims worth a look first (failed, partial, below their bar, unproven), then
// proven ones that have a thumbnail to show, in plan order within each; `more` is how many claims
// the ≤ 3 leave out ("+n more" → the run pane). Each row is claimRows()'s, with `look` true for a
// worth-a-look one. A run without claims (an old run) gets {worthALook: [], more: 0, checks, verdict: null}.
// `stages` (optional: each task's own state words otherwise) and `finished` are claimRows()'s.
export function claimsAsk(run, stages = null, finished = Boolean(run?.phase === "finished" || run?.away)) {
  const rows = claimRows(run?.proof, run, stages, finished);
  const look = rows.filter(worthALook).map((k) => ({ ...k, look: true }));
  const shown = rows.filter((k) => k.state === "proven" && k.files.some(isImage)).map((k) => ({ ...k, look: false }));
  const top = [...look, ...shown].slice(0, 3);
  const live = rows.filter((k) => k.state !== "outdated").length;
  const reviewed = reviewedLine(run?.proof?.md, run?.reviewedGap, { finished, claims: rows.length > 0 });
  return { worthALook: top, more: live - top.length, checks: checksLine(run?.proof?.md)?.text ?? null, reviewed,
    verdict: claimsVerdict(rows, { tier: run?.proof?.tier?.tier, md: run?.proof?.md, reviewed }) };
}

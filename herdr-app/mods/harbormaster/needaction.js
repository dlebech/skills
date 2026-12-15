// What a Needs-you box asks the user to do: one short line per reason a run needs them, saying
// what to do and why (with names and ages where known), and the buttons that do it. Pure, so
// the tests drive every reason; needbox.js and runpane.js draw the lines on the card, in the pane and in the
// Crew row's hover, and wires each action kind to its click.
//
// "Open the orchestrator" is never the headline: the box offers it as a small link of its own,
// since most reasons are done elsewhere (on GitHub, in the proof, with Close).

import { ageText, ciState, WAIT_LABELS } from "./attention.js";
import { andList, plural } from "./words.js";
import { taskCounts } from "./tasks.js";
import { hasComments, commentsText, defaultMode, askAllLabel, offersAll } from "./comments.js";

const numOf = (p) => (p?.number ? `#${p.number}` : null);
// "#1799 and #1372", or "the PR" / "its 2 PRs" when GitHub gave no numbers.
function prsText(prs) {
  const nums = prs.map(numOf).filter(Boolean);
  if (nums.length === prs.length && nums.length) return andList(nums);
  return prs.length > 1 ? `its ${prs.length} PRs` : "the PR";
}
const ago = (at, now) => (at ? ` ${ageText(now - at)} ago` : "");

// The most PRs a reason offers an Open button for; past it, the PR list in the pane has them.
export const MAX_OPEN = 3;

// An Open button per PR with a URL: "Open #1799", "Open the PR" without a number.
const openPrs = (prs) => prs.filter((p) => p?.url).slice(0, MAX_OPEN)
  .map((p) => ({ kind: "open", label: `Open ${numOf(p) ?? "the PR"}`, url: p.url }));

// A Merge button per PR with a URL, the main button of a proof that was read: it opens the PR on
// GitHub, where the user merges (Harbormaster never merges). `primary` stands it out.
const mergePrs = (prs) => prs.filter((p) => p?.url).slice(0, MAX_OPEN)
  .map((p) => ({ kind: "open", label: `Merge ${numOf(p) ?? "the PR"} on GitHub`, url: p.url, primary: true }));

// The one line that bears on asking for a review: the run's final AI review is behind the branch,
// or a finished run with claims has none. `ctx.reviewed` is claims.js reviewedState's facts, `ctx.claims`
// whether the run has claims. Null when the AI review is current (or no review is expected yet).
export function reviewCaveat(ctx) {
  const rv = ctx?.reviewed;
  if (rv?.kind === "behind") return rv.behind > 0 ? `AI review is ${plural(rv.behind, "commit")} behind.` : "AI review is behind the branch.";
  if ((rv?.kind === "none" || rv?.kind === "task-only") && ctx.claims && ctx.run?.phase === "finished") return "No AI review of the whole branch yet.";
  return null;
}

// The first failing check of a PR's statusCheckRollup as data.js keeps it ({name, url}), and
// where its Open button goes: the check's own page, else the PR's checks tab.
// Only an https:// URL is opened: a check's URL comes from whoever posted the check.
const checksUrl = (pr) => (/^https:\/\//i.test(pr?.failed?.url ?? "") ? pr.failed.url : null) || (pr?.url ? `${pr.url.replace(/\/+$/, "")}/checks` : null);

// The order the lines come in: what blocks a run outright first (a question or dialog, a gone
// orchestrator), then a broken build, then the PR steps, most urgent first, then a stall, then
// the cleanup of a finished run.
export const ORDER = ["question", "gone", "idle-ask", "red-ci", "changes requested", "approved — merge", "review proof → merge", "request review", "stalled", "review-pending", "finished"];

// "T2 · 5/10 proven · 1 fail" from {tier, pass, total, fail}, or null with no proof to read.
export function proofText(proof) {
  if (!proof) return null;
  const parts = [proof.tier != null ? `T${proof.tier}` : null, proof.total ? `${proof.pass ?? 0}/${proof.total} proven` : null,
    proof.fail ? `${proof.fail} fail` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

// Address comments in the box (comments.js): for each of `prs` with open review comments, Ask me
// and Handle them, the run's autonomy's default first-class (`primary`), then its Open; the
// other PRs' Open after. With several PRs each action carries `row`, the PR it is about
// ("#1799 · 15 comments"), so the box draws a row per PR. `asked`: PRs whose comments are being
// handled (attention.js nextStepAsking): each keeps its row, "asked…" in place of the buttons.
// With two or more PRs still to ask, a last row asks about all of them (Ask me about all /
// Handle all). Only for a run whose orchestrator is here to ask, not put away, with no open
// question (an Ask me's question would queue behind it): as the card's own Address row was.
function addressPrs(prs, run, asked = []) {
  const can = Boolean(run?.dir && run.localTerminal && !run.away && !run.question);
  const first = defaultMode(run?.autonomy);
  const asks = can ? prs.filter((p) => p?.url && hasComments(p.comments)) : [];
  // An asked PR: "#1799 · asked…" with its Open. Built first: it shows even when nothing else can be asked.
  const done = asked.filter((p) => p?.url).flatMap((p) => [{ kind: "asked", label: "asked…", pr: p, row: numOf(p) ?? "the PR" }, ...openPrs([p]).map((x) => ({ ...x, row: numOf(p) ?? "the PR" }))]);
  if (!asks.length) return [...done, ...openPrs(prs)];
  const several = prs.length + asked.length > 1;
  const row = (p) => (several ? { row: [numOf(p) ?? "the PR", commentsText(p.comments)].filter(Boolean).join(" · ") } : {});
  const open = (p) => openPrs([p]).map((x) => ({ ...x, ...row(p) }));
  const rest = prs.filter((p) => p?.url && !asks.includes(p)).slice(0, Math.max(0, MAX_OPEN - asks.length));
  const all = offersAll(asks) ? ["ask", "handle"].map((mode) => ({ kind: "address-all", label: askAllLabel(mode), mode, prs: asks, primary: mode === first, row: `All ${asks.length}` })) : [];
  return [
    ...done,
    ...asks.flatMap((p) => [
      ...["ask", "handle"].map((mode) => ({ kind: "address", label: mode === "ask" ? "Ask me" : "Handle them", mode, pr: p, primary: mode === first && !all.length, ...row(p) })),
      ...open(p),
    ]),
    ...rest.flatMap(open),
    ...all,
  ];
}

// The reports about a whole run among shared/'s file names (or paths), the final one first:
// report.md, final-report.md, review*.md (a review run's) and the like. A task's own report
// (t3-report.md, t11-review-1.md) is never one: a run leaves one per task, and the orchestrator
// gives its final report in its terminal. Nor is a template or a brief (review-template.md, the
// instructions an orchestrator gives its reviewers): they only look like reports by name.
const TASK_FILE = /^t\d+[-_.]/i;
const NOT_A_REPORT = /template|brief/i;
export function runReports(paths) {
  const base = (p) => p.split("/").pop();
  return (paths ?? []).filter((p) => { const b = base(p); return /\.md$/i.test(b) && !TASK_FILE.test(b) && !NOT_A_REPORT.test(b) && (/report/i.test(b) || /^review/i.test(b)); })
    .sort((x, y) => Number(/final/i.test(base(y))) - Number(/final/i.test(base(x))));
}

// The box of a run that is ready to merge: {key, ready, headline, detail, line, actions}. The
// headline and detail read as done and good ("Ready to merge" / "All 6 tasks done · proof 6/6
// pass · checks green"); `line` is the same in one line, for the Crew hover. Then one Merge
// button per PR (primary), Proof (plain) and Ask for changes (plain).
function readyItem(a, ctx, prs) {
  const { run, proof } = ctx;
  const tasks = taskCounts(run ?? {});
  const checks = ciState(ctx.prs ?? []).state === "green" ? "checks green" : "no checks";
  const detail = [tasks.planned > 0 ? `All ${plural(tasks.done, "task")} done` : null,
    proof ? `proof ${proof.pass ?? 0}/${proof.total} proven${proof.accepted ? ` · ${proof.accepted} accepted` : ""}` : null, checks].filter(Boolean).join(" · ");
  return { key: "review proof → merge", ready: true, headline: "Ready to merge", detail,
    line: `Ready to merge ${prsText(prs)}: ${detail}`,
    actions: [...mergePrs(prs), { kind: "proof", label: "Proof", primary: false }, { kind: "changes", label: "Ask for changes", primary: false }] };
}

// One reason's {key, line, tip, actions}. Action kinds (needbox.js clicks them):
//   open {url}          opens a PR or check on GitHub
//   address {pr, mode}  Address comments on a PR: Ask me ("ask") or Handle them ("handle")
//   address-all {prs, mode}  the same for every PR in `prs` at once (Ask me about all, Handle all)
//   asked {pr}          a PR whose comments were asked about: "asked…", no buttons
//   proof               unfolds the run's proof (and marks it read, proofseen.js)
//   request-review {pr} Request review: opens the picker of earlier reviewers for the PR (reviewers.js)
//   rereview {reviewed} Re-review first: asks the orchestrator to run the final review again (inbox.js)
//   changes             Ask for changes on a ready run: opens a field, its text goes to the inbox (inbox.js)
//   wait-on             Waiting on someone…: opens a field, its text marks the run as waiting on them
//                       (tracking.js harbormaster.waitingOn; nothing goes to the inbox)
//   ask-ci {pr, check}  asks the orchestrator to see to the red CI (an inbox message)
//   ask-blocking        a stalled run's Ask what's blocking
//   report {path}       opens the run's report
//   close               the run's Close, with its confirm
//   resume              the run's Resume, with its confirm
//   discard             the run's Discard, with its confirm (a run that never got going)
//   focus {address}     shows an agent's terminal (a dialog waits in it)
// An item may carry `caveat`, one amber line under its own. An action may carry `quiet` (drawn as a text link, not a button), `primary` (it stands out, else only the box's first does) and `row` (the
// PR it is about, when the box draws a row of buttons per PR).
function reasonItem(r, a, ctx) {
  const { run, now, proof, reports = [], blocked = null } = ctx;
  // A reason of one of the run's other PRs (attention.js otherSteps) carries its own step.
  const next = r.step ?? a.next;
  const same = next?.prs ?? [];
  switch (r.key) {
    case "question": {
      // A question.md has its own box (needbox.js needBox); this is a dialog or a plan that waits.
      if (r.text === "blocked on a dialog") {
        const who = blocked?.name ?? "The orchestrator";
        return { line: `${who} is waiting on a prompt`, tip: "A dialog or permission prompt waits in its terminal; answer it there",
          actions: blocked?.address || run?.terminal ? [{ kind: "focus", label: `Open ${blocked?.name ?? "the orchestrator"}`, address: blocked?.address ?? run.terminal }] : [] };
      }
      return { line: `Waiting for you: ${r.text}`, tip: "Its plan's status waits on you without a question.md; its orchestrator says what it needs",
        actions: run?.terminal ? [{ kind: "focus", label: "Open the orchestrator", address: run.terminal }] : [] };
    }
    case "gone":
      if (run?.unstarted) return { line: "Its orchestrator stopped before it wrote the spec, so there is nothing to resume: discard the run and start it again from New run", actions: [{ kind: "discard", label: "Discard" }] };
      return { line: "Its orchestrator is gone: resume it to carry on, or park or close the run", actions: [{ kind: "resume", label: "Resume" }] };
    case "idle-ask": {
      // The orchestrator ended its turn without question.md or a waiting status: what it waits on
      // is in its own tab (attention.js idleAsking).
      return { line: `Its orchestrator stopped${ago(r.since, now)} without asking through Harbormaster: read its tab and answer there`,
        tip: "It reports idle in a running run with no question.md: it most likely asked in its own terminal",
        actions: run?.terminal ? [{ kind: "focus", label: "Open the orchestrator", address: run.terminal }] : [] };
    }
    case "red-ci": {
      const red = ciState(ctx.prs ?? []);
      const pr = red.state === "red" ? red.pr : null;
      const check = pr?.failed?.name ?? null;
      const n = pr?.checks?.fail ?? 0;
      const on = numOf(pr) ? ` on ${numOf(pr)}` : "";
      const line = `CI failed${on}${check ? `: ${check}` : ""}${n > 1 ? ` (+${n - 1} more)` : ""}`;
      const url = checksUrl(pr);
      return { line, actions: [
        ...(url ? [{ kind: "open", label: "Open the failing check", url }] : []),
        { kind: "ask-ci", label: "Ask the orchestrator", pr, check },
      ] };
    }
    case "changes requested": {
      const who = [...new Set(same.flatMap((p) => p.changesBy ?? []))];
      const said = commentsText(next?.comments);
      const at = Math.max(0, ...same.map((p) => p.reviewedAt ?? 0)) || null;
      return { line: `${andList(who) || "A reviewer"} asked for changes on ${prsText(same)}${said ? ` · ${said}` : ""}${at ? ` ·${ago(at, now)}` : ""}`, actions: addressPrs(same, run, next?.asked) };
    }
    case "approved — merge": {
      const who = [...new Set(same.flatMap((p) => p.approvedBy ?? []))];
      const at = Math.max(0, ...same.map((p) => p.reviewedAt ?? 0)) || null;
      const by = who.length ? ` by ${andList(who)}` : "";
      // The comments come before the merge: address them, then merge. While the run's own plan is
      // open (a.planOpen) the reviewer's approval stands but there is nothing to merge yet.
      const plan = r.step ? Boolean(r.planOpen) : a.planOpen;
      const tasks = plan ? taskCounts(run ?? {}) : null;
      const line = hasComments(next?.comments)
        ? `Approved${by}${ago(at, now)} with ${commentsText(next.comments)} on ${prsText(same)}: address them${plan ? "" : ", then merge"}`
        : plan ? `${prsText(same)} approved${by}${ago(at, now)} · merge once the plan is done (${tasks.done}/${tasks.planned} tasks)`
        : `Merge ${prsText(same)} · approved${by}${ago(at, now)}`;
      // Nothing to address and nothing left to do: the merge itself is the button, as for a ready run.
      const merge = !hasComments(next?.comments) && !plan && !(next?.asked ?? []).length ? mergePrs(same) : [];
      return { line, actions: merge.length ? merge : addressPrs(same, run, next?.asked) };
    }
    case "review proof → merge": {
      const p = proofText(proof);
      // No "then merge" while CI is red (its own line above says so), and a draft is marked ready first.
      const red = a.reasons.some((x) => x.key === "red-ci");
      const draft = Boolean(next?.draft);
      const it = same.length > 1 ? "them" : "it";
      const merge = (what) => (red ? "" : draft ? `, then mark ${what} ready and merge` : `, then merge ${what}`);
      // A failed proof task is never merged past: name it and say to read it first.
      if (proof?.fail > 0) {
        const name = proof.failed ? `${proof.failed}${proof.fail > 1 ? ` and ${proof.fail - 1} more` : ""}` : `${proof.fail} ${proof.fail === 1 ? "task" : "tasks"}`;
        return { line: `Proof: ${name} failed — read it${red ? "" : ` before ${draft ? "marking" : "merging"} ${prsText(same)}${draft ? " ready" : ""}`}`,
          actions: [{ kind: "proof", label: "Proof" }, ...openPrs(same)] };
      }
      // Ready to merge: the proof was read and passes, the checks are green, nothing else waits on
      // you. A headline in the pass colour, the merge link as the main button (see readyItem).
      if (a.ready) return readyItem(a, ctx, same);
      const proofBtn = { kind: "proof", label: "Proof", primary: false };
      // Changes were asked and not yet picked up: the orchestrator is about to work on it, so
      // merging now would merge what the user just asked to change. Merge is there, but plain;
      // with red CI or a draft there is nothing to merge yet, only the PR to open.
      if (a.changesAsked) {
        if (red || draft) return { line: "Changes asked… its orchestrator plans them", actions: [...openPrs(same), proofBtn] };
        return { line: `Changes asked… its orchestrator plans them; merge ${prsText(same)} once they are done`,
          actions: [...mergePrs(same).map((x) => ({ ...x, primary: false })), proofBtn] };
      }
      // Read, clean and a draft (assess's markReady): marking it ready on GitHub is what is left.
      if (a.markReady) {
        return { line: `Proof read — mark ${prsText(same)} ready, then merge ${it}`, actions: [...openPrs(same).map((x) => ({ ...x, primary: true })), proofBtn] };
      }
      // The proof was read but is not clean: say what stands in the way; the merge link stays the
      // main button (a draft's: its Open, to mark it ready first), Proof a plain one, the user
      // decides (accept the row, ask to prove it, or merge).
      if (a.proofRead && (proof?.gaps || a.tasksShort) && !red) {
        const tc = taskCounts(run ?? {});
        const gaps = [a.tasksShort ? `${tc.done}/${tc.planned} tasks done` : null, proof?.gaps].filter(Boolean).join(", ");
        const todo = proof?.gaps ? "accept it or ask to prove it" : "finish or drop the rest";
        const prefix = `Proof read · ${gaps} — ${todo}`;
        if (draft) return { line: `${prefix}, then mark ${prsText(same)} ready and merge`, actions: [...openPrs(same).map((x) => ({ ...x, primary: true })), proofBtn] };
        return { line: `${prefix} before merging ${prsText(same)}`, actions: [...mergePrs(same), proofBtn] };
      }
      // Anything else (red CI, another reason beside it): a read proof still says it was read, so
      // the Proof click always changes the box; Proof is then a plain button.
      if (a.proofRead && p) return { line: `Proof read (${p})${merge(prsText(same))}`, actions: [...openPrs(same), proofBtn] };
      return { line: p ? `Read the proof (${p})${merge(prsText(same))}` : `Review ${prsText(same)}${merge(it)}`,
        actions: [...(p ? [{ kind: "proof", label: "Proof" }] : []), ...openPrs(same)] };
    }
    case "request review": {
      // One action: ask a peer to review, from inside Herdr (needbox.js picks the person). The PR link
      // is a quiet text link after it; the AI-review caveat that bears on the ask comes with its button.
      const prs = same.filter((p) => p?.url).slice(0, MAX_OPEN);
      const several = same.length > 1;
      const caveat = reviewCaveat(ctx);
      const actions = prs.flatMap((p, i) => {
        const row = several ? { row: numOf(p) ?? "the PR" } : {};
        return [
          { kind: "request-review", label: "Request review", pr: p, primary: true, ...row },
          ...(caveat && i === 0 ? [{ kind: "rereview", label: "Re-review first", primary: false, reviewed: ctx.reviewed, pr: p, ...row }] : []),
          ...openPrs([p]).map((x) => ({ ...x, quiet: true, ...row })),
        ];
      });
      return { line: `Ask a peer to review ${prsText(same)}`, caveat, actions };
    }
    case "stalled":
      return { line: `${r.text[0].toUpperCase()}${r.text.slice(1)}${a.step?.text ? ` at ${a.step.text}` : ""}: ask what's blocking it`, actions: [{ kind: "ask-blocking", label: "Ask what's blocking" }] };
    case "review-pending":
      return { line: "Your review is still pending: submit it on GitHub", actions: openPrs(r.pr ? [r.pr] : []).map((x) => ({ ...x, primary: true })) };
    case "finished": {
      // Only a report about the whole run; without one the orchestrator gave its final report
      // in its terminal.
      const path = runReports(reports)[0] ?? null;
      if (path) return { line: "Finished: read its report, then close the run", actions: [{ kind: "report", label: "Report", path }, { kind: "close", label: "Close" }] };
      return { line: "Finished: read its final report in the orchestrator, then close the run",
        actions: [...(run?.terminal ? [{ kind: "focus", label: "Open the orchestrator", address: run.terminal }] : []), { kind: "close", label: "Close" }] };
    }
    default:
      return { line: r.text, actions: [] };
  }
}

// What a Needs-you run asks of the user: [{key, line, tip?, actions}], most urgent first, one per
// reason (attention.js assess's `reasons`); [] for a run not in Needs you. `a` is its assess
// result. `ctx`:
//   run      the run (data.js), for its orchestrator's terminal
//   prs      its PR summaries as read (data.js prSummary), for which PR's CI is red
//   now
//   proof    {tier, pass, total, fail, failed} of its proof, or null; `failed` names its first
//            failing task ("t2 polish"); `accepted` (rows the user accepted) and `gaps` (what stands
//            between a clean proof and a merge, proof.js proofGaps) for a proof that was read
//   reports  its report files in shared/, paths to open (runReports picks the run's own)
//   blocked  {name, address} of the agent a dialog waits in, when known
export function needActions(a, ctx = {}) {
  if (a?.group !== "needs") return [];
  const now = ctx.now ?? Date.now();
  const rank = (k) => { const i = ORDER.indexOf(k); return i < 0 ? ORDER.length : i; };
  return [...a.reasons].sort((x, y) => rank(x.key) - rank(y.key))
    .map((r) => withWaitOn(r, a, { key: r.key, tip: null, ...reasonItem(r, a, { ...ctx, now }) }));
}

// "Waiting on someone…", a plain button after the others, on a PR step the user may hand to someone
// outside GitHub (attention.js WAIT_LABELS). Only when it is all the run needs the user for: with
// anything else beside it the mark would not hold (attention.js assess) and would go at once.
const WAIT_ACTION = { kind: "wait-on", label: "Waiting on someone…", primary: false };
const withWaitOn = (r, a, item) => (WAIT_LABELS.has(r.key) && a.reasons.length === 1 ? { ...item, actions: [...item.actions, WAIT_ACTION] } : item);

// Whether a run's card and pane draw their own Address comments rows (needbox.js
// commentsAction): only while the run is in Needs you (`need`) and its box's items do not carry
// them. Outside Needs you its orchestrator is working, often on the comments it was just asked
// about, and Ask me / Handle them again would invite a second, duplicate ask.
export const ownAddressRows = (need, items) => !!need && !(items ?? []).some((it) => it.actions.some((x) => x.kind === "address"));

// The reasons whose box shows the review flow control ("review: peer · change"): where the self
// or peer choice changes what the box asks. Only the first item decides.
export const FLOW_REASONS = ["request review", "review from", "review proof → merge", "approved — merge", "changes requested"];
export const showsFlow = (items) => FLOW_REASONS.includes(items?.[0]?.key);

// The request-review action whose picker is open (`view.requesting` names this run and its PR) among
// the box's `items`, or null. A picker that no drawn item matches any more (the run moved on) is
// dropped, unless a request is under way, so it never comes back on its own.
export function requestingFor(view, r, items) {
  const req = view?.requesting;
  if (!req || req.key !== r.key) return null;
  const x = (items ?? []).flatMap((it) => it.actions).find((a) => a.kind === "request-review" && a.pr?.url === req.pr) ?? null;
  if (!x && !req.busy) view.requesting = null;
  return x;
}

// The line a Crew row's hover ends with: "Do: Merge #42 · approved by anna 1h ago", or null.
export const doLine = (items) => (items?.length ? `Do: ${items[0].line}` : null);

// Whether a need item's button stands out. Without a question the first item's first button does,
// unless the action says which (`primary`). While a question is open its options are the primary
// action and every other reason's buttons are plain, so none reads as an answer to it.
export const isPrimary = (x, i, j, underQuestion = false) => !underQuestion && (x.primary ?? (i === 0 && j === 0));

// What the Details fold holds, as the words it is labelled with, or [] when nothing is behind it:
// each section the question has ("question" for the untitled text and the Question section) and,
// when an option says more than its button's label, "what each option does". `options`: the
// question's options ({label, text}).
export function detailsParts(sections, options = []) {
  const named = (sections ?? []).map((x) => (x.label || "question").toLowerCase());
  const more = (options ?? []).some((o) => o.text && o.text !== o.label);
  return [...new Set([...named, ...(more ? ["what each option does"] : [])])];
}

// The fold's label, "Details: question, evidence, risk", or null when there is nothing to fold.
export function detailsLabel(sections, options = []) {
  const parts = detailsParts(sections, options);
  return parts.length ? `Details: ${parts.join(", ")}` : null;
}

// The one button the sidebar's box shows for its items: {i, j}, the item and action it is. The
// items come most urgent first, so the first item with a button: its action that says it is
// primary (Merge over Proof, the autonomy's Ask me or Handle them), else its first. An "asked…"
// note is no button. Null when no item has one.
export function primaryOf(items) {
  const can = (x) => x.kind !== "asked";
  const i = (items ?? []).findIndex((it) => it.actions.some(can));
  if (i < 0) return null;
  const acts = items[i].actions;
  const j = acts.findIndex((x) => can(x) && x.primary === true);
  return { i, j: j >= 0 ? j : acts.findIndex(can) };
}

// Whether the box's items ask for a merge: an approved PR ("approved — merge"), a proof to read
// before the merge ("review proof → merge") or a run that is ready to merge. Its unfolded box then shows the run's claims worth a look (claims.js claimsAsk).
export const isMergeAsk = (items) => (items ?? []).some((it) => it.key === "approved — merge" || it.key === "review proof → merge" || it.ready === true);

// Claim kinds, outdated claims, captions, Doc: lines and sections Harbormaster cannot judge.
// Run: node --import ./loader.mjs --test claims-kinds.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProofMd, parseFiles, parseOutdated, parseMedia } from "../../herdr-app/mods/harbormaster/proof.js";
import { claimProveRequest } from "../../herdr-app/mods/harbormaster/inbox.js";
import { parsePlanClaims, claimRows, claimCounts, claimsVerdict, claimsGaps, claimsAsk, proofState, claimPill,
  claimActions, claimResultLine, worthALook, withSaid, whyNot } from "../../herdr-app/mods/harbormaster/claims.js";

const proof = (plan, md, { tier = 2, outdated = {}, accepted = {} } = {}) => ({
  claims: parsePlanClaims(`## Claims\n${plan}`), md: parseProofMd(md), files: null, tier: { tier }, accepted, outdated,
});
const rowsOf = (p) => claimRows(p, {}, null, true);

test("plan.md: kind and outdated parts, any case, the AC optional; a tag must be a whole part", () => {
  const c = parsePlanClaims(`## Claims
- C1 Drag to reorder — AC 3 — kind ui
- C2 Sort is stable — Kind: LOGIC — tasks t2
- C3 Docs say how — kind docs — outdated
- C4 Old idea — outdated: replaced by C5 — bar T3
- C5 Outdated rows fold — kind flow
- C6 Save — kind magic — outdatedness
`);
  assert.deepEqual(c.map((x) => x.kind), ["ui", "logic", "docs", null, "flow", null]);
  assert.deepEqual(c.map((x) => x.outdated), [null, null, { why: "" }, { why: "replaced by C5" }, null, null]);
  assert.deepEqual([c[1].ac, c[1].tasks, c[3].bar], [null, ["t2"], 3]);
  assert.equal(c[4].text, "Outdated rows fold", "a claim's own words are never a part");
  assert.equal(c[5].text, "Save — kind magic — outdatedness", "anything else stays the claim's words");
  const [lead] = parsePlanClaims("## Claims\n- C1 AC 3 — Drag a card — kind ui\n- C2 tasks t1 — bar T3 — Sort\n");
  assert.deepEqual([lead.ac, lead.text, lead.kind], ["3", "Drag a card", "ui"], "a tag first is still a tag, as before kinds");
  const [, lead2] = parsePlanClaims("## Claims\n- C1 x\n- C2 tasks t1 — bar T3 — Sort\n");
  assert.deepEqual([lead2.tasks, lead2.bar, lead2.text], [["t1"], 3, "Sort"]);
});

test("Shot:/Clip: captions, one per line, and the old comma lists with a (note) as the caption", () => {
  const e = parseProofMd(`## C1 x
Result: pass — shown
Shot: shared/proof/c1-a.png — the run pane, two claims
- Shots: b.png, c.png (after the drop, sorted)
Clip: shared/proof/c1.mp4 – the drag
Shot: d.png
`).claims.C1;
  assert.deepEqual(e.shots, ["shared/proof/c1-a.png", "b.png", "c.png", "d.png"]);
  assert.deepEqual(e.clips, ["shared/proof/c1.mp4"]);
  assert.deepEqual(e.captions, { "shared/proof/c1-a.png": "the run pane, two claims", "c.png": "after the drop, sorted", "shared/proof/c1.mp4": "the drag" });
  assert.deepEqual(parseFiles("a.png (one, two), b.png"), ["a.png", "b.png"], "parseFiles still gives paths");
});

test("a caption after a note, after a comma list, or after a dash with no spaces is kept", () => {
  assert.deepEqual(parseMedia("a.png (the pane) — after the drop"), [{ path: "a.png", caption: "the pane; after the drop" }]);
  assert.deepEqual(parseMedia("a.png, b.png — both panes"), [{ path: "a.png", caption: "both panes" }, { path: "b.png", caption: "both panes" }]);
  assert.deepEqual(parseMedia("a.png—x"), [{ path: "a.png", caption: "x" }]);
  assert.deepEqual(parseMedia("c1.png — the run pane — two claims"), [{ path: "c1.png", caption: "the run pane — two claims" }]);
  assert.deepEqual(parseMedia("a.png (before - after), b-c.png"), [{ path: "a.png", caption: "before - after" }, { path: "b-c.png", caption: "" }],
    "a dash inside a note or a file name is not a caption");
  assert.deepEqual(parseMedia("see below - later"), [], "no media file before the dash: nothing, as before");
});

test("Doc: and Docs: lines are references with captions; they need not be files in shared/proof", () => {
  const e = parseProofMd(`## C6 Docs
Result: pass — documented
Doc: skills/x/SKILL.md — the new section
Docs: \`git diff a1b2c3..d4e5f6 -- docs/\` — what changed
Doc: GLOSSARY.md
Doc: docs/a.md - the steps
`).claims.C6;
  assert.deepEqual(e.docs, [
    { ref: "skills/x/SKILL.md", caption: "the new section" },
    { ref: "git diff a1b2c3..d4e5f6 -- docs/", caption: "what changed" },
    { ref: "GLOSSARY.md", caption: "" },
    { ref: "docs/a.md", caption: "the steps" },
  ]);
  const p = { ...proof("- C6 Docs — kind docs", "## C6 Docs\nResult: pass — documented\nDoc: skills/x/SKILL.md — the new section\n"), files: ["other.png"] };
  assert.equal(rowsOf(p)[0].state, "proven");
});

test("a freehand section: result only in the heading, two shots with a note, no Result: line → unreadable, saying why", () => {
  const md = `## C7 The gallery opens — proven
- Shots: shared/proof/c7-a.png, shared/proof/c7-b.png (the overlay)
The gallery opens from the header.
`;
  const [k] = rowsOf(proof("- C7 The gallery opens — AC 6", md));
  assert.equal(k.state, "unreadable");
  assert.equal(k.problem, "2 shots, no Result: line (result only in the heading)");
  assert.equal(k.why, k.problem);
  assert.equal(claimPill(k).text, "can't read result");
  assert.equal(worthALook(k), true);
  assert.deepEqual(claimActions(k), ["accept", "ask", "outdate"]);
  assert.equal(claimResultLine(k), "unreadable — 2 shots, no Result: line (result only in the heading)");
  assert.equal(k.captions["shared/proof/c7-b.png"], "the overlay");
});

test("a section still being gathered is pending: shots and no Result: line while its task is in implement", () => {
  const md = "## C1 Drag\nShot: shared/proof/a.png — mid-drag\n## C2 Sort\nResult: proved-ish — mostly\n";
  const plan = "- C1 Drag — tasks t1\n- C2 Sort — tasks t1";
  const live = claimRows(proof(plan, md), { tasks: [{ id: "t1" }] }, ["implement"]);
  assert.equal(live[0].state, "pending");
  assert.equal(claimPill(live[0]).text, "not proven yet");
  assert.equal(worthALook(live[0]), false);
  assert.equal(whyNot(live[0]), null, "nothing to say yet");
  assert.equal(live[1].state, "unreadable", "a Result: word it doesn't know is wrong now, not later");
  // Once its task is done (or the run finished), what is missing shows.
  const done = claimRows(proof(plan, md), { tasks: [{ id: "t1" }] }, ["done"]);
  assert.deepEqual([done[0].state, done[0].problem], ["unreadable", "1 shot, no Result: line"]);
  assert.equal(rowsOf(proof(plan, md))[0].state, "unreadable");
});

test("rules, subheadings and Ran: lines are not text; a heading word pending is pending", () => {
  const rows = rowsOf(proof("- C1 a\n- C2 b\n- C3 c\n- C4 d", `## C1 a
### Notes

---
Ran: abc1234 npm test — pass
***
## C2 b — pending
## C3 c — proven
## C4 d — pending
Result: pass — done
`, { tier: 1 }));
  assert.deepEqual(rows.map((k) => k.problem), [null, null, "result only in the heading, no Result: line", null]);
  assert.deepEqual(rows.map((k) => k.state), ["unproven", "unproven", "unreadable", "proven"]);
  assert.equal(rows[1].result, "pending", "a heading pending reads as Result: pending");
  const live = claimRows(proof("- C2 b — tasks t1", "## C2 b — pending\n"), { tasks: [{ id: "t1" }] }, ["done"]);
  assert.equal(live[0].state, "pending", "pending while the run is not finished, even with its tasks done");
});

test("whyNot: one reason for the run pane, the Crew box and the gallery", () => {
  const rows = rowsOf(proof("- C1 a — kind ui\n- C2 b — kind ui\n- C3 c — kind ui\n- C4 d — kind logic\n- C5 e\n- C6 f — outdated: gone", `## C1 a
Shot: a.png
## C2 b
Result: fail — the drop is lost
## C3 c
Result: pass — 4 tests
## C4 d
Result: pass — tests
Test: sort — pass
`));
  assert.deepEqual(rows.map((k) => k.state), ["unreadable", "fail", "below", "proven", "unproven", "outdated"]);
  assert.deepEqual(rows.map(whyNot), ["1 shot, no Result: line", "the drop is lost", "needs a screenshot", null, "needs a screenshot", null]);
  assert.equal(whyNot({ state: "accepted", why: "undo works once" }), null);
});

test("the Ask to prove agrees with its needs, singular or plural", () => {
  const ask = (plan, md, tier) => claimProveRequest(rowsOf(proof(plan, md, { tier }))[0]).split("\n")[1];
  assert.match(ask("- C1 a — kind logic", "## C1 a\nResult: fail — no\n", 2), /with tests that show it,/);
  assert.match(ask("- C1 a — kind ui", "## C1 a\nResult: fail — no\n", 2), /with a screenshot that shows it,/);
  assert.match(claimProveRequest({ id: "C1", name: "a", tier: null, result: "fail", why: "" }), /with evidence that shows it,/);
});

test("other unreadable shapes: evidence without a heading result, plain text, a Result: word it doesn't know; an empty section is as before", () => {
  const rows = rowsOf(proof("- C1 a\n- C2 b\n- C3 c\n- C4 d", `## C1 a
Shot: a.png
Test: it works — pass
## C2 b
Some words about it.
## C3 c
Result: proved-ish — mostly
## C4 d
`));
  assert.deepEqual(rows.map((k) => k.state), ["unreadable", "unreadable", "unreadable", "unproven"]);
  assert.deepEqual(rows.map((k) => k.problem), ["1 shot, 1 test, no Result: line", "text, no Result: line",
    "Result: proved-ish — first word not pass/fail/partial/pending", null]);
  assert.equal(rows[2].why, "Result: proved-ish — mostly", "the line itself is still shown");
});

test("C6: a docs claim needs a Doc: line at any tier, whatever its bar; a logic claim never needs a screenshot", () => {
  const pass = (lines) => `## C6 Docs\nResult: pass — written\n${lines}`;
  const doc = rowsOf(proof("- C6 Docs — kind docs — bar T1", pass("Doc: run-files.md — kinds\n")))[0];
  assert.deepEqual([doc.state, doc.kind, doc.needs], ["proven", "docs", "a doc reference"]);
  const none = rowsOf(proof("- C6 Docs — kind docs — bar T3", pass("Shot: a.png\n")))[0];
  assert.equal(none.state, "below");
  assert.equal(claimPill(none).text, "needs a doc reference");
  assert.equal(claimResultLine(none), "pass — written (needs a doc reference)");
  assert.match(claimProveRequest(none), /^prove C6 to T3: pass — written \(needs a doc reference\)\n.*with a doc reference that shows it/);
  for (const tier of [0, 1, 2, 3]) assert.equal(rowsOf(proof("- C6 Docs — kind docs", pass(""), { tier }))[0].state, "below", `T${tier}`);

  const logic = (tier, lines) => rowsOf(proof("- C2 Sorts — kind logic", `## C2 Sorts\nResult: pass — sorted\n${lines}`, { tier }))[0];
  assert.equal(logic(3, "Test: sorts stably — pass\n").state, "proven", "no screenshot or clip at T3");
  assert.equal(logic(2, "Shot: a.png\n").state, "below");
  assert.equal(claimPill(logic(2, "")).text, "needs tests");
  assert.equal(logic(0, "").state, "proven", "T0: a pass is enough");
});

test("a flow claim needs a clip at any tier; ui and no kind keep today's rules", () => {
  const row = (plan, lines, tier) => rowsOf(proof(plan, `## C1 x\nResult: pass — ok\n${lines}`, { tier }))[0];
  assert.equal(row("- C1 x — kind flow", "Shot: a.png\n", 0).state, "below");
  assert.equal(claimPill(row("- C1 x — kind flow", "", 1)).text, "needs a clip");
  assert.equal(row("- C1 x — kind flow", "Clip: a.mp4 — the drag\n", 0).state, "proven");
  for (const plan of ["- C1 x", "- C1 x — kind ui"]) {
    assert.equal(row(plan, "", 1).state, "proven");
    assert.equal(claimPill(row(plan, "Test: t — pass\n", 2)).text, "needs a screenshot");
    assert.equal(row(plan, "Shot: a.png\n", 2).state, "proven");
    assert.equal(claimPill(row(plan, "Shot: a.png\n", 3)).text, "needs a clip");
    assert.equal(row(plan, "", 1).needs, "tests");
  }
  assert.equal(claimPill(row("- C1 x — kind ui — bar T2", "", 1)).text, "needs a screenshot", "bar still raises a ui claim");
});

test("outdated rows, by plan.md or the user's file, leave the counts, the verdict and the merge ask", () => {
  const md = "## C1 a\nResult: pass — ok\n## C2 b\nResult: fail — broken\n## C3 c\n";
  const p = proof("- C1 a\n- C2 b — outdated: replaced by C3\n- C3 c", md, { tier: 0, outdated: parseOutdated('{"C3": {"at": "2026-12-01T10:00:00Z"}, "C9": 3}') });
  const rows = rowsOf(p);
  assert.deepEqual(rows.map((k) => k.state), ["proven", "outdated", "outdated"]);
  assert.deepEqual(rows[1].outdated, { by: "plan", why: "replaced by C3", at: null });
  assert.deepEqual(rows[2].outdated, { by: "user", why: "", at: "2026-12-01T10:00:00Z" });
  assert.deepEqual(rows.map(claimActions), [["outdate"], [], ["unoutdate"]]);
  assert.equal(rows.some(worthALook), false);
  assert.deepEqual(claimPill(rows[1]), { text: "outdated", tone: "dim" });
  const c = claimCounts(rows);
  assert.deepEqual([c.total, c.proven, c.fail, c.outdated, c.first], [1, 1, 0, 1 + 1, null]);
  assert.equal(claimsVerdict(rows).text, "1 of 1 proven · 2 outdated");
  assert.equal(claimsVerdict(rows).tone, "done");
  assert.equal(claimsGaps(rows), null);
  const run = { proof: p, tasks: [], phase: "finished" };
  assert.deepEqual(proofState(run).failed, false);
  assert.equal(proofState(run).clean, true);
  assert.equal(claimsAsk(run).more, 1 - claimsAsk(run).worthALook.length);
  // Without the outdated marks the failed claim is back.
  assert.equal(claimsVerdict(rowsOf({ ...p, claims: parsePlanClaims("## Claims\n- C1 a\n- C2 b\n- C3 c"), outdated: {} })).tone, "blocked");
  assert.deepEqual(parseOutdated("{broken"), {});
});

test("an Outdated click and its undo show at once through said, until the file shows them", () => {
  const p = proof("- C1 a\n- C2 b", "## C1 a\nResult: partial — half\n## C2 b\nResult: partial — half\n", { outdated: { C2: { at: "x", why: "" } } });
  const said = new Map([["r:C1", { kind: "outdate", line: "partial — half", at: 1000 }], ["r:C2", { kind: "unoutdate", line: "partial — half", at: 1000 }]]);
  const rows = withSaid(rowsOf(p), said, "r", p, 2000);
  assert.deepEqual(rows.map((k) => k.state), ["outdated", "partial"]);
  assert.equal(rows[0].outdated.by, "user");
  // The next read shows both: the entries go.
  const after = { ...p, outdated: { C1: { at: "y", why: "" } } };
  assert.deepEqual(withSaid(rowsOf(after), said, "r", after, 3000).map((k) => k.state), ["outdated", "partial"]);
  assert.equal(said.size, 0);
});

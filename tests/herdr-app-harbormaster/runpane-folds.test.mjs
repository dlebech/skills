// The run pane of a finished run, as drawn (runpane.js runPane): Decisions folded to its header,
// Claims folded to one line ("Claims · 1 of 2 proven · 3 commits not reviewed · View all"), and
// a PR's merge danger only for a one-way door.
// Run: node --import ./loader.mjs --test runpane-folds.test.mjs
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetShared, setShared } from "herdr";
import { find } from "gpui-kit";
import { withRoot } from "./root.mjs";
import { loadRuns } from "../../herdr-app/mods/harbormaster/data.js";
import { runPane } from "../../herdr-app/mods/harbormaster/runpane.js";
import { claimsHead } from "../../herdr-app/mods/harbormaster/claims.js";

const t = new Proxy({}, { get: () => "#888888" });
const text = (e) => (e && typeof e === "object" && "kids" in e ? e.kids.map(text).join("") : typeof e === "string" ? e : "");
const cx = { notify() {}, stop_propagation() {} };
const ids = (e, re, out = []) => {
  if (e && typeof e === "object" && "kids" in e) { if (re.test(e.idv ?? "")) out.push(e.idv); e.kids.forEach((k) => ids(k, re, out)); }
  return out;
};

const PLAN = "Status: finished\nPrefix: fx\nProof tier: T1\n\n### t1 one — merged\n\n## Claims\n- C1 One works — tasks t1\n- C2 Two works — tasks t1\n";
const PROOF = "# Proof\nTier: T1\nChecks: green — the suite\nReviewed: abc1234 final review — clean\n\n## C1 One works\nResult: pass — 3 tests\nTest: one — pass\n\n## C2 Two works\nResult: partial — one case left\n";
const DECISIONS = "- [decided] 2026-12-07T09:00:00Z Order: drag first — it is the core\n- [decided] 2026-12-07T10:00:00Z Names: keep — fine\n- [user] 2026-12-07T11:00:00Z Scope: no export — later\n";

let root, dir, r;
before(async () => {
  root = mkdtempSync(join(tmpdir(), "hm-pane-"));
  withRoot(root);
  dir = join(root, "skills", "feat-x");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "orchestrator.json"), JSON.stringify({ branch: "feat-x", terminal: "t99", folder: "skills" }));
  writeFileSync(join(dir, "status.json"), JSON.stringify({ status: "finished", autonomy: "L1", type: "feat" }));
  writeFileSync(join(dir, "plan.md"), PLAN);
  writeFileSync(join(dir, "proof.md"), PROOF);
  writeFileSync(join(dir, "decisions.md"), DECISIONS);
  r = (await loadRuns()).runs.find((x) => x.dir === dir);
});
after(() => rmSync(root, { recursive: true, force: true }));
let view;
beforeEach(() => {
  resetShared();
  globalThis.__herdrTerminals = [];
  globalThis.__herdrAgents = [];
  view = { runs: [r], folds: new Map() };
  r.reviewedGap = null;
});
const pane = () => runPane(view, t, { dir });

test("a finished run's Decisions are folded: the header with its counts, no rows above the fold", () => {
  assert.equal(r.phase, "finished");
  const head = find(pane(), `fold-dec-${r.key}`);
  assert.match(text(head), /^Decisions·3·2 by the orchestrator, 1 from you$/);
  assert.deepEqual(ids(pane(), /^decl-/), []);
  head.click({}, cx);
  assert.equal(ids(pane(), /^decl-/).length, 3, "unfolded: every decision");
});

test("Claims folded is one line: the proven count, then View all; no rows", () => {
  const d = pane();
  assert.equal(text(find(d, `fold-pf-${r.key}`)), "Claims·1 of 2 proven·View all");
  assert.deepEqual(ids(d, /^pf-(?!gallery)/), []);
});

test("Claims folded with commits since the last review: how many, as a plain fact", () => {
  r.reviewedGap = { sha: "abc1234", same: false, count: 3 };
  assert.equal(text(find(pane(), `fold-pf-${r.key}`)), "Claims·1 of 2 proven·3 commits not reviewed·View all");
});

test("Claims unfolded: every claim, the checks and Reviewed lines and proof.md", () => {
  r.reviewedGap = { sha: "abc1234", same: false, count: 1 };
  find(pane(), `fold-pf-${r.key}`).click({}, cx);
  const d = pane();
  assert.ok(find(d, `pf-${r.key}-C1`) && find(d, `pf-${r.key}-C2`));
  assert.ok(find(d, `pf-checks-${r.key}`));
  assert.match(text(find(d, `pf-reviewed-${r.key}`)), /1 commit since, not reviewed/);
  assert.ok(find(d, `pf-md-${r.key}`));
});

test("claimsHead: the verdict's first part, and the unreviewed commits with no tone", () => {
  const parts = [{ text: "2 of 2 proven", tone: "pass" }, { text: "1 outdated", tone: "dim" }];
  assert.deepEqual(claimsHead(parts, null), [parts[0]]);
  assert.deepEqual(claimsHead(parts, { since: 0 }), [parts[0]]);
  assert.deepEqual(claimsHead(parts, { since: 1 }), [parts[0], { text: "1 commit not reviewed" }]);
});

test("a PR's merge danger shows only for a one-way door", () => {
  const pr = (n, danger) => ({ url: `https://github.com/acme/app/pull/${n}`, repo: "acme/app", number: n, title: `PR ${n}`, state: "open", danger });
  setShared("harbormaster.prs", { [r.key]: { list: [pr(1, "Two-way door — a revert undoes it"), pr(2, "One-way door — drops a column")] } });
  const d = pane();
  assert.equal(find(d, "danger-https://github.com/acme/app/pull/1"), null);
  assert.equal(text(find(d, "danger-https://github.com/acme/app/pull/2")), "Merge danger: One-way door — drops a column");
});

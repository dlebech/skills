// A run whose orchestrator was stopped before it drafted spec.md (a new run closed at once) has
// nothing to resume: it reads as unstarted, its card and Needs-you box offer Discard rather than
// Resume, and Discard deletes its run directory and closes its tab. Real run directories in a
// throwaway root; sh runs for real against it.
// Run: node --import ./loader.mjs --test unstarted.test.mjs
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetShared } from "herdr";
import { loadRuns, cachedRuns, discardRun } from "../../herdr-app/mods/harbormaster/data.js";
import { assess } from "../../herdr-app/mods/harbormaster/attention.js";
import { needActions } from "../../herdr-app/mods/harbormaster/needaction.js";

let root;

beforeEach(() => {
  resetShared(); cachedRuns().at = 0; globalThis.__herdrRun = [];
  root = mkdtempSync(join(tmpdir(), "hm-unst-")); mkdirSync(join(root, "work"));
  globalThis.__herdrExec = async (cmd, args) => {
    if (cmd !== "sh") return { code: 1, stdout: "", stderr: "not in this test" };
    const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, HERDR_ORCHESTRATION_ROOT: root } });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  };
});
afterEach(() => { delete globalThis.__herdrRun; rmSync(root, { recursive: true, force: true }); });

// A run as init-run.sh leaves it, running; with its spec once the orchestrator drafted it.
function newRun(branch, { spec = false } = {}) {
  const dir = join(root, "api", branch);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "orchestrator.json"), JSON.stringify({ branch, terminal: `t-${branch}`, tab_id: `tb-${branch}`, folder: join(root, "work"), started: new Date().toISOString() }));
  writeFileSync(join(dir, "status.json"), JSON.stringify({ status: "running", type: "fix", topic: "Lost reviews", progress: "diagnosing" }));
  writeFileSync(join(dir, "plan.md"), "Status: running\n");
  if (spec) writeFileSync(join(dir, "spec.md"), "# Spec\n");
  return dir;
}

const byBranch = (runs, b) => runs.find((r) => r.branch === b);

test("a run without spec.md reads as unstarted; one with it does not", async () => {
  newRun("early"); newRun("drafted", { spec: true });
  const { runs } = await loadRuns();
  assert.equal(byBranch(runs, "early").unstarted, true);
  assert.equal(byBranch(runs, "drafted").unstarted, false);
});

test("its orchestrator gone, the Needs-you box offers Discard, not Resume", async () => {
  newRun("early"); newRun("drafted", { spec: true });
  const { runs } = await loadRuns();
  const box = (r) => needActions(assess(r, { orch: "gone", working: false, pr: { list: [], readable: true, why: null }, now: Date.now() }), { run: r, prs: [], now: Date.now() })[0];
  const early = box(byBranch(runs, "early"));
  assert.equal(early.key, "gone");
  assert.match(early.line, /nothing to resume/);
  assert.deepEqual(early.actions.map((a) => a.kind), ["discard"]);
  assert.deepEqual(box(byBranch(runs, "drafted")).actions.map((a) => a.kind), ["resume"]);
});

test("Discard deletes the run directory and closes its tab", async () => {
  const dir = newRun("early");
  const { runs } = await loadRuns();
  await discardRun(byBranch(runs, "early"));
  assert.equal(existsSync(dir), false);
  assert.deepEqual(globalThis.__herdrRun, [["tab.close", { id: "tb-early", confirmed: true }]]);
});

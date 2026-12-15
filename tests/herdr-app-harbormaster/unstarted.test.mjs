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
import { actionsOf } from "../../herdr-app/mods/harbormaster/cardparts.js";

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
afterEach(() => { delete globalThis.__herdrRun; delete globalThis.__herdrPanes; delete globalThis.__herdrTerminals; rmSync(root, { recursive: true, force: true }); });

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

test("the card offers Discard once gone, Delete once closed, and the usual buttons for a run with its spec", async () => {
  newRun("early"); newRun("drafted", { spec: true });
  const { runs } = await loadRuns();
  const early = byBranch(runs, "early"), drafted = byBranch(runs, "drafted");
  assert.deepEqual(actionsOf(early, "gone", false), ["discard"]);
  assert.deepEqual(actionsOf({ ...early, away: { how: "parked" } }, "gone", false), ["discard"]);
  assert.deepEqual(actionsOf(early, "gone", true), ["delete"]);
  // Still starting: it may yet write its spec.
  assert.deepEqual(actionsOf(early, "working", false), ["park", "close"]);
  assert.deepEqual(actionsOf(drafted, "gone", false), ["resume", "park", "close"]);
});

test("Discard deletes the run directory and closes the tab that still shows its orchestrator", async () => {
  const dir = newRun("early");
  globalThis.__herdrPanes = [{ terminal: "t-early", tab: "tab-7" }];
  const { runs } = await loadRuns();
  await discardRun(byBranch(runs, "early"));
  assert.equal(existsSync(dir), false);
  assert.deepEqual(globalThis.__herdrRun, [["tab.close", { id: "tab-7", confirmed: true }]]);
});

test("with no pane showing its orchestrator, Discard closes no tab: orchestrator.json's tab may hold other panes", async () => {
  const dir = newRun("early");
  const { runs } = await loadRuns();
  await discardRun(byBranch(runs, "early"));
  assert.equal(existsSync(dir), false);
  assert.deepEqual(globalThis.__herdrRun, []);
});

test("Discard refuses once its orchestrator is back, as after revive.js resumed it while the confirm was open", async () => {
  const dir = newRun("early");
  globalThis.__herdrPanes = [{ terminal: "t-early", tab: "tab-7" }];
  const { runs } = await loadRuns();
  globalThis.__herdrTerminals = [{ address: "t-early", state: "live", status: "working" }];
  await assert.rejects(discardRun(byBranch(runs, "early")), /no longer a run to discard/);
  assert.equal(existsSync(dir), true);
  assert.deepEqual(globalThis.__herdrRun, []);
});

test("Discard refuses once spec.md is there, though the run was read without it", async () => {
  const dir = newRun("early");
  const { runs } = await loadRuns();
  writeFileSync(join(dir, "spec.md"), "# Spec\n");
  await assert.rejects(discardRun(byBranch(runs, "early")), /written the spec since/);
  assert.equal(existsSync(dir), true);
});

test("Discard goes ahead while the user has the run's branch checked out: it made no worktree", async () => {
  const dir = newRun("early");
  const git = (...a) => assert.equal(spawnSync("git", ["-C", join(root, "work"), ...a], { encoding: "utf8" }).status, 0, a.join(" "));
  git("init", "-q", "-b", "early");
  git("-c", "user.name=kim", "-c", "user.email=kim@example.com", "commit", "-q", "--allow-empty", "-m", "x");
  const { runs } = await loadRuns();
  await discardRun(byBranch(runs, "early"));
  assert.equal(existsSync(dir), false);
});

// The New run dialog's Start: a click (or Enter) either starts the run or says why not, never nothing.
// A click's cx is valid only during the click: the stub makes it throw once the click has returned,
// as Herdr's does ("stale context"), so Start's awaits must not use it.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { initNewRun, newRunView, installedAgents } from "../../herdr-app/mods/harbormaster/newrun.js";
import { find } from "./gpui-stub.mjs";
import { parsePrefs } from "../../herdr-app/mods/harbormaster/startrun.js";

const parsePrefsFor = (folders) => parsePrefs(JSON.stringify({ folders }));

const T = new Proxy({}, { get: () => "#000000" }); // any theme colour

// A cx for one call: it goes stale when the test says the call returned. Spawned work gets its own.
function callCx() {
  const cx = {
    stale: false, notified: 0, tasks: [],
    notify() { if (cx.stale) throw new Error("stale context"); cx.notified++; },
    stop_propagation() {}, bind_keys: () => 1,
    spawn(body) { const a = callCx(); const p = Promise.resolve().then(() => body(a)); cx.tasks.push({ cx: a, p }); return p; },
  };
  return cx;
}

const settle = () => new Promise((r) => setTimeout(r, 30));

// A dialog for kind Describe, with `entry` chosen as its folder and a description typed.
function dialog(entry, text = "Fix the New run button") {
  globalThis.__herdrProps = { role: "newrun", kind: "describe", overlay: "ov1" };
  const view = {};
  initNewRun(view, callCx());
  const nr = view.nr;
  nr.entries = [entry];
  nr.folder = entry; nr.shown = entry.folder; nr.where.set_value(entry.folder);
  nr.text.set_value(text);
  return view;
}

// Clicks Start as Herdr does: the handler runs with a cx that is stale once it returns.
function clickStart(view) {
  const btn = find(newRunView(view, T), "nr-start");
  assert.ok(btn?.click, "Start has a click handler");
  const cx = callCx();
  btn.click({}, cx);
  cx.stale = true;
  return cx;
}

let rejections, execs;
const onRejection = (e) => rejections.push(e);
beforeEach(() => {
  rejections = []; execs = []; globalThis.__herdrClosed = null; delete globalThis.__herdrMachines;
  process.removeListener("unhandledRejection", onRejection);
  process.on("unhandledRejection", onRejection);
  globalThis.__herdrExec = async (cmd, args, opts) => {
    execs.push([cmd, ...args]);
    execs.at(-1).on = opts?.on ?? null;
    const script = args[1] ?? "";
    if (cmd === "bash" || script.includes('exec bash "$@"')) return { code: 0, stdout: "started t9\n", stderr: "" };
    if (script.includes("HERDR_ORCHESTRATION_ROOT")) return { code: 0, stdout: "/runs", stderr: "" };
    if (script.includes("start-agent.sh")) return { code: 0, stdout: "/s/herdr-app-orchestrator/scripts/start-agent.sh", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
});

// The user's case: this repository's folder offered without a space (its space's folder is elsewhere),
// so Start first looks again for a space opened meanwhile: an await before anything is drawn.
const noSpace = { folder: "/home/u/projects/skills", name: "skills", space: null, machine: null, recent: true };

test("Start on a folder without a space starts the run and closes the dialog", async () => {
  const view = dialog(noSpace);
  clickStart(view);
  await settle();
  assert.deepEqual(rejections, []);
  assert.ok(execs.some(([cmd]) => cmd === "bash"), "start-agent.sh ran");
  assert.equal(globalThis.__herdrClosed, "ov1");
});

test("Start that cannot start says why in the dialog", async () => {
  globalThis.__herdrExec = async (cmd, args) => (cmd === "sh" && args[1].includes("start-agent.sh") ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout: "/runs", stderr: "" });
  const view = dialog(noSpace);
  const cx = clickStart(view);
  await settle();
  assert.deepEqual(rejections, []);
  assert.match(view.nr.error ?? "", /orchestrator skill is not installed/);
  assert.equal(view.nr.busy, false);
  assert.ok(cx.tasks.some((t) => t.cx.notified > 0), "the dialog was redrawn with the reason");
});

test("Start says Starting… at once, and a second click does not start a second run", async () => {
  const view = dialog(noSpace);
  clickStart(view);
  assert.equal(view.nr.busy, true);
  assert.equal(find(newRunView(view, T), "nr-start").click, null);
  await settle();
  assert.equal(execs.filter(([cmd]) => cmd === "bash").length, 1);
});

test("Start with a folder text that names no listed folder says to pick one", async () => {
  const view = dialog(noSpace);
  view.nr.where.set_value("~/projects/nope");
  clickStart(view);
  await settle();
  assert.deepEqual(rejections, []);
  assert.equal(view.nr.error, "Pick a folder from the list");
  assert.ok(!execs.some(([cmd]) => cmd === "bash"));
});

test("Ctrl+Enter in the description starts it", async () => {
  const view = dialog(noSpace);
  const cx = callCx();
  view.nr.text.handlers.submit({ secondary: true }, cx);
  cx.stale = true;
  await settle();
  assert.deepEqual(rejections, []);
  assert.equal(globalThis.__herdrClosed, "ov1");
});

// Enter and Shift+Enter in the description are a new line: one, whether or not the textarea already put it in.
test("Enter and Shift+Enter in the description add one new line and start nothing", async () => {
  for (const [ev, hostAdds] of [[{}, false], [{}, true], [{ shift: true }, false], [{ shift: true }, true]]) {
    const view = dialog(noSpace, "first");
    const nr = view.nr;
    nr.text.replace = (s) => nr.text.set_value(nr.text.value() + s); // the cursor is at the end
    nr.text.selected_range = () => ({ start: nr.text.value().length, end: nr.text.value().length });
    if (hostAdds) { nr.text.set_value("first\n"); nr.text.handlers.change({}, callCx()); }
    nr.text.handlers.submit(ev, callCx());
    await settle();
    assert.equal(nr.text.value(), "first\n", hostAdds ? "the textarea's own newline is kept, none added" : "a newline is added");
    assert.ok(!execs.some(([cmd]) => cmd === "bash"), "nothing started");
    assert.equal(globalThis.__herdrClosed, null);
  }
});

test("Start without a description asks for one", async () => {
  const view = dialog(noSpace, "  ");
  clickStart(view);
  await settle();
  assert.deepEqual(rejections, []);
  assert.equal(view.nr.error, "What should it do?");
});

// A folder with an open space skips the space lookup: its first await is the launch itself.
const withSpace = { folder: "/home/u/projects/skills", name: "skills", space: "sp-x", machine: null };

test("Start on a folder with a space that cannot start says why in the dialog", async () => {
  globalThis.__herdrExec = async (cmd, args) => (cmd === "bash" ? { code: 2, stdout: "", stderr: "hc: no core\n" }
    : { code: 0, stdout: args[1].includes("start-agent.sh") ? "/s/start-agent.sh" : "/runs", stderr: "" });
  const view = dialog(withSpace);
  const cx = clickStart(view);
  await settle();
  assert.deepEqual(rejections, []);
  assert.equal(view.nr.error, "Could not start it: hc: no core");
  assert.equal(view.nr.busy, false);
  assert.ok(cx.tasks.some((t) => t.cx.notified > 0), "the dialog was redrawn with the reason");
  assert.equal(globalThis.__herdrClosed, null);
});

test("A start that began but was not confirmed keeps the dialog open, says where to look, and offers Close", async () => {
  globalThis.__herdrExec = async (cmd, args) => (cmd === "bash" ? { code: 1, stdout: "unconfirmed t9\n", stderr: "" }
    : { code: 0, stdout: args[1].includes("start-agent.sh") ? "/s/start-agent.sh" : "/runs", stderr: "" });
  const view = dialog(withSpace);
  const cx = clickStart(view);
  await settle();
  assert.deepEqual(rejections, []);
  assert.equal(view.nr.done, true);
  assert.match(view.nr.error, /did not take the task/);
  assert.ok(cx.tasks.some((t) => t.cx.notified > 0));
  assert.equal(globalThis.__herdrClosed, null);
  assert.equal(find(newRunView(view, T), "nr-start").click, null, "no second start");
});

test("Crew's Review button opens New run prefilled; nothing starts", async () => {
  const { nextAction } = await import("../../herdr-app/mods/harbormaster/crew.js");
  const it = { kind: "review", local: { space: null, root: "/home/u/projects/skills" }, number: 52, url: "https://github.com/o/r/pull/52" };
  const btn = find(nextAction({ t: T }, it, "nx"), "nx-act");
  assert.ok(btn?.click, "Review has a click handler");
  globalThis.__herdrOpened = null;
  btn.click({}, callCx());
  await settle();
  assert.deepEqual(globalThis.__herdrOpened.props, { role: "newrun", repo: "/home/u/projects/skills", machine: null, kind: "review", input: "52", url: it.url });
  assert.deepEqual(execs.filter((e) => e[0] === "bash"), [], "no run was started");
});

test("a review started from the dialog marks its PR starting, once; a failed start clears the mark", async () => {
  const { guardReview } = await import("../../herdr-app/mods/harbormaster/newrun.js");
  const { reviewStarting } = await import("../../herdr-app/mods/harbormaster/startrun.js");
  const url = "https://github.com/o/r/pull/77";
  let release, runs = 0;
  const first = guardReview({ id: url, url, run: () => { runs++; return new Promise((r) => { release = r; }); } });
  assert.equal(reviewStarting(url), true);
  const second = await guardReview({ id: url, url, run: async () => { runs++; return { ok: true }; } });
  assert.equal(second.ok, false);
  assert.equal(runs, 1, "a second start of the same PR does not run");
  release({ ok: true });
  assert.equal((await first).ok, true);
  assert.equal(reviewStarting(url), true, "a start keeps the mark");
  // A second dialog, after the first Start returned: the mark still holds, so it does not run either.
  const again = await guardReview({ id: url, url, run: async () => { runs++; return { ok: true }; } });
  assert.equal(again.ok, false);
  assert.equal(runs, 1);
  const url2 = "https://github.com/o/r/pull/78";
  await guardReview({ id: "x", url: url2, run: async () => ({ ok: false, error: "no" }) });
  assert.equal(reviewStarting(url2), false, "a failed start clears it");
  await assert.rejects(guardReview({ id: "y", url: url2, run: async () => { throw new Error("x"); } }));
  assert.equal(reviewStarting(url2), false);
});

test("the starting mark follows the PR the dialog was opened for, not another", async () => {
  const { sameReview } = await import("../../herdr-app/mods/harbormaster/newrun.js");
  assert.equal(sameReview("review", " 52 ", "52"), true);
  assert.equal(sameReview("review", "53", "52"), false);
  assert.equal(sameReview("issue", "52", "52"), false);
  assert.equal(sameReview("review", "52", undefined), false);
});

test("withFolder adds a requested clone that no list has, and only that", async () => {
  const { withFolder } = await import("../../herdr-app/mods/harbormaster/newrun.js");
  const listed = [{ folder: "/home/u/skills", name: "skills", space: "sp-s" }];
  assert.equal(withFolder(listed, "/home/u/skills"), listed);
  assert.equal(withFolder(listed, "skills"), listed);
  assert.equal(withFolder(listed, undefined), listed);
  const out = withFolder(listed, "/home/u/clone/x");
  assert.equal(out.length, 2);
  assert.equal(out[1].folder, "/home/u/clone/x");
  assert.equal(out[1].space, null);
});

test("a review's prompt from the dialog carries only the reviewer and autonomy", async () => {
  globalThis.__herdrProps = { role: "newrun", kind: "review", input: "52", overlay: "ov1" };
  const view = {};
  initNewRun(view, callCx());
  view.nr.prefs = { profile: { implementer: "opencode/qwen3.8flash", reviewer: "opus", specialist: "opus", autonomy: "L2" }, profiles: {}, reviewProfiles: {} };
  view.nr.agent = "claude";
  view.nr.profile.set_value("");
  const { profileText, prefillProfile } = await import("../../herdr-app/mods/harbormaster/startrun.js");
  assert.equal(profileText(prefillProfile(view.nr.prefs, "review", "claude")), "reviewer=opus autonomy=L1");
});

// A machine with only Claude Code still shows the Agent row, its one chip picked, so it never vanishes.
test("Agent: one installed agent still shows the Agent row", () => {
  const view = dialog(noSpace);
  view.nr.agents = ["claude"];
  view.nr.agent = "claude";
  const chip = find(newRunView(view, T), "nr-a-claude");
  assert.ok(chip, "the lone Claude Code chip is shown");
  assert.equal(find(newRunView(view, T), "nr-a-pi"), null, "only the installed one");
  view.nr.agents = [];
  assert.equal(find(newRunView(view, T), "nr-a-claude"), null, "none found: no row");
});

// The installed agents are offered as chips; the one picked is what starts.
test("Agent: found on the login shell's PATH, offered as a row, and the pick is the --kind", async () => {
  const base = globalThis.__herdrExec;
  let installed = "claude\n";
  globalThis.__herdrExec = async (cmd, args) => (cmd === "sh" && args[1].includes("__PATH__") ? { code: 0, stdout: installed, stderr: "" } : base(cmd, args));
  const open = async () => { const v = dialog(noSpace); v.nr.agents = await installedAgents(); v.nr.agent = "claude"; return v; };
  let view = await open();
  assert.deepEqual(view.nr.agents, ["claude"]);
  assert.ok(find(newRunView(view, T), "nr-a-claude"), "one agent: still shown");
  installed = "pi\nbash: no job control\nclaude\n";
  view = await open();
  assert.deepEqual(view.nr.agents, ["claude", "pi"], "in the dialog's order, noise ignored");
  const pi = find(newRunView(view, T), "nr-a-pi");
  assert.ok(pi?.click, "pi is offered");
  pi.click({}, callCx());
  assert.equal(view.nr.profile.value(), "autonomy=L1", "Claude's models are not prefilled for pi");
  clickStart(view);
  await settle();
  assert.deepEqual(rejections, []);
  const run = execs.find(([cmd]) => cmd === "bash");
  assert.equal(run[run.indexOf("--kind") + 1], "pi");
});

test("Start in another machine's folder runs everything there, with the space id as it names it", async () => {
  let wrote = false;
  globalThis.__herdrWrite = async (path) => { if (path.includes(".newrun-")) wrote = true; };
  const view = dialog({ folder: "/home/u/projects/skills", name: "skills", space: "desk/sp-skills", machine: "desk" });
  clickStart(view);
  await settle();
  assert.deepEqual(rejections, []);
  const bash = execs.find(([cmd, , script]) => cmd === "sh" && script?.includes('exec bash "$@"'));
  assert.ok(bash, "start-agent.sh ran, with the login PATH");
  assert.equal(bash.on, "desk");
  assert.ok(bash.includes("herdr.space=sp-skills"), "no machine prefix in the space label");
  assert.ok(execs.some((e) => e.on === "desk" && e[2]?.includes('printf %s "$2" > "$1"')), "the task file was written on desk");
  assert.equal(wrote, false, "the task file not with this machine's writeTextFile (the prefs are this machine's)");
  assert.equal(globalThis.__herdrClosed, "ov1");
  delete globalThis.__herdrWrite;
});

test("a Review button for another machine's checkout opens New run on that machine", async () => {
  const { nextAction } = await import("../../herdr-app/mods/harbormaster/crew.js");
  const it = { kind: "review", local: { space: "desk/sp-api", root: "/home/u/api", machine: "desk" }, number: 7, url: "https://github.com/o/api/pull/7" };
  globalThis.__herdrOpened = null;
  find(nextAction({ t: T }, it, "nx"), "nx-act").click({}, callCx());
  await settle();
  assert.deepEqual(globalThis.__herdrOpened.props, { role: "newrun", repo: "/home/u/api", machine: "desk", kind: "review", input: "7", url: it.url });
});

test("Start waits while another machine's agents are being asked for", async () => {
  const view = dialog({ folder: "/home/u/projects/skills", name: "skills", space: "desk/sp-skills", machine: "desk" });
  view.nr.agentsOn = "desk"; view.nr.agentsPending = true;
  clickStart(view);
  await settle();
  assert.equal(view.nr.error, "Checking the agents on desk…");
  assert.ok(!execs.some(([cmd, , script]) => cmd === "bash" || script?.includes('exec bash "$@"')), "nothing started");
});

test("a Review of this machine's checkout never lands on another machine's folder of the same path", async () => {
  const { withFolder } = await import("../../herdr-app/mods/harbormaster/newrun.js");
  const far = { folder: "/home/u/api", name: "api", space: "desk/sp-api", machine: "desk" };
  const list = withFolder([far], "/home/u/api", null);
  assert.equal(list.length, 2);
  assert.equal(list[1].machine, null);
  assert.equal(withFolder([far], "/home/u/api", "desk").length, 1);
});

// ---- the machine chips (spec Part A) ----

// A dialog opened with these other machines (Herdr's machines(), kept for its draws: the chips are
// recomputed on each; beforeEach clears them) and props.
function machineDialog(ms, extra = {}) {
  globalThis.__herdrMachines = ms;
  globalThis.__herdrProps = { role: "newrun", kind: "describe", overlay: "ov1", ...extra };
  const view = {};
  initNewRun(view, callCx());
  return view;
}

test("AC1 the chip row: this computer and each available machine, hidden with no other machine", () => {
  let view = machineDialog([{ name: "desk", layout: "sheet" }, { name: "old", layout: "unavailable" }]);
  let ui = newRunView(view, T);
  assert.ok(find(ui, "nr-on-here"), "This computer");
  assert.ok(find(ui, "nr-on-desk"), "desk");
  assert.equal(find(ui, "nr-on-old"), null, "an unavailable machine is hidden");
  view = machineDialog([]);
  assert.equal(find(newRunView(view, T), "nr-on-here"), null, "no other machine: no row");
});

test("AC2/AC8 a Review button's machine is chosen on open; the captain dialog has the chips too", () => {
  assert.equal(machineDialog([{ name: "desk" }], { repo: "/home/d/api", machine: "desk", kind: "review" }).nr.machine, "desk");
  assert.equal(machineDialog([{ name: "desk" }], { repo: "/home/u/api", machine: null, kind: "review" }).nr.machine, null);
  assert.equal(machineDialog([{ name: "desk" }]).nr.machine, null, "nothing asked, nothing focused: this computer");
  const cap = machineDialog([{ name: "desk" }], { kind: "captain" });
  assert.ok(find(newRunView(cap, T), "nr-on-desk"), "captain dialog offers desk");
});

test("AC3/AC4 switching chip clears the other machine's folder, lists and scans on the new one, asks its agents", async () => {
  const view = machineDialog([{ name: "desk" }]);
  const nr = view.nr;
  const here = { folder: "/home/u/projects/skills", name: "skills", space: null, machine: null };
  nr.entries = [here]; nr.folder = here; nr.shown = "~/projects/skills"; nr.where.set_value(nr.shown);
  nr.agentsOn = null; nr.prefs = parsePrefsFor(["desk:/home/d/api", "/home/u/projects/skills"]);
  const calls = [];
  globalThis.__herdrExec = async (cmd, args, opts) => {
    calls.push({ script: args[1] ?? "", args, opts });
    const script = args[1] ?? "";
    if (script === 'printf %s "$HOME"') return { code: 0, stdout: "/home/d", stderr: "" };
    if (script.includes("HERDR_ORCHESTRATION_ROOT")) return { code: 0, stdout: "/home/d/.herdr/hc-orchestration", stderr: "" };
    if (script.includes("-maxdepth")) return { code: 0, stdout: "/home/d/api\n/home/d/web\n", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  globalThis.__herdrChecking = false;
  try {
    const cx = callCx();
    find(newRunView(view, T), "nr-on-desk").click({}, cx);
    assert.equal(nr.machine, "desk");
    assert.equal(nr.folder, null, "this computer's folder is let go");
    assert.equal(nr.where.value(), "");
    await Promise.all(cx.tasks.map((t) => t.p));
    await settle();
  } finally { globalThis.__herdrChecking = undefined; }
  assert.equal(nr.home, "/home/d", "desk's own home");
  assert.deepEqual(nr.entries.map((e) => [e.folder, e.machine]), [["/home/d/api", "desk"]], "desk's recents only");
  assert.deepEqual(nr.found, ["/home/d/api", "/home/d/web"]);
  const scan = calls.find((c) => c.script.includes("-maxdepth"));
  assert.equal(scan.opts.on, "desk", "the find runs on desk");
  assert.equal(scan.opts.timeout, 10000);
  assert.equal(scan.args[3], "/home/d", "desk's home, one level deep");
  assert.ok(calls.some((c) => c.script.includes("__PATH__") && c.opts?.on === "desk"), "desk's agents asked");
  // the list rows and the input show only the path, ~ being desk's home
  nr.open = true;
  const row = find(newRunView(view, T), "nr-f-0");
  assert.ok(JSON.stringify(row).includes("~/api") && !JSON.stringify(row).includes("desk"), "no machine tag on the row");
  delete globalThis.__herdrExec;
});

test("AC4 scanArgs: same find on another machine, 10 s there, 4 s here, cached per machine", async () => {
  const { scanArgs, scanFolders } = await import("../../herdr-app/mods/harbormaster/repospaces.js");
  const e = [{ folder: "/home/d/projects/api" }];
  const here = scanArgs(e, "/home/d"), desk = scanArgs(e, "/home/d", "desk");
  assert.deepEqual(here.opts, { timeout: 4000 });
  assert.deepEqual(desk.opts, { timeout: 10000, on: "desk" });
  assert.deepEqual(desk.argv, here.argv, "the same rules on either machine");
  assert.notEqual(desk.key, here.key, "cached apart");
  let n = 0;
  globalThis.__herdrExec = async (_c, _a, o) => { n++; return { code: 0, stdout: `/${o?.on ?? "here"}/x\n`, stderr: "" }; };
  const f = [{ folder: "/srv/cache-test/a" }];
  assert.deepEqual(await scanFolders(f, "", "desk"), ["/desk/x"]);
  assert.deepEqual(await scanFolders(f, "", "box"), ["/box/x"], "another machine is not served desk's cache");
  assert.deepEqual(await scanFolders(f, "", "desk"), ["/desk/x"]);
  assert.equal(n, 2, "desk's scan came from the cache the second time");
  delete globalThis.__herdrExec;
});

test("AC5 the input shows only the path: no machine name, ~ against the chosen machine's home", async () => {
  const { tilde } = await import("../../herdr-app/mods/harbormaster/folders.js");
  assert.equal(tilde("/home/d/api", "/home/d"), "~/api");
  assert.equal(tilde("/srv/x", "/home/d"), "/srv/x");
});

test("AC7 a run started on another machine is remembered as that machine's recent", async () => {
  let saved = null;
  globalThis.__herdrWrite = async (path, text) => { if (path.endsWith(".newrun.json")) saved = JSON.parse(text); };
  globalThis.__herdrRead = async () => "{}";
  const view = dialog({ folder: "/home/d/projects/api", name: "api", space: "desk/sp-api", machine: "desk" });
  view.nr.machine = "desk";
  clickStart(view);
  await settle();
  assert.deepEqual(rejections, []);
  assert.ok(saved, "prefs saved");
  assert.ok(saved.folders.some((f) => f.startsWith("desk:/")), `remembered under desk: ${saved.folders}`);
  delete globalThis.__herdrWrite; delete globalThis.__herdrRead;
});

test("AC2 on open the prefilled folder is chosen at once, here and on desk, and the agents are asked before the scan answers", async () => {
  for (const [machine, repo, home, shown] of [[null, "/home/u/projects/api", "/home/u", "~/projects/api"], ["desk", "/home/d/web", "/home/d", "~/web"]]) {
    const calls = [];
    globalThis.__herdrRead = async () => "{}";
    globalThis.__herdrExec = (cmd, args, opts) => {
      const script = args[1] ?? "";
      calls.push({ script, on: opts?.on ?? null });
      if (script.includes("-maxdepth")) return new Promise(() => {}); // the scan never answers
      if (script === 'printf %s "$HOME"') return Promise.resolve({ code: 0, stdout: home, stderr: "" });
      if (script.includes("HERDR_ORCHESTRATION_ROOT")) return Promise.resolve({ code: 0, stdout: "/runs", stderr: "" });
      if (script.includes("__PATH__") && !script.includes('"$1" "$2"')) return Promise.resolve({ code: 0, stdout: "claude\n", stderr: "" });
      return Promise.resolve({ code: 0, stdout: "", stderr: "" });
    };
    globalThis.__herdrChecking = false;
    globalThis.__herdrMachines = [{ name: "desk" }];
    globalThis.__herdrProps = { role: "newrun", kind: "review", input: "7", repo, machine, overlay: "ov1" };
    const view = {};
    try {
      initNewRun(view, callCx());
      await settle();
    } finally { globalThis.__herdrChecking = undefined; delete globalThis.__herdrMachines; }
    const nr = view.nr;
    assert.equal(nr.machine, machine);
    assert.equal(nr.folder?.folder, repo, `the prefilled folder is chosen (${machine ?? "here"})`);
    assert.equal(nr.where.value(), shown, "the input shows its path, ~ being that machine's home");
    assert.ok(calls.some((c) => c.script.includes("-maxdepth") && c.on === machine), `the scan was started (${machine ?? "here"})`);
    assert.ok(calls.some((c) => c.script.includes("__PATH__") && c.on === machine), "the agents were asked while the scan runs");
    assert.deepEqual(nr.agents, ["claude"]);
    assert.equal(nr.agentsPending, false);
  }
  delete globalThis.__herdrExec; delete globalThis.__herdrRead;
});

// ---- a repo= key without machine= (final review finding 1) ----

// Opens the dialog for real (not checking) with prefs recents `folders` and props, and lets it list.
async function openedWith(folders, extra) {
  globalThis.__herdrRead = async () => JSON.stringify({ folders });
  globalThis.__herdrExec = (cmd, args) => {
    const script = args[1] ?? "";
    if (script.includes("-maxdepth")) return new Promise(() => {});
    if (script === 'printf %s "$HOME"') return Promise.resolve({ code: 0, stdout: "/home/d", stderr: "" });
    if (script.includes("HERDR_ORCHESTRATION_ROOT")) return Promise.resolve({ code: 0, stdout: "/runs", stderr: "" });
    return Promise.resolve({ code: 0, stdout: "", stderr: "" });
  };
  globalThis.__herdrChecking = false;
  globalThis.__herdrMachines = [{ name: "desk" }, { name: "box" }];
  globalThis.__herdrProps = { role: "newrun", kind: "describe", overlay: "ov1", ...extra };
  const view = {};
  try {
    initNewRun(view, callCx());
    await settle();
  } finally { globalThis.__herdrChecking = undefined; delete globalThis.__herdrMachines; delete globalThis.__herdrExec; delete globalThis.__herdrRead; }
  return view.nr;
}

test("repo= without machine= opens on the machine that has it, this computer first, and guesses no other folder", async () => {
  let nr = await openedWith(["/home/u/notes", "box:/home/d/x", "desk:/home/d/projects/skills"], { repo: "skills" });
  assert.equal(nr.machine, "desk", "found only on desk: opens on desk");
  assert.equal(nr.folder?.folder, "/home/d/projects/skills");
  assert.equal(nr.where.value(), "~/projects/skills");
  nr = await openedWith(["desk:/home/d/projects/skills", "/home/u/projects/skills"], { repo: "skills" });
  assert.equal(nr.machine, null, "on this computer too: this computer wins");
  assert.equal(nr.folder?.folder, "/home/u/projects/skills");
  nr = await openedWith(["/home/u/notes", "desk:/home/d/api"], { repo: "skills" });
  assert.equal(nr.folder, null, "found nowhere: the folder is left empty, not the first listed");
  assert.equal(nr.where.value(), "");
  nr = await openedWith(["desk:/home/d/projects/skills"], { repo: "skills", machine: null });
  assert.equal(nr.machine, null, "machine=here keeps this computer");
  assert.equal(nr.folder, null, "and does not take desk's folder of that name");
});

test("repoMachine: this computer first, then the other machines in order, undefined for none", async () => {
  const { repoMachine } = await import("../../herdr-app/mods/harbormaster/newrun.js");
  const on = { desk: [{ folder: "/a/skills", machine: "desk" }], box: [{ folder: "/b/skills", machine: "box" }] };
  const entriesOn = (m) => on[m ?? "here"] ?? [];
  assert.equal(repoMachine("skills", entriesOn, [null, "desk", "box"]), "desk");
  on.here = [{ folder: "/h/skills", machine: null }];
  assert.equal(repoMachine("skills", entriesOn, [null, "desk", "box"]), null);
  assert.equal(repoMachine("/b/skills", entriesOn, [null, "desk", "box"]), "box");
  assert.equal(repoMachine("nope", entriesOn, [null, "desk", "box"]), undefined);
});

// ---- final review nice-to-haves 2-5 and 9 ----

// An exec that answers per script: another machine's `home` (a value, or a promise to hold it) and
// runs root (never, with `hang`), agents, `[ -d ]` for `folders`; records each call as {script, args, on}.
function remote(calls, { home: h = "/home/d", folders = [], hang = false } = {}) {
  return (cmd, args, opts) => {
    const script = args[1] ?? "";
    calls.push({ script, args, on: opts?.on ?? null });
    if (script.includes("-maxdepth")) return new Promise(() => {});
    if (script === 'printf %s "$HOME"') return Promise.resolve(h).then((v) => (v ? { code: 0, stdout: v, stderr: "" } : { code: 1, stdout: "", stderr: "" }));
    if (script.includes("HERDR_ORCHESTRATION_ROOT")) return hang && opts?.on ? new Promise(() => {}) : Promise.resolve({ code: 0, stdout: "/runs", stderr: "" });
    if (script.includes("[ -d")) return Promise.resolve({ code: folders.includes(args[3]) ? 0 : 1, stdout: "", stderr: "" });
    if (script.includes("__PATH__") && !script.includes('"$1" "$2"')) return Promise.resolve({ code: 0, stdout: "claude\n", stderr: "" });
    return Promise.resolve({ code: 0, stdout: "", stderr: "" });
  };
}

test("finding 2: a machine that is slow to answer still lists its spaces and recents at once, and its agents are asked meanwhile", async () => {
  const calls = [];
  globalThis.__herdrRead = async () => JSON.stringify({ folders: ["slow:/home/s/api", "/home/u/notes"] });
  globalThis.__herdrExec = remote(calls, { home: new Promise(() => {}), hang: true }); // slow's home and runs never answer
  globalThis.__herdrChecking = false;
  globalThis.__herdrMachines = [{ name: "slow" }];
  globalThis.__herdrProps = { role: "newrun", kind: "review", input: "7", repo: "/home/s/api", machine: "slow", overlay: "ov1" };
  const view = {};
  try { initNewRun(view, callCx()); await settle(); } finally { globalThis.__herdrChecking = undefined; }
  const nr = view.nr;
  assert.deepEqual(nr.entries.map((e) => [e.folder, e.machine]), [["/home/s/api", "slow"]], "slow's recents, listed without waiting");
  assert.equal(nr.folder?.folder, "/home/s/api", "the asked folder chosen without waiting");
  assert.ok(calls.some((c) => c.script.includes("__PATH__") && c.on === "slow"), "slow's agents asked while its home has not answered");
  assert.deepEqual(nr.agents, ["claude"]);
  delete globalThis.__herdrExec; delete globalThis.__herdrRead;
});

test("finding 3: a Review for an unavailable machine opens on this computer, says so, and picks no folder", async () => {
  const view = machineDialog([{ name: "desk" }, { name: "box", layout: "unavailable" }], { repo: "/home/d/api", machine: "box", kind: "review" });
  assert.equal(view.nr.machine, null);
  const ui = newRunView(view, T);
  assert.equal(find(ui, "nr-on-box"), null, "no chip for box");
  assert.match(JSON.stringify(find(ui, "nr-machine-note")), /box is not reachable/);
  // for real: this computer's recent of the same path is not taken for box's checkout
  globalThis.__herdrRead = async () => JSON.stringify({ folders: ["/home/d/api"] });
  globalThis.__herdrExec = remote([]);
  globalThis.__herdrChecking = false;
  const real = {};
  try { initNewRun(real, callCx()); await settle(); } finally { globalThis.__herdrChecking = undefined; }
  assert.equal(real.nr.folder, null, "no folder guessed");
  delete globalThis.__herdrExec; delete globalThis.__herdrRead;
});

test("finding 4: the chips follow Herdr's machines on each draw, and a machine that drops or does not answer is said so", async () => {
  const view = machineDialog([{ name: "desk" }]);
  globalThis.__herdrMachines = [{ name: "desk" }, { name: "box" }];
  assert.ok(find(newRunView(view, T), "nr-on-box"), "a machine that connects gets its chip");
  view.nr.machine = "desk";
  globalThis.__herdrMachines = [{ name: "desk", layout: "unavailable" }, { name: "box" }];
  let ui = newRunView(view, T);
  assert.equal(find(ui, "nr-on-desk"), null, "a machine that drops loses its chip");
  assert.match(JSON.stringify(find(ui, "nr-machine-note")), /desk is not reachable now/);
  // chosen by a click, the machine does not answer: said so
  globalThis.__herdrMachines = [{ name: "desk" }, { name: "mute" }];
  globalThis.__herdrExec = remote([], { home: "" });
  globalThis.__herdrChecking = false;
  try {
    const cx = callCx();
    find(newRunView(view, T), "nr-on-mute").click({}, cx);
    await Promise.all(cx.tasks.map((t) => t.p)); await settle();
  } finally { globalThis.__herdrChecking = undefined; }
  ui = newRunView(view, T);
  assert.match(JSON.stringify(find(ui, "nr-machine-note")), /mute did not answer/);
  delete globalThis.__herdrExec;
});

test("finding 5: a ~ path typed before the machine's home is known is checked once it is", async () => {
  const calls = [];
  let answer;
  const homeLater = new Promise((r) => { answer = r; });
  const view = machineDialog([{ name: "far" }]);
  globalThis.__herdrExec = remote(calls, { home: homeLater, folders: ["/home/f/x"] });
  globalThis.__herdrChecking = false;
  const nr = view.nr;
  try {
    const cx = callCx();
    find(newRunView(view, T), "nr-on-far").click({}, cx);
    assert.equal(nr.home, "", "far's home not known yet");
    nr.where.set_value("~/x");
    const tcx = callCx();
    nr.where.handlers.change({}, tcx);
    await settle();
    assert.ok(!calls.some((c) => c.script.includes("[ -d")), "not checked without the home");
    answer("/home/f");
    await settle();
  } finally { globalThis.__herdrChecking = undefined; }
  const check = calls.find((c) => c.script.includes("[ -d"));
  assert.ok(check, "checked once the home answered");
  assert.equal(check.args[3], "/home/f/x");
  assert.equal(check.on, "far");
  assert.equal(nr.typedDir?.folder, "/home/f/x");
  delete globalThis.__herdrExec;
});

test("AC4 a typed ~ path is checked on the chosen machine, against that machine's home", async () => {
  const calls = [];
  const view = machineDialog([{ name: "desk" }], { machine: "desk" });
  const nr = view.nr;
  nr.home = "/home/d";
  globalThis.__herdrExec = remote(calls, { folders: ["/home/d/x"] });
  globalThis.__herdrChecking = false;
  try {
    nr.where.set_value("~/x");
    nr.where.handlers.change({}, callCx());
    await settle();
  } finally { globalThis.__herdrChecking = undefined; }
  const check = calls.find((c) => c.script.includes("[ -d"));
  assert.ok(check, "the [ -d ] check ran");
  assert.equal(check.on, "desk", "on desk");
  assert.equal(check.args[3], "/home/d/x", "with desk's home for ~");
  assert.deepEqual([nr.typedDir?.folder, nr.typedDir?.machine], ["/home/d/x", "desk"]);
  delete globalThis.__herdrExec;
});

// Harbormaster: the Bridge (overview.js) for herdr-app-orchestrator runs, and the captain watching them.
// props().role picks the view:
//   (none) / "cards"  the Bridge: totals, the queue, open runs as lines, parked runs, this week, the captain
//   "run"             one run's card (props().dir and .terminal name it), pinned beside its orchestrator
//   "crew"            the sidebar: header, Needs-you box, Next for you, runs as one-line rows, agents adrift
//   "viewer"          a proof screenshot, opened as an overlay by a click on a thumbnail (viewer.js)
//   "gallery"         every claim of a run with its shots, docs and tests, an overlay (gallery.js)
//   "harbor"          the harbormaster-sea view; "harbor-rail" its status line
//   "newrun"          the + New run dialog (newrun.js), an overlay
//   "stats"           where the time goes, tokens, CPU and memory: per run, task and agent, live, and past runs
// Reads run directories on every machine (data.js) every 5 s, and a run's PRs from gh within ~30 s
// of its own changes (its files, a push of a PR's head) or of being opened, else every 5 minutes (30 once parked or closed);
// the crew and the Bridge also read each crew agent's context size (context.js).

import { View } from "gpui-kit";
import { InputState } from "gpui-base";
import { props, theme, nextCommand, checking, openOverlay, closeOverlay, notify } from "herdr";
import { shared, setShared, oneRead } from "./store.js";
import { expireNote, setNote } from "./note.js";
import { loadRuns, cachedRuns, refreshPrs, markOpened, refreshReviewed, isClosed, isParked, newestFirst, stats } from "./data.js";
import { facts, crewAddresses, captainOf, adrift, agentNames, agentStatus, programOf } from "./live.js";
import { observeWaits } from "./attend.js";
import { loadContexts } from "./context.js";
import { hotSignature, sampleVersion } from "./resources.js";
import { cards } from "./overview.js";
import { runPane, runOfProps, pathInput } from "./runpane.js";
import { submitReply, forgetSentToCaptain } from "./answers.js";
import { runProps } from "./cardparts.js";
import { runFacts } from "./needbox.js";
import { mergePath } from "./mergepath.js";
import { sceneFacts, exportFacts } from "./sceneexport.js";
import { crew } from "./crew.js";
import { viewer, startCopies, initOverlayKeys } from "./viewer.js";
import { gallery, initGallery, viewerOpened } from "./gallery.js";
import { harbor, rail } from "./harbor.js";
import { statsView } from "./stats.js";
import { weekReads } from "./bridgeweek.js";
import { loadHistory, refreshTimings } from "./statsdata.js";
import { observeTelling } from "./telling.js";
import { parseCommand, runNamed, newRunArgs, flowArgs } from "./commands.js";
import { setReviewFlow } from "./tracking.js";
import { openNewRun, initNewRun, newRunView } from "./newrun.js";
import { startOnce, begin, tagOf, commandLoop, tune } from "./inflight.js";
import { reviveRuns } from "./revive.js";
import { wakeOrchestrator } from "./inbox.js";

const BUSY_LIMIT = 2 * 60000; // a Close can run several 30 s commands in a row
const DATA_ROLES = new Set([undefined, "cards", "run", "crew", "harbor", "harbor-rail", "stats"]);

// A brief popup of one run's pane, for taking a screenshot of it with `herdr-app shot` without
// switching the user's space or tab. Commands sent with `herdr-app do 'harbormaster.<command>'`:
//   show-run:<branch | run dir | orchestrator terminal>   open it (no name: the newest unclosed run); one at a time;
//                                                         "… details" / "… proof" unfold its question / its Proof list
//   show-stats[:<branch | run dir>]                         open the Stats view (a run: focused on it)
//   show-overview[:<w>x<h>], show-crew                      open the Bridge (default 560x900, so one column), or the Crew block
//   new-run[:repo=<name or folder> kind=<issue|review|describe> input=<text>]   the + New run dialog (a key binding's command)
//   set-flow:<folder name>=<peer|self|default>             a folder's review flow, as a card's Review toggle sets it
//   close-popup                                            close it
//   open-run:key=<run key>                                 a toast's click (telling.js) for a run whose
//                                                         orchestrator is gone: its card, kept open until closed
// Every shown Harbormaster copy hears a command, so the popup's id and time are in shared state and
// a copy that sees the same command opened a moment ago leaves it alone (and one that lost a race closes its own).
// The popup's own copy doesn't listen, so a Harbormaster copy that isn't the popup (the Crew block or the Bridge) must be shown. A popup nobody closed goes
// after POPUP_LIMIT.
const POPUP = "harbormaster.popup";
const POPUP_LIMIT = 60000;

function closePopup() {
  const cur = shared(POPUP);
  if (!cur) return;
  setShared(POPUP, null);
  try { closeOverlay(cur.id); } catch { /* already closed (Esc) */ }
}

function expirePopup() {
  const cur = shared(POPUP);
  if (cur && !cur.keep && Date.now() - cur.at > POPUP_LIMIT) closePopup();
}

function showPopup(view, arg, keep = false) {
  const cur = shared(POPUP);
  if (cur && cur.arg === arg && Date.now() - cur.at < 2000) return; // another copy just did
  const pick = view.runs.filter((r) => !r.away);
  // "<run> details" opens it with its question's Details unfolded, "<run> proof" with its Proof
  // list open and its first pending row unfolded, for a shot without a click.
  const [, name, details] = /^(.*?)(?:(?:^|\s+)(details|proof))?$/.exec(arg) ?? [null, arg, null];
  const r = name ? runNamed(view.runs, name)
    : [...pick].sort(newestFirst)[0];
  if (!r) { console.log(`harbormaster.show-run: no run matches "${arg}"`); return; }
  closePopup();
  const id = openOverlay({ mod: "harbormaster", kind: "dialog", width: 560, height: 700, props: details ? { ...runProps(r), [details]: true } : runProps(r) });
  // Another copy opened one for this same command first: keep theirs, so none is left untracked.
  const won = shared(POPUP);
  if (won && won.arg === arg && Date.now() - won.at < 2000) { try { closeOverlay(id); } catch { /* gone */ } return; }
  setShared(POPUP, { id, at: Date.now(), arg, ...(keep ? { keep } : {}) });
}

// The Stats view as the same brief popup, wide enough for its columns.
function showStats(view, arg) {
  const cur = shared(POPUP), key = `stats:${arg}`;
  if (cur && cur.arg === key && Date.now() - cur.at < 2000) return;
  const r = arg ? view.runs.find((x) => [x.branch, x.dir, x.key].includes(arg)) : null;
  closePopup();
  const id = openOverlay({ mod: "harbormaster", kind: "dialog", width: 1100, height: 1000, props: r ? { role: "stats", run: r.dir } : { role: "stats" } });
  const won = shared(POPUP);
  if (won && won.arg === key && Date.now() - won.at < 2000) { try { closeOverlay(id); } catch { /* gone */ } return; }
  setShared(POPUP, { id, at: Date.now(), arg: key });
}

// The Bridge (role "cards") or the Crew block (role "crew", sidebar-narrow) as the
// same brief popup, for screenshots of their cards.
function showView(key, role, width, height, extra = {}) {
  const cur = shared(POPUP);
  if (cur && cur.arg === key && Date.now() - cur.at < 2000) return;
  closePopup();
  const id = openOverlay({ mod: "harbormaster", kind: "dialog", width, height, props: { role, ...extra } });
  const won = shared(POPUP);
  if (won && won.arg === key && Date.now() - won.at < 2000) { try { closeOverlay(id); } catch { /* gone */ } return; }
  setShared(POPUP, { id, at: Date.now(), arg: key });
}

const sameItems = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// The listen loop counts as one in-flight task for its whole life (inflight.js), so a copy whose
// loop outlived its build shows in the counts.
async function listenCounted(view, cx) {
  const end = begin(`${tagOf(view)}/listen`);
  try { await listen(view, cx); } catch { /* the build was replaced or closed: its cx threw, the loop ended */ } finally { end(); }
}

// Waits for commands, and wakes every 30 s to use its cx (commandLoop): a replaced or closed build's
// cx throws then, so its loop ends within 30 s instead of living on until the next command.
function listen(view, cx) {
  return commandLoop({ next: nextCommand, sleep: (ms) => cx.sleep(ms), alive: () => cx.notify(), handle: (cmd) => {
    const c = String(cmd);
    // A throw here would end the loop and this copy would never hear a command again.
    try {
      const { name, arg } = parseCommand(c);
      if (name === "show-run") showPopup(view, arg);
      else if (name === "show-stats") showStats(view, arg);
      else if (name === "show-overview") { const [w, h] = String(arg ?? "").split("x").map(Number); showView("overview", "cards", w || 560, h || 900); }
      else if (name === "show-crew") showView("crew", "crew", 360, 640);
      else if (name === "new-run") openNewRun(newRunArgs(arg));
      else if (name === "close-popup") closePopup();
      else if (name === "set-flow") { const f = flowArgs(arg); if (f) setReviewFlow(f.key, f.flow); else console.log(`harbormaster: set-flow wants <folder>=peer|self|default, got "${arg}"`); }
      else if (name === "open-run") { markOpened(runNamed(view.runs, arg)); showPopup(view, arg, true); }
    } catch (e) { console.log(`harbormaster: command "${c}" failed: ${e?.message ?? e}`); }
  } });
}

// The facts Harbor 3D is told (sceneexport.js), from the runs the Crew shows and the same live facts.
function harborFacts(runs, ctx) {
  const s = stats(runs, ctx);
  const rows = [...s.shown, ...s.parked].map((r) => { const f = runFacts(r, ctx); return { r, f, path: mergePath(pathInput(r, f, f.stages)) }; });
  const cap = captainOf(ctx);
  const drifters = adrift([cap.terminal?.address, ...rows.map(({ r }) => r.terminal)], ctx).slice(0, 12);
  const names = agentNames(drifters);
  return sceneFacts(rows, {
    now: Date.now(), captain: cap, agentState: (t) => agentStatus(t, ctx), programOf: (t) => programOf(t, ctx) ?? t.program,
    adrift: drifters.map((a, i) => ({ address: a.address, name: names[i], program: a.program, status: agentStatus(a, ctx) })),
  });
}

export default class Harbormaster extends View {
  init(_props, cx) {
    const role = props()?.role;
    this.runs = cachedRuns().runs;
    this.decisions = cachedRuns().decisions;
    this.errors = [];
    this.showDone = false;
    this.closedShown = null; // how many closed cards the unfolded list draws (overview.js closedCards); null: one page
    this.contexts = {}; // { [address]: { tokens, model } } for the crew
    this.replying = null; // the id of the queue item being answered inline
    this.busy = {}; // { [run key]: { label: "Deleting…", at, branch, limit? } } while a card's action is under way
    this.redraw = false; // an action ended in a task that could not redraw this view
    this.reply = InputState.new({ placeholder: "Your answer…" });
    this.reply.on("submit", (_e, cx) => submitReply(this, cx));
    if (role === "newrun") { initNewRun(this, cx); return; }
    // The viewer and the gallery take the keyboard (← →) as they open.
    if (role === "viewer") { initOverlayKeys(this, cx); viewerOpened(props(), this.keys); return; }
    if (role === "gallery") { initGallery(this, cx); return; }
    if (!DATA_ROLES.has(role)) return;
    // The popup's own copy doesn't listen: a command that closed or replaced the popup would end it.
    if (!checking() && role !== "harbor" && !((role === "run" || role === "stats" || role === "cards" || role === "crew") && props()?.overlay)) cx.spawn((cx) => listenCounted(this, cx));
    this.refresh(cx);
    cx.timer.every(5000, (cx) => this.refresh(cx));
    // Run timing is read in the background, one run at a time, each at most every 90 s while
    // open (statsdata.js); the history when a run may have closed. Never blocks drawing.
    if (role === "stats") {
      const slow = (cx) => startOnce(this, "slow", (b) => cx.spawn(b), async (cx) => {
        await Promise.all([loadHistory(), this.load(cx)]);
        cx.notify();
        await refreshTimings(this.runs, () => { try { cx.notify(); } catch { /* closed */ } });
      });
      slow(cx);
      cx.timer.every(30000, slow);
    }
  }

  // Reads the runs and the captain's decisions again; redraws when they changed.
  async load(cx) {
    const { runs, decisions, errors } = await loadRuns();
    // The CPU and memory badges change with every sample, so only what they show counts.
    const hot = props()?.role === "stats" ? sampleVersion() : hotSignature(facts());
    // data.js hands back the same object for a run whose files did not change, so most polls
    // compare a few references instead of serialising every run twice per copy.
    const changed = !sameItems(runs, this.runs) || JSON.stringify(decisions) !== JSON.stringify(this.decisions)
      || errors.join() !== this.errors.join() || hot !== this.hot;
    // A resume's busy mark ends once its run is no longer parked or closed (cardparts.js confirmBlock).
    let freed = false;
    for (const [key, b] of Object.entries(this.busy)) if (b.resume && !runs.some((r) => r.key === key && r.away)) { delete this.busy[key]; freed = true; }
    this.hot = hot;
    this.runs = runs;
    this.decisions = decisions;
    forgetSentToCaptain(decisions);
    this.errors = errors;
    if (changed || freed) cx.notify();
    return runs;
  }

  // A card's action that has not ended after BUSY_LIMIT (or its own limit) never will (its task was
  // cancelled): stop showing it as under way, so the card can be used again.
  expireBusy() {
    let changed = this.redraw;
    this.redraw = false;
    for (const [key, b] of Object.entries(this.busy)) {
      if (Date.now() - b.at < (b.limit ?? BUSY_LIMIT)) continue;
      delete this.busy[key];
      this.actionError = `${b.branch}: ${b.label.replace("…", "").toLowerCase()} didn't finish; the list shows what happened, try again if it is still there`;
      changed = true;
    }
    return changed;
  }

  refresh(cx) {
    // A note past its time goes with the same refresh, so no timer is needed for it.
    if (this.expireBusy() | expireNote(this)) cx.notify();
    expirePopup();
    // One refresh body per copy: a tick that finds the last one still running (an exec that never
    // answers) starts nothing, so hung bodies cannot pile up toward Herdr's task limit.
    startOnce(this, "refresh", (b) => cx.spawn(b), async (cx) => {
      const runs = await this.load(cx);
      // The crew and the Bridge show each crew agent's context size; the harbor and stats do not.
      if (props()?.role !== "harbor" && props()?.role !== "harbor-rail" && props()?.role !== "stats") {
        const contexts = await loadContexts(crewAddresses(facts()));
        if (JSON.stringify(contexts) !== JSON.stringify(this.contexts)) { this.contexts = contexts; cx.notify(); }
      }
      const ctx = facts();
      // Toasts and the decisions seen: from the copies that poll for the whole window only (the
      // Crew block, the Bridge, the sea layout's harbor; the store's claim keeps it to one toast).
      const role = props()?.role;
      if ((role === "crew" || role === undefined || role === "cards" || role === "harbor") && !props()?.overlay && !checking()) {
        try { observeTelling(runs, ctx); } catch (e) { console.log(`harbormaster: telling failed: ${e?.message ?? e}`); }
        // Orchestrators lost to a restart come back in their own terminals (revive.js); the
        // machine's guard lets only one copy type each, and that copy tells.
        const resumed = await reviveRuns(runs, { wake: wakeOrchestrator }).catch((e) => { console.log(`harbormaster: resume after restart failed: ${e?.message ?? e}`); return []; });
        if (resumed.length) {
          const text = `Resumed after the restart: ${resumed.join(", ")}`;
          try { notify({ title: resumed.length === 1 ? "Orchestrator resumed" : `${resumed.length} orchestrators resumed`, body: resumed.join(", "), level: "info" }); } catch { /* no toast mod */ }
          setNote(this, text);
          cx.notify();
        }
      }
      // Harbor 3D's facts file, from any copy that polls for the whole window (the Crew block, the Bridge, the sea
      // layout's harbor): a layout without a Crew block still feeds it. Two copies may both write; they write the same
      // facts atomically. exportFacts does nothing without its want file.
      if ((role === "crew" || role === undefined || role === "cards" || role === "harbor") && !props()?.overlay && !checking()) await exportFacts(() => harborFacts(runs, ctx)).catch((e) => console.log(`harbormaster: harbor3d facts failed: ${e?.message ?? e}`));
      // A run pane's first sight of a run is an opening, as a click elsewhere is (a popup, a new split):
      // the PR reads (prs below) read its PRs when they are over a minute old.
      if (role === "run") {
        const shown = runOfProps(runs, props() ?? {});
        this.seenRuns ??= new Set();
        if (shown && !this.seenRuns.has(shown.key)) { this.seenRuns.add(shown.key); markOpened(shown); }
      }
    });
    // The PR and Reviewed reads are their own body: a copy's slow PR loop never holds back its
    // 5 s run read above.
    startOnce(this, "prs", (b) => cx.spawn(b), (cx) => this.readPrs(cx));
  }

  // PRs land in shared state, which re-renders every copy by itself. Each run is asked every poll,
  // and refreshPrs reads only when something calls for it: the run's files changed, a PR's head was
  // pushed or the run was opened (markOpened; at most every 30 s), else its backstop (5 min open,
  // 30 min parked or closed). A parked run's PRs are read as rarely as a closed run's: nobody works on
  // them, they only show what they wait on. Runs are read one after another, never all at once.
  // After tune.prsDeadline (60 s) no further run's reads start: the body ends and the next poll goes
  // on from the run it stopped at. A run passed over loses nothing: what calls for its reads (changed
  // files, pushed heads, an opening mark, the backstop's age) is kept until refreshPrs and
  // refreshReviewed decide on it.
  async readPrs(cx) {
    const runs = this.runs, ctx = facts();
    const from = Math.max(0, runs.findIndex((r) => r.key === this.prsFrom));
    const order = [...runs.slice(from), ...runs.slice(0, from)];
    const start = tune.now();
    this.prsFrom = null;
    let moved = false;
    for (const r of order) {
      if (tune.now() - start >= tune.prsDeadline) { this.prsFrom = r.key; break; }
      const away = isClosed(r, ctx) || isParked(r);
      await refreshPrs(r, away).catch(() => {});
      // The commits since the run's last review (not for closed runs: their line is never shown):
      // module memory, so a change re-renders by hand.
      if (!isClosed(r, ctx)) moved = (await refreshReviewed(r, away).catch(() => false)) || moved;
    }
    // The waiting-on marks that let go are deleted here, after the PR reads, never in a render.
    try { await observeWaits(runs, facts()); } catch (e) { console.log(`harbormaster: waiting-on marks failed: ${e?.message ?? e}`); }
    if (moved) cx.notify();
  }

  render(cx) {
    const p = props() ?? {};
    const t = theme();
    // Each shared key is read from Herdr once per draw (store.js): the closed runs' cards alone
    // read the PR store over a hundred times.
    const el = oneRead(() => this.view(p, t));
    startCopies(this, cx); // the proof images this render asked for
    weekReads(this, cx); // the Bridge's This week block, if this render drew it
    return el;
  }

  view(p, t) {
    switch (p.role) {
      case "crew": return crew(this, t);
      case "run": return runPane(this, t, p);
      case "viewer": return viewer(this, t, p);
      case "gallery": return gallery(this, t, p);
      case "harbor": return harbor(this, t);
      case "harbor-rail": return rail(this, t);
      case "stats": return statsView(this, t);
      case "newrun": return newRunView(this, t);
      default: return cards(this, t, this.runs, this.errors, this.decisions);
    }
  }
}

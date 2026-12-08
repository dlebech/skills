// The New run dialog's folder list: spaces by folder, recents, fuzzy matching, remembered folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  spaceFolders, placeOf, newSpaceId, spaceAt, ownId, recentFolders, recentKey, listFolders, fuzzyScore, matchFolders, literalFolder, scanParents, parseFound, tilde, machineChips, pickMachine,
} from "../../herdr-app/mods/harbormaster/folders.js";
import { parsePrefs, remember } from "../../herdr-app/mods/harbormaster/startrun.js";

const sp = (id, name, folder, machine = null) => ({ id, name, folder, machine });
const none = () => "";

test("every open space shows by its folder, names and folders crossed or not", () => {
  const out = spaceFolders([sp("s1", "acme-login", "/h/projects/herdr"), sp("s2", "herdr", "/h/projects/acme-login"), sp("s3", "acme", "/h/projects/acme")], none);
  assert.deepEqual(out.map((e) => [e.name, e.folder, e.space]), [
    ["acme-login", "/h/projects/herdr", "s1"], ["herdr", "/h/projects/acme-login", "s2"], ["acme", "/h/projects/acme", "s3"]]);
});

test("a space with no folder uses where its first terminal is; one with neither is left out", () => {
  const out = spaceFolders([sp("s1", "a", ""), sp("s2", "b", "")], (s) => (s.id === "s1" ? "/h/a" : ""));
  assert.deepEqual(out.map((e) => e.folder), ["/h/a"]);
});

test("a run's worktree space gives way to its repository, whose own space wins", () => {
  const rootOf = (f) => (f.includes("/worktrees/") ? "/h/skills" : null);
  const wt = sp("w", "calm", "/h/worktrees/skills/calm");
  assert.deepEqual(spaceFolders([wt], none, rootOf).map((e) => [e.folder, e.space]), [["/h/skills", null]]);
  assert.deepEqual(spaceFolders([wt, sp("m", "skills", "/h/skills")], none, rootOf).map((e) => [e.folder, e.space]), [["/h/skills", "m"]]);
  assert.deepEqual(spaceFolders([sp("m", "skills", "/h/skills"), wt], none, rootOf).map((e) => [e.folder, e.space]), [["/h/skills", "m"]]);
});

test("two spaces on one folder both show when their names differ", () => {
  const out = spaceFolders([sp("a", "api", "/h/x"), sp("b", "api", "/h/x"), sp("c", "web", "/h/x")], none);
  assert.deepEqual(out.map((e) => e.space), ["a", "c"]);
});

test("a new space's id is sp-<name>, with the parent's name when another folder holds it", () => {
  assert.equal(newSpaceId("/h/proj/skills", []), "sp-skills");
  assert.equal(newSpaceId("/h/proj/skills", [{ id: "sp-skills", folder: "/h/proj/skills" }]), "sp-skills");
  assert.equal(newSpaceId("/h/work/skills", [{ id: "sp-skills", folder: "/h/proj/skills" }]), "sp-skills-work");
  assert.equal(newSpaceId("/h/My Repo!", []), "sp-my-repo");
});

test("a space on another machine is its own entry", () => {
  const out = spaceFolders([sp("a", "x", "/h/x"), sp("m/a", "x", "/h/x", "box")], none);
  assert.equal(out.length, 2);
  assert.equal(out[1].machine, "box");
});

test("recents: history first, newest first and capped, then run folders, no duplicates", () => {
  const hist = Array.from({ length: 12 }, (_, i) => `/h/p${i}`);
  const r = recentFolders(hist, ["/h/p1", "/h/run/", "/h/x"]);
  assert.equal(r.join(), hist.slice(0, 8).join()); // capped in all
  assert.deepEqual(recentFolders(["/h/a"], ["/h/a", "/h/run/", "/h/x"]), ["/h/a", "/h/run", "/h/x"]);
});

test("the plain list: spaces, then recents that have no space", () => {
  const spaces = spaceFolders([sp("s1", "skills", "/h/skills")], none);
  const list = listFolders({ spaces, recents: ["/h/skills", "/h/old"] });
  assert.deepEqual(list.map((e) => [e.folder, e.space]), [["/h/skills", "s1"], ["/h/old", null]]);
});

test("fuzzy: names rank whole, prefix, word start, inside, then letters in order", () => {
  const s = (t) => fuzzyScore("fit", t);
  assert.ok(s("fit") > s("fitkit") && s("fitkit") > s("my-fit") && s("my-fit") > s("outfit") && s("outfit") > s("f-i-t"));
  assert.equal(fuzzyScore("fit", "acme"), 0);
  assert.equal(fuzzyScore("FK", "fitkit") > 0, true);
});

test("typed text finds folders on disk and in the list, best first", () => {
  const entries = listFolders({ spaces: spaceFolders([sp("s", "skills", "/h/projects/skills")], none), recents: [] });
  const found = ["/h/projects/fitkit", "/h/projects/acme/fit-api", "/h/projects/skills", "/h/projects/other"];
  assert.deepEqual(matchFolders("fit", entries, found).map((e) => e.folder), ["/h/projects/fitkit", "/h/projects/acme/fit-api"]);
  assert.deepEqual(matchFolders("skil", entries, found).map((e) => [e.folder, e.space]), [["/h/projects/skills", "s"]]);
  assert.equal(matchFolders("", entries, found).length, 1);
});

test("a typed ~ path becomes a folder entry", () => {
  assert.equal(literalFolder("~/projects/x/", "/home/me").folder, "/home/me/projects/x");
  assert.equal(literalFolder("fit", "/home/me"), null);
  assert.equal(tilde("/home/me/a", "/home/me"), "~/a");
});

test("what is scanned: the parents of spaces and recents, and the folders themselves", () => {
  const e = [{ folder: "/h/projects/skills" }, { folder: "/h/projects/acme" }];
  assert.deepEqual(scanParents(e).deep.sort(), ["/h/projects", "/h/projects/acme", "/h/projects/skills"]);
  // the home folder is read one level deep only
  const h = scanParents([{ folder: "/h/projects" }], "/h");
  assert.deepEqual(h, { deep: ["/h/projects"], shallow: "/h" });
  assert.deepEqual(parseFound("/a/b\n\nnoise\n/a/b/\n/c"), ["/a/b", "/c"]);
});

test("AC4/AC6 scan: each machine's own entries only; its home always read one level, even with nothing open", () => {
  // a machine with no space or recent yet still offers its home's folders
  assert.deepEqual(scanParents([], "/home/d"), { deep: [], shallow: "/home/d" });
  // another machine's entries are scanned like this one's (the folder itself too), never as a guess for here
  assert.deepEqual(scanParents([{ folder: "/home/d/api", machine: "desk" }], "/home/d"), { deep: ["/home/d/api"], shallow: "/home/d" });
});

test("remembering a folder: newest first, once, capped; old prefs have none", () => {
  assert.deepEqual(parsePrefs("{}").folders, []);
  let p = parsePrefs("{}");
  for (let i = 0; i < 10; i++) p = remember(p, { kind: "issue", profile: {}, repo: `/h/p${i}`, drafts: "herdr" });
  p = remember(p, { kind: "review", profile: {}, repo: "/h/p5", drafts: "herdr" });
  assert.equal(p.folders.length, 8);
  assert.equal(p.folders[0], "/h/p5");
  assert.equal(p.folders.filter((f) => f === "/h/p5").length, 1);
});

test("New run finds the open space on its folder: its own folder, else a terminal live there", () => {
  const tabbed = (id, name, folder, tabs, machine = null) => ({ ...sp(id, name, folder, machine), tabs: tabs.map((t) => ({ id: t })) });
  const pane = (tab, cwd) => ({ tab, cwd });
  // stale folder, its only terminal live in the picked folder
  const stale = [tabbed("sp840046", "skills", "/h/worktrees/acme-api/issue-1235", ["t1"])];
  assert.equal(spaceAt("/h/projects/skills", stale, [pane("t1", "/h/projects/skills")]), "sp840046");
  assert.equal(spaceAt("/h/projects/skills", stale, [pane("t1", "/h/worktrees/acme-api/issue-1235")]), null);
  // a space whose own folder matches wins over another space with a live pane there
  const both = [tabbed("other", "a", "/h/x", ["t2"]), tabbed("own", "b", "/h/projects/skills", ["t3"])];
  assert.equal(spaceAt("/h/projects/skills", both, [pane("t2", "/h/projects/skills")]), "own");
  // a remote space with a live pane there is not chosen
  const remote = [tabbed("r1", "r", "/h/elsewhere", ["t4"], "box")];
  assert.equal(spaceAt("/h/projects/skills", remote, [pane("t4", "/h/projects/skills")]), null);
  // a pane of another space's tab does not count
  assert.equal(spaceAt("/h/projects/skills", [tabbed("s9", "z", "", ["t5"])], [pane("t6", "/h/projects/skills")]), null);
  // nothing matches, exact folder only (no subfolder or parent matching)
  assert.equal(spaceAt("/h/projects/skills", [tabbed("other", "a", "/h/x", ["t2"])], [pane("t2", "/h/projects/skills/sub"), pane("t2", "/h/projects")]), null);
  assert.equal(spaceAt("/h/projects/skills", [], []), null);
  // trailing slashes on either side still match
  assert.equal(spaceAt("/h/projects/skills/", [sp("s1", "a", "/h/projects/skills")], []), "s1");
  assert.equal(spaceAt("/h/projects/skills", [sp("s2", "a", "/h/projects/skills/")], []), "s2");
  assert.equal(spaceAt("/h/projects/skills", [tabbed("s3", "a", "", ["t7"])], [pane("t7", "/h/projects/skills/")]), "s3");
});

test("a space made in one folder whose terminal works in another is that other folder's", () => {
  // "kids" was made in /h/p/art (Herdr kept that as its folder), but its terminal is in /h/p/kids
  const kids = { ...sp("k", "kids", "/h/p/art"), tabs: [{ id: "t1" }, { id: "t2" }] };
  const ps = [{ tab: "t1", cwd: "/h/p/kids" }, { tab: "t2", cwd: "/h/p/art" }];
  assert.equal(placeOf(kids, ps), "/h/p/kids");
  assert.equal(placeOf(kids, [{ tab: "t1", cwd: "/h/p/art/src" }]), "/h/p/art", "inside its folder: still its folder");
  assert.equal(placeOf(kids, []), "/h/p/art", "no terminal known: its folder");
  // so New run offers it for /h/p/kids, and /h/p/art (only a second tab there) gets a space of its own
  assert.deepEqual(spaceFolders([kids], (s) => placeOf(s, ps)).map((e) => [e.folder, e.space]), [["/h/p/kids", "k"]]);
  assert.equal(spaceAt("/h/p/art", [kids], ps), null);
  assert.equal(spaceAt("/h/p/kids", [kids], ps), "k");
});

test("AC5 a machine's name in the query is just text: no machine parsing, a path piece tells folders apart", () => {
  const e = (folder) => ({ folder, name: folder.split("/").at(-1), space: "x", machine: null });
  const entries = [e("/h/projects/api"), e("/h/work/api"), e("/h/desk/notes")];
  const pick = (q) => matchFolders(q, entries, [], 20, "/h").map((x) => x.folder);
  assert.deepEqual(pick("desk"), ["/h/desk/notes"], "a word that is a machine's name matches folders, as any word");
  assert.deepEqual(pick("desk ap"), [], "no machine picked by a word: every word must match a folder");
  assert.deepEqual(pick("local ap"), []);
  assert.equal(pick("ap").length, 2);
  assert.deepEqual(pick("work/ap"), ["/h/work/api"]);
  assert.deepEqual(pick("work ap"), ["/h/work/api"]);
});

test("AC7 recents per machine: <machine>:<folder> keys are that machine's, plain paths this one's", () => {
  assert.deepEqual(recentKey("/h/a"), { machine: null, folder: "/h/a" });
  assert.deepEqual(recentKey("desk:/home/d/api"), { machine: "desk", folder: "/home/d/api" });
  assert.equal(recentKey("junk"), null);
  const hist = ["desk:/home/d/api", "/h/a", "box:/x", "desk:/home/d/web", "/h/b"];
  assert.deepEqual(recentFolders(hist, ["/h/run"]), ["/h/a", "/h/b", "/h/run"]);
  assert.deepEqual(recentFolders(hist, ["/home/d/run"], "desk"), ["/home/d/api", "/home/d/web", "/home/d/run"]);
  // a run started on desk is remembered under its machine and read back there only
  let p = parsePrefs("{}");
  p = remember(p, { kind: "issue", profile: {}, repo: "/h/a", drafts: "herdr" });
  p = remember(p, { kind: "issue", profile: {}, repo: "desk:/home/d/api", drafts: "herdr" });
  assert.deepEqual(p.folders, ["desk:/home/d/api", "/h/a"]);
  assert.deepEqual(recentFolders(p.folders, [], "desk"), ["/home/d/api"]);
  assert.deepEqual(recentFolders(p.folders, []), ["/h/a"]);
});

test("AC7 recents are capped per machine: runs on desk never push this computer's out", () => {
  let p = parsePrefs("{}");
  for (let i = 0; i < 3; i++) p = remember(p, { kind: "issue", profile: {}, repo: `/h/p${i}`, drafts: "herdr" });
  for (let i = 0; i < 12; i++) p = remember(p, { kind: "issue", profile: {}, repo: `desk:/home/d/p${i}`, drafts: "herdr" });
  assert.deepEqual(recentFolders(p.folders, []), ["/h/p2", "/h/p1", "/h/p0"], "this computer's recents kept");
  assert.equal(recentFolders(p.folders, [], "desk").length, 8, "desk's capped at RECENT_MAX");
  assert.equal(recentFolders(p.folders, [], "desk")[0], "/home/d/p11");
  assert.equal(p.folders.length, 11);
});

test("AC3 the list is the chosen machine's only: its spaces, then its recents", () => {
  const spaces = spaceFolders([sp("s1", "skills", "/h/skills"), sp("desk/s2", "api", "/home/d/api", "desk")], none);
  const here = listFolders({ spaces, recents: ["/h/skills", "/h/old"] });
  assert.deepEqual(here.map((e) => [e.folder, e.machine]), [["/h/skills", null], ["/h/old", null]]);
  const desk = listFolders({ spaces, recents: ["/home/d/api", "/home/d/web"], machine: "desk" });
  assert.deepEqual(desk.map((e) => [e.folder, e.machine, e.space]), [["/home/d/api", "desk", "desk/s2"], ["/home/d/web", "desk", null]]);
  // scanned folders found on desk are desk's
  assert.deepEqual(matchFolders("we", desk, ["/home/d/website"], 20, "/home/d", "desk").map((e) => [e.folder, e.machine]),
    [["/home/d/web", "desk"], ["/home/d/website", "desk"]]);
  // a typed path is on the chosen machine, "~" its home
  assert.deepEqual(literalFolder("~/x", "/home/d", "desk"), { folder: "/home/d/x", name: "x", space: null, machine: "desk", typed: true });
  assert.equal(tilde("/home/d/api", "/home/d"), "~/api");
});

test("AC1 the machine chips: this computer and each available machine; none with no other machine", () => {
  const ms = [{ name: "desk", layout: "sheet" }, { name: "old", layout: "unavailable" }, { name: "box" }, { layout: "x" }];
  assert.deepEqual(machineChips(ms), [null, "desk", "box"], "unavailable hidden, not greyed");
  assert.deepEqual(machineChips([]), [], "no other machine: no row");
  assert.deepEqual(machineChips([{ name: "old", layout: "unavailable" }]), [], "only unavailable ones: no row");
  assert.deepEqual(machineChips([], "desk"), [null, "desk"], "a machine asked for keeps its chip");
  assert.deepEqual(machineChips([{ name: "desk" }, { name: "box", layout: "unavailable" }], "box"), [null, "desk"], "an unavailable machine asked for gets no chip");
});

test("AC2 the machine on open: the prefilled folder's, else the focused space's, else this computer", () => {
  const chips = [null, "desk", "box"];
  assert.equal(pickMachine("box", "desk", chips), "box");
  assert.equal(pickMachine(null, "desk", chips), null, "a prefilled folder on this computer");
  assert.equal(pickMachine(undefined, "desk", chips), "desk");
  assert.equal(pickMachine(undefined, "gone", chips), null, "a focused space on a machine not offered");
  assert.equal(pickMachine(undefined, null, chips), null);
  assert.equal(pickMachine(undefined, "desk", []), null);
});

test("a word is a path match only as a substring; scattered letters along a path are not", () => {
  const e = (folder) => ({ folder, name: folder.split("/").at(-1), space: "x", machine: null });
  const entries = [e("/h/projects/photo-site"), e("/h/projects/api"), e("/h/projects/web")];
  assert.deepEqual(matchFolders("po", entries, [], 20, "/h").map((x) => x.folder), ["/h/projects/photo-site"]);
  assert.equal(matchFolders("projects", entries, [], 20, "/h").length, 3, "a path word still finds them");
});

test("another machine's spaces: their own ids, and spaceAt/newSpaceId per machine", () => {
  assert.equal(ownId("desk/sp-skills", "desk"), "sp-skills");
  assert.equal(ownId("sp-skills", null), "sp-skills");
  const open = [{ id: "desk/sp-skills", folder: "/h/proj/skills", machine: "desk" }];
  assert.equal(spaceAt("/h/proj/skills", open, [], "desk"), "desk/sp-skills");
  assert.equal(spaceAt("/h/proj/skills", open, []), null, "not this machine's");
  assert.equal(newSpaceId("/h/work/skills", open, "desk"), "sp-skills-work");
  assert.equal(newSpaceId("/h/work/skills", open), "sp-skills", "another machine's ids do not clash here");
});

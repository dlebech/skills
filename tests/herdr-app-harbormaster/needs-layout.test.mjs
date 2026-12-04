import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const filter = fileURLToPath(new URL("../../herdr-app/needs-layout.jq", import.meta.url));
const jq = (doc) => JSON.parse(execFileSync("jq", ["-f", filter], { input: JSON.stringify(doc) }));
const block = (id, mod, props) => ({ id, type: "block", content: { mod, ...(props ? { props } : {}) } });
const side = (id, part, size) => ({ id, type: "block", ...(size ? { size } : {}), content: { mod: "sheet-side", props: { part } } });
const all = (node) => [node, ...(node.children ?? []).flatMap(all)];
const ids = (doc) => all(doc).map((n) => n.id);
const sheetSpaces = { mod: "sheet-side", props: { part: "spaces" } };
const lists = (doc) => all(doc).find((n) => n.id === "sidebar-lists").children;

// A trimmed copy of Herdr's sheet main (ids, mods, sizes and option kinds as Herdr ships them),
// with options holding arrays of numbers (which once crashed the calm transform).
const sheetMain = () => ({
  id: "root", type: "row", preview: "mods/sheet-tabs/preview.svg",
  options: {
    pane_gaps: { default: true, size: 8, corners: { radius: 11, radii: [11, 11, 11, 11] } },
    space_marks: { default: "dots", choices: ["dots", "none"] },
    helpers: { default: true, padding: [4, 8, 4, 8] },
    sidebar_button: { default: true, traffic_lights: [12, 12] },
  },
  terminal_padding: [6, 18],
  children: [
    { id: "sidebar", type: "column", size: { px: 268 }, min: 44, children: [
      side("sidebar-top", "top", { px: 46 }),
      { id: "sidebar-lists", type: "column", divider: { content: { mod: "sheet-side", props: { part: "divider" } }, px: 1 }, children: [
        { ...side("spaces", "spaces", { weight: 1 }), min: 90 },
        { ...side("agents", "agents", { weight: 1 }), min: 90 },
      ] },
      side("sidebar-footer", "foot", { px: 32 }),
    ] },
    { id: "work", type: "column", children: [
      { id: "tabs", type: "block", size: { px: 46 }, content: { mod: "sheet-tabs" } },
      { id: "work-body", type: "row", children: [
        { id: "sheet-left-margin", type: "row", size: { px: 8 }, children: [] },
        { id: "sheet", type: "row", corners: { radii: [11, 11, 11, 11] }, children: [
          { id: "main", type: "block", content: { tab: "active", pane: { gap: 1, border: { width: 1, color: "background" },
            focus: { width: 1, color: "accent" }, veil: 0.15, lone: true,
            header: { content: { mod: "sheet-pane" }, program_background: true, height: 32 } } } },
          { id: "panel", type: "column", size: { px: 368 }, min: 280, children: [
            { id: "panel-body", type: "stack", children: [
              { id: "files", type: "block", content: { mod: "files", props: { bare: true } } },
              { id: "changes", type: "block", content: { mod: "changes", props: { bare: true } } },
            ] },
          ] },
        ] },
        { id: "sheet-right-margin", type: "row", size: { px: 8 }, children: [] },
      ] },
      { id: "work-bottom", type: "row", size: { px: 8 }, children: [] },
    ] },
  ],
});

test("the calm transform gives Herdr's sheet main a Crew, drops Agents, keeps Spaces below Crew, everything else kept", () => {
  const doc = sheetMain();
  const out = jq(doc);
  assert.deepEqual(lists(out), [
    { id: "crew", type: "block", size: { weight: 1 }, min: 90, content: { mod: "harbormaster", props: { role: "crew", needs: "box" } } },
    { id: "spaces", type: "block", size: { weight: 0.5 }, min: 90, content: sheetSpaces },
  ]);
  const want = structuredClone(doc);
  want.children[0].children[1].children = lists(out);
  assert.deepEqual(out, want);
  assert.deepEqual(jq(out), out);
});

test("a Crew block already there is used, and Spaces moves just after it", () => {
  const doc = sheetMain();
  doc.children[0].children[1].children.splice(1, 0, block("crew", "harbormaster", { role: "crew" }));
  const out = jq(doc);
  assert.deepEqual(lists(out).map((c) => c.id), ["crew", "spaces"]);
  assert.equal(lists(out)[0].content.props.needs, "box");
  assert.equal(all(out).filter((n) => n.content?.mod === "harbormaster").length, 1);
});

test("only a container the Agents block left empty is dropped", () => {
  const out = jq({ id: "root", type: "row", children: [
    { id: "a", type: "column", children: [side("spaces", "spaces"), block("crew", "harbormaster", { role: "crew" }), { id: "spacer", type: "column", children: [] }] },
    { id: "b", type: "column", children: [side("spaces-b", "spaces"), { id: "ag", type: "column", children: [side("agents", "agents")] }] },
  ] });
  const got = ids(out);
  assert.ok(got.includes("spacer"));
  assert.equal(got.includes("ag"), false);
  assert.ok(got.includes("spaces-b"));
});

// install.sh against a stub herdr-app: layout.clone copies Herdr's main from a fixture.
const install = fileURLToPath(new URL("../../herdr-app/install.sh", import.meta.url));

function sandbox(cloneSource = sheetMain()) {
  const dir = mkdtempSync(join(tmpdir(), "install-test-"));
  const home = join(dir, "home"), bin = join(dir, "bin");
  mkdirSync(join(home, "layouts"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(dir, "herdr-main.json"), typeof cloneSource === "string" ? cloneSource : JSON.stringify(cloneSource));
  writeFileSync(join(bin, "herdr-app"), `#!/usr/bin/env bash
case "$1" in
  do) if [ "$2" = layout.clone ]; then
        echo x >> "${dir}/clones"
        [ -e "${dir}/refuse" ] && { echo "layout name is taken" >&2; exit 1; }
        cp "${dir}/herdr-main.json" "$HERDR_APP_HOME/layouts/harbormaster-main.json"
      fi ;;
esac
exit 0
`);
  chmodSync(join(bin, "herdr-app"), 0o755);
  const env = { ...process.env, HERDR_APP_HOME: home, PATH: `${bin}:${process.env.PATH}` };
  const run = () => execFileSync("bash", [install], { env, encoding: "utf8" });
  const file = (n) => join(home, "layouts", n);
  const read = (n) => JSON.parse(readFileSync(file(n), "utf8"));
  const setClone = (doc) => writeFileSync(join(dir, "herdr-main.json"), typeof doc === "string" ? doc : JSON.stringify(doc));
  const refuseClone = (on = true) => on ? writeFileSync(join(dir, "refuse"), "") : rmSync(join(dir, "refuse"), { force: true });
  const clones = () => existsSync(join(dir, "clones")) ? readFileSync(join(dir, "clones"), "utf8").trim().split("\n").length : 0;
  return { home, env, run, file, read, setClone, refuseClone, clones };
}

test("install: a fresh clone of the sheet main becomes calm, and a second install changes nothing", () => {
  const s = sandbox();
  assert.match(s.run(), /made harbormaster-main the calm layout/);
  const main = s.read("harbormaster-main.json");
  assert.deepEqual(lists(main).map((c) => c.id), ["crew", "spaces"]);
  assert.equal(lists(main)[0].content.props.needs, "box");
  assert.deepEqual(lists(main)[1].content, sheetSpaces);
  assert.equal(main.preview, "mods/sheet-tabs/preview.svg");
  const bytes = readFileSync(s.file("harbormaster-main.json"), "utf8");
  assert.doesNotMatch(s.run(), /made harbormaster-main/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
});

test("install: a calm main the user has edited is left byte for byte alone", () => {
  const s = sandbox();
  s.run();
  const main = s.read("harbormaster-main.json");
  const col = lists(main);
  col[0].size = { weight: 3 };
  col.unshift(col.pop());                                       // Spaces moved first
  col.push({ ...side("agents", "agents", { weight: 1 }), min: 90 }); // Agents added back on purpose
  writeFileSync(s.file("harbormaster-main.json"), JSON.stringify(main, null, 2) + "\n");
  const bytes = readFileSync(s.file("harbormaster-main.json"), "utf8");
  s.run();
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
});

test("install: removes harbormaster-needs only when it is ours (hn-root)", () => {
  const s = sandbox();
  writeFileSync(s.file("harbormaster-needs.json"), JSON.stringify({ id: "hn-root", type: "row", children: [] }));
  writeFileSync(s.file("harbormaster-needs.svg"), "<svg/>");
  s.run();
  assert.equal(existsSync(s.file("harbormaster-needs.json")), false);
  assert.equal(existsSync(s.file("harbormaster-needs.svg")), false);
  writeFileSync(s.file("harbormaster-needs.json"), JSON.stringify({ id: "mine", type: "row", children: [] }));
  s.run();
  assert.equal(s.read("harbormaster-needs.json").id, "mine");
});

test("install: removes board.js of an earlier version from the mod", () => {
  const s = sandbox();
  s.run();                                      // an earlier install's mod folder
  writeFileSync(join(s.home, "mods", "harbormaster", "board.js"), "// old");
  s.run();
  assert.equal(existsSync(join(s.home, "mods", "harbormaster", "board.js")), false);
  assert.ok(existsSync(join(s.home, "mods", "harbormaster", "main.js")));
});

test("install: removes harbormaster-board only when it is ours (hb-root)", () => {
  const s = sandbox();
  writeFileSync(s.file("harbormaster-board.json"), JSON.stringify({ id: "hb-root", type: "row", children: [] }));
  writeFileSync(s.file("harbormaster-board.svg"), "<svg/>");
  assert.match(s.run(), /removed the harbormaster-board layout/);
  assert.equal(existsSync(s.file("harbormaster-board.json")), false);
  assert.equal(existsSync(s.file("harbormaster-board.svg")), false);
  writeFileSync(s.file("harbormaster-board.json"), JSON.stringify({ id: "mine", type: "row", children: [] }));
  writeFileSync(s.file("harbormaster-board.svg"), "<svg/>");
  assert.doesNotMatch(s.run(), /harbormaster-board/);
  assert.equal(s.read("harbormaster-board.json").id, "mine");
  assert.ok(existsSync(s.file("harbormaster-board.svg")));
});

test("install: removes the harbor3d copy only when it is ours (package.json named harbor3d)", () => {
  const s = sandbox();
  const h3 = join(s.home, "harbor3d");
  mkdirSync(join(h3, "public"), { recursive: true });
  writeFileSync(join(h3, "package.json"), JSON.stringify({ name: "harbor3d" }));
  writeFileSync(join(h3, "public", "index.html"), "<html/>");
  assert.match(s.run(), /removed the Harbor 3D copy/);
  assert.equal(existsSync(h3), false);
  mkdirSync(h3);
  writeFileSync(join(h3, "package.json"), JSON.stringify({ name: "my-own" }));
  assert.doesNotMatch(s.run(), /Harbor 3D copy/);
  assert.equal(JSON.parse(readFileSync(join(h3, "package.json"), "utf8")).name, "my-own");
});

test("install: a refused fresh clone dies with Herdr's reason", () => {
  const s = sandbox();
  s.refuseClone();
  const r = spawnSync("bash", [install], { env: s.env, encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /layout\.clone did not create layouts\/harbormaster-main\.json \(Herdr said: layout name is taken\)/);
});

test("install: when jq fails on the calm transform, its error is shown, not 'no Crew block'", () => {
  const s = sandbox("{ not json");
  const r = spawnSync("bash", [install], { env: s.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /could not make harbormaster-main calm: jq failed on it \(its error is above\); left unchanged/);
  assert.match(r.stderr, /jq: error|parse error/);
  assert.doesNotMatch(r.stderr, /no Crew block/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), "{ not json");
});

test("install: a clone with no Agents list to put Crew above says so and leaves it unchanged", () => {
  const s = sandbox({ id: "root", type: "row", children: [side("spaces", "spaces")] });
  const r = spawnSync("bash", [install], { env: s.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /harbormaster-main has no Crew block \(and no Agents list to add it above\); left unchanged/);
  assert.deepEqual(s.read("harbormaster-main.json"), { id: "root", type: "row", children: [side("spaces", "spaces")] });
});

// A harbormaster-main an earlier install cloned from Herdr's main before the sheet redesign
// (the old "agents" / "spaces" mods, no sheet-side block), already made calm back then.
const preSheetMain = { id: "root", type: "row", children: [{ id: "sidebar", type: "column", children: [
  block("brand", "workspace-chrome"),
  { id: "crew", type: "block", size: { weight: 1 }, content: { mod: "harbormaster", props: { role: "crew", needs: "box" } } },
  { id: "spaces", type: "block", size: { weight: 0.5 }, min: 90, content: { mod: "spaces" } }] }] };
const oldClone = () => {
  const s = sandbox();
  const bytes = JSON.stringify(preSheetMain, null, 2) + "\n";
  writeFileSync(s.file("harbormaster-main.json"), bytes);
  mkdirSync(s.file(".state"));
  writeFileSync(s.file(".state/harbormaster-main.json"), '{"file":"x"}');
  return { s, bytes };
};
const herdrIsSheet = (s) => writeFileSync(s.file("main.json"), JSON.stringify(sheetMain()));

test("install: an old-style clone is rebuilt once from the sheet main, the old file and its saved state kept aside", () => {
  const { s, bytes } = oldClone();
  herdrIsSheet(s);
  writeFileSync(s.file("harbormaster-main.json.old"), "an older one");
  writeFileSync(s.file(".state/harbormaster-main.json.old"), "older state");
  const out = s.run();
  assert.match(out, /rebuilt harbormaster-main from Herdr's current main and made it calm .*the old file is harbormaster-main\.json\.old\.2, its saved state \.state\/harbormaster-main\.json\.old\.2\)/);
  assert.doesNotMatch(out, /made harbormaster-main the calm layout/);
  assert.equal(readFileSync(s.file("harbormaster-main.json.old"), "utf8"), "an older one");
  assert.equal(readFileSync(s.file("harbormaster-main.json.old.2"), "utf8"), bytes);
  assert.equal(existsSync(s.file(".state/harbormaster-main.json")), false);
  assert.equal(readFileSync(s.file(".state/harbormaster-main.json.old"), "utf8"), "older state");
  assert.equal(readFileSync(s.file(".state/harbormaster-main.json.old.2"), "utf8"), '{"file":"x"}');
  const main = s.read("harbormaster-main.json");
  assert.deepEqual(lists(main).map((c) => c.id), ["crew", "spaces"]);
  assert.equal(lists(main)[0].content.props.needs, "box");
  assert.deepEqual(lists(main)[1].content, sheetSpaces);
  // the user resizes Crew; later installs never redo it
  lists(main)[0].size = { weight: 3 };
  writeFileSync(s.file("harbormaster-main.json"), JSON.stringify(main));
  const after = readFileSync(s.file("harbormaster-main.json"), "utf8");
  const clones = s.clones();
  assert.doesNotMatch(s.run(), /rebuilt|made harbormaster-main/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), after);
  assert.equal(s.clones(), clones);
  assert.equal(existsSync(s.file("harbormaster-main.json.old.3")), false);
});

test("install: when the rebuild's clone is refused, the old layout and its saved state come back and install goes on", () => {
  const { s, bytes } = oldClone();
  herdrIsSheet(s);
  s.refuseClone();
  const r = spawnSync("bash", [install], { env: s.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /could not clone Herdr's main to rebuild harbormaster-main.*kept it as it was \(Herdr said: layout name is taken\); switch away from harbormaster-main \(or close it\) and run install\.sh again, or delete it to clone afresh/);
  assert.doesNotMatch(r.stdout, /rebuilt/);
  assert.match(r.stdout, /bound ctrl-shift-h|no keys\.json yet/);   // step 3 still ran
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
  assert.equal(readFileSync(s.file(".state/harbormaster-main.json"), "utf8"), '{"file":"x"}');
  assert.equal(existsSync(s.file("harbormaster-main.json.old")), false);
  assert.equal(existsSync(s.file(".state/harbormaster-main.json.old")), false);
  s.refuseClone(false);
  assert.match(s.run(), /rebuilt harbormaster-main/);
});

test("install: without layouts/main.json an old-style clone is left alone, with no probe clone", () => {
  const { s, bytes } = oldClone();
  assert.doesNotMatch(s.run(), /rebuilt/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
  assert.equal(existsSync(s.file("harbormaster-main.json.old")), false);
  assert.equal(s.clones(), 0);
});

test("install: an old-style clone while layouts/main.json is the old design too is left alone", () => {
  const { s, bytes } = oldClone();
  writeFileSync(s.file("main.json"), JSON.stringify({ id: "root", type: "row", children: [block("spaces", "spaces"), block("agents", "agents")] }));
  assert.doesNotMatch(s.run(), /rebuilt/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
  assert.equal(s.clones(), 0);
});

test("install: a sheet-form harbormaster-main is never rebuilt", () => {
  const s = sandbox();
  s.run();
  herdrIsSheet(s);
  const bytes = readFileSync(s.file("harbormaster-main.json"), "utf8");
  assert.doesNotMatch(s.run(), /rebuilt/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
  assert.equal(s.clones(), 1);
  assert.equal(existsSync(s.file("harbormaster-main.json.old")), false);
});

test("install: a rebuild whose calm transform fails says so and names the old file", () => {
  const { s } = oldClone();
  herdrIsSheet(s);
  s.setClone("{ not json");
  const r = spawnSync("bash", [install], { env: s.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /could not make harbormaster-main calm: jq failed on it .*; it was rebuilt from Herdr's current main, the old file is harbormaster-main\.json\.old, its saved state \.state\/harbormaster-main\.json\.old$/m);
  assert.doesNotMatch(r.stdout, /rebuilt/);
  assert.doesNotMatch(r.stderr, /no Crew block|left unchanged/);
});

test("install: when only the layout's .old is taken, the layout and its saved state share the next suffix", () => {
  const { s, bytes } = oldClone();
  herdrIsSheet(s);
  writeFileSync(s.file("harbormaster-main.json.old"), "an older one");
  assert.match(s.run(), /the old file is harbormaster-main\.json\.old\.2, its saved state \.state\/harbormaster-main\.json\.old\.2\)/);
  assert.equal(readFileSync(s.file("harbormaster-main.json.old.2"), "utf8"), bytes);
  assert.equal(readFileSync(s.file(".state/harbormaster-main.json.old.2"), "utf8"), '{"file":"x"}');
  assert.equal(existsSync(s.file(".state/harbormaster-main.json.old")), false);
});

test("install: an earlier-form harbormaster-main that was never made calm, with no sheet main.json, is left unchanged with a note", () => {
  const notCalm = structuredClone(preSheetMain);
  delete notCalm.children[0].children[1].content.props.needs;
  notCalm.children[0].children.push(block("agents", "agents"));
  const s = sandbox();
  const bytes = JSON.stringify(notCalm, null, 2) + "\n";
  writeFileSync(s.file("harbormaster-main.json"), bytes);
  const r = spawnSync("bash", [install], { env: s.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /harbormaster-main is from Herdr's earlier main .*left unchanged\. Delete it and run install\.sh again once Herdr's main is the sheet design/);
  assert.doesNotMatch(r.stdout, /made harbormaster-main|rebuilt/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
  assert.equal(s.clones(), 0);
});

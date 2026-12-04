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
const all = (node) => [node, ...(node.children ?? []).flatMap(all)];

const main = {
  id: "root", type: "row", children: [{
    id: "sidebar", type: "column", children: [
      block("brand", "workspace-chrome"),
      { id: "lists", type: "column", children: [
        block("spaces", "spaces"), block("spaces2", "spaces"),
        block("crew", "harbormaster", { role: "crew" }),
        { id: "only-agents", type: "column", children: [block("agents", "agents")] },
      ] },
    ],
  }],
};

const picker = (id = "spaces-picker") => ({ id, type: "block", size: { px: 34 }, content: { mod: "harbormaster", props: { role: "spaces" } } });
const spacesBlock = (id) => ({ id, type: "block", size: { weight: 0.5 }, min: 90, content: { mod: "spaces" } });
const jqPicker = (doc) => JSON.parse(execFileSync("jq", ["--argjson", "pickerOnly", "true", "-f", filter], { input: JSON.stringify(doc) }));

test("the calm transform drops agents and what they leave empty, keeps Herdr's Spaces, gives Crew the rest", () => {
  const out = jq(main), nodes = all(out);
  assert.equal(out.id, "root");
  assert.equal(nodes.filter((n) => n.content?.mod === "agents").length, 0);
  assert.equal(nodes.some((n) => n.id === "only-agents"), false);
  assert.equal(nodes.some((n) => n.content?.props?.role === "spaces"), false);
  const lists = nodes.find((n) => n.id === "lists");
  assert.deepEqual(lists.children.map((c) => c.id), ["spaces2", "crew", "spaces"]);
  assert.deepEqual(lists.children[2].size, { weight: 0.5 }); // the first Spaces block moved after Crew and sized
  assert.equal(lists.children[2].min, 90);
  assert.deepEqual(lists.children[0].size, undefined); // the second one is the user's
  assert.deepEqual(lists.children[1].size, { weight: 1 });
  assert.equal(lists.children[1].content.props.needs, "box");
});

test("only a container the Agents block left empty is dropped", () => {
  const out = jq({ id: "root", type: "row", children: [
    { id: "a", type: "column", children: [block("spaces", "spaces"), block("crew", "harbormaster", { role: "crew" }), { id: "spacer", type: "column", children: [] }] },
    { id: "b", type: "column", children: [block("spaces-b", "spaces"), { id: "ag", type: "column", children: [block("agents", "agents")] }] },
  ] });
  const ids2 = all(out).map((n) => n.id);
  assert.ok(ids2.includes("spacer"));
  assert.equal(ids2.includes("ag"), false);
  assert.ok(ids2.includes("spaces-b"));
});

test("a picker of an earlier install becomes Herdr's Spaces block in its place, nothing else changes", () => {
  const old = { id: "root", type: "row", children: [{ id: "sidebar", type: "column", children: [
    block("brand", "workspace-chrome"), { ...block("crew", "harbormaster", { role: "crew", needs: "box" }), size: { weight: 3 } },
    block("mine", "my-own-mod"), picker(), block("footer", "workspace-chrome")] }] };
  const out = jqPicker(old);
  const want = structuredClone(old);
  want.children[0].children[3] = spacesBlock("spaces");
  assert.deepEqual(out, want);
  assert.deepEqual(jqPicker(out), out);
});

test("the picker's replacement takes spaces-2 when the id spaces is taken", () => {
  const out = jqPicker({ id: "root", type: "column", children: [block("spaces", "spaces"), picker()] });
  assert.deepEqual(out.children.map((c) => [c.id, c.content.mod]), [["spaces", "spaces"], ["spaces-2", "spaces"]]);
});

test("a layout without the picker is left as it is by the swap", () => {
  assert.deepEqual(jqPicker(main), main);
});

test("running it again on its own output changes nothing", () => {
  const fresh = { id: "root", type: "column", children: [block("spaces", "spaces"), block("crew", "harbormaster", { role: "crew" }), block("agents", "agents")] };
  const once = jq(fresh);
  assert.deepEqual(once.children.map((c) => c.id), ["crew", "spaces"]);
  assert.deepEqual(jq(once), once);
});

// install.sh against a stub herdr-app: layout.clone copies Herdr's main from a fixture.
const install = fileURLToPath(new URL("../../herdr-app/install.sh", import.meta.url));
const herdrMain = { id: "root", type: "row", children: [{ id: "sidebar", type: "column", children: [
  block("brand", "workspace-chrome"), block("spaces", "spaces"), block("agents", "agents")] }] };

function sandbox(cloneSource = herdrMain) {
  const dir = mkdtempSync(join(tmpdir(), "install-test-"));
  const home = join(dir, "home"), bin = join(dir, "bin");
  mkdirSync(join(home, "layouts"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(dir, "herdr-main.json"), JSON.stringify(cloneSource));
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
  return { home, env, run, file, read, setClone, refuseClone, clones: () => cloneCount(dir) };
}
const ids = (doc) => all(doc).map((n) => n.id);
const cloneCount = (dir) => existsSync(join(dir, "clones")) ? readFileSync(join(dir, "clones"), "utf8").trim().split("\n").length : 0;

test("install: a fresh main is Herdr's main made calm, and a second install changes nothing", () => {
  const s = sandbox();
  s.run();
  const main = s.read("harbormaster-main.json");
  assert.equal(main.id, "root");
  assert.deepEqual(ids(main).filter((i) => ["crew", "spaces-picker", "agents", "spaces"].includes(i)), ["crew", "spaces"]);
  assert.deepEqual(all(main).find((n) => n.id === "spaces").content, { mod: "spaces" });
  assert.equal(all(main).find((n) => n.id === "crew").content.props.needs, "box");
  const bytes = readFileSync(s.file("harbormaster-main.json"), "utf8");
  s.run();
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
  assert.equal(existsSync(s.file("harbormaster-needs.json")), false);
});

test("install: an older main (Crew above Agents) is upgraded in place, keeping the user's other blocks", () => {
  const s = sandbox();
  const old = { id: "root", type: "row", children: [{ id: "sidebar", type: "column", children: [
    block("brand", "workspace-chrome"), block("mine", "my-own-mod"), block("spaces", "spaces"),
    block("crew", "harbormaster", { role: "crew" }), block("agents", "agents")] }] };
  writeFileSync(s.file("harbormaster-main.json"), JSON.stringify(old));
  s.run();
  const main = s.read("harbormaster-main.json");
  assert.deepEqual(main.children[0].children.map((c) => c.id), ["brand", "mine", "crew", "spaces"]);
  assert.equal(main.children[0].children[2].content.props.needs, "box");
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

test("install: a calm main the user has edited is left byte for byte alone", () => {
  const s = sandbox();
  s.run();
  const main = s.read("harbormaster-main.json");
  const col = main.children[0].children;
  col.find((c) => c.id === "crew").size = { weight: 3 };
  col.unshift(col.pop());                       // Crew moved first
  col.push(block("agents", "agents"));          // Agents added back on purpose
  writeFileSync(s.file("harbormaster-main.json"), JSON.stringify(main, null, 2) + "\n");
  const bytes = readFileSync(s.file("harbormaster-main.json"), "utf8");
  s.run();
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
});

test("install: a calm main with the #51 picker gets Herdr's Spaces block in its place, once", () => {
  const s = sandbox();
  s.run();
  const main = s.read("harbormaster-main.json");
  const col = main.children[0].children;
  col.find((c) => c.id === "crew").size = { weight: 3 };
  col.splice(col.findIndex((c) => c.id === "spaces"), 1);
  col.push(picker());
  writeFileSync(s.file("harbormaster-main.json"), JSON.stringify(main, null, 2) + "\n");
  assert.match(s.run(), /replaced the Spaces picker/);
  const after = s.read("harbormaster-main.json").children[0].children;
  assert.deepEqual(after.map((c) => c.id), ["brand", "crew", "spaces"]);
  assert.deepEqual(after[1].size, { weight: 3 });
  assert.deepEqual(after[2].content, { mod: "spaces" });
  assert.doesNotMatch(s.run(), /replaced the Spaces picker/);
});

// Herdr's "sheet" main (0.1.20): sheet-side blocks with props.part, sheet-tabs, a sheet work area,
// options with arrays of numbers (which once crashed the calm transform).
const side = (id, part, size) => ({ id, type: "block", ...(size ? { size } : {}), content: { mod: "sheet-side", props: { part } } });
const sheetMain = () => ({
  id: "root", type: "row", options: { pane_gaps: { size: 8, corners: { radii: [11, 11, 11, 11] } } },
  terminal_padding: [6, 18], preview: "mods/sheet-tabs/preview.svg", children: [
    { id: "sidebar", type: "column", size: { px: 268 }, min: 44, children: [
      side("sidebar-top", "top", { px: 46 }),
      { id: "sidebar-lists", type: "column", children: [
        { ...side("spaces", "spaces", { weight: 1 }), min: 90 },
        { ...side("agents", "agents", { weight: 1 }), min: 90 },
      ] },
      side("sidebar-footer", "foot", { px: 32 }),
    ] },
    { id: "work", type: "column", children: [
      { id: "tabs", type: "block", size: { px: 46 }, content: { mod: "sheet-tabs" } },
      { id: "sheet", type: "row", children: [{ id: "main", type: "block", content: { tab: "active" } }] },
    ] },
  ],
});
// A trimmed copy of the real sheet main's full shape (ids, mods, sizes and option kinds as Herdr ships them).
const realSheetMain = () => ({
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
const jqCrew = (doc) => JSON.parse(execFileSync("jq", ["--argjson", "addCrew", "true", "-f", filter], { input: JSON.stringify(doc) }));
const sheetSpaces = { mod: "sheet-side", props: { part: "spaces" } };
const lists = (doc) => all(doc).find((n) => n.id === "sidebar-lists").children;

test("sheet form: Crew above sheet-side agents is made calm like the old form", () => {
  const doc = sheetMain();
  doc.children[0].children[1].children.splice(1, 0, block("crew", "harbormaster", { role: "crew" }));
  const out = jq(doc);
  assert.deepEqual(lists(out).map((c) => c.id), ["crew", "spaces"]);
  assert.deepEqual(lists(out)[1].content, sheetSpaces);
  assert.deepEqual(lists(out)[1].size, { weight: 0.5 });
  assert.equal(lists(out)[1].min, 90);
  assert.equal(lists(out)[0].content.props.needs, "box");
  assert.deepEqual(lists(out)[0].size, { weight: 1 });
  assert.equal(all(out).some((n) => n.content?.props?.part === "agents"), false);
  // the rest of Herdr's main is untouched
  assert.deepEqual(out.options, doc.options);
  assert.deepEqual(out.terminal_padding, doc.terminal_padding);
  assert.equal(out.preview, doc.preview);
  assert.deepEqual(out.children[1], doc.children[1]);
  assert.deepEqual(ids(out).filter((i) => i.startsWith("sidebar-")), ["sidebar-top", "sidebar-lists", "sidebar-footer"]);
  assert.deepEqual(jq(out), out);
});

test("sheet form: the real main's full shape gets Crew and is made calm, everything else kept", () => {
  const doc = realSheetMain();
  const out = jqCrew(doc);
  assert.deepEqual(lists(out), [
    { id: "crew", type: "block", size: { weight: 1 }, min: 90, content: { mod: "harbormaster", props: { role: "crew", needs: "box" } } },
    { id: "spaces", type: "block", size: { weight: 0.5 }, min: 90, content: sheetSpaces },
  ]);
  const want = structuredClone(doc);
  want.children[0].children[1].children = lists(out);
  assert.deepEqual(out, want);
  assert.deepEqual(jqCrew(out), out);
  const sheetTest = (d) => execFileSync("jq", ["--argjson", "sheetTest", "true", "-f", filter], { input: JSON.stringify(d), encoding: "utf8" }).trim();
  assert.equal(sheetTest(doc), "true");
  assert.equal(sheetTest(herdrMain), "false");
});

test("addCrew leaves a layout with a Crew block of its own as the plain transform does", () => {
  assert.deepEqual(jqCrew(main), jq(main));
});

test("sheet form: a picker becomes the sheet-side Spaces block; an old layout keeps the spaces mod", () => {
  const doc = sheetMain();
  doc.children[0].children[1].children = [block("crew", "harbormaster", { role: "crew", needs: "box" }), picker()];
  const out = jqPicker(doc);
  assert.deepEqual(lists(out)[1], { id: "spaces", type: "block", size: { weight: 0.5 }, min: 90, content: sheetSpaces });
  const old = jqPicker({ id: "root", type: "column", children: [picker()] });
  assert.deepEqual(old.children[0].content, { mod: "spaces" });
});

test("install: a fresh clone of the sheet main becomes calm instead of being left unchanged", () => {
  const s = sandbox(realSheetMain());
  const out = s.run();
  assert.match(out, /made harbormaster-main the calm layout/);
  const main = s.read("harbormaster-main.json");
  assert.deepEqual(lists(main).map((c) => c.id), ["crew", "spaces"]);
  assert.equal(lists(main)[0].content.props.needs, "box");
  assert.deepEqual(lists(main)[1].content, sheetSpaces);
  assert.equal(main.preview, "mods/sheet-tabs/preview.svg");
});

const oldClone = () => {
  const s = sandbox();               // the stub clones the pre-sheet main first
  s.run();
  const bytes = readFileSync(s.file("harbormaster-main.json"), "utf8");
  mkdirSync(s.file(".state"));
  writeFileSync(s.file(".state/harbormaster-main.json"), '{"clicks":1}');
  return { s, bytes };
};
const toSheet = (s) => {
  writeFileSync(s.file("main.json"), JSON.stringify(realSheetMain()));
  s.setClone(realSheetMain());
};

test("install: an old-style clone is rebuilt once from the sheet main, the old file and its clicks kept aside", () => {
  const { s, bytes } = oldClone();
  toSheet(s);
  writeFileSync(s.file("harbormaster-main.json.old"), "an older one");
  const out = s.run();
  assert.match(out, /rebuilt harbormaster-main from Herdr's current main and made it calm .*the old file is harbormaster-main\.json\.old\.2\)/);
  assert.equal(readFileSync(s.file("harbormaster-main.json.old"), "utf8"), "an older one");
  assert.equal(readFileSync(s.file("harbormaster-main.json.old.2"), "utf8"), bytes);
  assert.equal(existsSync(s.file(".state/harbormaster-main.json")), false);
  assert.equal(readFileSync(s.file(".state/harbormaster-main.json.old"), "utf8"), '{"clicks":1}');
  const main = s.read("harbormaster-main.json");
  assert.deepEqual(lists(main).map((c) => c.id), ["crew", "spaces"]);
  assert.deepEqual(lists(main)[1].content, sheetSpaces);
  // the user resizes Crew; later installs never redo it
  lists(main)[0].size = { weight: 3 };
  writeFileSync(s.file("harbormaster-main.json"), JSON.stringify(main));
  const after = readFileSync(s.file("harbormaster-main.json"), "utf8");
  const clones = s.clones();
  assert.doesNotMatch(s.run(), /rebuilt/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), after);
  assert.equal(s.clones(), clones);
  assert.equal(existsSync(s.file("harbormaster-main.json.old.3")), false);
});

test("install: when the rebuild's clone is refused, the old layout and clicks come back and install goes on", () => {
  const { s, bytes } = oldClone();
  toSheet(s);
  s.refuseClone();
  const r = spawnSync("bash", [install], { env: s.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /could not clone Herdr's main to rebuild harbormaster-main.*kept it as it was \(Herdr said: layout name is taken\)/);
  assert.doesNotMatch(r.stdout, /rebuilt/);
  assert.match(r.stdout, /bound ctrl-shift-h|no keys\.json yet/);   // step 3 still ran
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
  assert.equal(readFileSync(s.file(".state/harbormaster-main.json"), "utf8"), '{"clicks":1}');
  assert.equal(existsSync(s.file("harbormaster-main.json.old")), false);
  assert.equal(existsSync(s.file(".state/harbormaster-main.json.old")), false);
  s.refuseClone(false);
  assert.match(s.run(), /rebuilt harbormaster-main/);
});

test("install: without layouts/main.json an old-style clone is left alone, with no probe clone", () => {
  const { s, bytes } = oldClone();
  s.setClone(realSheetMain());
  const clones = s.clones();
  assert.doesNotMatch(s.run(), /rebuilt/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
  assert.equal(existsSync(s.file("harbormaster-main.json.old")), false);
  assert.equal(s.clones(), clones);
});

test("install: an old-style clone while layouts/main.json is the old design too is left alone", () => {
  const { s, bytes } = oldClone();
  writeFileSync(s.file("main.json"), JSON.stringify(herdrMain));
  const clones = s.clones();
  assert.doesNotMatch(s.run(), /rebuilt/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), bytes);
  assert.equal(s.clones(), clones);
});

test("install: a refused fresh clone dies with Herdr's reason", () => {
  const s = sandbox();
  s.refuseClone();
  const r = spawnSync("bash", [install], { env: s.env, encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /layout\.clone did not create layouts\/harbormaster-main\.json \(Herdr said: layout name is taken\)/);
});

test("install: when jq fails on the calm transform, its error is shown, not 'no Crew block'", () => {
  const s = sandbox();
  s.setClone("{ not json");
  const r = spawnSync("bash", [install], { env: s.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /could not make harbormaster-main calm: jq failed on it \(its error is above\); left unchanged/);
  assert.match(r.stderr, /jq: error|parse error/);
  assert.doesNotMatch(r.stderr, /no Crew block/);
  assert.equal(readFileSync(s.file("harbormaster-main.json"), "utf8"), "{ not json");
});

test("install: a rebuild whose calm transform fails says so and names the old file", () => {
  const { s } = oldClone();
  writeFileSync(s.file("main.json"), JSON.stringify(realSheetMain()));
  s.setClone("{ not json");
  const r = spawnSync("bash", [install], { env: s.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /could not make harbormaster-main calm: jq failed on it .*rebuilt from Herdr's current main, the old file is harbormaster-main\.json\.old/);
  assert.doesNotMatch(r.stderr, /no Crew block/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from "node:fs";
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
  const refuseClone = () => writeFileSync(join(dir, "refuse"), "");
  return { home, env, run, file, read, refuseClone };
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

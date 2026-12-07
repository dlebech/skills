// The claims gallery (order, the run's media list and its captions) and the viewer's items.
// Run: node --import ./loader.mjs --test gallery.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { find } from "./gpui-stub.mjs";
import { parseProofMd } from "../../herdr-app/mods/harbormaster/proof.js";
import { parsePlanClaims, claimRows, whyNot } from "../../herdr-app/mods/harbormaster/claims.js";
import { galleryRow, galleryOrder, mediaOf, mediaItems, gallery, viewerOpened, refocusAfterViewer } from "../../herdr-app/mods/harbormaster/gallery.js";
import { viewerItems, itemIndex, viewer } from "../../herdr-app/mods/harbormaster/viewer.js";

const t = new Proxy({}, { get: () => "#888888" });
const rowsOf = (plan, md) => claimRows({ claims: parsePlanClaims(`## Claims\n${plan}`), md: parseProofMd(md), files: null, tier: { tier: 2 }, accepted: {}, outdated: {} }, {}, null, true);

const rows = rowsOf(`- C1 Proven one — kind ui
- C2 Failing one — kind ui
- C3 Docs one — kind docs
- C4 Retired one — outdated: replaced by C5
- C5 Unread one
- C6 Proven two — kind logic
`, `## C1 Proven one
Result: pass — shown
Shot: shared/proof/c1-a.png — the run pane
Shot: shared/proof/c1-b.png
Test: drag — pass
## C2 Failing one
Result: fail — the drop is lost
Shot: shared/proof/c2.png — after the drop
Clip: shared/proof/c2.mp4 — the drag
## C3 Docs one
Result: pass — written
Doc: docs/x.md#gallery — the paragraph
## C4 Retired one
Result: pass — old
Shot: shared/proof/c4.png — before
## C5 Unread one
Shot: shared/proof/c5.png
## C6 Proven two
Result: pass — tests
Test: order — pass
Test: empty — fail
`);

test("gallery order: worth a look, then pending, then accepted, then proven, each in plan order; outdated apart", () => {
  const g = rows.map((k) => galleryRow(k, true));
  const { shown, outdated } = galleryOrder(g);
  assert.deepEqual(shown.map((r) => r.id), ["C2", "C5", "C1", "C3", "C6"]);
  assert.deepEqual(outdated.map((r) => r.id), ["C4"]);
  const r = (id, state, worth = false, out = false) => ({ id, state, worth, outdated: out });
  const mixed = [r("C1", "proven"), r("C2", "pending"), r("C3", "proven"), r("C4", "accepted"), r("C5", "fail", true), r("C6", "outdated", false, true), r("C7", "pending")];
  assert.deepEqual(galleryOrder(mixed).shown.map((x) => x.id), ["C5", "C2", "C7", "C4", "C1", "C3"]);
});

test("a gallery row carries what the overlay draws, as plain data", () => {
  const [c1, c2, c3, c4, c5] = rows.map((k) => galleryRow(k, true));
  assert.deepEqual([c1.kind, c1.pill.text, c1.files, c1.captions["shared/proof/c1-a.png"]], ["ui", "proven", ["shared/proof/c1-a.png", "shared/proof/c1-b.png"], "the run pane"]);
  assert.deepEqual(c3.docs, [{ ref: "docs/x.md#gallery", caption: "the paragraph" }]);
  assert.equal(c2.why, "the drop is lost");
  assert.equal(c4.why, "outdated: replaced by C5");
  assert.match(c5.why, /no Result: line/);
  assert.deepEqual(JSON.parse(JSON.stringify(c2)), c2, "props survive a copy");
});

test("why not (claims.js): what would prove a claim nobody wrote up", () => {
  assert.equal(whyNot({ state: "unproven", needs: "a screenshot", why: "" }), "needs a screenshot");
  assert.equal(whyNot({ state: "proven", needs: "tests", why: "" }), null);
  assert.equal(whyNot({ state: "proven", needs: "tests", why: "4 tests" }), null, "a pass's words are not a why-not");
  assert.equal(whyNot({ state: "accepted", why: "undo works once" }), null);
  assert.equal(galleryRow(rows[0], true).why, null, "C1 proven: no why-not line");
});

test("the media list: every claim's shots and clips in gallery order, outdated last, captions kept", () => {
  const m = mediaItems(rows, true);
  assert.deepEqual(m.map((x) => `${x.claimId}:${x.rel.split("/").pop()}`), ["C2:c2.png", "C2:c2.mp4", "C5:c5.png", "C1:c1-a.png", "C1:c1-b.png", "C4:c4.png"]);
  assert.equal(m[1].caption, "the drag");
  assert.deepEqual(m[0], { rel: "shared/proof/c2.png", claimId: "C2", claimName: "Failing one", status: "fail", caption: "after the drop" });
  assert.equal(m[4].caption, "", "no caption: the viewer shows the file name");
  assert.deepEqual(mediaOf(rows.map((k) => galleryRow(k, true))), m);
});

test("viewer items: an old run's file names still work; a claim's file is found in the run's list", () => {
  assert.deepEqual(viewerItems({ files: ["a.png", "b.png"] }), [{ rel: "a.png" }, { rel: "b.png" }]);
  assert.deepEqual(viewerItems({}), []);
  const m = mediaItems(rows, true);
  assert.deepEqual(viewerItems({ items: m }), m);
  assert.equal(itemIndex(m, "C1", "shared/proof/c1-b.png"), 4);
  assert.equal(itemIndex(m, "C9", "shared/proof/c1-b.png"), 4, "another claim's file: wherever it is");
  assert.equal(itemIndex(m, "C1", "nope.png"), 0);
});

const texts = (e) => (e && typeof e === "object" && "kids" in e ? e.kids.flatMap(texts) : e == null ? [] : [String(e)]);

test("the viewer draws a claim's caption block, and an old run's file name without one", () => {
  const view = { media: new Map() };
  const m = mediaItems(rows, true);
  const el = viewer(view, t, { dir: "/r", items: m, index: 2, title: "acme/app" });
  const all = texts(el);
  assert.ok(all.includes("C5 · Unread one · can't read result"));
  assert.ok(all.includes("c5.png"), "no caption: the file name");
  assert.ok(all.includes("acme/app · 3/6"));
  const old = texts(viewer({ media: new Map() }, t, { dir: "/r", files: ["x/a.png", "x/b.png"], index: 1 }));
  assert.ok(old.includes("b.png") && old.includes("2/2"));
  view.viewIndex = 2;
  find(viewer(view, t, { dir: "/r", items: m, index: 1 }), "v-next").click(null, { notify() {} });
  assert.equal(view.viewIndex, 3);
});

test("a clip in the viewer's walk is a Play card, and is not copied for a preview", () => {
  const view = { media: new Map() };
  const m = mediaItems(rows, true);
  const el = viewer(view, t, { dir: "/r", items: m, index: 1 });
  assert.ok(texts(el).includes("C2 · Failing one · fail") && texts(el).includes("the drag"));
  assert.ok(texts(find(el, "v-play")).includes("▶ Play"));
  assert.ok(![...view.media.keys()].some((k) => k.endsWith(".mp4")));
});

test("the gallery: blocks in order, outdated folded under one line until clicked", () => {
  const view = { media: new Map() };
  const p = { dir: "/r", title: "Run", verdict: [{ text: "2 of 5 proven" }], rows: rows.map((k) => galleryRow(k, true)) };
  let el = gallery(view, t, p);
  assert.ok(find(el, "g-C2") && find(el, "g-C1") && !find(el, "g-C4"));
  assert.ok(texts(find(el, "g-outdated")).some((x) => /1 outdated claim/.test(x)));
  assert.ok(texts(find(el, "g-C1")).includes("the run pane"));
  assert.ok(texts(find(el, "g-C1")).includes("c1-b.png"), "no caption: the file name");
  find(el, "g-outdated").click(null, { notify() {} });
  el = gallery(view, t, p);
  assert.ok(find(el, "g-C4"));
});

test("the gallery takes the keyboard back once the viewer it opened closes, then stops looking", () => {
  const handle = (on) => ({ on, focus() { this.on = true; this.calls = (this.calls ?? 0) + 1; }, is_focused() { return this.on; } });
  let cancelled = 0;
  const gal = { keys: handle(false), viewerId: "ov-7", waited: 0, refocus: { cancel() { cancelled++; } } };
  refocusAfterViewer(gal);
  assert.equal(gal.keys.calls, undefined, "the viewer has not said it opened yet: the gallery waits");
  const viewerHandle = handle(true);
  viewerOpened({ overlay: "ov-9" }, handle(true)); // a viewer from the run pane: not the gallery's
  viewerOpened({ overlay: "ov-7", gallery: true }, viewerHandle);
  viewerHandle.on = false; // open but not focused (the user clicked elsewhere): still left alone
  refocusAfterViewer(gal);
  assert.equal(gal.keys.calls, undefined);
  viewerHandle.is_focused = () => { throw new Error("released"); }; // Esc closed the viewer: its handle is gone
  refocusAfterViewer(gal);
  assert.equal(gal.keys.calls, 1);
  assert.equal(cancelled, 1, "one refocus, then the poll stops");
  assert.equal(gal.refocus, null);
  const lost = { keys: handle(false), viewerId: "ov-never", waited: 0, refocus: { cancel() {} } };
  for (let i = 0; i < 20; i++) refocusAfterViewer(lost);
  assert.equal(lost.keys.calls, 1, "a viewer that never says it opened is given up");
});

// What the Claims rows show beyond the state: the folded outdated line, why each is outdated,
// shot captions and where a claim comes from.
// Run: node --import ./loader.mjs --test claims-rows-ui.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProofMd } from "../../herdr-app/mods/harbormaster/proof.js";
import { parsePlanClaims, claimRows, outdatedLine, outdatedReason, captionLines, claimWhere, claimActions } from "../../herdr-app/mods/harbormaster/claims.js";

const rowsOf = (plan, md = "", outdated = {}) => claimRows({ claims: parsePlanClaims(`## Claims\n${plan}`), md: parseProofMd(md), files: null, tier: { tier: 2 }, accepted: {}, outdated }, {}, null, true);

test("the outdated line counts and names the outdated claims, in plan order; null with none", () => {
  const rows = rowsOf("- C1 Drag\n- C3 Level walk-up — outdated: replaced by C10\n- C9 Old sort\n- C10 Level steps", "",
    { C9: { at: "2026-12-07T10:00:00Z" } });
  const o = outdatedLine(rows);
  assert.deepEqual([o.count, o.text, o.names, o.rows.map((k) => k.id)], [2, "2 outdated", "C3 Level walk-up, C9 Old sort", ["C3", "C9"]]);
  assert.equal(outdatedLine(rowsOf("- C1 Drag")), null);
});

test("why a claim is outdated: the plan's reason, or that you marked it, how long ago; only yours can be undone", () => {
  const [a, b, c] = rowsOf("- C3 Walk — outdated: replaced by C10\n- C4 Old — outdated\n- C9 Sort", "", { C9: { at: "2026-12-07T10:00:00Z" } });
  assert.equal(outdatedReason(a), "outdated: replaced by C10");
  assert.equal(outdatedReason(b), "outdated in the plan");
  assert.equal(outdatedReason(c, (ms) => (ms === Date.parse("2026-12-07T10:00:00Z") ? "3m ago" : "?")), "you marked it outdated 3m ago");
  assert.equal(outdatedReason(c), "you marked it outdated");
  assert.deepEqual([a, b, c].map(claimActions), [[], [], ["unoutdate"]]);
  assert.equal(outdatedReason(rowsOf("- C1 Drag")[0]), null);
});

test("a proven claim's unfolded row offers Outdated", () => {
  const [k] = rowsOf("- C1 Drag", "## C1 Drag\nResult: pass — shown\nShot: a.png — the drop\n");
  assert.deepEqual([k.state, claimActions(k)], ["proven", ["outdate"]]);
});

test("caption lines: each captioned shot and clip by file name, the uncaptioned left out", () => {
  const [k] = rowsOf("- C1 Drag", "## C1 Drag\nResult: pass — shown\nShot: shared/proof/t5-assign.png — the assign modal\nShot: b.png\nClip: shared/proof/c1.mp4 — the drag\n");
  assert.deepEqual(captionLines(k), [{ name: "t5-assign.png", caption: "the assign modal" }, { name: "c1.mp4", caption: "the drag" }]);
});

test("where a claim comes from adds its kind", () => {
  const [k, n] = rowsOf("- C6 Docs — AC 4 — tasks t1, t3 — kind docs\n- C7 Plain");
  assert.equal(claimWhere(k), "AC 4 · tasks t1, t3 · bar T2 · kind docs");
  assert.equal(claimWhere(n), "bar T2");
});

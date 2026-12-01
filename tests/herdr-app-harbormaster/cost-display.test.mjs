// The cost estimates as shown: tokensOf keeps kind and models, the run pane's Tokens section (headline, agent
// lines, tooltips) and the run card's context badge (metered figure only). Older status.json: no cost, no error.
// Run: node --import ./loader.mjs --test cost-display.test.mjs
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetShared, setShared } from "herdr";
import { find } from "gpui-kit";
import { tokensOf } from "../../herdr-app/mods/harbormaster/data.js";
import { tokensSection } from "../../herdr-app/mods/harbormaster/runpane.js";
import { withContext } from "../../herdr-app/mods/harbormaster/cardparts.js";
import { PRICES_CHECKED } from "../../herdr-app/mods/harbormaster/prices.js";

const t = new Proxy({}, { get: () => "#888" });
const text = (e) => (e && typeof e === "object" && "kids" in e ? e.kids.map(text).join("") : typeof e === "string" ? e : "");
const M = (model, input = 0, output = 0) => ({ model, input, output, cache_read: 0, cache_write: 0 });
const agent = (name, kind, models) => ({ name, kind, models, total: models ? models.reduce((s, m) => s + m.input + m.output, 0) : 1000, input: 1000, output: 0, cache_read: 0, cache_write: 0 });
const status = (by_agent) => ({ total: by_agent.reduce((s, a) => s + a.total, 0), input: 1, output: 1, cache_read: 0, cache_write: 0, by_agent, updated: "2026-12-01T10:00:00Z" });
// Opened so the agent lines draw.
const view = { folds: new Map(), runs: [], decisions: [], contexts: {} };
const draw = (st) => { const r = { key: "k", tokens: tokensOf(st), budget: null }; view.folds.set("tok-k", true); return tokensSection(view, t, r); };

beforeEach(() => resetShared());

test("tokensOf keeps each agent's kind and models, and null for an older count", () => {
  const tk = tokensOf(status([agent("orchestrator", "claude", [M("claude-opus-5-5", 1000, 0)]), agent("impl-x", null, null)]));
  assert.equal(tk.byAgent[0].kind, "claude");
  assert.deepEqual(tk.byAgent[0].models, [{ kind: null, model: "claude-opus-5-5", input: 1000, output: 0, cache_read: 0, cache_write: 0 }]);
  assert.equal(tk.byAgent[1].kind, null);
  assert.equal(tk.byAgent[1].models, null);
});

test("an older status.json without models draws the section with no cost", () => {
  const d = draw(status([{ name: "orchestrator", total: 5000, input: 5000 }, { name: "impl-x", total: 3000 }]));
  assert.ok(!/[≈$]/.test(text(d)), text(d));
});

test("a mixed run's headline shows metered and included, and the agents their own estimate and model", () => {
  // claude is included by default; opencode is metered: 1M gpt-5.4 input = $2.50, 1M opus-5-5 input = $4.
  const d = draw(status([agent("orchestrator", "claude", [M("claude-opus-5-5", 1e6)]), agent("impl-x", "opencode", [M("gpt-5.4", 1e6)])]));
  const s = text(d);
  assert.match(s, /≈ \$2\.50 metered · ≈ \$4\.00 included/);
  assert.match(s, /≈ \$4\.00 included · claude-opus-5-5/);
  assert.match(s, /≈ \$2\.50 · gpt-5\.4/);
  const tip = find(d, "fold-tok-k").tip ?? "";
  assert.ok(tip.includes(PRICES_CHECKED) && /estimate/.test(tip), tip);
  assert.match(find(d, "tok-k-orchestrator").tip, /plan covers this/);
});

test("an all-subscription run says included in your plan; an all-metered one just the figure", () => {
  assert.match(text(draw(status([agent("orchestrator", "claude", [M("claude-opus-5-5", 1e6)])]))), /≈ \$4\.00 · included in your plan/);
  const s = text(draw(status([agent("orchestrator", "opencode", [M("gpt-5.4", 1e6)])])));
  assert.match(s, /≈ \$2\.50/);
  assert.ok(!/included|metered/.test(s));
});

test("a billing override moves an agent between metered and included", () => {
  setShared("harbormaster.billing", { claude: "metered" });
  assert.ok(!/included/.test(text(draw(status([agent("orchestrator", "claude", [M("claude-opus-5-5", 1e6)])])))));
});

test("an unknown model shows —, a partly unknown one the priced part and a note, more models +n", () => {
  const unknown = draw(status([agent("impl-x", "opencode", [M("lab/mystery", 1000)])]));
  assert.match(text(find(unknown, "tok-k-impl-x")), /— · lab\/mystery/);
  assert.ok(!/≈/.test(text(unknown)));
  const partly = draw(status([agent("impl-x", "opencode", [M("gpt-5.4", 1e6), M("lab/mystery", 500)])]));
  assert.match(text(find(partly, "tok-k-impl-x")), /≈ \$2\.50 · gpt-5\.4 \+1/);
  assert.match(find(partly, "tok-k-impl-x").tip, /500 tokens on models without a known price are not counted/);
});

test("the run card shows the metered estimate only, and nothing without metered cost", () => {
  // withContext adds one child to the element it is given; read it back through the stub.
  const card = (st) => { const host = { kids: [], child(c) { this.kids.push(c); return this; } }; withContext({ contexts: { a1: { tokens: 144000 } } }, t, "run-k", "a1", { tokens: tokensOf(st) })(host); return host.kids[0]; };
  assert.match(text(card(status([agent("orchestrator", "claude", [M("claude-opus-5-5", 1e6)]), agent("impl-x", "opencode", [M("gpt-5.4", 1e6)])]))), /144k · ≈ \$2\.50$/);
  assert.equal(text(card(status([agent("orchestrator", "claude", [M("claude-opus-5-5", 1e6)])]))), "144k");
  assert.equal(text(card(status([agent("orchestrator", "claude", null)]))), "144k");
});

test("the card shows the metered estimate alone when the context is unknown, and nothing without it", () => {
  const card = (st) => { const host = { kids: [], child(c) { this.kids.push(c); return this; } }; withContext({ contexts: {} }, t, "run-k", "gone", { tokens: tokensOf(st) })(host); return host.kids[0]; };
  assert.equal(text(card(status([agent("impl-x", "opencode", [M("gpt-5.4", 1e6)])]))), "≈ $2.50");
  assert.equal(card(status([agent("orchestrator", "claude", [M("claude-opus-5-5", 1e6)])])), undefined);
});

test("two agents with the same name each keep their own estimate", () => {
  const d = draw(status([agent("a", "opencode", [M("gpt-5.4", 1e6)]), agent("a", "opencode", null)]));
  const all = [];
  (function walk(e) { if (e && typeof e === "object" && "kids" in e) { if (e.idv === "tok-k-a") all.push(text(e)); e.kids.forEach(walk); } })(d);
  assert.equal(all.length, 2);
  assert.match(all[0], /≈ \$2\.50 · gpt-5\.4/);
  assert.ok(!/≈|gpt/.test(all[1]), all[1]);
});

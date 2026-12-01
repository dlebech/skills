// Unit tests for the price table and cost functions (herdr-app/mods/harbormaster/prices.js).
// Run: node --import ./loader.mjs --test prices.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRICES, PRICES_CHECKED, priceOf, costOf, billingOf, DEFAULT_BILLING, runCost, sumModels, costByBilling, money } from "../../herdr-app/mods/harbormaster/prices.js";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test("every row has a source, a checked date and the four prices", () => {
  assert.match(PRICES_CHECKED, /^\d{4}-\d{2}-\d{2}$/);
  for (const r of PRICES) {
    assert.match(r.source, /^https:\/\//);
    for (const k of ["input", "output", "cache_read", "cache_write"]) assert.ok(r[k] >= 0, `${r.ids[0]} ${k}`);
  }
});

test("known model, bare and prefixed and dated", () => {
  assert.equal(priceOf("claude-opus-5-5").input, 4);
  assert.equal(priceOf("anthropic/claude-opus-5-5"), priceOf("claude-opus-5-5"));
  assert.equal(priceOf("claude-sonnet-4-5-20250929"), priceOf("claude-sonnet-4-5"));
  assert.equal(priceOf("us.anthropic.claude-sonnet-4-5-20250929-v1:0"), priceOf("claude-sonnet-4-5"));
  assert.equal(priceOf("claude-opus-4-1@20250805"), priceOf("claude-opus-4-1"));
  assert.equal(priceOf("claude-opus-4.5"), priceOf("claude-opus-4-5"));
  assert.equal(priceOf("openai/gpt-5.4").output, 15);
  assert.equal(priceOf("google/gemini-4-neon").input, 3);
  assert.equal(priceOf("vertex/gemini-4-neon"), priceOf("gemini-4-neon"));
  assert.equal(priceOf("google-vertex/gemini-4-neon"), priceOf("gemini-4-neon"));
  assert.equal(priceOf("google-vertex-anthropic/claude-opus-4-1@20250805"), priceOf("claude-opus-4-1"));
  assert.equal(priceOf("apac.anthropic.claude-sonnet-4-5-20250929-v1:0"), priceOf("claude-sonnet-4-5"));
  assert.equal(priceOf("openrouter/anthropic/claude-opus-5-5"), null);
  assert.equal(priceOf("gpt-5.4-2026-03-05"), priceOf("gpt-5.4"));
});

test("agy codename with thinking level prices as its Gemini 4 row", () => {
  assert.equal(priceOf("gemini-4-hydrogen-medium").input, 1.5);
  assert.equal(priceOf("gemini-4-neon-xhigh").output, 15);
});

test("unknown, empty, null and local models have no price", () => {
  for (const m of [null, undefined, "", "  ", "claude-nothing-9", "ollama/llama3", "lab/claude-opus-5-5", "lmstudio/gpt-5", "gemini-4-hydrogen-weird"])
    assert.equal(priceOf(m), null, String(m));
  assert.deepEqual(costOf([{ model: "ollama/x", input: 5 }]), { usd: null, unknown: 5 });
  assert.deepEqual(costOf(null), { usd: null, unknown: 0 });
});

test("cache read and write are priced separately", () => {
  // opus 5.5: input 4, output 20, read 0.2, 1h write 8 per MTok
  const c = costOf([{ model: "claude-opus-5-5", input: 1e6, output: 1e6, cache_read: 10e6, cache_write: 1e6 }]);
  near(c.usd, 4 + 20 + 2 + 8);
  assert.equal(c.unknown, 0);
  // gemini has no cache write charge
  near(costOf([{ model: "gemini-4-neon", cache_write: 1e6, cache_read: 1e6 }]).usd, 0.15);
});

test("a model switch mid-run is priced by each model's own row; unpriced ones are counted", () => {
  const c = costOf([
    { model: "claude-opus-5-5", input: 1e6, output: 0, cache_read: 0, cache_write: 0 },
    { model: "claude-haiku-5-5", input: 1e6, output: 1e6, cache_read: 0, cache_write: 0 },
    { model: "ollama/x", input: 7, output: 3, cache_read: 0, cache_write: 0 },
    { model: null, input: 2 },
  ]);
  near(c.usd, 4 + 0.1 + 0.5);
  assert.equal(c.unknown, 12);
});

test("billing defaults and overrides", () => {
  assert.deepEqual(DEFAULT_BILLING, { claude: "subscription", copilot: "subscription" });
  assert.equal(billingOf("claude"), "subscription");
  assert.equal(billingOf("copilot", {}), "subscription");
  for (const k of ["agy", "pi", "opencode", "other", null, undefined]) assert.equal(billingOf(k), "metered");
  assert.equal(billingOf("claude", { claude: "metered" }), "metered");
  assert.equal(billingOf("agy", { agy: "subscription" }), "subscription");
  assert.equal(billingOf("claude", { claude: "bogus" }), "subscription");
  assert.equal(billingOf("toString"), "metered");
});

test("runCost splits metered and included, and tolerates old by_agent", () => {
  const r = runCost([
    { name: "a", kind: "claude", models: [{ model: "claude-opus-5-5", input: 1e6 }] },
    { name: "b", kind: "agy", models: [{ model: "gemini-4-hydrogen-low", output: 1e6 }, { model: "mystery", input: 9 }] },
    { name: "old", input: 5, output: 5 },
  ]);
  near(r.included, 4);
  near(r.metered, 7.5);
  assert.equal(r.unknown, 9);
  assert.deepEqual(r.perAgent.map((a) => [a.name, a.billing, a.usd == null ? null : Math.round(a.usd * 100) / 100]), [["a", "subscription", 4], ["b", "metered", 7.5], ["old", "metered", null]]);
  near(runCost([{ name: "a", kind: "claude", models: [{ model: "claude-opus-5-5", input: 1e6 }] }], { claude: "metered" }).metered, 4);
  assert.deepEqual(runCost(undefined), { metered: null, included: null, unknown: 0, perAgent: [] });
});

test("a model's own kind is billed, not its agent's kind", () => {
  // One agent name with a claude session (included) and an agy session (metered), the agent's kind being claude.
  const models = [{ kind: "claude", model: "claude-opus-5-5", input: 1e6 }, { kind: "agy", model: "gemini-4-hydrogen-low", output: 1e6 }];
  const agent = { name: "integration", kind: "claude", models };
  const r = runCost([agent]);
  near(r.included, 4);
  near(r.metered, 7.5);
  assert.deepEqual(sumModels([agent]).map((m) => m.kind), ["claude", "agy"]);
  near(costByBilling(models, { agy: "subscription" }).included, 11.5);
  // A model without a kind (an older status.json) takes its agent's.
  near(runCost([{ name: "a", kind: "agy", models: [{ model: "gemini-4-hydrogen-low", output: 1e6 }] }]).metered, 7.5);
});

test("money format", () => {
  assert.equal(money(4.2), "≈ $4.20");
  assert.equal(money(0.004), "≈ <$0.01");
  assert.equal(money(0.01), "≈ $0.01");
  assert.equal(money(0), "≈ $0.00");
  assert.equal(money(99.994), "≈ $99.99");
  assert.equal(money(99.996), "≈ $100");
  assert.equal(money(142.4), "≈ $142");
  assert.equal(money(100), "≈ $100");
  assert.equal(money(null), "—");
  assert.equal(money(undefined), "—");
});

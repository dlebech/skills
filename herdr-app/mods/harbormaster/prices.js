// Estimated token costs: a small hard-coded price table and the pure functions that use it. Nothing
// here imports "herdr", so node tests import it directly. Prices are USD per million tokens, from the
// providers' public pricing pages on PRICES_CHECKED, at the base (standard / short-context) tier;
// long-context tiers are not modelled, so every figure is an estimate. No live fetching.
//
// API
//   priceOf(model)                -> {input, output, cache_read, cache_write, source, ...} | null
//                                    (unknown, null, empty or local-provider ids give null, never a guess)
//   costOf([{model, input, output, cache_read, cache_write}])
//                                 -> {usd, unknown}: usd sums the priced models (null when none could be priced);
//                                    unknown is the tokens of the unpriced ones (all four kinds added)
//   DEFAULT_BILLING, billingOf(kind, overrides) -> "metered" | "subscription"
//   costByBilling(models, overrides)
//                                 -> {metered, included, unknown}: models each carry their `kind`; metered and included
//                                    are USD sums by that kind's billing (null when none of that billing could be priced)
//   runCost(by_agent, overrides)  -> costByBilling's result plus perAgent: [{name, kind, billing, usd, unknown, models}];
//                                    a model's own kind wins over its agent's
//   sumModels(by_agent)           -> the run's models summed by (kind, model), or null when no agent has models
//   sumByKind(models)             -> the same for a flat list of models that each carry a kind
//   money(usd)                    -> "≈ $4.20" | "≈ $0.00" | "≈ <$0.01" | "≈ $142" | "—"
// Display text, shared by the run pane, the run card and Stats (below the pricing code):
//   ESTIMATE_NOTE; costHeadline(runCost) -> {text, tip}; agentCost(perAgent entry) -> {text, model, tip};
//   cardCost(runCost) -> the run card's metered figure or null

export const PRICES_CHECKED = "2026-12-01";

const ANTHROPIC = "https://platform.claude.com/docs/en/about-claude/pricing";
const OPENAI = "https://developers.openai.com/api/docs/pricing";
const GEMINI = "https://aistudio.google.com/docs/pricing";
const ANTIGRAVITY = "https://antigravity.google/docs/models/";

// Claude: cache_write is the 1-hour cache-write price (2x input), an upper bound, since no 5-minute/1-hour
// split is stored (the 5-minute price, 1.25x, would be lower). cache_read as listed. Claude Haiku 5.5 is priced at its
// "prompts up to 100,000 tokens" row. Ids are the API ids without a date suffix.
const claude = (ids, input, cache_write, cache_read, output) => ({ ids, input, output, cache_read, cache_write, source: ANTHROPIC });
// OpenAI charges no separate cache write (cache_write 0). A "-" cached price on the page (pro
// models) means no cache discount, so cache_read is the input price. Standard tier, <=272K input.
const openai = (ids, input, cache_read, output) => ({ ids, input, output, cache_read: cache_read ?? input, cache_write: 0, source: OPENAI });
// Gemini lists no cache write price (implicit caching only; storage is billed per hour, which is not
// counted), so cache_write is 0. gemini-3.x-flash prices are the introductory ones listed through
// 2026-12-31 (they double from 2027-01-01).
const gemini = (ids, input, cache_read, output, source = GEMINI) => ({ ids, input, output, cache_read, cache_write: 0, source });

export const PRICES = [
  claude(["claude-fable-5-2", "claude-mythos-5-2"], 8, 16, 0.2, 40),
  claude(["claude-fable-5-1", "claude-mythos-5-1"], 10, 20, 0.25, 50),
  claude(["claude-fable-5", "claude-mythos-5"], 10, 20, 1, 50),
  claude(["claude-opus-5-5"], 4, 8, 0.2, 20),
  claude(["claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6", "claude-opus-4-5"], 5, 10, 0.5, 25),
  claude(["claude-opus-4-1", "claude-opus-4"], 15, 30, 1.5, 75),
  claude(["claude-sonnet-5-5"], 2, 4, 0.1, 10),
  claude(["claude-sonnet-5"], 2, 4, 0.2, 10),
  claude(["claude-sonnet-4-6", "claude-sonnet-4-5", "claude-sonnet-4"], 3, 6, 0.3, 15),
  claude(["claude-haiku-5-5"], 0.1, 0.2, 0.01, 0.5),
  claude(["claude-haiku-4-5"], 1, 2, 0.1, 5),

  openai(["gpt-6.2-astra"], 8, 0.4, 40),
  openai(["gpt-6.2-sol", "gpt-6.1-sol"], 2, 0.1, 10),
  openai(["gpt-6-astra"], 10, 1, 50),
  openai(["gpt-6.1-terra"], 1, 0.05, 5),
  openai(["gpt-6-luna"], 0.1, 0.01, 0.5),
  openai(["gpt-6-sol"], 2, 0.2, 10),
  openai(["gpt-5.6-sol", "gpt-5.5"], 5, 0.5, 30),
  openai(["gpt-5.6-terra"], 2, 0.2, 12),
  openai(["gpt-5.6-luna"], 0.2, 0.02, 1.2),
  openai(["gpt-5.5-pro", "gpt-5.4-pro"], 30, null, 180),
  openai(["gpt-5.4"], 2.5, 0.25, 15),
  openai(["gpt-5.4-mini"], 0.75, 0.075, 4.5),
  openai(["gpt-5.4-nano"], 0.2, 0.02, 1.25),
  openai(["gpt-5.3-codex", "gpt-5.2"], 1.75, 0.175, 14),
  openai(["gpt-5.2-pro"], 21, null, 168),
  openai(["gpt-5.1", "gpt-5"], 1.25, 0.125, 10),
  openai(["gpt-5-mini"], 0.25, 0.025, 2),
  openai(["gpt-5-nano"], 0.05, 0.005, 0.4),
  openai(["gpt-5-pro"], 15, null, 120),
  openai(["gpt-4.1"], 2, 0.5, 8),
  openai(["gpt-4.1-mini"], 0.4, 0.1, 1.6),
  openai(["gpt-4o"], 2.5, 1.25, 10),
  openai(["gpt-4o-mini"], 0.15, 0.075, 0.6),
  openai(["o3-pro"], 20, null, 80),
  openai(["o3"], 2, 0.5, 8),

  gemini(["gemini-4-carbon", "gemini-4-argon"], 4, 0.2, 20),
  gemini(["gemini-4-neon"], 3, 0.15, 15),
  gemini(["gemini-4-hydrogen"], 1.5, 0.075, 7.5),
  gemini(["gemini-3.8-flash", "gemini-3.6-flash"], 0.75, 0.075, 3.75),
  gemini(["gemini-3.5-flash-lite"], 0.3, 0.03, 2.5),
];

// agy (Antigravity) logs model ids like "gemini-4-hydrogen-medium": the Gemini 4 codename plus a thinking
// level (Antigravity's docs name the form gemini-4-neon-xhigh). The pricing page lists gemini-4-<codename>
// and Antigravity's model list names the same four codenames (ANTIGRAVITY), so the level is dropped and the
// codename's row used. No page states this mapping in so many words; it is by name.
const AGY_LEVEL = /^(gemini-4-[a-z]+)-(minimal|low|medium|high|xhigh)$/;

const BY_ID = new Map();
for (const row of PRICES) for (const id of row.ids) BY_ID.set(id, row);

// Providers whose prefix is stripped before matching. Any other "<x>/" prefix (ollama, lmstudio, lab, ...) is a
// local or unknown provider and gives no price.
const PROVIDERS = new Set(["anthropic", "openai", "google", "vertex", "vertex_ai", "vertexai", "bedrock", "amazon-bedrock", "gemini", "google-vertex", "google-vertex-anthropic"]);

// "anthropic/claude-opus-5-5", "us.anthropic.claude-sonnet-4-5-20250929-v1:0", "claude-opus-4-1@20250805",
// "claude-opus-4.5" and "models/gemini-4-neon" all reduce to a bare id; null when the prefix is not a known provider.
function normalise(model) {
  let id = String(model).trim().toLowerCase();
  if (!id) return null;
  while (id.includes("/")) {
    const [head, ...rest] = id.split("/");
    if (head === "models") id = rest.join("/");
    else if (PROVIDERS.has(head)) id = rest.join("/");
    else return null;
  }
  id = id.replace(/^(?:[a-z]{2,4}\.|global\.)?anthropic\./, "").replace(/-v\d+:\d+$/, "").replace(/@\d{8}$/, "");
  if (id.startsWith("claude-")) id = id.replace(/(\d)\.(\d)/g, "$1-$2").replace(/-\d{8}$/, "").replace(/-latest$/, "");
  return id || null;
}

export function priceOf(model) {
  if (model == null) return null;
  const id = normalise(model);
  if (!id) return null;
  let row = BY_ID.get(id);
  if (!row) {
    const m = AGY_LEVEL.exec(id);
    const base = m && BY_ID.get(m[1]);
    if (base) return { ...base, source: ANTIGRAVITY };
    // A dated OpenAI id (gpt-5.4-2026-03-05) is its undated model.
    row = BY_ID.get(id.replace(/-\d{4}-\d{2}-\d{2}$/, ""));
  }
  return row || null;
}

const n = (v) => Number(v) || 0;

// USD for one model's tokens, or null when the model is unpriced.
function modelUsd(m) {
  const p = priceOf(m && m.model);
  if (!p) return null;
  return (n(m.input) * p.input + n(m.output) * p.output + n(m.cache_read) * p.cache_read + n(m.cache_write) * p.cache_write) / 1e6;
}

// The four token counts of one model row added.
const tokenSum = (m) => n(m && m.input) + n(m && m.output) + n(m && m.cache_read) + n(m && m.cache_write);

export function costOf(models) {
  let usd = null, unknown = 0;
  for (const m of Array.isArray(models) ? models : []) {
    const u = modelUsd(m);
    if (u == null) unknown += tokenSum(m);
    else usd = (usd || 0) + u;
  }
  return { usd, unknown };
}

export const DEFAULT_BILLING = { claude: "subscription", copilot: "subscription" };

export function billingOf(kind, overrides) {
  const o = overrides && typeof overrides === "object" && kind != null ? overrides[kind] : null;
  if (o === "metered" || o === "subscription") return o;
  return (kind != null && Object.hasOwn(DEFAULT_BILLING, kind) && DEFAULT_BILLING[kind]) || "metered";
}

// Costs by billing for models that each carry their `kind` (a model of an agent that used two programs is billed by
// its own). metered and included are USD sums (null when no model of that billing could be priced); unknown is the
// tokens of unpriced models.
export function costByBilling(models, overrides) {
  const out = { metered: null, included: null, unknown: 0 };
  const byKind = new Map();
  for (const m of Array.isArray(models) ? models : []) byKind.set(m.kind ?? null, [...(byKind.get(m.kind ?? null) ?? []), m]);
  for (const [kind, ms] of byKind) {
    const c = costOf(ms);
    out.unknown += c.unknown;
    if (c.usd != null) { const k = billingOf(kind, overrides) === "metered" ? "metered" : "included"; out[k] = (out[k] || 0) + c.usd; }
  }
  return out;
}

// by_agent is status.json tokens.by_agent. An agent without models (an older status.json) has usd null. A model
// without its own kind (older) takes its agent's. perAgent has each agent's usd and unknown, so display need not price again.
export function runCost(byAgent, overrides) {
  const perAgent = [], all = [];
  for (const a of Array.isArray(byAgent) ? byAgent : []) {
    const kind = (a && a.kind) || null;
    const models = Array.isArray(a && a.models) ? a.models : null;
    const c = models ? costOf(models.map((m) => ({ ...m, kind: m.kind ?? kind }))) : { usd: null, unknown: 0 };
    if (models) all.push(...models.map((m) => ({ ...m, kind: m.kind ?? kind })));
    perAgent.push({ name: a && a.name, kind, billing: billingOf(kind, overrides), usd: c.usd, unknown: c.unknown, models: models || [] });
  }
  return { ...costByBilling(all, overrides), perAgent };
}

// The models summed by (kind, model): [{kind, model, input, output, cache_read, cache_write}] from a flat list of
// models that each carry a kind (counts snake_case or camelCase); null for no list.
export function sumByKind(models) {
  if (!Array.isArray(models)) return null;
  const by = new Map();
  for (const m of models) {
    const kind = m.kind || null, model = m.model || null;
    const key = `${kind}\u0000${model}`;
    const x = by.get(key) ?? { kind, model, input: 0, output: 0, cache_read: 0, cache_write: 0 };
    x.input += n(m.input); x.output += n(m.output); x.cache_read += n(m.cache_read ?? m.cacheRead); x.cache_write += n(m.cache_write ?? m.cacheWrite);
    by.set(key, x);
  }
  return [...by.values()];
}

// A run's models summed by (kind, model) from by_agent entries (status.json or data.js byAgent), each model
// with its own kind, else its agent's; null when no agent carries models (an older status.json), so "no cost
// known" stays apart from "no tokens".
export function sumModels(byAgent) {
  const withModels = (Array.isArray(byAgent) ? byAgent : []).filter((a) => Array.isArray(a && a.models));
  return withModels.length ? sumByKind(withModels.flatMap((a) => a.models.map((m) => ({ ...m, kind: m.kind ?? a.kind })))) : null;
}

export function money(usd) {
  if (usd == null || Number.isNaN(Number(usd))) return "—";
  const v = Number(usd);
  if (v === 0) return "≈ $0.00";
  if (v < 0.01) return "≈ <$0.01";
  const cents = Math.round(v * 100) / 100;
  if (cents >= 100) return `≈ $${Math.round(v)}`;
  return `≈ $${cents.toFixed(2)}`;
}

// ---- Display text shared by the run pane, the run card and Stats ----

// The hover note every estimate carries: the table's date and what kind of figure it is.
export const ESTIMATE_NOTE = `An estimate at base-tier API prices from a table checked ${PRICES_CHECKED}; long-context tiers and discounts are not modelled.`;

const SUB_NOTE = "Your plan covers this; the figure is what the API would charge.";
const UNPRICED_NOTE = (tokens) => `${tokens.toLocaleString("en")} tokens on models without a known price are not counted.`;

// The model an agent mostly used, "claude-opus-5-5", with "+1" when it used more; null without models.
// A null model id shows as "—".
function modelLabel(models) {
  if (!Array.isArray(models) || models.length === 0) return null;
  const top = models.reduce((a, b) => (tokenSum(b) > tokenSum(a) ? b : a));
  return `${top.model || "—"}${models.length > 1 ? ` +${models.length - 1}` : ""}`;
}

// The run's cost as the Tokens headline says it, and the tooltip words. `rc` is runCost's result.
// text is null when nothing in the run could be priced (or it has no models: an older status.json).
export function costHeadline(rc) {
  const hasM = rc.metered != null, hasI = rc.included != null;
  const text = hasM && hasI ? `${money(rc.metered)} metered · ${money(rc.included)} included`
    : hasI ? `${money(rc.included)} · included in your plan` : hasM ? money(rc.metered) : null;
  if (text == null) return { text: null, tip: null };
  return { text, tip: [ESTIMATE_NOTE, hasI && "Included (subscription) agents are covered by their plan; their figure is what the API would charge.", rc.unknown > 0 && UNPRICED_NOTE(rc.unknown)].filter(Boolean).join("\n") };
}

// One agent's entry of runCost's perAgent (its usd and unknown are used as priced there): its estimate text ("≈ $4.20", "≈ $6.40 included", "—" for
// models with no price, null for an agent without models), its model label and its tooltip lines.
export function agentCost(a) {
  const label = modelLabel(a.models);
  if (label == null) return { text: null, model: null, tip: null };
  const text = a.usd == null ? "—" : a.billing === "subscription" ? `${money(a.usd)} included` : money(a.usd);
  const models = a.models.map((m) => m.model || "unknown model").join(", ");
  const tip = [`Models: ${models}`, a.usd == null ? "No price known for these models." : ESTIMATE_NOTE, a.usd != null && a.billing === "subscription" && SUB_NOTE, a.usd != null && a.unknown > 0 && UNPRICED_NOTE(a.unknown)].filter(Boolean).join("\n");
  return { text, model: label, tip };
}

// The run card's figure: the metered estimate only, "≈ $1.10"; null when the run has no metered cost.
export const cardCost = (rc) => (rc.metered != null && rc.metered > 0 ? money(rc.metered) : null);

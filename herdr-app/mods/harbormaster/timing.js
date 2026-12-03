// Where a run's time went, by category, per agent and per task: timing.sh's JSON (its
// header is the format), read from the logs the run's orchestrator and agents left.
// timing.sh and categories.tsv ship with the mod; both are read from the installed mod
// and passed as text, so the script runs on the run's own machine (`on: run.machine`),
// where its logs are, without being installed there.

import { exec, appHome, readTextFile } from "herdr";

// The categories in display order, with their labels.
export const CATEGORIES = [
  { key: "model", label: "model" },
  { key: "test", label: "test" },
  { key: "lint", label: "lint/typecheck" },
  { key: "build", label: "build" },
  { key: "install", label: "install" },
  { key: "ci_wait", label: "CI wait" },
  { key: "agent_wait", label: "agent wait" },
  { key: "review", label: "review" },
  { key: "git", label: "git" },
  { key: "user_wait", label: "user wait" },
  { key: "other", label: "other" },
];

const shipped = (name) => readTextFile(`${appHome()}/mods/harbormaster/${name}`);

// key → { at, value, pending }
const cache = new Map();

// Forgets the runs not in `keys` (deleted ones), so the cache holds only runs still shown.
export function pruneTiming(keys) {
  for (const k of cache.keys()) if (!keys.has(k) && !cache.get(k).pending) cache.delete(k);
}

// The last breakdown read for a run, or null: for drawing without waiting.
export const cachedTiming = (run) => cache.get(run.key)?.value ?? null;

// The run's breakdown, read at most every `maxAge` ms. timing.sh's own cache makes a
// reread of an unchanged run cheap and reads only what a live run's transcripts added,
// but the result of a session that changed is worked out again from all its events, so
// keep live runs at a minute or more.
// Resolves with null when it cannot be read; never rejects.
// A read is another copy's task, which Herdr strands if that copy closes mid-read (data.js loadRuns):
// its promise never settles, so one pending past STALE_TIMING is replaced rather than joined.
const STALE_TIMING = 610000;
export function loadTiming(run, { maxAge = 60000 } = {}) {
  const hit = cache.get(run.key);
  if (hit?.pending && Date.now() - hit.pendingAt < STALE_TIMING) return hit.pending;
  if (hit && Date.now() - hit.at < maxAge) return Promise.resolve(hit.value);
  const pending = (async () => {
    const [script, table] = await Promise.all([shipped("timing.sh"), shipped("categories.tsv")]);
    if (!script || table == null) return null;
    // The first read of a big run parses every transcript; timing.sh keeps what it has
    // read as it goes, so even a read cut short by the timeout makes the next one quicker.
    const out = await exec("sh", ["-c", script, "sh", run.dir, table], { on: run.machine, timeout: hit?.value ? 120000 : 600000 });
    if (out.code !== 0) return null;
    // The same output as last time keeps the same object, so the stats view, which redraws
    // when a run's breakdown changes, does not redraw for a reread that found nothing new.
    // timing.sh stamps "updated" with the time of the read, so that field is left out of the comparison.
    const text = out.stdout.replace(/"updated":\s*"[^"]*"\s*}\s*$/, "}");
    if (hit?.text === text && hit.value) return { value: hit.value, text };
    return { value: JSON.parse(out.stdout), text };
  })().catch(() => null).then((read) => {
    // A failed read keeps the last good breakdown.
    const value = read?.value ?? hit?.value ?? null;
    cache.set(run.key, { at: Date.now(), value, text: read ? read.text : hit?.text ?? null, pending: null });
    return value;
  });
  cache.set(run.key, { at: hit?.at ?? 0, value: hit?.value ?? null, text: hit?.text ?? null, pending, pendingAt: Date.now() });
  return pending;
}

// 3725 → "1h 2m", 95 → "1m 35s", 40 → "40s".
export function durationText(s) {
  s = Math.round(s ?? 0);
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}

// The context meter for agy: the orchestrator's top-level conversation in the terminal's folder (the earliest
// that began after the terminal, any without created_ms; none that qualifies shows nothing), and its transcript's last response. Runs context.js's real script with a fake hc and a synthetic AGY_DATA_DIR.
// Run: node --import ./loader.mjs --test context-agy.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadContexts } from "../../herdr-app/mods/harbormaster/context.js";

const tmp = mkdtempSync(join(tmpdir(), "ctx-agy-"));
const data = join(tmp, "agy"), bin = join(tmp, "bin");
mkdirSync(bin); mkdirSync(data);
// t1 reports no start time, t2 one at 10:30 (1796121000000 ms), t4 one after every conversation (13:00), t3 is in a folder with a long transcript.
writeFileSync(join(bin, "hc"), `#!/bin/sh
case $2 in
  t1) printf '%s' '{"status":{"app":"antigravity"},"foreground":{"pid":1,"cwd":"/w/app"}}' ;;
  t2) printf '%s' '{"status":{"app":"antigravity"},"created_ms":1796121000000,"foreground":{"pid":1,"cwd":"/w/app"}}' ;;
  t3) printf '%s' '{"status":{"app":"antigravity"},"foreground":{"pid":1,"cwd":"/w/big"}}' ;;
  t4) printf '%s' '{"status":{"app":"antigravity"},"created_ms":1796130000000,"foreground":{"pid":1,"cwd":"/w/app"}}' ;;
esac
`);
chmodSync(join(bin, "hc"), 0o755);

// Conversations: an older one, a newer one, a sub-conversation (newest) and one in another folder.
const rows = [["old", "/w/app", "", "2026-12-01 10:00:00+00:00"], ["new", "/w/app", "", "2026-12-01 11:00:00+00:00"],
  ["later", "/w/app", "", "2026-12-01 11:30:00+00:00"], ["sub", "/w/app", "new", "2026-12-01 12:00:00+00:00"], ["big", "/w/big", "", "2026-12-01 09:00:00+00:00"], ["other", "/w/other", "", "2026-12-01 13:00:00+00:00"]];
execFileSync("python3", ["-I", "-c", `
import sqlite3, sys, json
db = sqlite3.connect(sys.argv[1] + "/conversation_summaries.db")
db.execute("create table conversation_summaries (conversation_id text, workspace_uris text, last_modified_time text, parent_conversation_id text)")
for i, w, p, t in json.loads(sys.argv[2]):
    db.execute("insert into conversation_summaries values (?, ?, ?, ?)", (i, json.dumps(["file://" + w]), t, p))
db.commit()
`, data, JSON.stringify(rows)]);
const transcript = (id, lines) => {
  const d = join(data, "brain", id, ".system_generated", "logs");
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "transcript.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
};
// Each transcript's first line gives when the conversation began: old 10:00, new 11:00, later 11:15.
transcript("old", [{ type: "USER_INPUT", created_at: "2026-12-01T10:00:00.5Z" }, { type: "PLANNER_RESPONSE", model: "m-old", input_tokens: 1, output_tokens: 1 }]);
transcript("later", [{ type: "USER_INPUT", created_at: "2026-12-01T11:15:00.123456789Z" }, { type: "PLANNER_RESPONSE", model: "m-later", input_tokens: 70, output_tokens: 7 }]);
transcript("new", [{ type: "USER_INPUT", created_at: "2026-12-01T11:00:00Z" }, { type: "PLANNER_RESPONSE", model: "m-old", input_tokens: 100, cache_read_tokens: 0, output_tokens: 5 },
  { type: "GENERIC" }, { type: "PLANNER_RESPONSE", model: "gemini-4-hydrogen-high", input_tokens: 1000, cache_read_tokens: 200, output_tokens: 30 }]);
transcript("sub", [{ type: "PLANNER_RESPONSE", model: "sub-model", input_tokens: 9, output_tokens: 1 }]);

const run = async (...addresses) => {
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.AGY_DATA_DIR = data;
  const { execFile } = await import("node:child_process");
  globalThis.__herdrExec = (cmd, args) => new Promise((res) => execFile(cmd, args, (e, stdout) => res({ code: 0, stdout, stderr: "" })));
  return loadContexts(addresses);
};

test("without a start time, the earliest top-level conversation's last response, as tokens.sh records it", async () => {
  assert.deepEqual((await run("t1")).t1, { tokens: 2, model: "m-old" });
});

test("when no conversation began after the terminal, nothing is shown, not the newest", async () => {
  assert.equal((await run("t4")).t4, undefined);
});

test("with the terminal's start time, the earliest conversation that began after it, not the newest", async () => {
  assert.deepEqual((await run("t2")).t2, { tokens: 1230, model: "gemini-4-hydrogen-high" });
});

test("a long transcript is read from its tail only, and a cut first line is skipped", async () => {
  const d = join(data, "brain", "big", ".system_generated", "logs");
  mkdirSync(d, { recursive: true });
  const filler = JSON.stringify({ type: "GENERIC", pad: "x".repeat(1000) }) + "\n";
  writeFileSync(join(d, "transcript.jsonl"), JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-01T09:00:00Z", model: "head", input_tokens: 9999 }) + "\n"
    + filler.repeat(4500) + JSON.stringify({ type: "PLANNER_RESPONSE", model: "tail", input_tokens: 40, output_tokens: 2 }) + "\n");
  assert.deepEqual((await run("t3")).t3, { tokens: 42, model: "tail" });
});

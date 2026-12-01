// The context meter for agy: the newest top-level conversation of the terminal's folder, and its
// transcript's last response. Runs context.js's real script with a fake hc and a synthetic AGY_DATA_DIR.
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
writeFileSync(join(bin, "hc"), `#!/bin/sh\nprintf '%s' '{"status":{"app":"antigravity"},"foreground":{"pid":1,"cwd":"/w/app"}}'\n`);
chmodSync(join(bin, "hc"), 0o755);

// Conversations: an older one, a newer one, a sub-conversation (newest) and one in another folder.
const rows = [["old", "/w/app", "", "2026-12-01 10:00:00+00:00"], ["new", "/w/app", "", "2026-12-01 11:00:00+00:00"],
  ["sub", "/w/app", "new", "2026-12-01 12:00:00+00:00"], ["other", "/w/other", "", "2026-12-01 13:00:00+00:00"]];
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
transcript("new", [{ type: "USER_INPUT" }, { type: "PLANNER_RESPONSE", model: "m-old", input_tokens: 100, cache_read_tokens: 0, output_tokens: 5 },
  { type: "GENERIC" }, { type: "PLANNER_RESPONSE", model: "gemini-4-hydrogen-high", input_tokens: 1000, cache_read_tokens: 200, output_tokens: 30 }]);
transcript("sub", [{ type: "PLANNER_RESPONSE", model: "sub-model", input_tokens: 9, output_tokens: 1 }]);

test("an antigravity terminal shows its newest top-level conversation's last response", async () => {
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.AGY_DATA_DIR = data;
  const { execFile } = await import("node:child_process");
  globalThis.__herdrExec = (cmd, args) => new Promise((res) => execFile(cmd, args, (e, stdout) => res({ code: 0, stdout, stderr: "" })));
  const got = await loadContexts(["t1"]);
  assert.deepEqual(got.t1, { tokens: 1230, model: "gemini-4-hydrogen-high" });
});

import { assertEquals, assertStringIncludes } from "@std/assert";
import { fileURLToPath } from "node:url";
import { buildRecord, parseRecords } from "../lib/worker-metrics.ts";

const CLI = fileURLToPath(new URL("../worker-metrics.ts", import.meta.url));

const TRANSCRIPT = [
  JSON.stringify({
    type: "assistant",
    timestamp: "2026-12-09T10:00:05.000Z",
    message: { id: "m1", model: "claude-x", content: [], usage: { output_tokens: 5 } },
  }),
].join("\n");

Deno.test("buildRecord: carries the session profile, null when absent", () => {
  const withProfile = buildRecord({
    harness: "claude-code",
    branch: "b",
    statusText: "",
    profile: "blueprint",
  });
  assertEquals(withProfile.profile, "blueprint");
  assertEquals(buildRecord({ harness: "codex", branch: "b", statusText: "" }).profile, null);
});

Deno.test("parseRecords reads records written before the profile field existed", () => {
  const old = JSON.stringify({ schema: 1, harness: "codex", status: "GREEN" });
  const recs = parseRecords(old + "\n");
  assertEquals(recs.length, 1);
  assertEquals(recs[0].profile ?? null, null);
});

Deno.test("worker-metrics CLI: record --profile then report --by profile", async () => {
  const root = await Deno.makeTempDir();
  const run = (cmd: string, ...args: string[]) =>
    new Deno.Command(cmd, { args, cwd: root, stdout: "piped", stderr: "piped" }).outputSync();
  run("git", "init", "-q", "-b", "main");
  run("git", "config", "user.email", "t@e.x");
  run("git", "config", "user.name", "T");
  run("git", "commit", "-q", "--allow-empty", "-m", "i");
  try {
    await Deno.writeTextFile(`${root}/t.jsonl`, TRANSCRIPT);
    const deno = (...args: string[]) => run("deno", "run", "-A", CLI, ...args);
    const rec = deno(
      "record",
      "--branch",
      "main",
      "--outcome",
      "SESSION",
      "--profile",
      "blueprint",
      "--agent-type",
      "session",
      "--transcript",
      `${root}/t.jsonl`,
    );
    assertEquals(rec.code, 0);
    assertStringIncludes(new TextDecoder().decode(rec.stdout), '"profile":"blueprint"');
    const rep = deno("report", "--by", "profile");
    assertEquals(rep.code, 0);
    assertStringIncludes(new TextDecoder().decode(rep.stdout), "| blueprint | 1 | 1 |");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

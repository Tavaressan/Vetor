import { assertEquals, assertStringIncludes } from "@std/assert";
import { fileURLToPath } from "node:url";
import {
  buildRecord,
  formatReport,
  isCeremonyToolCall,
  median,
  parseRecords,
  parseStatusFields,
  summarize,
  summarizeTranscript,
} from "../lib/worker-metrics.ts";
import { metricsPath, recordWorker } from "../lib/worker-metrics-store.ts";

const row = (o: unknown) => JSON.stringify(o);

const asst = (
  id: string,
  ts: string,
  content: unknown[],
  usage: Record<string, number> = {},
) =>
  row({
    type: "assistant",
    timestamp: ts,
    message: { id, model: "claude-x", content, usage },
  });

const TRANSCRIPT = [
  row({ type: "user", timestamp: "2026-12-09T10:00:00.000Z", message: { content: "go" } }),
  // Same message id twice while streaming: counts once, final usage wins.
  asst("m1", "2026-12-09T10:00:05.000Z", [{ type: "text", text: "..." }], {
    input_tokens: 1,
    output_tokens: 5,
  }),
  asst("m1", "2026-12-09T10:00:06.000Z", [
    { type: "tool_use", name: "Write", input: { file_path: "/r/.claude/vetor/status/b.md" } },
  ], { input_tokens: 10, output_tokens: 50, cache_read_input_tokens: 100 }),
  asst("m2", "2026-12-09T10:01:00.000Z", [
    { type: "tool_use", name: "Edit", input: { file_path: "/r/src/a.ts" } },
    { type: "tool_use", name: "Bash", input: { command: "deno test" } },
  ], { input_tokens: 20, output_tokens: 70, cache_creation_input_tokens: 7 }),
  "not json at all",
].join("\n");

Deno.test("summarizeTranscript: dedupes streamed messages and sums final usage", () => {
  const s = summarizeTranscript(TRANSCRIPT);
  assertEquals(s.turns, 2);
  assertEquals(s.toolCalls, 3);
  assertEquals(s.ceremonyToolCalls, 1);
  assertEquals(s.tokens, { input: 30, output: 120, cacheRead: 100, cacheCreation: 7 });
  assertEquals(s.model, "claude-x");
  assertEquals(s.durationMs, 60_000);
});

Deno.test("summarizeTranscript: empty input yields zeros and null duration", () => {
  const s = summarizeTranscript("");
  assertEquals(s.turns, 0);
  assertEquals(s.durationMs, null);
});

Deno.test("isCeremonyToolCall: status writes, verify-status, reference reads and memory MCP", () => {
  assertEquals(isCeremonyToolCall("Write", { file_path: "/r/.claude/vetor-status.md" }), true);
  assertEquals(isCeremonyToolCall("Bash", { command: "bash vetor-checks.sh verify-status" }), true);
  assertEquals(isCeremonyToolCall("Read", { file_path: "/p/skills/fix/SKILL.md" }), true);
  assertEquals(isCeremonyToolCall("mcp__ai-memory__memory_query", {}), true);
  assertEquals(isCeremonyToolCall("Read", { file_path: "/r/src/main.ts" }), false);
  assertEquals(isCeremonyToolCall("Bash", { command: "deno test" }), false);
});

Deno.test("parseStatusFields: status, iteration, budget and issue", () => {
  const f = parseStatusFields("Status: GREEN\nIteration: 3/5 (Issue #99)\n");
  assertEquals(f, { status: "GREEN", iteration: 3, iterationBudget: 5, issue: 99 });
  assertEquals(parseStatusFields("garbage"), {
    status: "",
    iteration: null,
    iterationBudget: null,
    issue: null,
  });
});

Deno.test("buildRecord: without transcript keeps status fields and nulls the rest", () => {
  const r = buildRecord({
    harness: "codex",
    branch: "fix-1",
    statusText: "Status: BLOCKED_WAITING\nIteration: 5/5 (Issue #1)\n",
    now: new Date("2026-12-09T00:00:00Z"),
  });
  assertEquals(r.hasTranscript, false);
  assertEquals(r.turns, null);
  assertEquals(r.tokens, null);
  assertEquals(r.status, "BLOCKED_WAITING");
  assertEquals(r.recordedAt, "2026-12-09T00:00:00.000Z");
});

Deno.test("record contains no free text from the transcript", () => {
  const r = buildRecord({
    harness: "claude-code",
    branch: "b",
    statusText: "Status: GREEN\nLast action: secret plan\n",
    transcript: summarizeTranscript(TRANSCRIPT),
  });
  assertEquals(JSON.stringify(r).includes("secret plan"), false);
  assertEquals(JSON.stringify(r).includes("deno test"), false);
});

Deno.test("median handles empty, odd and even", () => {
  assertEquals(median([]), null);
  assertEquals(median([3, 1, 2]), 2);
  assertEquals(median([4, 1, 3, 2]), 2.5);
});

Deno.test("summarize + formatReport: groups by status and prints n", () => {
  const mk = (status: string, turns: number | null) =>
    buildRecord({
      harness: "h",
      branch: "b",
      statusText: `Status: ${status}\n`,
      transcript: turns === null ? null : {
        ...summarizeTranscript(TRANSCRIPT),
        turns,
      },
    });
  const groups = summarize([mk("GREEN", 10), mk("GREEN", 20), mk("FAILED_MAX_ITERATIONS", null)], (
    r,
  ) => r.status);
  const green = groups.find((g) => g.key === "GREEN")!;
  assertEquals(green.n, 2);
  assertEquals(green.medianTurns, 15);
  const failed = groups.find((g) => g.key === "FAILED_MAX_ITERATIONS")!;
  assertEquals(failed.medianTurns, null);
  const text = formatReport(groups, "status");
  assertStringIncludes(text, "| GREEN | 2 | 2 | 15.0 |");
  assertStringIncludes(formatReport([], "status"), "No worker records yet");
});

Deno.test("parseRecords skips torn and foreign lines", () => {
  const good = JSON.stringify(
    buildRecord({ harness: "h", branch: "b", statusText: "Status: GREEN\n" }),
  );
  assertEquals(parseRecords(`${good}\n{"schema":2}\n{torn\n`).length, 1);
});

Deno.test("recordWorker appends and tolerates an unreadable transcript", async () => {
  const root = await Deno.makeTempDir();
  try {
    const t = `${root}/t.jsonl`;
    await Deno.writeTextFile(t, TRANSCRIPT);
    const a = recordWorker({
      root,
      branch: "b",
      statusText: "Status: GREEN\n",
      harness: "claude-code",
      transcriptPath: t,
    });
    const b = recordWorker({
      root,
      branch: "b",
      statusText: "Status: GREEN\n",
      harness: "claude-code",
      transcriptPath: `${root}/missing.jsonl`,
    });
    assertEquals(a?.turns, 2);
    assertEquals(b?.hasTranscript, false);
    assertEquals(parseRecords(await Deno.readTextFile(metricsPath(root))).length, 2);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

const CLI = fileURLToPath(new URL("../worker-metrics.ts", import.meta.url));

Deno.test("worker-metrics CLI: record then report round trip", async () => {
  const root = await Deno.makeTempDir();
  const git = (...args: string[]) =>
    new Deno.Command("git", { args, cwd: root, stdout: "null", stderr: "null" }).outputSync();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@e.x");
  git("config", "user.name", "T");
  git("commit", "-q", "--allow-empty", "-m", "i");
  try {
    await Deno.writeTextFile(`${root}/status.md`, "Status: GREEN\nIteration: 2/5 (Issue #7)\n");
    await Deno.writeTextFile(`${root}/t.jsonl`, TRANSCRIPT);
    const deno = (...args: string[]) =>
      new Deno.Command("deno", {
        args: ["run", "-A", CLI, ...args],
        cwd: root,
        stdout: "piped",
        stderr: "piped",
      }).output();
    const rec = await deno(
      "record",
      "--branch",
      "fix-7",
      "--status",
      `${root}/status.md`,
      "--transcript",
      `${root}/t.jsonl`,
      "--harness",
      "codex",
    );
    assertEquals(rec.code, 0);
    const rep = await deno("report", "--by", "harness");
    assertEquals(rep.code, 0);
    assertStringIncludes(new TextDecoder().decode(rep.stdout), "| codex | 1 | 1 | 2.0 |");
    assertEquals((await deno("report", "--by", "nope")).code, 2);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

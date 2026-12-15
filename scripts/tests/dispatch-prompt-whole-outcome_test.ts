// Whole-outcome request (issue #789, RF-09 to RF-11 of docs/specs/verifiable-done-contract.md):
// intake check, per-request budget and the worker prompt. The default worker prompt is covered by
// the snapshots of dispatch-prompt_test.ts, which must not change.

import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import {
  buildContextPacket,
  renderContextPacketPrompt,
} from "../lib/orchestrator/context-packet.ts";
import {
  buildDispatchPrompt,
  type DispatchIssue,
  type DispatchPromptInput,
} from "../lib/orchestrator/dispatch-prompt.ts";
import {
  checkWholeOutcome,
  DEFAULT_WORKER_CAPS,
  parseBudget,
} from "../lib/orchestrator/whole-outcome.ts";

const ROOT = new URL("../../", import.meta.url);
const STATUS = "/repo/.claude/vetor/status/feat-50-checkout.md";
const MODULE_TEST_MAP = `# Module Test Map

## Comandos por módulo

| Módulo | Comando headless | Notas |
|--------|------------------|-------|
| \`root\` | \`deno task test\` | raiz |

## Detecção de módulo por arquivos alterados

| Prefixo do path | Módulo |
|-----------------|--------|
| \`./\` | \`root\` |
`;

const PARAGRAPH =
  "Make checkout fast on low-end phones. Speed matters more than visual polish. Payments must " +
  "not change. Show before/after timings.";

function requestBody(contract: string): string {
  return `${PARAGRAPH}\n\n## Done contract\n${contract}\n`;
}

const FULL_CONTRACT = [
  "Goal: checkout p95 under 2 s on a low-end Android profile",
  "Must not change: src/payments/** ; payments API responses",
  "Evidence: before/after p95 timings",
  "Budget: 300 turns, 24 h",
].join("\n");

const request: DispatchIssue = {
  number: 50,
  title: "feat: fast checkout",
  body: requestBody(FULL_CONTRACT),
};

const base: Omit<DispatchPromptInput, "role"> = {
  issues: [request],
  branch: "feat/50-checkout",
  baseBranch: "master",
  statusFile: STATUS,
};

Deno.test("parseBudget: turns or cost, with an optional deadline", () => {
  assertEquals(parseBudget("300 turns, 24 h"), { budget: { turns: 300, deadlineHours: 24 } });
  assertEquals(parseBudget("$20 ; 12 hours"), { budget: { costUsd: 20, deadlineHours: 12 } });
  assertEquals(parseBudget("15.5 USD, 2 days"), { budget: { costUsd: 15.5, deadlineHours: 48 } });
  assertEquals(parseBudget("500 turns"), { budget: { turns: 500 } });
});

Deno.test("parseBudget: never guesses an unknown or incomplete budget", () => {
  assert(parseBudget("soon")?.error);
  assert(parseBudget("300 turns, whenever")?.error);
  assertStringIncludes(parseBudget("24 h").error ?? "", "turns or cost");
  assert(parseBudget("0 turns").error);
});

Deno.test("checkWholeOutcome: accepts a paragraph with a measurable goal, evidence and budget", () => {
  const result = checkWholeOutcome(request.body);
  assert(result.ok);
  assertEquals(result.request, PARAGRAPH);
  assertEquals(result.contract.evidence, ["before/after p95 timings"]);
  assertEquals(result.budget, { turns: 300, deadlineHours: 24 });
});

Deno.test("checkWholeOutcome: no budget means the default caps", () => {
  const result = checkWholeOutcome(
    requestBody("Goal: checkout p95 under 2 s\nEvidence: before/after p95 timings"),
  );
  assert(result.ok);
  assertEquals(result.budget, undefined);
});

Deno.test("checkWholeOutcome: refuses a request without evidence and offers /vetor:spec", () => {
  const result = checkWholeOutcome(requestBody("Goal: checkout p95 under 2 s"));
  assert(!result.ok);
  assert(result.reasons.some((reason) => reason.includes("evidence")), result.reasons.join("\n"));
  assertStringIncludes(result.message, "/vetor:spec");
});

Deno.test("checkWholeOutcome: refuses a request without a measurable goal", () => {
  const result = checkWholeOutcome(
    requestBody("Goal: make checkout better\nEvidence: before/after p95 timings"),
  );
  assert(!result.ok);
  assert(result.reasons.some((reason) => reason.includes("not measurable")));
  assertStringIncludes(result.message, "/vetor:spec");
});

Deno.test("checkWholeOutcome: refuses a paragraph with no done contract or a bad budget", () => {
  const bare = checkWholeOutcome(PARAGRAPH);
  assert(!bare.ok);
  assert(bare.reasons.some((reason) => reason.includes("Done contract")));

  const badBudget = checkWholeOutcome(
    requestBody("Goal: checkout p95 under 2 s\nEvidence: timings\nBudget: a lot"),
  );
  assert(!badBudget.ok);
  assert(badBudget.reasons.some((reason) => reason.includes("Budget")));
});

Deno.test("ContextPacket carries the paragraph, the done contract and the budget", () => {
  const checked = checkWholeOutcome(request.body);
  assert(checked.ok);
  const packet = buildContextPacket({
    issue: request,
    slug: "checkout",
    worktree: { branch: "feat/50-checkout", baseBranch: "master" },
    moduleTestMap: MODULE_TEST_MAP,
    wholeOutcome: { request: checked.request, budget: checked.budget },
  });
  assertEquals(packet.context.wholeOutcome, {
    request: PARAGRAPH,
    budget: { turns: 300, deadlineHours: 24 },
  });
  assertEquals(
    packet.context.doneContract?.goal,
    "checkout p95 under 2 s on a low-end Android profile",
  );
  assertStringIncludes(renderContextPacketPrompt(packet), '"wholeOutcome"');
});

Deno.test("worker prompt: the declared budget replaces the default caps", () => {
  const prompt = buildDispatchPrompt({
    ...base,
    role: "worker",
    wholeOutcome: { budget: { turns: 300, deadlineHours: 24 }, deadline: "2026-12-16T18:00:00Z" },
  });
  assertStringIncludes(prompt, "## Whole-outcome request (#50)");
  assertStringIncludes(prompt, "300 turns");
  assertStringIncludes(prompt, "2026-12-16T18:00:00Z");
  assertStringIncludes(prompt, "does not apply");
  assert(!prompt.includes("no orçamento de 5 iterações"));
  assert(!prompt.includes("FAILED_MAX_ITERATIONS` dizendo"));
  // Budget exhausted: progress, what is left and what was missing, then BLOCKED_WAITING (RF-10).
  for (const line of ["Progress:", "Left:", "Missing:", "BLOCKED_WAITING"]) {
    assertStringIncludes(prompt, line);
  }
  // Escalation by reversibility (RF-11).
  assertStringIncludes(prompt, "Decisions:");
  assertStringIncludes(prompt, "one-line reason");
  assertStringIncludes(prompt, "public interfaces");
  assertStringIncludes(prompt, "recommendation");
  assertStringIncludes(prompt, "safest assumption");
  // One worker, no decomposition (RF-09).
  assertStringIncludes(prompt, "Do not split");
});

Deno.test("worker prompt: a request without budget keeps the default caps", () => {
  const prompt = buildDispatchPrompt({ ...base, role: "worker", wholeOutcome: {} });
  assertStringIncludes(prompt, "## Whole-outcome request (#50)");
  assertStringIncludes(prompt, "default caps");
  assertStringIncludes(prompt, `${DEFAULT_WORKER_CAPS.iterations} iterations`);
  assertStringIncludes(prompt, `${DEFAULT_WORKER_CAPS.maxTurns} turns`);
  assertStringIncludes(prompt, "no orçamento de 5 iterações");
});

Deno.test("worker prompt: other workers keep the defaults", () => {
  const prompt = buildDispatchPrompt({ ...base, role: "worker" });
  assert(!prompt.includes("Whole-outcome"));
  assertStringIncludes(prompt, "no orçamento de 5 iterações");
});

Deno.test("worker prompt: a whole-outcome request is exactly one issue in one worker", () => {
  assertThrows(
    () =>
      buildDispatchPrompt({
        ...base,
        role: "worker",
        issues: [request, { number: 51, title: "fix: other", body: "x" }],
        wholeOutcome: {},
      }),
    Error,
    "one issue",
  );
  assertThrows(
    () => buildDispatchPrompt({ ...base, role: "fix", worktreePath: "/wt", wholeOutcome: {} }),
    Error,
    "worker",
  );
});

Deno.test("DEFAULT_WORKER_CAPS matches the issue-worker agent and the fix skill", async () => {
  const agent = await Deno.readTextFile(new URL("agents/issue-worker.md", ROOT));
  assertStringIncludes(agent, `maxTurns: ${DEFAULT_WORKER_CAPS.maxTurns}\n`);
  assertEquals(DEFAULT_WORKER_CAPS.iterations, 5);
});

async function runCli(body: string): Promise<{ code: number; stdout: string; stderr: string }> {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      `${dir}/issues.json`,
      JSON.stringify([{ number: 50, title: "feat: fast checkout", body }]),
    );
    await Deno.writeTextFile(`${dir}/module-test-map.md`, MODULE_TEST_MAP);
    const out = await new Deno.Command(Deno.execPath(), {
      args: [
        "run",
        "-A",
        new URL("scripts/dispatch-prompt.ts", ROOT).pathname,
        "--role",
        "worker",
        "--whole-outcome",
        "--issue",
        "50",
        "--branch",
        "feat/50-checkout",
        "--base",
        "master",
        "--status-file",
        STATUS,
        "--module-test-map",
        `${dir}/module-test-map.md`,
        "--issue-json",
        `${dir}/issues.json`,
      ],
      stdout: "piped",
      stderr: "piped",
    }).output();
    const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    return { code: out.code, stdout: decode(out.stdout), stderr: decode(out.stderr) };
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("CLI --whole-outcome: dispatches a complete request with packet and budget", async () => {
  const { code, stdout, stderr } = await runCli(request.body);
  assertEquals(code, 0, stderr);
  assertStringIncludes(stdout, '"wholeOutcome"');
  assertStringIncludes(stdout, '"doneContract"');
  assertStringIncludes(stdout, "## Whole-outcome request (#50)");
  assertStringIncludes(stdout, "300 turns");
  // The deadline is absolute: the dispatch time plus the declared hours.
  assert(/Deadline: \d{4}-\d{2}-\d{2}T/.test(stdout), stdout);
});

Deno.test("CLI --whole-outcome: refuses a request without goal or evidence", async () => {
  const { code, stdout, stderr } = await runCli(requestBody("Goal: make it nicer"));
  assertEquals(code, 1);
  assertEquals(stdout, "");
  assertStringIncludes(stderr, "/vetor:spec");
  assertStringIncludes(stderr, "evidence");
  assertStringIncludes(stderr, "not measurable");
});

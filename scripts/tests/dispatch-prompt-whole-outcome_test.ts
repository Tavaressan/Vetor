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

function requestBody(contract: string, heading = "## Done contract"): string {
  return `${PARAGRAPH}\n\n${heading}\n${contract}\n`;
}

const FULL_CONTRACT = [
  "Goal: checkout p95 under 2 s on a low-end Android profile",
  "Must not change: src/payments/** ; payments API responses",
  "Evidence: before/after p95 timings",
  "Budget: 100 turns, 24 h",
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

Deno.test("parseBudget: turns or cost, and a deadline", () => {
  assertEquals(parseBudget("100 turns, 24 h"), { budget: { turns: 100, deadlineHours: 24 } });
  assertEquals(parseBudget("$20 ; 12 hours"), { budget: { costUsd: 20, deadlineHours: 12 } });
  assertEquals(parseBudget("15.5 USD, 2 days"), { budget: { costUsd: 15.5, deadlineHours: 48 } });
  assertEquals(parseBudget(`${DEFAULT_WORKER_CAPS.maxTurns} turns, 1 h`), {
    budget: { turns: DEFAULT_WORKER_CAPS.maxTurns, deadlineHours: 1 },
  });
});

Deno.test("parseBudget: never guesses an unknown or incomplete budget", () => {
  assert(parseBudget("soon")?.error);
  assert(parseBudget("100 turns, whenever")?.error);
  assertStringIncludes(parseBudget("24 h").error ?? "", "turns or cost");
  assertStringIncludes(parseBudget("100 turns").error ?? "", "deadline");
  assertStringIncludes(parseBudget("$20").error ?? "", "deadline");
  assert(parseBudget("0 turns, 1 h").error);
});

Deno.test("parseBudget: refuses turns above the default cap and points to #695", () => {
  const error = parseBudget(`${DEFAULT_WORKER_CAPS.maxTurns + 1} turns, 24 h`).error ?? "";
  assertStringIncludes(error, String(DEFAULT_WORKER_CAPS.maxTurns));
  assertStringIncludes(error, "#695");
});

Deno.test("parseBudget: rejects duplicate items", () => {
  assertStringIncludes(parseBudget("100 turns, 50 turns, 24 h").error ?? "", "duplicate");
  assertStringIncludes(parseBudget("100 turns, 1 d, 24 h").error ?? "", "duplicate");
  assertStringIncludes(parseBudget("$5, 6 USD, 24 h").error ?? "", "duplicate");
});

Deno.test("checkWholeOutcome: accepts a paragraph with a measurable goal, evidence and budget", () => {
  const result = checkWholeOutcome(request.body);
  assert(result.ok);
  assertEquals(result.request, PARAGRAPH);
  assertEquals(result.contract.evidence, ["before/after p95 timings"]);
  assertEquals(result.budget, { turns: 100, deadlineHours: 24 });
});

Deno.test("checkWholeOutcome: an indented heading splits the paragraph like parseDoneContract", () => {
  const result = checkWholeOutcome(requestBody(FULL_CONTRACT, "  ## Done contract"));
  assert(result.ok);
  assertEquals(result.request, PARAGRAPH);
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

Deno.test("checkWholeOutcome: refuses no done contract, a bad budget or too many turns", () => {
  const bare = checkWholeOutcome(PARAGRAPH);
  assert(!bare.ok);
  assert(bare.reasons.some((reason) => reason.includes("Done contract")));

  for (const budget of ["a lot", "300 turns, 24 h", "100 turns"]) {
    const refused = checkWholeOutcome(
      requestBody(`Goal: checkout p95 under 2 s\nEvidence: timings\nBudget: ${budget}`),
    );
    assert(!refused.ok, budget);
    assert(refused.reasons.some((reason) => reason.includes("Budget")), refused.reasons.join());
  }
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
    budget: { turns: 100, deadlineHours: 24 },
  });
  assertEquals(
    packet.context.doneContract?.goal,
    "checkout p95 under 2 s on a low-end Android profile",
  );
  assertStringIncludes(renderContextPacketPrompt(packet), '"wholeOutcome"');
});

const BUDGETED = {
  budget: { turns: 100, costUsd: 20, deadlineHours: 24 },
  deadline: "2026-12-16T18:00:00Z",
};

Deno.test("worker prompt: the declared budget replaces the default iteration budget", () => {
  const prompt = buildDispatchPrompt({ ...base, role: "worker", wholeOutcome: BUDGETED });
  assertStringIncludes(prompt, "## Whole-outcome request (#50)");
  assertStringIncludes(prompt, "100 turns");
  assertStringIncludes(prompt, "2026-12-16T18:00:00Z");
  assertStringIncludes(prompt, "does not apply");
  assert(!prompt.includes("no orçamento de 5 iterações"));
  assert(!prompt.includes("FAILED_MAX_ITERATIONS` dizendo"));
  // Budget exhausted: progress, what is left and what was missing, then BLOCKED_WAITING (RF-10).
  for (const line of ["Progress:", "Left:", "Missing:", "BLOCKED_WAITING"]) {
    assertStringIncludes(prompt, line);
  }
  // One worker, no decomposition (RF-09).
  assertStringIncludes(prompt, "Do not split");
});

Deno.test("worker prompt: one dispatch, no continuation; cost is advisory; deadline recorded", () => {
  const prompt = buildDispatchPrompt({ ...base, role: "worker", wholeOutcome: BUDGETED });
  assert(!prompt.includes("continue you"), "no continuation dispatch");
  assertStringIncludes(prompt, "one dispatch");
  assertStringIncludes(prompt, `${DEFAULT_WORKER_CAPS.maxTurns} turns`);
  assertStringIncludes(prompt, "advisory");
  assertStringIncludes(prompt, "`Deadline: 2026-12-16T18:00:00Z`");
});

Deno.test("worker prompt: QUESTION lines take priority within the 5-line Decisions block", () => {
  const prompt = buildDispatchPrompt({ ...base, role: "worker", wholeOutcome: BUDGETED });
  assertStringIncludes(prompt, "Decisions:");
  assertStringIncludes(prompt, "one-line reason");
  assertStringIncludes(prompt, "public interfaces");
  assertStringIncludes(prompt, "recommendation");
  assertStringIncludes(prompt, "safest assumption");
  assertStringIncludes(prompt, "take priority");
  assertStringIncludes(prompt, "5 lines or fewer");
  assertStringIncludes(prompt, "single line");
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

Deno.test("fix prompt: a re-dispatch keeps the whole-outcome section and the same deadline", () => {
  const prompt = buildDispatchPrompt({
    ...base,
    role: "fix",
    worktreePath: "/wt/checkout",
    wholeOutcome: BUDGETED,
  });
  assertStringIncludes(prompt, "## Whole-outcome request (#50)");
  assertStringIncludes(prompt, "2026-12-16T18:00:00Z");
});

Deno.test("worker prompt: a whole-outcome request is exactly one non-spike issue", () => {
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
    () => buildDispatchPrompt({ ...base, role: "ship", worktreePath: "/wt", wholeOutcome: {} }),
    Error,
    "worker",
  );
  assertThrows(
    () =>
      buildDispatchPrompt({
        ...base,
        role: "worker",
        branch: "docs/50-checkout",
        issues: [{ ...request, spike: true }],
        wholeOutcome: {},
      }),
    Error,
    "spike",
  );
});

Deno.test("DEFAULT_WORKER_CAPS matches the issue-worker agent and the fix skill", async () => {
  const agent = await Deno.readTextFile(new URL("agents/issue-worker.md", ROOT));
  assertStringIncludes(agent, `maxTurns: ${DEFAULT_WORKER_CAPS.maxTurns}\n`);
  assertEquals(DEFAULT_WORKER_CAPS.iterations, 5);
});

Deno.test("Decisions: block with a QUESTION line survives `vetor-checks.sh decisions`", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const question = "- QUESTION: store carts as JSON or SQLite?; recommendation: SQLite; " +
      "assumed: JSON behind an adapter — the save format is hard to change later";
    const status = `${dir}/status.md`;
    await Deno.writeTextFile(
      status,
      [
        "# Agent Status — feat/50-checkout",
        "Status: GREEN",
        "",
        "Decisions:",
        question,
        "- Cached the price list in memory — easy to drop later",
        "",
      ].join("\n"),
    );
    const out = await new Deno.Command("bash", {
      args: [new URL("scripts/vetor-checks.sh", ROOT).pathname, "decisions", status],
      stdout: "piped",
      stderr: "piped",
    }).output();
    const stdout = new TextDecoder().decode(out.stdout);
    assertEquals(out.code, 0);
    assertEquals(new TextDecoder().decode(out.stderr), "");
    assertStringIncludes(stdout, question);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("coordinator reference: one dispatch, marker, --whole-outcome and --deadline", async () => {
  const ref = await Deno.readTextFile(
    new URL("skills/coordinator/references/whole-outcome.md", ROOT),
  );
  assertStringIncludes(ref, "Request type: whole-outcome");
  assertStringIncludes(ref, "--whole-outcome");
  assertStringIncludes(ref, "--deadline");
  assertStringIncludes(ref, "#695");
  assertStringIncludes(ref, "advisory");
  assert(!ref.includes("continuation"), "no continuation dispatches");
});

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(body: string, extra: string[] = [], role = "worker"): Promise<CliResult> {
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
        role,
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
        ...extra,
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

function deadlineOf(stdout: string): number {
  const match = stdout.match(/Deadline: (\d{4}-\d{2}-\d{2}T[0-9:.]+Z)/);
  assert(match, stdout);
  return Date.parse(match[1]);
}

Deno.test("CLI --whole-outcome: dispatches a complete request; deadline is now + hours", async () => {
  const before = Date.now();
  const { code, stdout, stderr } = await runCli(request.body);
  const after = Date.now();
  assertEquals(code, 0, stderr);
  assertStringIncludes(stdout, '"wholeOutcome"');
  assertStringIncludes(stdout, '"doneContract"');
  assertStringIncludes(stdout, "## Whole-outcome request (#50)");
  assertStringIncludes(stdout, "100 turns");
  const deadline = deadlineOf(stdout);
  const hours = 24 * 3_600_000;
  assert(deadline >= before + hours - 1_000 && deadline <= after + hours + 1_000, String(deadline));
});

Deno.test("CLI --deadline overrides the computed deadline", async () => {
  const fixed = new Date(Date.now() + 5 * 3_600_000);
  fixed.setUTCMilliseconds(0);
  const iso = fixed.toISOString().replace(".000Z", "Z");
  const { code, stdout, stderr } = await runCli(request.body, ["--deadline", iso]);
  assertEquals(code, 0, stderr);
  assertEquals(deadlineOf(stdout), fixed.getTime());
});

Deno.test("CLI --deadline: refuses an unparseable, non-UTC or past deadline", async () => {
  const past = new Date(Date.now() - 3_600_000).toISOString();
  for (const value of ["tomorrow", "2099-01-01T00:00:00+02:00", "2099-13-01T00:00:00Z", past]) {
    const { code, stdout, stderr } = await runCli(request.body, ["--deadline", value]);
    assertEquals(code, 1, value);
    assertEquals(stdout, "");
    assertStringIncludes(stderr, "--deadline");
  }
});

Deno.test("CLI --whole-outcome: a fix re-dispatch with a deadline budget needs --deadline", async () => {
  const missing = await runCli(request.body, ["--worktree", "/wt/checkout"], "fix");
  assertEquals(missing.code, 1);
  assertStringIncludes(missing.stderr, "--deadline");
  const iso = new Date(Date.now() + 3_600_000).toISOString();
  const ok = await runCli(request.body, ["--worktree", "/wt/checkout", "--deadline", iso], "fix");
  assertEquals(ok.code, 0, ok.stderr);
  assertEquals(deadlineOf(ok.stdout), Date.parse(iso));
});

Deno.test("CLI --whole-outcome: refuses a request without goal or evidence", async () => {
  const { code, stdout, stderr } = await runCli(requestBody("Goal: make it nicer"));
  assertEquals(code, 1);
  assertEquals(stdout, "");
  assertStringIncludes(stderr, "/vetor:spec");
  assertStringIncludes(stderr, "evidence");
  assertStringIncludes(stderr, "not measurable");
});

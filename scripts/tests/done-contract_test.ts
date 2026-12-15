// Done contract gate helpers (RF-02, RF-03, RF-04 of docs/specs/verifiable-done-contract.md,
// issue #787).

import { assert, assertEquals, assertMatch } from "@std/assert";
import { fileURLToPath } from "node:url";
import {
  type DoneContract,
  evidenceGaps,
  goalFlag,
  issueNumbersFor,
  parseEvidenceBlock,
  protectedPathViolations,
} from "../lib/done-contract.ts";

const CONTRACT: DoneContract = {
  goal: "checkout p95 under 2 s",
  mustNotChange: ["src/payments/**", "payments API responses", "README.md"],
  evidence: ["before/after p95 timings", "screen recording of checkout"],
  allowedJudgeChanges: [],
};

const GOOD_STATUS = [
  "# Agent Status — perf/900-checkout",
  "Status: GREEN",
  "Tested: abc1234 deno task test pass",
  "Evidence:",
  "- before/after p95 timings: 3.4 s -> 1.7 s",
  "- Screen recording of checkout: docs/evidence/900/before-after.webm",
  "- payments API responses: deno test tests/payments_test.ts pass",
  "Decisions:",
  "- Kept the cache — simpler",
].join("\n");

Deno.test("goalFlag accepts goals with a number, a comparison or an observable state", () => {
  assertEquals(goalFlag("checkout p95 under 2 s"), undefined);
  assertEquals(goalFlag("the import page renders without errors"), undefined);
  assertEquals(goalFlag("`deno task test` passes on Windows"), undefined);
});

Deno.test("goalFlag flags a vague goal with a suggested rewrite", () => {
  const flag = goalFlag("make it better");
  assert(flag !== undefined);
  assertMatch(flag, /not measurable/);
  assertMatch(flag, /make it better/);
  assertMatch(flag, /suggested rewrite/);
});

Deno.test("parseEvidenceBlock returns the block lines and stops at the next field", () => {
  assertEquals(parseEvidenceBlock(GOOD_STATUS), [
    "before/after p95 timings: 3.4 s -> 1.7 s",
    "Screen recording of checkout: docs/evidence/900/before-after.webm",
    "payments API responses: deno test tests/payments_test.ts pass",
  ]);
  assertEquals(parseEvidenceBlock("Status: GREEN\n"), undefined);
});

Deno.test("evidenceGaps is empty when every item and protected behavior has a line", () => {
  assertEquals(evidenceGaps([CONTRACT], GOOD_STATUS), []);
});

Deno.test("evidenceGaps reports a missing Evidence: block with the requested items", () => {
  const gaps = evidenceGaps([CONTRACT], "Status: GREEN\n");
  assertEquals(gaps.length, 1);
  assertMatch(gaps[0], /Evidence: block/);
  assertMatch(gaps[0], /before\/after p95 timings/);
});

Deno.test("evidenceGaps reports an item listed as missing and an absent protected behavior", () => {
  const status = [
    "Status: GREEN",
    "Evidence:",
    "- before/after p95 timings: 3.4 s -> 1.7 s",
    "- screen recording of checkout: missing (no device available)",
  ].join("\n");
  const gaps = evidenceGaps([CONTRACT], status);
  assertEquals(gaps.length, 2);
  assertMatch(gaps[0], /screen recording of checkout.*missing/);
  assertMatch(gaps[1], /payments API responses/);
});

Deno.test("evidenceGaps requires nothing when the contract asks for no evidence", () => {
  const contract = { ...CONTRACT, mustNotChange: ["src/**"], evidence: [] };
  assertEquals(evidenceGaps([contract], "Status: GREEN\n"), []);
  assertEquals(evidenceGaps([], "Status: GREEN\n"), []);
});

Deno.test("protectedPathViolations matches globs, plain files and directories", () => {
  const files = ["src/payments/api/charge.ts", "README.md", "src/cart.ts", "docs/x.md"];
  assertEquals(protectedPathViolations([CONTRACT], files), [
    { file: "src/payments/api/charge.ts", pattern: "src/payments/**" },
    { file: "README.md", pattern: "README.md" },
  ]);
  const dirContract = { ...CONTRACT, mustNotChange: ["docs/", "src/*.ts"] };
  assertEquals(protectedPathViolations([dirContract], files), [
    { file: "src/cart.ts", pattern: "src/*.ts" },
    { file: "docs/x.md", pattern: "docs/" },
  ]);
});

Deno.test("issueNumbersFor reads the branch number and the status Issue lines", () => {
  assertEquals(issueNumbersFor("feat/787-done", "Iteration: 2/5 (Issue #790)\n"), [787, 790]);
  assertEquals(issueNumbersFor("main", ""), []);
});

const CLI = fileURLToPath(new URL("../done-contract.ts", import.meta.url));

async function runFlag(bodies: Record<number, string>, ...issues: number[]) {
  const bin = await Deno.makeTempDir();
  try {
    for (const [n, body] of Object.entries(bodies)) {
      await Deno.writeTextFile(`${bin}/body-${n}.md`, body);
    }
    await Deno.writeTextFile(
      `${bin}/gh`,
      `#!/usr/bin/env bash\nf="${bin}/body-$3.md"\n[ -f "$f" ] || exit 1\ncat "$f"\n`,
    );
    await Deno.chmod(`${bin}/gh`, 0o755);
    const out = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", CLI, "flag", ...issues.flatMap((n) => ["--issue", String(n)])],
      env: { PATH: `${bin}:${Deno.env.get("PATH") ?? ""}` },
      stdout: "piped",
      stderr: "piped",
    }).output();
    return { code: out.code, stdout: new TextDecoder().decode(out.stdout) };
  } finally {
    await Deno.remove(bin, { recursive: true });
  }
}

Deno.test("done-contract.ts flag prints a plan note for a vague goal and never blocks", async () => {
  const r = await runFlag(
    {
      1: "## Done contract\nGoal: make it better\n",
      2: "## Done contract\nGoal: p95 under 2 s\n",
      3: "No contract.\n",
      4: "## Done contract\nEvidence: timings\n",
    },
    1,
    2,
    3,
    4,
    5,
  );
  assertEquals(r.code, 0);
  const lines = r.stdout.trim().split("\n");
  assertEquals(lines.length, 2);
  assertMatch(lines[0], /^#1: .*not measurable.*suggested rewrite/);
  assertMatch(lines[1], /^#4: .*ignored.*Goal/);
});

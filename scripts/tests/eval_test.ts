import { assertAlmostEquals, assertEquals } from "@std/assert";
import {
  classifyHiddenTestFailure,
  clusterFailures,
  compareRuns,
  type EvalCase,
  exportsSymbol,
  gradeCase,
  graduationEvidence,
  hiddenTestRisks,
  isBookkeeping,
  isHeldOut,
  labelOutcomes,
  type Observation,
  prNumber,
  score,
  shouldRollBack,
  validateCase,
  wilsonLower,
} from "../lib/eval.ts";

const sha = "a".repeat(40);
const base: EvalCase = {
  id: "c1",
  type: "fix",
  baseSha: sha,
  issue: 1,
  rationale: "bug fix confined to scripts/",
  expected: { testsMustPass: true, allowedPaths: ["scripts/"], maxChangedLines: 50 },
  heldOut: false,
};
const green: Observation = {
  caseId: "c1",
  testsPassed: true,
  changedFiles: ["scripts/a.ts"],
  changedLines: 10,
  status: "GREEN",
};

Deno.test("validateCase: requires full sha, rationale and criteria", () => {
  assertEquals(validateCase(base), []);
  assertEquals(validateCase({ ...base, baseSha: "abc123" }).length, 1);
  assertEquals(validateCase({ ...base, rationale: " ", expected: {} }).length, 2);
});

Deno.test("isHeldOut: stable per id and roughly the requested share", () => {
  assertEquals(isHeldOut("x-1"), isHeldOut("x-1"));
  const held =
    Array.from({ length: 1000 }, (_, i) => isHeldOut(`case-${i}`)).filter(Boolean).length;
  assertEquals(held > 150 && held < 250, true);
});

Deno.test("gradeCase: passes a clean run, fails on scope, tests, status", () => {
  assertEquals(gradeCase(base, green).pass, true);
  assertEquals(gradeCase(base, { ...green, changedFiles: ["hooks/x.ts"] }).pass, false);
  assertEquals(gradeCase(base, { ...green, testsPassed: null }).pass, false);
  assertEquals(gradeCase(base, { ...green, status: "BLOCKED_WAITING" }).pass, false);
});

Deno.test("gradeCase: a low-cost miss (diff size) does not fail the case but lowers the score", () => {
  const r = gradeCase(base, { ...green, changedLines: 60 });
  assertEquals(r.pass, true);
  assertEquals(score([r]).weighted < 1, true);
});

Deno.test("score: high-cost failures weigh more than low-cost ones", () => {
  const ok = gradeCase(base, green);
  const highMiss = gradeCase(base, { ...green, testsPassed: false });
  const lowMiss = gradeCase(base, { ...green, changedLines: 60 });
  assertEquals(score([highMiss]).weighted < score([lowMiss]).weighted, true);
  assertEquals(score([ok]).weighted, 1);
});

Deno.test("compareRuns: finds regressions, improvements and unmatched cases", () => {
  const c2 = { ...base, id: "c2" };
  const a = [gradeCase(base, green), gradeCase(c2, { ...green, caseId: "c2", testsPassed: false })];
  const b = [
    gradeCase(base, { ...green, testsPassed: false }),
    gradeCase(c2, { ...green, caseId: "c2" }),
  ];
  const cmp = compareRuns(a, b);
  assertEquals([cmp.regressions, cmp.improvements], [["c1"], ["c2"]]);
  assertEquals(compareRuns(a, [b[0]]).unmatched, ["c2"]);
});

Deno.test("wilsonLower and graduation: small n never graduates", () => {
  assertAlmostEquals(wilsonLower(10, 10), 0.722, 0.01);
  assertEquals(wilsonLower(0, 0), 0);
  const pass = (type: "fix") => ({ caseId: "x", type, heldOut: false, pass: true, checks: [] });
  const few = graduationEvidence(Array.from({ length: 10 }, () => pass("fix")));
  assertEquals(few[0].eligible, false);
  const many = graduationEvidence(Array.from({ length: 100 }, () => pass("fix")));
  assertEquals(many[0].eligible, true);
});

Deno.test("shouldRollBack: needs a full window below the rate", () => {
  assertEquals(shouldRollBack([false, false, false]), false);
  assertEquals(shouldRollBack(Array(10).fill(false)), true);
  assertEquals(shouldRollBack([...Array(8).fill(true), true, false]), false);
});

Deno.test("clusterFailures: ignores successes and ranks by frequency", () => {
  const rows = [
    { status: "GREEN", model: "sonnet" },
    { status: "FAILED_MAX_ITERATIONS", model: "haiku" },
    { status: "FAILED_MAX_ITERATIONS", model: "haiku" },
    { status: "BLOCKED_WAITING", model: null },
  ];
  const c = clusterFailures(rows);
  assertEquals(c[0], { key: "FAILED_MAX_ITERATIONS / haiku", count: 2, share: 2 / 3 });
  assertEquals(c.length, 2);
});

Deno.test("labelOutcomes: reverted, fixed-forward within window, stable otherwise", () => {
  const commits = [
    { sha: "1", subject: "feat: add thing", date: "2026-01-01", files: ["a.ts"] },
    { sha: "2", subject: "fix: repair thing", date: "2026-01-05", files: ["a.ts"] },
    { sha: "3", subject: "feat: other change", date: "2026-01-06", files: ["b.ts"] },
    { sha: "4", subject: 'Revert "feat: other change"', date: "2026-01-07", files: ["b.ts"] },
    { sha: "5", subject: "chore: tidy", date: "2026-01-08", files: ["c.ts"] },
  ];
  const out = labelOutcomes(commits).map((c) => [c.sha, c.outcome, c.evidence]);
  assertEquals(out, [
    ["1", "fixed-forward", "2"],
    ["2", "stable", null],
    ["3", "reverted", "4"],
    ["4", "stable", null],
    ["5", "stable", null],
  ]);
  assertEquals(labelOutcomes(commits, 2)[0].outcome, "stable");
});

Deno.test("labelOutcomes: requireReference ignores a same-file fix that never names the change", () => {
  const commits = [
    { sha: "abcdef1234", subject: "feat: add thing (#10)", date: "2026-01-01", files: ["a.ts"] },
    {
      sha: "2",
      subject: "fix: unrelated tweak",
      date: "2026-01-02",
      files: ["a.ts"],
      message: "fix: unrelated tweak\n",
    },
    {
      sha: "3",
      subject: "fix: repair thing",
      date: "2026-01-03",
      files: ["a.ts"],
      message: "fix: repair thing\n\nFollow-up to #10",
    },
  ];
  assertEquals(labelOutcomes(commits)[0].evidence, "2");
  assertEquals(labelOutcomes(commits, { requireReference: true })[0].evidence, "3");
  assertEquals(labelOutcomes(commits.slice(0, 2), { requireReference: true })[0].outcome, "stable");
});

Deno.test("isBookkeeping and prNumber", () => {
  assertEquals(isBookkeeping("chore: bump version to 0.5.1"), true);
  assertEquals(isBookkeeping("feat: real change (#5)"), false);
  assertEquals(prNumber("feat: x (#463)"), 463);
  assertEquals(prNumber("feat: x"), null);
});

Deno.test("classifyHiddenTestFailure: missing modules or symbols are unfair, assertion failures are not", () => {
  assertEquals(
    classifyHiddenTestFailure('error: Module not found "file:///x/scripts/lib/mcp.ts"'),
    "unfair",
  );
  assertEquals(
    classifyHiddenTestFailure("TS2305 [ERROR]: Module has no exported member 'x'"),
    "unfair",
  );
  assertEquals(classifyHiddenTestFailure("FAILED | 22 passed | 1 failed"), "failed");
});

Deno.test("hiddenTestRisks: finds relative imports and message-wording assertions", () => {
  const src =
    `import { a } from "../lib/a.ts";\nimport { b } from "./b.ts";\nimport { c } from "@std/assert";\n` +
    `assertStringIncludes(err, "x");\nassertEquals(result.stderr.includes("y"), true);\nassertEquals(1, 1);`;
  const r = hiddenTestRisks(src);
  assertEquals(r.relativeImports, ["../lib/a.ts", "./b.ts"]);
  assertEquals(r.wordingAssertions, 2);
  assertEquals(hiddenTestRisks("assertEquals(a, b);").wordingAssertions, 0);
  assertEquals(r.importedSymbols, [{ path: "../lib/a.ts", names: ["a"] }, {
    path: "./b.ts",
    names: ["b"],
  }]);
  assertEquals(exportsSymbol("export function foo() {}\nexport { bar, baz }", "foo"), true);
  assertEquals(exportsSymbol("export { bar, baz }", "baz"), true);
  assertEquals(exportsSymbol("function foo() {}", "foo"), false);
});

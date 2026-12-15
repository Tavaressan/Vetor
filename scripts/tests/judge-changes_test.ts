import { assertEquals } from "@std/assert";
import { extractJudgeChanges, isJudgeChangeApproved } from "../lib/judge-changes.ts";

const DIFF = [
  "diff --git a/scripts/tests/app_test.ts b/scripts/tests/app_test.ts",
  "--- a/scripts/tests/app_test.ts",
  "+++ b/scripts/tests/app_test.ts",
  "@@ -1,3 +1,3 @@",
  "-  assertEquals(add(1, 2), 3);",
  "+  assertEquals(add(1, 2), 4);",
  "diff --git a/scripts/lib/app.ts b/scripts/lib/app.ts",
  "--- a/scripts/lib/app.ts",
  "+++ b/scripts/lib/app.ts",
  "@@ -1 +1 @@",
  "-export const x = 1;",
  "+export const x = 2;",
].join("\n");

Deno.test("extractJudgeChanges flags removed lines in test files only", () => {
  assertEquals(extractJudgeChanges(DIFF), [
    { file: "scripts/tests/app_test.ts", line: "  assertEquals(add(1, 2), 3);" },
  ]);
});

Deno.test("isJudgeChangeApproved matches full path, basename or path suffix", () => {
  const change = { file: "scripts/tests/app_test.ts", line: "" };
  assertEquals(isJudgeChangeApproved(change, ["scripts/tests/app_test.ts"]), true);
  assertEquals(isJudgeChangeApproved(change, ["app_test.ts"]), true);
  assertEquals(isJudgeChangeApproved(change, ["tests/app_test.ts"]), true);
  assertEquals(isJudgeChangeApproved(change, ["*"]), true);
});

Deno.test("isJudgeChangeApproved rejects a token that is only a partial file name", () => {
  const change = { file: "scripts/tests/my_test.ts", line: "" };
  assertEquals(isJudgeChangeApproved(change, ["test.ts"]), false);
  assertEquals(isJudgeChangeApproved(change, ["_test.ts"]), false);
});

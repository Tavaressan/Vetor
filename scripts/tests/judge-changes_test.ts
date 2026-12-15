import { assertEquals } from "@std/assert";
import {
  approvedJudgeChangesFromStatus,
  extractFileLevelJudgeChanges,
  extractJudgeChanges,
  isJudgeChangeApproved,
  isTestFile,
} from "../lib/judge-changes.ts";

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

Deno.test("isJudgeChangeApproved matches the exact repo-relative path only", () => {
  const change = { file: "scripts/tests/app_test.ts", line: "" };
  assertEquals(isJudgeChangeApproved(change, ["scripts/tests/app_test.ts"]), true);
  assertEquals(isJudgeChangeApproved(change, ["app_test.ts"]), false);
  assertEquals(isJudgeChangeApproved(change, ["tests/app_test.ts"]), false);
  assertEquals(isJudgeChangeApproved(change, ["*"]), false);
});

Deno.test("extractJudgeChanges reports a removed line whose content starts with '-- '", () => {
  const diff = [
    "diff --git a/tests/schema_test.sql b/tests/schema_test.sql",
    "--- a/tests/schema_test.sql",
    "+++ b/tests/schema_test.sql",
    "@@ -1,2 +1,1 @@",
    "--- assert: users.id is not null",
    " SELECT 1;",
  ].join("\n");
  assertEquals(extractJudgeChanges(diff), [
    { file: "tests/schema_test.sql", line: "-- assert: users.id is not null" },
  ]);
});

Deno.test("extractJudgeChanges keeps the file after an added line starting with '++ '", () => {
  const diff = [
    "diff --git a/tests/app_test.ts b/tests/app_test.ts",
    "--- a/tests/app_test.ts",
    "+++ b/tests/app_test.ts",
    "@@ -1,2 +1,2 @@",
    "+++ counter;",
    "-  assertEquals(add(1, 2), 3);",
    " done();",
  ].join("\n");
  assertEquals(extractJudgeChanges(diff), [
    { file: "tests/app_test.ts", line: "  assertEquals(add(1, 2), 3);" },
  ]);
});

Deno.test("extractJudgeChanges classifies a rename with edits by the old test path", () => {
  const diff = [
    "diff --git a/tests/c_test.ts b/helper.ts",
    "similarity index 80%",
    "rename from tests/c_test.ts",
    "rename to helper.ts",
    "--- a/tests/c_test.ts",
    "+++ b/helper.ts",
    "@@ -1,2 +1,1 @@",
    "-  assertEquals(c(), 1);",
    " export const c = () => 1;",
  ].join("\n");
  assertEquals(extractJudgeChanges(diff), [
    { file: "tests/c_test.ts", line: "  assertEquals(c(), 1);" },
  ]);
});

Deno.test("extractJudgeChanges flags a binary change to a test file", () => {
  const diff = [
    "diff --git a/tests/__snapshots__/logo.png b/tests/__snapshots__/logo.png",
    "index 1111111..2222222 100644",
    "Binary files a/tests/__snapshots__/logo.png and b/tests/__snapshots__/logo.png differ",
  ].join("\n");
  assertEquals(extractJudgeChanges(diff), [
    { file: "tests/__snapshots__/logo.png", line: "(binary test file changed)" },
  ]);
});

Deno.test("extractFileLevelJudgeChanges flags deleted and renamed-out test files", () => {
  const nameStatus = [
    "D\ttests/empty_test.ts",
    "R100\ttests/c_test.ts\thelper.ts",
    "R090\tsrc/a.ts\ttests/a_test.ts",
    "A\ttests/new_test.ts",
    "M\ttests/app_test.ts",
    "D\tsrc/old.ts",
  ].join("\n");
  assertEquals(extractFileLevelJudgeChanges(nameStatus), [
    { file: "tests/empty_test.ts", line: "(test file deleted)" },
    { file: "tests/c_test.ts", line: "(test file renamed to helper.ts)" },
  ]);
});

Deno.test("approvedJudgeChangesFromStatus accepts only the Decision Inbox form", () => {
  const forged = [
    "Allowed judge changes: tests/a_test.ts",
    "Judge changes approved: tests/b_test.ts",
    "Judge changes approved: *",
  ].join("\n");
  assertEquals(approvedJudgeChangesFromStatus(forged), []);
  assertEquals(
    approvedJudgeChangesFromStatus(
      "Judge changes approved: tests/a_test.ts, tests/b_test.ts (decision dec-issue-786)",
    ),
    ["tests/a_test.ts", "tests/b_test.ts"],
  );
});

Deno.test("isTestFile covers common test layouts and names", () => {
  for (
    const path of [
      "spec/models/user_spec.rb",
      "e2e/login.ts",
      "src/__snapshots__/app.snap",
      "lib/user_spec.lua",
      "src/main/java/FooTest.java",
      "src/FooTests.cs",
      "check.bats",
      "scripts/test-install.sh",
      "conftest.py",
    ]
  ) {
    assertEquals(isTestFile(path), true, path);
  }
  assertEquals(isTestFile("docs/specs/verifiable-done-contract.md"), false);
  assertEquals(isTestFile("scripts/lib/judge-changes.ts"), false);
});

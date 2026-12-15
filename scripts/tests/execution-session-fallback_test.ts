import { assertEquals, assertThrows } from "@std/assert";
import {
  FAILURE_TRIGGERS,
  isSessionUnavailableReason,
  nextExecutor,
  SESSION_UNAVAILABLE_REASONS,
  unavailableFromAttempts,
} from "../lib/execution/fallback.ts";
import type { FailureReason } from "../lib/execution/fallback.ts";

Deno.test("FAILURE_TRIGGERS lists every RF-09 failure trigger", () => {
  assertEquals([...FAILURE_TRIGGERS], [
    "executor-not-found",
    "quota",
    "rate-limit",
    "non-zero-exit",
    "timeout",
    "empty-output",
    "draft-rejected",
    "host-tests-failed",
  ]);
});

Deno.test("each RF-09 trigger moves the group to the next approved fallback", () => {
  const approved = ["claude-code", "codex", "opencode"];
  for (const reason of FAILURE_TRIGGERS) {
    const decision = nextExecutor({
      approved,
      maxRetryAttempts: 2,
      attempts: [{ executorId: "claude-code", reason }],
      unavailable: new Set(),
    });
    assertEquals(decision.action, "retry");
    if (decision.action === "retry") {
      assertEquals(decision.executorId, "codex");
      assertEquals(decision.attempt, 2);
      assertEquals(decision.skipped, []);
    }
  }
});

Deno.test("retries never select an executor outside the approved list", () => {
  const approved = ["claude-code", "codex"];
  const decision = nextExecutor({
    approved,
    maxRetryAttempts: 2,
    attempts: [
      { executorId: "claude-code", reason: "non-zero-exit" },
      { executorId: "codex", reason: "timeout" },
    ],
    unavailable: new Set(),
  });
  assertEquals(decision.action, "default-worker");
  // "gemini" was never approved and must not be selected.
  assertEquals(decision.skipped, []);
});

Deno.test("retry cap respects maxRetryAttempts after the first dispatch", () => {
  const approved = ["a", "b", "c", "d"];
  // maxRetryAttempts=2 allows 3 total attempts: a (first) + b + c. After c fails, default worker.
  const afterFirst = nextExecutor({
    approved,
    maxRetryAttempts: 2,
    attempts: [{ executorId: "a", reason: "empty-output" }],
    unavailable: new Set(),
  });
  assertEquals(afterFirst, {
    action: "retry",
    executorId: "b",
    attempt: 2,
    skipped: [],
    reasons: ['selected approved executor "b" for attempt 2'],
  });

  const afterSecond = nextExecutor({
    approved,
    maxRetryAttempts: 2,
    attempts: [
      { executorId: "a", reason: "empty-output" },
      { executorId: "b", reason: "draft-rejected" },
    ],
    unavailable: new Set(),
  });
  assertEquals(afterSecond.action, "retry");
  if (afterSecond.action === "retry") assertEquals(afterSecond.executorId, "c");

  const exhausted = nextExecutor({
    approved,
    maxRetryAttempts: 2,
    attempts: [
      { executorId: "a", reason: "empty-output" },
      { executorId: "b", reason: "draft-rejected" },
      { executorId: "c", reason: "host-tests-failed" },
    ],
    unavailable: new Set(),
  });
  assertEquals(exhausted.action, "default-worker");
  assertEquals(exhausted.attempt, 4);
  assertEquals(exhausted.reasons, [
    "retry limit reached (2 retries after the first dispatch)",
  ]);
});

Deno.test("maxRetryAttempts zero falls back to default worker after the first failure", () => {
  const decision = nextExecutor({
    approved: ["claude-code", "codex"],
    maxRetryAttempts: 0,
    attempts: [{ executorId: "claude-code", reason: "executor-not-found" }],
    unavailable: new Set(),
  });
  assertEquals(decision.action, "default-worker");
});

Deno.test("session unavailability marks quota and rate-limit executors", () => {
  assertEquals([...SESSION_UNAVAILABLE_REASONS], ["quota", "rate-limit"]);
  assertEquals(isSessionUnavailableReason("quota"), true);
  assertEquals(isSessionUnavailableReason("rate-limit"), true);
  const nonQuota: FailureReason[] = [
    "executor-not-found",
    "non-zero-exit",
    "timeout",
    "empty-output",
    "draft-rejected",
    "host-tests-failed",
  ];
  for (const reason of nonQuota) {
    assertEquals(isSessionUnavailableReason(reason), false);
  }
});

Deno.test("unavailableFromAttempts collects quota and rate-limit executors across attempts", () => {
  const unavailable = unavailableFromAttempts([
    { executorId: "antigravity", reason: "quota" },
    { executorId: "codex", reason: "timeout" },
    { executorId: "gemini", reason: "rate-limit" },
  ]);
  assertEquals([...unavailable].sort(), ["antigravity", "gemini"]);
});

Deno.test("later dispatch skips session-unavailable executor with availability reason (RF-10)", () => {
  // antigravity failed for quota earlier in the session; a later group must skip it.
  const previousSessionAttempts = [{ executorId: "antigravity", reason: "quota" as const }];
  const unavailable = unavailableFromAttempts(previousSessionAttempts);

  const decision = nextExecutor({
    approved: ["antigravity", "codex", "opencode"],
    maxRetryAttempts: 2,
    attempts: [],
    unavailable,
  });

  assertEquals(decision.action, "retry");
  if (decision.action === "retry") {
    assertEquals(decision.executorId, "codex");
    assertEquals(decision.skipped, [
      {
        executorId: "antigravity",
        reason: "availability",
        detail: 'executor "antigravity" is unavailable for this session (quota/rate limit)',
      },
    ]);
  }
});

Deno.test("session-unavailable executor is skipped during fallback selection too", () => {
  // codex became unavailable earlier in the session; when claude-code fails now,
  // codex is skipped with availability and opencode is selected.
  const unavailable = unavailableFromAttempts([{ executorId: "codex", reason: "rate-limit" }]);
  const decision = nextExecutor({
    approved: ["claude-code", "codex", "opencode"],
    maxRetryAttempts: 2,
    attempts: [{ executorId: "claude-code", reason: "non-zero-exit" }],
    unavailable,
  });
  assertEquals(decision.action, "retry");
  if (decision.action === "retry") {
    assertEquals(decision.executorId, "opencode");
    assertEquals(decision.attempt, 2);
    assertEquals(decision.skipped, [
      {
        executorId: "codex",
        reason: "availability",
        detail: 'executor "codex" is unavailable for this session (quota/rate limit)',
      },
    ]);
  }
});

Deno.test("unavailableFromAttempts preserves previously unavailable executors", () => {
  const previous = new Set(["antigravity"]);
  const unavailable = unavailableFromAttempts(
    [{ executorId: "gemini", reason: "quota" }],
    previous,
  );
  assertEquals([...unavailable].sort(), ["antigravity", "gemini"]);
  // original set not mutated
  assertEquals([...previous], ["antigravity"]);
});

Deno.test("nextExecutor rejects invalid maxRetryAttempts", () => {
  assertThrows(
    () =>
      nextExecutor({
        approved: ["a"],
        maxRetryAttempts: -1,
        attempts: [],
        unavailable: new Set(),
      }),
    RangeError,
  );
  assertThrows(
    () =>
      nextExecutor({
        approved: ["a"],
        maxRetryAttempts: 1.2,
        attempts: [],
        unavailable: new Set(),
      }),
    RangeError,
  );
});

Deno.test("default worker is returned when no approved executor is available", () => {
  const unavailable = new Set(["a", "b"]);
  const decision = nextExecutor({
    approved: ["a", "b"],
    maxRetryAttempts: 2,
    attempts: [],
    unavailable,
  });
  assertEquals(decision.action, "default-worker");
  assertEquals(decision.skipped.map((s) => s.executorId), ["a", "b"]);
  assertEquals(decision.skipped.every((s) => s.reason === "availability"), true);
});

Deno.test("isSessionUnavailableReason follows SESSION_UNAVAILABLE_REASONS", () => {
  for (const reason of FAILURE_TRIGGERS) {
    assertEquals(isSessionUnavailableReason(reason), SESSION_UNAVAILABLE_REASONS.includes(reason));
  }
});

Deno.test("nextExecutor: skipping an unavailable executor does not consume the retry budget", () => {
  const decision = nextExecutor({
    approved: ["codex", "opencode"],
    maxRetryAttempts: 0,
    attempts: [],
    unavailable: new Set(["codex"]),
  });
  assertEquals(decision.action, "retry");
  assertEquals(decision.action === "retry" ? decision.executorId : "", "opencode");
  assertEquals(decision.attempt, 1);
  assertEquals(decision.skipped.map((s) => s.executorId), ["codex"]);
});

Deno.test("nextExecutor: an empty approved list goes to the default worker", () => {
  const decision = nextExecutor({
    approved: [],
    maxRetryAttempts: 2,
    attempts: [],
    unavailable: new Set(),
  });
  assertEquals(decision.action, "default-worker");
});

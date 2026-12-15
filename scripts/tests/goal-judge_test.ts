// Goal judge (#790; docs/specs/verifiable-done-contract.md RF-08): pure input assembly,
// executor choice and verdict handling.

import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  buildJudgeInput,
  decideNext,
  JUDGE_MAX_ROUNDS,
  parseVerdict,
  pickJudgeExecutor,
} from "../lib/goal-judge.ts";

const contract = {
  goal: "checkout p95 under 2 s",
  mustNotChange: ["src/payments/**", "payments API responses"],
  evidence: ["before/after p95 timings"],
  allowedJudgeChanges: [],
};
const evidence = ["- before/after p95 timings: 3.1 s -> 1.7 s"];

Deno.test("judge input holds the contract and the Evidence block only", () => {
  const input = buildJudgeInput(contract, evidence);
  assert(input.includes("checkout p95 under 2 s"));
  assert(input.includes("src/payments/**"));
  assert(input.includes("3.1 s -> 1.7 s"));
  assert(input.includes("MET") && input.includes("NOT MET"));
});

Deno.test("judge input ignores extra fields such as worker reasoning", () => {
  const polluted = { ...contract, conversation: "SECRET REASONING" } as typeof contract;
  assertFalse(buildJudgeInput(polluted, evidence).includes("SECRET REASONING"));
});

Deno.test("judge executor is never the worker's; none available gives null", () => {
  assertEquals(pickJudgeExecutor("codex", ["codex", "opencode", "gemini"]), "opencode");
  assertEquals(pickJudgeExecutor("codex", ["codex"]), null);
  assertEquals(pickJudgeExecutor("codex", []), null);
});

Deno.test("parseVerdict reads met, not met with reason, and rejects anything else", () => {
  assertEquals(parseVerdict("VERDICT: MET"), { kind: "met" });
  assertEquals(parseVerdict("VERDICT: NOT MET - p95 is still 2.4 s"), {
    kind: "not_met",
    reason: "p95 is still 2.4 s",
  });
  assertEquals(parseVerdict("VERDICT: NOT MET").kind, "error");
  assertEquals(parseVerdict("looks fine to me").kind, "error");
  assertEquals(parseVerdict("").kind, "error");
});

Deno.test("met verdict allows GREEN", () => {
  assertEquals(decideNext(0, { kind: "met" }).action, "green");
});

Deno.test("not met returns the reason to the worker until the round cap", () => {
  const first = decideNext(0, { kind: "not_met", reason: "slow" });
  assertEquals(first, { action: "return_to_worker", rejections: 1, reason: "slow" });
  const second = decideNext(1, { kind: "not_met", reason: "slow" });
  assertEquals(second.action, "return_to_worker");
  assertEquals(second.rejections, 2);
});

Deno.test("the 3rd rejection writes BLOCKED_WAITING with the verdict", () => {
  assertEquals(JUDGE_MAX_ROUNDS, 3);
  const third = decideNext(2, { kind: "not_met", reason: "still slow" });
  assertEquals(third.action, "blocked_waiting");
  assertEquals(third.rejections, 3);
  assertEquals(third.reason, "still slow");
});

Deno.test("unavailable and error are never met", () => {
  const unavailable = decideNext(0, { kind: "unavailable" });
  assertEquals(unavailable.action, "skipped");
  assertEquals(unavailable.rejections, 0);
  const error = decideNext(1, { kind: "error", reason: "timeout" });
  assertEquals(error.action, "skipped");
  assertEquals(error.rejections, 1);
  assert(error.reason.includes("timeout"));
});

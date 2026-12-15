// Goal judge before GREEN (#790; docs/specs/verifiable-done-contract.md RF-08).
// Pure functions: they build the judge input, pick another runtime and map a verdict to the next
// step. They invoke no runtime; the procedure is in skills/coordinator/references/goal-judge.md.

import type { DoneContract } from "./done-contract.ts";

/** Rejected rounds after which the group goes to BLOCKED_WAITING. */
export const JUDGE_MAX_ROUNDS = 3;

export type JudgeVerdict =
  | { kind: "met" }
  | { kind: "not_met"; reason: string }
  | { kind: "unavailable" }
  | { kind: "error"; reason: string };

export interface JudgeDecision {
  /** `skipped`: no verdict was obtained; the goal is never reported as met. */
  action: "green" | "return_to_worker" | "blocked_waiting" | "skipped";
  /** Rejected rounds so far. */
  rejections: number;
  reason: string;
}

/**
 * Judge prompt from the contract and the `Evidence:` block lines only (never the worker's
 * conversation or reasoning): fields are copied one by one, so extra properties are dropped.
 */
export function buildJudgeInput(contract: DoneContract, evidenceLines: readonly string[]): string {
  const list = (items: readonly string[]) =>
    items.length === 0 ? "(none)" : items.map((i) => `- ${i}`).join("\n");
  return [
    "You are a reviewer. Decide whether the goal below is met, using only this contract and",
    "the evidence the worker printed. You have no other context.",
    "",
    `Goal: ${contract.goal}`,
    "Must not change:",
    list(contract.mustNotChange),
    "Evidence requested:",
    list(contract.evidence),
    "",
    "Evidence printed by the worker:",
    evidenceLines.length === 0 ? "(empty)" : evidenceLines.join("\n"),
    "",
    "Answer with exactly one line: `VERDICT: MET` or `VERDICT: NOT MET - <reason>`.",
  ].join("\n");
}

/** First authorized executor that is not the worker's; null when there is none. */
export function pickJudgeExecutor(
  workerExecutor: string,
  authorized: readonly string[],
): string | null {
  return authorized.find((id) => id !== workerExecutor) ?? null;
}

/** Reads the judge output; anything unparseable is an error, never "met". */
export function parseVerdict(raw: string): JudgeVerdict {
  const line = raw.split("\n").map((l) => l.trim()).find((l) => /^VERDICT:/i.test(l));
  if (!line) return { kind: "error", reason: "no VERDICT line in the judge output" };
  if (/^VERDICT:\s*MET\s*$/i.test(line)) return { kind: "met" };
  const notMet = line.match(/^VERDICT:\s*NOT MET\s*[-:]\s*(\S.*)$/i);
  if (notMet) return { kind: "not_met", reason: notMet[1].trim() };
  return { kind: "error", reason: "NOT MET verdict without a reason, or unknown verdict" };
}

/** Maps a verdict to the next step, given the rejections so far (RF-08, Error Handling). */
export function decideNext(rejections: number, verdict: JudgeVerdict): JudgeDecision {
  switch (verdict.kind) {
    case "met":
      return { action: "green", rejections, reason: "goal judged met" };
    case "not_met": {
      const next = rejections + 1;
      return {
        action: next >= JUDGE_MAX_ROUNDS ? "blocked_waiting" : "return_to_worker",
        rejections: next,
        reason: verdict.reason,
      };
    }
    case "unavailable":
      return { action: "skipped", rejections, reason: "no other authorized runtime for the judge" };
    case "error":
      return {
        action: "skipped",
        rejections,
        reason: `judge unavailable after a runtime error: ${verdict.reason}`,
      };
  }
}

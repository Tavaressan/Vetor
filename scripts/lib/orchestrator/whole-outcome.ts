/**
 * Whole-outcome request (RF-09 to RF-11 of docs/specs/verifiable-done-contract.md, issue #789).
 *
 * The user's paragraph becomes one issue whose body is the paragraph followed by a
 * `## Done contract` section (scripts/lib/done-contract.ts). It runs as one worker in one worktree.
 * Intake refuses a request without a measurable goal or without evidence (the coordinator then
 * offers the `/vetor:spec` interview). The contract's `Budget:` field (turns or cost, plus an
 * optional deadline) replaces the default caps for that worker only; without it the defaults apply.
 */

import {
  type DoneContract,
  goalFlag,
  parseDoneContract,
  sanitizeUntrusted,
} from "../done-contract.ts";

/** Default caps of every other worker: `fix` skill iterations and `agents/issue-worker.md` maxTurns. */
export const DEFAULT_WORKER_CAPS = { iterations: 5, maxTurns: 120 } as const;

export interface OutcomeBudget {
  /** Agent turns across every dispatch of this worker. */
  turns?: number;
  costUsd?: number;
  /** Hours from the first dispatch; the dispatch CLI turns it into an absolute deadline. */
  deadlineHours?: number;
}

/** What the ContextPacket carries for a whole-outcome request (`context.wholeOutcome`). */
export interface WholeOutcome {
  /** The user's paragraph: the issue body before the `## Done contract` section. */
  request: string;
  budget?: OutcomeBudget;
}

const TURNS = /^(\d+)\s*turns?$/i;
const COST = /^(?:\$\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:usd|dollars?))$/i;
const HOURS = /^(\d+(?:\.\d+)?)\s*(?:h|hours?)$/i;
const DAYS = /^(\d+(?:\.\d+)?)\s*(?:d|days?)$/i;

/**
 * Parses `Budget:` items separated by `,` or `;`: turns or cost, and a deadline. Never guesses: an
 * unknown or repeated item is an error. Turns above the default cap are refused, since a run is one
 * dispatch bounded by the harness cap (longer runs are #695's job).
 */
export function parseBudget(text: string): { budget: OutcomeBudget; error?: undefined } | {
  budget?: undefined;
  error: string;
} {
  const budget: OutcomeBudget = {};
  for (const item of text.split(/[;,]/).map((part) => part.trim()).filter(Boolean)) {
    const quoted = `"${sanitizeUntrusted(item)}"`;
    let key: keyof OutcomeBudget;
    let value: number;
    let match: RegExpMatchArray | null;
    if ((match = item.match(TURNS))) [key, value] = ["turns", Number(match[1])];
    else if ((match = item.match(COST))) [key, value] = ["costUsd", Number(match[1] ?? match[2])];
    else if ((match = item.match(HOURS))) [key, value] = ["deadlineHours", Number(match[1])];
    else if ((match = item.match(DAYS))) [key, value] = ["deadlineHours", Number(match[1]) * 24];
    else {
      return {
        error:
          `Budget item not understood: ${quoted} (use "<n> turns", "$<n>", "<n> h" or "<n> d")`,
      };
    }
    if (budget[key] !== undefined) return { error: `duplicate Budget item: ${quoted}` };
    if (!(value > 0)) return { error: `Budget item must be greater than zero: ${quoted}` };
    budget[key] = value;
  }
  if (budget.turns === undefined && budget.costUsd === undefined) {
    return { error: 'Budget needs turns or cost, and a deadline (e.g. "100 turns, 24 h")' };
  }
  if (budget.deadlineHours === undefined) {
    return { error: 'Budget needs a deadline (e.g. "100 turns, 24 h")' };
  }
  if (budget.turns !== undefined && budget.turns > DEFAULT_WORKER_CAPS.maxTurns) {
    return {
      error: `Budget of ${budget.turns} turns is above the ${DEFAULT_WORKER_CAPS.maxTurns}-turn ` +
        "cap of a single worker dispatch; longer runs are tracked in #695",
    };
  }
  return { budget };
}

export type WholeOutcomeCheck =
  | { ok: true; request: string; contract: DoneContract; budget?: OutcomeBudget }
  | { ok: false; reasons: string[]; message: string };

// Same match as parseDoneContract, which trims each line before testing the heading.
const SECTION_HEADING = /^##[ \t]+Done contract[ \t]*$/i;

/** RF-09/RF-10: decides whether a whole-outcome request can be dispatched. Deterministic. */
export function checkWholeOutcome(body: string): WholeOutcomeCheck {
  const text = body.replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const heading = lines.findIndex((line) => SECTION_HEADING.test(line.trim()));
  const request = (heading === -1 ? lines : lines.slice(0, heading)).join("\n").trim();
  const parsed = parseDoneContract(text);
  const reasons: string[] = [];
  if (request === "") reasons.push("no outcome paragraph before the Done contract section");

  let budget: OutcomeBudget | undefined;
  if (parsed === undefined) {
    reasons.push("no `## Done contract` section with a measurable goal and the evidence wanted");
  } else if (parsed.error !== undefined) {
    reasons.push(`malformed Done contract: ${parsed.error}`);
  } else {
    const note = goalFlag(parsed.contract.goal);
    if (note !== undefined) reasons.push(note);
    if (parsed.contract.evidence.length === 0) {
      reasons.push('no evidence requested (add "Evidence: <item> ; <item>")');
    }
    if (parsed.contract.budget !== undefined) {
      const result = parseBudget(parsed.contract.budget);
      if (result.error !== undefined) reasons.push(result.error);
      else budget = result.budget;
    }
  }

  if (reasons.length > 0 || parsed?.contract === undefined) {
    // The `contract` test only narrows the type: every path without a contract adds a reason.
    return {
      ok: false,
      reasons,
      message: "whole-outcome request not dispatched: it needs a measurable goal and the " +
        "evidence wanted. Offer the `/vetor:spec` interview to complete it.",
    };
  }
  return { ok: true, request, contract: parsed.contract, ...(budget && { budget }) };
}

/** Input of the worker prompt section; `deadline` is absolute (ISO 8601), fixed at first dispatch. */
export interface WholeOutcomeDispatch {
  budget?: OutcomeBudget;
  deadline?: string;
}

/** Worker prompt section for a whole-outcome request (RF-09 to RF-11). */
export function wholeOutcomeSection(issueNumber: number, input: WholeOutcomeDispatch): string {
  const { budget, deadline } = input;
  const cap = `${DEFAULT_WORKER_CAPS.maxTurns} turns`;
  const budgetLines = budget === undefined
    ? [
      "Budget: none declared, so the default caps apply " +
      `(${DEFAULT_WORKER_CAPS.iterations} iterations of the \`fix\` skill, ${cap} per dispatch).`,
    ]
    : [
      "Budget declared by the request. It replaces the default iteration budget for this worker " +
      "only:",
      "",
      `- This run is one dispatch, bounded by the harness turn cap (${cap} on Claude Code). ` +
      "Nobody continues it after the cap: stop before it, as when the budget runs out.",
      ...(budget.turns !== undefined ? [`- Turns: ${budget.turns} turns.`] : []),
      ...(budget.costUsd !== undefined
        ? [
          `- Cost: $${budget.costUsd}. This limit is advisory unless the harness reports the ` +
          "cost of the run.",
        ]
        : []),
      ...(deadline !== undefined
        ? [
          `- Deadline: ${deadline}. Write the line \`Deadline: ${deadline}\` into the status file ` +
          "at your first write and keep it; check `date -u` at the start of each iteration.",
        ]
        : []),
      `- The ${DEFAULT_WORKER_CAPS.iterations}-iteration budget of the \`fix\` skill does not ` +
      "apply: iterate until `GREEN` or until the budget runs out.",
    ];
  return [
    `## Whole-outcome request (#${issueNumber})`,
    "",
    "This issue is a whole-outcome request (RF-09 to RF-11 of " +
    "`docs/specs/verifiable-done-contract.md`): deliver the whole outcome in this worktree. " +
    "Do not split it into issues or slices for later dispatches; decomposition happens only " +
    "when the user asks for it.",
    "",
    ...budgetLines,
    "",
    "Budget exhausted before `GREEN` (turns, turn cap, cost or deadline): stop, commit what you " +
    "have and write `Status: BLOCKED_WAITING` with `Blocked on: budget exhausted (<which>)` and " +
    "three lines:",
    "",
    "- `Progress:` what is done and committed.",
    "- `Left:` what remains to meet the goal.",
    "- `Missing:` what you lacked to finish (information, access, tool, time).",
    "",
    "Decisions during the run (RF-11):",
    "",
    "- Reversible choices (easy to undo): decide, keep going, and list each one in the " +
    "`Decisions:` block as `- <decision> — <one-line reason>`.",
    "- Irreversible choices (data or save formats, public interfaces, patterns other code will " +
    "follow): add `- QUESTION: <question>; recommendation: <option>; assumed: <safest " +
    "assumption> — <one-line reason>` to `Decisions:` and continue on the safest assumption. " +
    "Only when no safe assumption exists, write `BLOCKED_WAITING` with `Options` and " +
    "`Recommendation`.",
    "- QUESTION lines take priority over reversible ones. The whole block stays at 5 lines or " +
    "fewer (a longer block is ignored), and each item is a single line.",
    "",
    "The invariants stay: terminal status file, `Tested: <sha>`, the done contract `Evidence:` " +
    "block and the judge rule.",
  ].join("\n");
}

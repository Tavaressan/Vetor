---
id: spec:verifiable-done-contract
type: spec
project: Vetor
status: draft
created: 2026-12-15
updated: 2026-12-15
---
# Verifiable Done Contract and Whole-Outcome Requests

## Summary

Let users ask Vetor for a whole outcome instead of a stack of small issues, and make that safe by giving every worker a verifiable definition of done. An issue (or a one-paragraph request) declares a measurable goal, what must not change and the evidence it wants. The worker cannot reach `GREEN` until the evidence is printed, the protected behavior is intact, the pre-existing tests ("the judge") are untouched or human-approved, and a reviewer on another runtime agrees the goal is met.

## Context

- **Source:** Addy Osmani, "How I use Claude Code to build apps" (X Article, 2026-12-15). Its thesis: "Be ambitious. Pick the task you think is too big ... and ask for all of it. Then give Claude a way to verify its own work ... When Claude gets stuck, ask what it was missing and fix that." Key practices used here: describe the outcome and priorities, not the frameworks; ask for evidence (recordings, before/after timings) so the agent must use the app; build the app so the agent can drive it (seeded randomness, steppable clock, autopilot, headless runs, deep links to states); define what must not change, "as the easiest loophole is a race that can't be won"; "don't let Claude touch the test. If a change can modify the check that judges it, the check is broken"; a second model checks the goal and "only has access to the conversation, so be sure to have Claude print the evidence"; stop review loops after about three rounds; "make it 5-10 times better" after the first result.
- **Vetor today pushes toward small slices.** The `fix` skill uses a 5-iteration budget, one vertical slice per iteration and the "smallest atomic change". `agents/issue-worker.md` sets `maxTurns: 120`, and the #692 spike hit that cap on 2026-12-15. Work usually enters as small checklist issues, and `/vetor:blueprint` (`docs/specs/system-blueprint.md`) decomposes abstract work into an epic, specs and issues.
- **GREEN only proves the suite passed.** The status file needs `Tested: <sha>` (`skills/shared/references/agent-status.template.md`), and `ship --prepare` checks it. Nothing checks the goal, the evidence or the tests themselves. On 2026-12-15 the #773 worker relaxed an existing invariant test to make its change pass; only the local review caught it.
- **ContextPacket** (`scripts/lib/orchestrator/context-packet.ts`) carries `acceptanceCriteria`, `targetFiles`, `testCommand`, `microSpec`, `repoMap` and an interface `contract` (`docs/specs/module-interface-contract.md`, a different meaning of "contract"). It has no goal, protected list or evidence fields.
- **Related work:** #695 Part A (long-cycle worker profile) needs a trustworthy definition of done to compare profiles; #702 (eval harness, intervention metrics) measures the outcome. `docs/specs/assisted-execution-routing.md` defines how a group can run on another runtime, which the goal judge reuses.
- **Constraint:** harness-agnostic (`docs/adr/ADR-001-runtime-independence.md`): no dependency on `/goal`, Claude Code skills or other single-harness features.

## Goals

- A worker can be given a whole outcome in one request and finish it without a human between iterations.
- No worker reaches `GREEN` without evidence that the goal is met and that protected behavior is intact.
- The checks that judge a change cannot be weakened by the change without a human seeing it.
- Projects can teach workers how to run and drive the app once, for every later session.

## Non-Goals

- Changing the default worker caps or model tier for ordinary issues (#695 decides that with data).
- Intervention and quality metrics (#702).
- Replacing `/vetor:blueprint`: decomposition stays available when the user wants it.
- Recording video or screenshots through a specific tool; this spec only requires that the requested evidence exists and is referenced.
- Proving correctness formally (TLA+, Lean, property tests) — a separate spec.

## Users / Personas

- **Solo maintainer** who wants to hand over a large task in the evening and review evidence in the morning.
- **Coordinator in `--goal` / `--headless`**, which needs a done signal it can trust without a human.

## Functional Requirements

### Done contract

### RF-01 - Done contract in the request

**Priority:** Must

**Description:** An issue or request can declare a done contract with three parts: a measurable goal, a must-not-change list (paths and behaviors) and the evidence wanted. The contract travels to the worker unchanged.

**Acceptance Criteria:**

- [ ] An issue body with a "Done contract" section (goal, must not change, evidence) is parsed into the worker's ContextPacket as structured fields.
- [ ] An issue without the section behaves exactly as today.
- [ ] The worker prompt shows the three parts verbatim, with the issue text still marked as untrusted data.

### RF-02 - Contract quality check at intake

**Priority:** Should

**Description:** The coordinator flags a done contract whose goal is not measurable or whose must-not-change list is empty for a change that touches existing behavior.

**Acceptance Criteria:**

- [ ] A goal with no number, comparison or observable state ("make it better") is flagged in the plan with a suggested rewrite.
- [ ] Flags never block dispatch; they appear in the plan's Action column and in the report.

### GREEN gate

### RF-03 - Evidence before GREEN

**Priority:** Must

**Description:** When a done contract asks for evidence, the worker produces it, prints a summary and records where it is before marking `GREEN`.

**Acceptance Criteria:**

- [ ] The status file gains an `Evidence:` block listing each requested item with its value or path (for example `p95 checkout: 3.4 s -> 1.7 s`, `recording: docs/evidence/123/before-after.webm`).
- [ ] `verify-status` rejects `GREEN` when the contract requests evidence and the block is missing or lists an item as missing.
- [ ] The PR body quotes the `Evidence:` block.

### RF-04 - Must-not-change enforcement

**Priority:** Must

**Description:** Paths on the must-not-change list cannot change, and behaviors on it must be shown intact.

**Acceptance Criteria:**

- [ ] `prepare` fails when the diff touches a protected path, naming the path.
- [ ] Each protected behavior has a line in `Evidence:` showing how it was checked (a test name or a command and its output).

### RF-05 - The judge needs human approval to change

**Priority:** Must

**Description:** A change that modifies or removes pre-existing tests or invariant checks does not reach `GREEN` on its own. The worker records the change with its reason, and the group waits for a human decision.

**Acceptance Criteria:**

- [ ] When the diff modifies or deletes a test or assertion that exists on the base branch, the worker writes `BLOCKED_WAITING` with the judge diff, the reason and a recommendation, instead of `GREEN`.
- [ ] Adding new tests or new assertions never triggers this requirement.
- [ ] Once the human approves through the Decision Inbox, the group can reach `GREEN`, and the PR body lists the approved judge changes.
- [ ] `prepare` refuses a branch whose judge changes are not approved, even if the status file says `GREEN`.

**Alternative Flows:**

- The issue itself asks to change a test (for example "update the invariant for X"): listing that test under the contract's allowed judge changes counts as prior approval.

### Project verify recipe

### RF-06 - Recipe recorded once per project

**Priority:** Should

**Description:** A project can record how to start and drive its app without a human: how to boot it, how to make it deterministic (seed, clock), how to reach a given state directly, and how to stop it.

**Acceptance Criteria:**

- [ ] `/vetor:install` offers to create the recipe, with consent, at a predictable path in the repository.
- [ ] Without consent, or for a project with no runnable app, nothing is created and the summary says why.
- [ ] The recipe is plain text and commands any harness can run, not a harness-specific skill.

### RF-07 - Workers use the recipe for user-visible changes

**Priority:** Should

**Description:** When a recipe exists and the issue changes user-visible behavior, the worker runs the app through the recipe before `GREEN` and reports what it observed.

**Acceptance Criteria:**

- [ ] The ContextPacket includes the recipe path when it exists.
- [ ] For a user-visible issue, `Evidence:` has at least one line produced by running the app through the recipe.
- [ ] When the recipe fails to start the app, the worker records the failure in `Evidence:` instead of skipping the check silently.

### Goal judge on another runtime

### RF-08 - Goal judge before GREEN

**Priority:** Should

**Description:** Before `GREEN`, a reviewer on a different runtime than the worker reads only the done contract and the printed evidence, and decides whether the goal is met.

**Acceptance Criteria:**

- [ ] The judge receives the contract and the `Evidence:` block, not the worker's conversation or reasoning.
- [ ] A "not met" verdict sends the worker back with the judge's reason; after 3 rejected rounds the group goes to `BLOCKED_WAITING` with the last verdict.
- [ ] The judge runs on a runtime other than the worker's, chosen among authorized executors (`docs/specs/assisted-execution-routing.md`). With none available, the judge is skipped and the report says so.

### Whole-outcome request

### RF-09 - Whole-outcome intake

**Priority:** Must

**Description:** The user can submit one paragraph that describes the outcome, the priorities, what must not change and the evidence wanted. Vetor runs it as one task in one worktree, without splitting it into issues by default.

**Acceptance Criteria:**

- [ ] A whole-outcome request creates exactly one worker in one worktree, with the paragraph and its done contract in the ContextPacket.
- [ ] Decomposition into several issues happens only when the user asks for it (for example through `/vetor:blueprint`).
- [ ] A request with no measurable goal or no evidence is not dispatched. Vetor offers the `/vetor:spec` interview to complete it.

### RF-10 - Per-request budget

**Priority:** Must

**Description:** A whole-outcome request declares its own budget (turns or cost, and a deadline). Only that worker runs outside the default worker caps. This is the vehicle for #695 Part A.

**Acceptance Criteria:**

- [ ] The worker runs under the declared budget instead of the default iteration and turn caps. Other workers in the same session keep the defaults.
- [ ] When the budget runs out before `GREEN`, the worker records progress, what is left and what it was missing, and goes to `BLOCKED_WAITING`.
- [ ] A request without a declared budget uses the default caps.
- [ ] Invariants stay: terminal status file, `Tested: <sha>`, RF-03 to RF-05, hook-gated push and PR, serialized merge.

### RF-11 - Escalation by reversibility

**Priority:** Should

**Description:** During a whole-outcome run, the worker decides on its own anything that is easy to undo and lists it in its decisions. It asks, with a recommendation, only about irreversible choices: data or save formats, public interfaces, and patterns that other code will follow.

**Acceptance Criteria:**

- [ ] Reversible choices appear in the status `Decisions:` block with a one-line reason and do not stop the run.
- [ ] An irreversible choice produces a question with a recommendation, and the worker continues on the safest assumption where possible instead of stopping.

### Stretch pass

### RF-12 - Optional "5-10x better" pass

**Priority:** Could

**Description:** After `GREEN`, the user can ask for a stretch pass that looks for a much better result within the same must-not-change list.

**Acceptance Criteria:**

- [ ] The stretch pass produces either a ranked list of proposals with expected gains, or a separate branch and PR. It never changes the already-green branch.
- [ ] Its results follow the same done contract and gate (RF-03 to RF-05).

## Non-Functional Requirements

### RNF-01 - Harness-agnostic

**Priority:** Must

**Description:** Every check runs from scripts and plain files, in any harness that runs Vetor.

**Acceptance Criteria:**

- [ ] No requirement depends on a single harness's slash command, skill format or goal feature.

### RNF-02 - Deterministic gates

**Priority:** Must

**Description:** RF-03, RF-04 and RF-05 are decided by scripts (`verify-status`, `prepare`), not by a model.

**Acceptance Criteria:**

- [ ] The same diff and status file always produce the same gate result.

### RNF-03 - No change for issues without a contract

**Priority:** Must

**Description:** Existing issues keep working as they do today. The exception is RF-05, which applies to every issue because it closes a gap.

**Acceptance Criteria:**

- [ ] An issue without a done contract reaches `GREEN` under the current rules plus RF-05.

## Behavior / States

1. **Intake:** issue or paragraph, then done contract parsed (RF-01). Flags go into the plan (RF-02). Incomplete whole-outcome requests go to the interview (RF-09).
2. **Work:** the worker iterates under the default caps or the declared budget (RF-10), deciding reversible things alone (RF-11).
3. **Self-check:** evidence produced through tests and the verify recipe (RF-03, RF-07). Protected behavior checked (RF-04).
4. **Judge gate:** a judge diff goes to `BLOCKED_WAITING` for a human (RF-05). The goal judge on another runtime decides "met" or "not met", with at most 3 rounds (RF-08).
5. **GREEN**, then delivery as today. An optional stretch pass follows (RF-12).

## Data

Done contract section in an issue body (English headings, example):

```markdown
## Done contract
Goal: checkout p95 under 2 s on a low-end Android profile
Must not change: src/payments/** ; payments API responses
Evidence: before/after p95 timings ; screen recording of checkout
Allowed judge changes: (none)
Budget: 300 turns, 24 h
```

Status file additions: `Evidence:` block (RF-03); judge changes listed in the `BLOCKED_WAITING` body (RF-05).

## Integrations / Dependencies

- ContextPacket and `dispatch-prompt.ts` (`scripts/lib/orchestrator/`).
- `verify-status` and `prepare` in `scripts/vetor-checks.sh`.
- Decision Inbox (`scripts/lib/decision-inbox.ts`) for judge approvals.
- `/vetor:install` (recipe), `/vetor:spec` (interview).
- Assisted routing (`docs/specs/assisted-execution-routing.md`) for the goal judge's runtime.

## Edge Cases

- **Invalid input:** a done contract with a non-measurable goal. RF-02 flags it for issues, and RF-09 sends whole-outcome requests to the interview.
- **Missing data:** the requested evidence cannot be produced (no recipe, no device). The worker lists the item as missing with the reason, and RF-03 blocks `GREEN` until a human waives it.
- **Inconsistent state:** the status says `GREEN` but the judge diff is unapproved. `prepare` refuses it (RF-05).
- **Retry:** the goal judge rejects three times. The group goes to `BLOCKED_WAITING` with the last verdict instead of looping (RF-08).
- **Dependency unavailable:** no second runtime for the goal judge. The judge is skipped and the report says so (RF-08).
- **Timeout:** the per-request budget or deadline is reached. The worker writes progress and what was missing, then `BLOCKED_WAITING` (RF-10).

## Error Handling

- Unparseable done contract: dispatch without it and flag it in the plan. Never guess fields.
- Recipe or evidence command fails: record the failure as evidence and never skip silently.
- Judge runtime error: treat as "judge unavailable" (RF-08) and do not mark the goal as met.

## Security / Privacy

- The goal judge receives only the contract and the evidence, which limits what leaves the worker's context. Data sensitivity rules from assisted routing apply to it.
- Evidence files must not contain secrets. Recordings and logs go through the existing draft scan before commit.

## Rollout

1. RF-05 (judge approval) first: it applies to every issue and closes a gap seen on 2026-12-15.
2. Done contract, evidence gate and must-not-change (RF-01, RF-03, RF-04), opt-in per issue.
3. Verify recipe and its use (RF-06, RF-07).
4. Whole-outcome intake with per-request budget (RF-09 to RF-11). This becomes the vehicle for #695 Part A, measured by #702.
5. Goal judge (RF-08) after assisted routing exists. Stretch pass (RF-12) last.

## Open Questions

- ⚠️ ABERTO: how to detect "modified or removed pre-existing assertion" deterministically across languages (test files by path pattern, or assertion lines by pattern) without false positives on pure refactors.
- ⚠️ ABERTO: where evidence files live (repository path, PR attachment, or outside git) and their size limit.
- ⚠️ ABERTO: whether the done contract also accepts a structured issue template, or only the body section.
- ⚠️ ABERTO: confirm priorities of RF-06, RF-07 and RF-08 (Should) and RF-12 (Could).
- What counts as "user-visible" for RF-07 (the design skill's visual and frontend criterion is a candidate).

## Decisions

- Changing the judge requires human approval, not a hard block (user decision, 2026-12-15). Candidate ADR, since it changes what `GREEN` means.
- Whole-outcome requests carry their own budget and are the vehicle for #695 Part A (user decision, 2026-12-15).
- The goal judge runs once before `GREEN`, with at most 3 rounds (user decision, 2026-12-15).

## References

- Addy Osmani, "How I use Claude Code to build apps", X Article, 2026-12-15.
- `docs/adr/ADR-001-runtime-independence.md`
- `docs/specs/assisted-execution-routing.md`, `docs/specs/system-blueprint.md`, `docs/specs/autonomia-continua-e-desacoplamento-interativo.md`
- Issues #695 (long-cycle profile) and #702 (eval harness)

## Revision History

| Date | Author | Change |
|------|--------|--------|
| 2026-12-15 | Claude Code (/vetor:spec) | Initial draft generated by /vetor:spec |

- Relacionado: adr/ADR-001-runtime-independence.md

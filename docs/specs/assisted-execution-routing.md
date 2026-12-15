---
id: spec:assisted-execution-routing
type: spec
project: Vetor
status: draft
created: 2026-12-15
updated: 2026-12-15
---
# Assisted Execution Routing per Group in the Coordinator (ADR-002 Phase 3)

## Summary

Let the coordinator run each dispatch group on a different runtime (Claude Code, Codex, OpenCode, Antigravity) in assisted mode. The execution planner recommends an executor and ordered fallbacks for every group, the user confirms or overrides them in the single setup turn, and the coordinator dispatches each group through the existing worker or external-runtime path, validating every external draft on the host before any commit.

## Context

- **ADR-002** (`docs/adr/ADR-002-capability-based-execution-routing.md`, status Proposed) defines five phases. Phases 0–2 are merged: the Capability Registry (`scripts/lib/capabilities/`) and the planner (`scripts/lib/execution/`, CLI `scripts/execution-plan.ts`). Phase 3, "Execution Integration", is not started: "Connect the planner to existing CLI delegation and orchestrator dispatch mechanisms. Introduce assisted routing and controlled fallback. Preserve existing execution behavior when capability routing is disabled" (§10). §6 keeps scheduling and worker allocation in the coordinator; §5 defines assisted mode as "Vetor recommends an executor and requests approval"; §5.1 allows an ordered fallback that never bypasses authorization, data sensitivity or mandatory capabilities; §8 forbids forwarding sensitive context to unauthorized providers.
- **Planner today** (`wiki/Planejamento-de-Execucao.md`): dry-run only. It "does not change the current delegation behavior". It filters candidates by authorization, data sensitivity, capability, evidence and availability, then ranks them lexicographically by `preferredRuntime`, minimum evidence, desirable capabilities, availability and finally `id` (`scripts/lib/execution/scorer.ts`).
- **Dry-run of 2026-12-15:** with claude-code, codex, opencode and antigravity authorized and no preference, issues #773, #774, #775 and #692 all got the same plan: primary `claude-code`, fallbacks `codex`, `opencode`; antigravity rejected by `dataSensitivity`, alethe by `authorization`. Nothing in the task profile separated the candidates, so the alphabetical `id` decided. With `delegation.preferredRuntime: "codex"` (merged in PR #780) every issue got `codex`.
- **Manual mixing in the same session:** the user asked the coordinator to use other runtimes. #775 ran on Codex, #774 on OpenCode, #773 and #692 on Claude workers. The external drafts needed host-side validation, and two drafts (one Claude worker, one OpenCode run) reformatted whole skill Markdown files with `deno fmt`, although `deno.json` formats only `scripts/` and `opencode/scripts/`; the coordinator trimmed them by hand. Antigravity was out of quota, which was only detectable by calling it. The pre-ship `draft-scan` (`scripts/draft-scan.ts`) checks encoding and JSDoc rules, not formatting scope.
- **Current delegation rules:** `skills/shared/references/delegate-to-runtime.md` §2 says that in the coordinator "the runtime choice does not get its own question", and §3 says any delegated CLI failure means "inline immediately, without retry, neither with the same runtime nor switching candidate". `skills/coordinator/references/external-dispatch.md` holds the minimum external contract: own worktree, draft treated as untrusted, tests on the host, status file kept by the coordinator. The plan table already has a "Modelo / Backend" column.
- **Session constraint:** the consolidated setup interview of the coordinator has exactly one turn before the first dispatch (`docs/specs/autonomia-continua-e-desacoplamento-interativo.md`, RF-02), with at most four questions in one call.

## Goals

- Recommend, per group, which authorized executor should run it, with the reasons and fallbacks visible in the plan.
- Let the user mix runtimes across groups in the same single setup turn.
- Run external drafts under a contract strong enough that their output is never committed without inspection and host validation.
- Fall back in a controlled way when an executor fails, without leaving the set the user approved.
- Keep today's behavior unchanged when routing is not enabled.

## Non-Goals

- Task-aware scoring (ADR-002 §4.5 weighted criteria) and historical ranking (Phase 5). Without them, recommendations will often tie; this spec accepts that and relies on the user's overrides.
- Autonomous routing (Phase 4): no executor is chosen without approval in this phase, including in `--headless`.
- A new execution runtime or a rewrite of the coordinator (ADR-002 §6, alternatives C and D).
- A fixed label-to-runtime map in the config (ADR-002 alternative A).
- Measuring or displaying provider quota or cost before dispatch.
- Changing how the Alethe orchestrator path works beyond being selectable as an executor.

## Users / Personas

- **Solo maintainer** running interactive coordinator sessions who wants to spread work across subscriptions and runtimes.
- **Scheduled routine in `--headless`**, which must never route to an external runtime without prior approval.

## Functional Requirements

### Per-group recommendation in the plan

### RF-01 - Planner recommendation per group

**Priority:** Must

**Description:** When `execution.mode` is `assisted`, the coordinator obtains a planner recommendation for every group that will be dispatched, before presenting the plan, without starting any executor.

**Acceptance Criteria:**

- [ ] For each dispatchable group, the plan's "Modelo / Backend" column shows the primary executor and the ordered fallbacks returned by the planner.
- [ ] Rejected candidates are listed once below the plan table with their `rejectedBy` reason (for example `antigravity: dataSensitivity`).
- [ ] Producing the recommendation starts no worker, sends no prompt and creates no worktree.
- [ ] `SKIPPED` groups get no recommendation.

**Happy Path:**

1. The coordinator builds groups and waves as today.
2. For each group it asks the planner for a plan.
3. The plan table shows the executor per group and the rejected candidates.

**Alternative Flows:**

- The planner returns `inline` for a group (no eligible executor): the group shows the current default worker and the reason.

### RF-02 - Group task profile

**Priority:** Must

**Description:** A group with sequential issues is profiled as one task that is at least as restrictive as its most restrictive issue.

**Acceptance Criteria:**

- [ ] The group's data sensitivity is the highest sensitivity among its issues.
- [ ] The group's mandatory requirements are the union of its issues' mandatory requirements.
- [ ] An executor rejected for any issue of the group is rejected for the group.

### RF-03 - Routing disabled keeps current behavior

**Priority:** Must

**Description:** Without an `execution` block, or with `execution.mode: "manual"`, the coordinator behaves exactly as before this spec.

**Acceptance Criteria:**

- [ ] With no `execution` block, the plan, the setup interview and the dispatch are identical to the current coordinator (no planner call, no new column content, no new question).
- [ ] An invalid `execution` block stops the session before the plan with the validation errors, instead of silently routing.

### Choice in the consolidated interview

### RF-04 - Approve or override runtimes in the single setup turn

**Priority:** Must

**Description:** The plan approval item of the consolidated interview also approves the executor of every group. Overrides are given in the free-text field of the same answer.

**Acceptance Criteria:**

- [ ] Accepting the plan approves the recommended primary executor and fallbacks of every group, with no additional question.
- [ ] A free-text override such as `#775 opencode` changes that group's primary executor; the remaining fallbacks keep their order.
- [ ] An option "all groups on the default worker" is available in the same question for users who do not want external runtimes this session.
- [ ] The happy path still takes exactly one turn before the first dispatch, and the interview still uses at most four questions in one call.

**Alternative Flows:**

- An override changes the plan in a way that needs another look (for example it names an ineligible executor, RF-05): the coordinator presents the adjusted plan once more, as it already does for plan changes.

### RF-05 - Overrides never bypass policy

**Priority:** Must

**Description:** A user override is checked against the same filters as the planner's own candidates.

**Acceptance Criteria:**

- [ ] An override naming an executor outside `execution.authorizedExecutors` is refused with the reason, and the group keeps its recommendation.
- [ ] An override naming an executor not allowed for the group's data sensitivity is refused with the reason.
- [ ] An override naming an unknown executor id is refused with the list of known ids.

### RF-06 - Headless without approval stays inline

**Priority:** Must

**Description:** In `--headless` or `--goal`, assisted mode has nobody to approve the recommendation, so no group is routed to an external runtime.

**Acceptance Criteria:**

- [ ] In `--headless` with `execution.mode: "assisted"`, every group runs on the default worker.
- [ ] The final report lists, per group, the executor the planner would have recommended.

### Dispatch and external draft contract

### RF-07 - Dispatch through the chosen executor

**Priority:** Must

**Description:** Each group is dispatched through the existing path of its approved executor: the native worker for the session's own harness, the documented non-interactive CLI for an external runtime, or the orchestrator adapter for an MCP orchestrator.

**Acceptance Criteria:**

- [ ] Each externally run group has its own worktree created from `origin/<default>`, distinct from every other group's worktree.
- [ ] The external runtime's prompt contains the issue text, the module test commands and the prohibitions (no git writes, no `gh`, no edit of the status file).
- [ ] The status file of an externally run group is written by the coordinator and records the executor and the attempt number.
- [ ] Groups on different executors run in parallel within the worker ceiling `N`, the same as today.

### RF-08 - Draft inspection and host validation before commit

**Priority:** Must

**Description:** An external draft becomes a commit only after the coordinator inspects it and the module tests pass on the host.

**Acceptance Criteria:**

- [ ] A hunk that only reformats a file outside the repository's formatter scope (for example reflowing `skills/**/*.md` when `deno.json` formats only `scripts/`) is reported and removed before commit, or the draft is rejected.
- [ ] `draft-scan --base origin/<default>` passes on the draft; findings reject it.
- [ ] Files written outside the group's worktree by the runtime (detected by comparing the root's `git status` before and after) reject the draft and are reported, never committed.
- [ ] The full test suite of every touched module passes on the host, and the status file records `Tested: <sha>` before `GREEN`.
- [ ] The commit records which executor drafted the change.

### RF-09 - Controlled fallback

**Priority:** Must

**Description:** When an external executor fails for a group, the coordinator tries the next approved fallback, up to `execution.maxRetryAttempts`, and then the default worker. This replaces, for assisted routing only, the "inline immediately, no switching" rule of `delegate-to-runtime.md` §3.

**Acceptance Criteria:**

- [ ] Failure triggers are: executor not found, quota or rate limit, non-zero exit, timeout, empty output, draft rejected by RF-08, or host tests failing on the draft.
- [ ] Each retry uses a fresh worktree from the same base; the failed draft is kept only as a report.
- [ ] No retry uses an executor outside the group's approved fallback list.
- [ ] After `maxRetryAttempts` retries, the group runs on the default worker.
- [ ] Every attempt and its failure reason appear in the status file and in the final report.

### RF-10 - Session-level unavailability

**Priority:** Should

**Description:** An executor that failed for quota or rate limit in this session is not tried again for later groups of the same session.

**Acceptance Criteria:**

- [ ] After a quota failure of executor X, later dispatches in the same session skip X and report `availability` as the reason.

### Preference and routing

### RF-11 - Preferred runtime as tie-breaker in assisted mode

**Priority:** Must

**Description:** With `execution.mode: "assisted"`, `delegation.preferredRuntime` only breaks ties between candidates that are equal on every other ranking criterion. Enabling assisted mode is the explicit policy change that ADR-002 §5 requires for routing to take precedence over the preference. In manual mode the preference keeps its current meaning.

**Acceptance Criteria:**

- [ ] In assisted mode, a candidate that ranks higher on evidence, desirable capabilities or availability is recommended over the preferred runtime.
- [ ] In assisted mode, among tied candidates, the preferred runtime is recommended.
- [ ] In manual mode, `preferredRuntime` behaves as today, and an unavailable preference is still never replaced silently.

## Non-Functional Requirements

### RNF-01 - One setup turn

**Priority:** Must

**Description:** Routing adds no turn to the coordinator's happy path.

**Acceptance Criteria:**

- [ ] With routing enabled and the plan accepted as recommended, there is exactly one user turn before the first dispatch.

### RNF-02 - Harness-agnostic

**Priority:** Must

**Description:** The routing works from any harness that runs the coordinator, using only the documented CLI invocations of each runtime (`delegate-runtime-*.md`) and features available outside Claude Code.

**Acceptance Criteria:**

- [ ] No step of the routing depends on a Claude Code-only feature; the default worker is whatever the current harness uses today.

### RNF-03 - Security constraints survive fallback

**Priority:** Must

**Description:** Authorization and data sensitivity apply to the primary executor, to every fallback and to user overrides (ADR-002 §5.1, §8).

**Acceptance Criteria:**

- [ ] No prompt for a group with sensitivity S is sent to an executor not listed for S in `dataSensitivityPolicy`, on any attempt.

### RNF-04 - Inspectable routing

**Priority:** Should

**Description:** Every routing decision can be reconstructed after the session.

**Acceptance Criteria:**

- [ ] Each group's decision (recommendation, override, attempts, outcome) is appended to `.claude/vetor/status/routing-log.jsonl`.

## Behavior / States

Per group with assisted routing:

1. `RECOMMENDED`: planner plan attached to the group in the plan table.
2. `APPROVED`: executor list fixed by the setup answer (recommended or overridden).
3. `RUNNING (executor, attempt n)`: worker or external runtime working in the group's worktree.
4. `DRAFT_REVIEW` (external only): coordinator inspection and host tests (RF-08).
5. `GREEN`: committed with `Tested: <sha>`; delivery continues as today (Pre-Ship, CI, serialized merge).
6. On failure in 3 or 4: next approved fallback (back to 3 with attempt n+1), or the default worker after the retry limit.

## Data

`.claude/vetor/config.json`, existing keys only:

```json
{
  "delegation": { "preferredRuntime": "codex" },
  "execution": {
    "mode": "assisted",
    "authorizedExecutors": ["claude-code", "codex", "opencode", "antigravity"],
    "dataSensitivityPolicy": {
      "public": ["claude-code", "codex", "opencode", "antigravity"],
      "private": ["claude-code", "codex", "opencode"],
      "sensitive": ["claude-code"],
      "unknown": ["claude-code"]
    },
    "defaultDataSensitivity": "private",
    "maxRetryAttempts": 2
  }
}
```

Status file additions for a routed group: `Executor: <id>` and `Attempt: <n>/<max>`.

## Integrations / Dependencies

- Planner and policy: `scripts/lib/execution/` (Phase 2).
- Capability Registry and harness profiles: `scripts/lib/capabilities/`.
- External invocation: `skills/shared/references/delegate-runtime-codex.md`, `delegate-runtime-opencode.md`, `delegate-runtime-gemini.md`.
- Draft checks: `scripts/draft-scan.ts`.
- Coordinator: plan, consolidated interview, dispatch and monitoring (`skills/coordinator/`), and the external contract in `references/external-dispatch.md`.

## Edge Cases

- **Dependency unavailable:** the runtime is on the PATH but out of quota (Antigravity on 2026-12-15). Discovery is passive, so this surfaces only at dispatch; RF-09 falls back and RF-10 skips the executor for the rest of the session.
- **Invalid input:** an override names an unknown, unauthorized or sensitivity-ineligible executor; RF-05 refuses it with the reason.
- **Prompt transport:** a runtime without confirmed stdin (`agy`) receives the prompt as an argument; a prompt beyond the command-line limit makes that executor fail for the group and RF-09 applies.
- **Inconsistent state:** the external runtime writes outside its worktree or edits the status file; RF-08 rejects the draft and reports the paths.
- **Retry:** all approved fallbacks fail; the group ends on the default worker after `maxRetryAttempts`, and the report lists every attempt.
- **Concurrency:** two groups on the same external runtime run in parallel in different worktrees; each draft is inspected independently.

## Error Handling

- Planner error for a group: the group shows the default worker and the error; the session continues.
- Invalid `execution` config: stop before the plan with the validation errors (RF-03).
- Draft inspection or host test failure: never commit; follow RF-09.

## Security / Privacy

- Capability declarations are never authorization; only `authorizedExecutors` can be selected (ADR-002 §8).
- Data sensitivity limits apply on every attempt and override (RNF-03).
- External runtimes never receive credentials, never push, never open PRs and never merge; delivery stays with the coordinator's existing Pre-Ship and merge path.

## Rollout

1. Off by default: nothing changes until a project adds an `execution` block with `mode: "assisted"`.
2. Enable in the Vetor repository first and run at least one mixed session before documenting it as recommended.
3. Phase 4 (autonomous) and §4.5 scoring are separate specs.

## Open Questions

- ⚠️ ABERTO: how to detect "formatting-only hunk outside formatter scope" deterministically (whitespace-only diff, rewrapped prose with the same words, or both), and whether the coordinator trims such hunks or rejects the whole draft.
- ⚠️ ABERTO: what the `claude-code` executor means when the coordinator runs in another harness (OpenCode, Codex, Antigravity): the native `Agent()` worker is not available there.
- ⚠️ ABERTO: whether an executor that fails host tests should count against RF-10 like a quota failure, or only for that group.
- ⚠️ ABERTO: confirm priority of RF-10 (Should) and RNF-04 (Should).
- Without §4.5 scoring, most recommendations will tie and the tie-breaker (RF-11) will pick the same executor for every group; mixing will mostly come from overrides until a scoring spec exists.

## Decisions

- In assisted mode, `delegation.preferredRuntime` becomes a tie-breaker (RF-11). Candidate amendment to ADR-002 §5.
- In assisted routing, a delegated failure follows the approved fallback list before going inline (RF-09). Candidate update to `delegate-to-runtime.md` §3 and §2.4 (the coordinator's runtime choice no longer stays out of the interview).
- External drafts must not reformat files outside the repository's formatter scope (RF-08). Candidate rule for `draft-scan` or a new deterministic check.

## References

- `docs/adr/ADR-002-capability-based-execution-routing.md`
- `wiki/Planejamento-de-Execucao.md`, `wiki/Contrato-de-Capacidades.md`
- `docs/specs/autonomia-continua-e-desacoplamento-interativo.md` (single setup turn)
- `docs/specs/delegacao-orquestrador-contrato.md` (draft scan, orchestrator contract)
- `skills/shared/references/delegate-to-runtime.md`, `skills/coordinator/references/external-dispatch.md`
- Coordinator run of 2026-12-15: PRs #776, #777, #778, #779 and #780

## Revision History

| Date | Author | Change |
|------|--------|--------|
| 2026-12-15 | Claude Code (/vetor:spec) | Initial draft generated by /vetor:spec |

- Relacionado: adr/ADR-002-capability-based-execution-routing.md

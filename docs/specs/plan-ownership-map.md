---
id: spec:plan-ownership-map
type: spec
project: Vetor
status: draft
created: 2026-12-12
updated: 2026-12-13
---
# File Ownership Map in the Coordinator Plan

## Summary

Move the detection of overlap between groups of the same wave forward to Phase 2 of `/vetor:coordinator`; today it only happens at merge time (Phase 6, `fast-merge-gate.md`). Before dispatch, the coordinator builds a map of predicted ownership (the files and modules each group is expected to touch) and resolves intersections in the plan itself: it merges the groups or pushes one of them to the next wave. Detection at merge time stays as a safety net.

## Context

- **Origin:** a lesson from the Protestangelion project (a visual novel produced by about ten agents in parallel). There, each file had a declared owner in its header ("File owner: E2") before work started, and parallel agents did not fight over the same file. See the document "Lessons from Protestangelion" (Orchestration section, pattern 1).
- **Vetor today:** the affinity grouping of Phase 1 (`skills/coordinator/SKILL.md`, "Agrupamento por afinidade") joins issues of the same module by the agent's judgment, from title, labels and description. There is no deterministic intersection check between groups before dispatch.
- **The intersection only shows up at merge:** `fast-merge-gate.md` §1 runs `vetor-checks.sh check-disjoint` over branches that are already prepared. When two PRs of the wave overlap, the second must re-sync and re-test (§3), after both workers have already spent their budget.
- **The inputs already exist:** `scripts/lib/orchestrator/context-packet.ts` exports `extractTargetFiles` (paths in backticks in the issue title and body) and `resolveModule` (module from `module-test-map.md`). `scripts/lib/disjoint-merge.ts` exports `parseModulePrefixes`, `mapFilesToModules` and `evaluateDisjoint`.

## Goals

- Detect, before the first `Agent()`, every pair of groups in the same wave whose predicted ownership crosses on a file or module.
- Resolve each intersection in the plan, with a deterministic rule recorded in the "Ação" column.
- Reuse the existing disjointness logic, with no second implementation of "files and modules that cross".
- Measure whether the change reduces the re-syncs of step 3 of the fast-merge-gate.

## Non-Goals

- Do not remove or weaken the Phase 6 `check-disjoint`: predicted ownership is an estimate, and the real diff remains the truth at merge.
- Do not stop a worker from editing a file outside its predicted ownership (`targetFiles` remain a starting point, not a restriction, as in `agents/issue-worker.md`).
- Do not declare ownership inside code files ("File owner" headers): in Vetor, the unit of ownership is the batch group, not the file in the repository.
- Do not infer ownership by semantic analysis of the code or the import graph in this version.

## Users / Personas

- **Maintainer running `/vetor:coordinator`** with 2 or more groups, interactive or `--headless`.
- **`issue-worker`**, which now receives a batch with no predicted collision.

## Functional Requirements

### RF-01 - Compute the predicted ownership of each group

**Priority:** Must

**Description:** In Phase 2, for each group (Lead + Sequential), the coordinator computes the predicted ownership: the union of the `targetFiles` extracted from each issue in the group and of the modules resolved for those files and for the issue.

**Acceptance Criteria:**

- [ ] A group's ownership is the union of its issues' ownership, with files and modules.
- [ ] Extraction uses the same function that builds the ContextPacket (`extractTargetFiles`), so predicted ownership and the `targetFiles` handed to the worker never diverge.
- [ ] A group with no extracted file gets only the resolved module. If not even the module resolves, it gets the catch-all module (`catchAllModule`).
- [ ] The computation makes no network calls beyond the `gh issue view` Phase 1 already made (it reuses the title and body already read).

**Happy Path:**

1. Phase 1 lists 4 issues and forms 3 groups.
2. Phase 2 computes `files` and `modules` for each group.
3. The ownership map is available to RF-02.

**Alternative Flows:**

- Issue with no paths in backticks: ownership is the module only.

### RF-02 - Detect intersections within each wave

**Priority:** Must

**Description:** For each wave, the coordinator compares the ownership of each pair of groups with the same disjointness rule as the merge: there is an intersection when the file sets or the module sets cross.

**Acceptance Criteria:**

- [ ] The comparison uses `evaluateDisjoint` (or a function extracted from it) from `scripts/lib/disjoint-merge.ts`, without reimplementing the rule.
- [ ] Only groups in the same wave are compared: groups in different waves are already serialized by Phase 4.
- [ ] For each intersecting pair, the result lists the shared files and modules.
- [ ] A CLI exposes the computation to the SKILL (the pattern of the `scripts/` wrappers), with JSON output and exit 0 with no intersection, 1 with an intersection, 2 for incorrect usage.

**Happy Path:**

1. Wave `O_1` has groups A, B and C.
2. A and C share `cli/status.ts`; B is disjoint.
3. The CLI reports an A–C intersection with `files=[cli/status.ts]`.

**Alternative Flows:**

- Intersection only through the catch-all module (`./`): treated as a weak intersection (see RF-03).

### RF-03 - Resolve the intersections in the plan

**Priority:** Must

**Description:** The coordinator resolves each intersection before presenting the plan, with a fixed rule, and records the decision in the "Ação" column.

**Acceptance Criteria:**

- [ ] **File intersection:** the groups are merged. The group with the oldest issue stays as Lead and the other group's issues become Sequential. Action: `Merged with <slug> (owns: <file>)`.
- [ ] **Merge that would exceed 4 issues in one group:** instead of merging, the newer group moves to the next wave. Action: `Deferred to O_<i+1> (owns: <file> with <slug>)`.
- [ ] **Module-only intersection, no shared file:** the groups stay parallel, with the note `⚠️ same module as <slug>` in the Action.
- [ ] **Intersection only through the catch-all module:** no action and no note. It still appears in `overlaps` with `kind: "catch-all"`, but it does not count toward the CLI exit 1: the catch-all groups everything without an owner, so treating it as a conflict would serialize the whole plan with no real signal.
- [ ] **Re-comparison of deferred groups:** after a deferral, the groups of the destination wave are compared again (fixed-point loop). A deferred group that collides by file with a group already in the destination wave is merged or deferred again; the loop ends when a pass produces no merge or deferral (bounded by an iteration cap), and `N_rec` is computed over the final result.
- [ ] After merges and deferrals, the ceiling recommendation `N_rec` is recomputed over the resulting waves.
- [ ] In `--headless`, the resolution is the same, with no question. The rationale goes to the report.

**Happy Path:**

1. RF-02 reports A–C by file.
2. A has the oldest issue: C becomes Sequential under A.
3. The plan shows 2 groups in `O_1` and A's Action cites the merge.

**Alternative Flows:**

- The user picks `Ajustar` in the consolidated interview and undoes the merge: the coordinator honors it and keeps the risk note.

### RF-04 - Record the prediction accuracy

**Priority:** Should

**Description:** When Phase 6 runs `check-disjoint`, the coordinator compares the real result with the plan's prediction and records the accuracy.

**Acceptance Criteria:**

- [ ] The Coordinator Report gains one line per wave: predicted intersections, real intersections at merge, and how many real ones were not predicted.
- [ ] A real intersection that was not predicted is listed with its files, to calibrate extraction.

## Non-Functional Requirements

### RNF-01 - Cost of the computation

**Priority:** Must

**Description:** The ownership map must not noticeably delay the start.

**Acceptance Criteria:**

- [ ] The computation for a batch of up to 20 issues finishes in under 2 s, with no network calls of its own.

### RNF-02 - Testability

**Priority:** Must

**Description:** The resolution rule is testable code, not SKILL prose.

**Acceptance Criteria:**

- [ ] Tests cover: disjoint groups, file intersection, module intersection, catch-all only, merge above the limit and `N_rec` recomputation.

## Behavior / States

Predicted ownership exists only during the coordinator session and is not persisted in the repository. The phase order does not change: Phase 1 (group) → Phase 2 (ownership, then waves, then plan) → interview → dispatch.

## Data

- **Input:** Phase 1 issues (`number`, `title`, `body`), `module-test-map.md`, groups and waves.
- **Output:** `{ groups: [{ slug, files[], modules[] }], overlaps: [{ a, b, files[], modules[], kind: "file" | "module" | "catch-all" }], resolution: [...] }`.

## Integrations / Dependencies

- `scripts/lib/orchestrator/context-packet.ts` (`extractTargetFiles`, `resolveModule`, `catchAllModule`).
- `scripts/lib/disjoint-merge.ts` (`parseModulePrefixes`, `mapFilesToModules`, `evaluateDisjoint`).
- `skills/coordinator/SKILL.md` Phase 2 and `skills/coordinator/references/waves.md`.
- `skills/shared/references/issue-coordinator-report.md` (RF-04).

## Edge Cases

- **Issue citing dozens of files:** ownership becomes wide and tends to merge everything. ⚠️ ABERTO: define a per-issue file ceiling above which only the module counts.
- **Cited path that does not exist in the repository** (a file to be created): it counts as ownership, because two groups creating the same file also collide.
- **Sequential group inherited from `--resume`:** ownership is recomputed only for groups not yet dispatched.
- **Chained merge** (A–B and B–C): the transitive closure applies, within the 4-issue limit of RF-03.

## Error Handling

- `module-test-map.md` missing or unreadable: the computation uses files only, warns in the plan and does not block dispatch.
- Ownership CLI failure: the coordinator continues with the plan without the map and records `⚠️ ownership map unavailable`, keeping current behavior.

## Security / Privacy

Nothing new: the computation reads issue titles and bodies already fetched and files of the repository itself.

## Rollout

1. CLI and lib with tests, not yet used by the SKILL.
2. The coordinator SKILL calls the CLI in Phase 2 and applies RF-03.
3. RF-04 in the report, to calibrate extraction over the first batches.

## Open Questions

- ⚠️ ABERTO: is the 4-issue limit for a merged group right, or should it come from `.claude/vetor/config.json`?
- ⚠️ ABERTO: per-issue file ceiling (see Edge Cases).

## Decisions

- **DEC-01:** the intersection rule is the same as at merge (file **or** module), so plan and merge speak the same language. The difference is only in the response: in the plan, a module without a shared file only adds a note.
- **DEC-02:** ownership lives in the plan, not in file headers as in Protestangelion, because in Vetor the batch changes every session.

## References

- `skills/coordinator/SKILL.md` (Phases 1, 2 and 6)
- `skills/shared/references/fast-merge-gate.md`
- `docs/specs/pipeline-ship-e-delegacao-eficiente.md` (RF-03 and RF-04, merge fast-path)
- Document "Lições do Protestangelion: orquestração de agentes, engenharia e gestão" (claude.ai, 2026-12-12)

## Revision History

| Date | Author | Change |
|------|--------|--------|
| 2026-12-12 | Vitor Tavares Chaves | Initial draft |
| 2026-12-13 | Vitor Tavares Chaves | Translated to English under the language policy |

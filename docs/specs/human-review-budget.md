---
id: spec:human-review-budget
type: spec
project: Vetor
status: draft
created: 2026-12-12
updated: 2026-12-13
---
# Human Review Budget in the Coordinator

## Summary

Limit the volume Vetor produces by the capacity of whoever reviews it, not only by the width of the waves. An optional `maxPendingReview` key sets how many items can wait for human action at the same time (open, unmerged Vetor PRs plus undelivered `GREEN` groups). When the queue reaches the limit, the coordinator stops opening new dispatches and new waves, shows the queue and lets active workers finish.

## Context

- **Origin:** a lesson from the Protestangelion project. A visual novel "for friends" grew to 1.1 million words, 69 endings and a dozen minigames. With agents, saying "yes" to one more idea costs almost nothing, and the scarce resource becomes the attention of whoever reviews and tests. The shipped placeholders and the accumulated versions (`celular_v11`, `celular_v12`, ...) are symptoms of review that did not keep up with production. See "Lessons from Protestangelion", Project management section.
- **Vetor today:** the ceiling of simultaneous workers is the width of the largest wave (`N_rec`), limited by `maxConcurrentWorkers` only if the user sets it, with a soft ceiling of 8 in `--headless` (`skills/coordinator/SKILL.md`, "Teto de workers simultâneos"). Nothing considers how many PRs are already waiting for a human.
- **The queue grows through known paths:** the consolidated interview option `Só deixar os PRs prontos`, `Parar em GREEN`, `--headless` without `--auto-ship`, and a `--finalize` that stops for human review (`reviewDecision` `REVIEW_REQUIRED`, `delivery.md`) leave items open on purpose, session after session.
- **Vetor PRs are identifiable by convention only:** `prepare` creates a draft PR whose body has fixed sections (`## Módulos testados`, `Closes #N`), and branches follow `<type>/<issue#>-<slug>`. Those section titles are Portuguese text that will be rewritten under the language policy, so they cannot serve as a stable signature.

## Goals

- Make the human review queue visible at the start and end of every coordinator session.
- When configured, stop a session from growing a queue that is already at the limit.
- Never interrupt work in progress because of the queue.

## Non-Goals

- Do not turn the limit on by default: without the key, behavior is the current one, only with the queue reported.
- Do not measure review quality or depth: it counts items, not effort.
- Do not close, merge or downgrade PRs to shrink the queue.
- Do not count PRs that Vetor did not open.

## Users / Personas

- **Solo maintainer** who runs batch after batch and reviews the PRs later.
- **Scheduled routine in `--headless`**, which must not stack PRs indefinitely.

## Functional Requirements

### RF-01 - Compute the review queue

**Priority:** Must

**Description:** The coordinator computes the queue at the start of the session (Phase 0) and before each new wave.

**Acceptance Criteria:**

- [ ] The queue is the sum of: open Vetor PRs in the repository (draft or not) and `GREEN` or `PR_STAGED` groups with an active status file and no merged PR.
- [ ] `prepare` writes an explicit, language-neutral marker in the PR body (an HTML comment such as `<!-- vetor:pr -->`). A PR counts as Vetor's when its body contains that marker.
- [ ] During the transition, a PR without the marker still counts when the branch matches `<type>/<issue#>-<slug>` and the body contains `## Módulos testados`.
- [ ] The same item is not counted twice (a `PR_STAGED` with an open PR counts once).
- [ ] The computation uses one aggregated query (`gh pr list` with the needed fields), never one per PR.

### RF-02 - Show the queue

**Priority:** Must

**Description:** The queue appears in the Phase 2 plan and in the Coordinator Report, with or without a configured limit.

**Acceptance Criteria:**

- [ ] The plan shows a line `Review queue: <n>` (and `/ <limit>` when configured) before the actions table.
- [ ] The final report shows the queue at the end of the session and the change since the start.
- [ ] The queue lists up to 10 items with PR number or branch and age in days, oldest first.

### RF-03 - Configurable limit

**Priority:** Must

**Description:** With `maxPendingReview` set in `.claude/vetor/config.json`, the coordinator does not dispatch new groups while the queue is greater than or equal to the limit.

**Acceptance Criteria:**

- [ ] The key is a positive integer at root level. Missing or `0`: no limit.
- [ ] If the limit is reached before the first dispatch, the interactive session shows the queue and offers, in the consolidated interview (same single turn), `Proceed anyway this session` or `Do not dispatch; review the queue first (Recommended)`.
- [ ] If the limit is reached mid-session, `QUEUED` groups are not dispatched and no new wave opens. Active workers finish normally, and Phase 6 continues for groups already `GREEN`.
- [ ] In `--headless`, reaching the limit ends dispatch with no question and the report explains why. No dispatch because of a full queue is not a failure (same rule as "absence of work is not failure").
- [ ] In `--goal`, reaching the limit counts as a convergence deadlock and goes to the Goal Convergence Report.

**Happy Path:**

1. `maxPendingReview: 5`, queue at 4.
2. The session dispatches a wave of 3 groups.
3. The first group becomes `PR_STAGED` and the queue reaches 5.
4. The 2 active groups finish, no `QUEUED` group is dispatched, and the report shows the queue at 7 with the reason for stopping.

**Alternative Flows:**

- The user picks `Proceed anyway this session`: the limit is ignored for this session only and the report records the choice.

### RF-04 - Integration with `/vetor:now`

**Priority:** Should

**Description:** The daily kickoff shows the queue and, at the limit, points to review before suggesting a new batch.

**Acceptance Criteria:**

- [ ] `/vetor:now` shows `Review queue: <n>` using the same computation as RF-01.
- [ ] With the queue at the limit, the first suggestion of `/vetor:now` is to review the oldest PRs, not to open backlog or coordinator.

## Non-Functional Requirements

### RNF-01 - Cost

**Priority:** Must

**Description:** The computation must not weigh on the start.

**Acceptance Criteria:**

- [ ] At most one `gh pr list` call per computation, plus the local read of status files.

### RNF-02 - Testability

**Priority:** Must

**Description:** The computation and the decision to stop are testable without network.

**Acceptance Criteria:**

- [ ] The PR list is injectable, and tests cover a queue below, at and above the limit, a PR duplicated by a status file, a PR with the marker, a legacy PR without it, and a PR that is not Vetor's.

## Behavior / States

The queue is recomputed at three moments: Phase 0, before each new wave and in Phase 7. The limit only blocks transitions to "dispatched"; it never changes groups already active.

## Data

- Config: `"maxPendingReview": <integer>` in `.claude/vetor/config.json`.
- PR marker: `<!-- vetor:pr -->` in the PR body.
- Queue item: `{ pr?: number, branch: string, since: ISO 8601, source: "pr" | "status" }`.

## Integrations / Dependencies

- `skills/coordinator/SKILL.md` (Phases 0, 2, 4 and 7, "Modo headless", "Modo goal").
- `scripts/vetor-status.sh` (status files and cross-check with `gh pr list`).
- `scripts/vetor-checks.sh` (`prepare` writes the PR marker).
- `skills/now/SKILL.md`.
- `wiki/Configuracao.md` and `/vetor:install`, which document and validate the key.

## Edge Cases

- **Vetor PR open for months and forgotten:** it counts in the queue. The age-ordered list of RF-02 is what makes it visible.
- **Repository with many contributors**, where others open Vetor PRs: all of them count. ⚠️ ABERTO: filter by PR author?
- **Queue computed without an authenticated `gh`:** counts only status files and warns that the queue is incomplete.

## Error Handling

- `gh pr list` failure: the session continues without applying the limit and records `⚠️ review queue unavailable`, so an external failure does not stall work.
- Invalid value for the key (negative, text): ignored with a warning, like the other keys validated by the install.

## Security / Privacy

Nothing new: it reads the repository's own PRs with the already authenticated `gh`.

## Rollout

1. RF-01 and RF-02 (informational queue only), with the PR marker and no new config key.
2. RF-03 with the optional key.
3. RF-04 in `/vetor:now`.

## Open Questions

- ⚠️ ABERTO: filter the queue by author (see Edge Cases).

## Decisions

- **DEC-01:** the limit is off by default, but the queue is always shown, so the attention cost is visible before it becomes a rule.
- **DEC-02:** the queue counts items, not effort, because Vetor has no reliable way to measure review effort.
- **DEC-04:** the queue is not filtered by PR author (default of #718); revisit if a multi-contributor repository asks for it.
- **DEC-03:** Vetor PRs are identified by an explicit HTML comment marker, not by section titles, because the titles are Portuguese text due to be rewritten in English.

## References

- `skills/coordinator/SKILL.md`
- `skills/coordinator/references/delivery.md`
- `skills/shared/references/auto-ship-gates.md`
- `wiki/Configuracao.md`
- `wiki/Desenvolvimento.md` (Language Policy)
- Document "Lições do Protestangelion: orquestração de agentes, engenharia e gestão" (claude.ai, 2026-12-12)

## Revision History

| Date | Author | Change |
|------|--------|--------|
| 2026-12-12 | Vitor Tavares Chaves | Initial draft |
| 2026-12-13 | Vitor Tavares Chaves | Translated to English; explicit `<!-- vetor:pr -->` marker resolves the "Vetor PR" signature question |

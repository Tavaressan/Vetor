---
id: spec:skeleton-first-tracked-placeholders
type: spec
project: Vetor
status: draft
created: 2026-12-12
updated: 2026-12-13
---
# Skeleton First and Tracked Placeholders

## Summary

Give Vetor an explicit "end-to-end skeleton first, content later" path for large themes, and stop placeholders left by that skeleton from reaching the default branch after the issue meant to remove them has been closed. There are two pieces: `/vetor:backlog` proposes a skeleton issue with refinement issues blocked by it, and a standard marker, `VETOR-PLACEHOLDER(#N)`, is checked by `ship --prepare` and by the `guardian`.

## Context

- **Origin:** a lesson from the Protestangelion project. The first wave delivered a playable game with provisional text ("Lines and scenes are PLACEHOLDER (wave 2 refines them)"), and a second wave of writer agents filled it in. The pattern unblocked parallel work, but placeholders shipped anyway (`aulas_raiam#ef_ph`, "placeholder" epilogues for the new bonds). See "Lessons from Protestangelion", sections Orchestration (pattern 3) and Costs.
- **Vetor today:** `/vetor:backlog` generates 3 to 8 atomic issues per batch (§3), each "atomic enough to fit in one PR", with no ordering between them. The coordinator waves already read GitHub's native `blocked_by` (`skills/coordinator/references/waves.md`), but nothing in the backlog creates those edges.
- **No placeholder check exists today:** `vetor-checks.sh prepare` runs a `debug-scan` over added lines (patterns such as `console.log` and `it.only`), but it knows no provisional-work markers. `guardian-audit.ts` has no placeholder check.

## Goals

- For a large theme, the backlog proposes an end-to-end slice and the refinement issues already blocked by it.
- Every intentional placeholder is marked in a standard way and points to the issue that will remove it.
- No PR is prepared with a placeholder whose issue is closed, or whose issue is the one the PR closes.
- The guardian lists orphan placeholders already on the default branch.

## Non-Goals

- Do not detect unmarked placeholders ("TODO", "lorem ipsum", "FIXME"): free-text heuristics produce too many false positives. Only the standard marker is checked.
- Do not change the coordinator: the waves already honor `blocked_by`.
- Do not require every theme to have a skeleton: batches of independent issues keep working as today.
- Do not remove placeholders automatically.

## Users / Personas

- **Maintainer running `/vetor:backlog`** for a large theme.
- **`issue-worker`** implementing the skeleton issue and leaving markers.
- **`ship --prepare` and `guardian`**, which check the markers.

## Functional Requirements

### RF-01 - Skeleton proposal in the backlog

**Priority:** Must

**Description:** When the theme touches 2 or more modules, or the proposed batch has issues that depend on each other, the backlog offers to structure the batch as one skeleton issue plus refinement issues.

**Acceptance Criteria:**

- [ ] The offer appears in the existing approval checkpoint (§5), as one more option for the batch, with no extra question round.
- [ ] The skeleton issue describes the minimal end-to-end slice and lists, in its Acceptance Criteria, the placeholders it will leave, each with the number of the matching refinement issue.
- [ ] Each refinement issue receives, after creation, a native `blocked_by` dependency on the skeleton issue.
- [ ] The `🤖 Gerado por /vetor:backlog` footer stays mandatory on all of them.

**Happy Path:**

1. The user runs `/vetor:backlog "reports screen"`.
2. The backlog proposes: skeleton (route, layout and fixed data) + 3 refinements (real data, filters, export).
3. The user approves the structured batch.
4. The backlog creates the 4 issues and the 3 `blocked_by` dependencies.

**Alternative Flows:**

- The user declines the structure: the batch is created as today, without dependencies.
- The dependencies API fails: the issues are created and each refinement body gets the line "Blocked by #N", which the textual fallback in `waves.md` already recognizes.

### RF-02 - Standard placeholder marker

**Priority:** Must

**Description:** An intentional placeholder is marked with `VETOR-PLACEHOLDER(#N)`, where N is the issue that will replace it. The marker can sit in a code comment or in text (Markdown, scripts, content JSON).

**Acceptance Criteria:**

- [ ] The accepted form is exactly `VETOR-PLACEHOLDER(#<number>)`, optionally followed by a free description.
- [ ] The worker implementing a skeleton issue uses the marker for each placeholder listed in the Acceptance Criteria.
- [ ] The form is documented in a shared reference, cited by the `issue-worker` and by the backlog.

### RF-03 - Check in `ship --prepare`

**Priority:** Must

**Description:** `prepare` checks the markers in the diff and in the tree before the push.

**Acceptance Criteria:**

- [ ] Fails with exit 1 (validation, like `debug-scan`) when the diff adds a marker with no number or with a number of a nonexistent issue.
- [ ] Fails with exit 1 when the tree contains a marker pointing to one of the issues this PR closes (`closes #N`): the refinement did not remove its own placeholder.
- [ ] Fails with exit 1 when the diff adds a marker pointing to an already closed issue.
- [ ] The message lists file, line and issue for each rejected marker.
- [ ] Markers pointing to open issues unrelated to the PR pass.

**Happy Path:**

1. The PR for issue #12 (a refinement) removes the marker `VETOR-PLACEHOLDER(#12)` and keeps `VETOR-PLACEHOLDER(#13)`.
2. `prepare` looks up the state of #13 (open) and passes.

**Alternative Flows:**

- `gh` unavailable: the state check is skipped with a warning and only the marker form is checked.

### RF-04 - Orphan placeholder check in the guardian

**Priority:** Should

**Description:** `guardian-audit.ts` gains a check that searches the default branch for markers and reports the ones pointing to a closed or nonexistent issue.

**Acceptance Criteria:**

- [ ] The check follows the same contract as the others (`status`, `findings` with `message` and `path`, `detail`).
- [ ] Each finding cites file, line, issue and issue state.
- [ ] The check looks up issue states with one call per distinct issue, never one per occurrence.
- [ ] Without an authenticated `gh`, the check reports `skipped`.

## Non-Functional Requirements

### RNF-01 - Cost of the check in prepare

**Priority:** Must

**Description:** The check must not make `prepare` noticeably slower.

**Acceptance Criteria:**

- [ ] The tree search uses `git grep` over tracked files.
- [ ] At most one GitHub query per distinct issue cited.

### RNF-02 - Testability

**Priority:** Must

**Description:** The RF-03 rules are testable without network.

**Acceptance Criteria:**

- [ ] Issue state is injectable in tests, like the other `vetor-checks.sh` checks.

## Behavior / States

A placeholder is born with the skeleton issue, lives while the refinement issue is open and dies in the PR that closes it. `prepare` prevents a false death (closing without removing), and the guardian finds the ones that slipped through outside Vetor.

## Data

- Marker: `VETOR-PLACEHOLDER(#<n>)[ description]`.
- Skeleton → refinement relation: GitHub `blocked_by` dependency, with the textual fallback "Blocked by #N".

## Integrations / Dependencies

- `skills/backlog/SKILL.md` §3, §5 and §6.b.
- `scripts/vetor-checks.sh` (`prepare`, next to `debug-scan`).
- `scripts/guardian-audit.ts`.
- `agents/issue-worker.md` (use of the marker).
- GitHub issue dependencies REST API (the same one `waves.md` reads).

## Edge Cases

- **Marker inside a code block in documentation** that explains the marker itself: Vetor reference files documenting the format need an explicit exclusion, as `debug-scan` already does for its own scripts.
- **Refinement issue closed as "not planned":** the placeholder becomes an orphan. The guardian reports it and the decision (remove or reopen) is human.
- **Repository without GitHub issues** (PRs only, or another forge): the state check is skipped and only the form is validated.

## Error Handling

- Network failure while looking up state in `prepare`: warn and pass, without blocking on an external outage (CI remains the final gate).
- Malformed marker: always rejected in `prepare`, with no network dependency.

## Security / Privacy

Nothing new: it reads tracked files and the state of the repository's own issues.

## Rollout

1. Marker reference and form check in `prepare` (no network).
2. State check in `prepare` and the guardian check.
3. Skeleton proposal in the backlog.

## Open Questions

- ⚠️ ABERTO: besides 2 or more modules, what signal decides offering the skeleton in the backlog (batch size, theme wording)?
- ⚠️ ABERTO: should the marker have a per-project configurable prefix, for projects that already use another convention?

## Decisions

- **DEC-01:** only the standard marker is checked, never free text, so the check is deterministic and free of false positives.
- **DEC-02:** the dependency uses native `blocked_by`, because the coordinator already reads it; no new ordering structure is created.

## References

- `skills/backlog/SKILL.md`
- `skills/coordinator/references/waves.md`
- `scripts/vetor-checks.sh` (`debug-scan`, `prepare`)
- `skills/guardian/SKILL.md`
- Document "Lições do Protestangelion: orquestração de agentes, engenharia e gestão" (claude.ai, 2026-12-12)

## Revision History

| Date | Author | Change |
|------|--------|--------|
| 2026-12-12 | Vitor Tavares Chaves | Initial draft |
| 2026-12-13 | Vitor Tavares Chaves | Translated to English under the language policy |

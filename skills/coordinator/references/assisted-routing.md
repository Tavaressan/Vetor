# Coordinator — assisted routing per group

> Read on demand by the coordinator's `SKILL.md`, only when `.claude/vetor/config.json` has an
> `execution` block. Relative paths and `$SKILL_DIR` resolve from the `coordinator` skill
> directory, not from this file. Spec: `docs/specs/assisted-execution-routing.md` (RF-01–06,
> RF-11).

**No `execution` block: do not read this file and do not run anything below.** The plan, the
setup interview and the dispatch stay exactly as in `SKILL.md` (RF-03).

## 1 — Recommendation before the plan

After groups, waves and the Spec gate are settled, and before presenting the plan, write the
groups to a JSON file in the session scratch directory: one entry per group, lead issue first,
`"skipped": true` for `SKIPPED` groups. Issues can be numbers (read with `gh issue view`) or the
`{ number, title, body, labels }` objects already fetched for the Spec gate.

```bash
deno run -A "$SKILL_DIR/../../scripts/execution-group-plan.ts" --root "$REPO_ROOT" \
  --groups-json <groups.json> [--headless]
```

Pass `--headless` in `--headless` and `--goal` sessions. The command only recommends: it starts no
worker, sends no prompt and creates no worktree (RF-01).

- **Exit 1:** the `execution` block is invalid. Stop before the plan and show the validation
  errors; dispatch nothing (in `--headless`/`--goal`, put them in the report and stop).
- **`"routing": "off"`** (`manual`, or `autonomous`, which this phase does not route): continue
  exactly as without the block.
- **`"routing": "assisted"`:** one entry per group with `status`, `recommended` (primary and
  ordered fallbacks), `executor`, `rejected` and `reasons`. In this mode
  `delegation.preferredRuntime` only breaks ties (RF-11).

The group profile is at least as restrictive as its strictest issue: highest data sensitivity,
union of mandatory requirements, and an executor rejected for any issue is rejected for the group
(RF-02).

## 2 — Plan table

Fill the "Modelo / Backend" column from the output:

- `recommended`: `<primary> → <fallback>, <fallback>` (no arrow when there is no fallback).
- `status: "default-worker"` with `recommended: null`: the default worker and the first reason.
- `status: "skipped"`: `—`, as today.

Below the table, list each rejected candidate once with its reason, for example
`Rejected: antigravity: dataSensitivity · alethe: authorization`.

## 3 — Approval in the same single turn

No new question. Item 4 of the consolidated interview gains one option, so the interview is still
one turn with at most four questions in one call (RF-04, RNF-01):

`Aprovar o plano com as decisões acima (Recommended)` · `All groups on the default worker` ·
`Ajustar`

- **Approve:** approves the primary and fallbacks of every group; no extra question about runtimes.
- **All groups on the default worker:** ignore the recommendation; every group is dispatched as
  in `SKILL.md`.
- **Overrides** go in the free-text field (`Other`) of the same answer, as `#<issue> <executor>`
  (for example `#775 opencode`). Run the command again with `--overrides "<text>"`. An accepted
  override becomes that group's primary and the other executors keep their order. A refused
  override (outside `authorizedExecutors`, not allowed for the group's data sensitivity, unknown
  id, or issue outside the dispatchable groups) is listed in `refusals` with the reason, and the
  group keeps its recommendation (RF-05). With any refusal, present the adjusted plan once more,
  as for any other plan change.

## 4 — Dispatch

A group whose approved `executor` is null or the session's own harness is dispatched by the native
worker, as today. Any other executor follows the minimum contract of
`references/external-dispatch.md`.

## 5 — `--headless` and `--goal`

Nobody approves, so every group runs on the default worker (`executor: null`). The final report
lists, per group, the executor the planner would have recommended (`recommended.primary`) (RF-06).

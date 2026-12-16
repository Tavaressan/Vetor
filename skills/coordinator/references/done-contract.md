# Coordinator — done contract flags

> Read on demand by the coordinator `SKILL.md` (Phase 1, before the plan). Spec:
> `docs/specs/verifiable-done-contract.md`, RF-01 and RF-02 (issue #787). `$SKILL_DIR` resolves from
> the `coordinator` skill directory.

An issue may carry a `## Done contract` section (`Goal:`, `Must not change:`, `Evidence:`,
`Allowed judge changes:`, `Budget:`). The ContextPacket CLI copies it into `context.doneContract`
on its own; issues without the section are dispatched as before.

## Plan flags (RF-02)

For each candidate issue, run:

```bash
deno run -A "$SKILL_DIR/../../scripts/done-contract.ts" flag --issue <N>
```

- No output: nothing to add.
- Each output line `#<N>: ⚠️ <note>` goes into the issue's "Ação" column, after the action it already
  has (e.g. `Despachar (⚠️ done contract goal not measurable ...; suggested rewrite: ...)`), and
  into the Coordinator Report.
- Notes cover a goal with no number, comparison or observable state (with a suggested rewrite) and a
  malformed section (dispatched without the contract, never guessed; `prepare` will refuse it until
  the issue is fixed).
- Flags **never** block dispatch, in interactive mode or in `--headless`; do not ask about them.

## Section format

```markdown
## Done contract
Goal: checkout p95 under 2 s on a low-end Android profile
Must not change: `src/payments/**` ; path: docs/payment notes.md ; Makefile ; payments API responses
Evidence: before/after p95 timings ; screen recording of checkout
Allowed judge changes: (none)
Budget: 300 turns, 24 h
```

- Lists are separated by `;`. The section ends at the next `#` or `##` heading; `###` subheadings
  and blank lines inside it are skipped. Any other line that is not one of the five fields makes the
  section malformed.
- A `Must not change` item is a **path** when it is wrapped in backticks or starts with `path:`
  (always, spaces allowed), when it has no spaces and has a `/`, a glob character or a file
  extension, or when the repository knows it as a file or directory (`git ls-files`, plus the
  changed files, so `Makefile` or `src` count). Anything else is a **behavior**, which needs an
  `Evidence:` line. Use backticks or `path:` whenever a path could read as a behavior.

## What the worker and `prepare` enforce

- `verify-status` rejects `GREEN` when the contract asks for evidence and the status file
  `Evidence:` block is absent or lists an item as `missing` (`agent-status.template.md`).
- `prepare` runs `vetor-checks.sh contract-gate`: it fails naming each protected path the diff
  touches, re-checks the evidence, and quotes the `Evidence:` block in the PR body. It fails closed:
  a malformed section or an issue lookup that fails or exceeds 10 s also stops it, naming the issue.
  `verify-status` only warns in those two cases.

## Judge approval limits

The test-change approval (`decision-inbox resolve --approve-judge-changes`) is kept in
`<status>.judge-approvals` next to the status file; it lasts the life of the branch and
`clean-status` removes it. It guards against accidental test edits, not a hostile worker: a
hand-written line in that file is accepted.

## Whole-outcome request

When the user hands over one paragraph describing an outcome instead of a list of issues, read
`references/whole-outcome.md` (RF-09 to RF-11): one worker in one worktree, a refused intake without
a measurable goal or evidence, and the per-request `Budget:`.

## Verify recipe (RF-07, issue #788)

When `.claude/vetor/verify-recipe.md` exists in the repository, the ContextPacket carries
`context.verifyRecipe` with its path and the prompt adds a note. For an issue that changes
user-visible behavior (the `design` skill's visual or frontend criterion), the worker runs the app
through the recipe before `GREEN` and writes at least one `Evidence:` line with what it observed. A
recipe that fails to start the app is recorded as `- <item>: missing (<reason>)`, never skipped.

## Goal judge (RF-08)

Before delivery, a reviewer on another runtime judges the goal from the contract and the `Evidence:`
block only: see `references/goal-judge.md`.

# Coordinator — whole-outcome request

> Read on demand from `references/done-contract.md` when the user hands over one paragraph that
> describes an outcome instead of a list of issues. Spec: `docs/specs/verifiable-done-contract.md`,
> RF-09 to RF-11 (issue #789). `$SKILL_DIR` resolves from the `coordinator` skill directory.

A whole-outcome request runs as **one issue, one worker, one worktree**. Do not split it into
issues, waves or groups. Decompose only when the user asks for it (for example through
`/vetor:blueprint`).

## Intake (RF-09)

1. Turn the paragraph into one issue body: the paragraph verbatim, then a `## Done contract`
   section (`references/done-contract.md`, "Section format"). Copy into `Goal:`, `Must not change:`,
   `Evidence:` and `Budget:` only what the paragraph says. Never invent a goal, evidence or a
   budget.
2. Check the request before creating anything. Write the body to a scratch file and run:

   ```bash
   deno run -A "$SKILL_DIR/../../scripts/dispatch-prompt.ts" --role worker --whole-outcome \
     --issue 1 --issue-json <scratch>.json --branch feat/1-check --base <default> \
     --status-file /tmp/check.md --module-test-map <root>/.claude/vetor/module-test-map.md
   ```

   `<scratch>.json` is `[{"number": 1, "title": "<title>", "body": "<body>"}]`. Exit 1 means the
   request is refused: show the reasons from stderr and offer the `/vetor:spec` interview to complete
   it. Do not dispatch, in interactive mode or in `--headless`.
3. Exit 0: show the issue text, create it with `gh issue create --body-file` once the user approves
   (in `--headless`, create it directly), and plan it as a single group in a single wave. The
   gates (`verify-status`, `contract-gate`, judge changes) read the contract from that issue.

## Dispatch (RF-10)

Build the worker prompt with the real issue number and `--whole-outcome`. The packet carries the
paragraph (`context.wholeOutcome.request`), the budget and `context.doneContract`. The prompt has a
`## Whole-outcome request` section with the budget and the absolute deadline (dispatch time plus the
declared hours). Record that deadline in the plan; it does not move on later dispatches.

- **Declared budget:** only this worker leaves the default caps. Every other worker in the session
  keeps the `fix` 5-iteration budget and the `maxTurns` of `agents/issue-worker.md`.
- **No budget:** the default caps apply, exactly as for any issue.
- **Turn budget above the harness cap:** one dispatch still stops at `maxTurns` (120 on Claude Code).
  When the worker returns with a non-terminal status and turns or deadline are left, continue it
  with `--role fix` on the same worktree and `--reason "whole-outcome continuation: <turns left>
  turns, deadline <ISO>"`. Count each dispatch as the turns the harness reports, or as the full cap
  when it reports none. Stop continuing once the turns, the cost or the deadline are spent.
- **Budget spent before `GREEN`:** the worker writes `BLOCKED_WAITING` with `Progress:`, `Left:` and
  `Missing:`. Escalate it like any other `BLOCKED_WAITING`, quoting those three lines.

## Decisions (RF-11)

The worker lists reversible choices in `Decisions:` and keeps going. Irreversible choices (data or
save formats, public interfaces, patterns other code will follow) appear as `- QUESTION: ...;
recommendation: ...; assumed: ...` lines in the same block, and the run continues on the safest
assumption. Quote every `QUESTION:` line in the Coordinator Report so the user decides before the
merge. Only a question with no safe assumption arrives as `BLOCKED_WAITING`.

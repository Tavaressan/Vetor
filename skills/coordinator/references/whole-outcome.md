# Coordinator — whole-outcome request

> Read on demand from `references/done-contract.md` when the user hands over one paragraph that
> describes an outcome instead of a list of issues. Spec: `docs/specs/verifiable-done-contract.md`,
> RF-09 to RF-11 (issue #789). `$SKILL_DIR` resolves from the `coordinator` skill directory.

A whole-outcome request runs as **one issue, one worker, one worktree, one dispatch**. Do not split
it into issues, waves or groups. Decompose only when the user asks for it (for example through
`/vetor:blueprint`).

## Marker

An issue is a whole-outcome request when its body has the line `Request type: whole-outcome`, above
the `## Done contract` section. Every such issue is dispatched with `--whole-outcome`, never as a
plain worker: the flag is what refuses an incomplete request and carries the budget. A worker
dispatched without it runs under the default caps and skips the intake check.

## Intake (RF-09)

1. Turn the paragraph into one issue body: `Request type: whole-outcome`, the paragraph verbatim,
   then a `## Done contract` section (`references/done-contract.md`, "Section format"). Copy into
   `Goal:`, `Must not change:`, `Evidence:` and `Budget:` only what the paragraph says. Never invent
   a goal, evidence or a budget.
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

## Budget (RF-10)

`Budget:` needs turns or cost, **and** a deadline (`100 turns, 24 h`, `$20, 2 d`). Without the field
the default caps apply, exactly as for any issue. The intake refuses a turn budget above 120: a run
is one worker dispatch, bounded by the harness turn cap (`maxTurns: 120` in
`agents/issue-worker.md`). Longer runs are #695's job.

- Only this worker leaves the `fix` 5-iteration budget. Every other worker in the session keeps the
  default caps.
- Cost is advisory unless the harness reports the cost of the run.
- The first dispatch fixes the deadline at dispatch time plus the declared hours, and the worker
  writes it into the status file as `Deadline: <ISO-8601 UTC>`. A re-dispatch (`--role fix`, for
  example after a `BLOCKED_WAITING` is answered) reuses it: pass `--whole-outcome --deadline
  <that value>`. The CLI requires `--deadline` on a re-dispatch and refuses a past or malformed one.
- No coordinator-side turn counting and no automatic follow-up dispatch. A run that hits the
  budget, the deadline or the turn cap reports `Progress:`, `Left:` and `Missing:` and stops in
  `BLOCKED_WAITING`; escalate it like any other, quoting those three lines. A run cut off by the
  harness without a terminal status is reconciled as usual (Phase 5).

## Decisions (RF-11)

The worker lists reversible choices in `Decisions:` and keeps going. Irreversible choices (data or
save formats, public interfaces, patterns other code will follow) appear as `- QUESTION: ...;
recommendation: ...; assumed: ... — <reason>` lines in the same block, and the run continues on the
safest assumption. QUESTION lines take priority, and the block stays at 5 single lines or fewer
(`vetor-checks.sh decisions` ignores a longer block). Quote every `QUESTION:` line in the
Coordinator Report so the user decides before the merge. Only a question with no safe assumption
arrives as `BLOCKED_WAITING`.

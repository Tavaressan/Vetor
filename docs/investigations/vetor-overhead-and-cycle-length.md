# Vetor overhead and cycle length (#695)

Status: **in progress.** Part B has a first delivered cut; Part A (the cycle experiment) is
instrumented and configurable but has **not been run**. No claim below about long cycles being
better is supported by data yet.

## Question

Does Vetor's own structure (short validated cycles, per-issue workers, mandatory context) cost more
than it protects, and would stronger models do better with longer cycles and room to ask for more?

## Evidence

### Measurement tooling (delivered)

- `scripts/worker-metrics.ts` and the `SubagentStop` hook record one line per worker in
  `.claude/vetor/metrics/workers.jsonl`: status, iteration, turns, tool calls, a heuristic ceremony
  share, tokens, model, duration (#696). `report --by status|model|issue|agentType|harness` prints
  medians with `n`.
- `scripts/skill-budget.ts` measures mandatory and on-demand context per skill and agent
  (re-baselined in #697).
- Limits: a live `SubagentStop` payload with `agent_transcript_path` has not been verified; without
  it records keep status fields only. No `issue-worker` records exist yet, so there is no worker
  baseline.

### Context cost of the worker (static, chars / 4)

| | Before | After this change |
|---|---:|---:|
| `fix` mandatory read | 9723 | 6705 |
| `issue-worker` mandatory (body + `fix`) | 13064 | 9606 |

The cut is 3458 tokens per worker (about 26%). Static estimate: it assumes the moved text was
actually read before, and that workers without the memory MCP skip it now.

## Part B verdicts

| Candidate | Cost | Protects | Verdict |
|---|---|---|---|
| `memory-gotchas.md` read by every worker (1518) | every worker, also without the MCP | cross-worker learnings (only with `.ai-memory.toml`) | **Done: conditional.** Read only when `.ai-memory.toml` declares `workspace` and `project` and the MCP is available. Behavior with memory is unchanged. |
| `agent-status.template.md` read by every worker (1656) | every worker | block shapes for `BLOCKED_WAITING`, `FAILED_MAX_ITERATIONS`, `SUSPENDED`, external effects (#72, #559) | **Done: conditional.** The base shape is now inline in `fix` §2 and `GREEN`'s `Tested:` line already was in §3.b; the template is read only for the less common states. `verify-status` (#559) still guarantees a terminal status. |
| Duplicated text in `fix`, `issue-worker`, `tdd-conventions` | ~440 tokens per worker | the plan-mode and synchronous-flow rules, dependency install guidance | **Done for `issue-worker` vs `fix`:** the agent no longer repeats the plan-mode/synchronous paragraphs or the dependency-install section; `fix` (preloaded) carries them and the agent's Restrições keep the plan-mode ban. `issue-worker` mandatory 10046 → 9606. `tdd-conventions` overlap not reviewed. |
| Missing budget entries for 3D skills | none (default limit 6000 covers 1936 and 1524) | n/a | **Dropped.** No change needed. |
| `fix` budget limit | 10500 for a 6705 read | regression guard | **Done:** lowered to 7500 (`scripts/skill-budget.json`). |

Not touched on purpose: the invariants (terminal status, `Tested: <sha>` before GREEN, hook-gated
push and PR, serialized merge). Hook latency was a first rough 40 ms per `safety-check.ts` call and
is probably not the main cost; a proper measurement is still open, and #692 may change it.

## Part A: cycle experiment

What exists now:

- `workerModel` in `.claude/vetor/config.json` makes the coordinator use one model for every worker,
  skipping the haiku/sonnet rule (see `wiki/Configuracao.md`). It is the only profile knob
  implemented. Iteration budget, `maxTurns`, scoped tests and the "smallest slice" rule are **not**
  yet configurable, because they live in skill text, agent frontmatter and `vetor-status.sh`
  (`Iteration: N/5`).
- Protocol to run it: replay the same closed issues, stratified by type, in fresh worktrees once
  with defaults and once with `workerModel` set to the strongest available model; compare
  `worker-metrics.ts report` plus pass rate at ship, `code-review` findings, cost and human
  interventions. Report `n` per cell.

What is missing for a full long-cycle profile (needs a decision, not just code): a turns/cost budget
instead of the 5-iteration cap, a way for the worker to record scope questions without blocking, and
full-suite-at-milestones instead of scoped tests.

## Recommendation

1. Ship the measurement tooling and the two context cuts (this change).
2. Collect real worker records, then re-run `report` before deciding anything else on Part B.
3. Run the model-tier half of Part A with `workerModel` first, since it needs no further code.
4. Decide on the remaining long-cycle knobs only after step 3 shows a difference. If it does not,
   keep the current profile (the decision rule fixed in #695).

## Update: Opus dispatch and concurrency (same issue)

- **Opus is now dispatchable** for groups with visual/frontend work or issues that touch more than one
  module, and is the last escalation tier (`haiku` → `sonnet` → `opus`). `opusDispatch: false` turns it
  off; `workerModel` still wins. Rule and tests: `scripts/lib/worker-policy.ts`. The criteria are a
  first definition (both signals already existed in the coordinator); they have not been validated
  against outcomes, so the metrics from #696 should be used to check whether Opus groups actually pass
  ship more often, and at what cost.
- **Concurrency no longer defaults to 5.** `N_rec` is the widest wave, capped by
  `maxConcurrentWorkers` only if the user set it; headless without a number stops at a soft ceiling of
  8. The 8 is the threshold that was already used for the interactive warning, not a measured optimum.
- Not done: the OpenCode port still lists its own `modelFallback` tiers and has no Opus entry; no
  measurement of rate limits or cost at higher concurrency.

## Update: prompt audit and effort passthrough (#695)

- `scripts/prompt-audit.ts` counts emphasis markers (uppercase EN/PT words such as IMPORTANTE,
  NUNCA, MUST, NEVER), numbered steps and visible-budget phrases in `skills/` and `agents/`, outside
  code blocks. A measurement, not a verdict: boundary rules are meant to stay.
- Raw numbers (2026-12-11, 69 files): **emphasis 7, numbered steps 278, visible budget 2.** An
  earlier estimate of about 17 emphasis markers in the comment on this issue came from a loose grep
  and was wrong; the strict count is 7 (`skills/fix` 3, `agents/ship-worker` 2, `skills/design` 1,
  `design-vocabulary` 1). Emphasis is therefore not the main lever; the numbered, prescriptive
  steps (`issue-coordinator-dispatch.md` 30, `spec` 14, `fix` 10, `issue-worker` 10) are the larger
  surface to test against goal-and-criterion wording.
- `workerEffort` (optional, passthrough like `workerModel`) is available through
  `scripts/worker-policy.ts effort`; it is only sent to harnesses with an effort setting.
- Still open: Part A (needs real workers), a real worker baseline, `agent_transcript_path` on a live
  payload, validation of the Opus criteria, a proper hook-latency measurement, and the
  visible-budget test (showing the real turn budget to the worker).

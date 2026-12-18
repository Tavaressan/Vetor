# Vetor overhead and cycle length (#695)

Status: **in progress.** Part B is inventoried with measured costs and verdicts (see "Update:
measured baseline" at the end). Part A has a measured baseline for the current profile and a
written protocol, but the two-profile replay has **not been run**. No claim below about long cycles
being better is supported by data yet.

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

## Update: measured baseline, Part B inventory and Part A protocol (2026-12-15)

This section supersedes the "Still open" items above for the worker baseline, hook latency,
coordinator overhead and duplication. Raw numbers are in
[`vetor-overhead-and-cycle-length/results/workers-2026-12-15.json`](vetor-overhead-and-cycle-length/results/workers-2026-12-15.json).
Two kinds of numbers appear below:

- **Reproducible:** the per-worker rows (`workers` key of the JSON) come from
  `transcript-stats.ts`, the hook latency tables from `hook-bench.sh`, the static context from
  `deno task budget`, and the PR review counts from `gh pr view`.
- **Ad hoc:** the coordinator session table, hook calls per worker and their share of active
  time, the `safety-check` denials, the `worker-metrics.ts` undercount, the `workers.jsonl`
  figures, the duplication counts and the `general-purpose` first-turn context were computed with
  one-off queries. Their values and a one-line method each are under the `adHoc` key of the same
  JSON; the scripts above do not reproduce them. They are marked *(ad hoc)* where they appear.

### Method

- **Sources.** (1) Claude Code subagent transcripts of this repository: every finished
  `vetor:issue-worker` dispatched between 2026-12-13 and 2026-12-15 whose issue has a merged PR
  (n = 37), plus the #692 spike worker (n = 1); 65 `vetor:code-review` subagents; the four
  top-level sessions that dispatched workers. (2) `.claude/vetor/metrics/workers.jsonl` written by
  `worker-metrics.ts` (27 records, 21 issues; *ad hoc*). (3) The merged PRs and their last
  `Code Review (Vetor)` comment, via `gh pr view`. (4) `deno task budget`. (5) `hook-bench.sh`.
- **Privacy.** Only counts are published. No prompt, message, tool input or tool output text.
- **Tool-call categories** (heuristic, `category()` in `transcript-stats.ts`): `status` (any call
  that touches the status file), `verify` (`verify-status`), `refread` (reads of plugin skill or
  reference files), `skill`, `memory`, `commit`, `test`, `gates` (lint, budget, scans,
  `diff --check`), `git`, `task_read`, `task_edit`, `other_bash`. **Ceremony** = `status`,
  `verify`, `refread`, `skill`, `memory`. A **ceremony-only turn** is an assistant message whose
  tool calls are all ceremony.
- **Turns** are assistant messages in the transcript; the harness may count its own `maxTurns`
  differently. **Active minutes** cap every idle gap at 10 minutes, so a worker resumed hours later
  is not counted as working in between.
- **Limits.** One repository (Vetor itself), one harness (Claude Code), one machine, one
  maintainer. The model is chosen by `worker-policy.ts`, so model and issue size are confounded. The
  review comment format changed on 2026-12-15 (two rounds and a "Resolved before the push" list), so
  review findings are not comparable across dates. Cells with n below 5 are reported, not
  generalized.

### Part A: the current profile, measured

| Type | Model | n | Turns | Tool calls | Status + verify calls | Ceremony-only turns | Output tokens (k) | Cache read (M) | Active min | Reviewed PRs | Open findings at merge | Resolved before push |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| docs | opus | 1 | 94 | 112 | 9 | 6 | 56.4 | 10.48 | 9.8 | 0 | - | - |
| feat | opus | 3 | 45 | 50 | 13 | 9 | 56.2 | 4.80 | 12.2 | 2 | 4.5 | 5.0 |
| feat | sonnet | 28 | 20 | 27 | 6 | 4 | 12.6 | 0.92 | 2.3 | 24 | 0 | 0 |
| fix | haiku | 4 | 14 | 19.5 | 6.5 | 4 | 8.3 | 0.54 | 1.6 | 2 | 1.5 | 0 |
| fix | sonnet | 1 | 20 | 24 | 4 | 4 | 17.7 | 1.35 | 2.3 | 0 | - | - |
| spike | opus | 1 | 125 | 126 | 9 | 9 | 121.6 | 17.29 | 28.2 | 0 | - | - |
| **all** | | **38** | **20** | **27.5** | **6.5** | **4** | **13.9** | **0.98** | **2.3** | **28** | **0** | **0** |

Medians per cell. There are no `chore` or `refactor` workers in the window.

- **Pass rate at ship:** 37 of 37 PRs merged. Every last review comment reports 0 blockers; 9 PRs
  (the #742–#754 batch and #783) have no review comment.
- **Outcomes** (`workers.jsonl`, 27 records, *ad hoc*): `GREEN` 26, `BLOCKED_WAITING` 1 (#722),
  `FAILED_MAX_ITERATIONS` 0. The highest `Iteration:` reached is 2 of 5.
- **Caps:** median 20 turns against `maxTurns: 120`. 3 of 38 workers used 60 or more turns (all on
  Opus) and 1 reached 120 or more (the #692 spike, 125). The 5-iteration budget never bound.
- **Interventions** (*ad hoc*): 6 of 21 issues in `workers.jsonl` have two records, meaning the worker was
  resumed after its first stop; 5 of them are the #784–#790 batch, whose reviews ran two rounds.
  The coordinator asked the user 3 to 15 questions per session (table below).
- **Model tiers:** Opus workers used about 2× the turns, 4.5× the output tokens and 5× the cached
  input of Sonnet workers on `feat`. They also got the larger issues, so this is cost, not quality.

### Part B: overhead inventory with verdicts

#### B1. Context

Static (`deno task budget`, characters / 4, 2026-12-15 on `f41ad4a`):

| | 2026-11-09 | 2026-12-09 | Now |
|---|---:|---:|---:|
| `issue-worker` mandatory (body + `fix`) | 12993 | 13064 | 9954 |
| `fix` mandatory | 9784 | 9723 | 6705 |
| `coordinator` mandatory | 20038 | 7796 | 8460 (limit 8500) |
| `coordinator` on demand | 36193 | 47827 | 56719 |
| `ship` mandatory | 9374 | 2678 | 2752 |
| `code-review` | 1754 | 1748 | 1748 |

All values in this table are **estimated tokens** as `skill-budget.ts` reports them
(`estimateTokens` = characters / 4, not calibrated against a tokenizer). For example
`agents/issue-worker.md` is 13352 characters and `skills/fix/SKILL.md` 18259 characters, which
the tool reports as 3249 and 4417 tokens after stripping frontmatter.

Measured (first assistant turn: input + cache read + cache creation tokens as reported by the API,
so everything the model saw before acting):

| Agent | n | Median first-turn context (API tokens) | Vetor's mandatory text (estimated tokens, chars / 4) |
|---|---:|---:|---:|
| `vetor:issue-worker` | 38 | 30088 (range 29794–35652) | 9954 |
| `vetor:code-review` | 65 | 8913 | 1748 |
| `general-purpose` (no Vetor text, all tools; *ad hoc*) | 16 | 33228 | 0 |

- Vetor's own mandatory text is roughly a third (9954 / 30088 ≈ 33%) of what the worker reads
  before its first action. **Estimate:** the two columns use different units (characters / 4
  against API tokens), so the share is approximate. The remaining ~20k is attributed to the harness (system prompt,
  tool schemas, the skill listing and MCP tool definitions). **Inference, not isolated:** `code-review` has 5 tools and sees ~7k of harness text;
  the worker's allowlist adds `Edit`, `Skill` and three memory MCP tools.
- Workers almost never open on-demand references: 2 plugin reference reads in 1304 tool calls
  (heuristic categories, see Method), and
  0 memory MCP calls (this repository has no `.ai-memory.toml`). The static "on demand" columns
  overstate the worker's real load.
- **Verdict:** keep the worker text (already cut 24% since the baseline). **Measure** the allowlist
  effect before cutting it: the tool list is per-harness configuration, so any change must stay
  harness-agnostic. The `coordinator` on-demand total grew 19% since 2026-12-09 with #783–#790
  and later merges: **shrink** candidate when those references are next edited, not a separate refactor.

#### B2. Turns spent on ceremony

All 38 workers, 1304 tool calls:

| Category | Calls | Share |
|---|---:|---:|
| task_read | 370 | 28.4% |
| status | 190 | 14.6% |
| task_edit | 183 | 14.0% |
| git | 157 | 12.0% |
| test | 149 | 11.4% |
| other_bash | 99 | 7.6% |
| verify | 75 | 5.8% |
| commit | 46 | 3.5% |
| gates | 32 | 2.5% |
| refread | 2 | 0.2% |
| other | 1 | 0.1% |

- Per worker: median 4 ceremony-only turns, **20.8% of turns** (median of per-worker shares, p90
  36.4%). **Estimate:** those turns account for a median per-worker share of **22.6% of the tokens
  processed** (input, cache read, cache creation and output of those messages over the worker's
  total), because each of them re-reads the whole context. The share of cost depends on cache
  pricing and is not computed here.
- One worker (#787) ran `verify-status` 14 times; the median is 2.
- **Protects:** a terminal status the coordinator can trust (#72, #559), `Tested: <sha>` so
  `ship --prepare` does not rerun the suite, progress visibility for the coordinator.
- **Verdict: shrink, by moving work into a deterministic script.** One `vetor-checks.sh`
  subcommand that writes the status (with `Tested:` taken from `git rev-parse HEAD`) and runs the
  `verify-status` checks in the same call turns the `GREEN` path from 2–3 turns into 1. The worker
  can also skip its inaugural `RUNNING` write when the coordinator already created the file, which
  `issue-coordinator-dispatch.md` requires before every dispatch. Expected saving: 2–3 turns per
  worker (10–15%; an estimate from the medians above), to be confirmed with `transcript-stats.ts` after the change. The invariants stay:
  `verify-status` still runs and still rejects a non-terminal status.

#### B3. Hook latency

`hook-bench.sh`, 20 calls per row, x86_64 Linux desktop, Deno 2.9.8. Each range is the lowest and
highest median of **two benchmark runs** a few minutes apart while other workers were running, so
the shim-vs-binary difference rests on two runs per column:

| Call | Through the version-manager shim | Real Deno binary |
|---|---:|---:|
| Deno startup, empty script | 27–30 ms | 13–17 ms |
| `safety-check.ts`, Bash | 37–43 ms | 24–30 ms |
| `safety-check.ts`, Edit `.md` | 44–47 ms | 29–33 ms |
| `check-edit.ts`, Edit `.md` | 31–34 ms | 17–21 ms |
| `check-edit.ts`, Edit `.ts` (`deno check`) | 43–51 ms warm, ~0.5 s cold | 44–54 ms warm |

- Per worker (*ad hoc*, n = 40 transcripts at query time): median 23.5 `PreToolUse` calls
  (`Bash|Edit|Write`) and 5 `PostToolUse` calls (`Edit|Write`). **Estimate:** multiplying those
  counts by the benchmark medians gives about **1.1 s of hook time, about 0.7% of active time**
  (max 1.3%). Hook time was not measured inside the workers.
- The 40 ms first estimate in the issue holds. Most of it is Deno startup plus the shim.
- `safety-check.ts` denied 4 calls in all transcripts (*ad hoc*). This run hit one false positive: a read-only
  `grep` whose pattern contained the push command text was blocked as a push.
- **Verdict: keep.** Hook latency is not a material cost. A runtime change (#692) could move
  startup cost; that spike is out of scope here.

#### B4. Coordinator

The four sessions that dispatched workers (*ad hoc*; snapshot on 2026-12-15; session D was still
running):

| Session | Turns | Turns from `/vetor:coordinator` to first worker | Questions before first worker | Questions total | Status polls | Worker transcripts | Review transcripts | Output tokens (k) | Cache read (M) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 108 | 7 | 2 | 5 | 3 | 11 | 11 | 69 | 19.0 |
| B | 174 | 9 (no skill call, resumed) | 1 | 3 | 2 | 8 | 11 | 89 | 26.3 |
| C | 151 | 12 | 4 | 7 | 10 | 11 | 19 | 114 | 32.5 |
| D | 371 | 21 | 2 | 15 | 6 | 11 | 21 | 269 | 79.5 |

- Together the four sessions read **157 M cached tokens**, against 79.8 M for the 38 sampled
  workers (sum of `cacheReadTokens` in the JSON) and 4.1 M for all 65 reviews. The four sessions
  produced 41 worker transcripts; the three outside the sample (issues still open) are not in that
  sum. A coordinator turn re-reads 150–215 k tokens (cache read / turns per session); a sampled
  worker turn about 49 k (median per-worker cache read / median turns).
- Polling is cheap (2–10 status polls per session). Asking is not rare (3–15 questions). The cost
  is the long-lived context: those sessions also hold the conversation, ship and merges, so not all
  of it is dispatch overhead.
- **Verdict: measure, then shrink.** Split coordinator tokens by phase (planning, dispatch,
  waiting, ship and merge) before choosing a cut. Candidates: more of ship and merge in the
  existing `ship-worker` or in scripts, so the coordinator context grows less per wave.

#### B5. Duplication

- **Literal** (*ad hoc*): shared 8-word sequences (code blocks excluded) are at most 66 between
  `fix` and `ship`, 65 between `ship` and `coordinator`, 59 between `fix` and `coordinator`, under
  5 between `issue-worker` and `fix` after #700. **Estimate:** under ~100 tokens per pair. **Verdict:
  keep.**
- **Restated rules** (*ad hoc*): `BLOCKED_WAITING` is mentioned 5 times in `issue-worker.md`, 10 in `fix`
  and 4 in `issue-coordinator-dispatch.md`; the plan-mode ban 4, 2 and 1 times. Each restatement
  is short and sits at a decision point. **Verdict: keep;** revisit only together with B2.
- **Generated prompts:** a whole-outcome prompt carries the issue body twice, once in the
  ContextPacket `request` field and once under "Lead Issue". For #759 the prompt grows from 4130 to
  8613 characters. **Verdict: remove** the second copy in `scripts/lib/orchestrator/dispatch-prompt.ts`.

#### B6. Defects found in the measurement tooling

- `worker-metrics.ts` **undercounts tool calls by about 20%** (*ad hoc*, 40 finished worker
  transcripts at query time: 1068 against 1340 unique `tool_use` ids). Claude Code writes one transcript row per content block, and
  `summarizeTranscript` keeps only the last row of each message id, so parallel calls are lost.
- A resumed worker produces **two records** with cumulative transcripts; `report --by issue`
  counts both (27 records for 21 issues).
- Its ceremony heuristic counts any read under `/skills/` as ceremony. In this repository skills
  are product files, so it overstates ceremony here. `transcript-stats.ts` only counts plugin-cache
  paths.

### Part A protocol (to run)

**Sample**, stratified by type, from closed issues with a merged PR and no Node runtime work:

| Type | Issue (PR, merge commit) |
|---|---|
| fix | #759 (#763, `421a3b25a`), #752 (#755, `60b613c0b`), #547 (#549, `f833e2bd7`), #535 (#536, `76887ba8c`) |
| chore | #771 (#772, `3f5ec00d9`), #433 (#444, `bfdbc96bf`) |
| feat | #788 (#796, `6781c0783`), #790 (#795, `ba514b0f6`), #730 (#767, `6e165b216`), #712 (#738, `fedc04d63`) |
| refactor | #578 (#606, `b917f7d76`), #579 (#602, `a172ab9cc`), #575 (#601, `aab50da12`) |

13 issues × 3 arms = 39 runs. Cells have n = 2 to 4; the `chore` cell has only two eligible
issues. Report every cell and do not generalize from it. None of the 13 issue bodies has a
`## Done contract` heading or a `Request type:` line (checked 2026-12-15); the commands below still
stop if one appears later.

**Arms.** The long-cycle profile runs on Opus while the current profile mostly runs on Sonnet or
Haiku, so model tier and cycle length would be confounded with two arms. A third arm runs the
current profile on Opus: `current` vs `current-opus` isolates the model, `current-opus` vs `long`
isolates the cycle. Without the third arm, cost and quality differences cannot be attributed to the
cycle alone.

| | `current` | `current-opus` | `long` |
|---|---|---|---|
| Prompt | `dispatch-prompt.ts --role worker` | same as `current` | `--role worker --whole-outcome` (#789), issue body with `Request type: whole-outcome` and a Done contract |
| Model | `worker-policy.ts model` output | `opus` | `opus` (what `workerModel` does) |
| Budget | `fix` 5 iterations, `maxTurns: 120` | same as `current` | `Budget: 100 turns, 4 h`, no iteration count; `maxTurns: 120` still applies |
| Tests | scoped tests, then the full suite | same | unchanged: not a knob yet (known gap) |
| Asking | `BLOCKED_WAITING` only | same | `Decisions:` with `QUESTION:` lines, continuing on the safest assumption |

The invariants are the same in all arms: terminal status, `Tested: <sha>` before `GREEN`, push and
PR gated by the hook, serialized merge.

**Prerequisites.** Use a dedicated clone of the repository (`$ROOT`), never the main checkout, so
replays do not touch real branches or issues. `.claude/` is ignored by git, so a fresh clone has no
`.claude/vetor/module-test-map.md`: run `/vetor:install` in the clone, or copy the map from an
installed checkout, before `dispatch-prompt.ts`. `$VETOR` is a checkout of the Vetor version under
test (current `master`); its scripts generate the prompts, because the old bases predate
`--whole-outcome`. `$N` and `$MERGE` come from the sample table.

```bash
cd "$ROOT"
git branch "replay/base-$N" "$MERGE^1"
mkdir -p replay
gh issue view "$N" --json number,title,body | jq '[.]' > "replay/$N.current.json"
cp "replay/$N.current.json" "replay/$N.current-opus.json"
# Stop if the issue already carries a contract: edit it by hand instead of appending a second one.
jq -e '.[0].body | test("(?m)^(## Done contract|Request type:)")' "replay/$N.current.json" \
  && { echo "issue #$N already has a Done contract or Request type line"; exit 1; }
jq --arg n "$N" '[.[0] | .body = "Request type: whole-outcome\n\n" + .body +
  "\n\n## Done contract\nGoal: the acceptance criteria of issue #" + $n +
  " hold and the full suite passes\nEvidence: deno task test output ; the commands named in the" +
  " acceptance criteria\nBudget: 100 turns, 4 h\n"]' "replay/$N.current.json" > "replay/$N.long.json"

for P in current current-opus long; do
  extra=""; [ "$P" = long ] && extra="--whole-outcome"
  deno run -A "$VETOR/scripts/dispatch-prompt.ts" --role worker $extra --issue "$N" \
    --issue-json "replay/$N.$P.json" --branch "replay/$N-$P" --base "replay/base-$N" \
    --status-file "$ROOT/.claude/vetor/status/replay-$N-$P.md" \
    --module-test-map "$ROOT/.claude/vetor/module-test-map.md" > "replay/$N.$P.prompt.md"
done
deno run -A "$VETOR/scripts/worker-policy.ts" model '{"group":[{"type":"<type>","modules":1,"visual":false}]}'
```

The harness creates the worker's worktree from the clone's `HEAD`, so before each dispatch run
`git checkout --detach "replay/base-$N"`, and dispatch one run at a time per base, from a
coordinator session started in `$ROOT`:

```javascript
Agent({
  description: "Replay #<N> (<current|current-opus|long>)",
  prompt: "<contents of replay/<N>.<P>.prompt.md>",
  subagent_type: "vetor:issue-worker",
  model: "<current: the worker-policy model | current-opus, long: opus>",
  isolation: "worktree",
  run_in_background: true
})
```

The whole-outcome check of `dispatch-prompt.ts` exits 1 when the Done contract is incomplete; fix
the body, do not dispatch the run without it.

**Where the transcripts land.** Claude Code writes a subagent transcript under the projects
directory of the session that dispatched it: in the Claude Code config directory,
`projects/<$ROOT with every / replaced by ->/<session id>/subagents/agent-<id>.jsonl`, next to an
`agent-<id>.meta.json` whose `description` carries the issue and the arm. Other harnesses keep
transcripts elsewhere; record the path per run.

**After each run** (replays cannot be pushed, so "pass at ship" is measured locally):

1. `bash scripts/vetor-checks.sh verify-status` from the worktree: terminal status.
2. Oracle tests: `git diff "$MERGE^1" "$MERGE" -- 'scripts/tests/**' | git apply`, then
   `deno task test`. A run passes only if the original PR's tests pass on its result.
3. Local `vetor:code-review` on `git diff "replay/base-$N"...HEAD`: count blockers and
   high-confidence warnings.
4. `deno run -A "$VETOR/scripts/worker-metrics.ts" record --branch "replay/$N-$P" --profile "$P"
   --transcript <that agent-<id>.jsonl>`. Until B6 is fixed, also run
   `deno run --allow-read "$VETOR/docs/investigations/vetor-overhead-and-cycle-length/transcript-stats.ts" <that projects directory>`;
   its `arm` field reads the arm from the description. Count `BLOCKED_WAITING` and `QUESTION:`
   lines as interventions.

**Decision rule** (from the issue, unchanged, applies to Part A only): adopt the long-cycle profile for a type only if it
matches or improves the pass rate and review findings with no more interventions, at a cost the
maintainer accepts. If the data shows no difference, keep the current profile.

### Go/no-go, split into reviewable PRs

The Part B rows (1–3 and 5–8) rest on the B measurements above and on the issue's rule for overhead
cuts (material measured cost, protected failure still covered by a test or deterministic check).
They do not use the Part A rule (adopt if equal or better at ship), which governs rows 4 and 9 only.

| # | Change | Verdict | Why |
|---|---|---|---|
| 1 | Fix `worker-metrics.ts`: count tool calls by unique id, dedupe resumed records | **Go**, first | Part A depends on correct counts (B6) |
| 2 | One script call to write the status and run `verify-status`; skip the inaugural write when the coordinator already created the file | **Go** | Median 20.8% of worker turns are ceremony-only (B2); invariants stay covered by `verify-status` and its tests |
| 3 | Drop the duplicated issue body in whole-outcome prompts | **Go** | Measured duplication, small change (B5) |
| 4 | Run Part A with the protocol above | **Go**, after PR 1 | Baseline exists; the replay is the missing evidence |
| 5 | Worker tool allowlist trim | **No-go until measured** | Harness share is inferred, not isolated (B1) |
| 6 | Coordinator context reduction | **No-go until measured** by phase | Largest token cost, but its composition is unknown (B4) |
| 7 | Hook changes | **No-go** | About 0.7% of active time, an estimate (B3) |
| 8 | Literal duplication cleanup | **No-go** | Under ~100 tokens per pair (B5) |
| 9 | Full-suite-at-milestones and other long-cycle knobs | **No-go until Part A** shows a difference | Decision rule |

## Recommendation (2026-12-15)

Ship PR 1, then run Part A (PR 4) with the protocol above; ship PRs 2 and 3 in parallel because
they do not change the profile under test. Treat the coordinator context (B4) as the next thing to
measure: it is the largest cost found (157 M cached tokens against 79.8 M for the 38 sampled
workers, *ad hoc*, and the sessions include non-dispatch work), while hooks and duplication are not
material by the estimates above.

## Update: worker read waste (#812, 2026-12-18)

Measured on 2026-12-18 with `transcript-stats.ts` (finished `vetor:issue-worker` transcripts;
tokens ≈ characters / 4 of the tool result text; "unchanged" only tracks `Edit`/`Write`/`MultiEdit`
between two reads, so the re-read figures are an upper bound; image reads count as 0 tokens):

| Repo | Workers | All tool results | `Read` results | Full / ranged reads | Re-reads of an unchanged file |
| --- | ---: | ---: | ---: | ---: | ---: |
| Vetor | 43 | ~690k | ~193k | 68 / 44 | 7 calls, ~3k (0.4%) |
| sakura-grove | 18 | ~805k | ~86k | 342 / 9 | 78 calls, ~2.5k (0.3%) |

**Correction.** Issue #812 first reported ~76k (9.5%) and ~42k (5.9%) of unchanged re-reads. That
ad hoc count was wrong: transcripts repeat lines, so the same tool result appears more than once
(122 repeats in the Vetor workers), and each repeat was counted as a re-read. `transcript-stats.ts`
keys reads by tool use id and is not affected. In sakura-grove, 76 of the 78 re-reads are
screenshots regenerated by Bash, which the count cannot see as changed.

Findings:

- Re-reads of unchanged files are not a material cost (at most 0.4% of tool results). The
  "do not re-read" bullet was removed from the reading rule.
- Full reads are a real share: `Read` results are ~28% of tool results in Vetor workers, and full
  reads outnumber ranged ones. One sakura-grove worker (2026-12-10) ran a bulk `cat` of several
  files; the two outputs went over the limit and were each read in full from the saved
  `tool-results/*.txt` (~41k tokens of `Read`, about 5% of that repo's worker tool results).

Change: a harness-agnostic reading rule in `skills/fix/SKILL.md` (locate first and read the line
range of files over ~200 lines; no bulk `cat`, and search saved oversized outputs instead of
reading them whole). `transcript-stats.ts` reports per worker `readResultTokens`, `fullReads`,
`rangedReads`, `unchangedRereads`, `unchangedRereadTokens` and `savedOutputReads`; rerun it on
workers that ran with the rule (after a plugin release) to compare full/ranged reads and saved
output reads with the table above.

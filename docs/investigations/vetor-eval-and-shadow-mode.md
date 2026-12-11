# Vetor eval harness and shadow mode (#702)

Status: **first slice delivered (offline core). Nothing here has been run against live workers, so
no claim about profiles being better or worse is supported yet.**

## What exists

| Piece | Where | Needs a model? |
|---|---|---|
| Case format (frozen `baseSha`, rationale, expected criteria, held-out flag) and validation | `scripts/lib/eval.ts` | no |
| Stable held-out assignment (FNV-1a of the case id, 20% by default) | `isHeldOut` | no |
| Deterministic graders: terminal status, tests, scope respected, forbidden paths, diff size, review blockers | `gradeCase` | no |
| Error-cost-weighted score (high-cost miss = 3, low-cost = 1) | `score` | no |
| Run comparison: regressions, improvements, unmatched cases, held-out gap | `compareRuns` | no |
| Graduation evidence by issue type (Wilson lower bound, minimum n) and rollback trigger | `graduationEvidence`, `shouldRollBack` | no |
| Failure clustering from `workers.jsonl` | `clusterFailures` | no |
| Outcome labels from git history (reverted, fixed-forward) | `labelOutcomes` | no |
| CLI | `scripts/eval.ts` (`mine`, `observe`, `grade`, `compare`, `cluster`, `graduation`) | no |

Running a candidate profile on a case (a worker in a fresh worktree) is **not built**: it needs live
workers and costs real tokens. The CLI grades the observation such a run produces
(`eval.ts observe --base <sha>` measures a worktree).

## Raw numbers (this repository, 2026-12-11)

`eval.ts mine --limit 400` over the 400 most recent non-merge commits yields 269 candidate cases
(typed `feat`/`fix`/`chore`/`refactor`/`test`/`spike`, with a parent commit). Zero were reverted.
The "fixed-forward" label (a later `fix` commit touching the same files) depends heavily on the window:

| Window | fixed-forward | stable |
|---:|---:|---:|
| 1 day | 65 | 204 |
| 3 days | 89 | 180 |
| 14 days | 147 | 122 |

**Reading:** in a repository built mostly by successive fixes of recent features, "touched the same
files soon after" is normal development, not evidence that the first change was wrong. The label is a
weak signal and `mine` says so in each case's rationale. Using it as ground truth would mislabel
about half of the history. Open question 1 of the spike (which closed issues qualify) is therefore
not answered: a usable label probably needs an explicit link from the later fix to the earlier
change, or a human pass over a small sample.

## Decision criteria status (fixed in the issue)

- *Replay reproducible, acceptable cost, distinguishes a worse profile:* **not tested**, no replay exists.
- *Shadow mode without writes outside worktree and PR:* **not built.**
- *Relax a review gate only with evidence and a rollback trigger:* the arithmetic exists
  (`graduationEvidence` needs n ≥ 20 per type and a Wilson lower bound ≥ 0.9; `shouldRollBack` fires
  when the last 10 results fall below 80%), but **no gate was relaxed** and there is no evidence yet.

## Next

1. Hand-label a small sample of the 269 candidates and measure how often `mine` labels agree.
2. Build the replay runner (fresh worktree per case, normal coordinator path, `worker-metrics.ts` as
   the result channel) and measure cost per case on 3-5 cases.
3. Only then compare profiles and revisit graduation.

# Vetor eval harness and shadow mode (#702)

Status: **offline core plus a replay runner delivered; a first replay of 3 cases was run (below).
The sample is far too small to say anything about profiles.**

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

`scripts/eval-replay.ts` runs one headless agent on one case in a throwaway worktree (frozen
`baseSha`, the text of the issue closed by the case's PR, a budget cap), then copies in the test
files of the original fix as hidden tests and runs only those. It never commits, pushes or opens a PR
and **spends real tokens**. `eval.ts observe --base <sha>` measures any worktree the same way.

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

## Label check (outcome labels from git history)

Strict labeling is now the default in `mine`: a later `fix` only counts as fixing forward when its
message names the original change (`#<pr>` or the short sha), and release/version bumps are excluded
from the cases. `--loose` restores file overlap alone.

| | candidates | fixed-forward | stable |
|---|---:|---:|---:|
| `--loose`, 14 days | 243 | 139 | 104 |
| strict (default), 14 days | 243 | 10 | 233 |

Spot check by one reviewer (Claude, reading commit subjects and the later fix, **not** an
independent human label): of 16 randomly drawn loose "fixed-forward" cases, about 4 to 6 looked like
a real defect in the original change (precision around 25-40%). Of the 10 strict ones, about 6 to 7
looked like real follow-ups. The strict label has low recall (it misses fixes that never cite the
original) but is much more precise. The "stable" side was not checked.

## First replay (3 cases, raw data in `docs/investigations/data/eval-replay-2026-12-11.json`)

Cases: small bug fixes with an issue, a hidden test in the original fix, and a runnable suite at the
base commit. Profile: `claude -p` with `acceptEdits`, an issue-text prompt and no Vetor skills, so
this measures a model on the issue text, **not** Vetor's worker profile.

| Profile | cases passing hidden tests | cost per case | turns | wall time |
|---|---:|---:|---:|---:|
| sonnet, run 1 | 2 of 3 | $0.21-0.31 | 11-17 | 26-38 s |
| sonnet, run 2 | 2 of 3 | $0.18-0.34 | 11-25 | 24-55 s |
| haiku, cap $0.15 | 2 of 3 | $0.01-0.02 | 8-18 | 19-50 s |

Total spend for the 9 runs: about $1.6 ($1.8 with the discarded first test run).

- **Reproducibility:** pass/fail was identical across the two sonnet runs on every case; diff size
  varied (for one case 69 vs 27 changed lines). Within a tolerance on pass/fail, yes; on diff size, no.
- **Distinguishing a worse profile: not met.** The deliberately weaker haiku run produced the same
  2 of 3. With n = 3 and small bugs, the set cannot separate the profiles; it needs more and harder
  cases before this test means anything.
- **The failing case** (`cd7fe3e60bc6`, shell line continuation in a push command) failed the same
  hidden test in all three profiles. The issue text does not state that edge, so the expected result
  may be underspecified rather than the agent wrong, which is what the spike's hillclimb notes warn about.
- **Cost per case** is low at this size (about $0.2-0.3 sonnet), so a 20-case run is on the order of
  $5, and a profile comparison about twice that.
- **Known limits:** hidden tests can depend on names the issue never mentions; the issue text is
  read as it is today (later edits are not recoverable); the three cases come from the same repo and period.

## Decision criteria status (fixed in the issue)

- *Replay reproducible, acceptable cost, distinguishes a worse profile:* reproducible on pass/fail and
  cheap (above); **distinguishing a worse profile is not met** at n = 3.
- *Shadow mode without writes outside worktree and PR:* **not built.**
- *Relax a review gate only with evidence and a rollback trigger:* the arithmetic exists
  (`graduationEvidence` needs n ≥ 20 per type and a Wilson lower bound ≥ 0.9; `shouldRollBack` fires
  when the last 10 results fall below 80%), but **no gate was relaxed** and there is no evidence yet.

## Next

1. Grow the set to 15-20 cases, favoring harder ones, with a human label pass on a small sample.
2. Run the Vetor `fix` profile against the bare-prompt profile on the same cases.
3. Shadow mode and graduation only after that.

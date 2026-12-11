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

## Second replay: 12 harder fix cases (`docs/investigations/data/eval-replay-batch2-2026-12-11.json`)

Same profile as above (bare issue prompt, no Vetor skills), sonnet (cap $1.50) and haiku (cap $0.30)
on 12 more bug-fix cases of 46-294 changed lines in the original fix. Spend: about $3.35.

Combined with the first 3 cases, 15 cases; one (`9d818d2f907f`) is **unfair** (its hidden test
imports `scripts/lib/mcp.ts`, a module the issue never names) and is excluded, leaving 14.

| | sonnet | haiku |
|---|---:|---:|
| passes hidden tests | 7 of 14 | 5 of 14 |
| cost per case | $0.17-0.39 | $0.01-0.04 |

Per case: both pass 5, sonnet only 2, haiku only 0, neither 7. Exact McNemar test on the 2-vs-0
split: p = 0.5.

- **Distinguishing a worse profile: still not met.** The direction is the expected one (sonnet ahead),
  but 2 discordant cases out of 14 cannot support a claim. The two sonnet-only cases (`12bd0acc5b4e`,
  `b1a690f94c05`) are cases where haiku's own edit broke type checking in the repo.
- **Half of the set fails for both profiles (7 of 14).** Reading the failures, at least four hidden
  tests check an edge the issue does not state (for example a shell line-continuation case added in
  a review follow-up of the same PR). This is the underspecified-expectation problem the spike
  warns about: such cases cannot discriminate profiles and should be dropped or have their criteria
  made explicit before any comparison is trusted.
- **New guard:** `classifyHiddenTestFailure` reports a hidden test that fails on a missing module or
  symbol as `unfair` (`testsPassed: null`) instead of a miss. It only catches that one pattern.
- **Cost:** about $0.25 per case for sonnet, so a 20-case run is about $5 per profile.

## Label review and cleaned set (`docs/investigations/data/eval-set-v1.json`)

The 7 cases that failed under both profiles were reviewed (the maintainer agreed with the first read;
reading the full issues then changed two verdicts). Result:

| Case | Verdict | Why |
|---|---|---|
| `cd7fe3e60bc6`, `0f1446d17f5b` | dropped | the hidden check is a line-continuation edge added in review of the same PR |
| `022e29550f13` | **runner defect, not unfair** | the PR closes #322 and #324 and the runner fed only #322; with both issues, both profiles pass |
| `7ea4635fb29d` | dropped for scope | PR closes #488 and #490, 18 added tests; with both issues fed, 6 hidden tests still fail for both and check behavior neither issue states |
| `7579acec70c7`, `853deb89b1ac` | explicit criteria added | the expectation was implicit; criteria are derived from the hidden tests and appended to the prompt |
| `8b5de100ce6b` | dropped | the hidden test asserts exact stderr wording the issue never specifies; the agent's behavior (exit codes) was right |
| `9d818d2f907f` | dropped (earlier) | imports a module the issue never names |

Two lessons for any future case: feed every issue the PR closes, and reject hidden tests that assert
message wording.

Rerun on the 5 touched cases (`eval-replay-batch3-2026-12-11.json`, about $1.5) and the cleaned set
of 10 cases:

| | sonnet | haiku |
|---|---:|---:|
| passes hidden tests | 10 of 10 | 7 of 10 |

Per case: both pass 7, sonnet only 3 (`12bd0acc5b4e`, `b1a690f94c05`, `7579acec70c7`), haiku only 0.
Exact McNemar on 3-vs-0: p = 0.25.

- **Distinguishing a worse profile: closer, still not demonstrated.** The direction is the expected
  one and the three discordant cases are real (haiku's edits broke type checks or missed the
  second-layer rule), but n = 10 cannot carry a significance claim.
- **Forking-paths warning.** The set was cleaned after looking at the results. Cleaning for unfair
  expectations is legitimate, but it makes this comparison exploratory; confirm on cases not used here.
- **Ceiling.** Sonnet passes 10 of 10, so this set cannot reveal a stronger profile being better.
  Harder cases are needed for that.

## Fresh cases (`eval-set-v2.json`, `eval-replay-batch4-2026-12-11.json`)

`eval.ts select` now applies fairness guards before any agent runs: every closing issue present,
hidden `_test.ts` files, relative imports and imported symbols that exist at the base commit, and no
message-wording assertions. Over 900 commits (246 candidates, none used in v1):

| Stage | Cases |
|---|---:|
| mined candidates | 246 |
| pass the static guards | 8 |
| pass a manual read of the hidden tests | 6 |
| usable after the replay (runtime guard and results) | 3 |

Replay of the 6 (sonnet and haiku, about $1.9): three pass in both (`21316ce49f1c`, `2f7cc952ead4`,
`68f94f7c4a7b`); two are flagged unfair at run time (`5c5b1f96170f`, `97432bc00341`: the tests import
names the issue does not state, which the static guard missed); `48aa528ecb05` fails in both because
its issue lists fix options "to be decided" and the tests use a CLI interface the issue never specifies.

- **The sonnet-vs-haiku gap did not replicate.** On the 3 fresh usable cases both profiles pass, so no
  new discordant case. The cleaned v1 gap (3 of 10) stays unconfirmed: v1 plus v2 is sonnet 13 of 13,
  haiku 10 of 13, still 3-vs-0, p = 0.25.
- **Supply is the bottleneck.** About 1% of this repository's commits yield a fair, runnable case
  (3 of 246). Growing the set to a size that can carry a significance claim from this history alone is
  unrealistic; cases would need another source (synthetic mutations of working code with a stated
  behavior, or other repositories).
- **Guard limits:** static checks missed message-substring assertions written as `result.includes(...)`
  and symbols whose path resolution differs; a manual read and the runtime guard caught them.

## Decision criteria status (fixed in the issue)

- *Replay reproducible, acceptable cost, distinguishes a worse profile:* reproducible on pass/fail and
  cheap; **distinguishing a worse profile is not met** (14 usable cases, 2 discordant, p = 0.5); after cleaning, 3 discordant of 10, p = 0.25, still below the bar.
- *Shadow mode without writes outside worktree and PR:* **not built.**
- *Relax a review gate only with evidence and a rollback trigger:* the arithmetic exists
  (`graduationEvidence` needs n ≥ 20 per type and a Wilson lower bound ≥ 0.9; `shouldRollBack` fires
  when the last 10 results fall below 80%), but **no gate was relaxed** and there is no evidence yet.

## Next

1. Decide the case source: synthetic mutations with a stated behavior, or other repositories. History
   mining alone yields about 1% usable cases.
2. Run the Vetor `fix` profile against the bare prompt on the set (needs a way to run the plugin's
   worker headless outside the user's session; not built).
3. Shadow mode and graduation only after that.

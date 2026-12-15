# Coordinator — goal judge before GREEN

> Read on demand from `done-contract.md`, only for a group whose issue has a `## Done contract`
> with a `Goal:`. Spec: `docs/specs/verifiable-done-contract.md` (RF-08, issue #790). Pure helpers:
> `scripts/lib/goal-judge.ts`.

1. **Input.** After the worker writes `GREEN` with its `Evidence:` block, build the prompt with
   `buildJudgeInput(contract, evidenceLines)`: the contract and the `Evidence:` lines only, never the
   worker's conversation or reasoning. Lines are sanitized, the evidence is capped at 60 lines and
   both blocks are wrapped in delimiters and marked as untrusted data.
2. **Executor.** `pickJudgeExecutor(workerExecutor, authorized)` takes the first executor from the
   assisted routing result (`docs/specs/assisted-execution-routing.md`, `group-routing.ts`: primary
   then fallbacks, already filtered by authorization and data sensitivity) that differs from the
   worker's (ids compared case-insensitively). The pool is only the group's already policy-filtered
   recommendation (primary plus fallbacks), minus the worker's executor. Routing off, or
   `recommended`/`executor` null, means the judge is unavailable. `null` means no judge: report
   "goal judge skipped: no other authorized runtime" and continue; never report the goal as met.
3. **Run.** Send the prompt through the delegation runtime procedure
   (`skills/shared/references/delegate-to-runtime.md`). A timeout, non-zero exit or empty output is
   `{ kind: "error" }`; `parseVerdict` turns any unparseable output into an error as well. Both are
   treated as unavailable, never as met.
4. **Next step.** `decideNext(rejections, verdict)`:
   - `green`: proceed to delivery.
   - `return_to_worker`: send the reason back to the worker for another round.
   - `blocked_waiting`: the 3rd rejection; write `BLOCKED_WAITING` with the last verdict.
   - `skipped`: proceed, and say in the Coordinator Report that the judge did not run, the reason
     and any earlier rejections in this run.

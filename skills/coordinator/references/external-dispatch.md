# Coordinator — dispatch para runtime externo ou orquestrador

> Lida sob demanda pelo `SKILL.md` do `coordinator` (só quando um grupo é delegado a um runtime externo ou ao Alethe). Paths relativos
> (`../shared/references/...`) e `$SKILL_DIR` aqui resolvem a partir do diretório da skill
> `coordinator`, não deste arquivo.

Caso o coordinator delegue o desenvolvimento de um grupo a um runtime externo de IA (Gemini/OpenCode/Codex) ou a um orquestrador MCP (Alethe — ver `delegate-alethe.md` e `scripts/lib/orchestrator/`), aplique o **contrato mínimo de delegação e orquestração**:
1. **Worktree próprio**: provisione um worktree isolado exclusivo para o runtime ou worker externo via `worktree-create` (nunca opere no root nem em worktree de outro worker).
2. **Diff tratado como rascunho**: o código gerado pelo runtime externo é rascunho não confiável; nunca faça commit cegamente sem inspeção prévia e varredura de rascunhos (`delegate-alethe.md` §6.3, regra 8).
3. **Validação soberana no host via `module-test-map`**: execute a suíte de testes mapeada para os módulos tocados no host antes de qualquer commit; descarte o rascunho em caso de falha.
4. **Status file mantido pelo coordinator**: o coordinator é responsável por gerenciar e atualizar o status file (`.claude/vetor/status/<branch>.md`) a cada iteração (`RUNNING`, `Iteration: N/5`, `GREEN`, etc.).
5. **Polling seguro e liberação obrigatória**: com o orquestrador MCP (Alethe), chame `alethe_check` com `timeoutMs <= 50000` e `alethe_release` antes de qualquer remoção do worktree (`safe-remove-worktree`); fontes e datas em `delegate-alethe.md` §6.3.

Consulte `../shared/references/issue-coordinator-dispatch.md` para o fluxo detalhado desse contrato.

## Draft inspection and host validation (RF-07, RF-08)

For a group approved for an external runtime in assisted routing:

1. **Worktree and prompt:** one worktree per group from `origin/<default>`. The prompt carries the
   issue text, the module test commands and the prohibitions: no git writes, no `gh`, no
   status-file edit. The coordinator writes the status file with `Executor: <id>` and the attempt
   number in `Last action`; groups on different executors run in parallel within the ceiling `N`.
2. **Snapshot the root** before starting the runtime, from the group's worktree:
   `bash "$SKILL_DIR/../../scripts/vetor-checks.sh" draft-inspect snapshot-root "$REPO_ROOT" > <before-file>`.
3. **Inspect the draft** when the runtime exits, from the group's worktree:
   `bash "$SKILL_DIR/../../scripts/vetor-checks.sh" draft-inspect origin/<default> "$REPO_ROOT" <before-file>`.
   - Exit 0: no rejection. Files whose token sequence equals the base (a pure reflow) outside the
     `deno.json` formatter scope were backed up under `<git-dir>/vetor-draft-backup/<timestamp>/`
     and restored to the base (printed as `REFLOW removed`). YAML, Python, shell, Makefile and
     tab-indented files, Markdown with changed code fences or trailing double spaces, and mixed
     files are never touched.
   - Exit 1: reject the draft (`draft-scan` findings, or files written outside the worktree, which
     are never committed). The snapshot hashes the root's tracked diff and untracked files, so a
     second edit to an already-dirty file is caught; ignored files and writes outside the
     repository are not detected (best effort). Follow "Runtime fallback and session
     unavailability" below.
   - Exit 2: inspection failed (unsupported or unreadable `deno.json` formatter scope, failed
     `draft-scan`); never treat it as clean. For the fallback it counts as `draft-rejected`.
4. **Host tests:** run the full suite of each touched module from the `module-test-map`; commit and
   record `Tested: <sha>` only when they pass.
5. **Commit** with the trailer `Drafted-By: <executor>`.

## Runtime fallback and session unavailability (RF-09, RF-10)

This section applies to groups routed by assisted routing (`references/assisted-routing.md`).
`nextExecutor()` in `scripts/lib/execution/fallback.ts` picks the executor for every dispatch of a
group, the first one included (`action: "retry"` names the executor to run; with no failed attempt
it is the primary). Its inputs:

- `approved`: `[recommendation.executor, ...recommendation.recommended.fallbacks]` from
  `group-routing.ts`, or the list the user approved in an RF-05 override. Never retry outside it.
- `maxRetryAttempts`: `execution.maxRetryAttempts`.
- `attempts`: this group's failed dispatches, in order, each with one reason: `executor-not-found`,
  `quota`, `rate-limit`, `non-zero-exit`, `timeout`, `empty-output`, `draft-rejected` (draft-inspect
  exit 1 or 2) or `host-tests-failed`.
- `unavailable`: one set for the whole session. After each failure, update it with
  `unavailableFromAttempts(attempts, unavailable)`; quota and rate-limit failures make the executor
  unavailable for every later group. Groups read it when they start or retry; a group already
  running is not interrupted.

Rules:

- Each retry runs in a fresh worktree from the same base (`origin/<default>`). Keep the failed draft
  only as a report: never commit it or reuse its worktree.
- Record each attempt in the status file's `Last action` (executor, reason, attempt number) and in
  the final report. Skipped executors are reported with `availability` as the reason.
- On `default-worker`, run the group on the default worker and report every attempt and reason.

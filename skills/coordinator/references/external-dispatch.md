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
     repository are not detected (best effort). Follow the retry rules of RF-09.
   - Exit 2: inspection failed (unsupported or unreadable `deno.json` formatter scope, failed
     `draft-scan`); never treat it as clean.
4. **Host tests:** run the full suite of each touched module from the `module-test-map`; commit and
   record `Tested: <sha>` only when they pass.
5. **Commit** with the trailer `Drafted-By: <executor>`.

## Runtime fallback and session unavailability (RF-09, RF-10)

When an external executor fails for a group (executor not found, quota, rate limit, non-zero exit, timeout, empty output, draft rejected by inspection, or host tests failing), pick the next executor with `nextExecutor()` from `scripts/lib/execution/fallback.ts` using the approved list (primary then fallbacks), `execution.maxRetryAttempts`, the attempts so far, and the session's unavailable executors.

- Use the returned executor only if it is in the approved list; never retry outside that list.
- Each retry runs in a fresh worktree from the same base (`origin/<default>`). Keep the failed draft only as a report (do not commit it, do not reuse its worktree).
- Record every attempt (executor, failure reason, attempt number) in the group status file and in the final report.
- When the decision is `default-worker`, run the group on the default worker and report every attempt and reason.
- After a quota or rate-limit failure, mark the executor unavailable for the rest of the session (`unavailableFromAttempts()`). Later groups skip it and record `availability` as the reason.

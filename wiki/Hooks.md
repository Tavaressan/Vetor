# Hooks

Hooks disparam **dentro dos subagentes** (o payload traz `agent_id`/`agent_type`), então são o único
mecanismo que aplica uma política de fato — instrução em prompt o agente pode ignorar.

**⚠️ Cobertura por plataforma:** A tabela abaixo lista os hooks do **Claude Code**. A cobertura no Antigravity é reduzida e no Codex é estruturalmente equivalente mas não validada em produção (ver [Antigravity](Compatibilidade-Antigravity.md) e [OpenAI Codex](Compatibilidade-Codex.md)).

| Evento | Matcher | Script | O que faz |
|--------|---------|--------|-----------|
| `PreToolUse` | `Bash\|Edit\|Write` | `safety-check.ts` / `safety-check-antigravity.ts` | Barra push para branch protegida; barra push/PR de worker não-GREEN; restringe escrita fora do worktree ao `issue-worker` (exceto status file e caminhos fora do repositório); em `Edit`/`Write`, correlaciona `agent_id` com o worktree resolvido para detectar cwd contaminado entre workers em paralelo (issue #63) |
| `PostToolUse` | `Edit\|Write` | `check-edit.ts` | Em projetos Deno, roda `deno check` no arquivo editado e injeta o erro no contexto do agente; em Node/TypeScript o `tsc` é opt-in (`hooks.typecheckOnEdit`, ver [Configuração](Configuracao.md)) |
| `SubagentStop` | `vetor:issue-worker` | `check-status.ts` | Impede o worker de encerrar sem status file em estado terminal; ao permitir o término, grava as métricas do worker (ver abaixo) |
| `SessionStart` | — | `session-check.ts` | Avisa se o projeto ainda não rodou `/vetor:install` |
| `WorktreeCreate` | — | `prepare-worktree.ts` | Cria o worktree e prepara as dependências |

As regras de Bash do `PreToolUse` (git destrutivo, push para branch protegida, push/PR de worker não-GREEN) vivem em `scripts/lib/safety-policy.ts` e são as mesmas nos dois hooks. O `safety-check.ts` (Claude Code) as traduz para exit 2 com a mensagem em `stderr`; o `safety-check-antigravity.ts` (matcher `run_command`, `hooks.json` da raiz, executado com `deno run -A`) as traduz para JSON `allow`/`deny` no `stdout` com exit 0, libera em caso de JSON inválido ou erro interno e não aplica o guard de escrita.

Texto que só **cita** um git destrutivo não é bloqueado (issue #563): argumentos entre aspas de `echo`, `printf`, `cat`, `tee` e `grep`, a mensagem de `git commit -m`/`--message`, o `--body`/`--title` do `gh` e o corpo de heredoc enviado a esses comandos são mascarados antes da análise. A máscara não vale para o que o shell executa: aspas com `$(...)` ou crase (dentro de aspas duplas, a crase é substituição de comando), conteúdo começando com `!` (alias do git) e qualquer comando em que, depois da máscara, ainda haja `sh`/`bash`, `eval`, `source`, `.` ou `xargs`. Nesses casos a análise usa o texto original (fail-closed).

O relaxamento da #374 (confinar escrita apenas quando `agent_type` identifica `issue-worker`) vale somente no Claude Code. Codex (`PreToolUse`) e Cursor não incluem `agent_type` nesse payload e usam `--strict-worktree-writes`; OpenCode `tool.execute.before` também não inclui `agent` e aplica o guard estrito por cwd.

> ⚠️ O hook `Stop` (`stop-recovery.ts`) foi **aposentado** (issue #141) e o código foi removido do
> repositório (continua no histórico do git). Ele comparava o transcript da
> sessão com o estado dos arquivos em disco e bloqueava o encerramento ao divergir. Não foi
> retirado por bug aberto — as correções das issues #136/#137 já haviam eliminado o falso
> positivo conhecido — mas por custo/benefício: a comparação transcript-versus-disco é frágil por
> natureza (qualquer formatador, linter ou hook de terceiro que toque o arquivo depois do `Write`
> produz divergência) e exigiu cinco remendos sucessivos (#87, #127, #128, #136, #137), cada um
> estreitando o alcance sem tornar o sinal confiável, para um alerta cujo modo de falha era
> bloquear a sessão.

O `check-edit.ts` existe para poupar iterações do fix-loop: sem ele, um erro de tipo ou import quebrado
só apareceria ao **rodar o teste**, e cada descoberta dessas queima uma das 5 iterações do worker.
Com ele, o erro volta junto com o resultado do próprio `Edit`. Só age em `.ts`/`.tsx`, tem timeout de
20s e **fica em silêncio quando não há erro**.

Em projetos Node/TypeScript o `tsc --noEmit` (projeto inteiro, 2,5 s a 14,4 s por edição na spike
#394) **não roda por padrão**: o typecheck vira etapa do `/vetor:fix`, antes dos testes. Quem quiser o
diagnóstico a cada edição liga `hooks.typecheckOnEdit` em `.claude/vetor/config.json` (ou
`VETOR_TYPECHECK_ON_EDIT=true`), e o hook passa a usar `--incremental` com `--tsBuildInfoFile` em
`.claude/vetor/cache/`. O caminho Deno não mudou.

## Worker metrics

Part of the baseline for the cycle-length and overhead spike ([#695](https://github.com/Tavaressan/Vetor/issues/695)).
When `check-status.ts` lets a worker stop in a terminal state, it appends one JSON line to
`<repo-root>/.claude/vetor/metrics/workers.jsonl` (gitignored; `/vetor:install` adds the entry).

A record holds numbers and identifiers only, never prompt, issue or tool-output text: branch, issue
number, final status, iteration and budget, and, when a transcript is available, turns, tool calls,
a heuristic count of ceremony tool calls (status writes, `verify-status`, skill/reference reads,
memory MCP), token usage, model and duration. Writing the record is best effort and never changes
the stop decision.

The hook reads the transcript from `agent_transcript_path` in the `SubagentStop` payload. Without
it (older Claude Code, or a harness that does not provide one) the record keeps the status fields
and leaves the transcript fields `null`. Any harness can call the CLI directly:

```bash
deno run -A scripts/worker-metrics.ts record --branch <b> --transcript <jsonl> --harness <name>
deno run -A scripts/worker-metrics.ts report --by status   # or model, issue, agentType, harness, profile
```

`report` prints medians and always shows `n`; do not read conclusions into small groups. A worker
that is resumed and stops again produces one record per stop.

Sessions launched with `vetor session --profile <name>` add one record when they end, with
`agentType: "session"`, `harness: "claude-code"` and `profile: <name>`, so
`report --by profile` compares `blueprint` and `dev` sessions with `full` ones. The launcher passes
`--session-id` to Claude Code to find the transcript; it skips that (and the transcript fields stay
`null`) when `--resume`/`--continue` is in the arguments. Recording is best effort: it needs Deno and
`scripts/worker-metrics.ts` next to the CLI, and never changes the session's exit code.

`vetor session --profile <name> --print-alias` prints the equivalent `export` lines and a
`vetor-<name>` alias with the settings and MCP configuration inline, for launchers that do not go
through `vetor session`. Such an alias records no metrics, and it embeds the `env`/`headers` of the
kept MCP servers, so do not share it.

---

## Reutilizando a detecção de worktree em hooks externos ao plugin

`scripts/vetor-checks.sh in-worktree` é um **contrato estável** e pode ser chamado a partir de
qualquer hook/script de projeto que precise saber "estou num worktree linkado ou no repositório
principal?" — não é uso interno exclusivo das skills do Vetor.

- `exit 0`: o cwd é um worktree linkado.
- `exit 1`: o cwd é o repositório principal (root), ou não é um repositório git.
- Sem saída em stdout (mensagens de diagnóstico, se houver, vão para stderr).

A checagem compara `git rev-parse --git-dir` com `git rev-parse --git-common-dir` (ambos
normalizados via `cd ... && pwd`) — **não** compare `pwd` com a primeira linha de
`git worktree list`: no Windows com Git Bash os dois formatos de path nunca coincidem
(`/c/Projetos/...` vs `C:/Projetos/...`), o que faz essa comparação ingênua concluir "estou em
worktree" mesmo estando no root, disparando lógica destinada só a worktrees (ex.: auto-commit de
WIP) direto na branch principal (issue #129).

Exemplo de uso a partir de um hook `Stop` externo ao plugin:

```bash
#!/usr/bin/env bash
# hooks/stop-wip-snapshot.sh (exemplo hipotético de um projeto consumidor)
VETOR_CHECKS="$CLAUDE_PLUGIN_ROOT/scripts/vetor-checks.sh"

if bash "$VETOR_CHECKS" in-worktree; then
  # cwd é um worktree linkado — seguro fazer auto-snapshot de WIP aqui.
  git add -A && git commit -m "wip: auto-snapshot" --no-verify
else
  # cwd é o repositório principal — não commitar automaticamente.
  exit 0
fi
```

---

[← Wiki do Vetor](Home.md)

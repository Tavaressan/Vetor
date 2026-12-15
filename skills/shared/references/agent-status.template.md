# Status file — fonte única do formato

**Path canônico:** `<repo-root>/.claude/vetor/status/<branch com / trocada por ->.md`
(ex.: branch `fix/42-cache-ttl` → `.claude/vetor/status/fix-42-cache-ttl.md`).

Escrito pelo worker/fix-loop a cada iteração. Lido pelo `coordinator` (via
`scripts/vetor-status.sh`) e pelo safety hook (que bloqueia `git push`/`gh pr *` de um worktree
enquanto `Status` ≠ `GREEN`). Fica **fora do worktree**, no root do repo — não há risco de commit
acidental; o `/vetor:install` init garante a entrada no `.gitignore`.

**Fallback:** se a plataforma bloquear a escrita fora do worktree, o worker deve salvar
uma cópia em `<worktree>/.claude/vetor-status.md`. O `scripts/vetor-status.sh` lê esse fallback
sozinho: para cada worktree ativo, o fallback vale quando o status file do root não
existe ou é mais antigo. Nenhuma cópia manual é necessária.

**Causa da recusa:** vem do isolamento de worktree da plataforma (subagente com
`isolation: "worktree"` pede para editar a "cópia do worktree"), não do guard do Vetor
(`scripts/lib/guard.ts`, `isWriteAllowed`, que já libera o status dir). Fonte: evidência da rodada
descrita na issue #540 (3 de 4 workers recusados); não foi confirmada em documentação oficial. Em
verificação posterior, um worker isolado gravou no root sem confirmação, então a recusa é
intermitente. Regra do worker: se o root for recusado ou ficar pendente de confirmação, grave o
fallback e siga, sem esperar resposta.

## Estrutura base (todos os estados)

```markdown
# Agent Status — <branch>
Updated: <ISO 8601>
Status: RUNNING | BLOCKED_WAITING | SUSPENDED | GREEN | PR_STAGED | FAILED_MAX_ITERATIONS | EJECTED
Iteration: <N>/5 (Issue #<M>)
Last action: <última ação executada>
Next: <próximo passo planejado>
```

## Blocos adicionais por estado

**`GREEN`** — além da base, o worker grava a linha `Tested:` com o SHA de `HEAD` em que a
suíte completa do módulo passou, o comando e o resultado:

```markdown
Status: GREEN
Tested: <sha> <comando> pass
```

Exemplo: `Tested: 3f9c1ab2e7d0 deno task test pass`. O `vetor-checks.sh prepare` pula os testes locais
quando `git rev-parse HEAD` é igual a esse SHA, a árvore está limpa e o sync com a default não trouxe
commits (registra o motivo no corpo do PR); com `HEAD` diferente ou sync com commits, roda a suíte dos
módulos tocados. Sem a linha, a suíte roda. Grave o SHA do commit final (depois do último commit do
fix), nunca de um commit anterior.

Optional at `GREEN`: a `Decisions:` block with up to 5 lines `- <decision> — <one-sentence reason>`,
the choices made without asking that the reviewer should check. `prepare` copies the block to the
`## Worker decisions` section of the PR body. Absent, empty or generic ("followed the issue"):
nothing is copied; malformed: ignored with a warning in the log. It never fails `GREEN` or `prepare`.

```markdown
Decisions:
- Added the --x flag to the CLI — the headless flow needs it
```

Required at `GREEN` when the issue has a `## Done contract` with `Evidence:` items or protected
behaviors under `Must not change:` (`context.doneContract` in the ContextPacket; spec
`docs/specs/verifiable-done-contract.md`, RF-03/RF-04): an `Evidence:` block with one
`- <item>: <value or path>` line per evidence item and per protected behavior, the label copied from
the contract. For a behavior, the value says how it was checked (test name, or command and output).
Evidence you could not produce: `- <item>: missing (<reason>)`, and `Status: BLOCKED_WAITING`, since
`verify-status` and `prepare` reject `GREEN` with an absent block or a `missing` item. `prepare` also
refuses a diff that touches a protected path, and copies the block to the `## Evidence` section of
the PR body. Issues without a done contract need no block. The block is the `- ` lines right after
`Evidence:` and ends at the first other line, so a blank line right after `Evidence:` leaves it
empty.

```markdown
Evidence:
- before/after p95 timings: 3.4 s -> 1.7 s
- payments API responses: deno test tests/payments_test.ts pass
```

**`BLOCKED_WAITING`** (obrigatórios — o coordinator escala ao usuário a partir deles; sem eles a
escalação não acontece):

```markdown
Blocked on: <o que precisa — permissão, decisão técnica>
Options:
1. <opção sugerida>
2. <opção alternativa>
Recommendation: <opção recomendada e por quê>
```

Quando o bloqueio for epistemológico (falta de informação, premissa não confirmada, evidências que
se contradizem) em vez de uma permissão de comando, use o vocabulário de
`$CLAUDE_PLUGIN_ROOT/skills/shared/references/evidence-state.md` para nomear a natureza do bloqueio
em `Blocked on` — ex.: `Blocked on: OPEN_QUESTION crítica — <pergunta>`, `Blocked on: ASSUMED sem
confirmação — <premissa>` ou `Blocked on: Evidence Conflict — <fontes em contradição>`. Isso não cria
um novo estado ou caminho de escalação: `BLOCKED_WAITING` continua sendo o único mecanismo; o
vocabulário apenas qualifica o motivo já registrado em `Blocked on`.

**`SUSPENDED`** — gravado **apenas pelo coordinator**, nunca pelo worker: o coordinator
move para cá um `BLOCKED_WAITING` ao registrá-lo na Decision Inbox
(`<repo-root>/.claude/vetor/decision-inbox.json`, via `scripts/decision-inbox.ts suspend`), o que libera
a vaga no teto de concorrência `N` sem tocar no worktree. Mantém os blocos do `BLOCKED_WAITING`
(`Blocked on` / `Options` / `Recommendation`) e acrescenta o necessário para reconstruir a inbox:

```markdown
Status: SUSPENDED
Suspended at: <ISO 8601>
Worktree: <path absoluto do worktree>
Timeout: <segundos até o avanço otimista; ausente = espera o humano>
```

Ao receber a decisão, `scripts/decision-inbox.ts resolve` devolve o status a `RUNNING` (com a linha
`Decisão humana:` ou, no avanço otimista, `Decisão otimista:` e a tag `[OPTIMISTIC_DECISION]` em
`Last action`) e o grupo é redespachado no mesmo worktree. Não conta iteração do fix-loop.

**`EJECTED`** — gravado **apenas pelo coordinator**, nunca pelo worker, ao concluir a
ejeção graciosa de uma issue (Fase 5.f do coordinator): o impasse foi documentado na issue
(comentário diagnóstico e, se existir, a label `needs-human`), o trabalho ficou na branch e o worktree
foi limpo. O `Last action` aponta o motivo e o resultado de cada passo; o status file permanece para
rastreabilidade. O guardian o trata como qualquer status file sem worktree (órfão arquivável).

**`PR_STAGED`** (gravado pelo `/vetor:ship --prepare` ou `ship-worker` após testes locais, push, PR draft e disparo de CI/revisões):

```markdown
Status: PR_STAGED
PR: #<PR-number> (<PR-url>)
Iteration: <N>/5 (Issue #<M>)
Last action: Pre-ship concluído (PR #<PR-number> aberto, CI e revisões disparados)
Next: /vetor:ship --finalize <PR-number>
```

**`FAILED_MAX_ITERATIONS`**: além de atualizar o status, crie `FAIL_ANALYSIS.md` no root do
worktree com o handover de falha (ver `fix` §4).

Iterações em `BLOCKED_WAITING` não contam contra o orçamento de 5 do fix-loop (sugerido, não
enforced pelo hook: ao atingi-lo, registre `BLOCKED_WAITING` ou
`FAILED_MAX_ITERATIONS`, nunca decida sozinho continuar).

## Efeitos colaterais externos (fora do controle de versão)

Testes locais passarem (verde) não é evidência de que uma ação que altera estado **fora do repositório**
de fato colou — ex.: `gh api` fazendo PATCH/POST em branch protection, webhooks, secrets, configurações
de repositório/organização no GitHub, ou qualquer outra chamada de API externa que muda estado remoto.

**Regra:** antes de marcar `Status: GREEN` para uma ação desse tipo, o worker deve rodar um GET (ou
comando de leitura equivalente) que confirme o novo estado imediatamente após o PATCH/POST, e incluir
o resultado bruto (ou um resumo objetivo e verificável) no `Last action` do status file.

- Se a verificação confirmar o estado esperado → prossiga para `GREEN` normalmente.
- Se a verificação falhar, for inconclusiva, ou não puder ser executada (ex.: falta de permissão) →
  marque `Status: BLOCKED_WAITING` com o motivo em `Blocked on`, nunca `GREEN` sem confirmação.

Isso evita que o `coordinator` e sessões futuras confiem em um estado externo que pode nunca ter
sido aplicado ou que foi revertido silenciosamente, sem nenhum sinal de alerta no painel de status.

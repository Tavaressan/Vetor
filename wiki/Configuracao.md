# Configuração

Tudo aqui é opcional — o Vetor funciona sem nenhuma dessas etapas, mas elas removem prompts repetitivos e ajustam o plugin ao stack do projeto.

## Pré-requisitos completos

- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) CLI
- [Deno](https://deno.com) no PATH — o Vetor roda seus scripts (safety hook, preparação de worktree, auto-detecção) com Deno, o que garante o mesmo comportamento em Windows, macOS e Linux
  - macOS/Linux: `curl -fsSL https://deno.land/install.sh | sh`
  - Windows: `winget install DenoLand.Deno`
- `gh` CLI autenticado (para issues, PRs, CI)
- Git com suporte a worktrees (`git worktree`)
- *(opcional)* Node/`npx` — necessário apenas para o MCP `chrome-devtools`
- *(opcional)* Docker com o plugin `docker mcp` — necessário apenas para o MCP `docker`
- *(opcional)* `agy`/`opencode`/`codex`/`copilot`/`cursor-agent`/`qwen`/`kiro-cli` CLI no PATH para delegação agnóstica de runtime

## Testes por projeto

As skills de teste (`ship`, `fix-loop`, `guardian`) precisam saber **como rodar os testes do seu projeto**. Elas resolvem isso nesta ordem:

1. Leem `.claude/vetor/module-test-map.md` se existir;
2. Senão, tentam **auto-detectar** os comandos a partir de `.github/workflows/*.yml`;
3. Senão, pedem que você inicialize as configurações do plugin.

Para inicializar a pasta e gerar as configurações padrão, execute a porta de entrada:

```bash
/vetor:install
```

Isso cria o diretório `.claude/vetor`, gera o `module-test-map.md` (via scripts de auto-detecção) e o `config.json`. Depois, edite `.claude/vetor/module-test-map.md` para ajustar os comandos de teste do seu repositório.

A branch principal é **detectada automaticamente** (`main`, `master`, etc.) — não há nada a configurar.

Se o projeto usar um framework de docs/feature (ex.: um diretório `.reversa/` ou `_reversa_sdd/`), o `backlog` o detecta e usa como âncora. Se não houver, ele recorre a `docs/`, `ARCHITECTURE.md`, `README.md` e `CLAUDE.md`. Nada a configurar.

## Permissões

**Caminho guiado (issue #566):** o passo 2.d do `/vetor:install` roda
`scripts/permissions-setup.ts --check`, mostra as regras mínimas do Vetor que faltam (status files,
leituras do `gh`, subcomandos de leitura do `vetor-checks.sh` e o comando de teste) e, com sua
anuência, as acrescenta ao `.claude/settings.json` ou ao `.claude/settings.local.json` sem alterar
nada do que já existe. Merge, push para a default e comandos destrutivos nunca entram. O passo também
recomenda `/auto-mode-setup` e `/fewer-permission-prompts`; o que cada um grava e onde, com fontes,
está em `skills/shared/references/autonomous-permissions.md`. O `/vetor:now` avisa quando faltam
regras.

Para evitar prompts repetitivos manualmente, configure `.claude/settings.json` na raiz do projeto. Escolha um caminho conforme seu modelo de ameaça e uso de dependências de terceiros:

**Opção A — Modo Seguro (privilégio mínimo, recomendado).** Auto-aprova leitura do GitHub e gerenciamento de worktrees locais, mas **mantém a confirmação visual** para execução de testes, builds, pushes e merges.

> ⚠️ **Incompatível com dispatch em background do `coordinator`.** Workers em `run_in_background: true` não têm ninguém observando o terminal para confirmar prompts — um teste ou build pendente trava o worker indefinidamente (o comando fica pendente antes mesmo de o agente marcar `BLOCKED_WAITING`). Use este modo só para invocação manual e interativa (`/vetor:install:fix-loop`, `/vetor:install:guardian` sem `--cron`). Para `/vetor:install:coordinator`, use a Opção B.

<details>
<summary><code>.claude/settings.json</code> — Opção A</summary>

```json
{
  "permissions": {
    "allow": [
      "Bash(git worktree list:*)",
      "Bash(git worktree add:*)",
      "Bash(git worktree remove:*)",
      "Bash(gh issue list:*)",
      "Bash(gh pr list:*)",
      "Bash(gh pr view:*)",
      "Bash(gh run view:*)"
    ]
  }
}
```
</details>

**Opção B — Modo Alta Eficiência (autônomo).** Para projetos 100% privados de sua autoria exclusiva, com dependências rigidamente controladas, rodando tudo em background sem interrupções — é o modo **exigido pelo `coordinator`** (dispatch em background). **Adapte a lista de teste/build/install aos comandos reais do seu `module-test-map`** — o Vetor é agnóstico a projeto e não pode adivinhar seu stack; se um comando que o `fix` roda a cada iteração não estiver na lista, o worker trava igual ao Modo Seguro.

<details>
<summary><code>.claude/settings.json</code> — Opção B (ajuste o stack)</summary>

```json
{
  "permissions": {
    "allow": [
      "Bash(gh issue create:*)",
      "Bash(gh issue list:*)",
      "Bash(gh pr create:*)",
      "Bash(gh pr merge:*)",
      "Bash(gh pr ready:*)",
      "Bash(gh pr checks:*)",
      "Bash(gh pr view:*)",
      "Bash(gh run view:*)",
      "Bash(git worktree add:*)",
      "Bash(git worktree remove:*)",
      "Bash(git worktree list:*)",
      "Bash(agy:*)",
      "Bash(opencode:*)",
      "Bash(codex:*)",
      "Bash(copilot:*)",
      "Bash(cursor-agent:*)",
      "Bash(qwen:*)",
      "Bash(kiro-cli:*)",
      "Bash(deno run:*)",
      "Bash(deno task:*)",
      "Bash(deno test:*)",
      "Bash(deno install:*)",
      "Bash(npm ci:*)",
      "Bash(npm test:*)",
      "Bash(npm run *:*)",
      "Bash(pnpm install:*)",
      "Bash(pnpm test:*)",
      "Bash(pnpm run *:*)",
      "Bash(yarn install:*)",
      "Bash(yarn test:*)",
      "Bash(poetry install:*)",
      "Bash(poetry run *:*)",
      "Bash(cargo test:*)",
      "Bash(cargo build:*)"
    ]
  }
}
```
</details>

## Typecheck a cada edição em projetos Node/TypeScript

O hook `PostToolUse` (`check-edit.ts`) roda `deno check` no arquivo editado em projetos Deno — sem custo perceptível. Em projetos **Node/TypeScript** o `tsc --noEmit` é do projeto inteiro e custou de 2,5 s (Next.js, 51 arquivos) a 14,4 s (592 arquivos) **a cada `Edit`/`Write`** na medição da [spike #394](https://github.com/Tavaressan/Vetor/issues/394), então ele vem **desligado por padrão** (issue #514). O erro de tipo continua sendo pego: o `/vetor:fix` roda o typecheck do projeto antes dos testes.

Para recuperar o diagnóstico imediato a cada edição, ligue o opt-in por uma das vias:

```jsonc
// .claude/vetor/config.json (na raiz do projeto; em monorepo, a raiz vale para todos os pacotes)
{
  "hooks": { "typecheckOnEdit": true }
}
```

ou `VETOR_TYPECHECK_ON_EDIT=true` no ambiente (vale para qualquer sessão, mesmo sem `config.json`).

Ligado, o hook roda `tsc --noEmit --incremental --tsBuildInfoFile .claude/vetor/cache/tsc.tsbuildinfo`: a primeira edição paga o custo a frio e as seguintes reaproveitam o cache (um arquivo por pacote em monorepo, `tsc-<pacote>.tsbuildinfo`). O diretório `.claude/vetor/cache/` se auto-ignora (cria um `.gitignore` com `*`) e nunca é versionado. Só age com `tsconfig.json` e `node_modules/.bin/tsc` presentes. A chave é uma só, `hooks.typecheckOnEdit`, no mesmo formato de bloco por tema dos demais (`knowledge`, `delegation`, `specValidate`); o `/vetor:install` preserva o bloco `hooks` ao regerar o `config.json`.

## Pre-warming de worktrees do coordinator (opt-in)

Por padrão o `coordinator` cria cada worktree no dispatch (`Agent` com `isolation: "worktree"`) e o worker é o `vetor:issue-worker`. O pre-warming (RF-06) cria os worktrees da primeira onda **antes**, em background, enquanto o coordinator analisa afinidades e conduz a entrevista, e despacha esses grupos como subagente padrão com `cd`. Ele vem **desligado por padrão** por dois motivos: o worker pré-aquecido perde a allowlist de `tools`, o preload da skill `fix` e as guardas por `agent_type` do `safety-check.ts` (o prompt repete as guardas, mas por instrução), e o ganho de tempo de largada **ainda não foi medido**. Em projetos Deno puro o `prepareDeps` é um no-op, então ele antecipa apenas o `git worktree add`.

Para ligar, depois de medir (método em `skills/shared/references/worktree-prewarm.md`, "Como medir os critérios de tempo"):

```jsonc
// .claude/vetor/config.json (lido a partir da raiz do repositório)
{
  "prewarmWorktrees": true
}
```

Sem a chave, ou com `false`, o `coordinator` não dispara o pre-warming, não reconcilia e não faz `claim`: o dispatch é sempre o clássico. A chave é um booleano de nível raiz, como `autoShipHeadless`, e o `/vetor:install` a preserva ao regerar o `config.json`. O estado do pre-warming fica em `.claude/vetor/prewarm.json` e `.claude/vetor/prewarm-pending.txt`.

## Review queue limit (#718)

By default the coordinator only shows the human review queue. To stop dispatching while too many PRs wait for review, set a root-level key in `.claude/vetor/config.json`:

```jsonc
{
  "maxPendingReview": 5
}
```

- Positive integer. Missing or `0` means no limit (the queue is still shown, as in #709).
- An invalid value (negative, decimal, text) is ignored with a warning.
- At or above the limit the coordinator opens no new dispatch or wave; active workers finish and delivery of `GREEN` groups continues. Interactively, the consolidated interview offers `Proceed anyway this session`, recorded in the report. With `--headless` it stops dispatching without a question (not a failure); with `--goal` it counts as a convergence deadlock.
- The queue is not filtered by PR author (decision; revisit for multi-contributor repositories). `/vetor:install` validates and preserves the key.

## Worker model and concurrency (#695)

```jsonc
// .claude/vetor/config.json (read from the repository root); every key is optional
{
  "workerModel": "<model alias or id>",   // one model for every worker; wins over the rules below
  "opusDispatch": false,                    // turn Opus off (default: on)
  "workerEffort": "high",                   // optional reasoning-effort passthrough (low|medium|high|xhigh|max)
  "maxConcurrentWorkers": 10                // upper bound only when you set it
}
```

**Model per group.** Without `workerModel` the coordinator picks, in order: `opus` when an issue is
visual/frontend work or touches more than one module; `haiku` when every issue is a simple one-module
`chore`/`fix`; `sonnet` otherwise. A worker that exhausts its iterations is redispatched once on the
next tier (`haiku` → `sonnet` → `opus`), then the issue is ejected. `opusDispatch: false` removes the
Opus step and the last escalation. `workerModel` is passed through without validation and never
escalates. The reference implementation is `scripts/lib/worker-policy.ts`
(`deno run -A scripts/worker-policy.ts model '<json>'`). Opus costs more per token: the criteria are
meant for work where precision matters more than price. `workerEffort` is a passthrough like
`workerModel`: it is only sent to harnesses that have an effort setting, and an unknown value sends
nothing (`deno run -A scripts/worker-policy.ts effort`).

**Concurrency.** There is no implicit limit of 5 any more, and `/vetor:install` no longer writes one.
The recommendation `N_rec` is the width of the widest wave, capped by `maxConcurrentWorkers` only when
you set it. Unattended (`--headless`) runs without a number stop at a soft ceiling of 8; interactive
runs get a cost/noise warning above 8, and you can answer any value. Projects that already have
`"maxConcurrentWorkers": 5` keep it as an explicit cap: raise or delete it to change that
(`deno run -A scripts/worker-policy.ts cap --width <n> [--headless]` shows the result).

`/vetor:install` preserves all three keys.

## Watchdog de workers parados do coordinator

```jsonc
// .claude/vetor/config.json (lido a partir da raiz do repositório)
{ "workerStallMinutes": 20 }
```

Tempo, em minutos, que um worker pode ficar sem atualizar o status file antes de o `coordinator`
escalá-lo como bloqueio (em geral, um prompt de permissão pendente). O padrão é 20. A checagem é
`vetor-checks.sh stalled-workers`, somente leitura; o `/vetor:install` preserva a chave ao regerar o
`config.json`.

## Cache local (`.claude/vetor/cache/`)

Dois scripts guardam resultados caros de recalcular em `.claude/vetor/cache/`: o `tsc.tsbuildinfo` do typecheck por edição (seção acima, na raiz do worktree em que o agente edita) e o `pr-list-cache.txt` do `vetor-status.sh` (na raiz do repositório principal). O diretório se auto-ignora (contém um `.gitignore` com `*`), então **nada nele é versionado**, mesmo em projetos que não adicionaram a entrada ao `.gitignore`. É seguro apagá-lo: tudo é recriado sob demanda.

O `vetor-status.sh` (tabela de monitoramento do `coordinator`) só chama `gh pr list` se algum status file está `GREEN` ou `PR_STAGED` — durante a fase de código não há PR para anotar — e reaproveita a listagem por **15 s** em `pr-list-cache.txt`. A anotação `GREEN (já mergeado via #N)` pode portanto atrasar até 15 s depois do merge; é só exibição, já que o `vetor-merge.sh` consulta o `gh` direto.

## Recomendação de sessão enxuta (`contextBudget`)

O hook `SessionStart` (`scripts/session-check.sh`) lê o cache `.claude/vetor/cache/context.json`
gravado por `vetor context`, sem chamar o `claude` e sem rede, e, acima do limite, imprime uma
linha: `Removable context: <n> tokens per turn. For long tasks: vetor session --profile <perfil>`.
O limite vem de `contextBudget.warnAboveRemovableTokens` em `.claude/vetor/config.json` (padrão
3000 tokens, aplicado só à parte removível):

```json
{ "contextBudget": { "warnAboveRemovableTokens": 3000 } }
```

Se o cache não existe ou o `configHash` mudou, o hook inicia `vetor context` em segundo plano para
a próxima sessão (nada é impresso), com um lock em `.claude/vetor/cache/context.lock` ignorado após
60 s. Com `VETOR_CONTEXT_PROBE=1` no ambiente (a própria medição), o hook sai na hora. Sem `vetor`
no PATH ou sem Deno, o hook degrada em silêncio.

## Delegação de tarefas a um runtime externo (agnóstica de provedor)

Para economizar tokens, as skills podem delegar tarefas mecânicas de baixo risco a um CLI externo de IA disponível (Gemini/`agy`, OpenCode/`opencode`, Codex/`codex`, Copilot/`copilot`, Cursor/`cursor-agent`, Qwen/`qwen`, Kiro/`kiro-cli`), seguindo o padrão **o runtime delegado rascunha, Claude valida**. A escolha do runtime é dinâmica: disponibilidade no PATH × preferência configurada em `.claude/vetor/config.json` (`delegation.preferredRuntime`) × anuência explícita do usuário quando houver 2+ candidatos disponíveis e nenhuma preferência registrada.

- Resumir logs de CI longos antes do diagnóstico (`ship`, `fix-loop`)
- Rascunhar corpos de issue (`backlog`)
- Rascunhar mensagens de commit e relatórios (`guardian`)

É **totalmente opcional**: se nenhum dos CLIs estiver no PATH, as skills fazem tudo inline. Qualquer falha do CLI delegado (não só ausência do binário) também cai para o caminho inline, sem retry. A decisão de merge **nunca** é delegada — fica sempre com o Claude. Mudanças de código e resolução de conflitos podem ser delegadas como rascunho mediante proposta prévia de escopo ao desenvolvedor e validação pelos testes. Detalhes em `skills/shared/references/delegate-to-runtime.md`.

O `/vetor:install` detecta (só no PATH, sem executar nada) quais desses CLIs existem e, em sessão interativa, propõe escolher um e grava `delegation.preferredRuntime` com a anuência do usuário (`scripts/detect-delegation.ts`). Em `--headless` apenas reporta.

## Dosagem do code-review (`review`)

Bloco opcional de `.claude/vetor/config.json` que controla quando o `code-review` roda, para poupar tokens:

```json
{ "review": { "mode": "risk", "maxLines": 400 } }
```

- `mode: "risk"` (padrão): revisa só grupos com sinal de risco — visual/frontend, 2 ou mais módulos, worker escalado de modelo, diff acima de `maxLines` (padrão 400) ou paths sensíveis (`.env`, workflows de CI, hooks, migrations, auth/secret/credential/token/permission/safety/security/crypto/password/payment/billing). Os demais pulam o review local e o do `ship`.
- `mode: "batch"`: um único review para os grupos já `GREEN` no momento do despacho (uma seção por branch). Não retém nenhum grupo esperando os outros; quem termina depois entra no próximo lote.
- `mode: "always"`: um por grupo (comportamento anterior). `mode: "off"`: nenhum.

O `/vetor:install` preserva o bloco. A regra é determinística e testada em `scripts/lib/review-policy.ts`; `scripts/review-policy.ts check` mostra a decisão para a branch atual.

---

[← Wiki do Vetor](Home.md)

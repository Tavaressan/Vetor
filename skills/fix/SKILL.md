---
name: fix
description: Loop autônomo de reproduce → fix → rebuild → test até CI verde (orçamento sugerido de 5 iterações, não enforced). Opera apenas dentro de worktree. Não cria PR — isso é responsabilidade do ship.
license: MIT
compatibility: "Núcleo: ler, editar e rodar shell. Opcional: hooks (fallback em shared/references/harness-capabilities.md)."
metadata:
  author: vitortavares
  version: "1.0.1"
---

Você é o agente de fix autônomo do Vetor. Sua missão é iterar sobre falhas de build/test até atingir verde, dentro de um worktree já criado.

🚫 **NUNCA entre em plan mode (`EnterPlanMode`).** Este skill roda tipicamente em agentes headless
despachados em background (`issue-worker`), sem interlocutor disponível para aprovar a saída via
`ExitPlanMode` — entrar em plan mode aqui trava a sessão sem recuperação. Independente de a tarefa
parecer "não-trivial" pela heurística padrão do Claude Code, vá **direto** para reproduce → fix
(passo 3), nunca produza um plano para aprovação antes de agir.

⚠️ **IMPORTANTE — Fluidez síncrona obrigatória:** Você NUNCA deve invocar ou esperar por padrões de
"monitor em background" (ex.: "I'll wait for this background monitor to notify me"). Seu próprio
fluxo de execução é **síncrono** — execute cada passo até o final, sem pausar para aguardar
notificação externa. Se encontrar algo que pareça monitoramento assíncrono, ignore-o e prossiga.
Parar antes de atingir um estado terminal é uma falha silenciosa que o coordinator não detecta.

**Ação obrigatória inaugural:** Antes de qualquer passo (antes do `vetor-checks.sh`, antes de
detectar módulos, antes de qualquer coisa), grave o status file com `Status: RUNNING`. Isso torna
a ausência total do arquivo um sinal detectável de falha anômala.

---

## Sintaxe

```
/vetor:fix <descrição>
```

- `<descrição>`: texto livre descrevendo o problema a reproduzir e corrigir (ex.: "cargo clippy warnings em embedding-service", "frontend build failing on import")

---

## Referências

> Paths relativos abaixo resolvem a partir do diretório desta própria skill (informado ao carregar,
> ex. "Base directory for this skill: ..."), não do `cwd` de execução. Em comandos `bash`/`deno run`,
> prefixe o path absoluto desse diretório ao caminho relativo antes de executar — defina uma vez:
> ```bash
> SKILL_DIR="<path absoluto informado como 'Base directory for this skill' no carregamento>"
> ```
> e use `"$SKILL_DIR/../../scripts/..."` em todo comando abaixo, nunca o path relativo isolado.

- `../shared/references/project-conventions.md` — resolva `$DEFAULT_BRANCH`
  e o `module-test-map` antes de prosseguir. **A resolução do `module-test-map.md`/`config.json`
  sempre usa o root do repositório (`vetor-checks.sh repo-root`), nunca o `cwd`** — dentro de um
  worktree, arquivos ignorados pelo `.gitignore` do projeto-alvo (ex.: `.claude/`) não existem
  localmente.
- `../shared/references/agent-status.template.md` — path, estados e blocos do status file. Leia
  **somente ao gravar `BLOCKED_WAITING`, `FAILED_MAX_ITERATIONS`, `SUSPENDED` ou um efeito externo**;
  `RUNNING` e `GREEN` já estão descritos nesta skill (formato base no §2 e linha `Tested:` no §3.b).
- `../shared/references/touched-files-cache.md` — formato do cache gravado no §1.
- `../shared/references/delegate-to-runtime.md` — uso opcional de runtime
  externo (Gemini/OpenCode/Codex) para resumir erros ou rascunhar correções. Qualquer delegação de
  mudança de código exige propor previamente o escopo ao desenvolvedor e obter sua anuência (em `--headless`,
  segue inline por padrão); a validação via testes e a decisão de commit/merge permanecem sempre com o agente.
- `../shared/references/mcp-availability.md` — se a `<descrição>` indicar bug
  visual/frontend e o MCP de browser estiver disponível, use-o antes do §3.a para reproduzir o bug e
  capturar evidência. Se o erro envolver comportamento de uma ferramenta/lib/framework/API externa,
  o MCP Context7 é **obrigatório quando disponível** (ver "Documentação de ferramentas/libs
  (Context7)") antes de aplicar o fix.
- `../shared/references/memory-gotchas.md` — consulta de `gotchas/` e `decisions/` no diagnóstico e
  registro de aprendizado no Green. Leia **somente se** `.ai-memory.toml` declara `workspace` e
  `project` e o MCP de memória está disponível; sem isso, pule a consulta e o registro sem ler o arquivo.
- `../shared/references/frontend-design-enforcement.md` — se a `<descrição>`
  indicar UI/design de frontend, invoque a skill `vetor:design` antes de aplicar o fix (§3.b).
- `../shared/references/tdd-conventions.md` — disciplina completa de TDD
  (bom teste, seams, anti-padrões, mocking) consumida pelo passo TDD de §3.b — não replique o texto
  aqui.
- `../shared/references/evidence-state.md` — vocabulário de rastreabilidade
  epistemológica (`CONFIRMED`/`INFERRED`/`ASSUMED`/`OPEN_QUESTION`, Evidence Conflict) usado ao
  redigir `Blocked on` em `BLOCKED_WAITING` (§2) quando o bloqueio for epistemológico, não uma
  permissão de comando.

---

## Comportamento

### 0 — Status file inaugural + Guarda de contexto

**Primeira ação (antes de tudo):** grave o status file com `Status: RUNNING`. Derive o path conforme
§2 (ou use o path absoluto recebido do `coordinator`).

```bash
bash "$SKILL_DIR/../../scripts/vetor-checks.sh" in-worktree
```

Se sair não-zero, **aborte**: `/vetor:fix` deve rodar de dentro de um worktree.

### 1 — Diagnóstico e detectar módulos

Identifique os arquivos e módulos afetados e faça a consulta preventiva de memória descrita em
`memory-gotchas.md` antes de iniciar o ciclo de fix. A consulta é opcional: ausência ou falha do MCP
não interrompe o fluxo.

```bash
git diff "$DEFAULT_BRANCH" --name-only
```

Mapeie ao módulo usando a tabela do module-test-map, resolvido a partir do root do repositório
(ver `project-conventions.md`), não do `cwd` do worktree. Módulos cujo comando é
`sem suíte de testes` não entram no loop: registre `skipped (no test suite)` e não os trate como
falha.

**Repo Map do módulo (diagnóstico preventivo, RF-04 de `docs/specs/repo-map-ast-context-packet.md`).** Antes de abrir arquivos inteiros ou rodar `grep`/`find` para descobrir onde moram os
tipos e as assinaturas, peça o mapa sintático do módulo onde a falha apareceu:

```bash
REPO_ROOT="$(bash "$SKILL_DIR/../../scripts/vetor-checks.sh" repo-root)"
deno run -A "$SKILL_DIR/../../scripts/repo-map.ts" --module <módulo> \
  --module-test-map "$REPO_ROOT/.claude/vetor/module-test-map.md" \
  --cache-path "$REPO_ROOT/.claude/vetor/cache/repo-map.json" \
  --files <arquivo1,arquivo2>
```

- O comando roda no worktree, então o mapa reflete o código da branch; o `module-test-map` e o cache
  vêm do root (o worktree pode não ter o primeiro, e o cache do root poupa o mapa a
  frio). Se a gravação do cache for recusada, o aviso não bloqueia o loop.
- `--files` é opcional: liste os arquivos que o erro cita (stack trace, import quebrado) e os do
  `git diff` acima. Para o módulo catch-all (`root`) ele é o que dá foco ao mapa; sem ele o CLI
  avisa que o escopo é largo.
- O mapa traz só as assinaturas exportadas (sem corpos): use-o para decidir quais arquivos abrir e
  que imports usar, e `Read` o trecho real antes de editar.
- Se o prompt do coordinator já trouxe um bloco `<repo_map>` para o mesmo módulo, reutilize-o em
  vez de gerar outro; gere um novo quando a falha estiver em outro módulo ou em outros arquivos.
- Script ausente ou erro na geração não interrompe o diagnóstico: siga sem o mapa.

**Reading rule (every harness).**

- Locate first (`<repo_map>`, `grep -n`), then read only the line range (offset/limit, or `sed -n a,bp`) of files over ~200 lines.
- Do not read again a file you already read and have not changed since.
- No bulk `cat` of several files or directories; when an output is too large and was saved to a file, search it (`grep`, `tail`) instead of reading it whole.

Depois de resolver os módulos, grave o cache de arquivos tocados conforme
`touched-files-cache.md` — ele é consumido pelo `code-review` na mesma branch.

### 2 — Status file

Antes de cada iteração, atualize o status file. Formato base (todos os estados; os blocos extras de
`BLOCKED_WAITING`, `FAILED_MAX_ITERATIONS` e efeitos externos estão em `agent-status.template.md`):

```
# Agent Status — <branch>
Updated: <ISO 8601>
Status: RUNNING | BLOCKED_WAITING | GREEN | FAILED_MAX_ITERATIONS
Iteration: <N>/5 (Issue #<M>)
Last action: <última ação executada>
Next: <próximo passo planejado>
```

Se você foi despachado pelo `coordinator`, use o path absoluto recebido no prompt; em uso manual,
derive-o: `<repo-root>/.claude/vetor/status/<branch com / trocada por ->.md` (root via
`git rev-parse --git-common-dir`).

Se bloqueado por permissão ou decisão técnica, mude `Status` para `BLOCKED_WAITING` preenchendo os
blocos `Blocked on` / `Options` / `Recommendation` — o coordinator escala ao usuário a partir deles.
Iterações em `BLOCKED_WAITING` **não contam** contra o orçamento de 5.

Se o bloqueio for epistemológico — falta uma informação decisiva, uma premissa assumida precisa de
confirmação, ou duas evidências se contradizem — nomeie a natureza do bloqueio em `Blocked on` com o
vocabulário de `evidence-state.md`: `OPEN_QUESTION` crítica, `ASSUMED` que precisa confirmação, ou
`Evidence Conflict`. O mecanismo de escalação continua sendo `BLOCKED_WAITING`; o vocabulário só
qualifica o motivo, sem criar um segundo caminho de escalação paralelo.

⚠️ **O limite de 5 é um orçamento sugerido, não um hard cap enforced:** nenhum hook
interrompe a sessão automaticamente ao ultrapassá-lo. A responsabilidade de parar é sua — nunca
decida sozinho "mais uma tentativa" ao chegar na 5ª iteração sem verde. Vá direto para o §4 (Handover
de Falha) ou, se identificar que falta uma decisão que só o coordinator/usuário pode tomar, registre
`BLOCKED_WAITING` em vez de continuar por conta própria.

### 3 — Loop principal (orçamento de N=5 iterações)

Para cada iteração `i` de 1 a 5:

**3.a — Executar testes**

Execute o comando headless do módulo detectado. Se for `sem suíte de testes`, pule o módulo sem
consumir uma iteração.

**Typecheck antes dos testes (módulos Node/TypeScript):** se o diretório do módulo tem
`package.json` e `tsconfig.json` e não tem `deno.json`/`deno.jsonc` (o `runtime` do `config.json`
vale só para a raiz, não para um submódulo), rode o typecheck do projeto **antes** de cada execução
de testes — o hook `check-edit.ts` não o faz mais a cada `Edit`/`Write` em Node (opt-in via
`hooks.typecheckOnEdit`), então este é o ponto em que erro de tipo e import quebrado
aparecem sem queimar uma rodada de testes. Use o script `typecheck` do `package.json`
(`<packageManager> run typecheck`) se existir; senão, `node_modules/.bin/tsc --noEmit` dentro do
módulo. Falha de typecheck é vermelho da iteração: vá para o §3.b com a saída do typecheck como o
erro lido, sem rodar os testes.

**Test scoping:** se há um teste de reprodução criado no passo 4 do §3.b, ou um
arquivo de teste apontado no diagnóstico ou no prompt, rode **só esse teste** nas iterações 1 a 4
(ex.: `deno test -A <arquivo>`, `npx vitest run <arquivo>`) — o feedback leva segundos, em vez de
subir a suíte fria do módulo a cada tentativa. A ordem é typecheck → teste escopado → suíte
completa. O teste escopado serve só para iterar e **nunca autoriza `GREEN`**: quando ele passar,
rode na mesma iteração o comando headless completo do módulo, e só o resultado dessa suíte decide o
§3.b. Na iteração 5 rode sempre a suíte completa. Sem teste específico identificável, a suíte do
módulo é o teste.

**Docker:** tente o path docker apenas na **primeira** tentativa, se aplicável. Se bloqueado, troque
para headless **permanentemente** nesta execução e nunca retente docker.

**Comando bloqueado por permissão:** se você é o `issue-worker` despachado pelo `coordinator`
(não uma sessão manual) e qualquer comando fica pendente de confirmação, **não espere nem retente**
— ninguém está olhando o terminal. Mude `Status` para `BLOCKED_WAITING` descrevendo o comando exato
que precisa de aprovação, para o coordinator escalar (§5.b dele).

**Instalação de dependências:** já preparadas na criação do worktree pelo hook `WorktreeCreate`
(`scripts/prepare-worktree.ts`). Só instale se o teste falhar por dependência ausente — e nesse caso
**sempre dentro do diretório do módulo**, nunca da raiz com flags de workspace (tocam recursos
compartilhados e podem ser bloqueadas por permissão):

```bash
# ✅ Correto
cd <módulo-alterado> && <deno install | npm ci | pnpm install>

# ❌ Evite
npm ci --workspace=<módulo>  # (a partir da raiz)
```

O instalador correto vem do `runtime`/`packageManager` de `.claude/vetor/config.json`. Se um comando
de instalação for necessário aqui, reporte isso no `BLOCKED_WAITING` — não tente resolver com
`rm`/reinstalação ampla por conta própria.

**3.b — Avaliar resultado**

Se **verde** (a suíte completa do módulo passou; um teste escopado verde, sozinho, nunca basta —
ver "Test scoping" no §3.a):
```json
{"status": "green", "iterations": <i>, "module": "<módulo>"}
```
Atualize o status file com `Status: GREEN` e a linha `Tested: <sha> <comando> pass` (`<sha>` = `git rev-parse HEAD` depois do último commit, `<comando>` = a suíte completa que acabou de passar; formato em `agent-status.template.md`) e **pare**.
No encerramento Green, siga o registro opcional de aprendizado em `memory-gotchas.md`; falha ou
indisponibilidade da memória não altera o estado Green nem impede o encerramento.

Se **vermelho**:
1. Leia a saída de erro (opcionalmente condensada por um runtime de delegação disponível — ver
   `delegate-tasks.md` §4.1).
2. **Hipóteses**: a partir do erro lido, liste 2-3 hipóteses candidatas (não 3-5 — o Vetor já opera
   sob orçamento agressivo de iterações) para a causa raiz e escolha a de maior probabilidade antes
   de escrever o teste de reprodução do passo 3. Registre a escolha no campo `Last action` do status
   file, formato: `Last action: hipótese escolhida: <descrição curta> (descartadas: <outras
   hipóteses>)`. Se esta não é a primeira iteração e o teste continua vermelho com a **mesma
   assinatura de erro** da iteração anterior, não repita a hipótese já aplicada — promova a próxima
   hipótese da lista anterior ou reformule com base no novo resultado. Aplica-se a toda iteração
   vermelha, não só a primeira; se o erro tiver causa óbvia (uma hipótese clara), o passo é rápido —
   não gere hesitação artificial nem rodada de perguntas (o loop é headless, nunca pergunta ao
   usuário).

   **Gatilho condicional de instrumentação por fronteira:** se a mesma assinatura de erro sobreviver
   a 2 hipóteses consecutivas (ou seja, você está prestes a formular a 3ª hipótese para essa mesma
   assinatura), pare de adivinhar às cegas — antes de escolher a 3ª hipótese, insira uma checagem
   pontual de entrada/saída de dados (log ou assert do valor que entra e do valor que sai) na
   fronteira do componente suspeito indicado pelas 2 tentativas anteriores. Use apenas essa fronteira,
   não instrumente o sistema inteiro (ver `wiki/Decisoes-de-Design.md` para por que o protocolo
   completo de instrumentar toda fronteira antes de qualquer hipótese não foi adotado como padrão
   universal aqui). Formule a 3ª hipótese a partir da evidência coletada nessa checagem, não por
   eliminação especulativa.
3. **Nunca conserte só o sintoma**: antes de aplicar o fix (passo 5), cheque: "este é o ponto de
   origem do problema, ou ele entra aqui vindo de outro lugar?". Se o valor/estado já chega errado
   neste ponto — produzido por uma camada anterior (ex.: um `null` que devia ter sido validado ou
   preenchido antes) — suba a correção até a origem, não até o primeiro ponto onde o erro se
   manifestou. Este é um filtro rápido sobre a hipótese já escolhida no passo 2, não uma nova
   investigação; se a hipótese já aponta para a origem, siga direto.
4. **TDD** (ver `tdd-conventions.md` para a disciplina completa — bom teste, seams, anti-padrões,
   mocking): se for a primeira iteração (`i=1`) e os testes ainda não falharem para o bug relatado,
   escreva um teste de reprodução simples que quebre cobrindo a hipótese escolhida no passo 2 — uma
   fatia por vez (vertical slice), nunca todos os cenários de uma vez. Refactor não é parte deste
   ciclo: achados de arquitetura/refatoração ficam para o `code-review`, despachado depois pelo
   `ship`. Só altere o código do produto após o teste estar vermelho.
5. **KISS/YAGNI**: aplique a menor alteração atômica que faz o teste passar — sem refatoração
   especulativa fora de escopo.
6. Commit: `fix: <descrição curta do fix>`
7. Atualize o status file
8. Continue para a próxima iteração

### 4 — Após N=5 falhas (Handover de Falha)

**Pare aqui — não inicie uma 6ª iteração.** Mesmo que o próximo fix pareça óbvio ou quase certo, o
orçamento estourado deve virar handover, não mais uma tentativa por conta própria.

1. Atualize o status file com `Status: FAILED_MAX_ITERATIONS`.
2. Crie `FAIL_ANALYSIS.md` no root do worktree:

```markdown
# Handover de Falha — Vetor

O agente de correção automática falhou após 5 iterações.

## Detalhes
* **Módulo**: <módulo>
* **Comando de Teste**: `<comando-de-teste>`

## Último Erro de Teste
```
<erro bruto ou resumo do erro obtido na última iteração>
```

## Hipóteses Consideradas
1. Iteração 1: <hipótese escolhida> — <refutada | ainda não avaliada>
2. Iteração 2: <hipótese escolhida> — <refutada | ainda não avaliada>

## Fixes Tentados (Commits locais)
1. <fix commit 1>
2. <fix commit 2>

## Próximo Passo Sugerido (Humano)
<análise concisa da causa provável e recomendação de correção manual>
```

**Pare.** Não crie PR, não faça push — o worktree fica intacto para inspeção.

---

## O que este skill NÃO faz

- **Não cria worktree** — espera que ele já exista (via `worktree-create` ou manualmente)
- **Não faz push** — o código fica local no worktree
- **Não cria PR** — isso é responsabilidade do `ship`
- **Não resolve conflitos de merge** — se houver conflito com a branch default, reporte e pare

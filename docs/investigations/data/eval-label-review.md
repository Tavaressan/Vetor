# Label review: cases that fail for both profiles

For each case, answer **fair**, **partly** or **unfair**: could a competent engineer, reading only the issue text, reasonably be expected to satisfy the failing hidden check? Write the answer after `Your label:`. Unfair cases will be dropped from the set; partly ones get explicit criteria.

The agents' own diffs were not kept (their worktrees are removed after each run), so only changed-file counts exist. Hidden tests are the test changes of the original fix commit.


## cd7fe3e60bc6: fix(hooks): pushDestination() para no fim da linha do comando (#124)

- Issue #123: **bug(hooks): pushDestination() em safety-check.ts não para em quebra de linha — falso positivo de push bloqueado**
- Failing hidden check(s): issue #123 (review): git push com continuação de linha (\) para master continua bloqueado
- Tests added by the original fix: 4 (files: scripts/safety-check_test.ts)

<details><summary>Issue text (as of today)</summary>

**Tipo:** bug
**Skill/arquivo afetado:** `scripts/safety-check.ts` (`pushDestination`)

## Evidência

Sessão real: comando Bash de múltiplas linhas, com `git push -u origin chore/bump-0.5.2` seguido, em linhas subsequentes do mesmo bloco, de um `gh pr create --title ... --body ... --base master`. O safety hook bloqueou com:

```
ERROR: Push to protected branches (main, master, production) is prohibited by Vetor Safety Hook.
```

Mas o push era para `chore/bump-0.5.2`, não para `master` — o bloqueio era um falso positivo.

## Causa

Em `scripts/safety-check.ts`:

```ts
function pushDestination(command: string): string | null {
  const push = command.match(/git push[^&|;]*/)?.[0];
  if (!push) return null;

  const last = push.trim().split(/\s+/).pop();
  if (!last || last.startsWith("-")) return null;
  return last.split(":")[0];
}
```

O regex `git push[^&|;]*` para apenas em `&`, `|` ou `;` — mas **não em quebra de linha** (`\n`). Como o Bash tool recebe o comando inteiro como uma única string multi-linha, quando `git push` é seguido de outras linhas no mesmo bloco (comum em scripts com múltiplos comandos separados por `\n`, sem `&&`), o match consome tudo até o próximo `&`/`|`/`;` — que pode estar bem mais adiante, inclusive dentro de um heredoc. No caso observado, o último token capturado (`.pop()` do split por espaço) acabou sendo `master`, vindo de `--base master` no `gh pr create` de uma linha completamente posterior e não relacionada ao push.

## Impacto

Falso positivo: pushes legítimos para branches não-protegidas são bloqueados sempre que o comando `git push` aparece em um bloco multi-linha cujo conteúdo *subsequente* (mesmo sem relação com o push) termina em `main`, `master` ou `production` antes do próximo separador `&`/`|`/`;`. Isso é surpreendente e difícil de diagnosticar — o erro cita "protected branches" mas o branch de destino real nunca é master.

Contorno usado na sessão: isolar o `git push` em uma chamada de Bash própria, sem outros comandos na mesma string.

## Sugestão de fix

Fazer o regex também parar em quebra de linha, ex.: `/git push[^&|;\n]*/` (ou usar `.split(/\r?\n/)` e aplicar o match linha a linha). Também vale considerar ancorar a busca ao início de uma linha/comando (`^` com flag `m`) para não capturar `git push` embutido no meio de outro texto.

## Critério de aceite

- [ ] `pushDestination()` não captura conteúdo além da própria linha do comando `git push`
- [ ] Teste de regressão: comando multi-linha com `git push orig
...[truncated]

</details>

<details><summary>Added test lines</summary>

```ts
Deno.test("issue #123: git push multi-linha para branch não-protegida não é bloqueado por menção a branch protegida em outra linha", async () => {
Deno.test("issue #123: git push direto para master continua bloqueado (sem regressão)", async () => {
Deno.test("issue #123: git push para master combinado com && continua bloqueado (sem regressão)", async () => {
Deno.test("issue #123 (review): git push com continuação de linha (\\) para master continua bloqueado", async () => {
```
</details>

Your label:


## 022e29550f13: fix(checks): sync-root na default branch e safe-remove-worktree sem falso uncommitted work

- Issue #322: **bug(vetor-checks): sync-root não faz nada quando o root já está na branch default e a onda seguinte nasce defasada**
- Failing hidden check(s): safe-remove-worktree não alega uncommitted work quando o git desregistra mas falha ao apagar o diretório — issue #324
- Tests added by the original fix: 2 (files: scripts/tests/vetor-checks_test.ts)

<details><summary>Issue text (as of today)</summary>

**Tipo:** bug
**Skill/arquivo afetado:** `scripts/vetor-checks.sh` (`sync-root`), `skills/worktree-ship/SKILL.md` §11, `skills/issue-coordinator/SKILL.md` (Fase 4/7)

**Evidência:** Depois do merge de um PR, `vetor-checks.sh sync-root` foi rodado com o root já em `master`. Não imprimiu nada e o root seguiu no commit antigo: `git status -sb` mostrava `behind 1` (local `f448430`, origin `2b706fa`). Foi preciso `git pull --ff-only` manual. No código, a linha 180 faz `exit 0` quando a branch atual já é a default, então o `git pull` da linha 195 só roda depois de trocar de branch.

**Descrição:** O §11 do worktree-ship e a Fase 7 do coordinator dizem que o `sync-root` "sincroniza com a branch default", mas no caso normal (root já na default) ele é um no-op. Como `isolation: "worktree"` cria o worktree a partir do HEAD local do root (ver #244), a onda seguinte nasce defasada em relação a `origin/<default>`. A Fase 4 pede `git fetch && git log origin/<default> -1`, mas isso só olha o remoto, não força o root local a alcançá-lo. Relacionada a #244, cuja causa era outra (sync-root bloqueado por mudanças locais).

**Sugestão de fix:** Quando o root já estiver na default e limpo, fazer `git fetch` + `git merge --ff-only origin/<default>` (avisando se divergir). No coordinator, exigir HEAD local == `origin/<default>` antes de despachar a onda seguinte.

---
🤖 Gerado por `/retro` — sessão em um projeto Next.js de portfólio (issue-coordinator, ondas O_1)

</details>

<details><summary>Added test lines</summary>

```ts
Deno.test({
Deno.test("sync-root faz fast-forward quando o root já está na branch default e defasado — issue #322", async () => {
```
</details>

Your label:


## 0f1446d17f5b: feat(safety-check): bloqueia comandos git destrutivos genéricos incondicionalmente (#200)

- Issue #184: **Bloquear comandos git destrutivos genéricos no safety-check.ts**
- Failing hidden check(s): issue #184 (review PR #200): git reset --hard com continuação de linha (\) continua bloqueado
- Tests added by the original fix: 9 (files: scripts/tests/safety-check_test.ts)

<details><summary>Issue text (as of today)</summary>

## Problem Statement

O safety-check.ts já é um hook robusto contra os riscos específicos de worktree paralelo (issue #63,
#94, #114), mas não tem nenhuma defesa em profundidade contra comandos git destrutivos genéricos que
descartariam trabalho não commitado se executados por engano — em qualquer sessão, não só dentro de
worktree. Não é um gap ativo conhecido (nenhuma das issues rastreadas #94/#63/#95/#121/#156/#157/#160/
#81 menciona esse vetor de risco), mas é defesa barata de adicionar.

Âncora: `scripts/safety-check.ts` `checkBash` (linhas 118-143) — hoje bloqueia só push para branch
protegida e push/PR de worker não-GREEN. Não há checagem de `git reset --hard`, `git clean -f`,
`git branch -D` ou `git checkout .`. Fonte de inspiração: `misc/git-guardrails-claude-code` de Matt
Pocock — hook PreToolUse que bloqueia esses 4 comandos genericamente.

## Solution

Adicionar ao `checkBash` (linha 118) uma checagem adicional que bloqueia incondicionalmente `git reset
--hard`, `git clean -f` (e variantes com `-f` combinado, ex. `-fd`, `-xdf`), `git branch -D` e `git
checkout .` — confirmado por grep que nenhum script/skill/agente do próprio Vetor usa esses 4 comandos
hoje (sem risco de quebrar fluxo legítimo interno).

## Implementation Decisions

1. **Novo regex de detecção**, seguindo o mesmo padrão de ancoragem já usado em
   `WORKER_GATE_COMMAND_RE` (linha 116) — só casa no início do comando ou logo após um separador de
   shell (`&&`, `||`, `;`, `|`), nunca em qualquer posição da string, pela mesma razão documentada na
   issue #161 (evitar falso positivo com o texto aparecendo dentro de heredoc/echo/grep):
   ```ts
   const DESTRUCTIVE_GIT_RE = /(?:^|&&|\|\||;|\|)\s*git\s+(reset\s+--hard|clean\s+-[a-z]*f[a-z]*|branch\s+-D|checkout\s+\.\s*$)/;
   ```
2. **Bloqueio incondicional**, sem depender de `wt?.isLinked` ou status file — ao contrário do gate de
   push (linha 128, que só se aplica dentro de worktree linkado), este check vale em qualquer sessão,
   já que o risco (perda de trabalho não commitado) independe de estar em worktree.
3. **Mensagem de erro** segue o padrão de `blocked()` já usado (linha 78-81), citando o trecho do
   comando que casou, igual ao gate de push (linha 139).
4. **Sem exceção configurável.** Diferente do gate de push (que libera quando `status === "GREEN"`),
   este bloqueio é sempre ativo — não há caso legítimo identificado no próprio Vetor que precise desses
   4 comandos (confirmado por grep antes de propor esta issue).

## T
...[truncated]

</details>

<details><summary>Added test lines</summary>

```ts
Deno.test("issue #184: git reset --hard é bloqueado incondicionalmente, mesmo fora de um worktree", async () => {
Deno.test("issue #184: git clean -f* é bloqueado incondicionalmente", async () => {
Deno.test("issue #184 (review PR #200): git clean -xdf/-df (flag -f em qualquer posição do combinado) é bloqueado", async () => {
Deno.test("issue #184 (review PR #200): git reset --hard com continuação de linha (\\) continua bloqueado", async () => {
Deno.test("issue #184: git branch -D é bloqueado incondicionalmente", async () => {
Deno.test("issue #184: git checkout . é bloqueado incondicionalmente", async () => {
Deno.test("issue #184: git checkout .github (não é 'git checkout .' literal) não é bloqueado — sem falso positivo", async () => {
Deno.test("issue #184: heredoc/echo contendo o texto 'git reset --hard' como conteúdo não dispara o bloqueio (sem falso positivo de ancoragem)", async () => {
Deno.test("issue #184: comandos git não-destrutivos equivalentes continuam liberados (sem regressão)", async () => {
```
</details>

Your label:


## 7579acec70c7: fix(hooks): segunda camada contra cwd contaminado entre workers paralelos (#63) (#66)

- Issue #63: **bug(hooks): cwd contaminado entre workers paralelos faz safety-check.ts resolver o worktree errado**
- Failing hidden check(s): cwd contaminado: mesmo agent_id, worktree diferente na segunda chamada é bloqueado — issue #63
- Tests added by the original fix: 3 (files: scripts/safety-check_test.ts)

<details><summary>Issue text (as of today)</summary>

## Descrição

Durante uma sessão do `issue-coordinator` com 5 `vetor:issue-worker` despachados em paralelo (sem `isolation:"worktree"` nativo — workaround manual para a issue #47), dois workers diferentes relataram, de forma independente, o mesmo sintoma: `scripts/safety-check.ts` (hook `PreToolUse`, matcher `Edit|Write`/`Bash`) resolveu o `cwd` do worker para o **worktree de outro worker ativo na mesma sessão**, não o seu próprio, bloqueando `Edit`/`Write` legítimos dentro do próprio diretório de trabalho.

Isso é mais grave que o cenário coberto pela issue #57 (cwd resolvendo para a raiz do projeto): aqui o cwd resolve para um worktree *real e válido*, só que de outro agente — então o guard de `isLinked` (que resolve #57) não pega esse caso, porque `wt.isLinked` é `true`, só que para a branch errada.

## Evidência (empírica, sessão real — 2026-07-20)

- **`worker-56-status-verify`** (branch `fix/56-worker-status-verify`): `Edit`/`Write` legítimos dentro do próprio worktree foram bloqueados porque `safety-check.ts` resolveu `wt` para o worktree `antigravity-parity` (de `worker-40-antigravity`, outro worker ativo na mesma sessão). Contornou escrevendo via `Bash`+heredoc (que não passa pela mesma checagem de write-path).
- **`worker-44-prepare-worktree`** (branch `fix/44-prepare-worktree-hook-fixes`): relatou o mesmo padrão — `PreToolUse` bloqueou duas de suas próprias edições dizendo que o cwd resolvia para o worktree de outros workers ativos (`detect-modules-fix`, depois `antigravity-parity`) — nunca o seu, apesar de `pwd`/`git rev-parse` confirmarem o diretório correto. Contornou da mesma forma (`Bash`+heredoc).
- Adicionalmente, o `issue-coordinator` da mesma sessão encontrou uma escrita órfã na **raiz** do projeto (não em nenhum worktree) duplicando exatamente o fix que `worker-40-antigravity` aplicou no seu próprio worktree — reprodução ao vivo do cenário original da #57, no mesmo lote de workers paralelos.

## Hipótese (não confirmada)

O `cwd` recebido pelo hook `PreToolUse` (campo `cwd` do `HookInput`) pode estar sendo entregue de forma inconsistente pelo harness quando múltiplos subagentes rodam em paralelo na mesma sessão — possivelmente um problema de isolamento/contaminação de estado entre processos concorrentes, não um bug de lógica em `resolveWorktree`/`isWriteAllowed` (que já foram corrigidos e testados para os casos de cwd=raiz e cwd=fora-do-worktree-esperado na #57, mas assumem implicitamente que o `cwd` recebido é o do próprio worker).

#
...[truncated]

</details>

<details><summary>Added test lines</summary>

```ts
Deno.test("cwd contaminado: mesmo agent_id, worktree diferente na segunda chamada é bloqueado — issue #63", async () => {
Deno.test("cwd contaminado: mesmo agent_id e mesmo worktree em chamadas repetidas continua liberado", async () => {
Deno.test("cwd contaminado: sem agent_id no payload, a checagem de binding não se aplica (sem regressão)", async () => {
```
</details>

Your label:


## 7ea4635fb29d: fix(safety): seguranca de push ancorado e deteccao de worktree linkado (#488, #490) (#508)

- Issue #488: **fix(safety): push para branch protegida com flag depois do destino não é bloqueado**
- Failing hidden check(s): issue #488: o texto 'git push origin main --force' como conteúdo não é um push; resolveWorktree: subdiretório do checkout principal não é worktree linkado (issue #490)
- Tests added by the original fix: 18 (files: scripts/tests/safety-check-antigravity_test.ts, scripts/tests/safety-check_test.ts, scripts/tests/safety-policy_test.ts, scripts/tests/status_test.ts)

<details><summary>Issue text (as of today)</summary>

## Descrição
`pushDestination` (hoje em `scripts/safety-check.ts`; depois da #476, em `scripts/lib/safety-policy.ts`) pega o último token do `git push` e retorna `null` quando ele é uma flag:

```ts
const last = push.trim().split(/\s+/).pop();
if (!last || last.startsWith("-")) return null;
```

Por isso `git push origin main --force` (e `git push origin master -u`) não é bloqueado como push para branch protegida. Isso já vale hoje para o hook do Claude Code. O runner Node do Antigravity, removido pela #476, pulava as flags finais e bloqueava esse caso; com a política compartilhada, o Antigravity herda o mesmo comportamento do Claude Code.

Achado pelo worker da #476 em 2026-10-23, conferido no código do master `0233614`.

## Escopo
1. Ignorar as flags (`-x`, `--xxx`, `--xxx=valor`) ao identificar o destino do `git push`, em qualquer posição.
2. Testes para `git push origin main --force`, `git push origin master -u`, `git push --force origin main` e `git push origin feature --force` (este continua liberado).

## Critério de aceite
- [ ] Push com flag depois do destino protegido é bloqueado nos hooks do Claude Code e do Antigravity, que compartilham a política.
- [ ] Push de branch não protegida com flag continua liberado.
- [ ] `deno task test` verde.

## Contexto
Âncora: `scripts/lib/safety-policy.ts` (`pushDestination`), após o merge da #476.
Relacionada: #476.
Módulo: hooks (safety)
Seam de Teste: `evaluateShellCommand` e os testes de `safety-check` e `safety-check-antigravity`

---
🤖 Gerado com [Claude Code](https://claude.com/claude-code)

</details>

<details><summary>Added test lines</summary>

```ts
Deno.test("bloqueia push para branch protegida com flag depois do destino (issue #488)", async () => {
Deno.test("permite push para branch não protegida com flag depois do destino (issue #488)", async () => {
Deno.test("issue #488: git push para branch protegida com flag depois do destino é bloqueado", async () => {
Deno.test("issue #488: git push de branch não protegida com flag depois do destino continua liberado", async () => {
Deno.test("issue #490: push a partir de um subdiretório do checkout principal não cai no gate de worker não-GREEN", async () => {
Deno.test("issue #490: push a partir de um subdiretório de worktree linkado não-GREEN continua bloqueado", async () => {
Deno.test("issue #488: flag depois do destino protegido é bloqueada", async () => {
Deno.test("issue #488: flag antes do destino protegido continua bloqueada", async () => {
Deno.test("issue #488: o destino de um refspec origem:destino é o lado direito", async () => {
Deno.test("issue #488: o valor de uma flag em token separado não esconde o destino", async () => {
Deno.test("issue #488: redirecionamento depois do destino não esconde o destino", async () => {
Deno.test("issue #488: qualquer refspec protegido bloqueia, não só o último", async () => {
```
</details>

Your label:


## 853deb89b1ac: fix(scripts): debug-scan false positive for console.log(JSON.stringify(...)) in CLI wrappe

- Issue #245: **enhancement(scripts): debug-scan falso positivo em console.log(JSON.stringify(...)) de CLI wrappers**
- Failing hidden check(s): debug-scan detecta it.only na mesma linha de console.log(JSON.stringify(...)) — issue #245
- Tests added by the original fix: 3 (files: scripts/tests/vetor-checks_test.ts)

<details><summary>Issue text (as of today)</summary>

**Tipo:** enhancement
**Skill/arquivo afetado:** `scripts/vetor-checks.sh` (subcomando `debug-scan`), consumido por `skills/worktree-ship/SKILL.md` §4.b

**Evidência:** Em pelo menos 2 PRs de uma mesma sessão de `worktree-ship`, `debug-scan` sinalizou `console.log(JSON.stringify(...))` como "padrão de debug/teste exclusivo" e bloqueou o push, num CLI wrapper (`scripts/knowledge-doc.ts`, `scripts/detect-design-mode.ts`) cuja saída documentada e intencional é imprimir um JSON no stdout — mesmo padrão já usado por `scripts/detect-project.ts`, que não está na lista de exclusões atual do `debug-scan` (`':!scripts/vetor-checks.sh' ':!scripts/tests/vetor-checks_test.ts' ':!skills/**/*.md' ...`).

**Descrição:** O heurístico atual (`grep -nE 'console\.log|var_dump|fit\(|fdescribe\(|it\.only'`) não distingue "debug esquecido" de "CLI que imprime JSON como contrato de saída para uma skill em prosa consumir" — gerando fricção repetida que exige julgamento manual toda vez que um novo CLI wrapper é criado seguindo o próprio padrão estabelecido pelo repositório, com risco real de um worker menos cauteloso remover a saída legítima do CLI só para "passar" no scan, quebrando o contrato que a skill documenta.

**Sugestão de fix:** Refinar o padrão do grep para não sinalizar a assinatura específica `console\.log\(JSON\.stringify\(` (saída estruturada, quase sempre intencional em CLIs deste repositório), mantendo a detecção para `console.log("...")` com string literal solta — ou adicionar arquivos `scripts/*.ts` cujo nome comece com `detect-` ou termine em `-doc`/`-cli` a uma lista de exceção, análoga à já existente para `vetor-checks.sh` e `skills/**/*.md`.

---
🤖 Gerado por `/retro` — sessão em Vetor (issue-coordinator, worktree-ship)

</details>

<details><summary>Added test lines</summary>

```ts
Deno.test("debug-scan aceita console.log(JSON.stringify(...)) como saída de CLI — issue #245", async () => {
Deno.test("debug-scan continua detectando console.log com string solta — issue #245", async () => {
Deno.test("debug-scan detecta it.only na mesma linha de console.log(JSON.stringify(...)) — issue #245", async () => {
```
</details>

Your label:


## 8b5de100ce6b: fix(vetor-checks): validar formato numérico de issue# em script, não em prompt (#49)

- Issue #42: **fix(vetor-checks): validar formato numérico de issue# em script, não em prompt**
- Failing hidden check(s): validate-issue-ref rejeita valores não-numéricos; validate-issue-ref rejeita valores vazios
- Tests added by the original fix: 6 (files: scripts/lib/vetor_checks_test.ts)

<details><summary>Issue text (as of today)</summary>

## Descrição
`skills/worktree-create/SKILL.md` (linhas 18-23) documenta `[issue#]` como "número inteiro da issue GitHub", mas a validação em §1 (linhas 29-43) só cobre `<type>` e `<slug>` — nunca checa o formato do `issue#`. Um feature-id de outro framework (ex. `016-bdd`, do Reversa) pode vazar despercebido para o nome da branch e para comandos `gh` subsequentes, causando a confusão feature-id vs. issue# do GitHub.

Adicionar um subcomando `validate-issue-ref <valor>` a `scripts/vetor-checks.sh` (mesmo padrão determinístico já usado por `in-worktree` e `migrations` nesse script) que retorna exit 1 com mensagem clara em stderr se `<valor>` não for um inteiro positivo. Trocar a §1 de `worktree-create` para invocar esse script em vez de "verificar" o argumento em prosa.

## Critério de aceite
- [ ] `vetor-checks.sh validate-issue-ref 016-bdd` retorna exit 1 com mensagem clara
- [ ] `vetor-checks.sh validate-issue-ref 42` retorna exit 0
- [ ] `worktree-create` §1 invoca o script em vez de reimplementar a checagem em prosa
- [ ] Teste automatizado do script cobrindo valor não-numérico (exit 1) e inteiro (exit 0)

## Contexto
Âncora: `skills/worktree-create/SKILL.md:18-23,29-43` + `scripts/vetor-checks.sh` (padrão de checagem determinística já usado por 3 skills). Motivado por relatório de analytics de uso do Claude Code apontando confusão recorrente entre feature-id de framework e número de issue GitHub.
Módulo: scripts

---
🤖 Gerado por `/backlog` — [Claude Code](https://claude.ai/code)

</details>

<details><summary>Added test lines</summary>

```ts
Deno.test("validate-issue-ref rejeita valores não-numéricos", async () => {
Deno.test("validate-issue-ref aceita inteiros positivos", async () => {
Deno.test("validate-issue-ref aceita inteiros grandes", async () => {
Deno.test("validate-issue-ref rejeita zero", async () => {
Deno.test("validate-issue-ref rejeita inteiros negativos", async () => {
Deno.test("validate-issue-ref rejeita valores vazios", async () => {
```
</details>

Your label:

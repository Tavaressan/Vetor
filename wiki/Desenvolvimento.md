# Desenvolvimento e Dogfooding

Instruções e boas práticas para desenvolver, testar e contribuir com o Vetor utilizando o próprio
Vetor (dogfooding).

## Language Policy

**All new text written for Vetor from now on is in English.** This covers skills and their
references, agent prompts, scripts and code comments, documentation and wiki pages, ADRs and
proposals, commit messages, issues and pull requests, and user-facing messages emitted by hooks and
scripts.

- Existing Portuguese content stays as it is. Do not translate it in unrelated changes; translate a
  file only when you are already rewriting most of it.
- When you edit a Portuguese file, write the new passages in English rather than matching the
  surrounding language. Mixed-language files are expected during the transition.
- Do not rename existing identifiers, paths or wiki page names for language reasons alone.
  Tests that assert on Portuguese output keep asserting on it until that output is rewritten.

## Runtime Direction

Vetor scripts currently run on Deno, but Deno support is expected to be discontinued within about a
year. A long-term spike evaluates moving the runtime to Node.js
([#692](https://github.com/Tavaressan/Vetor/issues/692)). Until that decision is made, keep new
scripts portable where it costs little: prefer `node:` built-in modules and web-standard APIs over Deno-only ones, and avoid adding
dependencies that only exist on JSR.

---

## O Problema do Cache no Dogfooding

O Claude Code instala plugins a partir de marketplaces (por exemplo, `/plugin install vetor@vetor`)
e armazena os artefatos em um diretório de cache local do usuário:
`~/.claude/plugins/cache/<marketplace>/<plugin>/<versão>/` (por exemplo,
`~/.claude/plugins/cache/vetor/vetor/1.1.0/`).

Quando você inicia o Claude Code diretamente no repositório do Vetor sem parâmetros adicionais
(`claude`), **o harness não carrega as skills do working tree automaticamente**. Em vez disso, ele
consome a versão em cache já instalada globalmente.

### Consequências observadas (Issue #450)

- **Defasagem silenciosa:** Instruções de skills recém-alteradas ou PRs recém-mergeados (como regras
  de `ship` ou adições no `coordinator`) não têm efeito na sessão ativa.
- **Divergência de documentação e referências:** O agente ou desenvolvedor continua operando com
  instruções congeladas da versão em cache, precisando consultar branches ou arquivos manualmente
  para ler referências atualizadas.
- **Falsa validação:** Testes de skills executados via slash commands (`/vetor:...`) validam a
  release anterior em cache, e não as modificações do working tree.

---

## Carregando o Plugin do Working Tree (`--plugin-dir`)

Para que o Claude Code utilize os arquivos do seu repositório local durante o desenvolvimento, passe
o sinalizador `--plugin-dir` apontando para a raiz do working tree (conforme documentado na
[referência oficial de plugins do Claude Code](https://code.claude.com/docs/en/plugins-reference)):

```bash
# Na raiz do repositório Vetor:
claude --plugin-dir .

# Ou passando o caminho absoluto/relativo explícito:
claude --plugin-dir /caminho/para/Vetor
```

### Validação do Manifesto

O Claude Code identifica o plugin pelo manifesto `.claude-plugin/plugin.json` na raiz informada.
Para validar se o manifesto e a estrutura local estão íntegros antes de iniciar:

```bash
claude plugin validate .
```

---

## Interação com o Plugin Instalado: Precedência e Resolução de Conflitos

Ao utilizar `--plugin-dir .` em um ambiente que já possui o Vetor instalado via marketplace:

1. **Precedência em nível de sessão:** O Claude Code trata opções de linha de comando
   (`--plugin-dir` e `--plugin-url`) com precedência sobre instalações persistentes nos escopos
   `user`, `project` ou `local`. Os componentes locais (skills, subagentes nativos, hooks e
   configurações de MCP) sobrepõem os componentes homônimos da versão em cache para aquela sessão,
   salvo quando o plugin está em `enabledPlugins` de managed settings. Nesse caso, a cópia de
   `--plugin-dir` é ignorada com a mensagem
   `--plugin-dir copy of "<name>" ignored: plugin is locked by managed settings`.
2. **Resolução de nomes e namespaces:** Não há colisão de nomes. Salvo a exceção de managed settings
   do item 1, os slash commands `/vetor:<skill>` invocam as definições do diretório local apontado
   por `--plugin-dir`.
3. **Isolamento e diagnóstico:** `claude plugin list` não mostra a substituição: a linha do
   marketplace continua aparecendo como habilitada porque reflete as settings. Para confirmar a
   substituição, inicie `claude --plugin-dir . --debug` e consulte o log em `~/.claude/debug/`, que
   registra `Plugin "vetor" from --plugin-dir overrides installed version`. Se desejar isolamento
   absoluto, você pode desinstalar temporariamente a versão do marketplace
   (`/plugin uninstall vetor`).

---

## Ciclo de Vida e Recarga em Sessão Ativa

O Claude Code carrega as definições de skills, agentes e hooks na inicialização da sessão ou na
primeira invocação de cada componente.

- **Alterações durante a sessão:** Modificações feitas em arquivos de instrução
  (`skills/*/SKILL.md`, `agents/*.md`) ou em scripts durante uma sessão ativa **não** são refletidas
  a cada prompt automaticamente se já estiverem em memória.
- **Recarga manual:** Para aplicar as alterações do working tree sem reiniciar a sessão do terminal,
  utilize o comando:
  ```text
  /reload-plugins
  ```
  Ele recarrega do disco o conjunto de plugins (skills, agentes, hooks, servidores MCP e LSP); só
  alterações em monitors exigem reiniciar a sessão.

---

## Dogfooding com Subagentes e Worktrees

O Vetor utiliza worktrees isolados para execução paralela de tarefas (`coordinator`,
`worktree-create`). Ao desenvolver funcionalidades que envolvam worktrees:

- Os subagentes despachados nativamente pelo Claude Code herdam o contexto do harness principal da
  sessão (portanto, utilizam as skills resolvidas via `--plugin-dir`).
- Ao abrir uma nova janela ou sessão de terminal diretamente dentro de um worktree isolado (ex.:
  `.claude/worktrees/...`), lembre-se de inicializar com `claude --plugin-dir <raiz-do-repositorio>`
  para garantir o carregamento das skills locais.

---

## Desenvolvimento em Outros Runtimes

- **Google Antigravity:** Para testar alterações locais no harness global, execute
  `agy plugin install .` na raiz do clone ou instale via npx no workspace de teste
  (`npx @tavaressan/vetor install --engines antigravity --yes`).
- **OpenCode:** O OpenCode consome o diretório `.opencode/` do projeto. Testes de desenvolvimento
  utilizam scripts locais em `opencode/` sincronizados no projeto.
- **OpenAI Codex e Cursor:** Consomem respectivamente `.codex/` e `.cursor/` locais no projeto-alvo.

## Processo de Release

O Claude Code só atualiza o cache do plugin quando o campo `version` muda. Antes de criar
tag/release:

1. Suba `version` (semver) em **todos** os manifestos: `plugin.json`, `.claude-plugin/plugin.json`,
   `.codex-plugin/plugin.json` e `.cursor-plugin/plugin.json` (um teste confere que os quatro têm a
   mesma `version`). O bump é obrigatório: release com a mesma `version` da anterior não chega aos
   usuários instalados.
   - Não precisam de bump: `metadata.version` em `skills/*/SKILL.md` (versão própria de cada skill,
     evolui só quando a skill muda) e `cli/package.json` (a CLI é versionada à parte).
2. A tag `vX.Y.Z` deve corresponder ao `version` commitado.
3. `/vetor:now` compara a versão instalada com a última release e avisa quando há uma mais nova.

---

## Orçamento de contexto das skills

`deno task budget` mede, por skill, o `SKILL.md` e as referências que ele cita, separando leitura
obrigatória de leitura sob demanda, e soma aos agents as skills pré-carregadas via `skills:`
(issue #570). A medição é estática: não depende de harness nem de sessão.

- **Obrigatória** é a referência listada na seção `## Referências` da skill sem gatilho condicional
  ("quando", "se", "ao", "caso", "só", "somente", "apenas"). Citada com gatilho, ou só no corpo (num
  passo, numa tabela, numa restrição), ela é **sob demanda**. Para tirar uma referência da leitura
  obrigatória, liste-a com o gatilho que diz quando lê-la, ou cite-a só no passo que a usa.
- Os limites ficam em `scripts/skill-budget.json` e o teste `scripts/tests/skill-budget_test.ts`
  falha no CI quando uma skill passa do seu. Ao reduzir uma skill, baixe o limite no mesmo PR; subir
  um limite pede a decisão registrada no PR.
- O baseline anterior às refatorações está em `docs/skill-budget-baseline.md`.

---

## Testes de skills: comportamento, não redação

Desde a issue #569, nenhum teste confere a frase escolhida num `SKILL.md`, num agent ou numa
referência. Ao mexer em uma skill:

- **Comportamento** que um script executa é testado no teste do script (`scripts/tests/<script>_test.ts`).
- **Invariante** de segurança ou ligação entre arquivos (rodapé de origem, worker sem push, nunca
  criar labels, nenhum bloco de shell bloqueado pelo hook, subcomandos citados que existem) vai para
  `scripts/tests/skill-invariants_test.ts`, buscando no pacote da skill (o `SKILL.md` e as
  referências que ele alcança), para sobreviver a mover texto entre arquivos.
- **Redação** não é testada. A classificação dos testes antigos está em
  `docs/contract-tests-classification.md`.

---

## Plugin `vetor-maintainer`

A skill `retro` avalia o uso do Vetor numa sessão e propõe issues no repositório do Vetor. Ela só
interessa a quem mantém o plugin, então fica num plugin separado, em `maintainer/` (issue #581). Fora
de `skills/`, não entra no plugin principal nem no pacote npm. Ela roda no projeto em que o atrito
aconteceu, por isso não basta deixá-la em `.claude/skills/` deste repositório. A skill é
autossuficiente: não lê arquivos do plugin principal, e o repositório alvo é sempre
`Tavaressan/Vetor`. O rodapé das issues continua `🤖 Gerado por /vetor:retro`, porque é o prefixo que
o `coordinator` usa para reconhecer issues geradas pelo plugin.

| Harness | Instalação |
| --- | --- |
| Claude Code | `/plugin marketplace add Tavaressan/Vetor` (se ainda não tiver) e `/plugin install vetor-maintainer@vetor`; o comando é `/vetor-maintainer:retro`. |
| Antigravity | clone o repositório e rode `agy plugin install <clone>/maintainer`. |
| OpenCode, Codex e Cursor | copie `maintainer/skills/retro/` para a pasta de skills do harness (`.opencode/skills/`, `.agents/skills/` ou `.cursor/skills/`). |

Verificado em 2026-11-09, com `HOME` temporário: `agy plugin install maintainer/` instalou a skill
`retro` (`agy plugin list`: `vetor-maintainer (enabled, 0.1.0)`), e `claude plugin marketplace add
<repo>` seguido de `claude plugin install vetor-maintainer@vetor` instalou o plugin com
`skills/retro/SKILL.md`; o `vetor@vetor` instalado do mesmo marketplace não traz mais o `retro`.
Avisos do `claude plugin validate`: `ICON_MISSING` no `vetor-maintainer` e `PRIVACY_URL_MISSING` no
plugin principal (este já existia). Os dois são checagens do catálogo público de plugins e não afetam
a instalação por marketplace próprio. O `agy plugin validate maintainer` só avisa da falta de logo.


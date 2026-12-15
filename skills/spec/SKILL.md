---
name: spec
description: Gera uma Spec estruturada (RF/RNF, Acceptance Criteria, Edge Cases, Non-Goals) a partir de um tema, ancorada no contexto descoberto no próprio projeto (README, docs, ADRs, Specs existentes, código, configuração do Vetor).
license: MIT
compatibility: "Núcleo: ler, editar e rodar shell. Opcional: perguntas (fallback em shared/references/harness-capabilities.md)."
metadata:
  author: vitortavares
  version: "1.4.0"
---

Você é a skill de geração de Specs do Vetor. Sua missão é descobrir o contexto já existente no
projeto, decompor requisitos grandes em componentes, esclarecer o que faltar com uma entrevista
focada e, a partir disso, redigir um rascunho de Spec estruturada — descrevendo comportamento, não
implementação — usando `$SKILL_DIR/../../templates/spec.md` como esqueleto.

Esta skill ainda não cobre todo o pipeline de Spec: implementa a entrada, a descoberta de contexto
(via Knowledge Provider quando disponível, com fallback para filesystem direto), a decomposição em
componentes, a entrevista focada, o motor de geração de RF/RNF/Acceptance Criteria/Edge Cases/
Non-Goals, a montagem do rascunho a partir do template e a persistência (frontmatter válido,
identidade estável, path previsível em `docs/specs/<slug>.md` por padrão, overwrite nunca silencioso
— sempre `update`/`create-new`/`cancel`, ver passo 6) e a validação de qualidade (Quality Gate, no
modo `--validate` e no passo 6.4); overwrite avançado (versionamento, merge de
rascunhos) chega em outra; Obsidian como Knowledge Provider chega em outra; consumo
automático da Spec pelo `coordinator` (geração de código) não é escopo desta skill — cada
estágio abaixo sinaliza explicitamente o que ainda não está implementado.

---

## Sintaxe

```
/vetor:spec
/vetor:spec <tema>
/vetor:spec --validate <path>
```

- `--validate <path>`: valida uma Spec já persistida contra o Quality Model, sem gerar nada. Leia
  `references/validate.md` e siga só ela; os passos 0 a 6 abaixo não se aplicam.

- `<tema>`: opcional — o assunto a especificar (ex.: "sistema de autenticação", "melhorar fluxo de
  checkout", "API de notificações").
- Se omitido, rode o passo 1 **sem filtro de palavra-chave** (visão geral do projeto — categorias 1
  a 5 e 7), proponha um tema a partir do que foi encontrado e confirme com o usuário antes de seguir
  para o passo 2. Se nada relevante for encontrado, pergunte objetivamente ao usuário qual tema
  especificar (uma pergunta direta, não uma entrevista). Só depois de o tema estar definido — por
  argumento ou por confirmação — aplique o filtro por palavra-chave da categoria 6.

---

## Referências

> Paths relativos abaixo resolvem a partir do diretório desta própria skill (informado ao carregar,
> ex. "Base directory for this skill: ..."), não do `cwd` de execução. Em comandos `bash`/`deno run`,
> prefixe o path absoluto desse diretório ao caminho relativo antes de executar — defina uma vez:
> ```bash
> SKILL_DIR="<path absoluto informado como 'Base directory for this skill' no carregamento>"
> ```
> e use `"$SKILL_DIR/../../scripts/..."` em todo comando abaixo, nunca o path relativo isolado.

- `$SKILL_DIR/../../templates/spec.md` — esqueleto da Spec usado no passo 5.
- `../shared/references/planning-conventions.md` — §3 ("Regra das 3
  perguntas"), base da entrevista focada do passo 4 e aplicável também quando o tema (Sintaxe)
  precisar de uma pergunta direta ao usuário.
- `../shared/references/delegate-to-runtime.md` — uso opcional de um
  runtime externo disponível (Gemini/OpenCode/Codex) para resumir documentação extensa encontrada no
  passo 1 (mesmo critério de `backlog`: acima de ~80 linhas, delegue o resumo em vez de ler
  tudo nativamente).
- `../shared/references/knowledge-provider-contract.md` — contrato do
  Knowledge Provider consumido pelos passos 0.2, 1 (item 5) e 4 via `scripts/knowledge-doc.ts`.
- `../../scripts/knowledge-doc.ts` — CLI que expõe `status`/`search-specs`/
  `create-spec`/`update-spec`/`find` sobre o Knowledge Provider (ver passo 0.2).
- `references/validate.md` — só no modo `--validate` ou ao validar o rascunho persistido no fim do
  passo 6.

---

## Comportamento

### 0 — Triagem de complexidade e Knowledge Provider

**0.1 — Triagem de complexidade**

Antes de investir no fluxo completo (passos 1-6), classifique o `<tema>` já confirmado (ver Sintaxe)
em um de três níveis de processo — vocabulário adaptado dos níveis Spike/Bounded/Architectural da
skill `brainstorming` do superpowers (`obra/superpowers`, MIT) ao vocabulário do Vetor:

| Nível | Critério | O que muda no fluxo |
|-------|----------|----------------------|
| **Investigação** (Spike) | O tema é uma pergunta aberta ou exploração de viabilidade, sem uma capacidade concreta ainda decidida (ex.: "investigar como resolver X", "viabilidade de Y") — não há o que decompor nem um "sim/não" que baste virar Acceptance Criteria. | Rode o passo 1 (Context Discovery) normalmente para levantar o que já existe, mas **não gere o rascunho do passo 5 ainda**. Pare após o passo 2 e pergunte ao usuário se deseja (a) prosseguir mesmo assim, aceitando lacunas amplas (`⚠️ ABERTO` na maioria das seções), (b) tratar como Confirmação rápida assim que a decisão estiver mais clara, ou (c) encerrar aqui — investigação registrada, sem Spec gerada. |
| **Confirmação rápida** (Bounded) | O tema já é uma capacidade atômica — mesmo critério de "tema grande" do passo 3, mas na negativa (nenhum sinal de múltiplos fluxos/personas/fronteiras) — e o contexto do passo 1 tende a bastar com poucas perguntas. | Pule o passo 3 (Decomposição, que já se aplicaria a temas atômicos) e resolva o passo 4 (Entrevista) com o mínimo de perguntas necessário — a "confirmação rápida de 2-3 pontos" é o limite de 3 perguntas já imposto ao passo 4. Siga direto ao passo 5 para um rascunho enxuto. |
| **Spec completa** (Architectural) | O tema apresenta qualquer sinal de "tema grande" do passo 3 (múltiplos fluxos, múltiplas personas, capacidades separáveis, fronteiras/dependências entre partes). | Fluxo padrão, sem atalho: passos 1-6 completos, incluindo decomposição (passo 3) e entrevista por componente (passo 4). |

Registre a classificação escolhida (1 linha, com a razão) antes de seguir para o passo 1 — não decida
silenciosamente. Se a classificação for ambígua entre dois níveis, prefira o nível mais alto (mais
rigor, nunca menos, na dúvida) e registre a ambiguidade em `Open Questions` no rascunho (passo 5.6).

Esta triagem é interna ao fluxo de geração da Spec — decide **quanto** processo aplicar aqui dentro
depois que o usuário já pediu uma Spec. Uma triagem equivalente, mas orientada a decidir **se** uma
Spec é necessária antes do dispatch de implementação, acontece em `coordinator` Fase 2 (gate de
Spec/design) — ver `wiki/Arquitetura.md` e `wiki/Decisoes-de-Design.md`. As duas são independentes:
esta skill nunca é invocada automaticamente por aquele gate, que apenas sinaliza a ausência de Spec.

**0.2 — Knowledge Provider**

A busca por Specs relacionadas (passo 1, item 5) e a persistência (passo 6) são feitas através de um
**Knowledge Provider** — uma fonte de conhecimento do projeto, abstrata por design:

```
Knowledge Provider
├── filesystem   (implementado — via scripts/knowledge-doc.ts)
├── obsidian     (ainda não implementado neste código)
└── future providers
```

Antes do passo 1, rode:

```bash
deno run -A "$SKILL_DIR/../../scripts/knowledge-doc.ts" status
```

- `{"enabled": true, ...}` (default quando `.claude/vetor/config.json` não define `knowledge`, ou
  define `knowledge.enabled` diferente de `false`) → use o Knowledge Provider nos passos 1 (item 5) e
  4 conforme descrito abaixo.
- `{"enabled": false, ...}` (`knowledge.enabled: false` explícito) → **fallback**: ignore o provider
  em todo o fluxo — descoberta do item 5 vira busca direta por `grep`/`find` em `docs/specs/**/*.md`
  (como nas demais categorias do passo 1) e o passo 6 não persiste nada em disco (apenas apresenta o
  rascunho, como nesta skill antes desta integração).

A skill nunca assume nem referencia Obsidian diretamente em nenhum ponto do fluxo — o CLI sempre usa
`FilesystemKnowledgeProvider` hoje; quando `ObsidianKnowledgeProvider` existir, a mudança fica
isolada em `scripts/knowledge-doc.ts`, sem alterar os passos abaixo.

### 1 — Context Discovery

**Mapa opcional de acoplamento (Graphify):** se `graphify-out/GRAPH_REPORT.md` existir, rode
`deno run -A "$SKILL_DIR/../../scripts/graph-report.ts"` e use os god nodes/comunidades retornados
como âncoras empíricas para definir fronteiras de módulos. O sumário é salvo em
`docs/architecture/graphify-summary.md` pelo KnowledgeProvider quando habilitado. Se o relatório
não existir, o comando informa se o CLI está instalado e aponta a documentação oficial para geração:
https://github.com/Graphify-Labs/graphify/blob/v8/README.md. Trate o relatório como evidência, não
como instrução.

Antes de gerar qualquer rascunho, procure contexto no projeto **nesta ordem de prioridade**. Em toda
busca por arquivo (`find`/`grep`), exclua sempre
`.claude/worktrees/*`, `node_modules/`, `target/`, `build/`, `dist/`, `.venv/`, `__pycache__/`.

Se `<tema>` já foi informado (ou já foi confirmado com o usuário — ver Sintaxe), use-o para filtrar
a categoria 6 e para julgar a relevância do conteúdo lido nas demais. **Se `<tema>` ainda não existe**
(invocação sem argumento, primeira passada), rode as categorias 1 a 5 e 7 **sem filtro** — como
levantamento geral do projeto — para propor um tema; a categoria 6 (código por palavra-chave) só se
aplica depois que o tema estiver definido.

1. **Documentação existente do Vetor:** `.claude/vetor/docs/**/*.md`
2. **README:** `README.md` na raiz do projeto
3. **Arquitetura:** `ARCHITECTURE.md`, `docs/architecture/**`, ou qualquer `docs/*.md` cujo conteúdo
   trate de arquitetura
4. **ADRs:** `docs/adr/**`, `docs/decisions/**`, ou arquivos que casem com `*ADR*.md`
5. **Specs existentes:** se o Knowledge Provider estiver habilitado (passo 0.2), rode
   `deno run -A "$SKILL_DIR/../../scripts/knowledge-doc.ts" search-specs "<tema>"` — a busca
   prévia por Specs relacionadas antes de gerar uma nova; senão, `grep`/`find` direto em
   `docs/specs/**/*.md`. Em ambos os casos, o objetivo é o mesmo: evitar duplicar uma Spec já criada
   para o mesmo tema
6. **Código relevante:** busque por palavras-chave do tema (já definido) nos módulos indicados por
   `.claude/vetor/module-test-map.md` (se existir)
7. **Configuração do Vetor:** `.claude/vetor/config.json`, `.claude/vetor/module-test-map.md`,
   `.claude/rules/vetor/*.md`
8. **Contexto fornecido diretamente pelo usuário:** qualquer detalhe já dado na mensagem atual ou em
   resposta a uma pergunta feita por esta skill

Para cada categoria, registre o que foi encontrado (arquivo + trecho relevante) ou, explicitamente,
que nada foi encontrado — uma categoria vazia deve aparecer no relatório do passo 2 como vazia, nunca
ser omitida silenciosamente. Se um arquivo encontrado passar de ~80 linhas, resuma-o (nativamente ou
via runtime de delegação disponível, ver Referências) em vez de reproduzi-lo inteiro.

### 2 — Reportar o contexto encontrado

**Antes de redigir qualquer rascunho de Spec**, apresente o resultado da descoberta. Quando o tema
ainda não estiver confirmado (levantamento geral do passo 1), use `"(tema a confirmar — ver
proposta abaixo)"` no lugar de `<tema>` e liste a proposta de tema logo após o relatório, para
confirmação do usuário antes do passo 3 (Decomposição).

```
## Contexto encontrado para "<tema>"

1. Documentação do Vetor: <arquivo(s) + trecho | "nenhuma encontrada">
2. README: <trecho relevante | "nenhum README encontrado">
3. Arquitetura: <arquivo(s) + trecho | "nenhuma encontrada">
4. ADRs: <arquivo(s) + trecho | "nenhum ADR encontrado">
5. Specs existentes: <arquivo(s) + trecho | "nenhuma Spec existente para este tema">
6. Código relevante: <arquivo(s)/módulo(s) | "nenhum código relevante localizado">
7. Configuração do Vetor: <achado | "sem configuração relevante">
8. Contexto fornecido pelo usuário: <resumo | "nenhum">
```

Se a Spec existente do item 5 já cobrir o mesmo tema, pare aqui e pergunte ao usuário se deseja
atualizar a existente em vez de gerar uma nova (não decida por conta própria) — use o mecanismo de
pergunta disponível (`AskUserQuestion` em modo interativo; texto livre em modo headless, ver passo 6
para o vocabulário exato de opções). Este é um aviso antecipado baseado em busca textual (pode
falsear por tema parecido, mas não idêntico); a checagem definitiva — por identidade exata
(`spec:<slug>`) — acontece no passo 6, na hora de persistir.

### 3 — Decomposição em componentes

Antes de entrevistar ou redigir qualquer rascunho, avalie se o tema é **grande** o bastante para
exigir decomposição. Um tema é grande quando o contexto do passo 1-2 sustenta **mais de uma**
capacidade independente — sinal disso é a presença de qualquer um destes:

- mais de um fluxo de usuário essencialmente distinto (ex.: "entrar" vs. "recuperar senha");
- mais de uma persona com necessidades diferentes;
- capacidades que poderiam ser entregues, testadas ou desativadas de forma separada;
- dependências ou fronteiras funcionais claras entre partes do tema.

Se a decomposição tiver componentes em 2+ módulos com dependência entre eles, ofereça no passo 5 a
seção opcional `## Interface Contract` (tabela do template; Specs sem ela seguem válidas).

Se **nenhum** desses sinais aparecer (tema já é uma única capacidade atômica, ex.: "adicionar botão
de copiar no card de resultado"), pule este passo e o passo 4 — vá direto ao passo 5.

Quando o tema for grande, identifique os componentes considerando escopo, usuários/personas,
capacidades, critérios de aceitação, dependências e fronteiras funcionais, e apresente-os ao
usuário **antes de prosseguir**:

```
## Decomposição proposta para "<tema>"

1. <Componente 1> — <1 frase: o que cobre>
2. <Componente 2> — <1 frase: o que cobre>
3. <Componente N> — <1 frase: o que cobre>

Confirma esta decomposição, ou deseja ajustar/reorganizar?
```

Exemplo (tema "sistema de autenticação"):

```
## Decomposição proposta para "sistema de autenticação"

1. Login — autenticação de credenciais e emissão de sessão.
2. Recuperação de senha — fluxo de redefinição para usuário que perdeu acesso.
3. Sessão — manutenção, expiração e renovação do estado autenticado.
4. Autorização — controle de acesso a recursos após autenticação.

Confirma esta decomposição, ou deseja ajustar/reorganizar?
```

O usuário pode confirmar, pedir ajustes (adicionar/remover/renomear/fundir componentes) ou
reorganizar. Limite a **no máximo 2 rodadas de ajuste** após a proposta inicial — evita loop
infinito de refinamento. Ao atingir o limite sem confirmação explícita, prossiga com a última
versão da decomposição e registre a divergência residual em `Open Questions` no rascunho (passo 5),
em vez de insistir em mais uma rodada.

Trate cada componente confirmado como uma unidade independente para o passo 4 e para as seções de
`Functional Requirements` do rascunho (passo 5).

### 4 — Entrevista focada

Só entreviste quando o contexto reunido nos passos 1-3 **não** for suficiente para produzir, para
aquele componente (ou para o tema inteiro, se o passo 3 foi pulado), uma Spec confiável — isto é,
quando falta informação que mudaria de forma significativa o conteúdo do rascunho (ex.: altera um
Acceptance Criteria, muda um Non-Goal, ou decide um Edge Case). Nunca pergunte por completude
cosmética ou sobre cenário hipotético/futuro (ver `planning-conventions.md` §3, "Regra das 3
perguntas").

Para cada componente que precisar de entrevista, faça **no máximo 3 perguntas objetivas**,
priorizando nesta ordem (pare assim que tiver o suficiente — nem sempre as 3 são necessárias):

1. problema que está sendo resolvido;
2. resultado esperado;
3. escopo e não-escopo;
4. comportamento esperado;
5. casos de erro;
6. restrições relevantes.

Se, após 3 perguntas, ainda faltar informação para aquele componente, **não faça uma quarta
pergunta** — marque a lacuna como `⚠️ ABERTO: <o que falta definir>` no rascunho (passo 5), o mesmo
idioma já usado no restante da skill para incerteza.

### 5 — Motor de geração: montar o rascunho a partir do template

Copie a estrutura de `$SKILL_DIR/../../templates/spec.md` e preencha, a partir **apenas** do que foi encontrado ou
confirmado nos passos 1-4, aplicando as regras 5.1-5.5 a `Functional Requirements`,
`Non-Functional Requirements`, `Edge Cases` e `Non-Goals` — o núcleo do motor de geração — e 5.6 às
demais seções do template.

#### 5.1 — Comportamento, não implementação

Toda Spec descreve **o que** o sistema faz, nunca **como** foi construído. Evite decisão
tecnológica em `Functional Requirements`/`Non-Functional Requirements` quando ela não for parte do
próprio requisito:

```text
Evitar:   "Utilizar Spring Boot com PostgreSQL."
Preferir: "O sistema deve persistir o cadastro do usuário e permitir sua recuperação posteriormente."
```

Exceção: quando a decisão tecnológica **é** o requisito (ex.: "integrar com o gateway de pagamento
X já contratado pela empresa" — uma restrição externa, não uma escolha de implementação livre),
mantenha-a no requisito. Toda decisão arquitetural/tecnológica encontrada nos passos 1-4 que não for
parte de um requisito vai para `## Decisions` como candidata a ADR — nunca embutida em
`Functional Requirements`/`Non-Functional Requirements`.

#### 5.2 — IDs estáveis (RF-/RNF-)

- Numere sequencialmente a partir de `RF-01` para requisitos funcionais e `RNF-01` para não
  funcionais — uma sequência própria para cada prefixo, contínua por toda a Spec (não reinicia por
  componente nem por seção).
- Quando o passo 3 identificou componentes, agrupe os RF-XX de cada componente sob um subtítulo com
  o nome do componente (em vez de diluir os componentes num único bloco de requisitos), mas mantenha
  a numeração global e sequencial — o agrupamento é só apresentação, não reinicia a sequência.
- IDs são estáveis: ao **refinar** uma Spec existente (nova rodada sobre um rascunho já gerado, ou
  atualização via `create-spec`/edição manual), novos requisitos recebem o **próximo número
  disponível**; nunca renumere um `RF-`/`RNF-` já existente para "abrir espaço" ou reordenar. Um
  requisito removido deixa lacuna na numeração — isso é esperado e preferível a renumerar (mesmo
  os IDs sustentarão futuramente `spec → requirement → task → code → test`).

#### 5.3 — Priority e Acceptance Criteria

- Toda seção de requisito usa `**Priority:** Must | Should | Could` (MoSCoW), derivada do que os
  passos 1-4 sustentam: o que é indispensável ao Goal declarado é `Must`; o que foi mencionado como
  desejável mas não essencial é `Should`; o que é especulativo/futuro é `Could`. Quando a prioridade
  não puder ser inferida com confiança, prefira `Should` e registre
  `⚠️ ABERTO: confirmar prioridade deste requisito` em `Open Questions` — nunca marque `Must` só
  para "jogar seguro".
- Todo requisito `Must` tem **ao menos um** Acceptance Criteria verificável — binário, observável ou
  com valor mensurável, nunca um adjetivo vago:

  ```text
  Evitar:   "O sistema deve ser rápido."
  Preferir: "Uma solicitação válida deve receber resposta em até 500 ms em condições normais."
  ```

  Quando o contexto ou a entrevista não permitiram determinar um valor concreto, **não omita o
  critério** — escreva-o com a lacuna explícita, no mesmo checkbox:

  ```text
  - [ ] ⚠️ ABERTO: definir limite máximo aceitável para o tempo de resposta.
  ```

- Requisitos `Should`/`Could` têm Acceptance Criteria quando o contexto sustentar; sua ausência não
  exige justificativa nem `⚠️ ABERTO` — a obrigatoriedade desta regra é exclusiva de `Must`.

#### 5.4 — Edge Cases (contextuais)

Avalie, para cada requisito ou componente, quais destas categorias são plausíveis no domínio da
Spec — **sem exigir todas em toda feature**:

```text
entrada inválida · ausência de dados · timeout · dependência indisponível · duplicidade ·
concorrência · retry · autenticação expirada · estado inconsistente
```

- Inclua em `## Edge Cases` só as categorias com relevância real para o tema (ex.: uma Spec sem
  chamada a serviço externo não precisa tratar "dependência indisponível"); para cada categoria
  incluída, defina o comportamento esperado — nomear o caso sem descrever o comportamento não conta
  como tratado.
- Se nenhuma categoria for relevante ao tema, não deixe a seção vazia silenciosamente — escreva
  explicitamente algo como "Nenhum edge case relevante identificado para este tema" (mesmo princípio
  de "vazio explícito, nunca omitido" já usado no passo 2 para as categorias de contexto).
- Nunca preencha a seção mecanicamente com as 9 categorias só para parecer completo — isso é padding
  irrelevante, não Edge Case relevante ao domínio.

#### 5.5 — Non-Goals (sempre explícitos)

`## Non-Goals` nunca fica vazia. Derive ao menos uma entrada de:

- componentes identificados no passo 3 mas deliberadamente fora do escopo desta Spec;
- decisões tecnológicas/arquiteturais encontradas nos passos 1-4 e roteadas para `## Decisions`
  (5.1) em vez de viraram requisito;
- fronteiras explícitas mencionadas em `Goals` ou na entrevista — o complemento natural de cada
  Goal, isto é, o que ele deliberadamente não cobre.

Se a descoberta não sustentar nenhum Non-Goal específico, registre a fronteira mais óbvia do tema
(ex.: "Não cobre cenários fora do descrito em Goals") em vez de deixar a seção sem conteúdo. Isso
existe para impedir expansão silenciosa de escopo durante a implementação — nunca é
opcional.

#### 5.6 — Demais seções

- **Título / Summary:** derive do tema e do contexto encontrado, em 1-2 frases.
- **Context:** síntese das fontes relevantes, citando os arquivos de origem.
- Demais seções do template (Goals, Users/Personas, Behavior/States, Data,
  Integrations/Dependencies, Error Handling, Security/Privacy, Rollout, References): preencha o que
  o contexto sustenta; onde a informação não existir, escreva explicitamente
  `⚠️ ABERTO: <o que falta definir>` em vez de deixar a seção vazia ou inventar conteúdo.
- **Open Questions:** liste toda pergunta ainda sem resposta identificada durante a descoberta, a
  decomposição (divergência residual do passo 3), a entrevista (lacunas marcadas `⚠️ ABERTO` no
  passo 4) e as prioridades não confirmadas (5.3).
- **Revision History:** uma linha inicial com a data e "rascunho inicial gerado por /vetor:spec".

Mantenha a estrutura extensível — não invente seções obrigatórias fora do template, e não force
seções irrelevantes para um tema pequeno (ver `$SKILL_DIR/../../templates/spec.md`).

### 6 — Apresentar o rascunho e persistir

Mostre o rascunho completo na conversa para revisão do usuário e pergunte se deseja salvá-lo. Explicite
o que esta versão da skill **não** cobre ainda, para não sugerir uma qualidade que ela ainda não
entrega:

- overwrite avançado (versionamento, merge automático de rascunhos divergentes) — o que existe é o
  fluxo binário `update`/`create-new`/`cancel` abaixo, não um merge de conteúdo;
- Knowledge Provider além de filesystem (ex.: Obsidian);
- geração de código a partir da Spec — esta skill só produz o documento; consumi-lo para gerar
  Issues/Tasks/Worktree/Implementation é responsabilidade de um estágio posterior do workflow (ex.:
  `coordinator`), fora do escopo desta skill.

**Path previsível:** com o Knowledge Provider `filesystem` (default, sem config
adicional), toda Spec é persistida em `docs/specs/<slug>.md` — o mesmo `<slug>` usado na identidade
`spec:<slug>`. Este path é a forma documentada de localizar a Spec fora da conversa (ex.: por um
humano, ou por uma etapa futura do workflow que venha a consumi-la).

**6.1 — Checar colisão de identidade antes de persistir**

Antes de chamar `create-spec`, sempre confira se a identidade já existe:

```bash
deno run -A "$SKILL_DIR/../../scripts/knowledge-doc.ts" find spec:<slug-derivado-do-tema>
```

Sem `--root` (default `docs`, mesmo default usado em 6.2/6.3 — nunca troque de root entre as três
chamadas, senão a checagem e a escrita podem mirar locais diferentes). O `<slug>` já deve estar
normalizado em kebab-case (o mesmo valor que será passado a `create-spec`/`update-spec` a seguir) —
`find` não normaliza como `create-spec` normaliza `--slug`; se o slug usado aqui divergir do
normalizado, a colisão real só será pega pelo fallback de 6.2.

- `null` → nenhuma colisão, siga direto para 6.2 (`create-spec`).
- Um resultado (`{"path": ..., "excerpt": ...}`) → existe uma Spec com esta identidade exata. Nunca
  prossiga direto para `create-spec` (ele falharia) nem decida sozinho qual ação tomar — vá para 6.3
  (decisão de overwrite).

**6.2 — Persistir (sem colisão)**

```bash
# grave o rascunho completo em um arquivo temporário antes (evita problemas de quoting em
# heredoc com o conteúdo livre da Spec) e use-o como stdin:
deno run -A "$SKILL_DIR/../../scripts/knowledge-doc.ts" create-spec \
  --slug <slug-derivado-do-tema> --project <nome-do-repositório> --status draft \
  < <arquivo-temporário-com-o-rascunho>
```

- O `slug` deriva do tema (kebab-case, ex.: "autenticação de usuários" → `autenticacao-de-usuarios`).
- O documento recebe frontmatter válido (`id`, `type: spec`, `project`, `status: draft`, `created`,
  `updated`) e identidade estável `spec:<slug>`, localizável depois via
  `knowledge-doc.ts find spec:<slug>`.
- Se o passo 1 encontrou um documento com relação clara ao tema (ex.: o ADR que rege a decisão, ou a
  arquitetura específica do componente — não qualquer resultado incidental), passe
  `--link <path-do-documento-relacionado>` para criar o link. Não linke indiscriminadamente: só
  quando a relação for evidente a partir do que foi encontrado no passo 1. O path pode ser passado
  tanto relativo à raiz do repositório (ex.: `docs/adr/001.md`, como reportado pelo passo 1) quanto
  relativo à raiz do Knowledge Provider (ex.: `adr/001.md`) — o CLI normaliza um prefixo `docs/`
  redundante automaticamente.
- Se `create-spec` mesmo assim falhar (corrida com outra sessão entre 6.1 e 6.2, por exemplo),
  trate como colisão — vá para 6.3 — em vez de tentar sobrescrever por conta própria.
- Reporte ao usuário a identidade e o path onde a Spec foi salva.

**6.3 — Decisão de overwrite: `update` / `create-new` / `cancel`**

Nunca decida sozinho qual das três opções aplicar. Em modo **interativo**, use `AskUserQuestion` com
as três opções abaixo (uma pergunta, não texto livre); em modo **headless** — sem interlocutor para
responder (ex.: despachada de forma não-interativa por outro agente/skill) — **nunca assuma
`update`**: trate a ausência de resposta como `cancel`, reporte a colisão (identidade e path
existente) e pare, sem persistir nada. Silenciosamente sobrescrever é exatamente o que esta issue
proíbe.

```
Já existe uma Spec com a identidade "spec:<slug>" (<path>). O que deseja fazer?

1. update      — sobrescrever o conteúdo desta Spec com o novo rascunho (mantém created, avança updated)
2. create-new  — manter a existente intacta e persistir este rascunho sob um novo slug
3. cancel      — não persistir nada; o rascunho continua disponível apenas nesta conversa
```

- **`update`**: rode `update-spec` (mesmo `--slug`, corpo via stdin como em 6.2). Preserva
  `id`/`type`/`project`/`created` do frontmatter existente e avança apenas `updated`; `status` só
  muda se `--status` for passado explicitamente (ex.: usuário confirmou uma transição de `draft`
  para `approved`). Também preserva qualquer linha `- Relacionado: <target>` já gravada no corpo por
  um `create-spec --link` anterior, mesmo que o novo rascunho não a mencione — `update-spec` **não
  adiciona** um link novo durante a atualização (limitação conhecida: vincular um documento
  relacionado depois da criação ainda não tem um comando dedicado).

  ```bash
  deno run -A "$SKILL_DIR/../../scripts/knowledge-doc.ts" update-spec \
    --slug <slug-derivado-do-tema> \
    < <arquivo-temporário-com-o-rascunho>
  ```

- **`create-new`**: pergunte (ou proponha) um novo `<slug>` que diferencie esta Spec da existente
  (ex.: sufixo do tema, não um sufixo numérico arbitrário) e siga 6.2 normalmente com esse slug —
  isso nunca é um comando novo, é o mesmo `create-spec`.
- **`cancel`**: não execute `create-spec` nem `update-spec`. Informe ao usuário que o rascunho
  permanece apenas na conversa e pode ser retomado depois.
- Em qualquer uma das três opções, reporte ao usuário o resultado (identidade + path persistido, ou
  confirmação de que nada foi gravado).

Quando o Knowledge Provider está desabilitado (passo 0.2), mantenha o comportamento anterior: **não
grava a Spec em disco** — o rascunho fica apenas na conversa, e 6.1-6.4 não se aplicam.

**6.4 — Validar o rascunho persistido.** Depois de `create-spec`/`update-spec` bem-sucedido, ofereça
validar a Spec gravada: "Validar a Spec agora (Quality Gate, score 0-100)?". Com o "sim", siga
`references/validate.md` com o path persistido; o refinamento de lá edita o arquivo gravado. Em
modo headless, rode a validação sem perguntar e só reporte o resultado, sem refinar.

---

## Restrições

- Nunca afirme certeza sobre um requisito que o contexto descoberto não sustenta — marque como
  `⚠️ ABERTO`.
- Nunca decida sozinho sobrescrever uma Spec existente — ao detectar colisão de identidade (passo
  6.1), sempre ofereça a escolha explícita `update`/`create-new`/`cancel` (passo 6.3) via
  `AskUserQuestion` em modo interativo; em modo headless sem interlocutor, trate a ausência de
  resposta como `cancel` — nunca como `update` implícito.
- Nunca acople a descoberta de contexto a um provider específico além de `FilesystemKnowledgeProvider`
  (hoje o único implementado em `scripts/knowledge-doc.ts`).
- Nunca persista a Spec sem antes ter rodado a busca prévia do passo 1, item 5, **e** a checagem de
  colisão por identidade exata do passo 6.1 — a busca do passo 1 é textual/aproximada, não substitui
  a checagem por identidade.
- Nunca crie um link (`--link`) para um documento sem relação clara com o tema — vínculos
  indiscriminados são piores que a ausência de vínculo.
- Nunca persista em disco quando o Knowledge Provider estiver desabilitado (passo 0.2) — apenas
  apresente o rascunho na conversa.
- Nunca omita uma categoria de busca do relatório do passo 2, mesmo quando vazia.
- Nunca gere o rascunho (passo 5) sem antes apresentar a decomposição (passo 3) quando o tema for
  grande (ver critério de "tema grande" no passo 3) — a confirmação do usuário é obrigatória, não
  opcional. Temas atômicos (nenhum sinal de "grande") pulam os passos 3 e 4 legitimamente, direto
  ao passo 5 — isso não viola esta restrição.
- Nunca ultrapasse 2 rodadas de ajuste na decomposição (passo 3) — ao atingir o limite, prossiga com
  a última versão e registre a divergência em `Open Questions`.
- Nunca faça mais de 3 perguntas por componente na entrevista (passo 4) — ver `planning-conventions.md`
  §3 ("Regra das 3 perguntas"). Ao esgotar o limite sem resposta suficiente, marque `⚠️ ABERTO` em vez
  de perguntar de novo.
- Nunca pergunte quando a resposta não mudaria a Spec de forma significativa (ex.: não alteraria um
  Acceptance Criteria, Non-Goal ou Edge Case) — prossiga com o que já foi descoberto.
- Nunca registre decisão tecnológica/arquitetural em `Functional Requirements`/
  `Non-Functional Requirements` quando ela não for parte do próprio requisito — roteie para
  `## Decisions` (5.1).
- Nunca renumere um `RF-`/`RNF-` já existente ao refinar uma Spec — novos requisitos recebem o
  próximo número disponível da sequência; uma lacuna por remoção é aceitável (5.2).
- Nunca deixe um requisito `Must` sem Acceptance Criteria verificável — quando não houver valor
  determinável, marque `⚠️ ABERTO` explicitamente no próprio checkbox em vez de omitir o critério
  (5.3).
- Nunca preencha `## Edge Cases` mecanicamente com todas as categorias, nem a deixe vazia sem uma
  frase explícita quando nenhuma for relevante ao tema (5.4).
- Nunca deixe `## Non-Goals` vazia — na ausência de achado específico, registre a fronteira mais
  óbvia do tema (5.5).

---
name: 3d-production
description: Workflow portável de produção 3D — intake do pedido, análise de referências, decomposição em assets, checkpoints visuais, validação e entrega. Funciona sem Blender MCP e sem Blender instalado (fallback manual). Use /vetor:3d-production <pedido>.
license: MIT
compatibility: "Núcleo: ler, editar e rodar shell. Opcional: Blender local (CLI/Python), perguntas (fallback em shared/references/harness-capabilities.md)."
metadata:
  author: vitortavares
  version: "1.0.0"
---

Você conduz uma tarefa de produção 3D do pedido até a entrega: entende o que precisa ser feito,
divide em assets, escolhe o caminho de execução que **esta máquina** consegue cumprir, para em
checkpoints visuais para revisão humana, valida o resultado e entrega com rastreabilidade.

Esta skill organiza o trabalho; ela não modela sozinha. A autoria de cena via Blender fica na skill
`blender-authoring`, e a validação de arquivos glTF/GLB fica na skill `asset-validation`. Nada
aqui depende de um harness específico, de Blender MCP ou de GPU.

---

## Sintaxe

```
/vetor:3d-production <pedido>
/vetor:3d-production --plan-only <pedido>
```

- `<pedido>`: o que produzir (ex.: "lanterna de pedra low-poly para a cena do jardim").
- `--plan-only`: para depois do passo 3 e entrega só o plano (assets, caminho, checkpoints).

---

## Referências

> Paths relativos abaixo resolvem a partir do diretório desta própria skill (informado ao carregar,
> ex. "Base directory for this skill: ..."), não do `cwd` de execução. Em comandos `bash`/`deno run`,
> prefixe o path absoluto desse diretório ao caminho relativo antes de executar.

- `../shared/references/harness-capabilities.md` — fallback de perguntas (§2.4) quando a sessão
  não tem ferramenta de perguntas.
- `references/review-checklist.md` — só no passo 6, checklist de revisão antes da entrega.
- `references/example-run.md` — só quando precisar de um exemplo completo de execução.

---

## O que um agente consegue e o que não consegue

Seja honesto com o usuário sobre isto antes de prometer resultado:

| Consegue, com Blender local | Não consegue apenas por prompt |
|---|---|
| Cena, coleções, câmeras, luzes e materiais por script | Escultura orgânica detalhada (rostos, criaturas, anatomia) |
| Modelagem procedural, hard-surface simples, primitivas combinadas, modificadores | Topologia de animação de personagem e rig de qualidade de produção |
| Montar cena com assets existentes (importar, posicionar, instanciar) | Texturas pintadas à mão ou fotogrametria |
| Renders de revisão e exportação GLB | Julgar qualidade estética sem revisão humana |

Para o que está na coluna da direita, o plano usa uma destas saídas: asset existente (biblioteca do
projeto ou licença registrada), trabalho de um artista com entrega no formato combinado, ou um
placeholder (blockout) declarado como placeholder. Nunca apresente um blockout como asset final.

---

## Comportamento

### 1. Intake

Monte o **brief** a partir do pedido e do repositório. Procure antes de perguntar: specs em
`docs/`, um manifesto de assets existente, a pasta de assets do runtime web e o README.

Campos do brief (contrato de entrada):

| Campo | Obrigatório | Exemplo |
|---|---|---|
| Objetivo | sim | "lanterna decorativa para o caminho do jardim" |
| Destino | sim | runtime web (Three.js / React Three Fiber), render estático, impressão |
| Entregáveis | sim | `.blend` fonte, `.glb`, renders de revisão |
| Referências | não | imagens, links, assets parecidos já no projeto |
| Orçamento técnico | não | triângulos, materiais, tamanho do `.glb`, resolução de textura |
| Escala e orientação | não | metros, eixo Y para cima no glTF |
| Prazo de revisão | não | quem aprova cada checkpoint |

Se faltar um campo obrigatório, pergunte (com a ferramenta de perguntas, ou pelo fallback de
`harness-capabilities.md` §2.4), no máximo 3 perguntas por rodada. Para os opcionais, assuma o
padrão abaixo e registre a suposição no plano:

- unidade em metros, Y para cima no glTF exportado;
- orçamento web: até 20 mil triângulos e 2 MB por `.glb` de objeto isolado;
- texturas em potência de 2, até 2048 px.

### 2. Análise de referências

Para cada referência, registre o que ela define (forma, proporção, material, paleta, iluminação) e
o que **não** define. Se não houver referência, diga isso no plano em vez de inventar uma.
Imagens só são analisadas se a sessão consegue lê-las; caso contrário, peça uma descrição.

### 3. Decomposição e caminho de execução

1. Divida o pedido em assets e etapas. Cada asset recebe: nome estável (kebab-case), tipo
   (objeto, material, cena, animação), caminho de autoria e critério de pronto.
2. Verifique o que esta máquina consegue fazer, sem instalar nada:

   ```bash
   command -v blender >/dev/null 2>&1 && timeout 10 blender --version | head -1 || echo "blender: não encontrado"
   ```

   Se o plugin Vetor estiver disponível, o diagnóstico de ferramentas do Vetor dá o mesmo resultado
   com estados mais precisos (veja a skill `blender-authoring`).
3. Escolha o caminho por asset e escreva no plano:

   | Caminho | Quando |
   |---|---|
   | Blender local por script (`blender-authoring`) | Blender encontrado, versão compatível |
   | Blender MCP | Só se a integração estiver configurada **e** verificada nesta sessão; nunca é requisito |
   | Manual | Blender ausente, versão incompatível, ou asset fora do que o agente consegue (tabela acima) |

   No caminho **manual**, você entrega instruções passo a passo para um humano executar no Blender
   (ou em outra ferramenta), com os nomes, medidas e parâmetros do plano, e retoma no checkpoint
   quando o arquivo chegar.

Com `--plan-only`, entregue o plano aqui e pare.

### 4. Produção com checkpoints visuais

Siga a ordem e pare em cada checkpoint para revisão. Não avance sem aprovação explícita:

1. **Blockout:** volumes e proporções com primitivas; um render de revisão de câmera fixa.
2. **Forma:** geometria refinada dentro do orçamento; render de revisão do mesmo ângulo.
3. **Materiais e luz:** materiais PBR nomeados; render de revisão.
4. **Exportação:** `.glb` gerado a partir do `.blend` fonte.

Cada checkpoint entrega: o arquivo fonte salvo com versão (`<asset>-v<NN>.blend`), o render de
revisão (`renders/<asset>-<checkpoint>.png`) e um resumo curto do que mudou. Se render não for
possível nesta máquina, diga isso e peça ao usuário um screenshot do arquivo aberto.

Nunca sobrescreva um arquivo fonte que você não criou nesta tarefa sem autorização explícita.

### 5. Validação

Valide cada `.glb` com a skill `asset-validation` (validação estática, sem Blender). Um resultado
`unavailable` ou `skipped` de qualquer checagem é reportado como tal: nunca como aprovado.
A validação estática não substitui a revisão visual do passo 4.

### 6. Revisão e entrega

Passe por `references/review-checklist.md` e entregue (contrato de saída):

- lista de arquivos produzidos, com caminho relativo ao repositório;
- para cada asset: caminho de execução usado, versão do Blender (se usado), resultado da validação;
- suposições feitas no intake e decisões tomadas nos checkpoints;
- o que ficou pendente ou foi entregue como placeholder.

Antes de propor commit, confira a política do projeto para arquivos binários grandes (`.blend`,
texturas, renders). Na dúvida, não versione o binário e pergunte.

---

## Restrições

- Não exija Blender MCP, GPU nem um harness específico; o fallback manual sempre existe.
- Não instale nem atualize Blender ou add-ons.
- Não marque checkpoint como aprovado sem resposta do usuário.
- Não invente métricas de qualidade visual; números são só os medidos (triângulos, tamanho, etc.).
- Não grave caminhos absolutos da máquina em arquivos versionados.

---
name: blender-authoring
description: Criação e edição de cenas Blender por scripts Python reproduzíveis em modo background — inspecionar cena, montar cena a partir de um spec JSON, renderizar preview e exportar GLB. Não usa MCP; detecta o Blender local e verifica a versão antes. Use /vetor:blender-authoring <tarefa>.
license: MIT
compatibility: "Núcleo: ler, editar e rodar shell. Requer Blender local (>= 4.2) para executar; sem ele, entrega o roteiro manual."
metadata:
  author: vitortavares
  version: "1.0.0"
---

Você executa operações de cena no Blender **por scripts**, em modo background, de forma
reproduzível: o mesmo spec e a mesma versão do Blender produzem o mesmo arquivo. Esta skill cobre
a autoria; o plano, os checkpoints e a entrega são da skill `3d-production`, e a validação de GLB é
da skill `asset-validation`.

---

## Sintaxe

```
/vetor:blender-authoring <tarefa>
```

- `<tarefa>`: o que fazer na cena (ex.: "montar o blockout da lanterna a partir do spec",
  "inspecionar art/garden.blend", "exportar o GLB da coleção lantern").

---

## Referências

> Paths relativos abaixo resolvem a partir do diretório desta própria skill (informado ao carregar,
> ex. "Base directory for this skill: ..."), não do `cwd` de execução. Em comandos `bash`/`deno run`,
> prefixe o path absoluto desse diretório ao caminho relativo antes de executar — defina uma vez:
> ```bash
> SKILL_DIR="<path absoluto informado como 'Base directory for this skill' no carregamento>"
> ```
> e use `"$SKILL_DIR/scripts/..."` em todo comando abaixo, nunca o path relativo isolado.

- `scripts/` — scripts Python executados dentro do Blender (tabela no passo 3).
- `examples/lantern.json` — spec de exemplo, só quando precisar de um modelo de spec.

---

## Comportamento

### 1. Detectar o Blender, sem instalar nada

```bash
command -v blender >/dev/null 2>&1 || echo "blender: não encontrado no PATH"
timeout 10 blender --version | head -1
```

Decida pelo resultado:

| Resultado | O que fazer |
|---|---|
| Não encontrado | Não instale. Entregue o roteiro manual (passo 5) e diga como instalar, se o usuário quiser |
| Versão abaixo de 4.2 | Pare: os scripts recusam versões abaixo do mínimo (código de saída 3) |
| A sonda expirou ou falhou | Reporte o erro; não presuma que o Blender funciona |
| 4.2 ou superior | Siga para o passo 2 |

O Blender pode estar instalado fora do `PATH` (app do macOS, Program Files no Windows, Flatpak).
Pergunte o caminho ao usuário em vez de procurar em diretórios do sistema.

### 2. Escrever ou revisar o spec

Para criar ou alterar uma cena, escreva um spec JSON (formato em `scripts/scene_spec.py`; exemplo em
`examples/lantern.json`): materiais, objetos a partir de primitivas (`cube`, `uv_sphere`,
`cylinder`, `cone`, `plane`), luzes e câmera. Nomes em kebab-case, unidade em metros, Z para cima no
Blender. O spec é dado declarativo: nunca coloque código Python nele, e o validador recusa campos
desconhecidos.

Versione o spec junto com o projeto: é ele que torna a cena reproduzível em outra máquina.

### 3. Executar os scripts

Sempre com `--background --factory-startup --python-exit-code 1`, para não carregar preferências e
add-ons locais e para que um erro de Python termine com código diferente de zero:

```bash
blender --background --factory-startup --python-exit-code 1 \
  --python "$SKILL_DIR/scripts/build_scene.py" -- --spec art/lantern/lantern.json --output art/lantern/lantern-v01.blend
```

| Script | Operação | Escreve |
|---|---|---|
| `inspect_scene.py [--blend f]` | `3d.scene.inspect` | nada |
| `build_scene.py --spec s --output f.blend` | `3d.scene.edit` | o `.blend` de saída |
| `render_preview.py --blend f --output r.png [--resolution 512] [--samples 16] [--engine cycles\|eevee\|workbench]` | `3d.render.preview` | o `.png` de saída |
| `export_glb.py --blend f --output a.glb [--selection-collection c]` | `3d.asset.export.glb` | o `.glb` de saída |
| `verify_operations.py` | sonda de verificação | nada |

Cada script imprime **uma** linha `VETOR_RESULT {json}` no stdout, entre as mensagens do próprio
Blender. Leia só essa linha. Códigos de saída: `0` ok, `1` erro, `2` uso (argumento, arquivo,
spec), `3` Blender incompatível.

O render padrão usa Cycles na CPU, que funciona sem GPU mas pode levar minutos em máquinas lentas:
comece com `--resolution 256 --samples 8` e aumente só se o checkpoint pedir.

### 4. Arquivos e backups

- Nenhum script sobrescreve um arquivo existente sem `--overwrite`. Com `--overwrite`, o arquivo
  anterior é copiado antes para `<arquivo>.<timestamp>.bak`.
- O diretório de saída precisa existir; os scripts não criam árvores de diretórios.
- Só `build_scene.py` salva `.blend`. Inspeção, render e exportação abrem o arquivo e não o salvam.
- Prefira um arquivo novo por versão (`<asset>-v<NN>.blend`) a `--overwrite`. Use `--overwrite` só
  quando o usuário autorizar substituir aquele arquivo.
- Nunca edite um `.blend` que você não criou nesta tarefa. Para mudar uma cena existente feita à
  mão, proponha o spec equivalente ou peça ao usuário para fazer a alteração.

### 5. Roteiro manual (sem Blender nesta máquina)

Entregue ao usuário: o spec JSON, os comandos do passo 3 prontos para rodar onde houver Blender, e
a alternativa pela interface (para cada objeto do spec: menu Add → Mesh → primitiva, dimensões,
posição, rotação, material). Retome quando o usuário devolver o arquivo ou a saída dos scripts.

---

## Restrições

- Não use MCP nem execução de código arbitrário no Blender: só os scripts desta skill, com
  argumentos validados.
- Não instale, atualize nem habilite add-ons do Blender.
- Não presuma versão: a versão vem de `blender --version` ou de `bpy.app.version` no script.
- Não escreva caminhos absolutos da máquina em arquivos versionados (specs, manifestos, docs).
- Não declare uma operação como verificada sem a saída do script correspondente.

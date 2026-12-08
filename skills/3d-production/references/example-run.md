# Exemplo de execução — `3d-production`

Exemplo ilustrativo de uma execução completa. Os números são do exemplo, não metas.

## Pedido

> /vetor:3d-production lanterna de pedra low-poly para o caminho do jardim, para a cena web

## 1. Intake

Encontrado no repositório: `public/models/` com outros `.glb` e uma spec da cena do jardim.
Brief montado:

| Campo | Valor | Origem |
|---|---|---|
| Objetivo | Lanterna de pedra decorativa (tōrō) para o caminho | pedido |
| Destino | Runtime web (React Three Fiber) | spec da cena |
| Entregáveis | `lantern-stone-v03.blend`, `lantern-stone.glb`, 3 renders de revisão | padrão + confirmado |
| Orçamento | ≤ 5 mil triângulos, ≤ 1 MB | perguntado ao usuário |
| Escala | 1,2 m de altura, Y para cima | suposição registrada |

## 2. Referências

Uma foto enviada pelo usuário: define silhueta (base, coluna, câmara de luz, telhado) e o material
(pedra cinza). Não define a textura de musgo, que fica fora do escopo.

## 3. Plano

| Asset | Tipo | Caminho | Pronto quando |
|---|---|---|---|
| `lantern-stone` | objeto | Blender local por script | silhueta aprovada e ≤ 5 mil triângulos |
| `mat-stone-grey` | material | Blender local por script | aprovado no render de materiais |

Verificação da máquina: `blender --version` → `Blender 4.5.17 LTS` (compatível). Sem Blender MCP;
não é necessário.

## 4. Checkpoints

1. Blockout: 4 primitivas empilhadas. Render `renders/lantern-stone-blockout.png`. Usuário pediu
   telhado mais largo. Ajustado e aprovado.
2. Forma: chanfros e aberturas da câmara de luz; 3,8 mil triângulos. Aprovado.
3. Materiais e luz: `mat-stone-grey` (rugosidade alta). Aprovado.
4. Exportação: `public/models/lantern-stone.glb` (640 KB).

## 5. Validação

`asset-validation`: estrutura glTF ok, 1 mesh, 1 material, 3 812 triângulos, 640 KB, sem texturas
externas faltando. Revisão visual: feita nos checkpoints.

## 6. Entrega

- Arquivos: `art/lantern-stone/lantern-stone-v03.blend`, `public/models/lantern-stone.glb`,
  `art/lantern-stone/renders/*.png`.
- Blender 4.5.17 LTS, caminho por script.
- Suposição: 1,2 m de altura.
- Pendente: textura de musgo (fora do escopo).
- O `.blend` tem 1,9 MB; a política do projeto versiona fontes até 5 MB, então entra no commit.

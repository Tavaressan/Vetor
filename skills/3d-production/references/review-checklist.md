# Checklist de revisão — produção 3D

Use antes da entrega (passo 6 do `3d-production`). Cada item é marcado como **ok**, **falhou** ou
**não verificado** (com o motivo). "Não verificado" nunca vira "ok" no relatório.

## Brief e plano

- [ ] Todos os campos obrigatórios do brief foram preenchidos ou confirmados pelo usuário.
- [ ] As suposições (escala, orientação, orçamento) estão escritas no plano.
- [ ] Cada asset tem caminho de execução e critério de pronto.

## Checkpoints

- [ ] Cada checkpoint teve aprovação explícita do usuário, registrada.
- [ ] Os renders de revisão correspondem ao arquivo fonte da mesma versão.
- [ ] Placeholders estão nomeados e listados como placeholders.

## Arquivos

- [ ] Fontes `.blend` salvas com versão; nenhum arquivo pré-existente sobrescrito sem autorização.
- [ ] Nomes de objetos, materiais e coleções são estáveis e descritivos (sem `Cube.001`).
- [ ] Nenhum caminho absoluto da máquina em arquivos versionados.
- [ ] Texturas referenciadas existem e estão empacotadas ou ao lado do arquivo.

## Exportação e validação

- [ ] O `.glb` foi gerado a partir da versão aprovada do `.blend`.
- [ ] `asset-validation` rodou em cada `.glb`; resultados `unavailable`/`skipped` estão reportados.
- [ ] Escala e eixo conferidos no destino (Y para cima no glTF, unidade em metros), ou marcado como
      não verificado.
- [ ] Orçamento técnico respeitado (triângulos, tamanho, texturas), com os números medidos.

## Entrega

- [ ] Lista de arquivos com caminho relativo.
- [ ] Versão do Blender usada (quando houver) e caminho de execução por asset.
- [ ] Pendências e limitações explícitas.
- [ ] Política de binários do projeto conferida antes de propor commit.

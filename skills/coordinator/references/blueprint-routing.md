# Coordinator — roteamento para o blueprint

> Lida sob demanda pelo `SKILL.md` do `coordinator` (triagem da Fase 1 e gate de Spec). Spec:
> `docs/specs/system-blueprint.md`, RF-08.

## `SKIPPED (needs a blueprint)`

- Vale só para a issue que **já tem** a label `needs-blueprint` nos `labels` retornados pela Fase 1.
  Repositório sem a label: nenhuma consulta extra, nenhuma mudança de comportamento.
- A issue sai da leva com Onda `—`, modelo `—` e Ação `SKIPPED (needs a blueprint)`, **sem
  micro-spec JIT** e sem a pergunta do gate de Spec. Motivo no plano: "trabalho abstrato; rode
  `/vetor:blueprint #<N>`".
- Lead pulada tira o grupo inteiro; Sequential pulada sai sozinha; grupo `SKIPPED` nunca bloqueia a
  transição de ondas (mesma regra dos demais `SKIPPED`).
- **Nunca** crie a label (`gh label create`): quem a oferece é o `/vetor:install`. Não aplique nem
  remova labels por causa deste motivo.
- Depois de `/vetor:blueprint`, o usuário remove a label ou cria as issues derivadas; a issue só
  volta a ser candidata sem a label.

## Sugestão `consider /vetor:blueprint #<N>`

- Condição: issue não-trivial (gate de Spec) que toca **3 ou mais módulos** do `module-test-map.md`
  e **não tem** Spec associada nem blueprint (`docs/blueprints/` citado no corpo ou nos comentários,
  ou `knowledge-doc.ts find blueprint:<slug>` com resultado).
- Efeito: só uma nota na coluna "Ação" (ex.: `Despachar (⚠️ sem Spec — consider /vetor:blueprint
  #<N>)`) e no Coordinator Report. A issue **permanece** na leva e segue o fluxo normal do gate de
  Spec (micro-spec JIT, confirmar ou gerar Spec). Em `--headless` é só texto, nunca pergunta.

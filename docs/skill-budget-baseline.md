# Baseline do orçamento de contexto das skills

Registrado em 2026-11-09 sobre o commit `ad1ad95`, antes das refatorações de enxugamento (#571 a
#581). Gerado com `deno run --allow-read scripts/skill-budget.ts` (issue #570) e regenerado na #571
com a regra de classificação refinada abaixo, sobre o mesmo commit, para a comparação continuar justa,
e de novo na #566, com a correção das fronteiras Unicode do gatilho ("só" não casava).

Tokens estimados por caracteres / 4. **Obrigatória** é o `SKILL.md` mais as referências listadas
na seção `## Referências` sem gatilho condicional, em fecho transitivo; **sob demanda** são as
referências listadas com gatilho ("quando", "se", "ao"...) e as citadas só no corpo (num passo, numa
tabela ou numa restrição), que o modelo lê quando o fluxo chega lá. A medição é estática e não
depende de harness.

| Skill | SKILL.md | Obrigatória | Sob demanda |
| --- | ---: | ---: | ---: |
| architecture-review | 2531 | 11086 | 9817 |
| backlog | 3035 | 12112 | 8370 |
| backlog-ideator | 109 | 109 | 0 |
| coordinator | 20038 | 20038 | 36193 |
| design | 6261 | 13790 | 16105 |
| fix | 4291 | 9784 | 14915 |
| fix-loop-agent | 105 | 105 | 0 |
| guardian | 4450 | 13018 | 9817 |
| install | 3616 | 5134 | 17753 |
| issue-coordinator | 113 | 113 | 0 |
| now | 1994 | 8861 | 9817 |
| retro | 2066 | 2066 | 16684 |
| ship | 7623 | 9374 | 16684 |
| spec | 7881 | 17335 | 9817 |
| spec-validate | 2325 | 3742 | 0 |
| stack-practices | 2899 | 2899 | 16684 |
| vetor | 106 | 106 | 0 |
| worktree-create | 2232 | 2232 | 27678 |
| worktree-ship | 105 | 105 | 0 |

| Agent | Corpo | Preloads | Obrigatória |
| --- | ---: | --- | ---: |
| code-review | 1754 | — | 1754 |
| issue-worker | 3209 | fix | 12993 |
| ship-worker | 1622 | ship | 10996 |

Os limites em `scripts/skill-budget.json` partem destes valores com 5% de folga, arredondados para cima ao
múltiplo de 500, e o teste `scripts/tests/skill-budget_test.ts` falha quando uma skill passa do seu limite. Ao
reduzir uma skill, baixe o limite dela no mesmo PR.

Referência externa: o Antigravity carrega só os primeiros 24 000 bytes do corpo de um `SKILL.md`
(aviso do `agy plugin validate` em 2026-11-09); `coordinator`, `design`, `ship` e `spec` passam disso.

## Re-baseline (2026-12-09, `master` after #691/#693/#567)

Step 2 of [#695](https://github.com/Tavaressan/Vetor/issues/695). Same tool and rules as above
(`deno run --allow-read scripts/skill-budget.ts --json`, tokens ≈ characters / 4), measured after the
trimming refactors (#571–#581), the alias removal (#567) and the new 3D skills. `--check` passes.

| Skill | Mandatory before | Mandatory now | On demand before | On demand now |
| --- | ---: | ---: | ---: | ---: |
| coordinator | 20038 | 7796 | 36193 | 47827 |
| ship | 9374 | 2678 | 16684 | 22145 |
| guardian | 13018 | 1412 | 9817 | 17122 |
| now | 8861 | 899 (999 after #719 and #720) | 9817 | 15874 |
| architecture-review | 11086 | 5530 | 9817 | 14548 |
| backlog | 12112 | 6571 | 8370 | 13104 |
| spec | 17335 (`spec-validate`, 3742, was separate) | 11890 | 9817 | 18036 |
| design | 13790 | 13640 | 16105 | 15286 |
| **fix** | **9784** | **9723** | 14915 | 14102 |
| install | 5134 | 5313 | 17753 | 18033 |
| stack-practices | 2899 | 2895 | 16684 | 15874 |
| worktree-create | 2232 | 2229 | 27678 | 26844 |

| Agent | Mandatory before | Mandatory now |
| --- | ---: | ---: |
| issue-worker (body + `fix`) | 12993 | **13064** |
| ship-worker (body + `ship`) | 10996 | 1381 |
| code-review | 1754 | 1748 |

### What the numbers say

- **The refactors cut the coordinator and the ship path, not the worker.** The `coordinator`
  mandatory read fell 61% and `ship-worker` fell 87%, but `issue-worker` is flat (12993 → 13064)
  because `fix` barely changed (9784 → 9723). The worker is the agent that runs once per issue and
  is the subject of the cycle experiment in #695, so it is the largest remaining fixed cost.
- **Where the worker's ~13k goes:** the agent body (~3.3k) plus `fix` (~4.3k) plus five mandatory
  references: `agent-status.template.md` (1656), `memory-gotchas.md` (1518), `tdd-conventions.md`
  (1231), `project-conventions.md` (773), `touched-files-cache.md` (284). Memory and the status
  template are read by every worker whether or not the MCP exists or the status is non-trivial.
- **Mandatory shrank by moving text to on demand, not by deleting it.** On-demand totals grew for
  most skills (coordinator 36k → 48k, ship 17k → 22k). That is only a saving if the flow does not
  reach those steps. The static rule cannot tell: the coordinator always reaches
  `issue-coordinator-dispatch.md` (6905 tokens) at dispatch, yet it is counted on demand. Treat the
  "mandatory" column as a lower bound of what a real run loads; the per-worker transcript metrics
  (PR for step 1) give the real number.
- **Limits are loose where it matters.** `scripts/skill-budget.json` still allows `coordinator`
  8500, `ship` 3000 and `guardian` 1500, close to the new values, but `fix` is 10500 for a 9723
  read and the default is 6000 with no entry for the new 3D skills. Lowering `fix` is the first
  candidate once its content is reviewed (Part B of #695), not a mechanical change.
- Methodology limits: characters / 4 is a rough proxy (it was not calibrated against a real tokenizer
  here), and the baseline is static, so it says nothing about how often a conditional reference is
  actually read.

### Candidates for Part B (to measure, not yet decided)

1. Make `memory-gotchas.md` conditional on the memory MCP being configured (`.ai-memory.toml`), so
   workers without it do not read ~1.5k tokens.
2. Replace the status template read with the one-line shape already inlined in `issue-worker.md`,
   keeping the template for the less common states.
3. Review which `fix` text duplicates `issue-worker.md` and `tdd-conventions.md`.
4. Add `3d-production` and `blender-authoring` entries to `skill-budget.json` instead of falling
   back to the default.

## Root `CLAUDE.md` (2026-12-13, issue #753)

The language rule lives in a root `CLAUDE.md` so the coordinator and every worker load it, worktrees
included. It is not a skill, so `skill-budget.ts` does not count it, but it costs about 125 tokens
(500 characters / 4) in every session of this repository. `scripts/tests/skill-invariants_test.ts`
caps it at 1600 characters; keep it a pointer to `wiki/Desenvolvimento.md`, not a copy.

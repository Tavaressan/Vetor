# Coordinator — ondas de despacho (DAG)

> Lida sob demanda pelo `SKILL.md` do `coordinator` (com 2 ou mais grupos na leva). Paths relativos
> (`../shared/references/...`) e `$SKILL_DIR` aqui resolvem a partir do diretório da skill
> `coordinator`, não deste arquivo.

#### Ondas de despacho (DAG Waves)

Grupos que rodam **em paralelo** podem depender causalmente uns dos outros (ex.: grupo B usa uma
entidade/migration/classe que só existe depois do merge do grupo A). Despachar B a partir do branch
default ANTES do merge de A causa branch skew: o worktree de B nunca verá as mudanças de A, exigindo
conciliação manual depois. Para evitar isso, organize os grupos em **ondas topológicas** (`O_1, O_2,
..., O_k`) antes de montar o plano da Fase 2:

1. **Leitura de dependências nativas do GitHub (REST API)**:
   Dependências entre issues ("blocked by" / "blocking") são nativas no GitHub desde 21/08/2025
   (com API REST e filtros `is:blocked`/`is:blocking`). Para cada issue candidata, consulte as
   dependências bloqueadoras via GitHub CLI / REST API:
   ```bash
   gh api repos/{owner}/{repo}/issues/<N>/dependencies/blocked_by
   ```
   (ou consulte o resumo `issue_dependencies_summary` do objeto da issue retornado por
   `gh api repos/{owner}/{repo}/issues/<N> --jq .issue_dependencies_summary`).

   Aplique os seguintes tratamentos para cada bloqueadora encontrada:
   - **Bloqueadora aberta e fora da leva**: a issue candidata não pode ser despachada nesta sessão;
     sai da leva como `SKIPPED (bloqueada por #N)` (recebe Onda `—`, modelo `—` e justificativa clara
     no plano e no Coordinator Report — ver "Triagem de despachabilidade").
   - **Bloqueadora dentro da leva**: estabelece uma aresta do DAG como **fato** (não inferência): o
     grupo da issue bloqueadora deve ser executado e mergeado antes do grupo da issue dependente (`A → B`).
     A issue dependente é alocada para uma onda posterior (`O_2+`).

2. **Fallback para heurística textual** (em caso de falha/indisponibilidade da API ou dependência não cadastrada):
   Se a chamada à REST API falhar ou estiver indisponível (ex.: endpoint inacessível, erro de rede,
   ou falta de permissão), ou para capturar dependências textuais não cadastradas formalmente no GitHub,
   recorra às **heurísticas textuais best-effort**:
   - Título/corpo de uma issue do grupo B menciona explicitamente outro grupo/issue do grupo A (ex.:
     "depende de #12", "blocked by #12", "após #12", "usa a entidade criada em #12").
   - Labels indicando ordem (ex.: `blocked-by`, `depends-on`) ou convenção do time.
   - Mesmo módulo/diretório, mas com evidência de ordem de criação de arquivo (ex.: B referencia uma
     classe, tabela ou migration que a descrição de A propõe criar pela primeira vez).

3. Construa o **DAG (grafo acíclico dirigido)** de grupos: aresta `A → B` quando B depende de A (arestas
   nativas como fatos e heurísticas textuais como inferências complementares). Se houver ciclo aparente
   (heurística ambígua), trate como **não-dependente** e avise no plano — não bloqueie o dispatch por
   uma inferência de baixa confiança.
4. Derive as ondas por ordenação topológica: `O_1` contém todos os grupos sem dependência pendente;
   `O_2` os que dependem só de grupos em `O_1`; e assim por diante.
5. **Fallback de ondas:** se nenhuma dependência (nativa ou textual) for detectável entre os grupos (caso mais comum), cada grupo
   forma sua própria onda e todas as ondas colapsam em uma só (`O_1`) — comportamento idêntico ao
   dispatch paralelo atual, sem mudança de comportamento observável.
6. O usuário pode **corrigir manualmente** o agrupamento em ondas no plano da Fase 2 antes de aprovar
   — dependências nativas e heurísticas são pontos de partida, cabendo ao usuário a validação final.
7. **Pre-warming (RF-06), opt-in:** só com `"prewarmWorktrees": true` em `.claude/vetor/config.json` (lido
   a partir do root, `vetor-checks.sh repo-root`). Sem a chave, ou com `false`, pule este item: nenhum
   `start` e dispatch clássico. Ligado, dispare em background o pre-warming dos worktrees de `O_1` (no
   máximo `N_rec` grupos) enquanto a Fase 2 conduz a entrevista. Comandos, limites, a troca de guardas e a
   regra de sincronia em `../shared/references/worktree-prewarm.md`.

**Contract note (RF-02 of `docs/specs/module-interface-contract.md`, plan only; always applies,
regardless of `prewarmWorktrees`):** if A and B reference the same Spec with `status: approved` and
every symbol B depends on is in its `## Interface Contract` with A as `producer`, add
`A → B would be parallel by contract (spec:<slug>)` to the wave justification. The edge stays
serial. A native `blocked_by` edge without an approved Spec never gets the note.

**Contract PR wave `O_0` (RF-02/RF-03/RF-04, issue #729), only with `"interfaceContracts": true`** in
`.claude/vetor/config.json` (read from the repo root). Without the key, or with `false`, skip this
block: behavior is exactly the note above (#717). With the key on, apply
`planContractWave` (`scripts/lib/orchestrator/interface-contract.ts`) to the edges:
- An edge `A → B` is relaxed only if A and B reference the same Spec with `status: approved` and
  every symbol B depends on is in its `## Interface Contract` with A as `producer`. A Spec that is
  not `approved`, or a native `blocked_by` without an approved Spec, is never relaxed.
- For each eligible contract not yet merged, add a wave `O_0` with a single group: a contract-only PR
  (dedicated worker, contract-only prompt; the coordinator only orchestrates). It adds only the contract
  symbols, in the project language, as stubs that throw `VETOR-PLACEHOLDER(#<producer>)`. A diff that
  touches files outside the declared modules is rejected (`contractDiffViolations`). It goes through
  the normal `ship` with CI; in an interactive session its merge is confirmed by the user even with
  `merges autorizados`. Show `A → B by contract (spec:<slug>)` in the wave rationale.
- Only after `O_0` merges are producer and consumers dispatched in the same wave. Build each worker's
  ContextPacket with `--contract-spec <spec path>` (producer: entries to implement; consumer: entries to
  use; neither may change a signature, a worker that needs to writes `BLOCKED_WAITING`).
- If the contract PR fails CI, the edge falls back to serial order (A before B) and the report records why.
- In `--headless`, an edge is eligible only if the contract PR is already merged into the default branch;
  `O_0` is never created.
- **Signature check at merge (RF-05, issue #730).** Before merging the group of a producer or consumer
  of a contract, run `checkContractSignatures` (`scripts/lib/orchestrator/contract-check.ts`) with the
  contract entries and the branch sources under the contract modules (`producerIssue` for the producer).
  `fail` (`signature_changed`, `symbol_missing`, `stub_left`) blocks the merge of that group and is
  escalated to the user. `not_checkable` (plain JavaScript, shell, member symbols) is never treated as a
  pass: escalate it for a manual review of the signatures.
- **Report (RNF-02).** In the Coordinator Report, add one line per contract from `contractMetrics` and
  `renderContractMetrics`: waves saved (serial waves minus actual waves) and workers that blocked asking
  for a signature change.

8. **Ownership map (RF-03 of `docs/specs/plan-ownership-map.md`), before the plan.** Build `plan.json`
   (`{ "groups": [{ "slug", "wave", "issues": [{ "number", "title", "body" }] }] }`) with only the groups
   not yet dispatched (on `--resume`, already dispatched groups stay out: their ownership is not recomputed) and run
   `deno run -A "$SKILL_DIR/../../scripts/plan-ownership.ts" --plan <plan.json> --module-test-map "$REPO_ROOT/.claude/vetor/module-test-map.md"`
   (JSON `{ groups, overlaps, resolution }`; exit 1 = there is an overlap, not an error). Exit 2 for any other reason or unreadable output never blocks the dispatch: record `⚠️ ownership map unavailable` in the plan and proceed as before. With `module-test-map.md` missing, pass an empty file to `--module-test-map` (the CLI computes by files only, `modules: []`) and record `⚠️ ownership map: files only (module-test-map.md missing)`. Apply the `resolution` (`resolution.actions[]` = `{kind: "merge"|"defer"|"note", slug, action}`: merge → `slug` is the Lead; defer → the deferred group; note → the newest one; `groups` = final composition and wave, Lead = lowest issue number; `nRec`; `wave` in plan.json is the 1-based numeric index of `O_i`) and write the decision in the "Ação" column:
   - file intersection: `Merged with <slug> (owns: <file>)` (Lead = group of the oldest issue; the others become Sequential);
   - the merge would exceed 4 issues: `Deferred to O_<i+1> (owns: <file> with <slug>)` (the newest group changes wave);
   - module only: stays parallel with `⚠️ same module as <slug>`; catch-all only: no action and no note.
   After applying the `resolution`, reapply the wave/dependency rule (§1–2) to the moved groups: a deferred or merged group cannot share a wave with the group that blocks it; in that case undo the deferral/merge and keep `⚠️ same module/file`.
   After the merges and deferrals, `N_rec` is recomputed over the resulting waves and that is the value the plan shows.
   In `--headless` the resolution is the same, without asking; the justification goes to the report. If the user picks
   `Ajustar` and undoes a merge, keep the risk note (`⚠️ same module as <slug>` or the contested file).
   Keep the predicted intersections per wave for the report (`issue-coordinator-report.md`, `Ownership:` line).

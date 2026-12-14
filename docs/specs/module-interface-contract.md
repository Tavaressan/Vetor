---
id: spec:module-interface-contract
type: spec
project: Vetor
status: draft
created: 2026-12-12
updated: 2026-12-13
---
# Module Interface Contract for Parallel Dispatch of Dependents

## Summary

Let `/vetor:coordinator` dispatch an issue and the issues that depend on it in parallel when the dependency is interface-only. The Spec gains an optional contract section (the symbols a module will expose, with signatures). Once the Spec is approved, the coordinator first merges a small PR with only that interface (stubs that fail explicitly) and then dispatches producer and consumers in the same wave, all working against the interface already on the default branch.

## Context

- **Origin:** a lesson from the Protestangelion project. The document `api-npmod.md` defined each module's API before the code, and each module repeated in its header the API it exposed. Modules that depended on each other were written in parallel, integrated through the contract. See "Lessons from Protestangelion", Orchestration section (pattern 2).
- **Vetor today:** a dependency `A → B` puts B in a later wave, and B is dispatched only after A merges (`skills/coordinator/references/waves.md`). The documented reason is branch skew: "B's worktree will never see A's changes". Correct, but it serializes work that only needed the shape of the interface, not the implementation.
- **The Repo Map only helps with what already exists:** the ContextPacket `<repo_map>` (`docs/specs/repo-map-ast-context-packet.md`) lists signatures already in the repository, not the ones A will create.
- **The Spec is already the right place:** `/vetor:spec` produces RF/RNF and Acceptance Criteria, and the coordinator Spec gate (Phase 2) already tells apart issues with an associated Spec.

## Goals

- Shorten the critical path of batches where B depends on A only through the interface.
- Keep branch skew solved: every worktree starts from a default branch that already contains the interface.
- Make the contract explicit, reviewable by a human and verifiable at merge.

## Non-Goals

- Do not apply the shortcut to data, migration or behavior dependencies: only to interface dependencies declared in the contract.
- Do not generate the contract through a JIT micro-spec, nor in `--headless` without an already approved contract: a wrong contract costs rework in the producer and in every consumer.
- Do not generate implementation from the contract.
- Do not support contracts across different repositories.

## Users / Personas

- **Maintainer writing the Spec** of a feature that crosses modules.
- **Coordinator**, which decides whether the edge `A → B` can become parallel.
- **Producer and consumer workers.**

## Functional Requirements

### RF-01 - Contract section in the Spec

**Priority:** Must

**Description:** The Spec template gains an optional `## Interface Contract` section. Each entry declares an exposed symbol, its signature, the owning module, the producing issue and the consuming issues.

**Acceptance Criteria:**

- [ ] The section is optional: Specs without it stay valid in the Quality Gate.
- [ ] Each entry has `symbol`, `signature`, `module`, `producer (#N)` and `consumers (#M, ...)`.
- [ ] `/vetor:spec` offers the section when the decomposition (step 3) has components in 2 or more modules with a dependency between them.
- [ ] `--validate` reports as a gap an entry with no signature or no producer.

### RF-02 - Edge eligibility for parallelism

**Priority:** Must

**Description:** When building waves, an edge `A → B` becomes eligible for parallelism when A and B reference the same Spec, the Spec has `status: approved` and each symbol B depends on is in the contract with A as producer.

**Acceptance Criteria:**

- [ ] Edges that do not meet all three conditions stay serialized, as today.
- [ ] The plan marks the eligible edge in the wave rationale: `A → B by contract (spec:<slug>)`.
- [ ] In `--headless`, the edge is eligible only if the contract PR (RF-03) is already merged into the default branch.
- [ ] A native `blocked_by` edge without an approved Spec is never relaxed.

### RF-03 - Contract PR before the wave

**Priority:** Must

**Description:** For each eligible contract not yet merged, the coordinator creates a wave `O_0` with a single group: a PR that adds only the interface, with signatures and bodies that fail explicitly ("not implemented"), with no logic.

**Acceptance Criteria:**

- [ ] The contract PR contains only the contract symbols. The diff is rejected if it touches files outside the declared modules.
- [ ] The bodies are stubs that throw an error with the marker `VETOR-PLACEHOLDER(#<producer>)` (see `docs/specs/skeleton-first-tracked-placeholders.md`).
- [ ] The PR goes through the normal `ship`, with CI. In an interactive session, the contract PR merge is confirmed by the user even with `merges autorizados`.
- [ ] Only after `O_0` merges is the wave with producer and consumers dispatched.

**Happy Path:**

1. The approved Spec declares `reportService.list(filter): Report[]`, producer #20, consumer #21.
2. The plan shows `O_0: contract`, `O_1: #20 and #21 in parallel`.
3. The contract PR is merged.
4. #20 implements the service and #21 builds the screen against the interface, at the same time.

**Alternative Flows:**

- The contract PR fails CI: the next wave falls back to serial behavior (A before B) and the report records why.

### RF-04 - Contract in the ContextPacket

**Priority:** Must

**Description:** The wave's workers receive in the ContextPacket the contract entries that concern them.

**Acceptance Criteria:**

- [ ] The producer receives the entries it must implement, with the instruction not to change signatures.
- [ ] The consumer receives the entries it may use, with the instruction to test against the interface, without depending on the implementation.
- [ ] A worker that needs to change a signature writes `BLOCKED_WAITING` instead of changing it: a contract change is a human decision.

### RF-05 - Contract check at merge

**Priority:** Should

**Description:** Before producer and consumers merge, the contract signatures are checked to be unchanged on the branch.

**Acceptance Criteria:**

- [ ] The check compares the signatures of the contract symbols on the branch with those in the Spec, using the Repo Map extractor.
- [ ] A changed signature fails the merge of that group and is escalated.
- [ ] The producer passes only if no contract stub still carries the marker of its own issue.

## Non-Functional Requirements

### RNF-01 - Safety against rework

**Priority:** Must

**Description:** The shortcut never runs without a human-reviewed contract.

**Acceptance Criteria:**

- [ ] No edge is relaxed from a Spec with a `status` other than `approved`.

### RNF-02 - Measurement

**Priority:** Should

**Description:** It must be possible to tell whether the shortcut pays off.

**Acceptance Criteria:**

- [ ] The Coordinator Report records, per contract: waves saved and how many workers blocked asking for a signature change.

## Behavior / States

An edge `A → B` goes through: detected (`waves.md`) → eligible by contract (RF-02) → contract merged (RF-03) → parallel. Any failure along the way returns the edge to the serial state.

## Data

Contract entry: `{ symbol, signature, module, producer, consumers[] }`, in a Markdown table in the Spec's `## Interface Contract` section.

## Integrations / Dependencies

- `templates/spec.md` and `skills/spec/SKILL.md` (steps 3 and 5), `skills/spec/references/validate.md`.
- `skills/coordinator/references/waves.md` and coordinator Phase 2.
- `scripts/context-packet.ts` and `scripts/lib/orchestrator/context-packet.ts` (new contract field).
- Repo Map extractor (`scripts/repo-map.ts`) for RF-05.
- `docs/specs/skeleton-first-tracked-placeholders.md` (stub marker; its RF-02 must ship before this RF-03).
- `docs/specs/plan-ownership-map.md`: the interface file belongs to the contract PR. In the next wave, the producer edits it and the consumers only import it, without that counting as a file intersection.

## Edge Cases

- **Language without explicit interfaces** (plain JavaScript, shell): the stub is a function that throws. RF-05 reports these as not checkable (DEC-05).
- **Consumer that is also the producer of another contract:** allowed, as long as the contract graph is acyclic.
- **Spec approved and then edited:** eligibility uses the contract as of the plan. A later change requires a new plan.

## Error Handling

- Referenced Spec not found: serial edge and a warning in the plan.
- Malformed contract section: serial edge, with the gap reported by `--validate`.

## Security / Privacy

Nothing new.

## Rollout

1. Optional section in the template and the check in `--validate`.
2. RF-02 only as a note in the plan ("would be parallel by contract"), without changing dispatch, to measure the potential gain.
3. RF-03 and RF-04 behind a config key (`interfaceContracts: true`).
4. RF-05.

## Open Questions

- ⚠️ ABERTO: should the contract PR be made by a dedicated worker or by the coordinator itself?
- ⚠️ ABERTO: signatures in the Spec in neutral pseudo-code or in the project's language?

## Decisions

- **DEC-01:** the interface lands on the default branch before the wave, instead of each worker creating a local stub, to keep branch skew solved and avoid conflicts in the same file.
- **DEC-02:** the shortcut sits behind an approved Spec and a config key, because the cost of a wrong contract multiplies by the number of consumers.
- **DEC-03 (#729):** the contract PR is written by a dedicated worker with a contract-only prompt; the coordinator only orchestrates. The maintainer may override this in review.
- **DEC-04 (#729):** contract signatures are written in the project language, so the Repo Map extractor can compare them (#730). The maintainer may override this in review.

- **DEC-05 (#730):** RF-05 compares only top-level exported symbols of TypeScript files (`scripts/lib/orchestrator/contract-check.ts`). Plain JavaScript, shell and member symbols (`a.b`) are reported as `not_checkable` and escalated, never passed silently. The status file `Decisions:` block records the same.

## References

- `skills/coordinator/references/waves.md`
- `docs/specs/repo-map-ast-context-packet.md`
- `templates/spec.md`
- Document "Lições do Protestangelion: orquestração de agentes, engenharia e gestão" (claude.ai, 2026-12-12)

## Revision History

| Date | Author | Change |
|------|--------|--------|
| 2026-12-12 | Vitor Tavares Chaves | Initial draft |
| 2026-12-13 | Vitor Tavares Chaves | Translated to English under the language policy |

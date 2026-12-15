# Coordinator — blueprint routing

> Read on demand by the coordinator `SKILL.md` (Phase 1 triage and Spec gate). Spec:
> `docs/specs/system-blueprint.md`, RF-08.

## `SKIPPED (needs a blueprint)`

- Applies only to an issue that **already has** the `needs-blueprint` label in the `labels` returned
  by Phase 1. If the repository has no such label: no extra lookup, no behavior change.
- The issue leaves the batch with Wave `—`, model `—`, and Action `SKIPPED (needs a blueprint)`,
  **without a JIT micro-spec** and without the Spec-gate question. Reason in the plan: "abstract
  work; run `/vetor:blueprint #<N>`".
- A skipped Lead takes the whole group with it; a skipped Sequential leaves on its own; a `SKIPPED`
  group never blocks the wave transition (same rule as the other `SKIPPED` cases).
- **Never** create the label (`gh label create`): `/vetor:install` is what offers it. Do not add or
  remove labels because of this reason.
- After `/vetor:blueprint`, the user removes the label or creates the derived issues; the issue
  becomes a candidate again only once the label is gone.

## Suggestion `consider /vetor:blueprint #<N>`

- Condition: a non-trivial issue (Spec gate) that touches **3 or more modules** from
  `module-test-map.md` and has **no** associated Spec or blueprint (`docs/blueprints/` mentioned in
  the body or comments, or `knowledge-doc.ts find blueprint:<slug>` returns a result).
- Effect: only a note in the "Ação" column (e.g. `Despachar (⚠️ sem Spec — consider
  /vetor:blueprint #<N>)`, the literal label the plan uses) and in the Coordinator Report. The issue
  **remains** in the batch and follows the normal Spec-gate flow (JIT micro-spec, confirm, or
  generate a Spec). In `--headless` it is text only, never a question.

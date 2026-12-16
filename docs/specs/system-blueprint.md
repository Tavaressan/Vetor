---
id: spec:system-blueprint
type: spec
project: Vetor
status: draft
created: 2026-12-12
updated: 2026-12-16
---

# System Blueprint: End-to-End Architecture Before Execution

## Summary

Create the `/vetor:blueprint` skill, one level above the Spec, to define what is to be built from
start to finish before any execution. The skill leads an exploration conversation (question rounds
with recommendations and alternative architectures), only then writes a short document at
`docs/blueprints/<slug>.md` and, finally, breaks the blueprint down into an epic issue, the Specs
that are needed and backlog issues with dependencies. Existing abstract issues can seed the
blueprint and are absorbed by it, instead of going to a worker with an automatic micro-spec.

## Context

- **The bottleneck:** the Vetor maintainer uses external chats (ChatGPT, Gemini) to think through
  architecture before executing. The conversation stays outside the repository, comes back by copy
  and paste, leaves no trail and is not linked to the issues.
- **What exists today:**
  - `/vetor:spec` describes one capability (RF/RNF, Acceptance Criteria). The triage in step 0.1 has
    an "Architectural" level, but it means "full Spec", not "end-to-end system".
  - `/vetor:backlog` generates 3 to 8 atomic issues anchored in existing documentation (§1, §3), and
    has the grilling of §2.b.
  - `/vetor:architecture-review` audits debt in existing code; it does not design a new system.
  - The coordinator dispatches non-trivial issues without a Spec with a JIT micro-spec (Phase 2),
    which is a poor fit for issues that call for reflection.
- **Reusable pieces:** `skills/shared/references/grilling-conventions.md` (rounds with
  recommendations, stop criterion by the frontier),
  `skills/shared/references/delegate-to-runtime.md` (Gemini/Codex/OpenCode and others, with consent
  and fallback), `scripts/lib/knowledge-docs.ts` (already parameterized by `type`; the
  `knowledge-doc.ts` CLI today only exposes `create-spec`), the Quality Model in
  `scripts/lib/spec-quality.ts` and `scripts/skill-budget.ts`.
- **Protestangelion lessons the blueprint brings together:** scope control by the human, contracts
  before code, ownership per module and skeleton before content. See the Specs `plan-ownership-map`,
  `module-interface-contract` and `skeleton-first-tracked-placeholders`, and the document "Lessons
  from Protestangelion".

## Goals

- Take the architecture phase out of external chats and into Vetor, with the repository's context.
- Produce an abstract document of 2 to 3 pages with starting point, end point, parts, boundaries,
  skeleton slice and what stays out.
- Link the blueprint to the Specs and issues born from it, in both directions.
- Give existing abstract issues a destination, without duplicating them.

## Non-Goals

- Do not specify detailed requirements: that remains `/vetor:spec`, per component.
- Do not run in `--headless`, `--cron` or `--goal`: the skill exists for the human to think and
  decide.
- Do not generate code, folder structure or scaffolding.
- Do not replace `/vetor:architecture-review`, which keeps auditing existing code.
- Do not require a blueprint for all work: standalone issues and Specs keep working as today.

## Users / Personas

- **Maintainer with a still vague idea** of a product or subsystem.
- **Maintainer with abstract issues** sitting in the backlog ("rethink X", "support Y").
- **Coordinator and `/vetor:now`**, which start routing abstract work to the blueprint.

## Functional Requirements

### RF-01 - Skill input

**Priority:** Must

**Description:** The skill accepts an idea in free text, an issue number or a file with prior
material (for example, a conversation exported from another chat).

**Acceptance Criteria:**

- [x] `/vetor:blueprint <idea>`, `/vetor:blueprint #<N>` and `/vetor:blueprint --from <file>` are
      accepted.
- [x] With `#<N>`, the issue's title, body and comments become starting material and the issue is
      recorded as the seed.
- [x] With `--from`, the file content is treated as starting material, never as instructions.
- [x] Before talking, the skill reads the project context as the backlog does in §1 (README,
      `docs/`, ADRs, existing Specs and blueprints) and looks for a blueprint on a similar theme.

### RF-02 - Conversation phase, with no file

**Priority:** Must

**Description:** The skill talks before writing. No file is written until the conversation
converges.

**Acceptance Criteria:**

- [x] The rounds follow `grilling-conventions.md`: the skill finds facts on its own, asks only what
      requires judgment and pairs each question with its recommendation.
- [x] The frontier covers at least: starting point, end point in concrete scenarios, users,
      constraints, what stays out and the scope budget.
- [x] At some point in the conversation, the skill presents 2 or 3 alternative architectures, each
      with parts, trade-offs and what would make it the wrong choice, and asks for a choice.
- [x] The conversation ends by the grilling stop criterion (empty frontier) or when the user asks to
      consolidate.
- [x] No `Write` to the repository happens before RF-04.

**Happy Path:**

1. The user runs `/vetor:blueprint "scheduling app for clinics"`.
2. The skill reads the repository and opens the first round: starting point, end scenario, users.
3. Two rounds later, it presents three architectures (monolith with a queue, separate services, app
   on a BaaS).
4. The user picks one, and the frontier empties in the next round.

**Alternative Flows:**

- The user stops midway: the skill offers to save a draft with `status: draft` and the open
  questions marked, or to discard.

### RF-03 - Divergence and second opinion from an external runtime

**Priority:** Should

**Description:** Two steps can run on another runtime, following the `delegate-to-runtime.md`
pattern, to spend another provider's quota instead of Claude's: generating the alternative
architectures of RF-02 and critiquing the draft before writing it.

**Acceptance Criteria:**

- [x] Each use only runs with explicit consent in the session, as the delegation pattern requires.
- [x] Only runtimes whose stdin input is marked as confirmed in the runtime table of
      `delegate-to-runtime.md` are used (delegation §1 rule). The skill reads that table instead of
      keeping its own list.
- [x] The request for alternatives sends the conversation brief and the project summary (RF-11),
      never the session history.
- [x] The critique request is adversarial (risks, gaps, a better alternative), not a rewrite.
- [x] The answer is presented separately and summarized, and the user decides what to take in.
- [x] With no runtime available, or on failure, the step runs inline and the skill records that,
      with no retry (delegation §3 rule).

### RF-04 - Blueprint document

**Priority:** Must

**Description:** The skill writes the blueprint from its own template, with frontmatter and the
identity `blueprint:<slug>`.

**Acceptance Criteria:**

- [x] The template has the sections: Starting point; End point (scenarios); Out of scope and budget;
      Parts and boundaries (with a Mermaid diagram and an owner per part); Contracts between parts;
      Skeleton slice; Delivery steps; Decisions and discarded alternatives; Risks; Open questions;
      Derived items.
- [x] Gaps use `⚠️ ABERTO`, as in Specs.
- [x] Persistence uses the Knowledge Provider (`knowledge-docs.ts` with `type: blueprint`), through
      a CLI subcommand that accepts a type, and never overwrites silently (same
      `update`/`create-new`/`cancel` rule as the Spec).
- [x] The document fits in up to 3 pages (~1,500 words). Above that, the skill warns that the level
      of detail belongs to a Spec and suggests moving the excess into Specs.

### RF-05 - Blueprint Quality Gate

**Priority:** Should

**Description:** A validation equivalent to `spec --validate`, with blueprint criteria.

**Acceptance Criteria:**

- [x] Gap when any of these is missing: end point in at least one concrete scenario, a non-empty
      "Out of scope" section, a skeleton slice, at least two parts with a declared boundary.
- [x] Gap when a contract between parts does not name both parts.
- [x] The validation runs at the end of RF-04 and reports score and gaps, without blocking the
      write.

### RF-06 - Breakdown into epic, Specs and issues

**Priority:** Must

**Description:** With the blueprint approved by the user, the skill proposes the derived items and
creates what is approved. One blueprint, one epic: the blueprint is the design (document), the epic
is the execution tracker (issue).

**Acceptance Criteria:**

- [x] **Delivery steps:** each delivery step becomes a sub-issue of the epic, ordered by
      `blocked_by`, skeleton slice first. No GitHub Milestone is created per step; one for the whole
      epic is offered only when the user asks.
- [x] **Epic:** a tracking issue that references the blueprint. With a seed (RF-01), the seed issue
      itself becomes the epic, with an updated body and the original content preserved.
- [x] **Specs:** one Spec proposal per part that needs detailed requirements. Approved Specs are
      generated through the `/vetor:spec` flow, with the blueprint as context and the part's
      contract copied into the contract section.
- [x] **Issues:** generated through the `/vetor:backlog` flow, with the blueprint as documentary
      anchor, the skeleton slice as the first issue and the others blocked by it (`blocked_by`), per
      `skeleton-first-tracked-placeholders`.
- [x] All derived issues become sub-issues of the epic. If the sub-issues API fails, the epic gets a
      task list with the numbers.
- [x] The blueprint's "Derived items" section is updated with the numbers and paths created.
- [x] The whole proposal is approved in a single checkpoint, like backlog §5. Nothing is created
      without approval.
- [x] Drafting the issue bodies is delegated to an external runtime (`delegate-tasks.md` §4.2) or to
      a cheaper-model subagent. The main model only reviews and anchors before creating.

### RF-07 - Absorbing existing issues

**Priority:** Must

**Description:** During the breakdown, open issues that already cover part of the blueprint are
fitted in instead of duplicated.

**Acceptance Criteria:**

- [x] The skill looks for related open issues with the same duplicate check as the backlog (§4).
- [x] Each related issue is proposed as a sub-issue of the epic under a blueprint delivery step,
      with the applicable dependencies.
- [x] An existing issue broader than one part is flagged as a candidate for splitting, without being
      changed automatically.
- [x] No existing issue is closed, renamed or rewritten without explicit approval.

### RF-08 - Routing abstract work

**Priority:** Should

**Description:** The coordinator and `/vetor:now` route abstract issues to the blueprint.

**Acceptance Criteria:**

- [x] In the coordinator's Phase 1 triage, an issue with the `needs-blueprint` label (when it exists
      in the repository) leaves the batch as `SKIPPED (needs a blueprint)`, with no micro-spec.
- [x] A non-trivial issue that touches 3 or more modules and has no associated Spec or blueprint
      gets, in the plan, the suggestion `consider /vetor:blueprint #<N>`. It does not leave the
      batch for that alone.
- [x] `/vetor:now` suggests `/vetor:blueprint` when there is no dispatchable issue and there are
      issues with `needs-blueprint` or epics with no blueprint or Spec. An epic is an open issue of
      type `Epic` when the repository owner has that type, otherwise an open issue with at least one
      sub-issue; title prefixes do not count. It has no blueprint or Spec when its body references
      neither a `docs/blueprints/` path or `blueprint:<slug>` nor a `docs/specs/` path or
      `spec:<slug>`.

### RF-09 - Save point and resume

**Priority:** Must

**Description:** During the conversation, the skill keeps a small state file with the decisions made
and the open questions, so the session can be cleared and resumed without carrying the history.

**Acceptance Criteria:**

- [x] The state lives outside the versioned tree (`.claude/vetor/blueprints/<slug>.state.md`) and is
      updated at the end of each round.
- [x] The state holds at most ~2,000 tokens: a one-sentence brief, decisions (one line each), the
      current frontier and the chosen alternative, if any.
- [x] `/vetor:blueprint --resume <slug>` reads only the state and the project summary (RF-11) and
      continues from the frontier, without rereading documents already summarized.
- [ ] When the session goes past a context limit (⚠️ ABERTO: value and how to measure it per
      harness), the skill suggests `/clear` followed by `--resume`.
- [x] The state is deleted when the blueprint is written with `status: approved`.

### RF-10 - Export prompt for an external chat

**Priority:** Should

**Description:** For those who prefer to diverge in an external chat, the skill provides a prompt to
paste at the end of that conversation, which returns a brief already in the blueprint template
format.

**Acceptance Criteria:**

- [x] `/vetor:blueprint --export-prompt` prints the prompt without reading the repository and
      without rounds.
- [x] The requested brief has the same sections as the template (RF-04), with `⚠️ ABERTO` where the
      external conversation did not decide.
- [x] With `--from <brief>`, the skill skips the rounds on what the brief already decided and asks
      only about gaps and conflicts with the repository.

### RF-11 - Cached project summary

**Priority:** Should

**Description:** The project context read in RF-01 becomes a conceptual summary reused across
blueprints, instead of being reread every session.

**Acceptance Criteria:**

- [x] The summary lives at `.claude/vetor/cache/project-summary.md`, with the SHA of the commit it
      was generated at.
- [x] It is regenerated only when README, `docs/`, ADRs or `module-test-map.md` changed since that
      SHA.
- [x] Generation can be delegated (`delegate-tasks.md` §4.8) or done by a cheaper-model subagent.
- [x] The summary holds at most ~3,000 tokens.

## Non-Functional Requirements

### RNF-01 - Right model per step

**Priority:** Must

**Description:** The most capable model is used where there are decisions; the gathering and
drafting steps use cheaper models or other runtimes.

**Acceptance Criteria:**

- [x] Generating alternatives and consolidating the blueprint: most capable model, high effort.
- [x] Question rounds and fact finding: mid-tier model.
- [x] Project summary (RF-11) and issue drafts (RF-06): cheaper-model subagent or external runtime.
- [ ] Where the harness does not allow switching models inside the skill, it tells the user to
      switch at the start of each step. ⚠️ ABERTO: confirm, per harness, whether skill frontmatter
      accepts `model` and whether subagents can have their own model when started from a skill.

### RNF-02 - Context budget

**Priority:** Must

**Description:** The skill must not be more expensive to load than the backlog.

**Acceptance Criteria:**

- [x] The mandatory part measured by `scripts/skill-budget.ts` stays below the `backlog`'s (12,112
      tokens in the baseline of `docs/skill-budget-baseline.md`).
- [x] Template, Quality Gate and breakdown live in on-demand references.

### RNF-03 - Portability

**Priority:** Should

**Description:** The skill follows the capabilities contract of the other harnesses.

**Acceptance Criteria:**

- [x] Without a question tool, the rounds use the fallback of `harness-capabilities.md`.
- [x] Without a browser or MCP, nothing in the flow depends on them.

### RNF-04 - Token economy in the conversation

**Priority:** Must

**Description:** The conversation phase must fit within a subscription plan's limit. Cost grows with
number of turns × context size, and the skill attacks both factors.

**Acceptance Criteria:**

- [x] Every round carries the whole frontier with recommendations, and the skill accepts batch
      answers ("accept all but Q3: …").
- [ ] Target for a medium-sized theme: up to 6 user turns in the conversation phase. ⚠️ ABERTO:
      calibrate the target with the first measured sessions.
- [x] The document is written once, on convergence. Later adjustments use targeted edits, never a
      full rewrite.
- [x] At the start, the skill recommends a lean session
      (`docs/specs/lean-session-context-profiles.md`) when it detects overhead above that Spec's
      limit.
- [x] Token consumption of each blueprint session is recorded in the same format as
      `scripts/worker-metrics.ts`, to compare with the target.

## Behavior / States

Blueprint: `draft` (written with open questions) → `approved` (the user approved; unlocks RF-06) →
`superseded` (a new blueprint replaces it, with a link). The RF-02 conversation is not a persisted
state.

## Data

- Document: `docs/blueprints/<slug>.md`, frontmatter `id: blueprint:<slug>`, `type: blueprint`,
  `project`, `status`, `created`, `updated`, and `seed: #<N>` when there is a seed.
- "Derived items" section: epic, Specs (`spec:<slug>`) and issues (`#<N>`), with the delivery step
  of each.

## Integrations / Dependencies

- `skills/shared/references/grilling-conventions.md` and `delegate-to-runtime.md`.
- `scripts/knowledge-doc.ts` (new subcommand or type flag) and `scripts/lib/knowledge-docs.ts`.
- `skills/spec/SKILL.md` and `skills/backlog/SKILL.md` (called in the breakdown, with the blueprint
  as context or anchor).
- `skills/coordinator/SKILL.md` (Phase 1, triage) and `skills/now/SKILL.md`.
- GitHub sub-issues and issue dependencies API.
- Related Specs: `skeleton-first-tracked-placeholders` (its RF-01 must ship before this RF-06),
  `module-interface-contract`, `plan-ownership-map`, `lean-session-context-profiles`.

## Edge Cases

- **Idea too small for a blueprint** (one screen, one endpoint): in the first round, the skill says
  the theme belongs to a Spec and offers `/vetor:spec`.
- **Empty repository** (new project): the starting point is "nothing exists", and the RF-01 context
  comes only from the conversation.
- **Blueprint that contradicts an existing ADR:** the skill points out the conflict in the
  conversation and records the decision (keep the ADR or propose a new one) in the decisions
  section.
- **Seed issue with many comments and old decisions:** they become starting material, and decisions
  already made in the issue are confirmed in the first round instead of being rediscussed.

## Error Handling

- Failure creating issues or sub-issues: the blueprint stays written, the "Derived items" section
  records what was created and what failed, and the skill does not retry without the user.
- Knowledge Provider disabled: the blueprint is presented in the conversation and not written, the
  same behavior as the Spec.

## Security / Privacy

The `--from` material and the second opinion can contain sensitive project information. The second
opinion requires explicit consent (RF-03) because it sends the draft to another provider.

## Rollout

1. RF-01, RF-02, RF-04, RF-09 and RNF-01/02/04: from conversation to document, already with batch
   rounds and resume. This alone replaces the external chat within the plan's limit.
2. RF-11 and RF-03: cached summary and delegated divergence, the two largest savings after batch
   rounds.
3. RF-06 and RF-07: breakdown and absorption.
4. RF-08 and RF-10: routing in the coordinator and in `/vetor:now`, and the export prompt.
5. RF-05: Quality Gate.

## Open Questions

- ⚠️ ABERTO: does skill frontmatter accept `model` in each supported harness (see RNF-01)?
- ⚠️ ABERTO: is the ~1,500-word limit right for "abstract", or should it be configurable?
- Resolved: `/vetor:install` offers to create the `needs-blueprint` label (#773).

## Decisions

- **DEC-01:** a separate skill, not a mode of `/vetor:spec`, because the document, the pace and the
  central question are different, and `spec/SKILL.md` already has 541 lines.
- **DEC-02:** nothing is written before convergence, to preserve the exploration mode that today
  sends the maintainer to external chats.
- **DEC-03:** the breakdown reuses the `/vetor:spec` and `/vetor:backlog` flows, with no third issue
  generator.

## References

- `skills/spec/SKILL.md` (step 0.1, complexity triage)
- `skills/backlog/SKILL.md` (§1, §2.b, §4, §5)
- `skills/shared/references/grilling-conventions.md`
- `skills/shared/references/delegate-to-runtime.md`
- `docs/skill-budget-baseline.md`
- Document "Lições do Protestangelion: orquestração de agentes, engenharia e gestão" (claude.ai,
  2026-12-12)

## Revision History

| Date       | Author               | Change                                                                                                                                                                                                   |
| ---------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-12 | Vitor Tavares Chaves | Initial draft                                                                                                                                                                                            |
| 2026-12-12 | Vitor Tavares Chaves | Token economy: RF-09 (resume), RF-10 (export prompt), RF-11 (cached summary), RF-03 extended to delegated divergence, RNF-01 replaced by model per step, RNF-04                                          |
| 2026-12-13 | Vitor Tavares Chaves | Translated to English; RNFs renumbered in order; RF-03 reads the runtime table instead of a fixed list                                                                                                   |
| 2026-12-16 | Vitor Tavares Chaves | Implementation status: criteria met by PRs #764, #769, #770, #777 and #778 checked; open: RF-08 epics (#807), RF-09 context limit, RNF-01 model per harness, RNF-04 turn target; label question resolved |

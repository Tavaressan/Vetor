# ADR-003: Portable Workflows and Capability-Based Tool Integrations

- **Status:** Accepted
- **Date:** 2026-12-08
- **Amended:** 2026-12-08 — Phase 0 contract alignment with ADR-002/A1 (#669); Amendments A2 and A3 clarify the project-owned web 3D runtime boundary and remove the out-of-scope web operation
- **Decision Owners:** Vetor Project
- **Scope:** Skills, Tool Integrations, Capability Discovery, Cross-Harness Workflows
- **Related:** [ADR-001](ADR-001-runtime-independence.md), [ADR-002](ADR-002-capability-based-execution-routing.md)

---

## 1. Context

Vetor distributes reusable development workflows through skills and integrates with multiple agent
harnesses. Its architecture is intentionally runtime-independent: users should be able to choose
their preferred harness and tools without making a specific vendor or execution environment
mandatory.

A recurring limitation appears when a workflow depends on specialized external software. A skill
can explain how to use a tool, but instructions alone do not provide access to that tool, prove that
it is installed, or establish that the current machine can perform the required operation.

The initial motivating use case is a 3D production workflow for the Sakura Grove portfolio. It
requires coordination between agent harnesses and authoring and validation tools such as Blender,
Blender's Python API, optional MCP integrations, renderers, and asset validators. The portfolio's
Three.js / React Three Fiber runtime is owned by the consuming project, as clarified in Amendment
A2; it is not a Vetor tool integration.

The same architectural problem applies to other domains: browser automation, design tools, CAD,
audio/video production, containers, databases, and local development services.

The architecture must support reusable workflows and shared tool integrations without turning
Vetor into a vendor-specific wrapper or requiring every harness to implement every integration.

## 2. Problem Statement

Vetor needs a consistent way to:

1. Distribute domain workflows across supported harnesses.
2. Describe the capabilities required by a task or workflow step.
3. Discover which tools and integrations are available in the current environment.
4. Distinguish declared, detected, and operational capabilities.
5. Expose optional shared integrations through explicit adapters.
6. Preserve user authorization and harness-native permission boundaries.
7. Keep project artifacts and workflow state portable across machines.
8. Integrate with ADR-002 execution planning without duplicating its responsibilities.

## 3. Decision

Adopt a **hybrid workflow-and-adapter architecture**.

The architecture has two complementary extension mechanisms:

- **Portable workflows:** skills and supporting references describe procedures, constraints, and
  expected outputs in formats supported by each harness.
- **Shared tool adapters:** optional integrations expose reusable tool capabilities through explicit,
  documented contracts when sharing the integration across harnesses provides material value.

Neither mechanism replaces the other. A skill does not become a tool adapter, and an adapter does
not own domain workflow policy.

The 3D Production domain will be the first pilot for validating this architecture. It is a pilot
domain, not a reason to introduce a generic plugin marketplace or a large universal tool framework.

### 3.1 Architectural Principles

1. **Runtime independence:** no agent harness is mandatory.
2. **Tool independence:** users may use native tools, MCP servers, CLIs, APIs, or manual workflows.
3. **Portable workflow first:** a workflow must remain useful when an optional adapter is unavailable.
4. **Adapters when justified:** build shared adapters only where repeated integration logic or
   cross-harness consistency provides measurable value.
5. **Capability over vendor identity:** workflows request operations, not a hardcoded product name.
6. **Explicit authorization:** discovery does not grant permission to invoke a tool.
7. **Verified availability:** a configured endpoint or installed executable is not automatically
   proof that an operation works.
8. **Incremental evolution:** preserve existing installer, skill, delegation, and orchestration
   mechanisms unless a concrete gap requires change.
9. **Project portability:** durable artifacts and decisions belong in project-controlled storage,
   not only in an agent session or a machine-local context.
10. **Explainability:** the system must report why an integration was selected or rejected.

## 4. Conceptual Architecture

The architecture separates workflow intent, capability requirements, tool integration, and execution.

```mermaid
flowchart TB
    USER["User / Project Workflow"]
    SKILL["Portable Skills and References"]
    PROFILE["Task / Workflow Requirements"]
    PLANNER["Capability Matching / Execution Planner"]

    subgraph ENV["Current Machine and Harness"]
        HARNESS["Agent Harness"]
        DISCOVERY["Local Discovery and Verification"]
        REGISTRY["Available Tool Capabilities"]
        ADAPTERS["Optional Tool Adapters"]
        NATIVE["Native CLIs / APIs / MCP Servers"]
    end

    USER --> HARNESS
    HARNESS --> SKILL
    SKILL --> PROFILE
    PROFILE --> PLANNER
    DISCOVERY --> REGISTRY
    REGISTRY --> PLANNER
    PLANNER --> ADAPTERS
    ADAPTERS --> NATIVE
    HARNESS -. "Native workflow fallback" .-> NATIVE
```

This diagram is conceptual. It does not authorize a new universal runtime or imply that all
harnesses must communicate with one persistent Vetor daemon.

### 4.1 Portable Workflow Layer

Skills remain the primary distribution mechanism for domain procedures. They may include:

- Workflow stages and decision criteria.
- Required and optional capabilities.
- Tool invocation guidance for supported environments.
- Input and output contracts.
- Quality gates and validation procedures.
- Fallback procedures when a capability is missing.
- References, templates, and scripts.

Skills must not assume that a specific MCP server, executable, or GUI application is installed.
They must check availability or clearly explain the manual alternative.

### 4.2 Tool Adapter Layer

An adapter provides a stable Vetor-facing interface to an external tool or service.

An adapter may wrap:
- A local executable or CLI.
- A local application API.
- An MCP server.
- An HTTP API.
- A platform-specific integration.

Adapters are optional and must be independently discoverable. They must not contain project-specific
workflow policy or silently bypass the native permission model of the invoking harness.

### 4.3 Harness Integration

Harness-specific packaging remains the responsibility of existing integration and installer
mechanisms.

Where a harness already supports a tool protocol natively, Vetor may provide configuration or
instructions instead of building another transport layer. A shared adapter is justified only when it
provides a stable cross-harness contract or reusable behavior that native integrations do not
adequately provide.

The architecture must not require Claude Code, Codex, OpenCode, Cursor, or Antigravity to adopt an
identical internal tool API.

## 5. Capability Model (aligned with ADR-002 Amendment A1)

The first draft of this section proposed a `CapabilityDescriptor` with a single `status` field
(`declared | detected | verified | unavailable | degraded`) and a free `operations` list. Phase 0
(#669) compared it with the contract that ADR-002 Amendment A1 actually implemented in
`scripts/lib/capabilities/` and `scripts/lib/execution/`. The draft is **superseded** by the model
below, which reuses the A1 types instead of introducing a competing registry.

### 5.1 Three Distinct Concepts

| Concept | Example | Owned by | Contract |
|---|---|---|---|
| Harness capability | `terminal`, `filesystem`, `git`, `mcp`, `browser` | ADR-002 Capability Registry (unchanged) | `CapabilityName`, `HarnessDescriptor`, `HarnessObservation` in `scripts/lib/capabilities/types.ts` |
| Tool | Blender (CLI access), Blender MCP (MCP access) | Static tool profile (this ADR) | `ToolDescriptor` (§5.3) |
| Tool operation | `3d.scene.inspect`, `3d.asset.export.glb` | Declared by a tool profile, observed by a probe | `ToolOperationId` (§5.5) |

Rules that follow from A1:

1. **A tool is not an executor.** Tools are never registered in `CapabilityRegistry`, never listed in
   `execution.authorizedExecutors`, and are not visible to `planExecution`. Registering Blender as a
   `HarnessDescriptor` would make it a routing candidate and change dispatch, which this ADR does
   not authorize.
2. **Tool operations are not harness capabilities.** `CAPABILITY_NAMES` stays a closed list of what
   an executor offers to every task (A1 §16.1). Tool operations are not added to it, and A1's removal
   of `domains`/`operations` from `HarnessDescriptor` (deferred to ADR-002 Phase 5) is preserved.
3. **`TaskProfile.operations` is a different field.** In `scripts/lib/execution/types.ts` it holds
   derived, non-gating task kinds (`feat`, `fix`, …) taken from the issue title. Tool operation ids
   never flow into it, and tool availability never gates routing (see open question 7).
4. **A tool access path depends on harness capabilities, expressed with the existing type.** The
   Blender CLI path needs the core capabilities `terminal` and `filesystem`; an MCP path needs `mcp`.
   A tool profile lists them as `requiresHarness: CapabilityName[]`.
5. **No second registry.** Tool profiles are static data exported from a module (like
   `profiles/mod.ts`); queries are pure functions over profiles and observations. There is no
   registration API, persistence or selection logic for tools.

### 5.2 Reused A1 Primitives

| A1 primitive (`scripts/lib/capabilities/`) | Reuse for tools |
|---|---|
| `EvidenceLevel` = `declared \| verified \| operational` | Same levels for each tool operation |
| `CapabilityState` = `supported \| unsupported \| unknown` | Same states for each tool operation |
| `CapabilityClaim { state, source }` (source mandatory) | Same shape for declared tool operations |
| `HarnessObservation.installed`, `.version`, `.availability`, `.sideEffects` | Same fields and meaning in `ToolObservation` |
| `resolveEffective` merge rules (`evidence.ts`): higher level wins, `unsupported` wins a same-level tie, declared claims are dropped when the newest observed version is outside `versionRange` | Same rules. The merge is generalized over the key type so both resolvers share one implementation |
| `meetsEvidence(capability, mode)` | Usable unchanged on an effective tool operation |
| Passive discovery without spawn; version probe opt-in with `sideEffects: "possible"` (A1 §16.4 Q2) | Same tiers for tools (§5.4) |

### 5.3 Tool Profile and Observation Contract

```ts
import type {
  CapabilityClaim,
  CapabilityName,
  CapabilityState,
  EvidenceLevel,
  HarnessObservation,
} from "../types.ts";

/** Static, declared profile of one access path to one tool. Never holds runtime state. */
interface ToolDescriptor {
  descriptorVersion: 1;
  id: string; // kebab-case: "blender", later possibly "blender-mcp"
  access: "cli" | "mcp";
  command?: string; // executable name resolved in PATH; never an absolute path
  versionRange?: string; // same semver-range semantics as HarnessDescriptor.versionRange
  requiresHarness: CapabilityName[];
  declared: Partial<Record<ToolOperationId, CapabilityClaim>>;
}

/** Result of one probe run. Immutable and never persisted in shared project state. */
interface ToolObservation {
  toolId: string;
  observedAt: string; // ISO 8601
  probe: "passive" | "version" | "verify";
  installed?: boolean;
  version?: string;
  operations: Partial<
    Record<ToolOperationId, {
      state: CapabilityState;
      level: Exclude<EvidenceLevel, "declared">;
      source: string;
    }>
  >;
  availability?: HarnessObservation["availability"];
  failure?: { kind: "timeout" | "error" | "unparseable"; detail: string };
  sideEffects: "none" | "possible";
}
```

The executable path is deliberately absent from both types: it is machine-local state (§7.2) and is
shown only on explicit request by a diagnostic command, never stored.

### 5.4 Verification Tiers and Evidence

| Tier | Trigger | What runs | Evidence produced | `sideEffects` |
|---|---|---|---|---|
| passive | default | PATH lookup with `stat`, no spawn | `installed` | `none` |
| version | explicit flag | `<command> --version`, bounded timeout | `version`, or `failure` | `possible` (A1 convention: a shim may install on first call) |
| verify | explicit flag | a fixed, bounded check per operation, in background mode, with no file written outside a temporary directory | operation `level: "verified"` with source `probe:<tool>-verify@<n>` | `possible` |
| operational | — | none in the pilot (same as A1) | — | — |

Rules:

- A version is taken only from the output of a real execution, never from a file or directory name.
- Finding an executable or an endpoint never sets an operation to `verified`.
- A probe that times out or errors after the executable was resolved yields a `failure` and never
  yields `unsupported` for the operations: the cause is unknown.
- Observations are computed per invocation. Persisting them, and therefore freshness via
  `maxAgeMs`, is an open question (§13, question 8).

### 5.5 Operation Identifiers

- Format: lowercase dot-separated segments, `^[a-z0-9]+(\.[a-z0-9-]+)+# ADR-003: Portable Workflows and Capability-Based Tool Integrations

- **Status:** Accepted
- **Date:** 2026-12-08
- **Amended:** 2026-12-08 — Phase 0 contract alignment with ADR-002/A1 (#669); Amendments A2 and A3 clarify the project-owned web 3D runtime boundary and remove the out-of-scope web operation
- **Decision Owners:** Vetor Project
- **Scope:** Skills, Tool Integrations, Capability Discovery, Cross-Harness Workflows
- **Related:** [ADR-001](ADR-001-runtime-independence.md), [ADR-002](ADR-002-capability-based-execution-routing.md)

---

## 1. Context

Vetor distributes reusable development workflows through skills and integrates with multiple agent
harnesses. Its architecture is intentionally runtime-independent: users should be able to choose
their preferred harness and tools without making a specific vendor or execution environment
mandatory.

A recurring limitation appears when a workflow depends on specialized external software. A skill
can explain how to use a tool, but instructions alone do not provide access to that tool, prove that
it is installed, or establish that the current machine can perform the required operation.

The initial motivating use case is a 3D production workflow for the Sakura Grove portfolio. It
requires coordination between agent harnesses and authoring and validation tools such as Blender,
Blender's Python API, optional MCP integrations, renderers, and asset validators. The portfolio's
Three.js / React Three Fiber runtime is owned by the consuming project, as clarified in Amendment
A2; it is not a Vetor tool integration.

The same architectural problem applies to other domains: browser automation, design tools, CAD,
audio/video production, containers, databases, and local development services.

The architecture must support reusable workflows and shared tool integrations without turning
Vetor into a vendor-specific wrapper or requiring every harness to implement every integration.

## 2. Problem Statement

Vetor needs a consistent way to:

1. Distribute domain workflows across supported harnesses.
2. Describe the capabilities required by a task or workflow step.
3. Discover which tools and integrations are available in the current environment.
4. Distinguish declared, detected, and operational capabilities.
5. Expose optional shared integrations through explicit adapters.
6. Preserve user authorization and harness-native permission boundaries.
7. Keep project artifacts and workflow state portable across machines.
8. Integrate with ADR-002 execution planning without duplicating its responsibilities.

## 3. Decision

Adopt a **hybrid workflow-and-adapter architecture**.

The architecture has two complementary extension mechanisms:

- **Portable workflows:** skills and supporting references describe procedures, constraints, and
  expected outputs in formats supported by each harness.
- **Shared tool adapters:** optional integrations expose reusable tool capabilities through explicit,
  documented contracts when sharing the integration across harnesses provides material value.

Neither mechanism replaces the other. A skill does not become a tool adapter, and an adapter does
not own domain workflow policy.

The 3D Production domain will be the first pilot for validating this architecture. It is a pilot
domain, not a reason to introduce a generic plugin marketplace or a large universal tool framework.

### 3.1 Architectural Principles

1. **Runtime independence:** no agent harness is mandatory.
2. **Tool independence:** users may use native tools, MCP servers, CLIs, APIs, or manual workflows.
3. **Portable workflow first:** a workflow must remain useful when an optional adapter is unavailable.
4. **Adapters when justified:** build shared adapters only where repeated integration logic or
   cross-harness consistency provides measurable value.
5. **Capability over vendor identity:** workflows request operations, not a hardcoded product name.
6. **Explicit authorization:** discovery does not grant permission to invoke a tool.
7. **Verified availability:** a configured endpoint or installed executable is not automatically
   proof that an operation works.
8. **Incremental evolution:** preserve existing installer, skill, delegation, and orchestration
   mechanisms unless a concrete gap requires change.
9. **Project portability:** durable artifacts and decisions belong in project-controlled storage,
   not only in an agent session or a machine-local context.
10. **Explainability:** the system must report why an integration was selected or rejected.

## 4. Conceptual Architecture

The architecture separates workflow intent, capability requirements, tool integration, and execution.

```mermaid
flowchart TB
    USER["User / Project Workflow"]
    SKILL["Portable Skills and References"]
    PROFILE["Task / Workflow Requirements"]
    PLANNER["Capability Matching / Execution Planner"]

    subgraph ENV["Current Machine and Harness"]
        HARNESS["Agent Harness"]
        DISCOVERY["Local Discovery and Verification"]
        REGISTRY["Available Tool Capabilities"]
        ADAPTERS["Optional Tool Adapters"]
        NATIVE["Native CLIs / APIs / MCP Servers"]
    end

    USER --> HARNESS
    HARNESS --> SKILL
    SKILL --> PROFILE
    PROFILE --> PLANNER
    DISCOVERY --> REGISTRY
    REGISTRY --> PLANNER
    PLANNER --> ADAPTERS
    ADAPTERS --> NATIVE
    HARNESS -. "Native workflow fallback" .-> NATIVE
```

This diagram is conceptual. It does not authorize a new universal runtime or imply that all
harnesses must communicate with one persistent Vetor daemon.

### 4.1 Portable Workflow Layer

Skills remain the primary distribution mechanism for domain procedures. They may include:

- Workflow stages and decision criteria.
- Required and optional capabilities.
- Tool invocation guidance for supported environments.
- Input and output contracts.
- Quality gates and validation procedures.
- Fallback procedures when a capability is missing.
- References, templates, and scripts.

Skills must not assume that a specific MCP server, executable, or GUI application is installed.
They must check availability or clearly explain the manual alternative.

### 4.2 Tool Adapter Layer

An adapter provides a stable Vetor-facing interface to an external tool or service.

An adapter may wrap:
- A local executable or CLI.
- A local application API.
- An MCP server.
- An HTTP API.
- A platform-specific integration.

Adapters are optional and must be independently discoverable. They must not contain project-specific
workflow policy or silently bypass the native permission model of the invoking harness.

### 4.3 Harness Integration

Harness-specific packaging remains the responsibility of existing integration and installer
mechanisms.

Where a harness already supports a tool protocol natively, Vetor may provide configuration or
instructions instead of building another transport layer. A shared adapter is justified only when it
provides a stable cross-harness contract or reusable behavior that native integrations do not
adequately provide.

The architecture must not require Claude Code, Codex, OpenCode, Cursor, or Antigravity to adopt an
identical internal tool API.

## 5. Capability Model (aligned with ADR-002 Amendment A1)

The first draft of this section proposed a `CapabilityDescriptor` with a single `status` field
(`declared | detected | verified | unavailable | degraded`) and a free `operations` list. Phase 0
(#669) compared it with the contract that ADR-002 Amendment A1 actually implemented in
`scripts/lib/capabilities/` and `scripts/lib/execution/`. The draft is **superseded** by the model
below, which reuses the A1 types instead of introducing a competing registry.

### 5.1 Three Distinct Concepts

| Concept | Example | Owned by | Contract |
|---|---|---|---|
| Harness capability | `terminal`, `filesystem`, `git`, `mcp`, `browser` | ADR-002 Capability Registry (unchanged) | `CapabilityName`, `HarnessDescriptor`, `HarnessObservation` in `scripts/lib/capabilities/types.ts` |
| Tool | Blender (CLI access), Blender MCP (MCP access) | Static tool profile (this ADR) | `ToolDescriptor` (§5.3) |
| Tool operation | `3d.scene.inspect`, `3d.asset.export.glb` | Declared by a tool profile, observed by a probe | `ToolOperationId` (§5.5) |

Rules that follow from A1:

1. **A tool is not an executor.** Tools are never registered in `CapabilityRegistry`, never listed in
   `execution.authorizedExecutors`, and are not visible to `planExecution`. Registering Blender as a
   `HarnessDescriptor` would make it a routing candidate and change dispatch, which this ADR does
   not authorize.
2. **Tool operations are not harness capabilities.** `CAPABILITY_NAMES` stays a closed list of what
   an executor offers to every task (A1 §16.1). Tool operations are not added to it, and A1's removal
   of `domains`/`operations` from `HarnessDescriptor` (deferred to ADR-002 Phase 5) is preserved.
3. **`TaskProfile.operations` is a different field.** In `scripts/lib/execution/types.ts` it holds
   derived, non-gating task kinds (`feat`, `fix`, …) taken from the issue title. Tool operation ids
   never flow into it, and tool availability never gates routing (see open question 7).
4. **A tool access path depends on harness capabilities, expressed with the existing type.** The
   Blender CLI path needs the core capabilities `terminal` and `filesystem`; an MCP path needs `mcp`.
   A tool profile lists them as `requiresHarness: CapabilityName[]`.
5. **No second registry.** Tool profiles are static data exported from a module (like
   `profiles/mod.ts`); queries are pure functions over profiles and observations. There is no
   registration API, persistence or selection logic for tools.

### 5.2 Reused A1 Primitives

| A1 primitive (`scripts/lib/capabilities/`) | Reuse for tools |
|---|---|
| `EvidenceLevel` = `declared \| verified \| operational` | Same levels for each tool operation |
| `CapabilityState` = `supported \| unsupported \| unknown` | Same states for each tool operation |
| `CapabilityClaim { state, source }` (source mandatory) | Same shape for declared tool operations |
| `HarnessObservation.installed`, `.version`, `.availability`, `.sideEffects` | Same fields and meaning in `ToolObservation` |
| `resolveEffective` merge rules (`evidence.ts`): higher level wins, `unsupported` wins a same-level tie, declared claims are dropped when the newest observed version is outside `versionRange` | Same rules. The merge is generalized over the key type so both resolvers share one implementation |
| `meetsEvidence(capability, mode)` | Usable unchanged on an effective tool operation |
| Passive discovery without spawn; version probe opt-in with `sideEffects: "possible"` (A1 §16.4 Q2) | Same tiers for tools (§5.4) |

### 5.3 Tool Profile and Observation Contract

```ts
import type {
  CapabilityClaim,
  CapabilityName,
  CapabilityState,
  EvidenceLevel,
  HarnessObservation,
} from "../types.ts";

/** Static, declared profile of one access path to one tool. Never holds runtime state. */
interface ToolDescriptor {
  descriptorVersion: 1;
  id: string; // kebab-case: "blender", later possibly "blender-mcp"
  access: "cli" | "mcp";
  command?: string; // executable name resolved in PATH; never an absolute path
  versionRange?: string; // same semver-range semantics as HarnessDescriptor.versionRange
  requiresHarness: CapabilityName[];
  declared: Partial<Record<ToolOperationId, CapabilityClaim>>;
}

/** Result of one probe run. Immutable and never persisted in shared project state. */
interface ToolObservation {
  toolId: string;
  observedAt: string; // ISO 8601
  probe: "passive" | "version" | "verify";
  installed?: boolean;
  version?: string;
  operations: Partial<
    Record<ToolOperationId, {
      state: CapabilityState;
      level: Exclude<EvidenceLevel, "declared">;
      source: string;
    }>
  >;
  availability?: HarnessObservation["availability"];
  failure?: { kind: "timeout" | "error" | "unparseable"; detail: string };
  sideEffects: "none" | "possible";
}
```

The executable path is deliberately absent from both types: it is machine-local state (§7.2) and is
shown only on explicit request by a diagnostic command, never stored.

### 5.4 Verification Tiers and Evidence

| Tier | Trigger | What runs | Evidence produced | `sideEffects` |
|---|---|---|---|---|
| passive | default | PATH lookup with `stat`, no spawn | `installed` | `none` |
| version | explicit flag | `<command> --version`, bounded timeout | `version`, or `failure` | `possible` (A1 convention: a shim may install on first call) |
| verify | explicit flag | a fixed, bounded check per operation, in background mode, with no file written outside a temporary directory | operation `level: "verified"` with source `probe:<tool>-verify@<n>` | `possible` |
| operational | — | none in the pilot (same as A1) | — | — |

Rules:

- A version is taken only from the output of a real execution, never from a file or directory name.
- Finding an executable or an endpoint never sets an operation to `verified`.
- A probe that times out or errors after the executable was resolved yields a `failure` and never
  yields `unsupported` for the operations: the cause is unknown.
- Observations are computed per invocation. Persisting them, and therefore freshness via
  `maxAgeMs`, is an open question (§13, question 8).

### 5.5 Operation Identifiers

. The first segment is the
  domain (for this pilot, `3d`), followed by the object and the action (`3d.scene.inspect`), with an
  optional format qualifier last (`3d.asset.export.glb`). Project-owned web runtime operations are
  not Vetor tool operation identifiers (Amendments A2 and A3).
- The list is closed in code (`TOOL_OPERATION_IDS`), like `CAPABILITY_NAMES`. Adding an id is an
  additive change. Renaming an id or changing its meaning requires a new id; removing one requires an
  amendment to this ADR.
- Ids carry no version suffix. `descriptorVersion` versions the profile schema.

### 5.6 Report Status Vocabulary

The five states of the first draft remain useful for humans, but they are **derived for reporting**
from A1 primitives and are never stored:

| Report status | Derived from |
|---|---|
| declared | The operation's effective claim is `supported` at level `declared` only |
| detected | `installed: true`, with no version probe (`found`) or with a parsed `version` within `versionRange` (`available`); operations are still `declared` |
| verified | The operation's effective claim is `supported` at level `verified` |
| unavailable | `installed: false`, the effective state is `unsupported`, `availability.state` is `unavailable`, or the version is outside `versionRange` (reported as *incompatible*) |
| degraded | `availability.state` is `degraded`, or a probe `failure` after the executable was resolved (reported as *probe failed*) |

At tool level, the discovery result uses the states requested by #673, each mapped to the table
above: `not-installed` → unavailable, `incompatible` → unavailable, `probe-failed` → degraded,
`available` → detected (or verified per operation after the verify tier). Passive discovery alone
adds a fifth state, `found`: the executable is in PATH but no version was probed; it also reports
as detected. Implemented in `scripts/lib/capabilities/tools/` (#673).

## 6. Initial Pilot: 3D Production

The first domain will validate the architecture using a workflow that spans authoring, rendering,
and asset validation. The consuming project's web runtime is explicitly outside Vetor's tool
integration boundary (Amendments A2 and A3).

### 6.1 Candidate Workflow Capabilities

The web runtime row from the initial concept is intentionally excluded: consuming-project
integration remains project-owned under Amendments A2 and A3. The candidate capabilities below
refer to workflows and tools within Vetor's scope.

| Capability | Example operation | Potential provider |
|---|---|---|
| Scene inspection | Inspect objects, collections, materials, and scene metadata | Blender Python API |
| Scene authoring | Create or modify geometry, materials, lights, and cameras | Blender Python API |
| Character authoring | Prepare meshes, armatures, and character assets | Blender and specialist tools |
| Animation authoring | Create and inspect animation actions | Blender |
| Preview rendering | Produce review renders from defined cameras | Blender renderer |
| Asset export | Export models and animations to GLB/glTF | Blender exporter |
| Asset validation | Inspect file structure, materials, animations, and budgets | Validation scripts |
The consuming project may load exported assets in its own web runtime. This is a project-owned
integration and validation concern, not a candidate Vetor tool capability or adapter operation
(Amendments A2 and A3).

The table identifies candidate operations, not guaranteed features of a particular adapter.

### 6.2 Blender Integration

Blender is the first candidate tool because it provides a Python API and can be automated locally.
The initial implementation should evaluate:

1. Direct Blender Python execution in background mode.
2. An optional Blender MCP integration for interactive authoring and inspection.
3. File-based scripts for reproducible scene generation and validation.

The MCP integration must remain optional. The workflow must retain a CLI/script-based path where
feasible, so that it is not coupled to a particular harness's MCP support.

The adapter must document supported Blender versions, connection lifecycle, operation coverage,
and security implications. It must not assume that an MCP server is available just because Blender
is installed.

### 6.3 Domain Skills

The initial pilot may distribute a small set of skills:

- 3d-production: workflow orchestration, requirements, and quality gates.
- blender-authoring: scene inspection and authoring procedures.
- character-animation: character assets, rigging, and animation procedures.
- asset-validation: export checks and runtime-readiness validation.

Skill boundaries should be revised based on actual reuse. Avoid splitting skills prematurely.

### 6.4 Pilot Capability Matrix

Initial matrix for the Blender pilot (Phase 0 deliverable), limited to Vetor-owned tool operations
in accordance with Amendments A2 and A3. "Verify check" is the bounded check of the `verify` tier
(§5.4); operations without one stay at level `declared` even when Blender is found.

| Operation | Meaning | CLI path (`blender`) | Harness capabilities | Verify check | MCP path |
|---|---|---|---|---|---|
| `3d.scene.inspect` | List objects, collections, materials, cameras and scene metadata | Blender Python (`bpy`) in background mode | `terminal`, `filesystem` | Import `bpy` and enumerate the factory-startup scene | Only if #675 recommends it; needs `mcp` |
| `3d.scene.edit` | Create or modify objects, materials, lights and cameras | `bpy` in background mode | `terminal`, `filesystem` | Create and delete a mesh in the in-memory factory scene; nothing is saved | Same |
| `3d.render.preview` | Render a small review image from a defined camera | Blender renderer (Cycles CPU works without GPU) | `terminal`, `filesystem` | None in the default probe: cost and GPU dependence vary by machine; measured by #675 | Same |
| `3d.asset.export.glb` | Export models and animations to GLB | Bundled glTF exporter (`bpy.ops.export_scene.gltf`) | `terminal`, `filesystem` | Exporter operator is registered; no file written | Same |
| `3d.asset.validate` | Static structure, metadata and budget checks of glTF/GLB | Vetor-owned Deno script (#672), not Blender | `terminal`, `filesystem` | Not a probe: covered by its own tests and fixtures | Not applicable |

Character and animation authoring (§6.1) are not in the pilot matrix: no `character-animation` skill
is planned until the pilot shows reuse.

Minimum Blender version: the profile declares a `versionRange`; scripts must also check
`bpy.app.version` at run time and fail explicitly below the minimum. The supported range is
whatever the pilot actually tested, recorded by #675 and #677, not assumed here.

## 7. Cross-Machine Portability

Vetor must distinguish portable project state from machine-local execution capability.

### 7.1 Portable Project State

The following should be stored in version-controlled project files where appropriate:

- Skills and workflow references.
- Project specifications and decisions.
- Blender source files when practical.
- Scripts and validation rules.
- Asset manifests and metadata.
- Small review renders and approved reference images.
- Exported runtime assets, subject to repository size policy.

Large binary assets may require Git LFS or external object storage. The choice belongs to the
project's storage policy, not to the capability registry.

### 7.2 Machine-Local State

The following must be discovered or configured independently on each machine:

- Installed Blender version and executable path.
- Available render devices and resource constraints.
- MCP server process and connection configuration.
- Local plugins and add-ons.
- Harness installations and permissions.
- Local caches and temporary files.

Machine-local paths, credentials, process identifiers, and transient endpoints must not be committed
as portable project configuration.

### 7.3 Shared Workspace Expectations

A shared Git repository or approved artifact store can synchronize durable project state. It does
not automatically synchronize running Blender sessions, active MCP connections, local caches, or
uncommitted edits.

Concurrent editing of the same binary source file must be treated as a conflict. The workflow should
use explicit ownership, branches, worktrees, or asset-level task allocation rather than assume that
Git can merge arbitrary 3D scenes.

## 8. Security and Authorization

Tool discovery, capability matching, and authorization are separate concerns.

The following rules apply:

1. Discovery must not invoke tools with side effects.
2. Verification must use bounded, documented checks.
3. Tool invocation must respect the harness's permission and approval mechanisms.
4. Local application APIs and MCP servers must be treated as privileged interfaces.
5. Scripts that execute inside an application, including Blender Python scripts, must be treated as
   executable code.
6. Adapters must not expose arbitrary filesystem, shell, or network access unless explicitly required
   and authorized.
7. Credentials and machine-local secrets must never be stored in project manifests or skill files.
8. Remote access to a local tool must not be enabled implicitly.
9. Autonomous routing may select only previously authorized integrations, consistent with ADR-002.

For the initial Blender pilot, local-only access is the default. Network exposure or remote control
requires a separate explicit security decision.

### 8.1 Pilot Security Checklist

Each pilot deliverable that runs or probes a tool is reviewed against this list:

- [ ] Discovery is passive by default; any spawn is behind an explicit flag and has a timeout.
- [ ] No probe writes outside a temporary directory, opens a network port or saves a `.blend` file.
- [ ] Scripts executed inside Blender are fixed files from the repository or the skill, never
      text built from untrusted input; parameters are passed as arguments and validated.
- [ ] Destructive or overwriting operations on source files require an explicit flag and keep a
      backup.
- [ ] No executable path, machine-local endpoint or credential is written to committed files or
      persistent logs.
- [ ] Missing tools produce an explicit "unavailable" result, never a silent success.
- [ ] An MCP integration, if adopted, is local-only by default and documents what code it can run.

## 9. Relationship with ADR-001 and ADR-002

### 9.1 ADR-001: Runtime Independence

This ADR extends the existing separation between Vetor's core workflows and optional external
integrations.

It does not introduce a mandatory daemon, native runtime, or external orchestrator. Deno + TypeScript
remain the primary implementation environment unless a later decision establishes a concrete need
for another runtime.

### 9.2 ADR-002: Capability-Based Execution Routing

This ADR extends the capability model of ADR-002 with tool profiles and tool operations that reuse
its A1 types (§5). It does not feed them into routing: the planner, the task profiler and the
executor registry keep their current inputs and outputs.

Responsibilities remain distinct:

- Workflow skills define the work and its quality gates.
- Capability discovery reports what the current environment can do.
- Task profiling derives required capabilities.
- Execution planning matches requirements to authorized executors.
- Existing delegation and orchestration mechanisms execute the selected work.

This ADR does not implement or replace the Capability Registry, Task Profiler, Execution Planner,
Coordinator, or existing delegation contracts.

Concretely, the pilot leaves these files' behavior unchanged: `scripts/lib/capabilities/registry.ts`,
`scripts/lib/capabilities/profiles/`, `scripts/lib/execution/` (task profiler, matcher, scorer,
planner, policy, fallback, routing log), `scripts/execution-plan.ts`, `delegation-runtime.ts`,
`scripts/lib/orchestrator/` and the coordinator skill. The only change allowed in
`scripts/lib/capabilities/evidence.ts` is generalizing the merge over the key type (§5.2), with the
existing tests passing unchanged.

## 10. Implementation Plan

### Phase 0: Contract Alignment

- Compare this proposal with the complete ADR-002 capability model.
- Identify existing discovery and installer mechanisms that can be reused.
- Define naming, versioning, status semantics, and verification rules.
- Produce a small capability matrix for the Blender pilot.

**Deliverables:** refined contract, integration matrix, security checklist.

**Status:** done in #669: contract in §5, matrix in §6.4, checklist in §8.1. The existing discovery
mechanisms to reuse are the passive PATH probe of `scripts/execution-plan.ts` and the merge rules of
`scripts/lib/capabilities/evidence.ts`. The installer (`cli/`) and `vetor doctor` check Vetor's own
prerequisites and are not reused for tool discovery, because the Node CLI package does not ship the
Deno libraries.

### Phase 1: Portable Workflow Pilot

- Add the initial 3D Production skills.
- Include capability requirements and manual/native fallback paths.
- Add reproducible Blender Python scripts where useful.
- Keep all skills usable without the optional MCP integration.

**Deliverables:** skills, references, sample project workflow, tests for packaging.

### Phase 2: Local Discovery and Diagnostics

- Detect Blender installation and version.
- Detect configured integration endpoints without assuming they are operational.
- Add bounded capability checks.
- Report missing dependencies and degraded states.

**Deliverables:** local discovery prototype and diagnostic report.

**Status:** detection in `scripts/lib/capabilities/tools/` (#673); diagnostic in
`scripts/tool-doctor.ts` (#674): passive by default, `--probe` for the version, `--verify` for the
bounded per-operation check, `--json` for automation. It is a Deno script next to
`scripts/execution-plan.ts` rather than a `vetor doctor` subcommand, because the Node installer
package does not ship the Deno libraries and `vetor doctor` checks Vetor's own prerequisites. It
does not read or write configuration and does not touch the executor registry or dispatch.

### Phase 3: Optional Adapter

- Evaluate direct Python/CLI automation against the Blender MCP path.
- Implement only the adapter surface justified by the pilot.
- **Outcome of the evaluation (#675):** keep the CLI/Python path; defer the MCP adapter (#676 not
  planned). MCP stays an optional path that users configure natively in their harness.
- Preserve harness-native configuration and permissions.
- Add adapter contract tests and failure handling.

**Deliverables:** optional Blender integration and compatibility documentation.

### Phase 4: Multi-Machine Validation

- Install Vetor and the pilot workflow on at least two distinct machines.
- Verify that portable project artifacts are sufficient to resume work.
- Test missing-tool and different-version scenarios.
- Test binary asset conflict and ownership procedures.

**Deliverables:** portability report and documented operational workflow.

### Phase 5: Generalization

Only after the pilot demonstrates reuse should the capability and adapter patterns be generalized
to additional tool domains.

Potential future domains include CAD, design, browser automation, media production, and local
development infrastructure.

## 11. Acceptance Criteria

The proposal's initial pilot is successful when:

- [ ] The 3D workflow is distributed as portable skills and references.
- [ ] The workflow remains useful without Blender MCP.
- [ ] Blender availability and version can be detected locally.
- [ ] Declared, detected, verified, unavailable, and degraded states are distinguishable.
- [ ] Capability requirements do not hardcode a single harness or vendor.
- [ ] Optional tool integrations preserve harness authorization boundaries.
- [ ] A tool adapter can be absent without breaking unrelated Vetor workflows.
- [ ] Project specifications and durable artifacts can be resumed from another machine.
- [ ] Machine-local configuration and secrets are excluded from shared project state.
- [ ] Existing installer, skill, delegation, and orchestration behavior remains backward compatible.
- [ ] No new mandatory daemon or runtime is introduced.
- [ ] The pilot is tested on at least two harnesses and two machines before generalization.

## 12. Alternatives Considered

### A. Skills Only

**Advantages:** simplest distribution model; aligns with Vetor's current strengths.

**Rejected as the complete solution:** skills can describe tool usage but cannot provide consistent
discovery, operational verification, or shared adapter behavior where those are needed.

Skills remain the default workflow mechanism.

### B. Universal MCP Gateway

**Advantages:** a single interface could expose many tools to many harnesses.

**Rejected:** introduces a central service and another abstraction layer before demonstrated need,
risks duplicating native harness integrations, and may expand the security surface substantially.

### C. Harness-Specific Integrations Only

**Advantages:** uses each harness's native features and permission model.

**Rejected as the only strategy:** duplicates integration knowledge and makes cross-harness workflow
behavior harder to standardize.

Native harness integrations remain preferred when they are sufficient.

### D. Hybrid Workflows and Optional Adapters

**Selected:** combines portable procedures with shared integrations only where justified. It
preserves user choice and supports incremental adoption.

## 13. Open Questions

Status after Phase 0 (#669). "Decided" items are part of the contract in §5; the rest are not
presumed and are resolved by the issue named, or by a later decision.

| # | Question | Status |
|---|---|---|
| 1 | Should capability descriptors extend ADR-002's types, or should tool metadata be a separate structure referencing them? | **Decided:** separate `ToolDescriptor`/`ToolObservation` built from A1 primitives (§5.2–5.3); `HarnessDescriptor` and `CAPABILITY_NAMES` unchanged. |
| 2 | Which discovery checks can be shared across operating systems without false positives? | **Partly decided:** PATH resolution without spawn and an opt-in `--version` probe with timeout (§5.4). Searching default install locations outside PATH (macOS app bundle, Windows Program Files, Flatpak/Snap) stays open until tested on those systems (#673, #677). |
| 3 | Should the first Blender adapter expose a narrow operation set or generic script execution? | **Answered by #675:** narrow. Both existing MCP servers center on generic code execution, so no Vetor adapter wraps them; the CLI path runs only fixed scripts (§8.1). See `docs/investigations/blender-integration.md`. |
| 4 | Which asset metadata should be standardized for validation across Blender and the web runtime? | Open, answered by #672 for static glTF/GLB checks. |
| 5 | What is the preferred artifact strategy for large `.blend`, texture and render files across machines? | Open, answered by #678 without applying LFS or storage changes in this repository. |
| 6 | Which harnesses provide sufficiently stable native MCP configuration to avoid a Vetor-managed adapter? | **Answered by #675:** every harness Vetor supports has documented native setup for the community server; no Vetor-managed adapter is needed. |
| 7 | Should tool operations become task requirements that influence routing (for example, prefer an executor on a machine where Blender is verified)? | **Open, not presumed.** It would change the planner's inputs and needs an ADR-002 amendment and its own issue. Until then tool availability is reported, never used to gate or rank executors. |
| 8 | Should tool observations be persisted (and expire with `maxAgeMs`), or always recomputed? | Open. The pilot recomputes per invocation and persists nothing. |
| 9 | How can `3d.render.preview` be verified cheaply and portably (GPU, render engine, time budget)? | **Partly answered by #675:** 256 px, 8 samples, Cycles CPU took 8.3 s on a 4-core CPU without GPU (Blender 5.3.0), too slow for every `--verify`; the operation stays `declared` in the probe and is checked by rendering the real preview. Second machine pending (#677). |

---

## 14. Amendment A2: Project-Owned Web 3D Runtime Boundary

**Date:** 2026-12-08
**Motivation:** Clarify the boundary discovered while implementing the Sakura Grove portfolio pilot.

### Decision

Vetor is responsible for portable production workflows, local tool discovery and verification, and coordination through the existing harness and tool-integration contracts. It does **not** own or abstract the graphics runtime of a consuming project.

For the Sakura Grove use case, responsibilities are divided as follows:

| Responsibility | Owner |
|---|---|
| Discover Blender and report its locally observed availability/version | Vetor tool discovery |
| Provide reusable 3D production, Blender authoring and asset-validation procedures | Vetor skills |
| Coordinate a harness using those workflows and tools | Existing Vetor/harness integration |
| Define the portfolio's scene graph, camera, lighting, shaders, interaction and render lifecycle | Portfolio project |
| Integrate Three.js with React through React Three Fiber and optional Drei helpers | Portfolio project |
| Load and validate exported assets in the actual web experience | Portfolio project, using portable validation guidance where useful |

### Explicit consequences

1. Three.js, React Three Fiber and Drei are project runtime dependencies, not Vetor tools or executors.
2. Vetor will not introduce a `ThreeEngineAdapter`, a generic graphics-engine abstraction, or a second capability registry for this use case.
3. The portfolio may organize its runtime behind project-local modules such as scene, camera, runtime and fallback components. These modules are internal application architecture, not Vetor adapter contracts.
4. Blender remains an optional authoring tool. The web runtime must be able to consume exported glTF/GLB assets without requiring Blender to be installed on the visitor's machine.
5. A future adapter is justified only if a concrete, reusable external-tool integration need emerges across projects or harnesses. Merely having a Three.js dependency does not establish that need.
6. The existing `ToolDescriptor`, `ToolObservation`, operation identifiers and ADR-002 harness capability contracts remain unchanged. This amendment does not alter executor routing, authorization or planning.

### Consequences for the Sakura Grove pilot

The portfolio owns its Next.js client boundary, R3F Canvas lifecycle, scene components, camera journey controller, quality profiles, accessibility behavior and non-WebGL fallback. Vetor skills may guide asset authoring and validation, but must not prescribe or wrap the portfolio's internal scene architecture.

This amendment narrows the interpretation of the original `web.scene.integrate` candidate in §6.1: it is a consuming-project workflow and validation concern, not a reason to add a Vetor-managed web graphics adapter.

### Validation

- [ ] The portfolio can run its scene without a Vetor runtime or daemon.
- [ ] Three.js/R3F dependencies and scene code remain in the portfolio repository.
- [ ] Blender discovery and asset workflows remain usable independently of the portfolio runtime.
- [ ] No new registry, executor type or engine adapter is introduced solely for Three.js.

## 15. Amendment A3: Remove the Out-of-Scope Web Runtime Operation

**Date:** 2026-12-08
**Motivation:** Complete the operation contract cleanup required by Amendment A2. A2 assigned the
consuming project's Three.js / React Three Fiber runtime to that project, but the original
`web.scene.integrate` identifier remained in the closed Vetor operation list and pilot matrix.

### Decision

Remove `web.scene.integrate` from the Vetor tool-operation contract. This is an explicit, narrow
exception to Amendment A2 §6, which had preserved the operation identifiers pending a follow-up
decision. No replacement web-runtime operation is introduced.

The following contract changes apply:

1. Remove `web.scene.integrate` from `TOOL_OPERATION_IDS` and therefore from
   `ToolOperationId`.
2. Remove the corresponding row from the §6.4 pilot capability matrix.
3. Treat loading, integrating, and validating assets in a consuming project's Three.js / React Three
   Fiber runtime as project-owned workflow and validation concerns, not Vetor tool operations.
4. Keep Blender discovery, Blender authoring, and static glTF/GLB asset validation within the Vetor
   pilot scope.
5. Do not add a web graphics adapter, engine abstraction, executor, or capability registry for this
   use case.

This amendment does not change `ToolDescriptor`, `ToolObservation`, harness capability contracts,
authorization, execution planning, or executor routing. It does not remove or rename any other
operation identifier.

### Validation and ownership

The original A2 checklist mixed checks owned by two repositories. The responsibilities are now
explicitly separated:

**Consuming-project validation (Sakura Grove repository):**

- [ ] The portfolio scene runs without a Vetor runtime or daemon.
- [ ] Three.js / React Three Fiber dependencies and scene implementation remain in the portfolio
      repository.

**Vetor validation (this repository):**

- [ ] Blender discovery and asset workflows remain independent of any consuming-project web
      graphics runtime. Automated architecture tests guard the tool capability modules against
      importing Three.js / React Three Fiber runtime dependencies.
- [ ] No web scene operation, graphics-engine adapter, executor type, or second capability registry
      is introduced solely for Three.js. Automated contract tests guard the closed operation list
      and the Vetor capability boundary.

The consuming-project checks cannot be established by tests in this repository and must be verified
in the consuming project. The Vetor checks are covered by
`scripts/tests/adr-003-boundary_test.ts`.


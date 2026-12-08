# ADR-003: Portable Workflows and Capability-Based Tool Integrations

- **Status:** Proposed
- **Date:** 2026-12-08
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
requires coordination between agent harnesses and tools such as Blender, Blender's Python API,
optional MCP integrations, renderers, asset validators, and a web runtime based on Three.js /
React Three Fiber.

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

## 5. Capability Descriptor

A capability describes an operation that a workflow can require. It must be independent of the
provider or executable that implements it.

Illustrative TypeScript contract:

```ts
type CapabilityStatus =
  | "declared"
  | "detected"
  | "verified"
  | "unavailable"
  | "degraded";

interface CapabilityDescriptor {
  id: string;
  version?: string;
  status: CapabilityStatus;
  source: {
    kind: "native" | "mcp" | "cli" | "api" | "adapter" | "manual";
    id: string;
  };
  operations: string[];
  constraints?: {
    platforms?: string[];
    permissions?: string[];
    resources?: string[];
  };
  evidence?: {
    checkedAt?: string;
    checkId?: string;
    details?: string;
  };
}
```

This is a starting proposal, not an established implementation contract. The final schema must be
aligned with ADR-002's capability model before code is introduced.

### 5.1 Capability State Semantics

| State | Meaning |
|---|---|
| declared | Configuration or metadata says the capability should exist |
| detected | The tool, endpoint, or integration was found |
| verified | A safe, bounded check confirmed the required operation |
| unavailable | The capability cannot currently be used |
| degraded | The capability exists but has a known limitation |

A capability must not be marked verified merely because a process exists or an MCP endpoint
responds. Verification must be appropriate to the operation and must avoid destructive side effects.

### 5.2 Capability Naming

Capability identifiers should describe operations and use stable namespaced identifiers, for example:

- 3d.scene.inspect
- 3d.scene.edit
- 3d.render.preview
- 3d.asset.export.glb
- 3d.asset.validate
- web.scene.integrate

These names are illustrative. A canonical naming convention and versioning policy must be defined
before they become public contracts.

## 6. Initial Pilot: 3D Production

The first domain will validate the architecture using a workflow that spans authoring, rendering,
asset validation, and web integration.

### 6.1 Candidate Workflow Capabilities

| Capability | Example operation | Potential provider |
|---|---|---|
| Scene inspection | Inspect objects, collections, materials, and scene metadata | Blender Python API |
| Scene authoring | Create or modify geometry, materials, lights, and cameras | Blender Python API |
| Character authoring | Prepare meshes, armatures, and character assets | Blender and specialist tools |
| Animation authoring | Create and inspect animation actions | Blender |
| Preview rendering | Produce review renders from defined cameras | Blender renderer |
| Asset export | Export models and animations to GLB/glTF | Blender exporter |
| Asset validation | Inspect file structure, materials, animations, and budgets | Validation scripts |
| Web integration | Load and verify assets in a Three.js / React Three Fiber scene | Project runtime and browser tooling |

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

## 9. Relationship with ADR-001 and ADR-002

### 9.1 ADR-001: Runtime Independence

This ADR extends the existing separation between Vetor's core workflows and optional external
integrations.

It does not introduce a mandatory daemon, native runtime, or external orchestrator. Deno + TypeScript
remain the primary implementation environment unless a later decision establishes a concrete need
for another runtime.

### 9.2 ADR-002: Capability-Based Execution Routing

This ADR supplies candidate capability requirements and provider metadata to the capability model
described in ADR-002.

Responsibilities remain distinct:

- Workflow skills define the work and its quality gates.
- Capability discovery reports what the current environment can do.
- Task profiling derives required capabilities.
- Execution planning matches requirements to authorized executors.
- Existing delegation and orchestration mechanisms execute the selected work.

This ADR does not implement or replace the Capability Registry, Task Profiler, Execution Planner,
Coordinator, or existing delegation contracts.

## 10. Implementation Plan

### Phase 0: Contract Alignment

- Compare this proposal with the complete ADR-002 capability model.
- Identify existing discovery and installer mechanisms that can be reused.
- Define naming, versioning, status semantics, and verification rules.
- Produce a small capability matrix for the Blender pilot.

**Deliverables:** refined contract, integration matrix, security checklist.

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

### Phase 3: Optional Adapter

- Evaluate direct Python/CLI automation against the Blender MCP path.
- Implement only the adapter surface justified by the pilot.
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

1. Should capability descriptors be implemented directly as an extension of ADR-002's types, or
   should tool-provider metadata remain a separate structure referenced by those types?
2. Which discovery checks can be shared across operating systems without introducing false positives?
3. Should the first Blender adapter expose a narrow operation set or a generic script-execution
   operation? The security and auditability trade-off must be evaluated.
4. Which asset metadata should be standardized for validation across Blender and the web runtime?
5. What is the preferred artifact strategy for large .blend, texture, and render files across
   multiple machines?
6. Which harnesses provide sufficiently stable native MCP configuration to avoid a Vetor-managed
   adapter?

These questions must be resolved through the pilot rather than assumed in advance.

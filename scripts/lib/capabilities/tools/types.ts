// Tool profiles and observations (ADR-003 §5.3). Built from the ADR-002/A1 primitives in
// ../types.ts; tools are not executors and are never registered in CapabilityRegistry.
import type {
  CapabilityClaim,
  CapabilityName,
  CapabilityState,
  EvidenceLevel,
  HarnessObservation,
} from "../types.ts";

/** Closed list (ADR-003 §5.5). Adding an id is additive; renaming or removing is not. */
export const TOOL_OPERATION_IDS = [
  "3d.scene.inspect",
  "3d.scene.edit",
  "3d.render.preview",
  "3d.asset.export.glb",
  "3d.asset.validate",
  "web.scene.integrate",
] as const;
export type ToolOperationId = (typeof TOOL_OPERATION_IDS)[number];

export const TOOL_OPERATION_ID_PATTERN = /^[a-z0-9]+(\.[a-z0-9-]+)+$/;

export type ToolAccess = "cli" | "mcp";

/** Static, declared profile of one access path to one tool. Holds no runtime state. */
export interface ToolDescriptor {
  descriptorVersion: 1;
  /** kebab-case, e.g. "blender". */
  id: string;
  access: ToolAccess;
  /** Executable name resolved in PATH. Never an absolute path (machine-local, ADR-003 §7.2). */
  command?: string;
  /** Same semver-range semantics as HarnessDescriptor.versionRange. */
  versionRange?: string;
  /** Harness capabilities this access path needs (A1 closed list). */
  requiresHarness: CapabilityName[];
  declared: Partial<Record<ToolOperationId, CapabilityClaim>>;
}

export type ProbeTier = "passive" | "version" | "verify";

export interface ToolProbeFailure {
  kind: "timeout" | "error" | "unparseable";
  detail: string;
}

/** Result of one probe run. Immutable; never persisted in shared project state. */
export interface ToolObservation {
  toolId: string;
  observedAt: string;
  probe: ProbeTier;
  installed?: boolean;
  version?: string;
  operations: Partial<
    Record<
      ToolOperationId,
      { state: CapabilityState; level: Exclude<EvidenceLevel, "declared">; source: string }
    >
  >;
  availability?: HarnessObservation["availability"];
  failure?: ToolProbeFailure;
  sideEffects: "none" | "possible";
}

/**
 * Tool-level detection state (#673; ADR-003 §5.6):
 * - `not-installed`: executable not found in PATH (no spawn happened).
 * - `found`: executable found, version not probed (passive tier only).
 * - `available`: version obtained by a real execution and inside `versionRange`.
 * - `incompatible`: version obtained and outside `versionRange`.
 * - `probe-failed`: executable found but the version probe timed out, errored or was unparseable.
 */
export type ToolDetectionStatus =
  | "not-installed"
  | "found"
  | "available"
  | "incompatible"
  | "probe-failed";

/** Report vocabulary of ADR-003 §5.6, derived and never stored. */
export type ToolReportStatus = "declared" | "detected" | "verified" | "unavailable" | "degraded";

export interface ToolDetection {
  toolId: string;
  status: ToolDetectionStatus;
  version?: string;
  /** Resolved executable. In memory only: callers must not log or persist it by default. */
  executablePath?: string;
  failure?: ToolProbeFailure;
  observation: ToolObservation;
}

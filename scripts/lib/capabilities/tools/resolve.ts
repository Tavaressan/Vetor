import { mergeEvidence, newestVersionOutOfRange } from "../evidence.ts";
import type { EffectiveCapability } from "../types.ts";
import {
  TOOL_OPERATION_IDS,
  type ToolDescriptor,
  type ToolDetectionStatus,
  type ToolObservation,
  type ToolOperationId,
  type ToolReportStatus,
} from "./types.ts";

/**
 * Effective evidence for every tool operation, with the same merge rules as `resolveEffective`
 * (ADR-003 §5.2): only observations of this tool count, and declared claims are dropped when the
 * newest observed version is outside `versionRange`.
 */
export function resolveToolOperations(
  descriptor: ToolDescriptor,
  observations: readonly ToolObservation[],
): Record<ToolOperationId, EffectiveCapability> {
  const own = observations.filter((observation) => observation.toolId === descriptor.id);
  const versionOutOfRange = descriptor.versionRange !== undefined &&
    newestVersionOutOfRange(own, descriptor.versionRange);
  return Object.fromEntries(
    TOOL_OPERATION_IDS.map((operation) => [
      operation,
      mergeEvidence(
        descriptor.declared[operation],
        own.flatMap((observation) => {
          const evidence = observation.operations[operation];
          return evidence ? [evidence] : [];
        }),
        versionOutOfRange,
      ),
    ]),
  ) as Record<ToolOperationId, EffectiveCapability>;
}

/**
 * Report status of one operation (ADR-003 §5.6), derived from the tool detection and the
 * operation's effective evidence. Tool-level unavailability wins; otherwise returns undefined for
 * an operation with no evidence at all. Callers decide which operations belong to the tool.
 */
export function operationReportStatus(
  detection: { status: ToolDetectionStatus; availability?: ToolObservation["availability"] },
  effective: EffectiveCapability,
): ToolReportStatus | undefined {
  if (detection.status === "not-installed" || detection.status === "incompatible") {
    return "unavailable";
  }
  if (detection.availability?.state === "unavailable") return "unavailable";
  if (detection.status === "probe-failed" || detection.availability?.state === "degraded") {
    return "degraded";
  }
  if (effective.state === "unsupported") return "unavailable";
  if (effective.state === "unknown") return undefined;
  if (effective.level === "verified" || effective.level === "operational") return "verified";
  if (detection.status === "available" || detection.status === "found") return "detected";
  return "declared";
}

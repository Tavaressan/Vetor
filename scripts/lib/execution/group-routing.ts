// Assisted routing per dispatch group (ADR-002 Phase 3, first slice; #783;
// docs/specs/assisted-execution-routing.md RF-01, RF-02, RF-03, RF-05, RF-06).
// Pure functions on top of planExecution: they only recommend and check overrides.
// They start no worker, send no prompt and create no worktree.

import type { CapabilityRegistry } from "../capabilities/registry.ts";
import type { HarnessObservation } from "../capabilities/types.ts";
import { planExecution } from "./planner.ts";
import type { ExecutionPolicy } from "./policy.ts";
import type { DataSensitivity, RejectedBy, TaskProfile } from "./types.ts";

export interface RoutingGroup {
  /** Group slug, as in the plan table. */
  groupId: string;
  /** Lead issue first, then the sequential issues. */
  issues: TaskProfile[];
  /** `SKIPPED` groups get no recommendation. */
  skipped?: boolean;
}

export interface RejectedCandidate {
  executorId: string;
  rejectedBy: RejectedBy;
  detail: string;
}

export interface GroupRecommendation {
  groupId: string;
  /** Issue ids of the group, lead first. */
  issues: string[];
  status: "recommended" | "default-worker" | "skipped";
  /** What the planner recommends (or the approved override); null when there is none. */
  recommended: { primary: string; fallbacks: string[] } | null;
  /** Executor approved for dispatch; null = the session's default worker. */
  executor: string | null;
  /** Executor named by an accepted user override. */
  override?: string;
  /** Candidates excluded by a policy filter, for the line below the plan table. */
  rejected: RejectedCandidate[];
  reasons: string[];
}

export interface RecommendGroupsInput {
  registry: CapabilityRegistry;
  observations?: readonly HarnessObservation[];
  policy: ExecutionPolicy;
  /** `delegation.preferredRuntime`; a tie-breaker only in assisted mode (RF-11). */
  preferredRuntime?: string;
  groups: readonly RoutingGroup[];
  /** `--headless` or `--goal`: nobody approves, so every group stays on the default worker. */
  headless?: boolean;
  decidedAt?: string;
}

// `unknown` is the most restrictive level: the planner fails closed on it.
const SENSITIVITY_ORDER: Record<DataSensitivity, number> = {
  public: 0,
  private: 1,
  sensitive: 2,
  unknown: 3,
};

/** Filters that make an executor ineligible; other `rejectedBy` values are ranking outcomes. */
const POLICY_FILTERS: ReadonlySet<RejectedBy> = new Set([
  "authorization",
  "dataSensitivity",
  "capability",
  "evidence",
  "availability",
]);

const union = (lists: readonly string[][]): string[] => [...new Set(lists.flat())];

/**
 * Profiles a group as one task at least as restrictive as its most restrictive issue (RF-02):
 * highest data sensitivity and the union of mandatory requirements. The lead issue gives the id.
 */
export function groupProfile(issues: readonly TaskProfile[]): TaskProfile {
  if (issues.length === 0) throw new RangeError("a group needs at least one issue");
  const lead = issues[0];
  const strictest = issues.reduce((max, issue) =>
    SENSITIVITY_ORDER[issue.dataSensitivity] > SENSITIVITY_ORDER[max.dataSensitivity] ? issue : max
  );
  const withRequirement = issues.find((i) => i.requirements.browser || i.requirements.mcp);
  return {
    ...lead,
    operations: union(issues.map((i) => i.operations)),
    domains: union(issues.map((i) => i.domains)),
    requirements: {
      browser: issues.some((i) => i.requirements.browser),
      mcp: issues.some((i) => i.requirements.mcp),
    },
    dataSensitivity: strictest.dataSensitivity,
    provenance: {
      ...lead.provenance,
      dataSensitivity: strictest.provenance.dataSensitivity,
      requirements: (withRequirement ?? lead).provenance.requirements,
    },
    evidence: {
      ...lead.evidence,
      labels: union(issues.map((i) => i.evidence.labels)),
      acceptanceCriteriaCount: issues.reduce((n, i) => n + i.evidence.acceptanceCriteriaCount, 0),
      resolvedModules: union(issues.map((i) => i.evidence.resolvedModules)),
    },
  };
}

/**
 * Restricts the group's sensitivity level to executors allowed for every issue's level, so an
 * executor rejected for any issue is rejected for the group even with a non-monotonic policy.
 */
function groupPolicy(
  policy: ExecutionPolicy,
  issues: readonly TaskProfile[],
  level: DataSensitivity,
): ExecutionPolicy {
  const levels = [...new Set(issues.map((i) => i.dataSensitivity))];
  const allowed = policy.dataSensitivityPolicy[level].filter((id) =>
    levels.every((l) => policy.dataSensitivityPolicy[l].includes(id))
  );
  return {
    ...policy,
    dataSensitivityPolicy: { ...policy.dataSensitivityPolicy, [level]: allowed },
  };
}

function recommendGroup(input: RecommendGroupsInput, group: RoutingGroup): GroupRecommendation {
  const issues = group.issues.map((i) => i.taskId);
  if (group.skipped) {
    return {
      groupId: group.groupId,
      issues,
      status: "skipped",
      recommended: null,
      executor: null,
      rejected: [],
      reasons: ["skipped group: no recommendation"],
    };
  }
  try {
    const profile = groupProfile(group.issues);
    const { plan, decision } = planExecution({
      registry: input.registry,
      observations: input.observations ?? [],
      profile,
      policy: groupPolicy(input.policy, group.issues, profile.dataSensitivity),
      ...(input.preferredRuntime !== undefined ? { preferredRuntime: input.preferredRuntime } : {}),
      interactive: !input.headless,
      ...(input.decidedAt !== undefined ? { decidedAt: input.decidedAt } : {}),
    });
    const rejected = decision.candidates.flatMap((c) =>
      c.verdict === "rejected" && c.rejectedBy && POLICY_FILTERS.has(c.rejectedBy)
        ? [{ executorId: c.executorId, rejectedBy: c.rejectedBy, detail: c.detail }]
        : []
    );
    const recommended = plan.action === "delegate" && plan.primary
      ? { primary: plan.primary.executorId, fallbacks: plan.fallbacks.map((f) => f.executorId) }
      : null;
    const reasons = [...plan.reasons];
    if (recommended && input.headless) {
      reasons.push("headless: no approval, the group runs on the default worker");
    }
    return {
      groupId: group.groupId,
      issues,
      status: recommended && !input.headless ? "recommended" : "default-worker",
      recommended,
      executor: input.headless ? null : recommended?.primary ?? null,
      rejected,
      reasons,
    };
  } catch (error) {
    // A planner error for one group never stops the session: the group stays on the default worker.
    return {
      groupId: group.groupId,
      issues,
      status: "default-worker",
      recommended: null,
      executor: null,
      rejected: [],
      reasons: [`planner error: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
}

/**
 * Recommends an executor and ordered fallbacks per group (RF-01). Returns null when routing is
 * off (any mode other than `assisted`), so the caller keeps today's behavior unchanged (RF-03).
 */
export function recommendGroups(input: RecommendGroupsInput): GroupRecommendation[] | null {
  if (input.policy.mode !== "assisted") return null;
  return input.groups.map((group) => recommendGroup(input, group));
}

export interface OverrideRequest {
  issue: string;
  executorId: string;
}

/** Reads `#<issue> <executor>` pairs from the free-text field of the plan approval. */
export function parseOverrides(text: string): OverrideRequest[] {
  return [...text.matchAll(/#(\d+)\s+([a-z0-9][a-z0-9_-]*)/gi)].map((m) => ({
    issue: m[1],
    executorId: m[2].toLowerCase(),
  }));
}

export interface OverrideRefusal extends OverrideRequest {
  reason: string;
}

export interface ApplyOverridesInput {
  registry: CapabilityRegistry;
  policy: ExecutionPolicy;
  recommendations: readonly GroupRecommendation[];
  text: string;
}

/**
 * Applies user overrides with the same filters as the planner's candidates (RF-05). A refused
 * override leaves the group's recommendation untouched; an accepted one moves the named executor
 * to primary and keeps the order of the others, capped at `maxRetryAttempts` fallbacks.
 */
export function applyOverrides(
  input: ApplyOverridesInput,
): { recommendations: GroupRecommendation[]; refusals: OverrideRefusal[] } {
  const recommendations = [...input.recommendations];
  const refusals: OverrideRefusal[] = [];
  const knownIds = input.registry.list().map((d) => d.id).sort();

  for (const request of parseOverrides(input.text)) {
    const refuse = (reason: string) => refusals.push({ ...request, reason });
    const index = recommendations.findIndex((r) =>
      r.status !== "skipped" && r.issues.includes(request.issue)
    );
    if (index < 0) {
      refuse(`issue #${request.issue} is not in any dispatchable group`);
      continue;
    }
    const current = recommendations[index];
    if (!knownIds.includes(request.executorId)) {
      refuse(`unknown executor "${request.executorId}"; known ids: ${knownIds.join(", ")}`);
      continue;
    }
    const blocked = current.rejected.find((r) => r.executorId === request.executorId);
    if (blocked) {
      refuse(
        `"${request.executorId}" rejected for group ${current.groupId}: ${blocked.rejectedBy} (${blocked.detail})`,
      );
      continue;
    }
    if (!current.recommended) {
      refuse(`group ${current.groupId} has no eligible executor; it stays on the default worker`);
      continue;
    }
    const order = [current.recommended.primary, ...current.recommended.fallbacks]
      .filter((id) => id !== request.executorId)
      .slice(0, input.policy.maxRetryAttempts);
    recommendations[index] = {
      ...current,
      status: "recommended",
      recommended: { primary: request.executorId, fallbacks: order },
      executor: request.executorId,
      override: request.executorId,
      reasons: [...current.reasons, `user override: ${request.executorId}`],
    };
  }
  return { recommendations, refusals };
}

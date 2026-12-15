// Assisted routing per dispatch group (#783; docs/specs/assisted-execution-routing.md
// RF-01, RF-02, RF-03, RF-05, RF-06, RF-11).

import { assert, assertEquals, assertMatch } from "@std/assert";
import { CapabilityRegistry } from "../lib/capabilities/registry.ts";
import { embeddedProfiles } from "../lib/capabilities/profiles/mod.ts";
import type { HarnessObservation } from "../lib/capabilities/types.ts";
import {
  applyOverrides,
  groupProfile,
  parseOverrides,
  recommendGroups,
  type RoutingGroup,
} from "../lib/execution/group-routing.ts";
import { planExecution } from "../lib/execution/planner.ts";
import type { ExecutionPolicy } from "../lib/execution/policy.ts";
import type { DataSensitivity, TaskProfile } from "../lib/execution/types.ts";

const IDS = ["antigravity", "claude-code", "codex", "opencode"];
const DECIDED_AT = "2026-12-15T12:00:00Z";

function registry(): CapabilityRegistry {
  const reg = new CapabilityRegistry();
  for (const profile of embeddedProfiles) reg.register(profile);
  return reg;
}

function observation(
  executorId: string,
  opts: { level?: "verified" | "operational"; availability?: "available" | "degraded" } = {},
): HarnessObservation {
  const level = opts.level ?? "verified";
  return {
    executorId,
    observedAt: "2026-12-15T10:00:00Z",
    capabilities: {
      terminal: { state: "supported", level, source: "probe" },
      filesystem: { state: "supported", level, source: "probe" },
      git: { state: "supported", level, source: "probe" },
    },
    availability: { state: opts.availability ?? "available" },
    sideEffects: "none",
  };
}

function observations(ids: readonly string[] = IDS): HarnessObservation[] {
  return ids.map((id) => observation(id));
}

function profile(
  taskId: string,
  overrides: Partial<TaskProfile> = {},
): TaskProfile {
  return {
    profileVersion: 1,
    taskId,
    operations: ["feat"],
    domains: ["root"],
    complexity: "unknown",
    risk: "unknown",
    requirements: { browser: false, mcp: false },
    dataSensitivity: "private",
    provenance: {
      operations: "derived",
      domains: "derived",
      complexity: "derived",
      risk: "derived",
      requirements: "default",
      dataSensitivity: "config",
    },
    evidence: {
      titlePrefix: "feat",
      labels: ["enhancement"],
      acceptanceCriteriaCount: 2,
      resolvedModules: ["root"],
      specProvided: false,
      microSpecProvided: false,
    },
    ...overrides,
  };
}

function assistedPolicy(overrides: Partial<ExecutionPolicy> = {}): ExecutionPolicy {
  return {
    mode: "assisted",
    authorizedExecutors: [...IDS],
    dataSensitivityPolicy: {
      public: [...IDS],
      private: ["claude-code", "codex", "opencode"],
      sensitive: ["claude-code"],
      unknown: ["claude-code"],
    },
    maxRetryAttempts: 2,
    ...overrides,
  };
}

function groups(): RoutingGroup[] {
  return [
    { groupId: "routing", issues: [profile("775")] },
    { groupId: "docs", issues: [profile("774", { dataSensitivity: "public" })] },
    { groupId: "blocked", issues: [profile("692")], skipped: true },
  ];
}

function recommend(
  extra: Partial<Parameters<typeof recommendGroups>[0]> = {},
) {
  return recommendGroups({
    registry: registry(),
    observations: observations(),
    policy: assistedPolicy(),
    groups: groups(),
    decidedAt: DECIDED_AT,
    ...extra,
  });
}

// RF-02 — group profile

Deno.test("group profile takes the highest data sensitivity of its issues", () => {
  const cases: Array<[DataSensitivity[], DataSensitivity]> = [
    [["public", "private"], "private"],
    [["private", "sensitive", "public"], "sensitive"],
    [["sensitive", "unknown"], "unknown"],
    [["public"], "public"],
  ];
  for (const [levels, expected] of cases) {
    const issues = levels.map((level, i) => profile(String(i + 1), { dataSensitivity: level }));
    assertEquals(groupProfile(issues).dataSensitivity, expected, levels.join(","));
  }
});

Deno.test("group profile is the union of mandatory requirements and keeps the lead id", () => {
  const merged = groupProfile([
    profile("10", { requirements: { browser: true, mcp: false } }),
    profile("11", { requirements: { browser: false, mcp: true } }),
  ]);
  assertEquals(merged.requirements, { browser: true, mcp: true });
  assertEquals(merged.taskId, "10");
});

Deno.test("an executor rejected for any issue is rejected for the whole group", () => {
  // Non-monotonic policy: each level allows a different executor than the other.
  const policy = assistedPolicy({
    dataSensitivityPolicy: {
      public: ["claude-code", "antigravity"],
      private: ["claude-code", "codex"],
      sensitive: [],
      unknown: [],
    },
  });
  const [rec] = recommendGroups({
    registry: registry(),
    observations: observations(),
    policy,
    groups: [{
      groupId: "mixed",
      issues: [profile("1", { dataSensitivity: "public" }), profile("2")],
    }],
    decidedAt: DECIDED_AT,
  })!;
  assertEquals(rec.recommended?.primary, "claude-code");
  assertEquals(rec.recommended?.fallbacks, []);
  const rejected = new Map(rec.rejected.map((r) => [r.executorId, r.rejectedBy]));
  assertEquals(rejected.get("antigravity"), "dataSensitivity");
  assertEquals(rejected.get("codex"), "dataSensitivity");
});

Deno.test("a browser requirement of a sequential issue gates the whole group", () => {
  const [rec] = recommendGroups({
    registry: registry(),
    observations: observations(),
    policy: assistedPolicy(),
    groups: [{
      groupId: "ui",
      issues: [
        profile("1"),
        profile("2", {
          requirements: { browser: true, mcp: false },
          provenance: { ...profile("2").provenance, requirements: "explicit" },
        }),
      ],
    }],
    decidedAt: DECIDED_AT,
  })!;
  const single = planExecution({
    registry: registry(),
    observations: observations(),
    policy: assistedPolicy(),
    profile: profile("2", { requirements: { browser: true, mcp: false } }),
    decidedAt: DECIDED_AT,
  });
  const rejectedForIssue = single.decision.candidates
    .filter((c) => c.verdict === "rejected" && c.rejectedBy === "capability")
    .map((c) => c.executorId);
  assert(rejectedForIssue.length > 0, "fixture must reject someone for browser");
  for (const id of rejectedForIssue) {
    assert(rec.rejected.some((r) => r.executorId === id), `${id} must be rejected for the group`);
  }
});

// RF-01 — per-group recommendation

Deno.test("every dispatchable group gets a primary and ordered fallbacks; skipped groups none", () => {
  const recs = recommend()!;
  assertEquals(recs.map((r) => r.groupId), ["routing", "docs", "blocked"]);
  const [routing, docs, blocked] = recs;
  assertEquals(routing.status, "recommended");
  assertEquals(routing.recommended?.primary, "claude-code");
  assertEquals(routing.recommended?.fallbacks, ["codex", "opencode"]);
  assertEquals(routing.executor, "claude-code");
  assertEquals(routing.issues, ["775"]);
  assert(
    routing.rejected.some((r) =>
      r.executorId === "antigravity" && r.rejectedBy === "dataSensitivity"
    ),
  );
  assert(
    routing.rejected.some((r) => r.executorId === "alethe" && r.rejectedBy === "authorization"),
  );
  assertEquals(docs.recommended?.primary, "antigravity");
  assertEquals(blocked.status, "skipped");
  assertEquals(blocked.recommended, null);
  assertEquals(blocked.executor, null);
  assertEquals(blocked.rejected, []);
});

Deno.test("a group with no eligible executor falls back to the default worker with the reason", () => {
  const [rec] = recommendGroups({
    registry: registry(),
    observations: observations(),
    policy: assistedPolicy({
      dataSensitivityPolicy: { public: [], private: [], sensitive: [], unknown: [] },
    }),
    groups: [{ groupId: "none", issues: [profile("1")] }],
    decidedAt: DECIDED_AT,
  })!;
  assertEquals(rec.status, "default-worker");
  assertEquals(rec.recommended, null);
  assertEquals(rec.executor, null);
  assert(rec.reasons.length > 0);
});

// RF-03 — routing disabled

Deno.test("manual mode turns routing off: no recommendation at all", () => {
  const off = recommend({
    policy: { ...assistedPolicy(), mode: "manual" },
  });
  assertEquals(off, null);
});

// RF-06 — headless

Deno.test("headless keeps every group on the default worker and records the recommendation", () => {
  const recs = recommend({ headless: true })!;
  const [routing, docs, blocked] = recs;
  assertEquals(routing.executor, null);
  assertEquals(routing.status, "default-worker");
  assertEquals(routing.recommended?.primary, "claude-code");
  assertEquals(docs.executor, null);
  assertEquals(docs.recommended?.primary, "antigravity");
  assertEquals(blocked.status, "skipped");
});

// RF-04 / RF-05 — overrides

Deno.test("parseOverrides reads `#<issue> <executor>` pairs from free text", () => {
  assertEquals(parseOverrides("#775 opencode, #774 codex; ok"), [
    { issue: "775", executorId: "opencode" },
    { issue: "774", executorId: "codex" },
  ]);
  assertEquals(parseOverrides("approve as recommended"), []);
});

Deno.test("an allowed override changes the primary and keeps the remaining order", () => {
  const { recommendations, refusals } = applyOverrides({
    registry: registry(),
    policy: assistedPolicy(),
    recommendations: recommend()!,
    text: "#775 opencode",
  });
  assertEquals(refusals, []);
  const routing = recommendations[0];
  assertEquals(routing.executor, "opencode");
  assertEquals(routing.recommended?.primary, "opencode");
  assertEquals(routing.recommended?.fallbacks, ["claude-code", "codex"]);
  assertEquals(routing.override, "opencode");
});

Deno.test("override outside authorizedExecutors is refused and the group keeps its recommendation", () => {
  const before = recommend()!;
  const { recommendations, refusals } = applyOverrides({
    registry: registry(),
    policy: assistedPolicy(),
    recommendations: before,
    text: "#775 alethe",
  });
  assertEquals(refusals.length, 1);
  assertEquals(refusals[0].issue, "775");
  assertMatch(refusals[0].reason, /authorization/);
  assertEquals(recommendations[0], before[0]);
});

Deno.test("override not allowed for the group's data sensitivity is refused", () => {
  const before = recommend()!;
  const { recommendations, refusals } = applyOverrides({
    registry: registry(),
    policy: assistedPolicy(),
    recommendations: before,
    text: "#775 antigravity",
  });
  assertEquals(refusals.length, 1);
  assertMatch(refusals[0].reason, /dataSensitivity/);
  assertEquals(recommendations[0].executor, "claude-code");
});

Deno.test("override with an unknown executor id is refused with the known ids", () => {
  const { refusals } = applyOverrides({
    registry: registry(),
    policy: assistedPolicy(),
    recommendations: recommend()!,
    text: "#775 gpt-pilot",
  });
  assertEquals(refusals.length, 1);
  assertMatch(refusals[0].reason, /unknown executor "gpt-pilot"/);
  for (const id of ["alethe", "antigravity", "claude-code", "codex", "opencode"]) {
    assert(refusals[0].reason.includes(id), id);
  }
});

Deno.test("override for an issue outside the dispatchable groups is refused", () => {
  const { refusals } = applyOverrides({
    registry: registry(),
    policy: assistedPolicy(),
    recommendations: recommend()!,
    text: "#692 codex #999 codex",
  });
  assertEquals(refusals.map((r) => r.issue), ["692", "999"]);
});

// RF-11 — preferredRuntime as tie-breaker in assisted mode

function planWith(
  mode: ExecutionPolicy["mode"],
  obs: HarnessObservation[],
  preferredRuntime = "codex",
) {
  const ids = ["claude-code", "codex"];
  return planExecution({
    registry: registry(),
    observations: obs,
    policy: {
      mode,
      authorizedExecutors: ids,
      dataSensitivityPolicy: { public: ids, private: ids, sensitive: ids, unknown: ids },
      maxRetryAttempts: 2,
    },
    profile: profile("1"),
    preferredRuntime,
    decidedAt: DECIDED_AT,
  });
}

Deno.test("assisted: higher evidence beats the preferred runtime", () => {
  const result = planWith("assisted", [observation("claude-code", { level: "operational" })]);
  assertEquals(result.plan.primary?.executorId, "claude-code");
  assertEquals(result.plan.fallbacks.map((f) => f.executorId), ["codex"]);
});

Deno.test("assisted: better availability beats the preferred runtime", () => {
  const result = planWith("assisted", [
    observation("claude-code"),
    observation("codex", { availability: "degraded" }),
  ]);
  assertEquals(result.plan.primary?.executorId, "claude-code");
});

Deno.test("assisted: among tied candidates the preferred runtime wins", () => {
  const result = planWith("assisted", [observation("claude-code"), observation("codex")]);
  assertEquals(result.plan.primary?.executorId, "codex");
  assertEquals(result.plan.fallbacks.map((f) => f.executorId), ["claude-code"]);
});

Deno.test("assisted: an ineligible preference does not block the recommendation", () => {
  const result = planWith(
    "assisted",
    [observation("claude-code"), observation("codex")],
    "antigravity",
  );
  assertEquals(result.plan.action, "delegate");
  assertEquals(result.plan.primary?.executorId, "claude-code");
});

Deno.test("autonomous: the preference still ranks first, as before", () => {
  const result = planWith("autonomous", [
    observation("claude-code"),
    observation("codex", { availability: "degraded" }),
  ]);
  assertEquals(result.plan.primary?.executorId, "codex");
});

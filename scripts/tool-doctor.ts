/**
 * Local tool diagnostic (ADR-003 Phase 2, issue #674).
 *
 * Reports which tools can satisfy workflow operations on this machine, starting with Blender:
 * tool, version, operations, evidence level and state. It never installs, configures or
 * changes anything, and it does not touch the executor registry, the planner or dispatch.
 *
 * Usage:
 *   deno run --allow-read --allow-env [--allow-run] scripts/tool-doctor.ts [options]
 *
 * Options:
 *   --probe       Also run `<tool> --version` (bounded). Needs --allow-run.
 *   --verify      Also run the bounded verify check of each operation (implies --probe).
 *   --tool <id>   Only this tool.
 *   --json        JSON output for automation.
 *   --show-path   Include the resolved executable path (machine-local; off by default).
 *   --help, -h    This help.
 */

import { pathProbe } from "./lib/capabilities/path-probe.ts";
import { blenderVersionProbe, verifyBlender } from "./lib/capabilities/tools/blender.ts";
import { detectTool } from "./lib/capabilities/tools/detect.ts";
import { toolProfiles } from "./lib/capabilities/tools/mod.ts";
import { operationReportStatus, resolveToolOperations } from "./lib/capabilities/tools/resolve.ts";
import { runBounded, type Runner } from "./lib/capabilities/tools/run.ts";
import type {
  ProbeTier,
  ToolDescriptor,
  ToolDetectionStatus,
  ToolObservation,
  ToolOperationId,
  ToolReportStatus,
} from "./lib/capabilities/tools/types.ts";
import type { CapabilityName, CapabilityState, EvidenceLevel } from "./lib/capabilities/types.ts";

export const HELP = `Local tool diagnostic — reports what this machine can do; changes nothing.

Usage:
  deno run --allow-read --allow-env [--allow-run] scripts/tool-doctor.ts [options]

Options:
  --probe       Also run "<tool> --version" with a timeout (needs --allow-run).
  --verify      Also run the bounded verify check per operation (implies --probe).
  --tool <id>   Only this tool (available: ${toolProfiles.map((t) => t.id).join(", ")}).
  --json        JSON output.
  --show-path   Include the resolved executable path (machine-local, off by default).
  --help, -h    This help.

Without --probe, discovery is passive: a PATH lookup, no process is started.
Operations stay "declared" until --verify confirms them on this machine.
`;

export interface DoctorOptions {
  tier: ProbeTier;
  tool?: string;
  json: boolean;
  showPath: boolean;
}

export interface OperationReport {
  id: ToolOperationId;
  status: ToolReportStatus;
  state: CapabilityState;
  level: EvidenceLevel;
  sources: string[];
  conflict?: string;
}

export interface ToolReport {
  id: string;
  access: ToolDescriptor["access"];
  requiresHarness: CapabilityName[];
  versionRange?: string;
  status: ToolDetectionStatus;
  version?: string;
  probes: ProbeTier[];
  failure?: ToolObservation["failure"];
  operations: OperationReport[];
  next?: string;
  executablePath?: string;
}

export interface DoctorReport {
  tier: ProbeTier;
  sideEffects: "none" | "possible";
  tools: ToolReport[];
}

export interface DoctorDeps {
  resolveExecutable(name: string): string | undefined;
  run: Runner;
  now?: () => string;
}

export function parseDoctorArgs(args: string[]): DoctorOptions {
  const options: DoctorOptions = { tier: "passive", json: false, showPath: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--probe") {
      if (options.tier === "passive") options.tier = "version";
    } else if (arg === "--verify") options.tier = "verify";
    else if (arg === "--json") options.json = true;
    else if (arg === "--show-path") options.showPath = true;
    else if (arg === "--tool") {
      const value = args[++i];
      if (value === undefined || value.startsWith("--")) {
        throw new Error("missing value for --tool");
      }
      if (!toolProfiles.some((tool) => tool.id === value)) {
        throw new Error(`unknown tool: ${value}`);
      }
      options.tool = value;
    } else throw new Error(`unknown option: ${arg}`);
  }
  return options;
}

const VERIFIERS: Record<
  string,
  (path: string, run: Runner, now?: () => string) => Promise<ToolObservation>
> = {
  blender: (path, run, now) => verifyBlender(path, run, { now }),
};
const VERSION_PROBES = { blender: blenderVersionProbe } as const;

function nextStep(report: ToolReport, tier: ProbeTier): string | undefined {
  switch (report.status) {
    case "not-installed":
      return `not found in PATH; install it yourself if you need it, or add it to PATH`;
    case "found":
      return "run with --probe to read the version, or --verify to check operations";
    case "incompatible":
      return `version ${report.version} is outside ${report.versionRange}`;
    case "probe-failed":
      return `the probe failed (${report.failure?.kind}): ${report.failure?.detail}`;
    case "available":
      if (report.failure) {
        return `verification failed (${report.failure.kind}): ${report.failure.detail}`;
      }
      return tier === "verify" ? undefined : "run with --verify to confirm the operations";
  }
}

export async function diagnoseTools(
  options: DoctorOptions,
  deps: DoctorDeps,
): Promise<DoctorReport> {
  const tools = toolProfiles.filter((tool) => !options.tool || tool.id === options.tool);
  const reports: ToolReport[] = [];
  for (const profile of tools) {
    const versionProbe = VERSION_PROBES[profile.id as keyof typeof VERSION_PROBES];
    const detection = await detectTool(
      profile,
      { resolveExecutable: deps.resolveExecutable, run: deps.run, now: deps.now },
      options.tier !== "passive" && versionProbe ? { probeVersion: versionProbe } : {},
    );
    const observations: ToolObservation[] = [detection.observation];
    const probes: ProbeTier[] = [detection.observation.probe];
    let failure = detection.failure;
    const verifier = VERIFIERS[profile.id];
    if (
      options.tier === "verify" && verifier && detection.status === "available" &&
      detection.executablePath
    ) {
      const verified = await verifier(detection.executablePath, deps.run, deps.now);
      observations.push(verified);
      probes.push("verify");
      failure = verified.failure ?? failure;
    }
    const effective = resolveToolOperations(profile, observations);
    // A verify probe that failed after the tool was found makes its operations degraded (§5.6).
    const forReport = failure && detection.status === "available"
      ? { ...detection, availability: { state: "degraded" as const, reason: failure.detail } }
      : detection;
    const operations: OperationReport[] = [];
    for (
      const [id, capability] of Object.entries(effective) as [
        ToolOperationId,
        typeof effective[ToolOperationId],
      ][]
    ) {
      // Only operations the profile declares or a probe observed; the rest is not this tool's.
      if (profile.declared[id] === undefined && capability.sources.length === 0) continue;
      const status = operationReportStatus(forReport, capability);
      if (status === undefined) continue;
      operations.push({
        id,
        status,
        state: capability.state,
        level: capability.level,
        sources: capability.sources,
        ...(capability.conflict ? { conflict: capability.conflict } : {}),
      });
    }
    const report: ToolReport = {
      id: profile.id,
      access: profile.access,
      requiresHarness: profile.requiresHarness,
      ...(profile.versionRange ? { versionRange: profile.versionRange } : {}),
      status: detection.status,
      ...(detection.version ? { version: detection.version } : {}),
      probes,
      ...(failure ? { failure } : {}),
      operations,
      ...(options.showPath && detection.executablePath
        ? { executablePath: detection.executablePath }
        : {}),
    };
    const next = nextStep(report, options.tier);
    reports.push(next ? { ...report, next } : report);
  }
  return {
    tier: options.tier,
    sideEffects: options.tier === "passive" ? "none" : "possible",
    tools: reports,
  };
}

const STATUS_TEXT: Record<ToolDetectionStatus, string> = {
  "not-installed": "not installed",
  found: "found (version not probed)",
  available: "available",
  incompatible: "incompatible",
  "probe-failed": "probe failed",
};

export function formatDoctorReport(report: DoctorReport): string {
  const header = report.tier === "passive"
    ? "Tool diagnostic (passive: PATH lookup only; nothing was run, installed or changed)"
    : `Tool diagnostic (tier: ${report.tier}; probes ran with a timeout; nothing was installed or changed)`;
  const lines = [header, ""];
  for (const tool of report.tools) {
    const version = tool.version ? ` ${tool.version}` : "";
    lines.push(`${tool.id}${version} — ${STATUS_TEXT[tool.status]} [${tool.access}]`);
    if (tool.executablePath) lines.push(`  path: ${tool.executablePath}`);
    lines.push(
      `  needs harness capabilities: ${tool.requiresHarness.join(", ")}` +
        (tool.versionRange ? `; supported versions: ${tool.versionRange}` : ""),
    );
    for (const operation of tool.operations) {
      const evidence = operation.status === "verified"
        ? `verified by ${operation.sources.filter((s) => s.startsWith("probe:")).join(", ")}`
        : operation.status === "unavailable" && operation.level === "verified"
        ? `verification failed (${operation.sources.join(", ")})`
        : operation.status === "detected" || operation.status === "declared"
        ? "declared by the tool profile, not verified on this machine"
        : "";
      lines.push(
        `  ${operation.id.padEnd(22)} ${operation.status.padEnd(11)} ${evidence}`.trimEnd(),
      );
    }
    if (tool.next) lines.push(`  next: ${tool.next}`);
    lines.push("");
  }
  lines.push(
    "Legend: declared = profile says so; detected = tool found, operation not checked;",
    "verified = a bounded check passed here; unavailable = cannot be used now;",
    "degraded = found but a probe failed. Declared is never proof that an operation works.",
  );
  return lines.join("\n");
}

if (import.meta.main) {
  if (Deno.args.includes("--help") || Deno.args.includes("-h")) {
    console.log(HELP);
    Deno.exit(0);
  }
  let options: DoctorOptions;
  try {
    options = parseDoctorArgs(Deno.args);
  } catch (error) {
    console.error(`tool-doctor: ${(error as Error).message}`);
    Deno.exit(2);
  }
  const report = await diagnoseTools(options, {
    resolveExecutable: pathProbe.resolveExecutable,
    run: runBounded,
  });
  console.log(options.json ? JSON.stringify(report, null, 2) : formatDoctorReport(report));
}

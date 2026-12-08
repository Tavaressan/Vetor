import { versionSatisfiesRange } from "../evidence.ts";
import type { Runner, RunResult } from "./run.ts";
import type { ToolDescriptor, ToolDetection, ToolObservation, ToolProbeFailure } from "./types.ts";

export interface DetectDeps {
  /** Passive PATH lookup, no spawn. */
  resolveExecutable(name: string): string | undefined;
  /** Bounded process runner; only called when `probeVersion` is set. */
  run?: Runner;
  now?: () => string;
}

export interface VersionProbeSpec {
  args: readonly string[];
  /** Turns the probe output into strict semver, or undefined when unparseable. */
  parse(stdout: string, stderr: string): string | undefined;
}

export interface DetectOptions {
  /** Opt-in version probe (A1: executing probes are opt-in). Omitted = passive only. */
  probeVersion?: VersionProbeSpec;
  timeoutMs?: number;
}

export const DEFAULT_VERSION_TIMEOUT_MS = 10_000;

function failureFrom(result: RunResult, parsed: string | undefined): ToolProbeFailure | undefined {
  if (result.kind === "timeout") return { kind: "timeout", detail: "the version probe timed out" };
  if (result.kind === "error") return { kind: "error", detail: result.message };
  if (result.code !== 0) {
    return { kind: "error", detail: `the version probe exited with code ${result.code}` };
  }
  if (parsed === undefined) {
    return { kind: "unparseable", detail: "the version probe output contains no version" };
  }
  return undefined;
}

/**
 * Detects one tool (#673): passive PATH lookup and, only when asked, a bounded version probe.
 * Never installs, updates or configures anything. The version comes only from a real execution.
 */
export async function detectTool(
  descriptor: ToolDescriptor,
  deps: DetectDeps,
  options: DetectOptions = {},
): Promise<ToolDetection> {
  const observedAt = deps.now?.() ?? new Date().toISOString();
  const base = { toolId: descriptor.id, observedAt, operations: {} };

  const executablePath = descriptor.command
    ? deps.resolveExecutable(descriptor.command)
    : undefined;
  if (executablePath === undefined) {
    const observation: ToolObservation = {
      ...base,
      probe: "passive",
      installed: false,
      sideEffects: "none",
    };
    return { toolId: descriptor.id, status: "not-installed", observation };
  }

  if (!options.probeVersion) {
    const observation: ToolObservation = {
      ...base,
      probe: "passive",
      installed: true,
      sideEffects: "none",
    };
    return { toolId: descriptor.id, status: "found", executablePath, observation };
  }

  if (!deps.run) throw new Error("detectTool: probeVersion requires deps.run");
  const result = await deps.run(
    executablePath,
    options.probeVersion.args,
    options.timeoutMs ?? DEFAULT_VERSION_TIMEOUT_MS,
  );
  const version = result.kind === "exited" && result.code === 0
    ? options.probeVersion.parse(result.stdout, result.stderr)
    : undefined;
  const failure = failureFrom(result, version);

  const observation: ToolObservation = {
    ...base,
    probe: "version",
    installed: true,
    ...(version !== undefined ? { version } : {}),
    ...(failure ? { failure } : {}),
    sideEffects: "possible",
  };
  if (failure) {
    return { toolId: descriptor.id, status: "probe-failed", executablePath, failure, observation };
  }
  const compatible = descriptor.versionRange === undefined ||
    versionSatisfiesRange(version!, descriptor.versionRange);
  return {
    toolId: descriptor.id,
    status: compatible ? "available" : "incompatible",
    version,
    executablePath,
    observation,
  };
}

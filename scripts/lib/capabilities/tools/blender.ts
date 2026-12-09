import type { VersionProbeSpec } from "./detect.ts";
import type { Runner } from "./run.ts";
import type { ToolDescriptor, ToolObservation, ToolOperationId } from "./types.ts";

const MATRIX = "docs/adr/ADR-003-portable-workflows-and-tool-integrations.md §6.4";

/**
 * Blender through its CLI and Python API in background mode (ADR-003 §6.4). Declared claims are
 * the pilot matrix; nothing here is verified until a probe says so.
 */
export const blenderProfile: ToolDescriptor = {
  descriptorVersion: 1,
  id: "blender",
  access: "cli",
  command: "blender",
  // Minimum of the pilot scripts; the tested range is recorded by #675/#677, not assumed here.
  versionRange: ">=4.2.0",
  requiresHarness: ["terminal", "filesystem"],
  declared: {
    "3d.scene.inspect": { state: "supported", source: MATRIX },
    "3d.scene.edit": { state: "supported", source: MATRIX },
    "3d.render.preview": { state: "supported", source: MATRIX },
    "3d.asset.export.glb": { state: "supported", source: MATRIX },
  },
};

/**
 * Parses `blender --version`. Blender may print warnings before the banner, so the first line
 * starting with "Blender X.Y[.Z]" anywhere in the output wins; a missing patch becomes 0.
 */
export function parseBlenderVersion(stdout: string, stderr = ""): string | undefined {
  const match = `${stdout}\n${stderr}`.match(/^Blender (\d+)\.(\d+)(?:\.(\d+))?\b/m);
  if (!match) return undefined;
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3] ?? 0)}`;
}

export const blenderVersionProbe: VersionProbeSpec = {
  args: ["--version"],
  parse: parseBlenderVersion,
};

export const BLENDER_VERIFY_TIMEOUT_MS = 60_000;
export const BLENDER_VERIFY_SCRIPT = new URL(
  "../../../../skills/blender-authoring/scripts/verify_operations.py",
  import.meta.url,
).pathname.replace(/^\/([A-Za-z]:)/, "$1");

const VERIFIABLE: readonly ToolOperationId[] = [
  "3d.scene.inspect",
  "3d.scene.edit",
  "3d.asset.export.glb",
];

/** Arguments of the bounded verify probe (ADR-003 §5.4); the script writes no file. */
export function blenderVerifyArgs(script = BLENDER_VERIFY_SCRIPT): string[] {
  return ["--background", "--factory-startup", "--python-exit-code", "1", "--python", script];
}

/** Last `VETOR_RESULT {json}` line of a Blender run, or undefined. */
export function parseVetorResult(stdout: string): Record<string, unknown> | undefined {
  const line = stdout.split(/\r?\n/).reverse().find((l) => l.startsWith("VETOR_RESULT "));
  if (!line) return undefined;
  try {
    const value = JSON.parse(line.slice("VETOR_RESULT ".length));
    return value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Runs the verify probe and turns its result into a `ToolObservation` at level `verified`.
 * A timeout, a crash or a missing result line yields a `failure` and no operation evidence:
 * the cause is unknown, so nothing is marked unsupported (ADR-003 §5.4).
 */
export async function verifyBlender(
  executablePath: string,
  run: Runner,
  options: { now?: () => string; timeoutMs?: number; script?: string } = {},
): Promise<ToolObservation> {
  const base: ToolObservation = {
    toolId: blenderProfile.id,
    observedAt: options.now?.() ?? new Date().toISOString(),
    probe: "verify",
    installed: true,
    operations: {},
    sideEffects: "possible",
  };
  const result = await run(
    executablePath,
    blenderVerifyArgs(options.script),
    options.timeoutMs ?? BLENDER_VERIFY_TIMEOUT_MS,
  );
  if (result.kind === "timeout") {
    return { ...base, failure: { kind: "timeout", detail: "the verify probe timed out" } };
  }
  if (result.kind === "error") {
    return { ...base, failure: { kind: "error", detail: result.message } };
  }
  const payload = parseVetorResult(result.stdout);
  if (!payload) {
    return {
      ...base,
      failure: {
        kind: result.code === 0 ? "unparseable" : "error",
        detail: `the verify probe exited with code ${result.code} and no result line`,
      },
    };
  }
  const version = typeof payload.blender_version === "string" ? payload.blender_version : undefined;
  if (payload.ok !== true) {
    return {
      ...base,
      ...(version ? { version } : {}),
      failure: { kind: "error", detail: String(payload.error ?? "the verify probe failed") },
    };
  }
  const reported = (payload.operations ?? {}) as Record<string, { state?: unknown }>;
  const probe = typeof payload.probe === "string" ? payload.probe : "probe:blender-verify";
  const operations: ToolObservation["operations"] = {};
  for (const operation of VERIFIABLE) {
    const state = reported[operation]?.state;
    if (state === "supported" || state === "unsupported") {
      operations[operation] = { state, level: "verified", source: probe };
    }
  }
  return { ...base, ...(version ? { version } : {}), operations };
}

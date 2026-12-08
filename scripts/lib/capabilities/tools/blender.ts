import type { ToolDescriptor } from "./types.ts";
import type { VersionProbeSpec } from "./detect.ts";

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

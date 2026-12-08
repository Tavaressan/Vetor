import type { Probe } from "./discovery.ts";

/**
 * Passive PATH lookup: `stat` only, never spawns (ADR-002 A1 §16.4 Q2). On Windows each PATH
 * entry is crossed with PATHEXT. The returned path is machine-local and must not be persisted
 * (ADR-003 §7.2).
 */
export function resolveExecutable(
  name: string,
  env: { get(key: string): string | undefined } = Deno.env,
  os: typeof Deno.build.os = Deno.build.os,
): string | undefined {
  const pathValue = env.get("PATH") ?? "";
  const extensions = os === "windows" ? (env.get("PATHEXT") ?? ".EXE;.CMD;.BAT").split(";") : [""];
  for (const directory of pathValue.split(os === "windows" ? ";" : ":")) {
    if (directory === "") continue;
    for (const extension of extensions) {
      const candidate = `${directory}/${name}${extension}`;
      try {
        if (Deno.statSync(candidate).isFile) return candidate;
      } catch {
        // The lookup is passive; unreadable directories are not candidates.
      }
    }
  }
  return undefined;
}

export const pathProbe: Probe = { resolveExecutable: (name) => resolveExecutable(name) };

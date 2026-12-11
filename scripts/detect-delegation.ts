// Detects other AI harnesses on this machine that can take delegated work (install step 2.e).
//
//   deno run -A scripts/detect-delegation.ts [--headless]
//   deno run -A scripts/detect-delegation.ts --save <runtime>   # writes delegation.preferredRuntime
//
// Passive PATH lookup only (never spawns the CLIs). Prints one JSON object with the detected
// runtimes, the configured preference and the selection from `selectDelegationRuntime`.
// `--save` only accepts a runtime that was detected, and never touches other config keys.

import { resolveExecutable } from "./lib/capabilities/path-probe.ts";
import { selectDelegationRuntime } from "./lib/delegation-runtime.ts";
import { resolveWorktree } from "./lib/status.ts";

/** Runtime ids are the binary names, as listed in `delegate-to-runtime.md` §1 (agy = Gemini). The quirks of each CLI live in `delegate-runtime-*.md`. */
export const DELEGATION_RUNTIMES = [
  "agy",
  "opencode",
  "codex",
  "copilot",
  "cursor-agent",
  "qwen",
  "kiro-cli",
];

export function detectRuntimes(
  resolve: (name: string) => string | undefined = resolveExecutable,
): string[] {
  return DELEGATION_RUNTIMES.filter((bin) => resolve(bin));
}

if (import.meta.main) {
  const wt = await resolveWorktree(Deno.cwd());
  const root = wt?.root ?? Deno.cwd();
  const configPath = `${root}/.claude/vetor/config.json`;
  let config: Record<string, unknown> = {};
  try {
    config = JSON.parse(Deno.readTextFileSync(configPath));
  } catch {
    // No config yet: detection still works.
  }
  const available = detectRuntimes();

  const saveAt = Deno.args.indexOf("--save");
  if (saveAt >= 0) {
    const runtime = Deno.args[saveAt + 1];
    if (!runtime || !available.includes(runtime)) {
      console.error(
        `[vetor] "${runtime}" was not detected. Detected: ${available.join(", ") || "none"}.`,
      );
      Deno.exit(2);
    }
    const delegation = (config.delegation && typeof config.delegation === "object")
      ? config.delegation as Record<string, unknown>
      : {};
    config.delegation = { ...delegation, preferredRuntime: runtime };
    Deno.writeTextFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
    console.log(JSON.stringify({ saved: runtime }));
    Deno.exit(0);
  }

  const delegation = config.delegation as { preferredRuntime?: unknown } | undefined;
  const preferred = typeof delegation?.preferredRuntime === "string"
    ? delegation.preferredRuntime
    : null;
  const selection = selectDelegationRuntime({
    available,
    preferred,
    interactive: !Deno.args.includes("--headless"),
  });
  console.log(JSON.stringify({ available, preferred, selection }));
}

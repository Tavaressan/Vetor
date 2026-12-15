// Lean-session recommendation for the SessionStart hook (spec lean-session-context-profiles, RF-04).
//
// Reads only the local cache written by `vetor context`; never calls `claude`, never touches the
// network. When the cache is missing or stale it starts `vetor context` detached, under a lock.

import { createHash } from "node:crypto";

export const DEFAULT_LIMIT = 3000;
export const LOCK_TTL_MS = 60_000;

function readIfExists(file: string): string {
  try {
    return Deno.readTextFileSync(file);
  } catch {
    return "";
  }
}

function readJson(file: string): Record<string, unknown> {
  try {
    const v = JSON.parse(Deno.readTextFileSync(file));
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/** Must stay identical to `configHash` in cli/lib/commands/context.js. */
export function configHash(cwd: string, home: string): string {
  const files = [
    `${cwd}/.claude/settings.json`,
    `${cwd}/.claude/settings.local.json`,
    `${cwd}/.mcp.json`,
    `${home}/.claude/settings.json`,
    `${home}/.claude.json`,
  ];
  const h = createHash("sha256");
  for (const f of files) h.update(`${f}\0${readIfExists(f)}\0`);
  return h.digest("hex");
}

/** Takes the lock; false when a fresh lock already exists. */
function takeLock(lock: string): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      Deno.writeTextFileSync(lock, String(Date.now()), { createNew: true });
      return true;
    } catch {
      try {
        const age = Date.now() - (Deno.statSync(lock).mtime?.getTime() ?? 0);
        if (age < LOCK_TTL_MS) return false;
        Deno.removeSync(lock);
      } catch {
        return false;
      }
    }
  }
  return false;
}

function startProbe(cwd: string, lock: string): void {
  try {
    const child = new Deno.Command("sh", {
      args: ["-c", 'vetor context >/dev/null 2>&1; rm -f "$1"', "sh", lock],
      cwd,
      stdin: "null",
      stdout: "null",
      stderr: "null",
    }).spawn();
    child.unref();
  } catch {
    // Degrade silently.
  }
}

/**
 * Returns the one-line recommendation, or null. Side effect: starts a background measurement when
 * the cache is missing or its hash differs.
 */
export function contextHint(cwd: string, home: string): string | null {
  try {
    const cacheDir = `${cwd}/.claude/vetor/cache`;
    const cache = readJson(`${cacheDir}/context.json`);
    if (cache.configHash !== configHash(cwd, home)) {
      Deno.mkdirSync(cacheDir, { recursive: true });
      if (takeLock(`${cacheDir}/context.lock`)) startProbe(cwd, `${cacheDir}/context.lock`);
      return null;
    }
    const budget = (readJson(`${cwd}/.claude/vetor/config.json`).contextBudget ?? {}) as {
      warnAboveRemovableTokens?: unknown;
    };
    const limit = typeof budget.warnAboveRemovableTokens === "number"
      ? budget.warnAboveRemovableTokens
      : DEFAULT_LIMIT;
    const removable = cache.removable;
    if (typeof removable !== "number" || removable <= limit) return null;
    const profile = typeof cache.recommendedProfile === "string"
      ? cache.recommendedProfile
      : "blueprint";
    return `Removable context: ${removable} tokens per turn. For long tasks: vetor session --profile ${profile}`;
  } catch {
    return null;
  }
}

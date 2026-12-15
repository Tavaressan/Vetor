// CLI of the blueprint Quality Gate (#728). Prose skills cannot import TypeScript, so
// skills/blueprint/references/quality-gate.md calls this wrapper.
//
// Usage:
//   deno run -A scripts/blueprint-gate.ts [--file <path>] [--json]   (body from stdin by default)
//
// Always exits 0 on a readable body: the gate reports, it never blocks the write.

import { formatBlueprintQuality, validateBlueprint } from "./lib/blueprint-quality.ts";
import { resolveThresholds } from "./lib/spec-quality.ts";

async function main() {
  const args = Deno.args;
  const fileIdx = args.indexOf("--file");
  try {
    const body = fileIdx === -1
      ? new TextDecoder().decode(await new Response(Deno.stdin.readable).arrayBuffer())
      : await Deno.readTextFile(args[fileIdx + 1]);
    let config: unknown = null;
    try {
      config = JSON.parse(await Deno.readTextFile(".claude/vetor/config.json"));
    } catch {
      // No config: default thresholds.
    }
    const result = validateBlueprint(body, resolveThresholds(config));
    const out = args.includes("--json")
      ? JSON.stringify(result, null, 2)
      : formatBlueprintQuality(result);
    Deno.stdout.writeSync(new TextEncoder().encode(out + "\n"));
  } catch (err) {
    console.error(`ERROR: ${(err as Error).message}`);
    Deno.exit(1);
  }
}

if (import.meta.main) await main();

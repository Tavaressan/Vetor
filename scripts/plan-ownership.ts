// CLI for the plan ownership map (spec docs/specs/plan-ownership-map.md, RF-02). Exposes
// scripts/lib/plan-ownership.ts to the coordinator SKILL (same pattern as context-packet.ts).
//
// Usage:
//   deno run -A scripts/plan-ownership.ts --plan <plan.json> --module-test-map <path>
//
// `plan.json`: { "groups": [{ "slug", "wave", "issues": [{ "number", "title", "body" }] }] }.
// Groups with an invalid shape (slug string, wave number, issues array) exit with 2. Output: JSON
// { groups, overlaps, resolution }. Exit 0 without overlap (an overlap only through the catch-all
// does not count), 1 with overlap, 2 for incorrect usage. No network.
import { type GroupInput, planOwnership } from "./lib/plan-ownership.ts";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function validGroup(g: unknown): boolean {
  return isObj(g) && typeof g.slug === "string" && typeof g.wave === "number" &&
    Number.isFinite(g.wave) && Array.isArray(g.issues) &&
    g.issues.every((i) =>
      isObj(i) && typeof i.number === "number" && typeof i.title === "string" &&
      typeof i.body === "string"
    );
}

function flagValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function usage(message: string): never {
  console.error(`plan-ownership: ${message}`);
  console.error("usage: plan-ownership.ts --plan <plan.json> --module-test-map <path>");
  Deno.exit(2);
}

if (import.meta.main) {
  const planPath = flagValue(Deno.args, "--plan");
  const mapPath = flagValue(Deno.args, "--module-test-map");
  if (!planPath || !mapPath) usage("--plan and --module-test-map are required");

  let plan: { groups?: unknown };
  let map: string;
  try {
    plan = JSON.parse(Deno.readTextFileSync(planPath));
    map = Deno.readTextFileSync(mapPath);
  } catch (error) {
    usage(`unreadable input: ${(error as Error).message}`);
  }
  if (!Array.isArray(plan.groups)) usage('the plan needs "groups" (array)');
  const bad = plan.groups.findIndex((g) => !validGroup(g));
  if (bad >= 0) {
    usage(
      `invalid group ${bad}: expected { slug: string, wave: number, issues: [{ number, title, body }] }`,
    );
  }

  let result: ReturnType<typeof planOwnership>;
  try {
    result = planOwnership(plan.groups as GroupInput[], map);
  } catch (error) {
    usage(`could not compute the ownership: ${(error as Error).message}`);
  }
  console.log(JSON.stringify(result, null, 2));
  Deno.exit(result.overlaps.some((o) => o.kind !== "catch-all") ? 1 : 0);
}

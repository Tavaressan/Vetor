// CLI do mapa de ownership do plano (spec docs/specs/plan-ownership-map.md, RF-02). Expõe
// scripts/lib/plan-ownership.ts para a SKILL do coordinator (mesmo padrão de context-packet.ts).
//
// Uso:
//   deno run -A scripts/plan-ownership.ts --plan <plan.json> --module-test-map <path>
//
// `plan.json`: { "groups": [{ "slug", "wave", "issues": [{ "number", "title", "body" }] }] }.
// Saída: JSON { groups, overlaps, resolution }. Exit 0 sem overlap (overlap só pelo catch-all não
// conta), 1 com overlap, 2 para uso incorreto. Sem rede.
import { planOwnership } from "./lib/plan-ownership.ts";

function flagValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function usage(message: string): never {
  console.error(`plan-ownership: ${message}`);
  console.error("uso: plan-ownership.ts --plan <plan.json> --module-test-map <path>");
  Deno.exit(2);
}

if (import.meta.main) {
  const planPath = flagValue(Deno.args, "--plan");
  const mapPath = flagValue(Deno.args, "--module-test-map");
  if (!planPath || !mapPath) usage("--plan e --module-test-map são obrigatórios");

  let plan: { groups?: unknown };
  let map: string;
  try {
    plan = JSON.parse(Deno.readTextFileSync(planPath));
    map = Deno.readTextFileSync(mapPath);
  } catch (error) {
    usage(`entrada ilegível: ${(error as Error).message}`);
  }
  if (!Array.isArray(plan.groups)) usage('o plano precisa de "groups" (array)');

  const result = planOwnership(plan.groups, map);
  console.log(JSON.stringify(result, null, 2));
  Deno.exit(result.overlaps.some((o) => o.kind !== "catch-all") ? 1 : 0);
}

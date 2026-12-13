// CLI do mapa de ownership do plano (spec docs/specs/plan-ownership-map.md, RF-02). Expõe
// scripts/lib/plan-ownership.ts para a SKILL do coordinator (mesmo padrão de context-packet.ts).
//
// Uso:
//   deno run -A scripts/plan-ownership.ts --plan <plan.json> --module-test-map <path>
//
// `plan.json`: { "groups": [{ "slug", "wave", "issues": [{ "number", "title", "body" }] }] }.
// Grupos com formato inválido (slug string, wave número, issues array) saem com 2. Saída: JSON { groups, overlaps, resolution }. Exit 0 sem overlap (overlap só pelo catch-all não
// conta), 1 com overlap, 2 para uso incorreto. Sem rede.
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
  const bad = plan.groups.findIndex((g) => !validGroup(g));
  if (bad >= 0) {
    usage(
      `grupo ${bad} inválido: esperado { slug: string, wave: number, issues: [{ number, title, body }] }`,
    );
  }

  let result: ReturnType<typeof planOwnership>;
  try {
    result = planOwnership(plan.groups as GroupInput[], map);
  } catch (error) {
    usage(`falha ao calcular o ownership: ${(error as Error).message}`);
  }
  console.log(JSON.stringify(result, null, 2));
  Deno.exit(result.overlaps.some((o) => o.kind !== "catch-all") ? 1 : 0);
}

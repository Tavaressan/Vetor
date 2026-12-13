// Mapa de ownership previsto do plano do coordinator (spec docs/specs/plan-ownership-map.md, RF-01,
// RF-02, regra do RF-03, RNF-01/02). Puro e sem rede: recebe título e body já lidos na Fase 1.
//
// Decisões intencionais (não alterar sem revisar a spec):
// - Overlap só por catch-all (módulo "root"/fallback) aparece em `overlaps` com kind "catch-all",
//   mas não gera fusão nem nota e não conta para o exit 1 da CLI: o catch-all agrupa tudo o que
//   não tem dono, então tratá-lo como conflito serializaria o plano inteiro sem sinal real.
// - Grupo adiado para a onda seguinte é re-comparado com os grupos da onda de destino (laço de
//   ponto fixo em `planOwnership`): colisão por arquivo funde ou adia de novo; `nRec` vale para o
//   resultado final. O laço tem teto de iterações e `overlaps` reflete só a primeira comparação.
import {
  catchAllModule,
  extractTargetFiles,
  type ModuleTestMap,
  parseModuleTestMap,
  resolveModule,
} from "./orchestrator/context-packet.ts";
import { evaluateDisjoint, type TouchedFilesCache } from "./disjoint-merge.ts";

/** Limite de issues de um grupo após merge (RF-03). */
export const MAX_GROUP_ISSUES = 4;

export interface IssueInput {
  number: number;
  title: string;
  body: string;
}

export interface GroupInput {
  slug: string;
  /** Onda (1-based) em que o grupo foi planejado. */
  wave: number;
  issues: IssueInput[];
}

export interface GroupOwnership {
  slug: string;
  wave: number;
  issues: number[];
  files: string[];
  modules: string[];
}

export type OverlapKind = "file" | "module" | "catch-all";

export interface Overlap {
  a: string;
  b: string;
  wave: number;
  files: string[];
  modules: string[];
  kind: OverlapKind;
}

export interface ResolutionAction {
  kind: "merge" | "defer" | "note";
  /** Grupo que recebe a ação na coluna "Ação" do plano. */
  slug: string;
  action: string;
}

export interface ResolvedGroup {
  slug: string;
  wave: number;
  issues: number[];
}

export interface Resolution {
  actions: ResolutionAction[];
  groups: ResolvedGroup[];
  /** Largura da maior onda após merges e adiamentos. */
  nRec: number;
}

export interface PlanOwnership {
  groups: GroupOwnership[];
  overlaps: Overlap[];
  resolution: Resolution;
}

const uniq = (items: string[]) => [...new Set(items)];

/** RF-01: união dos arquivos extraídos e dos módulos resolvidos (arquivos e issue); sem nada, catch-all. */
export function computeOwnership(
  groups: GroupInput[],
  moduleTestMap: string | ModuleTestMap,
): GroupOwnership[] {
  const map = typeof moduleTestMap === "string" ? parseModuleTestMap(moduleTestMap) : moduleTestMap;
  const safeResolve = (files: string[]): string | undefined => {
    try {
      return resolveModule(files, map);
    } catch {
      return undefined; // mapa sem módulos: só arquivos entram (spec, Error Handling)
    }
  };

  return groups.map((group) => {
    const files: string[] = [];
    const modules: string[] = [];
    for (const issue of group.issues) {
      const issueFiles = extractTargetFiles(`${issue.title}\n${issue.body}`);
      files.push(...issueFiles);
      for (const file of issueFiles) modules.push(safeResolve([file]) ?? "");
      modules.push(safeResolve(issueFiles) ?? "");
    }
    const resolved = uniq(modules.filter((m) => m !== ""));
    return {
      slug: group.slug,
      wave: group.wave,
      issues: group.issues.map((i) => i.number),
      files: uniq(files),
      modules: resolved.length > 0
        ? resolved
        : [catchAllModule(map)].filter((m) => !!m) as string[],
    };
  });
}

function asCache(g: GroupOwnership): TouchedFilesCache {
  return {
    branch: g.slug,
    files: g.files,
    modules: Object.fromEntries(g.modules.map((m) => [m, g.files])),
  };
}

/** RF-02: compara cada par da mesma onda com `evaluateDisjoint` (mesma regra do merge). */
export function detectOverlaps(
  groups: GroupOwnership[],
  moduleTestMap: string | ModuleTestMap,
): Overlap[] {
  const map = typeof moduleTestMap === "string" ? parseModuleTestMap(moduleTestMap) : moduleTestMap;
  const catchAll = catchAllModule(map);
  const overlaps: Overlap[] = [];
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const [a, b] = [groups[i], groups[j]];
      if (a.wave !== b.wave) continue;
      const result = evaluateDisjoint(asCache(a), asCache(b));
      if (result.disjoint) continue;
      const strong = result.overlappingModules.filter((m) => m !== catchAll);
      const kind: OverlapKind = result.overlappingFiles.length > 0
        ? "file"
        : strong.length > 0
        ? "module"
        : "catch-all";
      overlaps.push({
        a: a.slug,
        b: b.slug,
        wave: a.wave,
        files: result.overlappingFiles,
        modules: result.overlappingModules,
        kind,
      });
    }
  }
  return overlaps;
}

/**
 * RF-03 como função pura. Overlap de arquivo funde (issue mais antigo fica Lead); fusão acima do
 * limite adia o grupo mais novo para a próxima onda; só módulo gera nota; só catch-all, nada.
 * Fusões encadeadas seguem o fecho transitivo (representante do grupo já fundido). Grupos adiados
 * são re-comparados com a onda de destino por `planOwnership` (uma passada aqui é pura).
 */
export function resolveOverlaps(
  groups: GroupOwnership[],
  overlaps: Overlap[],
  limit: number = MAX_GROUP_ISSUES,
): Resolution {
  const state = new Map<string, ResolvedGroup>(
    groups.map((g) => [g.slug, { slug: g.slug, wave: g.wave, issues: [...g.issues] }]),
  );
  const rep = new Map<string, string>(groups.map((g) => [g.slug, g.slug]));
  const find = (slug: string): string => {
    let cur = slug;
    while (rep.get(cur) !== cur) cur = rep.get(cur)!;
    return cur;
  };
  const oldest = (slug: string) => Math.min(...state.get(find(slug))!.issues);
  const actions: ResolutionAction[] = [];

  const byAge = (list: Overlap[]) =>
    [...list].sort((x, y) =>
      Math.min(oldest(x.a), oldest(x.b)) - Math.min(oldest(y.a), oldest(y.b))
    );

  for (const o of byAge(overlaps.filter((x) => x.kind === "file"))) {
    const ra = find(o.a);
    const rb = find(o.b);
    if (ra === rb) continue;
    const [lead, other] = oldest(ra) <= oldest(rb) ? [ra, rb] : [rb, ra];
    const L = state.get(lead)!;
    const O = state.get(other)!;
    if (L.wave !== O.wave) continue; // um dos dois já foi adiado
    const file = o.files[0];
    if (L.issues.length + O.issues.length <= limit) {
      L.issues = [...L.issues, ...O.issues].sort((x, y) => x - y);
      rep.set(other, lead);
      state.delete(other);
      actions.push({ kind: "merge", slug: lead, action: `Merged with ${other} (owns: ${file})` });
    } else {
      O.wave += 1;
      actions.push({
        kind: "defer",
        slug: other,
        action: `Deferred to O_${O.wave} (owns: ${file} with ${lead})`,
      });
    }
  }

  const noted = new Set<string>();
  for (const o of byAge(overlaps.filter((x) => x.kind === "module"))) {
    const ra = find(o.a);
    const rb = find(o.b);
    if (ra === rb) continue;
    const A = state.get(ra)!;
    const B = state.get(rb)!;
    if (A.wave !== B.wave) continue;
    const [first, second] = oldest(ra) <= oldest(rb) ? [ra, rb] : [rb, ra];
    const key = `${first}|${second}`; // A–B e A–C com B e C fundidos viram uma nota só
    if (noted.has(key)) continue;
    noted.add(key);
    actions.push({ kind: "note", slug: second, action: `⚠️ same module as ${first}` });
  }

  const resolved = [...state.values()].sort((x, y) => x.wave - y.wave);
  const width = new Map<number, number>();
  for (const g of resolved) width.set(g.wave, (width.get(g.wave) ?? 0) + 1);
  return { actions, groups: resolved, nRec: Math.max(0, ...width.values()) };
}

/** Pipeline completo: ownership, overlaps e resolução. */
export function planOwnership(groups: GroupInput[], moduleTestMap: string): PlanOwnership {
  const map = parseModuleTestMap(moduleTestMap);
  const initial = computeOwnership(groups, map);
  const overlaps = detectOverlaps(initial, map);
  let owned = initial;
  let resolution = resolveOverlaps(owned, overlaps);
  // Ponto fixo: após merges/adiamentos, re-compara os grupos resultantes (inclusive a onda de
  // destino). Cada passada com merge reduz o nº de grupos e cada adiamento sobe uma onda; o teto
  // de iterações é só salvaguarda. Só a última passada (sem merge/adiamento) contribui com notas.
  const kept: ResolutionAction[] = [];
  const limit = owned.length * owned.length + 1;
  for (let i = 0; i < limit; i++) {
    const structural = resolution.actions.filter((a) => a.kind !== "note");
    if (structural.length === 0) break;
    kept.push(...structural);
    const next = resolution.groups.map((rg): GroupOwnership => {
      const parts = initial.filter((o) => o.issues.some((n) => rg.issues.includes(n)));
      return {
        slug: rg.slug,
        wave: rg.wave,
        issues: rg.issues,
        files: uniq(parts.flatMap((p) => p.files)),
        modules: uniq(parts.flatMap((p) => p.modules)),
      };
    });
    owned = next;
    resolution = resolveOverlaps(owned, detectOverlaps(owned, map));
  }
  resolution = {
    ...resolution,
    actions: [...kept, ...resolution.actions],
  };
  return { groups: initial, overlaps, resolution };
}

import { assertEquals } from "@std/assert";
import {
  computeOwnership,
  detectOverlaps,
  type GroupInput,
  planOwnership,
  resolveOverlaps,
} from "../lib/plan-ownership.ts";

const MAP = `| Módulo | Comando |
|--------|---------|
| scripts | \`deno task test\` |
| cli | \`npm test\` |
| root | \`echo\` |

| Prefixo do path | Módulo |
|-----------------|--------|
| \`scripts/\` | scripts |
| \`cli/\` | cli |
| \`./\` | root |
`;

const g = (slug: string, n: number, body: string, wave = 1): GroupInput => ({
  slug,
  wave,
  issues: [{ number: n, title: slug, body }],
});

Deno.test("grupos disjuntos: sem overlap", () => {
  const r = planOwnership([g("a", 1, "`scripts/a.ts`"), g("b", 2, "`cli/b.js`")], MAP);
  assertEquals(r.overlaps, []);
  assertEquals(r.resolution.actions, []);
  assertEquals(r.resolution.nRec, 2);
});

Deno.test("overlap de arquivo: merge, o issue mais antigo fica Lead", () => {
  const r = planOwnership([
    g("c", 5, "`scripts/x.ts`"),
    g("a", 1, "`scripts/x.ts` `scripts/y.ts`"),
  ], MAP);
  assertEquals(r.overlaps.length, 1);
  assertEquals(r.overlaps[0].kind, "file");
  assertEquals(r.overlaps[0].files, ["scripts/x.ts"]);
  assertEquals(r.resolution.actions[0].kind, "merge");
  assertEquals(r.resolution.actions[0].slug, "a");
  assertEquals(r.resolution.actions[0].action, "Merged with c (owns: scripts/x.ts)");
  assertEquals(r.resolution.groups, [{ slug: "a", wave: 1, issues: [1, 5] }]);
  assertEquals(r.resolution.nRec, 1);
});

Deno.test("overlap só de módulo: nota, grupos seguem paralelos", () => {
  const r = planOwnership([g("a", 1, "`scripts/a.ts`"), g("b", 2, "`scripts/b.ts`")], MAP);
  assertEquals(r.overlaps[0].kind, "module");
  assertEquals(r.resolution.actions[0].kind, "note");
  assertEquals(r.resolution.actions[0].action, "⚠️ same module as a");
  assertEquals(r.resolution.nRec, 2);
});

Deno.test("overlap só pelo catch-all: nada", () => {
  const r = planOwnership([g("a", 1, "sem arquivos"), g("b", 2, "nada")], MAP);
  assertEquals(r.overlaps[0].kind, "catch-all");
  assertEquals(r.resolution.actions, []);
  assertEquals(r.resolution.nRec, 2);
});

Deno.test("merge acima do limite de 4: grupo mais novo vai para a próxima onda", () => {
  const big: GroupInput = {
    slug: "a",
    wave: 1,
    issues: [1, 2, 3].map((n) => ({ number: n, title: "t", body: "`scripts/x.ts`" })),
  };
  const two: GroupInput = {
    slug: "b",
    wave: 1,
    issues: [10, 11].map((n) => ({ number: n, title: "t", body: "`scripts/x.ts`" })),
  };
  const r = planOwnership([big, two], MAP);
  assertEquals(r.resolution.actions[0].kind, "defer");
  assertEquals(r.resolution.actions[0].action, "Deferred to O_2 (owns: scripts/x.ts with a)");
  assertEquals(r.resolution.groups.map((x) => [x.slug, x.wave]), [["a", 1], ["b", 2]]);
  assertEquals(r.resolution.nRec, 1);
});

Deno.test("merge encadeado A-B e B-C: fecho transitivo e N_rec recomputado", () => {
  const r = planOwnership([
    g("a", 1, "`scripts/a.ts` `scripts/ab.ts`"),
    g("b", 2, "`scripts/ab.ts` `scripts/bc.ts`"),
    g("c", 3, "`scripts/bc.ts`"),
    g("d", 4, "`cli/d.js`"),
  ], MAP);
  assertEquals(r.resolution.groups.map((x) => [x.slug, x.issues]), [["a", [1, 2, 3]], ["d", [4]]]);
  assertEquals(r.resolution.nRec, 2);
});

Deno.test("só compara grupos da mesma onda", () => {
  const r = planOwnership([
    g("a", 1, "`scripts/x.ts`", 1),
    g("b", 2, "`scripts/x.ts`", 2),
  ], MAP);
  assertEquals(r.overlaps, []);
});

Deno.test("API exposta; lote de 20 issues roda rápido", () => {
  const groups = Array.from({ length: 20 }, (_, i) => g(`g${i}`, i + 1, `\`cli/f${i}.js\``));
  const t = performance.now();
  const r = planOwnership(groups, MAP);
  assertEquals(performance.now() - t < 2000, true);
  assertEquals(r.overlaps.some((o) => o.kind === "file"), false);
  const own = computeOwnership(groups, MAP);
  assertEquals(own.length, 20);
  assertEquals(detectOverlaps(own, MAP).length > 0, true);
  assertEquals(resolveOverlaps(own, []).nRec, 20);
});

Deno.test("nota de módulo não duplica quando B e C já foram fundidos", () => {
  const r = planOwnership([
    g("a", 1, "`scripts/a.ts`"),
    g("b", 2, "`scripts/b.ts` `cli/x.js`"),
    g("c", 3, "`scripts/c.ts` `cli/x.js`"),
  ], MAP);
  const notes = r.resolution.actions.filter((x) => x.kind === "note");
  assertEquals(notes.length, 1);
});

Deno.test("overlap só por catch-all não gera nota de módulo", () => {
  const own = computeOwnership([g("a", 1, "sem arquivo"), g("b", 2, "nada")], MAP);
  assertEquals(detectOverlaps(own, MAP).every((o) => o.kind === "catch-all"), true);
});

const mk = (slug: string, wave: number, nums: number[], file = "scripts/x.ts"): GroupInput => ({
  slug,
  wave,
  issues: nums.map((n) => ({ number: n, title: "t", body: `\`${file}\`` })),
});

Deno.test("adiamento que colide por arquivo na onda de destino é fundido", () => {
  const r = planOwnership([mk("a", 1, [1, 2, 3]), mk("b", 1, [10, 11]), mk("c", 2, [20])], MAP);
  assertEquals(r.resolution.actions.map((x) => x.kind), ["defer", "merge"]);
  assertEquals(r.resolution.actions[1].action, "Merged with c (owns: scripts/x.ts)");
  assertEquals(r.resolution.groups, [
    { slug: "a", wave: 1, issues: [1, 2, 3] },
    { slug: "b", wave: 2, issues: [10, 11, 20] },
  ]);
  assertEquals(r.resolution.nRec, 1);
});

Deno.test("adiamento em cadeia por duas ondas", () => {
  const r = planOwnership([
    mk("a", 1, [1, 2, 3]),
    mk("b", 1, [10, 11]),
    mk("c", 2, [20, 21, 22]),
  ], MAP);
  assertEquals(r.resolution.actions.map((x) => x.action), [
    "Deferred to O_2 (owns: scripts/x.ts with a)",
    "Deferred to O_3 (owns: scripts/x.ts with b)",
  ]);
  assertEquals(r.resolution.groups.map((x) => [x.slug, x.wave]), [["a", 1], ["b", 2], ["c", 3]]);
  assertEquals(r.resolution.nRec, 1);
});

Deno.test("adiamento sem colisão na onda de destino preserva o comportamento", () => {
  const r = planOwnership([
    mk("a", 1, [1, 2, 3]),
    mk("b", 1, [10, 11]),
    mk("c", 2, [20], "cli/c.js"),
  ], MAP);
  assertEquals(r.resolution.actions.map((x) => x.kind), ["defer"]);
  assertEquals(r.resolution.groups.map((x) => [x.slug, x.wave]), [["a", 1], ["b", 2], ["c", 2]]);
  assertEquals(r.resolution.nRec, 2);
});

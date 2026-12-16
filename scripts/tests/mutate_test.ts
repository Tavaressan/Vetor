import { assertEquals, assertThrows } from "@std/assert";
import { applyMutation, enumerateMutations, seededRandom, shuffle } from "../lib/mutate.ts";

const src = [
  "// a === b in a comment",
  'import { x } from "./x.ts";',
  "export function f(a: number, b: number) {",
  "  if (a >= b && b !== 0) return true;",
  "  return false;",
  "}",
].join("\n");

Deno.test("enumerateMutations: skips comments and imports, finds operators on logic lines", () => {
  const ops = enumerateMutations(src).map((m) => `${m.line}:${m.operator}`);
  assertEquals(ops, [
    "4:neq-to-eq",
    "4:gte-to-gt",
    "4:and-to-or",
    "4:return-true-to-false",
    "5:return-false-to-true",
  ]);
});

Deno.test("applyMutation: changes only the target line and rejects a stale source", () => {
  const m = enumerateMutations(src).find((x) => x.operator === "gte-to-gt")!;
  const out = applyMutation(src, m);
  assertEquals(out.split("\n")[3], "  if (a > b && b !== 0) return true;");
  assertEquals(
    out.split("\n").filter((_, i) => i !== 3),
    src.split("\n").filter((_, i) => i !== 3),
  );
  assertThrows(() => applyMutation("different", m));
});

Deno.test("shuffle with a seed is deterministic and keeps every item", () => {
  const items = [1, 2, 3, 4, 5, 6];
  assertEquals(shuffle(items, seededRandom(7)), shuffle(items, seededRandom(7)));
  assertEquals([...shuffle(items, seededRandom(7))].sort(), items);
});

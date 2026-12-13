import { assertEquals } from "@std/assert";
import { auditAll, auditText } from "../lib/prompt-audit.ts";

Deno.test("auditText: counts emphasis, steps and visible budget outside code blocks", () => {
  const text = [
    "IMPORTANTE: nunca faça X. NEVER do Y.",
    "1. first",
    "2) second",
    "Iteration: 3/5 — orçamento agressivo",
    "```",
    "NUNCA IMPORTANTE 1. step",
    "```",
  ].join("\n");
  const r = auditText(text);
  assertEquals(r.emphasis, 2);
  assertEquals(r.prescriptiveSteps, 2);
  assertEquals(r.visibleBudget, 1);
});

Deno.test("auditAll: ranks files by emphasis then steps", () => {
  const rows = auditAll([
    { file: "a.md", text: "plain" },
    { file: "b.md", text: "MUST and NEVER" },
  ]);
  assertEquals(rows.map((r) => r.file), ["b.md", "a.md"]);
});

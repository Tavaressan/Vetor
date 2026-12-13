import { assertStringIncludes } from "@std/assert";
import { fileURLToPath } from "node:url";

// Contrato do sinal "sediment" (issue #711, RF-02 de protestangelion-minor-adjustments.md).

const read = (rel: string) => Deno.readTextFileSync(fileURLToPath(new URL(rel, import.meta.url)));
const skill = read("../../skills/architecture-review/SKILL.md");
const vocab = read("../../skills/shared/references/codebase-design-vocabulary.md");

Deno.test("SKILL.md lista o sinal sediment na Fase 1 e o submete ao deletion test", () => {
  assertStringIncludes(skill, "cinco sinais");
  assertStringIncludes(skill, "sediment");
  assertStringIncludes(skill, "_v2");
  assertStringIncludes(skill, "legacy");
  assertStringIncludes(skill, "- Sediment (use");
});

Deno.test("SKILL.md exige versões encontradas e a em uso no card", () => {
  assertStringIncludes(skill, "versões encontradas");
  assertStringIncludes(skill, "em uso");
});

Deno.test("vocabulário define Sediment e documenta versionamento legítimo", () => {
  assertStringIncludes(vocab, "**Sediment");
  assertStringIncludes(vocab, "`v1`/`v2` de uma API pública");
});

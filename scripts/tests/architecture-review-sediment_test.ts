import { assertStringIncludes } from "@std/assert";
import { fileURLToPath } from "node:url";

// Contract of the "sediment" signal (issue #711, RF-02 of protestangelion-minor-adjustments.md).

const read = (rel: string) => Deno.readTextFileSync(fileURLToPath(new URL(rel, import.meta.url)));
const skill = read("../../skills/architecture-review/SKILL.md");
const vocab = read("../../skills/shared/references/codebase-design-vocabulary.md");

Deno.test("SKILL.md lists the sediment signal in Phase 1 and submits it to the deletion test", () => {
  assertStringIncludes(skill, "cinco sinais");
  assertStringIncludes(skill, "sediment");
  assertStringIncludes(skill, "_v2");
  assertStringIncludes(skill, "legacy");
  assertStringIncludes(skill, "- Sediment (use");
});

Deno.test("SKILL.md requires the versions found and the one in use in the card", () => {
  assertStringIncludes(skill, "versions found");
  assertStringIncludes(skill, "in use");
});

Deno.test("the vocabulary defines Sediment and documents legitimate versioning", () => {
  assertStringIncludes(vocab, "**Sediment");
  assertStringIncludes(vocab, "`v1`/`v2` de uma API pública");
});

// Skill-text checks for #727 (routing, export prompt) and #728 (Quality Gate wiring).

import { assert, assertMatch } from "@std/assert";

const read = (rel: string) => Deno.readTextFileSync(new URL(rel, import.meta.url));
const skill = read("../../skills/blueprint/SKILL.md");
const template = read("../../skills/blueprint/references/template.md");
const exportPrompt = read("../../skills/blueprint/references/export-prompt.md");
const gateDoc = read("../../skills/blueprint/references/quality-gate.md");
const coordinator = read("../../skills/coordinator/SKILL.md");
const routing = read("../../skills/coordinator/references/blueprint-routing.md");

const headings = (text: string) => [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());

Deno.test("the export prompt requests the same sections as the template, in order", () => {
  const prompt = exportPrompt.slice(
    exportPrompt.indexOf("````text"),
    exportPrompt.indexOf("## Using the brief"),
  );
  assert(headings(template).length >= 10);
  assert(
    JSON.stringify(headings(prompt)) === JSON.stringify(headings(template)),
    `${headings(prompt)} != ${headings(template)}`,
  );
  assertMatch(prompt, /`⚠️ ABERTO: /);
});

Deno.test("--export-prompt reads no repository and runs no rounds; --from asks only gaps", () => {
  assertMatch(skill, /--export-prompt/);
  assertMatch(skill, /do not read the\s+repository and do not run rounds/);
  assertMatch(exportPrompt, /conflict[\s\S]*repository/i);
  assertMatch(exportPrompt, /already decided and do not ask/);
});

Deno.test("the coordinator routes needs-blueprint out of the batch and only suggests otherwise", () => {
  assertMatch(coordinator, /SKIPPED \(needs a blueprint\)/);
  assertMatch(coordinator, /consider \/vetor:blueprint #<N>/);
  assertMatch(routing, /3 or more modules/);
  assertMatch(routing, /remains\*\* in the batch/);
  assertMatch(routing, /Never\*\* create the label/);
});

Deno.test("the Quality Gate is wired after the write and agrees with the status rule", () => {
  assertMatch(skill, /quality-gate\.md/);
  assertMatch(skill, /never block the\s+write/);
  assertMatch(gateDoc, /Open items[\s\S]*draft/);
  assertMatch(gateDoc, /never blocks the write/);
});

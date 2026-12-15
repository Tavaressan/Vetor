// Skill-text checks for /vetor:blueprint (#724): rules a real session showed were missing.
// The skill is prose, so the test asserts that each rule is stated where the agent reads it.

import { assert, assertMatch } from "@std/assert";

const read = (rel: string) => Deno.readTextFileSync(new URL(rel, import.meta.url));
const skill = read("../../skills/blueprint/SKILL.md");
const template = read("../../skills/blueprint/references/template.md");

Deno.test("open items become questions or explicit deferrals before writing", () => {
  assertMatch(skill, /each remaining `⚠️ ABERTO` item/i);
  assertMatch(skill, /one question per item/i);
  assertMatch(skill, /harness-capabilities\.md/);
  assertMatch(skill, /Deferred to /);
  assertMatch(skill, /never invent numbers/i);
  assertMatch(skill, /against the recommended option[\s\S]*trade-off[\s\S]*mitigation/i);
});

Deno.test("approved status requires no open item outside a Deferred entry", () => {
  assertMatch(skill, /`status: approved`[^\n]*only when no `⚠️ ABERTO`/);
  assertMatch(skill, /otherwise[^\n]*`status: draft`[^\n]*(say|state|explain)[^\n]*why/i);
});

Deno.test("decision IDs are sequential with no gaps", () => {
  assertMatch(skill, /D1\.\.Dn/);
  assertMatch(skill, /withdrawn/);
  assertMatch(template, /D1/);
});

Deno.test("every milestone names the parts it changes", () => {
  assertMatch(skill, /every milestone[^\n]*Parts/i);
  assertMatch(template, /\| Milestone \| Parts changed \|/);
});

Deno.test("the metrics step passes --outcome", () => {
  assert(skill.includes("--outcome BLUEPRINT_WRITTEN"));
  assert(skill.includes("BLUEPRINT_DRAFT"));
});

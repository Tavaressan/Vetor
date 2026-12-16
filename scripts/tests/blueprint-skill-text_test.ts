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

Deno.test("every delivery step names the parts it changes", () => {
  assertMatch(skill, /every delivery step[^\n]*Parts/i);
  assertMatch(template, /\| Step \| Parts changed \|/);
});

Deno.test("the metrics step passes --outcome", () => {
  assert(skill.includes("--outcome BLUEPRINT_WRITTEN"));
  assert(skill.includes("BLUEPRINT_DRAFT"));
});

const summaryRef = read("../../skills/blueprint/references/summary-and-delegation.md");
const breakdownRef = read("../../skills/blueprint/references/breakdown.md");

Deno.test("resume reads only the state file and the project summary", () => {
  assertMatch(
    skill,
    /read only `\.claude\/vetor\/blueprints\/<slug>\.state\.md` and the project summary/,
  );
});

Deno.test("delegation reads the runtime table, asks consent each time and never retries", () => {
  assertMatch(summaryRef, /Consent each time/);
  assertMatch(summaryRef, /do not keep a list/i);
  assertMatch(summaryRef, /confirmado/);
  assertMatch(summaryRef, /never the session history/i);
  assertMatch(summaryRef, /not a rewrite/i);
  assertMatch(summaryRef, /no retry/i);
  assertMatch(skill, /summary-and-delegation\.md/);
});

Deno.test("breakdown creates nothing without approval and records failures", () => {
  assertMatch(breakdownRef, /Nothing is created, closed, renamed or rewritten without approval/);
  assertMatch(breakdownRef, /single checkpoint/);
  assertMatch(breakdownRef, /Never retry automatically/);
  assertMatch(breakdownRef, /Derived items/);
  assertMatch(breakdownRef, /blocked_by/);
  assertMatch(skill, /references\/breakdown\.md/);
});

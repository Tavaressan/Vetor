import { assert } from "@std/assert";

const skill = Deno.readTextFileSync(new URL("../../skills/now/SKILL.md", import.meta.url));

Deno.test("now skill shows the review queue through the shared review-queue.ts script", () => {
  assert(skill.includes("scripts/review-queue.ts"));
  assert(skill.includes("Review queue: <n>"));
});

Deno.test("now skill suggests reviewing the oldest PRs first when the limit is reached", () => {
  assert(skill.includes("Limit reached"));
  assert(/oldest PRs/.test(skill));
});

Deno.test("now skill does not recompute the queue itself", () => {
  assert(!skill.includes("computeReviewQueue"));
  assert(!skill.includes("gh pr list"));
});

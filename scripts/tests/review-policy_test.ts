import { assertEquals } from "@std/assert";
import { planReviews, resolveMode, riskReasons, sensitivePaths } from "../lib/review-policy.ts";

const calm = { id: "a", modules: 1, visual: false, changedLines: 40, files: ["src/util.ts"] };

Deno.test("risk: a calm group is skipped, risky ones are reviewed", () => {
  const plan = planReviews([
    calm,
    { ...calm, id: "b", visual: true },
    { ...calm, id: "c", modules: 2 },
    { ...calm, id: "d", escalated: true },
    { ...calm, id: "e", changedLines: 401 },
    { ...calm, id: "f", files: ["src/auth/login.ts"] },
  ]);
  assertEquals(plan.mode, "risk");
  assertEquals(plan.skipped.map((s) => s.id), ["a"]);
  assertEquals(plan.reviews.map((r) => r.groupIds[0]), ["b", "c", "d", "e", "f"]);
});

Deno.test("risk: maxLines is configurable and boundary is exclusive", () => {
  assertEquals(riskReasons({ ...calm, changedLines: 400 }), []);
  assertEquals(riskReasons({ ...calm, changedLines: 101 }, { maxLines: 100 }).length, 1);
  assertEquals(riskReasons({ ...calm, changedLines: 101 }, { maxLines: "x" }), []);
});

Deno.test("sensitive paths: env, workflows, hooks, migrations and security words", () => {
  assertEquals(
    sensitivePaths([
      ".env.local",
      ".github/workflows/ci.yml",
      "hooks/pre.ts",
      "db/migrations/1.sql",
      "src/ok.ts",
    ]).length,
    4,
  );
});

Deno.test("batch: one review for the groups passed in; always: one each; off: none", () => {
  const groups = [calm, { ...calm, id: "b" }];
  assertEquals(planReviews(groups, { mode: "batch" }).reviews, [
    { groupIds: ["a", "b"], reason: "one review for the groups ready now" },
  ]);
  assertEquals(planReviews(groups, { mode: "always" }).reviews.length, 2);
  const off = planReviews(groups, { mode: "off" });
  assertEquals([off.reviews.length, off.skipped.length], [0, 2]);
  assertEquals(planReviews([], { mode: "batch" }).reviews, []);
});

Deno.test("mode: unknown or missing value falls back to risk", () => {
  assertEquals(resolveMode({}), "risk");
  assertEquals(resolveMode({ mode: "weird" }), "risk");
  assertEquals(resolveMode({ mode: "batch" }), "batch");
});

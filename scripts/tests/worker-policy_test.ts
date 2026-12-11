import { assertEquals } from "@std/assert";
import {
  chooseWorkerModel,
  escalateModel,
  needsPrecision,
  recommendWorkerCap,
  resolveWorkerEffort,
} from "../lib/worker-policy.ts";

const fix = { type: "fix", modules: 1, visual: false };
const feat = { type: "feat", modules: 1, visual: false };

Deno.test("model: simple chore/fix group gets haiku, feat gets sonnet", () => {
  assertEquals(chooseWorkerModel([fix]).model, "haiku");
  assertEquals(chooseWorkerModel([fix, { ...fix, type: "chore" }]).model, "haiku");
  assertEquals(chooseWorkerModel([feat]).model, "sonnet");
  assertEquals(chooseWorkerModel([fix, feat]).model, "sonnet");
});

Deno.test("model: visual or multi-module work gets opus", () => {
  assertEquals(chooseWorkerModel([{ ...feat, visual: true }]).model, "opus");
  assertEquals(chooseWorkerModel([{ ...fix, modules: 2 }]).model, "opus");
  assertEquals(chooseWorkerModel([fix, { ...feat, visual: true }]).model, "opus");
  assertEquals(needsPrecision({ type: "spike", modules: 3, visual: false }), null);
});

Deno.test("model: opusDispatch false disables opus, workerModel wins over everything", () => {
  assertEquals(
    chooseWorkerModel([{ ...feat, visual: true }], { opusDispatch: false }).model,
    "sonnet",
  );
  const choice = chooseWorkerModel([{ ...feat, visual: true }], { workerModel: " best " });
  assertEquals(choice, { model: "best", reason: "workerModel override" });
});

Deno.test("escalate: haiku → sonnet → opus → eject; override and opus-off stop early", () => {
  assertEquals(escalateModel("haiku")?.model, "sonnet");
  assertEquals(escalateModel("sonnet")?.model, "opus");
  assertEquals(escalateModel("opus"), null);
  assertEquals(escalateModel("sonnet", { opusDispatch: false }), null);
  assertEquals(escalateModel("haiku", { workerModel: "x" }), null);
});

Deno.test("cap: without config it follows the wave width, not 5", () => {
  assertEquals(recommendWorkerCap({ waveWidth: 7, headless: false }).n, 7);
  assertEquals(recommendWorkerCap({ waveWidth: 12, headless: false }).warn, true);
  assertEquals(recommendWorkerCap({ waveWidth: 8, headless: false }).warn, false);
});

Deno.test("cap: an explicit number is an upper bound, including above 5", () => {
  assertEquals(recommendWorkerCap({ waveWidth: 12, configured: 10, headless: false }).n, 10);
  assertEquals(recommendWorkerCap({ waveWidth: 3, configured: 10, headless: false }).n, 3);
  assertEquals(recommendWorkerCap({ waveWidth: 9, configured: 2, headless: true }).n, 2);
});

Deno.test("cap: headless without a number stops at the soft ceiling of 8", () => {
  assertEquals(recommendWorkerCap({ waveWidth: 20, headless: true }).n, 8);
  assertEquals(recommendWorkerCap({ waveWidth: 6, headless: true }).n, 6);
});

Deno.test("cap: width 1, invalid and null config", () => {
  assertEquals(recommendWorkerCap({ waveWidth: 1, configured: 5, headless: false }).n, 1);
  assertEquals(recommendWorkerCap({ waveWidth: 4, configured: "auto", headless: false }).n, 4);
  assertEquals(recommendWorkerCap({ waveWidth: 4, configured: 0, headless: false }).n, 4);
  assertEquals(recommendWorkerCap({ waveWidth: 4, configured: null, headless: false }).n, 4);
});

Deno.test("effort: valid values pass through lowercased, anything else passes nothing", () => {
  assertEquals(resolveWorkerEffort({ workerEffort: " High " }), {
    effort: "high",
    reason: "workerEffort configured",
  });
  assertEquals(resolveWorkerEffort({}).effort, null);
  assertEquals(resolveWorkerEffort({ workerEffort: "turbo" }).effort, null);
  assertEquals(resolveWorkerEffort({ workerEffort: 3 }).effort, null);
});

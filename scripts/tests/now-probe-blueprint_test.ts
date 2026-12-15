// /vetor:now routes to /vetor:blueprint when nothing is dispatchable and `needs-blueprint` issues
// exist (#727, RF-08). The routing lives in the probe, so the skill text does not grow.

import { assert, assertEquals } from "@std/assert";
import { type CommandExecutor, probeNow, recommendNextStep } from "../now-probe.ts";

const commands = (step: ReturnType<typeof recommendNextStep>) => step.options.map((o) => o.command);

Deno.test("nothing dispatchable and needs-blueprint issues recommend the blueprint", () => {
  const step = recommendNextStep({
    initialized: true,
    dispatchableIssues: 0,
    needsBlueprintIssues: 2,
    worktrees: ["/r"],
  });
  assertEquals(step.recommended, "blueprint");
  assertEquals(commands(step)[0], "/vetor:blueprint");
  assertEquals(step.options.length, 4);
});

Deno.test("needs-blueprint issues never override dispatchable work", () => {
  const step = recommendNextStep({
    initialized: true,
    dispatchableIssues: 3,
    needsBlueprintIssues: 2,
    worktrees: ["/r"],
  });
  assertEquals(step.recommended, "coordinator");
});

Deno.test("without needs-blueprint issues the recommendation is unchanged", () => {
  for (const needsBlueprintIssues of [undefined, null, 0]) {
    const step = recommendNextStep({
      initialized: true,
      dispatchableIssues: 0,
      needsBlueprintIssues,
      worktrees: ["/r"],
    });
    assertEquals(step.recommended, "backlog");
  }
});

Deno.test("the probe counts needs-blueprint issues only when nothing is dispatchable", async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${dir}/.claude/vetor`, { recursive: true });
    await Deno.writeTextFile(`${dir}/.claude/vetor/config.json`, "{}");
    const calls: string[][] = [];
    const executor: CommandExecutor = (_command, args) => {
      if (!(args.includes("issue") && args.includes("list"))) {
        return Promise.reject(new Error("mock fallback"));
      }
      calls.push(args);
      return Promise.resolve(args.includes("needs-blueprint") ? '[{"number":7}]' : "[]");
    };
    const probed = await probeNow(dir, executor);
    assertEquals(probed.needsBlueprintIssues, 1);
    assertEquals(probed.nextStep.recommended, "blueprint");
    assert(calls.some((a) => a.includes("needs-blueprint")));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("the probe skips the label query when issues are dispatchable", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const calls: string[][] = [];
    const executor: CommandExecutor = (_command, args) => {
      if (!(args.includes("issue") && args.includes("list"))) {
        return Promise.reject(new Error("mock fallback"));
      }
      calls.push(args);
      return Promise.resolve('[{"number":1}]');
    };
    const probed = await probeNow(dir, executor);
    assertEquals(probed.needsBlueprintIssues, null);
    assert(!calls.some((a) => a.includes("needs-blueprint")));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

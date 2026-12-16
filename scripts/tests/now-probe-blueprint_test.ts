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

// #807: epics with no blueprint or Spec. The epic is an `Epic` issue type when the owner has it,
// otherwise an issue with sub-issues.
const issueNode = (
  number: number,
  body: string,
  issueType: string | null,
  subIssues: number,
) => ({
  number,
  body,
  issueType: issueType && { name: issueType },
  subIssues: { totalCount: subIssues },
});

const epicExecutor = (types: string[], nodes: unknown[]): CommandExecutor => (_command, args) => {
  if (args.includes("issue") && args.includes("list")) return Promise.resolve("[]");
  if (args.includes("repo")) return Promise.resolve("o/r");
  if (args.includes("graphql")) {
    return Promise.resolve(JSON.stringify({
      data: {
        repository: { issueTypes: { nodes: types.map((name) => ({ name })) }, issues: { nodes } },
      },
    }));
  }
  return Promise.reject(new Error("mock fallback"));
};

const probeEpics = async (executor: CommandExecutor) => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${dir}/.claude/vetor`, { recursive: true });
    await Deno.writeTextFile(`${dir}/.claude/vetor/config.json`, "{}");
    return await probeNow(dir, executor);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
};

Deno.test("an epic with no blueprint or Spec recommends the blueprint", () => {
  const step = recommendNextStep({
    initialized: true,
    dispatchableIssues: 0,
    epicsWithoutBlueprint: 2,
    worktrees: ["/r"],
  });
  assertEquals(step.recommended, "blueprint");
  assert(step.reason.includes("epic"));
});

Deno.test("an epic detected only by sub-issues counts when the owner has no Epic type", async () => {
  const probed = await probeEpics(
    epicExecutor(["Task", "Bug"], [
      issueNode(1, "no design", null, 3),
      issueNode(2, "plain", "Task", 0),
    ]),
  );
  assertEquals(probed.epicsWithoutBlueprint, 1);
  assertEquals(probed.nextStep.recommended, "blueprint");
});

Deno.test("with an Epic type, only issues of that type count", async () => {
  const probed = await probeEpics(
    epicExecutor(["Epic"], [issueNode(1, "x", "Epic", 0), issueNode(2, "x", "Task", 4)]),
  );
  assertEquals(probed.epicsWithoutBlueprint, 1);
});

Deno.test("an epic that links a Spec or blueprint gets no suggestion", async () => {
  const probed = await probeEpics(epicExecutor(["Task"], [
    issueNode(1, "see docs/specs/x.md", null, 2),
    issueNode(2, "blueprint:system", null, 2),
    issueNode(3, "see docs/blueprints/a.md", null, 2),
    issueNode(4, "spec:foo", null, 2),
  ]));
  assertEquals(probed.epicsWithoutBlueprint, 0);
  assertEquals(probed.nextStep.recommended, "backlog");
});

Deno.test("a failed epic lookup is unknown and never breaks the probe", async () => {
  const executor: CommandExecutor = (_c, args) => {
    if (args.includes("issue") && args.includes("list")) return Promise.resolve("[]");
    return Promise.reject(new Error("graphql down"));
  };
  const probed = await probeEpics(executor);
  assertEquals(probed.epicsWithoutBlueprint, null);
  assertEquals(probed.nextStep.recommended, "backlog");
});

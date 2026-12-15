// Skill-text checks for the coordinator's assisted routing (#783; spec
// assisted-execution-routing RF-03, RF-04, RF-06, RNF-01). The skill is prose, so the test
// asserts that each rule is stated where the agent reads it.

import { assert, assertEquals, assertMatch } from "@std/assert";

const read = (rel: string) => Deno.readTextFileSync(new URL(rel, import.meta.url));
const skill = read("../../skills/coordinator/SKILL.md");
const ref = read("../../skills/coordinator/references/assisted-routing.md");

Deno.test("SKILL.md points to the assisted routing reference only when an execution block exists", () => {
  const pointers = skill.split("\n").filter((line) =>
    line.includes("references/assisted-routing.md")
  );
  assertEquals(pointers.length, 1);
  assertMatch(pointers[0], /only with an `execution` block/);
  assertMatch(pointers[0], /before the plan/);
});

Deno.test("without an execution block the setup interview and plan template are unchanged", () => {
  // RF-03: the base interview still has exactly items 1–4, with the same approval item.
  const items = skill.match(/^\| [0-9] \| /gm) ?? [];
  assertEquals(items.length, 4);
  assert(
    skill.includes(
      "| 4 | Aprovação do plano | `Aprovar o plano com as decisões acima (Recommended)` · `Ajustar` | Aprovar |",
    ),
  );
  assert(
    skill.includes(
      "| O_1  | <slug-1>                | #<N1> (Lead), #<M1>    | <haiku|sonnet|opus|alethe> | Despachar |",
    ),
  );
  assertMatch(ref, /No `execution` block: do not read this file and do not run anything below/);
  assertMatch(ref, /`"routing": "off"`[^.]*: continue\s+exactly as without the block/);
});

Deno.test("an invalid execution block stops before the plan", () => {
  assertMatch(ref, /\*\*Exit 1:\*\* the `execution` block is invalid\. Stop before the plan/);
});

Deno.test("assisted path keeps the single setup turn with at most four questions", () => {
  assertMatch(ref, /No new question/);
  assertMatch(ref, /still\s+one turn with at most four questions in one call/);
  assertMatch(ref, /approves the primary and fallbacks of every group; no extra question/);
  assertMatch(
    ref,
    /`Aprovar o plano com as decisões acima \(Recommended\)` · `All groups on the default worker` ·\s+`Ajustar`/,
  );
  assertMatch(ref, /free-text field \(`Other`\) of the same answer/);
});

Deno.test("refused overrides keep the recommendation; headless never routes externally", () => {
  assertMatch(ref, /group keeps its recommendation \(RF-05\)/);
  assertMatch(ref, /every group runs on the default worker/);
  assertMatch(ref, /would have recommended/);
  assertMatch(ref, /Pass `--headless` in `--headless` and `--goal` sessions/);
});

Deno.test("producing the recommendation starts no worker and creates no worktree", () => {
  assertMatch(ref, /starts no\s+worker, sends no prompt and creates no worktree/);
});

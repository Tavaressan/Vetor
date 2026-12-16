// Blueprint Quality Gate (#728, RF-05): each gap, and a blueprint with none.

import { assert, assertEquals } from "@std/assert";
import { validateBlueprint } from "../lib/blueprint-quality.ts";

const GOOD = `# Blueprint: Sync

## Starting point

Seed: #10. Nothing syncs today.

## End point (scenarios)

1. A user edits a note on the phone and sees it on the laptop within 5 seconds.

## Out of scope and budget

No conflict-free merge. Budget: two weeks.

## Parts and boundaries

\`\`\`mermaid
flowchart LR
  A[Client] --> B[Server]
\`\`\`

| Part | Responsibility | Owner | Boundary (what it never does) |
| ---- | -------------- | ----- | ----------------------------- |
| Client | Edits notes | app team | Never talks to the database |
| Server | Stores notes | api team | Never renders UI |

## Contracts between parts

- Client -> Server: note diff as JSON over HTTPS.

## Skeleton slice

One note, one edit, pushed from Client to Server and back.

## Delivery steps

| Step | Parts changed |
| --------- | ------------- |
| M1 | Client, Server |

## Risks

## Open questions

## Derived items
`;

const without = (heading: string, replacement = "") =>
  GOOD.replace(new RegExp(`(## ${heading}[^\\n]*\\n)[\\s\\S]*?(?=\\n## )`), `$1\n${replacement}\n`);

const locations = (body: string) => validateBlueprint(body).gaps.map((g) => g.location);

Deno.test("a complete blueprint has no gaps and scores 100", () => {
  const result = validateBlueprint(GOOD);
  assertEquals(result.gaps, []);
  assertEquals(result.score, 100);
  assertEquals(result.gate, "READY");
  assertEquals(result.openItems, 0);
});

Deno.test("gap: end point missing, empty or only an open item", () => {
  assertEquals(locations(without("End point")), ["End point (scenarios)"]);
  assertEquals(locations(without("End point", "⚠️ ABERTO: who uses it?")), [
    "End point (scenarios)",
  ]);
});

Deno.test("gap: empty Out of scope section", () => {
  assertEquals(locations(without("Out of scope")), ["Out of scope and budget"]);
});

Deno.test("gap: missing skeleton slice", () => {
  assertEquals(locations(without("Skeleton slice")), ["Skeleton slice"]);
});

Deno.test("gap: fewer than two parts with a declared boundary", () => {
  const oneBoundary = GOOD.replace("| Never renders UI |", "|  |");
  assertEquals(locations(oneBoundary), ["Parts and boundaries"]);
  const noTable = without("Parts and boundaries", "Some prose only.");
  assert(locations(noTable).includes("Parts and boundaries"));
});

Deno.test("gap: contract that does not name both parts", () => {
  const body = GOOD.replace("- Client -> Server:", "- Client ->:");
  const result = validateBlueprint(body);
  assertEquals(result.gaps.map((g) => g.location), ["Contracts between parts"]);
  assert(result.gaps[0].problem.includes("Client ->"));
});

Deno.test("gap: contract naming a part that is not in the Parts table", () => {
  const body = GOOD.replace("- Client -> Server:", "- Client -> Queue:");
  assertEquals(locations(body), ["Contracts between parts"]);
});

Deno.test("gap: no contract at all between two or more parts", () => {
  assertEquals(locations(without("Contracts between parts")), ["Contracts between parts"]);
});

Deno.test("a deferred contract counts as a decided contract", () => {
  const body = without("Contracts between parts", "Deferred to API review: ownership is decided.");
  assertEquals(locations(body), []);
});

Deno.test("a deferred contract marked open still counts as decided", () => {
  const body = without(
    "Contracts between parts",
    "- ⚠️ ABERTO: Deferred to API review: ownership.",
  );
  assertEquals(locations(body), []);
});

Deno.test("prose that only mentions deferral is not a contract", () => {
  const body = without("Contracts between parts", "Nothing here is deferred to anyone yet.");
  assertEquals(locations(body), ["Contracts between parts"]);
});

Deno.test("a deferred entry counts as a decision, an open item does not", () => {
  const deferred = without("Skeleton slice", "Deferred to delivery step 1: decided with the API.");
  assertEquals(validateBlueprint(deferred).gaps, []);
  const open = without("Skeleton slice", "⚠️ ABERTO: which slice?");
  assertEquals(locations(open), ["Skeleton slice"]);
});

Deno.test("openItems counts open items outside deferred entries (status draft vs approved)", () => {
  const body = GOOD.replace(
    "## Risks\n",
    "## Risks\n\n- ⚠️ ABERTO: latency target.\n- Deferred to implementation: ⚠️ ABERTO retry policy.\n",
  );
  assertEquals(validateBlueprint(body).openItems, 1);
});

Deno.test("openItems ignores markers in code fences and HTML comments", () => {
  const body = GOOD.replace(
    "## Risks\n",
    "## Risks\n\n```text\n⚠️ ABERTO: example\n```\n<!-- ⚠️ ABERTO: note -->\n",
  );
  assertEquals(validateBlueprint(body).openItems, 0);
});

Deno.test("a prefix-matching heading does not shadow the expected section", () => {
  const body = GOOD.replace(
    "## Parts and boundaries\n",
    "## Parts list\n\n## Parts and boundaries\n",
  );
  assertEquals(locations(body), []);
});

Deno.test("a gap never throws, and the gate lowers the score by the missing criteria", () => {
  const result = validateBlueprint("# Blueprint: empty\n");
  assertEquals(result.gaps.length, 5);
  assertEquals(result.score, 0);
  assertEquals(result.gate, "INCOMPLETE");
  for (const gap of result.gaps) {
    assert(gap.location && gap.problem && gap.impact && gap.suggestedAction);
  }
});

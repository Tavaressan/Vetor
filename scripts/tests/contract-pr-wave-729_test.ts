// #729: contract PR wave (O_0), edge eligibility, CI-failure fallback and the ContextPacket
// contract field (RF-02, RF-03, RF-04, RNF-01 of docs/specs/module-interface-contract.md).

import { assert, assertEquals } from "@std/assert";
import {
  contractDiffViolations,
  type ContractEdge,
  contractForIssue,
  parseContractEntries,
  planContractWave,
} from "../lib/orchestrator/interface-contract.ts";
import { buildContextPacket } from "../lib/orchestrator/context-packet.ts";

function spec(status: string): string {
  return `---
status: ${status}
---
# Tema

## Interface Contract

| symbol | signature | module | producer (#N) | consumers (#M, ...) |
| --- | --- | --- | --- | --- |
| reportService.list | list(filter: Filter): Report[] | scripts | #20 | #21 |
`;
}

function edge(status: string, over: Partial<ContractEdge> = {}): ContractEdge {
  return {
    from: 20,
    to: 21,
    native: false,
    spec: { slug: "reports", markdown: spec(status) },
    symbols: ["reportService.list"],
    ...over,
  };
}

Deno.test("#729 eligibility: approved Spec with the symbol and producer relaxes the edge", () => {
  const plan = planContractWave({ enabled: true, headless: false, edges: [edge("approved")] });
  assertEquals(plan.decisions[0].parallel, true);
  assertEquals(plan.decisions[0].note, "#20 → #21 by contract (spec:reports)");
});

Deno.test("#729 eligibility: key off behaves like #717 (nothing relaxed, no O_0)", () => {
  const plan = planContractWave({ enabled: false, headless: false, edges: [edge("approved")] });
  assertEquals(plan.decisions[0].parallel, false);
  assertEquals(plan.o0, []);
});

Deno.test("#729 eligibility: non-approved Spec never relaxes", () => {
  for (const status of ["draft", "review", "implemented"]) {
    const plan = planContractWave({ enabled: true, headless: false, edges: [edge(status)] });
    assertEquals(plan.decisions[0].parallel, false, status);
  }
});

Deno.test("#729 eligibility: native blocked_by without a Spec stays serial", () => {
  const plan = planContractWave({
    enabled: true,
    headless: false,
    edges: [edge("approved", { native: true, spec: undefined })],
  });
  assertEquals(plan.decisions[0].parallel, false);
});

Deno.test("#729 eligibility: symbol missing or with another producer stays serial", () => {
  const missing = planContractWave({
    enabled: true,
    headless: false,
    edges: [edge("approved", { symbols: ["other"] })],
  });
  assertEquals(missing.decisions[0].parallel, false);
  const wrongProducer = planContractWave({
    enabled: true,
    headless: false,
    edges: [edge("approved", { from: 99 })],
  });
  assertEquals(wrongProducer.decisions[0].parallel, false);
});

Deno.test("#729 O_0: eligible unmerged contract produces one contract PR wave", () => {
  const plan = planContractWave({ enabled: true, headless: false, edges: [edge("approved")] });
  assertEquals(plan.o0.length, 1);
  assertEquals(plan.o0[0].specSlug, "reports");
  assertEquals(plan.o0[0].modules, ["scripts"]);
  assertEquals(plan.o0[0].entries.map((e) => e.symbol), ["reportService.list"]);
  assertEquals(plan.o0[0].confirmMerge, true);
});

Deno.test("#729 O_0: already merged contract needs no wave", () => {
  const plan = planContractWave({
    enabled: true,
    headless: false,
    edges: [edge("approved")],
    mergedSpecs: ["reports"],
  });
  assertEquals(plan.o0, []);
  assertEquals(plan.decisions[0].parallel, true);
});

Deno.test("#729 headless: eligible only when the contract PR is already merged", () => {
  const notMerged = planContractWave({ enabled: true, headless: true, edges: [edge("approved")] });
  assertEquals(notMerged.decisions[0].parallel, false);
  assertEquals(notMerged.o0, []);
  const merged = planContractWave({
    enabled: true,
    headless: true,
    edges: [edge("approved")],
    mergedSpecs: ["reports"],
  });
  assertEquals(merged.decisions[0].parallel, true);
});

Deno.test("#729 CI failure: edge falls back to serial and the note records why", () => {
  const plan = planContractWave({
    enabled: true,
    headless: false,
    edges: [edge("approved")],
    failedSpecs: ["reports"],
  });
  assertEquals(plan.decisions[0].parallel, false);
  assert(plan.decisions[0].note.includes("contract PR failed CI"));
  assertEquals(plan.o0, []);
});

Deno.test("#729 contract PR diff outside the declared modules is rejected", () => {
  assertEquals(contractDiffViolations(["scripts/a.ts", "docs/x.md"], ["scripts"]), ["docs/x.md"]);
  assertEquals(contractDiffViolations(["scripts/a.ts"], ["scripts"]), []);
});

Deno.test("#729 parseContractEntries skips malformed rows", () => {
  const md = spec("approved") + "| bad |  | scripts | #20 | #21 |\n";
  assertEquals(parseContractEntries(md).length, 1);
});

const MODULE_TEST_MAP = `## Comandos por módulo

| Módulo | Comando headless |
|---|---|
| \`root\` | \`deno task test\` |

## Detecção de módulo por arquivos alterados

| Prefixo do path | Módulo |
|---|---|
| \`./\` | root |
`;

Deno.test("#729 ContextPacket: producer and consumer get their contract entries", () => {
  const entries = parseContractEntries(spec("approved"));
  const producer = contractForIssue(entries, 20)!;
  assertEquals(producer.role, "producer");
  assert(producer.instruction.includes("BLOCKED_WAITING"));
  const consumer = contractForIssue(entries, 21)!;
  assertEquals(consumer.role, "consumer");
  assert(consumer.instruction.includes("test against the interface"));
  assertEquals(contractForIssue(entries, 5), undefined);

  const packet = buildContextPacket({
    issue: { number: 20, title: "t", body: "" },
    slug: "s",
    worktree: { branch: "b", baseBranch: "master" },
    moduleTestMap: MODULE_TEST_MAP,
    contract: producer,
  });
  assertEquals(packet.context.contract, producer);
});

Deno.test("#729 ContextPacket: no contract field when none is given", () => {
  const packet = buildContextPacket({
    issue: { number: 1, title: "t", body: "" },
    slug: "s",
    worktree: { branch: "b", baseBranch: "master" },
    moduleTestMap: MODULE_TEST_MAP,
  });
  assertEquals("contract" in packet.context, false);
});

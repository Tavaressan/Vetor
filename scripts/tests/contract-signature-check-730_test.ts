// #730: contract signature check at merge and contract shortcut metrics (RF-05, RNF-02 of
// docs/specs/module-interface-contract.md).

import { assertEquals } from "@std/assert";
import type { ContractEntry } from "../lib/orchestrator/interface-contract.ts";
import {
  checkContractSignatures,
  contractMetrics,
  renderContractMetrics,
} from "../lib/orchestrator/contract-check.ts";

const entry: ContractEntry = {
  symbol: "listReports",
  signature: "export function listReports(filter: Filter): Report[]",
  module: "scripts",
  producer: 20,
  consumers: [21],
};

const impl = `export function listReports(filter: Filter): Report[] {
  return [];
}
`;

Deno.test("unchanged signature passes, whitespace and body aside", async () => {
  const result = await checkContractSignatures({
    entries: [entry],
    files: { "scripts/reports.ts": impl.replace("(filter", "( filter") },
  });
  assertEquals(result.status, "pass");
  assertEquals(result.findings, []);
});

Deno.test("changed signature fails and names the symbol", async () => {
  const result = await checkContractSignatures({
    entries: [entry],
    files: {
      "scripts/reports.ts":
        "export function listReports(filter: Filter, page: number): Report[] { return []; }\n",
    },
  });
  assertEquals(result.status, "fail");
  assertEquals(result.findings.map((f) => [f.kind, f.symbol]), [[
    "signature_changed",
    "listReports",
  ]]);
});

Deno.test("missing symbol fails when the module has checkable files", async () => {
  const result = await checkContractSignatures({
    entries: [entry],
    files: { "scripts/other.ts": "export const x = 1;\n" },
  });
  assertEquals(result.findings.map((f) => f.kind), ["symbol_missing"]);
});

Deno.test("producer that left its own stub fails; another issue's stub does not", async () => {
  const stub = (n: number) =>
    `${impl}export function other(): void { throw new Error("VETOR-PLACEHOLDER(#${n})"); }\n`;
  const own = await checkContractSignatures({
    entries: [entry],
    files: { "scripts/reports.ts": stub(20) },
    producerIssue: 20,
  });
  assertEquals(own.status, "fail");
  assertEquals(own.findings.map((f) => [f.kind, f.path]), [["stub_left", "scripts/reports.ts"]]);
  const foreign = await checkContractSignatures({
    entries: [entry],
    files: { "scripts/reports.ts": stub(99) },
    producerIssue: 20,
  });
  assertEquals(foreign.status, "pass");
});

Deno.test("plain JavaScript and shell modules are reported not checkable, never pass", async () => {
  const js = await checkContractSignatures({
    entries: [{ ...entry, module: "cli" }],
    files: { "cli/reports.js": "exports.listReports = function () {};\n" },
  });
  assertEquals(js.status, "not_checkable");
  assertEquals(js.findings.map((f) => f.kind), ["not_checkable"]);
  const sh = await checkContractSignatures({
    entries: [{ ...entry, module: "scripts/sh" }],
    files: { "scripts/sh/run.sh": "list_reports() { :; }\n" },
  });
  assertEquals(sh.status, "not_checkable");
});

Deno.test("dotted symbols are not checkable by the extractor", async () => {
  const result = await checkContractSignatures({
    entries: [{ ...entry, symbol: "reportService.list" }],
    files: { "scripts/reports.ts": impl },
  });
  assertEquals(result.status, "not_checkable");
});

Deno.test("metrics: waves saved and workers blocked on a signature change", () => {
  const metrics = contractMetrics({
    specSlug: "reports",
    serialWaves: 3,
    actualWaves: 2,
    issues: [20, 21],
    blocked: [
      { issue: 21, blockedOn: "Need to change the signature of listReports" },
      { issue: 20, blockedOn: "permission for npm" },
      { issue: 55, blockedOn: "signature change" },
    ],
  });
  assertEquals(metrics, { specSlug: "reports", wavesSaved: 1, blockedOnSignature: 1 });
  assertEquals(
    renderContractMetrics([metrics]),
    "- spec:reports: waves saved 1, workers blocked asking for a signature change 1",
  );
});

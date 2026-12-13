// #717: seção opcional `## Interface Contract` — entrada sem signature ou sem producer é gap de
// Completeness; Spec sem a seção continua com o mesmo resultado de antes.

import { assert, assertEquals } from "@std/assert";
import { parseSpec } from "../lib/spec-parser.ts";
import { checkCompleteness } from "../lib/spec-quality-checkers.ts";

const HEADER = "| symbol | signature | module | producer (#N) | consumers (#M, ...) |\n" +
  "| --- | --- | --- | --- | --- |\n";

function spec(contract?: string): string {
  const base = `# Tema

## Summary

Resumo.

## Functional Requirements

### RF-01 - Algo

**Priority:** Must

**Description:** Algo.

**Acceptance Criteria:**

- [ ] Funciona.
`;
  return contract === undefined ? base : `${base}\n## Interface Contract\n\n${contract}\n`;
}

function contractGaps(text: string) {
  return checkCompleteness(parseSpec(text)).gaps.filter((g) =>
    g.location.startsWith("Interface Contract")
  );
}

Deno.test("#717: contrato válido não gera gap", () => {
  const text = spec(HEADER + "| parseX | (s: string) => X | scripts | #10 | #11, #12 |");
  assertEquals(contractGaps(text), []);
});

Deno.test("#717: entrada sem signature é gap", () => {
  const gaps = contractGaps(spec(HEADER + "| parseX |  | scripts | #10 | #11 |"));
  assertEquals(gaps.length, 1);
  assert(gaps[0].problem.includes("signature"));
  assert(gaps[0].location.includes("parseX"));
});

Deno.test("#717: entrada sem producer é gap", () => {
  const gaps = contractGaps(spec(HEADER + "| parseX | () => X | scripts | — | #11 |"));
  assertEquals(gaps.length, 1);
  assert(gaps[0].problem.includes("producer"));
});

Deno.test("#717: Spec sem a seção tem o mesmo resultado que antes", () => {
  const without = checkCompleteness(parseSpec(spec()));
  assertEquals(contractGaps(spec()), []);
  const valid = checkCompleteness(
    parseSpec(spec(HEADER + "| parseX | () => X | scripts | #10 | #11 |")),
  );
  // Seção válida não pode piorar a fração.
  assert(valid.fraction >= without.fraction);
});

Deno.test("#717: linha em branco do template é ignorada", () => {
  assertEquals(contractGaps(spec(HEADER + "| | | | | |")), []);
});

Deno.test("#746: pipe escapado na signature não desloca colunas nem gera falso gap", () => {
  const text = spec(HEADER + "| parseX | (s: 'a' \\| 'b') => X | scripts | #10 | #11 |");
  assertEquals(contractGaps(text), []);
});

Deno.test("#746: pipe escapado com producer ausente reporta só o producer", () => {
  const gaps = contractGaps(spec(HEADER + "| parseX | (s: 'a' \\| 'b') => X | scripts | | #11 |"));
  assertEquals(gaps.length, 1);
  assert(gaps[0].problem.includes("producer"));
});

Deno.test("#746: producer (#N) literal do template continua sendo gap", () => {
  const gaps = contractGaps(spec(HEADER + "| parseX | () => X | scripts | producer (#N) | #11 |"));
  assertEquals(gaps.length, 1);
  assert(gaps[0].problem.includes("producer"));
});

Deno.test("#746: linha parcialmente preenchida reporta só a coluna que falta", () => {
  const gaps = contractGaps(spec(HEADER + "| parseX | () => X | scripts | #10 |  |"));
  assertEquals(gaps, []);
  const onlySignature = contractGaps(spec(HEADER + "| parseX |  | scripts | #10 |  |"));
  assertEquals(onlySignature.length, 1);
  assert(onlySignature[0].problem.includes("signature"));
});

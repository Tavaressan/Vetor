// #705: o heurístico de omissão escondida do Clarity não pode tratar a palavra portuguesa
// "todo"/"toda" como marcador TODO. TODO/TBD continuam case-sensitive; "a definir"/"A definir"
// continuam marcando lacuna.

import { assertEquals } from "@std/assert";
import { parseSpec } from "../lib/spec-parser.ts";
import { checkClarity } from "../lib/spec-quality-checkers.ts";

function specWithDescription(description: string): string {
  return `# Tema

## Context

Contexto.

## Goals

Goal.

## Non-Goals

Non-goal.

## Functional Requirements

### RF-01 - Notificações

**Priority:** Must

**Description:**

${description}

**Acceptance Criteria:**

- [ ] Notificação enviada ao usuário.

## Edge Cases

Nenhum edge case relevante identificado para este tema.

## Open Questions

Nenhuma questão em aberto.
`;
}

function hasClarityGapOnRf01(description: string): boolean {
  const result = checkClarity(parseSpec(specWithDescription(description)));
  return result.gaps.some((g) => g.location === "RF-01");
}

Deno.test('checkClarity (#705): "todo"/"toda" como palavra comum não gera lacuna', () => {
  assertEquals(hasClarityGapOnRf01("O usuário recebe todo o histórico de notificações."), false);
  assertEquals(hasClarityGapOnRf01("Toda notificação é registrada no log."), false);
});

Deno.test('checkClarity (#705): "TODO" sem ⚠️ ABERTO continua gerando lacuna', () => {
  assertEquals(hasClarityGapOnRf01("Formato do envio: TODO definir."), true);
});

Deno.test('checkClarity (#705): "TBD" sem ⚠️ ABERTO continua gerando lacuna', () => {
  assertEquals(hasClarityGapOnRf01("Canal de envio: TBD."), true);
});

Deno.test('checkClarity (#705): "a definir" e "A definir" sem ⚠️ ABERTO continuam gerando lacuna', () => {
  assertEquals(hasClarityGapOnRf01("Canal de envio a definir pelo time."), true);
  assertEquals(hasClarityGapOnRf01("A definir o canal de envio."), true);
});

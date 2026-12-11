// Prompt audit for the overhead spike (#695 Part B): counts the markers that "unhobbling" advice
// treats as over-constraint in prompt text. A measurement, not a verdict: boundary rules are meant
// to stay, so the numbers only say where to look. Pure functions, no I/O.

export interface AuditResult {
  /** Emphasis words (EN/PT) used to force attention. */
  emphasis: number;
  /** Numbered or ordered step lines ("1.", "2)") that prescribe a procedure. */
  prescriptiveSteps: number;
  /** Visible budget phrases such as "N/5" or "iterations budget". */
  visibleBudget: number;
  lines: number;
}

const EMPHASIS =
  /\b(IMPORTANTE|NUNCA|SEMPRE|OBRIGATÓRIO|OBRIGATORIAMENTE|CRÍTICO|PROIBIDO|IMPORTANT|NEVER|ALWAYS|MUST|CRITICAL|MANDATORY|FORBIDDEN)\b/g;
const STEP = /^\s*\d+[.)]\s+\S/;
const BUDGET =
  /\b\d+\s*\/\s*\d+\b.*\b(iter|itera|turn|turno)|\b(iter\w*|turn\w*|turno\w*)\b.*\b\d+\s*\/\s*\d+\b|orçamento agressivo|aggressive budget/i;

function stripCode(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

export function auditText(text: string): AuditResult {
  const prose = stripCode(text);
  const lines = prose.split("\n");
  return {
    emphasis: (prose.match(EMPHASIS) ?? []).length,
    prescriptiveSteps: lines.filter((l) => STEP.test(l)).length,
    visibleBudget: lines.filter((l) => BUDGET.test(l)).length,
    lines: lines.length,
  };
}

export interface AuditRow extends AuditResult {
  file: string;
}

export function auditAll(files: { file: string; text: string }[]): AuditRow[] {
  return files.map((f) => ({ file: f.file, ...auditText(f.text) }))
    .sort((a, b) => b.emphasis - a.emphasis || b.prescriptiveSteps - a.prescriptiveSteps);
}

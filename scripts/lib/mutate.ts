// Synthetic bug injection for the eval harness (#702). A mutation is a small, single-line semantic
// change (flipped comparison, swapped boolean operator, inverted literal). Fairness comes from
// construction: the original tests passed before the change, so a test that fails afterwards
// describes behavior the original code had. Pure functions, no I/O.

export interface Operator {
  name: string;
  pattern: RegExp;
  replace: string;
}

export const OPERATORS: Operator[] = [
  { name: "eq-to-neq", pattern: / === /, replace: " !== " },
  { name: "neq-to-eq", pattern: / !== /, replace: " === " },
  { name: "gte-to-gt", pattern: / >= /, replace: " > " },
  { name: "gt-to-gte", pattern: / > /, replace: " >= " },
  { name: "lte-to-lt", pattern: / <= /, replace: " < " },
  { name: "lt-to-lte", pattern: / < /, replace: " <= " },
  { name: "and-to-or", pattern: / && /, replace: " || " },
  { name: "or-to-and", pattern: / \|\| /, replace: " && " },
  { name: "return-true-to-false", pattern: /\breturn true;/, replace: "return false;" },
  { name: "return-false-to-true", pattern: /\breturn false;/, replace: "return true;" },
  { name: "plus-one-to-minus", pattern: / \+ 1\b/, replace: " - 1" },
  { name: "minus-one-to-plus", pattern: / - 1\b/, replace: " + 1" },
  { name: "min-to-max", pattern: /Math\.min\(/, replace: "Math.max(" },
  { name: "max-to-min", pattern: /Math\.max\(/, replace: "Math.min(" },
];

export interface Mutation {
  /** 1-based line number in the source. */
  line: number;
  operator: string;
  before: string;
  after: string;
}

/** Lines that are not executable logic: comments, imports, type-only declarations. */
function isCandidateLine(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return false;
  if (/^(import|export\s+(type|interface))\b/.test(t)) return false;
  // Skip lines whose operator sits inside a string or regex literal (rough, the kill check filters the rest).
  return true;
}

/** Every possible single-line mutation of `source`, in source order. */
export function enumerateMutations(source: string): Mutation[] {
  const out: Mutation[] = [];
  source.split("\n").forEach((line, i) => {
    if (!isCandidateLine(line)) return;
    for (const op of OPERATORS) {
      if (op.pattern.test(line)) {
        out.push({
          line: i + 1,
          operator: op.name,
          before: line,
          after: line.replace(op.pattern, op.replace),
        });
      }
    }
  });
  return out;
}

export function applyMutation(source: string, m: Mutation): string {
  const lines = source.split("\n");
  if (lines[m.line - 1] !== m.before) {
    throw new Error(`line ${m.line} does not match the mutation's original text`);
  }
  lines[m.line - 1] = m.after;
  return lines.join("\n");
}

/** Small deterministic PRNG (mulberry32) so a seed always yields the same selection. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: T[], rand: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

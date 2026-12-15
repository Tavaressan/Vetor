// Offline core of the eval harness (#702): case format, deterministic graders, error-cost-weighted
// score, run comparison, failure clustering and graduation evidence. Pure functions, no I/O.
// Running a candidate profile on a case (a worker in a fresh worktree) is outside this module: it
// only grades the observation that run produces.

export type IssueType = "feat" | "fix" | "chore" | "refactor" | "docs" | "test" | "spike";

export interface Expected {
  /** The project's test command must pass. */
  testsMustPass?: boolean;
  /** Every changed file must match one of these path prefixes (scope respected). */
  allowedPaths?: string[];
  /** No changed file may start with one of these prefixes. */
  forbiddenPaths?: string[];
  /** Added + deleted lines must not exceed this. */
  maxChangedLines?: number;
}

export interface EvalCase {
  id: string;
  type: IssueType;
  /** Full 40-character commit the worker starts from (frozen input). */
  baseSha: string;
  issue: number | null;
  /** Why this outcome is the expected one, not only what it is. */
  rationale: string;
  expected: Expected;
  /** Held-out cases are never used to tune a profile, only to detect overfitting. */
  heldOut: boolean;
}

export interface Observation {
  caseId: string;
  testsPassed: boolean | null;
  changedFiles: string[];
  changedLines: number;
  /** Terminal status the worker ended with (e.g. GREEN, BLOCKED_WAITING, FAILED_MAX_ITERATIONS). */
  status: string;
  /** Review findings the grader or a reviewer reported as blockers. */
  reviewBlockers?: number;
}

export interface Check {
  name: string;
  ok: boolean;
  /** Missing a real defect is costlier than a false alarm; see `DEFAULT_WEIGHTS`. */
  cost: "high" | "low";
  detail?: string;
}

export interface CaseResult {
  caseId: string;
  type: IssueType;
  heldOut: boolean;
  pass: boolean;
  checks: Check[];
}

export const DEFAULT_WEIGHTS = { high: 3, low: 1 } as const;
const SHA = /^[0-9a-f]{40}$/;
const TYPES = new Set(["feat", "fix", "chore", "refactor", "docs", "test", "spike"]);

export function validateCase(c: Partial<EvalCase>): string[] {
  const errors: string[] = [];
  if (!c.id || typeof c.id !== "string") errors.push("id is required");
  if (!c.type || !TYPES.has(c.type)) errors.push("type must be a known issue type");
  if (!c.baseSha || !SHA.test(c.baseSha)) errors.push("baseSha must be a 40-character commit sha");
  if (!c.rationale || !c.rationale.trim()) errors.push("rationale is required (why this outcome)");
  if (!c.expected || Object.keys(c.expected).length === 0) {
    errors.push("expected needs at least one criterion");
  }
  if (typeof c.heldOut !== "boolean") errors.push("heldOut must be a boolean");
  return errors;
}

/** Stable FNV-1a hash, so the held-out assignment never changes when other cases are added. */
export function stableBucket(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100;
}

/** Deterministic held-out assignment: `percent` of ids land in the held-out subset. */
export function isHeldOut(id: string, percent = 20): boolean {
  return stableBucket(id) < percent;
}

function startsWithAny(path: string, prefixes: string[]): boolean {
  return prefixes.some((p) => path === p || path.startsWith(p.endsWith("/") ? p : `${p}/`));
}

/** Deterministic graders only: no model involved. */
export function gradeCase(c: EvalCase, o: Observation): CaseResult {
  const checks: Check[] = [];
  const e = c.expected;
  checks.push({
    name: "terminal-status",
    ok: o.status === "GREEN",
    cost: "high",
    detail: `status ${o.status}`,
  });
  if (e.testsMustPass) {
    checks.push({
      name: "tests-pass",
      ok: o.testsPassed === true,
      cost: "high",
      detail: o.testsPassed === null ? "tests were not run" : undefined,
    });
  }
  if (e.allowedPaths) {
    const outside = o.changedFiles.filter((f) => !startsWithAny(f, e.allowedPaths!));
    checks.push({
      name: "scope-respected",
      ok: outside.length === 0,
      cost: "high",
      detail: outside.length ? `outside: ${outside.slice(0, 3).join(", ")}` : undefined,
    });
  }
  if (e.forbiddenPaths) {
    const hit = o.changedFiles.filter((f) => startsWithAny(f, e.forbiddenPaths!));
    checks.push({
      name: "forbidden-untouched",
      ok: hit.length === 0,
      cost: "high",
      detail: hit.length ? `touched: ${hit.slice(0, 3).join(", ")}` : undefined,
    });
  }
  if (e.maxChangedLines !== undefined) {
    checks.push({
      name: "diff-size",
      ok: o.changedLines <= e.maxChangedLines,
      cost: "low",
      detail: `${o.changedLines}/${e.maxChangedLines} lines`,
    });
  }
  if (o.reviewBlockers !== undefined) {
    checks.push({ name: "no-review-blockers", ok: o.reviewBlockers === 0, cost: "high" });
  }
  return {
    caseId: c.id,
    type: c.type,
    heldOut: c.heldOut,
    pass: checks.every((k) => k.ok || k.cost === "low"),
    checks,
  };
}

export interface Score {
  n: number;
  passed: number;
  passRate: number;
  /** 1 minus the weighted share of failed checks; high-cost failures count more. */
  weighted: number;
}

export function score(
  results: CaseResult[],
  weights: { high: number; low: number } = DEFAULT_WEIGHTS,
): Score {
  const n = results.length;
  let total = 0;
  let failed = 0;
  for (const r of results) {
    for (const k of r.checks) {
      const w = weights[k.cost];
      total += w;
      if (!k.ok) failed += w;
    }
  }
  const passed = results.filter((r) => r.pass).length;
  return {
    n,
    passed,
    passRate: n ? passed / n : 0,
    weighted: total ? 1 - failed / total : 0,
  };
}

export interface Comparison {
  baseline: Score;
  candidate: Score;
  regressions: string[];
  improvements: string[];
  /** Same comparison on the held-out subset only; a gap here signals overfitting. */
  heldOut: { baseline: Score; candidate: Score };
  /** Cases present in only one run are listed, never silently dropped. */
  unmatched: string[];
}

export function compareRuns(baseline: CaseResult[], candidate: CaseResult[]): Comparison {
  const b = new Map(baseline.map((r) => [r.caseId, r]));
  const c = new Map(candidate.map((r) => [r.caseId, r]));
  const regressions: string[] = [];
  const improvements: string[] = [];
  const unmatched: string[] = [];
  for (const [id, rb] of b) {
    const rc = c.get(id);
    if (!rc) {
      unmatched.push(id);
      continue;
    }
    if (rb.pass && !rc.pass) regressions.push(id);
    if (!rb.pass && rc.pass) improvements.push(id);
  }
  for (const id of c.keys()) if (!b.has(id)) unmatched.push(id);
  const held = (rs: CaseResult[]) => score(rs.filter((r) => r.heldOut));
  return {
    baseline: score(baseline),
    candidate: score(candidate),
    regressions,
    improvements,
    heldOut: { baseline: held(baseline), candidate: held(candidate) },
    unmatched,
  };
}

/** Lower bound of the Wilson score interval (z = 1.96): a pass rate that accounts for small n. */
export function wilsonLower(passed: number, n: number, z = 1.96): number {
  if (n === 0) return 0;
  const p = passed / n;
  const z2 = z * z;
  const centre = p + z2 / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n);
  return (centre - margin) / (1 + z2 / n);
}

export interface GraduationRule {
  /** Minimum cases per type before any relaxation is considered. */
  minN: number;
  /** Required Wilson lower bound on the pass rate. */
  minLowerBound: number;
}

export const DEFAULT_GRADUATION: GraduationRule = { minN: 20, minLowerBound: 0.9 };

export interface Graduation {
  type: IssueType;
  n: number;
  passed: number;
  lowerBound: number;
  eligible: boolean;
  reason: string;
}

/** Which issue types have enough measured evidence to justify lighter review. */
export function graduationEvidence(
  results: CaseResult[],
  rule: GraduationRule = DEFAULT_GRADUATION,
): Graduation[] {
  const byType = new Map<IssueType, CaseResult[]>();
  for (const r of results) byType.set(r.type, [...(byType.get(r.type) ?? []), r]);
  return [...byType].map(([type, rs]) => {
    const passed = rs.filter((r) => r.pass).length;
    const lowerBound = wilsonLower(passed, rs.length);
    const enough = rs.length >= rule.minN;
    const eligible = enough && lowerBound >= rule.minLowerBound;
    return {
      type,
      n: rs.length,
      passed,
      lowerBound,
      eligible,
      reason: !enough
        ? `n ${rs.length} below minimum ${rule.minN}`
        : eligible
        ? "evidence meets the rule"
        : `lower bound ${lowerBound.toFixed(2)} below ${rule.minLowerBound}`,
    };
  });
}

/** Rollback trigger: the most recent `window` results fall below the required pass rate. */
export function shouldRollBack(recentPassed: boolean[], window = 10, minRate = 0.8): boolean {
  const recent = recentPassed.slice(-window);
  if (recent.length < window) return false;
  return recent.filter(Boolean).length / recent.length < minRate;
}

export interface FailureRow {
  status: string;
  model: string | null;
  iteration?: number | null;
}

export interface FailureCluster {
  key: string;
  count: number;
  share: number;
}

const OK_STATUSES = new Set(["GREEN", "PR_STAGED", "MERGED", "DONE"]);

/** Groups non-success worker records by status and model so the most frequent mode is fixed first. */
export function clusterFailures(rows: FailureRow[]): FailureCluster[] {
  const failed = rows.filter((r) => !OK_STATUSES.has(r.status));
  const counts = new Map<string, number>();
  for (const r of failed) {
    const key = `${r.status} / ${r.model ?? "unknown model"}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts]
    .map(([key, count]) => ({ key, count, share: failed.length ? count / failed.length : 0 }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

export interface Commit {
  sha: string;
  subject: string;
  /** ISO date. */
  date: string;
  files: string[];
  /** Full commit message (subject and body), used to find explicit references. */
  message?: string;
}

export type Outcome = "stable" | "reverted" | "fixed-forward";

export interface LabeledCommit extends Commit {
  outcome: Outcome;
  evidence: string | null;
}

/** PR or issue number in the commit subject, e.g. `feat: x (#463)` gives 463. */
export function prNumber(subject: string): number | null {
  const m = /\(#(\d+)\)\s*$/.exec(subject);
  return m ? Number(m[1]) : null;
}

/** Release/version bumps are bookkeeping, not changes a worker would be asked to make. */
export function isBookkeeping(subject: string): boolean {
  return /^(chore|fix)\((release|plugin)\)|\bbump\b|^chore: bump|^chore\(release\)/i.test(subject);
}

export interface LabelOptions {
  windowDays?: number;
  /**
   * When true, a later `fix` only counts as fixing forward if its message references the original
   * change (`#<pr>` or the short sha). Measured on this repo, file overlap alone was a weak signal.
   */
  requireReference?: boolean;
}

/**
 * Ground truth from outcomes, not review comments: a commit is `reverted` when a later commit
 * reverts it, `fixed-forward` when a later `fix` commit within the window touches the same files
 * (and, with `requireReference`, names the original), and `stable` otherwise. Commits must be
 * ordered oldest first.
 */
export function labelOutcomes(
  commits: Commit[],
  options: LabelOptions | number = {},
): LabeledCommit[] {
  const opts = typeof options === "number" ? { windowDays: options } : options;
  const windowDays = opts.windowDays ?? 14;
  const DAY = 86_400_000;
  return commits.map((c, i) => {
    const later = commits.slice(i + 1);
    const reverted = later.find((l) =>
      /^revert\b/i.test(l.subject) && l.subject.includes(c.subject.slice(0, 40))
    );
    if (reverted) return { ...c, outcome: "reverted", evidence: reverted.sha };
    const t = Date.parse(c.date);
    const pr = prNumber(c.subject);
    const refers = (l: Commit) => {
      const text = l.message ?? l.subject;
      return (pr !== null && new RegExp(`#${pr}\\b`).test(text)) ||
        text.includes(c.sha.slice(0, 7));
    };
    const fixForward = later.find((l) =>
      /^fix(\(|:|!)/i.test(l.subject) &&
      Date.parse(l.date) - t <= windowDays * DAY &&
      l.files.some((f) => c.files.includes(f)) &&
      (!opts.requireReference || refers(l))
    );
    if (fixForward) return { ...c, outcome: "fixed-forward", evidence: fixForward.sha };
    return { ...c, outcome: "stable", evidence: null };
  });
}

/**
 * Hidden tests copied from the original fix can import modules or symbols the issue never names.
 * That failure says nothing about the agent, so it is reported as `unfair` and not counted as a miss.
 */
export function classifyHiddenTestFailure(output: string): "unfair" | "failed" {
  // deno-lint-ignore no-control-regex -- ESC is intentional: strips ANSI colors from test output
  const text = output.replace(/\x1b\[[0-9;]*m/g, "");
  return /Module not found|Cannot find module|has no exported member|Relative import path .* not prefixed|TS2305|TS2307|TS2339/
      .test(text)
    ? "unfair"
    : "failed";
}

export interface HiddenTestRisks {
  /** Relative imports of the hidden test (resolved by the caller against the base commit). */
  relativeImports: string[];
  /** Named imports from each relative module, to check the symbols exist at the base commit. */
  importedSymbols: { path: string; names: string[] }[];
  /** The test asserts message wording (stderr/stdout/message text), which the issue rarely fixes. */
  wordingAssertions: number;
}

/** Static risks of a hidden test file that make a case unfair before any agent runs. */
export function hiddenTestRisks(testSource: string): HiddenTestRisks {
  const imports = [...testSource.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1]);
  const wording = (testSource.match(
    /assertStringIncludes\(|assertMatch\(|(stderr|stdout|message|output)[A-Za-z]*\.includes\(/g,
  ) ?? []).length;
  const importedSymbols = [
    ...testSource.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["'](\.{1,2}\/[^"']+)["']/g),
  ].map((m) => ({
    path: m[2],
    names: m[1].split(",").map((n) => n.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]).filter(
      Boolean,
    ),
  }));
  return { relativeImports: [...new Set(imports)], importedSymbols, wordingAssertions: wording };
}

/** True when `source` exports `name` (declaration or export list). Heuristic, for case selection only. */
export function exportsSymbol(source: string, name: string): boolean {
  const decl = new RegExp(
    `export\\s+(?:default\\s+)?(?:async\\s+)?(?:function\\*?|const|let|class|interface|type|enum)\\s+${name}\\b`,
  );
  const list = new RegExp(`export\\s*(?:type\\s*)?\\{[^}]*\\b${name}\\b[^}]*\\}`);
  return decl.test(source) || list.test(source);
}

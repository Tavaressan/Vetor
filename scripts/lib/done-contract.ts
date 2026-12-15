/**
 * Done contract (RF-01 to RF-04 of docs/specs/verifiable-done-contract.md, issue #787).
 *
 * An issue body may declare:
 *
 *   ## Done contract
 *   Goal: checkout p95 under 2 s on a low-end Android profile
 *   Must not change: src/payments/** ; payments API responses
 *   Evidence: before/after p95 timings ; screen recording of checkout
 *   Allowed judge changes: (none)
 *   Budget: 300 turns, 24 h
 *
 * Lists are separated by `;`. A `Must not change` item is a protected path when it is wrapped in
 * backticks or prefixed with `path:` (spaces allowed), when it has no spaces and has a `/`, a glob
 * character or a file extension, or when the repository knows it as a file or directory (`git
 * ls-files`, plus the changed files); anything else is a protected behavior.
 * The section ends at the next `#` or `##` heading; `###`-or-deeper headings and blank lines inside
 * it are skipped.
 * Gates (deterministic, RNF-02):
 * - RF-03: a GREEN status file needs an `Evidence:` block with one `- <item>: <value or path>` line
 *   per requested evidence item and per protected behavior; a value that is the word `missing`
 *   (e.g. `missing (<reason>)`) fails.
 * - RF-04: the diff must not touch a protected path.
 * Issues without the section are not affected (RNF-03).
 */

import { run } from "./project.ts";

/** Upper bound for each `gh issue view` call (review of #787). */
export const GH_TIMEOUT_MS = 10_000;

/** Untrusted issue text echoed in notes and errors: no controls or backticks, about 120 chars. */
export function sanitizeUntrusted(text: string, max = 120): string {
  // deno-lint-ignore no-control-regex
  const clean = text.replace(/[\u0000-\u001f\u007f`]/g, "").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

export interface DoneContract {
  goal: string;
  /** Protected paths (globs) and behaviors, verbatim. */
  mustNotChange: string[];
  evidence: string[];
  allowedJudgeChanges: string[];
  budget?: string;
}

export type DoneContractParse =
  | { contract: DoneContract; error?: undefined }
  | { contract?: undefined; error: string };

const SECTION_HEADING = /^##[ \t]+Done contract[ \t]*$/i;
const NEXT_HEADING = /^#{1,2}[ \t]/;
const SUBHEADING = /^#{3,}[ \t]/;
const FIELD_LINE = /^(Goal|Must not change|Evidence|Allowed judge changes|Budget):[ \t]*(.*)$/i;
const EMPTY_ITEM = /^\(?(none|n\/a|-)\)?$/i;

function splitItems(value: string): string[] {
  return value.split(";").map((item) => item.trim()).filter((item) =>
    item !== "" && !EMPTY_ITEM.test(item)
  );
}

/** Parses the `## Done contract` section; undefined when the body has none. Never guesses fields. */
export function parseDoneContract(body: string): DoneContractParse | undefined {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((line) => SECTION_HEADING.test(line.trim()));
  if (start === -1) return undefined;

  const fields = new Map<string, string>();
  for (const raw of lines.slice(start + 1)) {
    if (NEXT_HEADING.test(raw)) break;
    if (SUBHEADING.test(raw)) continue;
    const line = raw.trim().replace(/^[-*][ \t]+/, "");
    if (line === "") continue;
    const match = line.match(FIELD_LINE);
    if (!match) {
      return { error: `unrecognized line in Done contract: "${sanitizeUntrusted(line)}"` };
    }
    const key = match[1].toLowerCase();
    if (fields.has(key)) return { error: `duplicate "${match[1]}" in Done contract` };
    fields.set(key, match[2].trim());
  }

  const goal = fields.get("goal") ?? "";
  if (goal === "") return { error: "Done contract has no Goal" };
  const budget = fields.get("budget");
  return {
    contract: {
      goal,
      mustNotChange: splitItems(fields.get("must not change") ?? ""),
      evidence: splitItems(fields.get("evidence") ?? ""),
      allowedJudgeChanges: (fields.get("allowed judge changes") ?? "").split(/[;,]/)
        .map((item) => item.trim()).filter((item) => item !== "" && !EMPTY_ITEM.test(item)),
      ...(budget !== undefined && budget !== "" && { budget }),
    },
  };
}

const NUMBER = /\d/;
const COMPARISON =
  /[<>≤≥=]|\b(under|below|above|over|within|less than|more than|fewer than|at least|at most|no more than|no longer|never|zero)\b/i;
const OBSERVABLE =
  /\b(pass(es)?|fail(s)?|exits?|returns?|shows?|displays?|renders?|prints?|logs?|responds?|succeeds?|rejects?|accepts?|contains?|appears?|visible|green)\b/i;

/** RF-02: a plan note when the goal has no number, comparison or observable state. */
export function goalFlag(goal: string): string | undefined {
  if (NUMBER.test(goal) || COMPARISON.test(goal) || OBSERVABLE.test(goal)) return undefined;
  return `done contract goal not measurable ("${sanitizeUntrusted(goal)}"); suggested rewrite: ` +
    `"Goal: <metric> under <target> (e.g. checkout p95 under 2 s)" or ` +
    `"Goal: <command> exits 0 and <observable result>"`;
}

const EXPLICIT_PATH = /^(?:`(.+)`|path:[ \t]*(.+))$/i;

/** The path or glob of a `Must not change` item, without the backticks or `path:` prefix. */
export function protectedPathPattern(item: string): string {
  const match = item.match(EXPLICIT_PATH);
  return (match ? match[1] ?? match[2] : item).trim().replace(/^\.\//, "");
}

/**
 * True when a `Must not change` item is a path or glob rather than a behavior. `knownFiles` are the
 * repository's files: a bare name (`Makefile`, `src`) is a path when it is one of them or a
 * directory of one of them.
 */
export function isProtectedPath(item: string, knownFiles: string[] = []): boolean {
  if (EXPLICIT_PATH.test(item)) return true;
  if (/\s/.test(item)) return false;
  if (/[/*?]/.test(item) || /\.[A-Za-z0-9]+$/.test(item)) return true;
  const path = protectedPathPattern(item);
  return knownFiles.some((file) => file === path || file.startsWith(`${path}/`));
}

export function protectedBehaviors(contract: DoneContract, knownFiles: string[] = []): string[] {
  return contract.mustNotChange.filter((item) => !isProtectedPath(item, knownFiles));
}

function globToRegExp(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*" && pattern[i + 1] === "*") {
      const slash = pattern[i + 2] === "/";
      source += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

function matchesProtectedPath(file: string, pattern: string): boolean {
  if (/[*?]/.test(pattern)) return globToRegExp(pattern).test(file);
  const dir = pattern.replace(/\/+$/, "");
  return file === dir || file.startsWith(`${dir}/`);
}

/** RF-04: changed files that match a protected path, in file order (first matching pattern). */
export function protectedPathViolations(
  contracts: DoneContract[],
  files: string[],
  knownFiles: string[] = [],
): { file: string; pattern: string }[] {
  const patterns = contracts.flatMap((contract) =>
    contract.mustNotChange.filter((item) => isProtectedPath(item, knownFiles))
      .map(protectedPathPattern)
  );
  const violations: { file: string; pattern: string }[] = [];
  for (const file of files) {
    const pattern = patterns.find((candidate) => matchesProtectedPath(file, candidate));
    if (pattern !== undefined) violations.push({ file, pattern });
  }
  return violations;
}

/** Lines of the status file `Evidence:` block (without `- `); undefined when there is none. */
export function parseEvidenceBlock(statusText: string): string[] | undefined {
  const lines = statusText.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((line) => /^Evidence:[ \t]*$/.test(line));
  if (start === -1) return undefined;
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("- ")) break;
    items.push(line.slice(2).trim());
  }
  return items;
}

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * RF-03/RF-04: what the `Evidence:` block lacks for these contracts (empty = gate passes).
 * `knownFiles` classifies bare `Must not change` names as in `isProtectedPath`.
 */
export function evidenceGaps(
  contracts: DoneContract[],
  statusText: string,
  knownFiles: string[] = [],
): string[] {
  const required = [
    ...new Set(contracts.flatMap((c) => [...c.evidence, ...protectedBehaviors(c, knownFiles)])),
  ];
  if (required.length === 0) return [];

  const block = parseEvidenceBlock(statusText);
  if (block === undefined || block.length === 0) {
    const requested = required.map((item) => sanitizeUntrusted(item)).join("; ");
    return [`no Evidence: block in the status file (requested: ${requested})`];
  }
  const gaps: string[] = [];
  for (const item of required) {
    const label = `${normalize(item)}:`;
    const line = block.find((entry) => normalize(entry).startsWith(label));
    if (line === undefined) {
      gaps.push(`no Evidence: line for "${sanitizeUntrusted(item)}"`);
      continue;
    }
    // The value starts after the item label, which may itself contain ":".
    const value = normalize(line).slice(label.length).trim();
    if (value === "" || /^missing\b/.test(value)) {
      gaps.push(
        `evidence "${sanitizeUntrusted(item)}" is listed as missing: ` +
          (sanitizeUntrusted(value) || "(empty)"),
      );
    }
  }
  return gaps;
}

/** Issues of a worker: the branch number (`<type>/<N>-<slug>`) and every `(Issue #N)` in the status. */
export function issueNumbersFor(branch: string, statusText: string): number[] {
  const numbers = new Set<number>();
  const fromBranch = branch.match(/^[^/]+\/(\d+)-/);
  if (fromBranch) numbers.add(Number(fromBranch[1]));
  for (const match of statusText.matchAll(/\(Issue #(\d+)\)/g)) numbers.add(Number(match[1]));
  return [...numbers];
}

/**
 * Body of an issue through `gh issue view`, or undefined when the call fails or exceeds
 * `timeoutMs` (the process is killed).
 */
export async function fetchIssueBody(
  issue: number,
  cwd: string,
  timeoutMs = GH_TIMEOUT_MS,
): Promise<string | undefined> {
  try {
    const out = await new Deno.Command("gh", {
      args: ["issue", "view", String(issue), "--json", "body", "-q", ".body"],
      cwd,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      signal: AbortSignal.timeout(timeoutMs),
    }).output();
    return out.success ? new TextDecoder().decode(out.stdout) : undefined;
  } catch {
    return undefined;
  }
}

export interface LoadedDoneContracts {
  contracts: DoneContract[];
  /** Issues whose section exists but cannot be parsed, with the (sanitized) reason. */
  malformed: { issue: number; error: string }[];
  /** Issues whose body could not be read (gh failed or timed out). */
  lookupFailed: number[];
}

/**
 * Done contracts of the given issues, read in parallel through `gh issue view`. Callers decide:
 * `contract-gate` (prepare) fails closed on `malformed` and `lookupFailed`; `verify-status` and
 * the plan flags only warn. An issue without the section is in none of the lists (RNF-03).
 */
export async function loadDoneContracts(
  issues: number[],
  cwd: string,
): Promise<LoadedDoneContracts> {
  const bodies = await Promise.all(issues.map((issue) => fetchIssueBody(issue, cwd)));
  const loaded: LoadedDoneContracts = { contracts: [], malformed: [], lookupFailed: [] };
  issues.forEach((issue, i) => {
    const body = bodies[i];
    if (body === undefined) {
      loaded.lookupFailed.push(issue);
      return;
    }
    const parsed = parseDoneContract(body);
    if (parsed?.contract) loaded.contracts.push(parsed.contract);
    else if (parsed?.error) loaded.malformed.push({ issue, error: parsed.error });
  });
  return loaded;
}

/** Repository files for path classification (`git ls-files -z`); empty when git fails. */
export async function gitKnownFiles(cwd: string): Promise<string[]> {
  const result = await run("git", ["ls-files", "-z"], cwd);
  return result.code === 0 ? result.stdout.split("\0").filter(Boolean) : [];
}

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
 * Lists are separated by `;`. A `Must not change` item without spaces that has a `/`, a glob
 * character or a file extension is a protected path; anything else is a protected behavior.
 * Gates (deterministic, RNF-02):
 * - RF-03: a GREEN status file needs an `Evidence:` block with one `- <item>: <value or path>` line
 *   per requested evidence item and per protected behavior; a value starting with `missing` fails.
 * - RF-04: the diff must not touch a protected path.
 * Issues without the section are not affected (RNF-03).
 */

import { run } from "./project.ts";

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
    const line = raw.trim().replace(/^[-*][ \t]+/, "");
    if (line === "") continue;
    const match = line.match(FIELD_LINE);
    if (!match) return { error: `unrecognized line in Done contract: "${line}"` };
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
  return `done contract goal not measurable ("${goal}"); suggested rewrite: ` +
    `"Goal: <metric> under <target> (e.g. checkout p95 under 2 s)" or ` +
    `"Goal: <command> exits 0 and <observable result>"`;
}

/** True when a `Must not change` item is a path or glob rather than a behavior. */
export function isProtectedPath(item: string): boolean {
  return !/\s/.test(item) && (/[/*?]/.test(item) || /\.[A-Za-z0-9]+$/.test(item));
}

export function protectedBehaviors(contract: DoneContract): string[] {
  return contract.mustNotChange.filter((item) => !isProtectedPath(item));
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
  const clean = pattern.replace(/^\.\//, "");
  if (/[*?]/.test(clean)) return globToRegExp(clean).test(file);
  const dir = clean.replace(/\/+$/, "");
  return file === dir || file.startsWith(`${dir}/`);
}

/** RF-04: changed files that match a protected path, in file order (first matching pattern). */
export function protectedPathViolations(
  contracts: DoneContract[],
  files: string[],
): { file: string; pattern: string }[] {
  const patterns = contracts.flatMap((contract) => contract.mustNotChange.filter(isProtectedPath));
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

/** RF-03/RF-04: what the `Evidence:` block lacks for these contracts (empty = gate passes). */
export function evidenceGaps(contracts: DoneContract[], statusText: string): string[] {
  const required = [
    ...new Set(contracts.flatMap((c) => [...c.evidence, ...protectedBehaviors(c)])),
  ];
  if (required.length === 0) return [];

  const block = parseEvidenceBlock(statusText);
  if (block === undefined || block.length === 0) {
    return [`no Evidence: block in the status file (requested: ${required.join("; ")})`];
  }
  const gaps: string[] = [];
  for (const item of required) {
    const label = `${normalize(item)}:`;
    const line = block.find((entry) => normalize(entry).startsWith(label));
    if (line === undefined) {
      gaps.push(`no Evidence: line for "${item}"`);
      continue;
    }
    // The value starts after the item label, which may itself contain ":".
    const value = normalize(line).slice(label.length).trim();
    if (value === "" || value.startsWith("missing")) {
      gaps.push(`evidence "${item}" is listed as missing: ${value || "(empty)"}`);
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
 * Done contracts of the given issues, read through `gh issue view`. A failed lookup or a malformed
 * section becomes a note and the issue counts as having no contract (RNF-03; the error handling of
 * the spec says to dispatch without an unparseable contract).
 */
export async function loadDoneContracts(
  issues: number[],
  cwd: string,
): Promise<{ contracts: DoneContract[]; notes: string[] }> {
  const contracts: DoneContract[] = [];
  const notes: string[] = [];
  for (const issue of issues) {
    const result = await run(
      "gh",
      ["issue", "view", String(issue), "--json", "body", "-q", ".body"],
      cwd,
    );
    if (result.code !== 0) {
      notes.push(`note: gh issue view #${issue} failed; its done contract was not checked`);
      continue;
    }
    const parsed = parseDoneContract(result.stdout);
    if (parsed?.contract) contracts.push(parsed.contract);
    else if (parsed?.error) notes.push(`note: #${issue}: ${parsed.error}; contract ignored`);
  }
  return { contracts, notes };
}

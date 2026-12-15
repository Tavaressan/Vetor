/**
 * Detects changes to pre-existing tests or assertions ("judge changes", RF-05 of
 * docs/specs/verifiable-done-contract.md).
 *
 * A judge change is, against the base branch:
 * - a removed or modified line inside a test file in the unified diff (`-` lines inside a hunk);
 * - a binary change to a test file;
 * - a deleted test file (`D` in `git diff --name-status -M`), even when it is empty or binary;
 * - a renamed test file (`R` whose old path is a test file), even when the content is unchanged.
 * A file counts as a test file when its old path or its new path matches `TEST_FILE_PATTERNS`.
 * A hunk that only adds lines is not a judge change, so adding new tests or new assertions
 * never triggers the gate.
 *
 * Approval sources (exact repo-relative paths only, no wildcard):
 * - Prior approval: the issue body (human-authored) declares
 *     Allowed judge changes: <path>[, <path> ...]
 *   `prepare` reads that line through `gh issue view` and passes it as `--approved`.
 * - Decision Inbox: `decision-inbox.ts resolve --approve-judge-changes <paths>` (a human,
 *   non-optimistic resolution) writes
 *     Judge changes approved: <path>[, <path> ...] (decision <id>)
 *   into the worker status file. Only that exact form is accepted from the status file;
 *   `Allowed judge changes:` in the status file is ignored.
 * Because workers and `prepare` rewrite the status file, the Decision Inbox also appends each
 * approval line to a sidecar next to it (`<status>.judge-approvals`), which nothing rewrites.
 * `judge-scan` reads both; approvals accumulate across decisions.
 * The PR body lists the approved judge changes when the gate passes because of an approval.
 *
 * Threat model: this guards against a worker accidentally weakening the check that judges it.
 * It is not a defense against a hostile worker, which can edit files it is told not to touch,
 * including its own status file.
 */

export interface JudgeChange {
  /** Repo-relative path of the changed test file (old path when the old path is a test). */
  file: string;
  /** The removed/modified source line (without the leading `-`), or a file-level note. */
  line: string;
}

const TEST_FILE_PATTERNS: RegExp[] = [
  /(^|\/)__tests__\//,
  /(^|\/)__snapshots__\//,
  /(^|\/)tests?\//,
  /(^|\/)spec\//,
  /(^|\/)e2e\//,
  /(^|\/)[^/]*_test\.[^/]+$/,
  /(^|\/)[^/]*_spec\.[^/]+$/,
  /(^|\/)[^/]*\.test\.[^/]+$/,
  /(^|\/)[^/]*\.spec\.[^/]+$/,
  /(^|\/)[^/]*Tests?\.[^/]+$/,
  /(^|\/)test_[^/]+\.[^/]+$/,
  /(^|\/)test-[^/]+\.sh$/,
  /(^|\/)[^/]+\.bats$/,
  /(^|\/)conftest\.py$/,
];

/** Status-file approval line written by `decision-inbox.ts resolve --approve-judge-changes`. */
const STATUS_APPROVAL_LINE = /^Judge changes approved: (.+) \(decision (\S+)\)$/;

const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
const BINARY_LINE = /^Binary files (a\/.+|\/dev\/null) and (b\/.+|\/dev\/null) differ$/;

/** Returns true when `path` looks like a test file by common naming conventions. */
export function isTestFile(path: string): boolean {
  const normalized = path.replaceAll("\\", "/");
  return TEST_FILE_PATTERNS.some((pattern) => pattern.test(normalized));
}

function normalizeDiffPath(raw: string): string | null {
  const value = raw.trim();
  if (!value || value === "/dev/null") return null;
  return value.replace(/^[ab]\//, "").replaceAll("\\", "/");
}

/** Old path when it is a test file, otherwise the new path when that one is; else null. */
function judgedPath(oldFile: string | null, newFile: string | null): string | null {
  if (oldFile !== null && isTestFile(oldFile)) return oldFile;
  if (newFile !== null && isTestFile(newFile)) return newFile;
  return null;
}

/**
 * Extracts judge changes from a unified diff: `-` lines inside hunks of test files and
 * binary changes to test files. File headers (`---`/`+++`) are only accepted outside a hunk;
 * the hunk extent comes from the `@@ -a,b +c,d @@` counts.
 */
export function extractJudgeChanges(diffText: string): JudgeChange[] {
  const changes: JudgeChange[] = [];
  let oldFile: string | null = null;
  let newFile: string | null = null;
  let oldLeft = 0;
  let newLeft = 0;

  for (const rawLine of diffText.replace(/\r\n/g, "\n").split("\n")) {
    // Hunk content starts with " ", "-", "+" or "\"; anything else ends a hunk whose counts lied.
    if (rawLine !== "" && !/^[ +\-\\]/.test(rawLine)) {
      oldLeft = 0;
      newLeft = 0;
    }
    if (oldLeft > 0 || newLeft > 0) {
      // "\ No newline at end of file" does not count against the hunk.
      if (rawLine.startsWith("\\")) continue;
      if (rawLine.startsWith("-")) {
        oldLeft--;
        const file = judgedPath(oldFile, newFile);
        if (file !== null) changes.push({ file, line: rawLine.slice(1) });
      } else if (rawLine.startsWith("+")) {
        newLeft--;
      } else {
        oldLeft--;
        newLeft--;
      }
      continue;
    }

    if (rawLine.startsWith("diff --git ")) {
      oldFile = null;
      newFile = null;
    } else if (rawLine.startsWith("--- ")) {
      oldFile = normalizeDiffPath(rawLine.slice(4));
    } else if (rawLine.startsWith("+++ ")) {
      newFile = normalizeDiffPath(rawLine.slice(4));
    } else {
      const hunk = rawLine.match(HUNK_HEADER);
      if (hunk) {
        oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
        newLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
        continue;
      }
      const binary = rawLine.match(BINARY_LINE);
      if (binary) {
        const file = judgedPath(normalizeDiffPath(binary[1]), normalizeDiffPath(binary[2]));
        if (file !== null) changes.push({ file, line: "(binary test file changed)" });
      }
    }
  }

  return changes;
}

/**
 * Extracts file-level judge changes from `git diff --name-status -M <base>`: every deleted
 * test file and every rename whose old path is a test file.
 */
export function extractFileLevelJudgeChanges(nameStatus: string): JudgeChange[] {
  const changes: JudgeChange[] = [];
  for (const line of nameStatus.replace(/\r\n/g, "\n").split("\n")) {
    const [status, oldPath, newPath] = line.split("\t");
    if (!status || !oldPath) continue;
    const file = oldPath.replaceAll("\\", "/");
    if (status === "D" && isTestFile(file)) {
      changes.push({ file, line: "(test file deleted)" });
    } else if (status.startsWith("R") && isTestFile(file)) {
      changes.push({ file, line: `(test file renamed to ${newPath ?? "?"})` });
    }
  }
  return changes;
}

/** Parses a comma-separated list of approved paths into normalized tokens. */
export function parseApprovedJudgeChanges(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim().replaceAll("\\", "/"))
    .filter((entry) => entry.length > 0 && entry !== "(none)");
}

/** Returns true when `change.file` equals one of the approved repo-relative paths. */
export function isJudgeChangeApproved(change: JudgeChange, approved: string[]): boolean {
  const file = change.file.replaceAll("\\", "/");
  return approved.includes(file);
}

/** Filters out judge changes that are covered by approval tokens. */
export function unapprovedJudgeChanges(
  changes: JudgeChange[],
  approved: string[],
): JudgeChange[] {
  return changes.filter((change) => !isJudgeChangeApproved(change, approved));
}

/** The status-file line that records a Decision Inbox judge-change approval. */
export function formatJudgeApprovalLine(paths: string, decisionId: string): string {
  return `Judge changes approved: ${parseApprovedJudgeChanges(paths).join(", ")} ` +
    `(decision ${decisionId})`;
}

/** Sidecar that keeps approvals across status-file rewrites: `<status>.md` -> `<status>.judge-approvals`. */
export function judgeApprovalsPath(statusFile: string): string {
  return `${statusFile.replace(/\.md$/, "")}.judge-approvals`;
}

/** Appends an approval line to the sidecar, keeping the earlier approvals. */
export function appendJudgeApproval(statusFile: string, line: string): void {
  const path = judgeApprovalsPath(statusFile);
  let existing = "";
  try {
    existing = Deno.readTextFileSync(path);
  } catch {
    // No sidecar yet.
  }
  Deno.writeTextFileSync(
    path,
    `${existing}${existing && !existing.endsWith("\n") ? "\n" : ""}${line}\n`,
  );
}

/** Returns the Decision Inbox approval line from a status file, if any. */
export function judgeApprovalLineFromStatus(content: string): string | undefined {
  return content.replace(/\r\n/g, "\n").split("\n").find((line) => STATUS_APPROVAL_LINE.test(line));
}

/**
 * Reads judge-change approvals from a status file. Only lines in the form written by the
 * Decision Inbox are accepted: `Judge changes approved: <paths> (decision <id>)`.
 */
export function approvedJudgeChangesFromStatus(content: string): string[] {
  const approved: string[] = [];
  for (const line of content.replace(/\r\n/g, "\n").split("\n")) {
    const match = line.match(STATUS_APPROVAL_LINE);
    if (match) approved.push(...parseApprovedJudgeChanges(match[1]));
  }
  return approved;
}

function fail(message: string): never {
  console.error(message);
  Deno.exit(2);
}

async function readTextSource(path: string): Promise<string> {
  if (path === "-") {
    return new TextDecoder().decode(await new Response(Deno.stdin.readable).arrayBuffer());
  }
  return await Deno.readTextFile(path);
}

/**
 * CLI usage:
 *   deno run -A scripts/lib/judge-changes.ts --diff-file <path|->
 *     [--name-status-file <path>] [--status-file <path>] [--approved <csv>]
 *
 * Exit codes: 0 = no unapproved judge changes, 1 = unapproved judge changes found, 2 = usage error.
 */
async function main(): Promise<void> {
  const args = Deno.args;
  const getFlag = (name: string): string | undefined => {
    const index = args.indexOf(name);
    return index === -1 ? undefined : args[index + 1];
  };

  const diffFile = getFlag("--diff-file");
  if (!diffFile) {
    fail(
      "usage: judge-changes.ts --diff-file <path|-> [--name-status-file <path>] " +
        "[--status-file <path>] [--approved <csv>]",
    );
  }

  const changes = extractJudgeChanges(await readTextSource(diffFile));
  const nameStatusFile = getFlag("--name-status-file");
  if (nameStatusFile) {
    changes.push(...extractFileLevelJudgeChanges(await Deno.readTextFile(nameStatusFile)));
  }
  if (changes.length === 0) {
    console.info("NO_JUDGE_CHANGES");
    Deno.exit(0);
  }

  const approved: string[] = [];
  const approvedFlag = getFlag("--approved");
  if (approvedFlag) approved.push(...parseApprovedJudgeChanges(approvedFlag));

  const statusFile = getFlag("--status-file");
  if (statusFile) {
    try {
      approved.push(...approvedJudgeChangesFromStatus(await Deno.readTextFile(statusFile)));
    } catch {
      // Missing/unreadable status file means no approval from status.
    }
    try {
      approved.push(
        ...approvedJudgeChangesFromStatus(await Deno.readTextFile(judgeApprovalsPath(statusFile))),
      );
    } catch {
      // No sidecar means no durable approval.
    }
  }

  const pending = unapprovedJudgeChanges(changes, approved);
  if (pending.length === 0) {
    const files = [...new Set(changes.map((change) => change.file))];
    console.info(`JUDGE_CHANGES_APPROVED: ${files.join(", ")}`);
    Deno.exit(0);
  }

  console.error("FAILED: pre-existing test/assertion changes require human approval (RF-05):");
  for (const change of pending) {
    console.error(`  - ${change.file}: ${change.line}`);
  }
  console.error(
    "Approve through the Decision Inbox (`decision-inbox.ts resolve --id <id> --option <n> " +
      "--approve-judge-changes <path>[,<path>]`) or list the exact paths under " +
      "`Allowed judge changes:` in the issue body, then rerun prepare.",
  );
  Deno.exit(1);
}

if (import.meta.main) {
  await main();
}

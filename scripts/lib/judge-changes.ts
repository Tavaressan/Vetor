/**
 * Detects changes to pre-existing tests or assertions ("judge changes", RF-05 of
 * docs/specs/verifiable-done-contract.md).
 *
 * A judge change is any removed or modified line inside a test file in a unified diff
 * against the base branch. A hunk that only adds lines (no `-` lines) is not a judge
 * change, so adding new tests or new assertions never triggers the gate.
 *
 * Approval format (machine-readable, one line in the worker status file):
 *   Judge changes approved: <path>[, <path> ...]
 * The value is a comma-separated list of repo-relative paths (or basenames) whose judge
 * changes are accepted; `*` approves all detected judge changes. The line is preserved by
 * the Decision Inbox resolve flow (`scripts/lib/decision-inbox.ts`), so a human can
 * record it in the status file and then resolve the decision, or record it as part of the
 * resolution. The PR body lists the approved judge changes when the gate passes because
 * of an approval.
 *
 * Prior approval (RF-05 alternative flow): an issue body may declare
 *   Allowed judge changes: <path>[, <path> ...]
 * in its Done contract. `prepare` reads that line from each issue body (best effort, via
 * `gh issue view`) and passes it as approved entries; the status-file approval line works
 * offline.
 */

export interface JudgeChange {
  /** Repo-relative path from the diff (`b/` prefix stripped). */
  file: string;
  /** The removed/modified source line (without the leading `-`). */
  line: string;
}

const TEST_FILE_PATTERNS: RegExp[] = [
  /(^|\/)__tests__\//,
  /(^|\/)tests?\//,
  /(^|\/)[^/]*_test\.[^/]+$/,
  /(^|\/)[^/]*\.test\.[^/]+$/,
  /(^|\/)[^/]*\.spec\.[^/]+$/,
  /(^|\/)test_[^/]+\.[^/]+$/,
];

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

/**
 * Extracts removed/modified lines inside test files from a unified diff.
 *
 * Only `-` lines (excluding `---` file headers) inside files classified by
 * `isTestFile` are returned. A hunk with only additions produces no entries.
 */
export function extractJudgeChanges(diffText: string): JudgeChange[] {
  const changes: JudgeChange[] = [];
  let currentFile: string | null = null;
  let currentIsTest = false;
  let oldFile: string | null = null;

  for (const rawLine of diffText.replace(/\r\n/g, "\n").split("\n")) {
    if (rawLine.startsWith("diff --git ")) {
      currentFile = null;
      currentIsTest = false;
      oldFile = null;
      continue;
    }
    if (rawLine.startsWith("--- ")) {
      oldFile = normalizeDiffPath(rawLine.slice(4));
      continue;
    }
    if (rawLine.startsWith("+++ ")) {
      const newFile = normalizeDiffPath(rawLine.slice(4));
      // For deletions (+++ /dev/null) use the old path so removed test files are flagged.
      currentFile = newFile ?? oldFile;
      currentIsTest = currentFile !== null && isTestFile(currentFile);
      continue;
    }
    if (
      rawLine.startsWith("index ") || rawLine.startsWith("@@") ||
      rawLine.startsWith("new file ") || rawLine.startsWith("deleted file ") ||
      rawLine.startsWith("similarity ") || rawLine.startsWith("rename ") ||
      rawLine.startsWith("old mode ") || rawLine.startsWith("new mode ")
    ) {
      continue;
    }
    if (!currentIsTest || currentFile === null) continue;
    if (rawLine.startsWith("-")) {
      changes.push({ file: currentFile, line: rawLine.slice(1) });
    }
  }

  return changes;
}

/** Parses the value of a `Judge changes approved:` line into normalized tokens. */
export function parseApprovedJudgeChanges(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && entry !== "(none)");
}

/** Returns true when `change.file` is covered by an approval token. */
export function isJudgeChangeApproved(change: JudgeChange, approved: string[]): boolean {
  if (approved.includes("*")) return true;
  const normalizedFile = change.file.replaceAll("\\", "/");
  const basename = normalizedFile.split("/").at(-1) ?? normalizedFile;
  return approved.some((token) => {
    const normalizedToken = token.replaceAll("\\", "/").trim();
    if (!normalizedToken) return false;
    return normalizedToken === normalizedFile || normalizedToken === basename ||
      normalizedFile.endsWith(`/${normalizedToken}`);
  });
}

/** Filters out judge changes that are covered by approval tokens. */
export function unapprovedJudgeChanges(
  changes: JudgeChange[],
  approved: string[],
): JudgeChange[] {
  return changes.filter((change) => !isJudgeChangeApproved(change, approved));
}

/**
 * Reads judge-change approvals from a status file.
 *
 * Recognized lines (machine-readable):
 *   Judge changes approved: <path>[, <path> ...]
 *   Allowed judge changes: <path>[, <path> ...]
 *
 * `Allowed judge changes` supports prior approval declared in the done contract / issue
 * and mirrored into the status file (RF-05 alternative flow).
 */
export function approvedJudgeChangesFromStatus(content: string): string[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const prefixes = ["Judge changes approved:", "Allowed judge changes:"];
  const approved: string[] = [];
  for (const line of lines) {
    for (const prefix of prefixes) {
      if (line.startsWith(prefix)) {
        approved.push(...parseApprovedJudgeChanges(line.slice(prefix.length)));
      }
    }
  }
  return approved;
}

/** Formats judge changes for human-readable output. */
export function formatJudgeChanges(changes: JudgeChange[]): string {
  return changes
    .map((change) => `${change.file}: ${change.line}`)
    .join("\n");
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
 *     [--status-file <path>] [--approved <csv>]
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
    fail("usage: judge-changes.ts --diff-file <path|-> [--status-file <path>] [--approved <csv>]");
  }

  const diff = await readTextSource(diffFile);
  const changes = extractJudgeChanges(diff);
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
    "Approve by adding `Judge changes approved: <path>[, <path>]` to the worker status file (or resolve via the Decision Inbox), then rerun prepare.",
  );
  Deno.exit(1);
}

if (import.meta.main) {
  await main();
}

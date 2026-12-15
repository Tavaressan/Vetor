// Done contract CLI (issue #787, docs/specs/verifiable-done-contract.md). Wraps
// scripts/lib/done-contract.ts for the coordinator plan and for `vetor-checks.sh contract-gate`.
//
// Usage:
//   deno run -A scripts/done-contract.ts flag --issue <N>
//     RF-02: prints one plan note per problem (non-measurable goal, malformed section) for the
//     "Action" column, or nothing. Never blocks: exit 0 unless the usage is wrong (2).
//   deno run -A scripts/done-contract.ts gate --status-file <path> --issue <N> [--issue <M> ...]
//       [--changed-files-file <path|->]
//     RF-03/RF-04: exit 0 with NO_DONE_CONTRACT or DONE_CONTRACT_OK; exit 1 with FAILED lines
//     naming each protected path the diff touched and each missing evidence item; 2 = usage.

import {
  evidenceGaps,
  goalFlag,
  loadDoneContracts,
  parseDoneContract,
  protectedPathViolations,
} from "./lib/done-contract.ts";
import { run } from "./lib/project.ts";

function usage(): never {
  console.error(
    "usage: done-contract.ts flag --issue <N> | gate --status-file <path> --issue <N>... " +
      "[--changed-files-file <path|->]",
  );
  Deno.exit(2);
}

function flagValues(args: string[], flag: string): string[] {
  return args.flatMap((arg, i) => arg === flag && args[i + 1] !== undefined ? [args[i + 1]] : []);
}

function issueNumbers(args: string[]): number[] {
  const values = flagValues(args, "--issue");
  if (values.length === 0 || values.some((value) => !/^[1-9]\d*$/.test(value))) usage();
  return values.map(Number);
}

async function readSource(path: string): Promise<string> {
  if (path === "-") {
    return new TextDecoder().decode(await new Response(Deno.stdin.readable).arrayBuffer());
  }
  return await Deno.readTextFile(path);
}

async function flag(args: string[]): Promise<void> {
  for (const issue of issueNumbers(args)) {
    const result = await run(
      "gh",
      ["issue", "view", String(issue), "--json", "body", "-q", ".body"],
      Deno.cwd(),
    );
    if (result.code !== 0) {
      console.error(`note: gh issue view #${issue} failed; done contract not checked`);
      continue;
    }
    const parsed = parseDoneContract(result.stdout);
    if (parsed?.error) console.info(`#${issue}: ⚠️ done contract ignored: ${parsed.error}`);
    const note = parsed?.contract && goalFlag(parsed.contract.goal);
    if (note) console.info(`#${issue}: ⚠️ ${note}`);
  }
}

async function gate(args: string[]): Promise<void> {
  const statusFile = flagValues(args, "--status-file")[0] ?? usage();
  const { contracts, notes } = await loadDoneContracts(issueNumbers(args), Deno.cwd());
  for (const note of notes) console.error(note);
  if (contracts.length === 0) {
    console.info("NO_DONE_CONTRACT");
    return;
  }

  const failures: string[] = [];
  const changedFilesFile = flagValues(args, "--changed-files-file")[0];
  if (changedFilesFile !== undefined) {
    const files = (await readSource(changedFilesFile)).split("\n").map((line) => line.trim())
      .filter(Boolean);
    for (const { file, pattern } of protectedPathViolations(contracts, files)) {
      failures.push(`protected path changed: ${file} (Must not change: ${pattern})`);
    }
  }
  const statusText = await Deno.readTextFile(statusFile).catch(() => "");
  failures.push(...evidenceGaps(contracts, statusText));

  if (failures.length === 0) {
    console.info("DONE_CONTRACT_OK");
    return;
  }
  console.error("FAILED: the done contract is not met (RF-03/RF-04):");
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error(
    "Revert changes to protected paths, and record each evidence item and protected behavior as " +
      "`- <item>: <value or path>` under `Evidence:` in the status file.",
  );
  Deno.exit(1);
}

if (import.meta.main) {
  const [mode, ...rest] = Deno.args;
  if (mode === "flag") await flag(rest);
  else if (mode === "gate") await gate(rest);
  else usage();
}

// Worker metrics CLI (#695). Harness-agnostic: any harness can call `record` after a worker ends.
//
//   deno run -A scripts/worker-metrics.ts record --branch <b> [--status <file>] [--transcript <jsonl>]
//       [--harness <name>] [--agent-id <id>] [--agent-type <type>] [--profile <name>] [--outcome <text>]
//   deno run -A scripts/worker-metrics.ts report [--by status|model|issue|agentType|harness|profile]
//       [--file <workers.jsonl>]
//
// `record` appends one line to <repo-root>/.claude/vetor/metrics/workers.jsonl (gitignored).
// Records contain numbers and identifiers only.

import { effectiveStatus, resolveWorktree } from "./lib/status.ts";
import { metricsPath, recordWorker } from "./lib/worker-metrics-store.ts";
import { formatReport, parseRecords, summarize, type WorkerRecord } from "./lib/worker-metrics.ts";

function flag(name: string): string | undefined {
  const i = Deno.args.indexOf(`--${name}`);
  return i >= 0 ? Deno.args[i + 1] : undefined;
}

async function record(): Promise<never> {
  const wt = await resolveWorktree(Deno.cwd());
  if (!wt) {
    console.error("[vetor] worker-metrics record must run inside a git repository.");
    Deno.exit(2);
  }
  const branch = flag("branch") ?? wt.branch;
  const statusFile = flag("status") ?? effectiveStatus(wt.root, branch, wt.toplevel).path;
  let statusText = "";
  const outcome = flag("outcome");
  if (outcome) {
    // Sessions (`vetor session`) have no status file: the caller names the outcome.
    statusText = `Status: ${outcome}\n`;
  } else {
    try {
      statusText = Deno.readTextFileSync(statusFile);
    } catch { /* no status file: record the outcome as empty */ }
  }

  const result = recordWorker({
    root: wt.root,
    branch,
    statusText,
    harness: flag("harness") ?? "unknown",
    agentId: flag("agent-id"),
    agentType: flag("agent-type"),
    profile: flag("profile"),
    transcriptPath: flag("transcript"),
  });
  if (!result) {
    console.error("[vetor] could not write the worker record.");
    Deno.exit(1);
  }
  console.log(JSON.stringify(result));
  Deno.exit(0);
}

const KEYS: Record<string, (r: WorkerRecord) => string> = {
  status: (r) => r.status || "(none)",
  model: (r) => r.model ?? "(unknown)",
  issue: (r) => r.issue === null ? "(none)" : `#${r.issue}`,
  agentType: (r) => r.agentType ?? "(unknown)",
  harness: (r) => r.harness,
  // Records without a profile (workers, or sessions before #722) are not `full` sessions.
  profile: (r) => r.profile ?? "(none)",
};

async function report(): Promise<never> {
  const by = flag("by") ?? "status";
  const keyOf = KEYS[by];
  if (!keyOf) {
    console.error(`[vetor] --by must be one of: ${Object.keys(KEYS).join(", ")}`);
    Deno.exit(2);
  }
  let path = flag("file");
  if (!path) {
    const wt = await resolveWorktree(Deno.cwd());
    if (!wt) {
      console.error("[vetor] run inside a git repository or pass --file.");
      Deno.exit(2);
    }
    path = metricsPath(wt.root);
  }
  let text = "";
  try {
    text = Deno.readTextFileSync(path);
  } catch { /* no file yet */ }
  console.log(formatReport(summarize(parseRecords(text), keyOf), by));
  Deno.exit(0);
}

const cmd = Deno.args[0];
if (cmd === "record") await record();
else if (cmd === "report") await report();
else {
  console.error("usage: worker-metrics.ts record|report [options] (see the file header)");
  Deno.exit(2);
}

// CLI over scripts/lib/worker-policy.ts (#695).
//
//   deno run -A scripts/worker-policy.ts model '<json>'   # {"group":[{"type","modules","visual"}],
//                                                          #  "previous"?:"sonnet"}
//   deno run -A scripts/worker-policy.ts effort            # optional workerEffort passthrough
//   deno run -A scripts/worker-policy.ts cap --width <n> [--headless]
//
// Reads `workerModel`, `opusDispatch` and `maxConcurrentWorkers` from
// <repo-root>/.claude/vetor/config.json when present. Prints one JSON object.

import { resolveWorktree } from "./lib/status.ts";
import {
  chooseWorkerModel,
  escalateModel,
  type IssueSignals,
  recommendWorkerCap,
  resolveWorkerEffort,
} from "./lib/worker-policy.ts";

async function readConfig(): Promise<Record<string, unknown>> {
  const wt = await resolveWorktree(Deno.cwd());
  const root = wt?.root ?? Deno.cwd();
  try {
    return JSON.parse(Deno.readTextFileSync(`${root}/.claude/vetor/config.json`));
  } catch {
    return {};
  }
}

const cmd = Deno.args[0];
const config = await readConfig();

if (cmd === "model") {
  let input: { group?: IssueSignals[]; previous?: string };
  try {
    input = JSON.parse(Deno.args[1] ?? "");
  } catch {
    console.error("[vetor] model needs a JSON argument.");
    Deno.exit(2);
  }
  const policy = {
    workerModel: typeof config.workerModel === "string" ? config.workerModel : undefined,
    opusDispatch: typeof config.opusDispatch === "boolean" ? config.opusDispatch : undefined,
  };
  const result = input.previous
    ? escalateModel(input.previous, policy) ?? { model: null, reason: "no higher tier: eject" }
    : chooseWorkerModel(input.group ?? [], policy);
  console.log(JSON.stringify(result));
} else if (cmd === "cap") {
  const i = Deno.args.indexOf("--width");
  const width = i >= 0 ? Number(Deno.args[i + 1]) : NaN;
  if (!Number.isFinite(width)) {
    console.error("[vetor] cap needs --width <n>.");
    Deno.exit(2);
  }
  console.log(JSON.stringify(recommendWorkerCap({
    waveWidth: width,
    configured: config.maxConcurrentWorkers,
    headless: Deno.args.includes("--headless"),
  })));
} else if (cmd === "effort") {
  console.log(JSON.stringify(resolveWorkerEffort(config)));
} else {
  console.error("usage: worker-policy.ts effort | model '<json>' | cap --width <n> [--headless]");
  Deno.exit(2);
}

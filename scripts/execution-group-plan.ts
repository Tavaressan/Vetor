/**
 * Assisted routing recommendation per dispatch group, for the coordinator's plan (#783;
 * docs/specs/assisted-execution-routing.md RF-01, RF-03, RF-05, RF-06).
 * Recommends only: it starts no worker, sends no prompt and creates no worktree.
 *
 * Usage:
 *   deno run -A scripts/execution-group-plan.ts --groups-json <path>
 *     [--root <path>] [--config <path>] [--module-test-map <path>]
 *     [--overrides "<text>"] [--headless]
 */

import { CapabilityRegistry } from "./lib/capabilities/registry.ts";
import { embeddedProfiles } from "./lib/capabilities/profiles/mod.ts";
import {
  applyOverrides,
  type OverrideRefusal,
  recommendGroups,
  type RoutingGroup,
} from "./lib/execution/group-routing.ts";
import { parseExecutionPolicy } from "./lib/execution/policy.ts";
import { profileTask } from "./lib/execution/task-profiler.ts";
import {
  discoverPassively,
  fetchIssue,
  type IssueMetadata,
  parseIssue,
  readOptionalFile,
} from "./execution-plan.ts";

export const HELP = `Assisted routing per dispatch group — recommends only, never dispatches.

Usage:
  deno run -A scripts/execution-group-plan.ts --groups-json <path> [options]

--groups-json <path>    JSON list: [{ "group": "<slug>", "skipped"?: true,
                        "issues": [<issue number> | { number, title, body, labels }] }].
                        The lead issue comes first; numbers are read with gh issue view.

Options:
  --root <path>           Repository root (default: current directory).
  --config <path>         Config JSON (default: <root>/.claude/vetor/config.json).
  --module-test-map <path>
                          Module map (default: <root>/.claude/vetor/module-test-map.md).
  --overrides "<text>"    Free text with "#<issue> <executor>" pairs from the plan approval.
  --headless              --headless or --goal session: every group stays on the default worker.
  --help, -h              Show this help.

Output: {"routing":"off","mode":...} unless execution.mode is "assisted"; otherwise
{"routing":"assisted","headless":...,"groups":[...],"refusals":[...]}.
An invalid execution block exits 1 with the validation errors.
`;

interface CliOptions {
  groupsJson: string;
  root: string;
  config?: string;
  moduleTestMap?: string;
  overrides?: string;
  headless: boolean;
}

function parseArgs(args: string[]): CliOptions {
  let groupsJson: string | undefined;
  const options: Omit<CliOptions, "groupsJson"> = { root: Deno.cwd(), headless: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--headless") {
      options.headless = true;
      continue;
    }
    const flags = ["--groups-json", "--root", "--config", "--module-test-map", "--overrides"];
    if (!flags.includes(arg)) throw new Error(`unknown option: ${arg}`);
    const value = args[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`missing value for ${arg}`);
    if (arg === "--groups-json") groupsJson = value;
    else if (arg === "--root") options.root = value;
    else if (arg === "--config") options.config = value;
    else if (arg === "--module-test-map") options.moduleTestMap = value;
    else options.overrides = value;
  }
  if (groupsJson === undefined) throw new Error("--groups-json <path> is required");
  if (options.headless && options.overrides !== undefined) {
    throw new Error("--overrides needs an approval; it cannot be combined with --headless");
  }
  return { groupsJson, ...options };
}

interface GroupInput {
  group: string;
  skipped: boolean;
  issues: Array<number | IssueMetadata>;
}

function parseGroups(raw: string, origin: string): GroupInput[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(`${origin} is not valid JSON`);
  }
  if (!Array.isArray(value)) throw new Error(`${origin} must be a JSON list of groups`);
  return value.map((entry, index) => {
    const where = `${origin}[${index}]`;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${where} must be an object`);
    }
    const { group, skipped, issues } = entry as Record<string, unknown>;
    if (typeof group !== "string" || group.length === 0) {
      throw new Error(`${where}.group must be a non-empty string`);
    }
    if (!Array.isArray(issues) || issues.length === 0) {
      throw new Error(`${where}.issues must be a non-empty list`);
    }
    return {
      group,
      skipped: skipped === true,
      issues: issues.map((issue, i) =>
        typeof issue === "number"
          ? issue
          : parseIssue(JSON.stringify(issue), `${where}.issues[${i}]`)
      ),
    };
  });
}

export type GroupPlanOutput =
  | { routing: "off"; mode: string }
  | {
    routing: "assisted";
    headless: boolean;
    groups: ReturnType<typeof applyOverrides>["recommendations"];
    refusals: OverrideRefusal[];
  };

export async function runGroupPlan(args: string[]): Promise<GroupPlanOutput> {
  const options = parseArgs(args);
  const configPath = options.config ?? `${options.root}/.claude/vetor/config.json`;
  const configText = await readOptionalFile(configPath);
  let config: unknown;
  if (configText !== undefined) {
    try {
      config = JSON.parse(configText);
    } catch {
      throw new Error(`${configPath} is not valid JSON`);
    }
  }
  const { policy, errors } = parseExecutionPolicy(config);
  if (errors.length > 0) {
    throw new Error(
      `invalid execution config: ${errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`,
    );
  }
  if (policy.mode !== "assisted") return { routing: "off", mode: policy.mode };

  const mapPath = options.moduleTestMap ?? `${options.root}/.claude/vetor/module-test-map.md`;
  const moduleTestMap = await readOptionalFile(mapPath);
  if (moduleTestMap === undefined) throw new Error(`module map not found: ${mapPath}`);

  // parseExecutionPolicy already rejected a non-object config, so only `delegation` needs a check.
  const delegation = (config as Record<string, unknown>).delegation;
  const preferredRuntime = delegation !== null && typeof delegation === "object"
    ? (delegation as Record<string, unknown>).preferredRuntime
    : undefined;
  if (
    preferredRuntime !== undefined &&
    (typeof preferredRuntime !== "string" || preferredRuntime.length === 0)
  ) {
    throw new Error("delegation.preferredRuntime must be a non-empty string");
  }

  const inputs = parseGroups(await Deno.readTextFile(options.groupsJson), "--groups-json");
  const groups: RoutingGroup[] = [];
  for (const input of inputs) {
    const issues = [];
    for (const issue of input.issues) {
      const meta = typeof issue === "number"
        ? await fetchIssue(String(issue), options.root)
        : issue;
      issues.push(profileTask({
        taskId: String(meta.number),
        title: meta.title,
        body: meta.body,
        labels: meta.labels,
        moduleTestMap,
        defaultDataSensitivity: policy.defaultDataSensitivity,
      }));
    }
    groups.push({ groupId: input.group, issues, skipped: input.skipped });
  }

  const registry = new CapabilityRegistry();
  for (const descriptor of embeddedProfiles) registry.register(descriptor);
  const recommendations = recommendGroups({
    registry,
    observations: discoverPassively(),
    policy,
    ...(typeof preferredRuntime === "string" ? { preferredRuntime } : {}),
    groups,
    headless: options.headless,
  })!;
  const { recommendations: approved, refusals } = applyOverrides({
    registry,
    policy,
    recommendations,
    text: options.overrides ?? "",
  });
  return { routing: "assisted", headless: options.headless, groups: approved, refusals };
}

if (import.meta.main) {
  if (Deno.args.includes("--help") || Deno.args.includes("-h")) {
    await Deno.stdout.write(new TextEncoder().encode(HELP));
  } else {
    try {
      console.log(JSON.stringify(await runGroupPlan(Deno.args), null, 2));
    } catch (error) {
      console.error(
        `execution-group-plan: ${error instanceof Error ? error.message : String(error)}`,
      );
      Deno.exit(1);
    }
  }
}

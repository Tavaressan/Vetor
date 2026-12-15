// Install step 2.h: turn off claude.ai connectors in this project only.
//
//   vetor context --json | deno run -A scripts/connectors-off.ts --assess
//   deno run -A scripts/connectors-off.ts --write
//
// `--assess` reads the `vetor context --json` report from stdin and prints
// `{state, tokens, limit}`. `--write` adds `"disableClaudeAiConnectors": true` to
// `.claude/settings.local.json` (never `settings.json`), keeping every other key.

const KEY = "disableClaudeAiConnectors";

interface ContextReport {
  limit: number;
  sources: { kind: string; removable: number }[];
}

export type KeyState = "present" | "absent" | "invalid";

/** Parses stdin into a report; empty or invalid input (e.g. no `vetor` CLI) gives undefined. */
export function parseReport(text: string): ContextReport | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Decides whether the step applies: connector cost must reach the `contextBudget` limit. */
export function assess(report: unknown, key: KeyState) {
  const r = report as Partial<ContextReport> | undefined;
  if (!r || !Number.isFinite(r.limit) || !Array.isArray(r.sources)) {
    return { tokens: 0, limit: null, state: "not applicable" };
  }
  const tokens = r.sources
    .filter((s) => s?.kind === "connector")
    .reduce((sum, s) => sum + (Number.isFinite(s.removable) ? s.removable : 0), 0);
  const base = { tokens, limit: r.limit };
  if (key === "invalid") return { ...base, state: "invalid" };
  if (key === "present") return { ...base, state: "already configured" };
  if (tokens === 0 || tokens < r.limit!) return { ...base, state: "not applicable" };
  return { ...base, state: "offer" };
}

/** Reads the key state from `settings.local.json` under `root`. */
export async function keyState(root: string): Promise<KeyState> {
  try {
    const parsed = JSON.parse(await Deno.readTextFile(`${root}/.claude/settings.local.json`));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "invalid";
    return KEY in parsed ? "present" : "absent";
  } catch (e) {
    return e instanceof Deno.errors.NotFound ? "absent" : "invalid";
  }
}

/** Adds the key to `settings.local.json`; an existing key (any value) or an unreadable file is left alone. */
export async function disableConnectors(
  root: string,
): Promise<"written" | "already configured" | "invalid"> {
  const state = await keyState(root);
  if (state === "present") return "already configured";
  if (state === "invalid") return "invalid";
  const file = `${root}/.claude/settings.local.json`;
  let current: Record<string, unknown> = {};
  try {
    current = JSON.parse(await Deno.readTextFile(file));
  } catch {
    // Missing file: start from an empty object.
  }
  await Deno.mkdir(`${root}/.claude`, { recursive: true });
  await Deno.writeTextFile(file, JSON.stringify({ ...current, [KEY]: true }, null, 2) + "\n");
  return "written";
}

if (import.meta.main) {
  const root = Deno.cwd();
  if (Deno.args.includes("--write")) {
    console.info(JSON.stringify({ result: await disableConnectors(root) }));
  } else if (Deno.args.includes("--assess")) {
    const report = parseReport(await new Response(Deno.stdin.readable).text());
    console.info(JSON.stringify(assess(report, await keyState(root))));
  } else {
    console.error("usage: connectors-off.ts --assess < report.json | --write");
    Deno.exit(2);
  }
}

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

export type KeyState = "present" | "absent";

/** Decides whether the step applies: connector cost must reach the `contextBudget` limit. */
export function assess(report: ContextReport, key: KeyState) {
  const tokens = report.sources
    .filter((s) => s.kind === "connector")
    .reduce((sum, s) => sum + s.removable, 0);
  const base = { tokens, limit: report.limit };
  if (key === "present") return { ...base, state: "already configured" };
  if (tokens === 0 || tokens < report.limit) return { ...base, state: "not applicable" };
  return { ...base, state: "offer" };
}

/** Reads the key state from `settings.local.json` under `root`. */
export async function keyState(root: string): Promise<KeyState | "invalid"> {
  try {
    const parsed = JSON.parse(await Deno.readTextFile(`${root}/.claude/settings.local.json`));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) && KEY in parsed
      ? "present"
      : "absent";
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
    const report = JSON.parse(await new Response(Deno.stdin.readable).text());
    const key = await keyState(root);
    console.info(JSON.stringify(assess(report, key === "invalid" ? "present" : key)));
  } else {
    console.error("usage: connectors-off.ts --assess < report.json | --write");
    Deno.exit(2);
  }
}

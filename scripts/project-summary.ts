// CLI for the cached project summary of /vetor:blueprint (#725).
//   deno run -A scripts/project-summary.ts check [--file <path>]   -> JSON {fresh, reason, changedPaths}
//   deno run -A scripts/project-summary.ts write [--file <path>]   (body on stdin; stamps HEAD SHA)
//   deno run -A scripts/project-summary.ts runtimes [--doc <path>] -> stdin-confirmed runtimes JSON

import {
  checkSummary,
  parseStdinConfirmedRuntimes,
  parseSummaryHeader,
  stampSummary,
  SUMMARY_MAX_CHARS,
} from "./lib/project-summary.ts";

const DEFAULT_FILE = ".claude/vetor/cache/project-summary.md";

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
}

async function git(...args: string[]): Promise<string> {
  const out = await new Deno.Command("git", { args, stdout: "piped", stderr: "null" }).output();
  if (!out.success) throw new Error(`git ${args.join(" ")} failed`);
  return new TextDecoder().decode(out.stdout).trim();
}

async function readOrNull(path: string): Promise<string | null> {
  try {
    return await Deno.readTextFile(path);
  } catch {
    return null;
  }
}

const [command, ...rest] = Deno.args;
const file = flag(rest, "--file") ?? DEFAULT_FILE;

switch (command) {
  case "check": {
    const summaryText = await readOrNull(file);
    const headSha = await git("rev-parse", "HEAD");
    const header = summaryText ? parseSummaryHeader(summaryText) : null;
    let changedPaths: string[] = [];
    if (header && header.sha !== headSha) {
      try {
        changedPaths = (await git("diff", "--name-only", `${header.sha}..HEAD`)).split("\n")
          .filter(Boolean);
      } catch {
        // Unknown SHA (rebased away): treat as changed.
        changedPaths = ["README.md"];
      }
    }
    let moduleTestMapMtime: string | undefined;
    try {
      const root = await git("rev-parse", "--show-toplevel");
      const st = await Deno.stat(`${root}/.claude/vetor/module-test-map.md`);
      moduleTestMapMtime = st.mtime?.toISOString();
    } catch { /* no map */ }
    const verdict = checkSummary({ summaryText, headSha, changedPaths, moduleTestMapMtime });
    console.log(JSON.stringify(verdict));
    break;
  }
  case "write": {
    const body = new TextDecoder().decode(await new Response(Deno.stdin.readable).arrayBuffer());
    if (body.trim().length === 0) {
      console.error("FAILED: empty summary on stdin; nothing written.");
      Deno.exit(1);
    }
    if (body.length > SUMMARY_MAX_CHARS) {
      console.error(
        `WARNING: summary has ${body.length} chars; the cap is ~${SUMMARY_MAX_CHARS} (~3,000 tokens). Shorten it.`,
      );
    }
    const stamped = stampSummary(body, await git("rev-parse", "HEAD"), new Date().toISOString());
    await Deno.mkdir(file.replace(/\/[^/]+$/, "") || ".", { recursive: true });
    await Deno.writeTextFile(file, stamped);
    console.log(JSON.stringify({ path: file, chars: stamped.length }));
    break;
  }
  case "runtimes": {
    const doc = flag(rest, "--doc") ??
      new URL("../skills/shared/references/delegate-to-runtime.md", import.meta.url).pathname;
    console.log(JSON.stringify(parseStdinConfirmedRuntimes(await Deno.readTextFile(doc))));
    break;
  }
  default:
    console.error("Usage: project-summary.ts <check|write|runtimes> (see header comment)");
    Deno.exit(1);
}

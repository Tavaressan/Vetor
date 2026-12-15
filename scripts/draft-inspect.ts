/**
 * Inspection of an external runtime draft before commit (RF-08 of
 * docs/specs/assisted-execution-routing.md).
 *
 * Usage (run from inside the group's worktree):
 *   deno run -A scripts/draft-inspect.ts snapshot-root <root-dir>
 *   deno run -A scripts/draft-inspect.ts inspect --base <ref> --root <root-dir> --root-before <file>
 *
 * `snapshot-root` prints `git status --porcelain` of the root checkout; save it before the
 * runtime starts. `inspect` rejects the draft when:
 *   - `draft-scan --base <ref>` reports findings;
 *   - the root status differs from the saved snapshot (files written outside the worktree).
 * A changed file outside the formatter scope of `deno.json` whose content differs from the base
 * only in whitespace (a reflow) is reported and restored to the base content.
 *
 * Exit codes: 0 = clean (reflows removed are reported), 1 = draft rejected, 2 = failure or usage.
 */

const USAGE = "usage: draft-inspect.ts snapshot-root <root> | " +
  "inspect --base <ref> --root <root> --root-before <file>";

async function git(args: string[], cwd: string): Promise<string> {
  const out = await new Deno.Command("git", { args, cwd, stdout: "piped", stderr: "piped" })
    .output();
  if (!out.success) {
    throw new Error(`git ${args.join(" ")} failed: ${new TextDecoder().decode(out.stderr)}`);
  }
  return new TextDecoder().decode(out.stdout);
}

const squash = (text: string) => text.replace(/\s+/g, "");

/** Whether `path` is formatted by `deno fmt` according to `fmt.include` (no include = all). */
export function inFormatterScope(path: string, include: string[] | undefined): boolean {
  if (!include || include.length === 0) return true;
  return include.some((entry) => {
    const prefix = entry.replace(/^\.\//, "");
    return prefix.endsWith("/") ? path.startsWith(prefix) : path === prefix;
  });
}

/** Content that differs from the base only in whitespace placement. */
export function isReflowOnly(baseText: string, draftText: string): boolean {
  return baseText !== draftText && squash(baseText) === squash(draftText);
}

async function snapshotRoot(root: string): Promise<string> {
  return await git(["status", "--porcelain", "--untracked-files=all"], root);
}

async function readInclude(): Promise<string[] | undefined> {
  try {
    const cfg = JSON.parse(await Deno.readTextFile("deno.json"));
    return cfg?.fmt?.include;
  } catch {
    return undefined;
  }
}

async function inspect(base: string, root: string, rootBefore: string): Promise<number> {
  const rejects: string[] = [];
  const cwd = Deno.cwd();

  // 1. Reflow-only changes outside the formatter scope
  const include = await readInclude();
  const changed = (await git(["diff", "--name-only", base], cwd)).split("\n").filter(Boolean);
  for (const file of changed) {
    if (inFormatterScope(file, include)) continue;
    let baseText: string;
    let draftText: string;
    try {
      baseText = await git(["show", `${base}:${file}`], cwd);
      draftText = await Deno.readTextFile(file);
    } catch {
      continue; // new, deleted or unreadable file: not a reflow
    }
    if (isReflowOnly(baseText, draftText)) {
      await git(["checkout", base, "--", file], cwd);
      console.info(`REFLOW removed (outside formatter scope): ${file}`);
    }
  }

  // 2. draft-scan findings
  const scanScript = new URL("./draft-scan.ts", import.meta.url).pathname;
  const scan = await new Deno.Command("deno", {
    args: ["run", "-A", scanScript, "--base", base],
    cwd,
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (scan.code === 2) {
    console.error(new TextDecoder().decode(scan.stderr));
    return 2;
  }
  if (scan.code === 1) {
    rejects.push("draft-scan findings:\n" + new TextDecoder().decode(scan.stdout).trimEnd());
  }

  // 3. Files written outside the worktree (root status before vs. after)
  const before = new Set(rootBefore.split("\n").filter(Boolean));
  const outside = (await snapshotRoot(root)).split("\n").filter((l) => l && !before.has(l));
  if (outside.length > 0) {
    rejects.push(
      "files written outside the worktree (root status changed):\n" + outside.join("\n"),
    );
  }

  if (rejects.length > 0) {
    console.error("REJECTED: draft failed inspection");
    console.error(rejects.join("\n"));
    return 1;
  }
  console.info("CLEAN: draft inspection passed");
  return 0;
}

if (import.meta.main) {
  const [cmd, ...rest] = Deno.args;
  try {
    if (cmd === "snapshot-root" && rest[0]) {
      Deno.stdout.writeSync(new TextEncoder().encode(await snapshotRoot(rest[0])));
    } else if (cmd === "inspect") {
      const opt = (name: string) => rest[rest.indexOf(name) + 1];
      const [base, root, beforeFile] = [opt("--base"), opt("--root"), opt("--root-before")];
      if (!base || !root || !beforeFile) {
        console.error(USAGE);
        Deno.exit(2);
      }
      Deno.exit(await inspect(base, root, await Deno.readTextFile(beforeFile)));
    } else {
      console.error(USAGE);
      Deno.exit(2);
    }
  } catch (e) {
    console.error(`draft-inspect failed: ${(e as Error).message}`);
    Deno.exit(2);
  }
}

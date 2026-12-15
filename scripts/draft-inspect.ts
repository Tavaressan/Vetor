/**
 * Inspection of an external runtime draft before commit (RF-08 of
 * docs/specs/assisted-execution-routing.md).
 *
 * Usage (run from inside the group's worktree):
 *   deno run -A scripts/draft-inspect.ts snapshot-root <root-dir>
 *   deno run -A scripts/draft-inspect.ts inspect --base <ref> --root <root-dir> --root-before <file>
 *
 * `snapshot-root` prints a snapshot of the root checkout (porcelain status, a hash of the tracked
 * diff and a hash of every untracked non-ignored file); save it before the runtime starts.
 * `inspect` rejects the draft when `draft-scan --base <ref>` reports findings or when the root
 * snapshot changed (files written outside the worktree; ignored files are not covered). A changed
 * file outside the `deno.json` formatter scope whose token sequence equals the base (a reflow) is
 * backed up and restored to the base, unless the file is whitespace-sensitive.
 *
 * Exit codes: 0 = no rejection (reflows removed are reported), 1 = draft rejected,
 * 2 = inspection failed or usage error (never treat as clean).
 */

import { join } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = "usage: draft-inspect.ts snapshot-root <root> | " +
  "inspect --base <ref> --root <root> --root-before <file>";

async function run(args: string[], cwd: string): Promise<{ code: number; stdout: string }> {
  const out = await new Deno.Command("git", { args, cwd, stdout: "piped", stderr: "piped" })
    .output();
  return { code: out.code, stdout: new TextDecoder().decode(out.stdout) };
}

async function git(args: string[], cwd: string): Promise<string> {
  const out = await new Deno.Command("git", { args, cwd, stdout: "piped", stderr: "piped" })
    .output();
  if (!out.success) {
    throw new Error(`git ${args.join(" ")} failed: ${new TextDecoder().decode(out.stderr)}`);
  }
  return new TextDecoder().decode(out.stdout);
}

const tokens = (text: string) => text.trim().split(/\s+/);

export interface FormatterScope {
  include?: string[];
  exclude: string[];
}

function checkEntry(entry: string, kind: string, top: string): string {
  const norm = entry.replace(/^\.\//, "");
  if (/[*?[\]{}!]/.test(norm)) throw new Error(`unsupported ${kind} entry (glob): ${entry}`);
  if (!norm.endsWith("/")) {
    let isDir = false;
    try {
      isDir = Deno.statSync(join(top, norm)).isDirectory;
    } catch { /* a file or a missing path */ }
    if (isDir) throw new Error(`unsupported ${kind} entry (directory without "/"): ${entry}`);
  }
  return norm;
}

/** Reads the formatter scope from deno.json; throws on anything it cannot interpret. */
export function readScope(top: string): FormatterScope {
  let text: string;
  try {
    text = Deno.readTextFileSync(join(top, "deno.json"));
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return { exclude: [] };
    throw e;
  }
  const cfg = JSON.parse(text);
  const include = cfg?.fmt?.include as string[] | undefined;
  const exclude = [...(cfg?.fmt?.exclude ?? []), ...(cfg?.exclude ?? [])] as string[];
  return {
    include: include?.map((e) => checkEntry(e, "fmt.include", top)),
    exclude: exclude.map((e) => checkEntry(e, "exclude", top)),
  };
}

const under = (path: string, entry: string) =>
  entry.endsWith("/") ? path.startsWith(entry) : path === entry;

/** Whether `deno fmt` formats `path` (no include = the whole repository). */
export function inFormatterScope(path: string, scope: FormatterScope): boolean {
  if (scope.exclude.some((e) => under(path, e))) return false;
  if (!scope.include || scope.include.length === 0) return true;
  return scope.include.some((e) => under(path, e));
}

const SENSITIVE_EXT =
  /\.(ya?ml|py|sh|bash|mk|toml|ini|cfg|ps1|rb|pl|mjs|cjs|jsx?|tsx?|json|html|css)$/i;
const SENSITIVE_NAME = /(^|\/)(makefile|dockerfile|gnumakefile)[^/]*$/i;

function fencedBlocks(text: string): string[] {
  const blocks: string[] = [];
  let cur: string[] | null = null;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      if (cur) {
        blocks.push(cur.join("\n"));
        cur = null;
      } else cur = [];
    } else if (cur) cur.push(line);
  }
  if (cur) blocks.push(cur.join("\n"));
  return blocks;
}

/**
 * Content that differs from the base only in whitespace placement, in a file where whitespace
 * carries no meaning. Word boundaries are kept (token sequences are compared).
 */
export function isReflowOnly(path: string, baseText: string, draftText: string): boolean {
  if (baseText === draftText) return false;
  if (SENSITIVE_EXT.test(path) && !/\.md$/i.test(path)) return false;
  if (SENSITIVE_NAME.test(path)) return false;
  const a = tokens(baseText);
  const b = tokens(draftText);
  if (a.length !== b.length || a.some((t, i) => t !== b[i])) return false;
  for (const text of [baseText, draftText]) {
    if (/^\t/m.test(text) || / {2}$/m.test(text)) return false;
  }
  if (/\.(md|markdown)$/i.test(path)) {
    const x = fencedBlocks(baseText);
    const y = fencedBlocks(draftText);
    if (x.length !== y.length || x.some((blk, i) => blk !== y[i])) return false;
  }
  return true;
}

async function sha256(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** One line per fact: porcelain entries, tracked-diff hash and untracked file hashes. */
async function snapshotRoot(root: string): Promise<string> {
  const lines: string[] = [];
  const status = await git(["status", "--porcelain", "-z", "--untracked-files=all"], root);
  for (const entry of status.split("\0").filter(Boolean)) lines.push(`P ${entry}`);
  const diff = await run(["diff", "HEAD", "--binary"], root);
  lines.push(`H ${diff.code === 0 ? await sha256(diff.stdout) : "none"}`);
  const untracked = await git(["ls-files", "-o", "--exclude-standard", "-z"], root);
  for (const file of untracked.split("\0").filter(Boolean)) {
    let hash = "unreadable";
    try {
      hash = await sha256(await Deno.readFile(join(root, file)));
    } catch { /* keep marker */ }
    lines.push(`U ${file} ${hash}`);
  }
  return lines.join("\n") + "\n";
}

async function inspect(base: string, root: string, rootBefore: string): Promise<number> {
  const top = (await git(["rev-parse", "--show-toplevel"], Deno.cwd())).trim();
  const scope = readScope(top);
  const rejects: string[] = [];

  // 1. Reflow-only changes outside the formatter scope
  const changed = (await git(["diff", "--name-only", "-z", base], top)).split("\0").filter(Boolean);
  const backupDir = join(
    (await git(["rev-parse", "--absolute-git-dir"], top)).trim(),
    "vetor-draft-backup",
    new Date().toISOString().replace(/[:.]/g, "-"),
  );
  for (const file of changed) {
    if (inFormatterScope(file, scope)) continue;
    const abs = join(top, file);
    let baseText: string;
    let draftText: string;
    try {
      if ((await Deno.lstat(abs)).isSymlink) continue;
      const tree = (await git(["ls-tree", base, "--", file], top)).trim();
      if (!tree || tree.startsWith("120000")) continue; // new file or symlink in the base
      baseText = await git(["show", `${base}:${file}`], top);
      draftText = await Deno.readTextFile(abs);
    } catch {
      continue; // deleted or unreadable file: not a reflow
    }
    if (isReflowOnly(file, baseText, draftText)) {
      await Deno.mkdir(join(backupDir, file, ".."), { recursive: true });
      await Deno.writeTextFile(join(backupDir, file), draftText);
      await git(["restore", "--worktree", `--source=${base}`, "--", file], top);
      console.info(
        `REFLOW removed (outside formatter scope): ${file} (draft saved in ${backupDir})`,
      );
    }
  }

  // 2. draft-scan findings: exit 1 with findings is a rejection; any other outcome is a failure
  const scanScript = fileURLToPath(new URL("./draft-scan.ts", import.meta.url));
  const scan = await new Deno.Command("deno", {
    args: ["run", "-A", scanScript, "--base", base],
    cwd: top,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const scanOut = new TextDecoder().decode(scan.stdout).trim();
  if (scan.code === 1 && scanOut) {
    rejects.push("draft-scan findings:\n" + scanOut);
  } else if (scan.code !== 0) {
    console.error(
      `draft-scan failed (exit ${scan.code}): ${new TextDecoder().decode(scan.stderr)}`,
    );
    return 2;
  }

  // 3. Files written outside the worktree (root snapshot before vs. after)
  const before = new Set(rootBefore.split("\n").filter(Boolean));
  const outside = (await snapshotRoot(root)).split("\n").filter((l) => l && !before.has(l));
  if (outside.length > 0) {
    rejects.push("files written outside the worktree (root changed):\n" + outside.join("\n"));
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
  const opt = (name: string) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  try {
    if (cmd === "snapshot-root" && rest[0]) {
      console.info((await snapshotRoot(rest[0])).trimEnd());
    } else if (cmd === "inspect") {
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

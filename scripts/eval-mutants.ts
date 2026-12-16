// Synthetic-mutation cases for the eval harness (#702).
//
//   deno run -A scripts/eval-mutants.ts generate [--modules a,b] [--per-module 3] [--seed 1] [--out file.json]
//   deno run -A scripts/eval-mutants.ts combine --from <file.json> [--size 3] --out <file.json>
//   deno run -A scripts/eval-mutants.ts replay --case <id> --cases <file.json> [--model sonnet] [--max-budget 0.6]
//
// `generate` injects single-line bugs into scripts/lib modules and keeps a mutant only when the
// module's own test file (which passes at the base commit) fails on 1-3 named tests: the defect is
// real and detected, so the expected behavior is the original one and the case is fair by
// construction. `replay` hands the mutated tree (no git history, so the injected change is not
// visible) to a headless agent, then restores the original tests and runs them. It spends tokens
// and never commits or pushes.

import { resolveExecutable } from "./lib/capabilities/path-probe.ts";
import {
  applyMutation,
  enumerateMutations,
  type Mutation,
  seededRandom,
  shuffle,
} from "./lib/mutate.ts";

const flag = (name: string): string | undefined => {
  const i = Deno.args.indexOf(name);
  return i >= 0 ? Deno.args[i + 1] : undefined;
};

const DENO = resolveExecutable("mise") ? ["mise", "exec", "deno", "--", "deno"] : ["deno"];

async function run(cmd: string[], cwd?: string, input?: string, timeoutMs = 120_000) {
  const p = new Deno.Command(cmd[0], {
    args: cmd.slice(1),
    cwd,
    stdin: input ? "piped" : "null",
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(timeoutMs),
  }).spawn();
  if (input) {
    const w = p.stdin.getWriter();
    w.write(new TextEncoder().encode(input));
    w.close();
  }
  try {
    const o = await p.output();
    return {
      ok: o.success,
      code: o.code,
      out: new TextDecoder().decode(o.stdout),
      err: new TextDecoder().decode(o.stderr),
    };
  } catch {
    return { ok: false, code: -1, out: "", err: "timeout" };
  }
}

// deno-lint-ignore no-control-regex -- ESC is intentional: strips ANSI colors from test output
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

/** Names of the failing tests from a `deno test` report; empty when it failed for another reason. */
export function failingTestNames(output: string): string[] {
  const text = strip(output);
  if (/Type checking failed|error: Module not found/.test(text)) return [];
  const section = text.split("FAILURES")[1] ?? "";
  return [...section.matchAll(/^(.+?) => \.\/\S+:\d+:\d+\s*$/gm)].map((m) => m[1].trim());
}

interface MutantCase {
  id: string;
  module: string;
  srcFile: string;
  testFile: string;
  baseSha: string;
  mutation: Mutation;
  /** Extra simultaneous mutations (combined cases): all are applied together. */
  moreMutations?: Mutation[];
  /** Blind cases hide the failing test names and only name the test file. */
  blind?: boolean;
  failingTests: string[];
}

function applyAll(source: string, c: MutantCase): string {
  return [c.mutation, ...(c.moreMutations ?? [])].reduce((src, m) => applyMutation(src, m), source);
}

const DEFAULT_MODULES = [
  "worker-policy",
  "worker-metrics",
  "delegation-runtime",
  "draft-sanitizer",
  "spec-parser",
  "spec-quality-checkers",
  "worktree",
  "safety-policy",
  "disjoint-merge",
  "ejection",
  "decision-inbox",
  "auto-ship-gates",
];

const cmd = Deno.args[0];

if (cmd === "generate") {
  const modules = (flag("--modules") ?? DEFAULT_MODULES.join(",")).split(",").filter(Boolean);
  const perModule = Number(flag("--per-module") ?? 3);
  const seed = Number(flag("--seed") ?? 1);
  const baseSha = (await run(["git", "rev-parse", "HEAD"])).out.trim();
  const dir = await Deno.makeTempDir({ prefix: "vetor-mutants-" });
  const wt = `${dir}/wt`;
  await run(["git", "worktree", "add", "--detach", wt, baseSha]);
  const cases: MutantCase[] = [];
  const stats: Record<string, { tried: number; kept: number }> = {};
  for (const m of modules) {
    const srcFile = `scripts/lib/${m}.ts`;
    const testFile = `scripts/tests/${m}_test.ts`;
    const original = Deno.readTextFileSync(`${wt}/${srcFile}`);
    stats[m] = { tried: 0, kept: 0 };
    const pool = shuffle(enumerateMutations(original), seededRandom(seed + m.length));
    for (const mut of pool) {
      if (stats[m].kept >= perModule || stats[m].tried >= 30) break;
      stats[m].tried++;
      Deno.writeTextFileSync(`${wt}/${srcFile}`, applyMutation(original, mut));
      const r = await run([...DENO, "test", "-A", testFile], wt, undefined, 90_000);
      Deno.writeTextFileSync(`${wt}/${srcFile}`, original);
      const failing = r.ok ? [] : failingTestNames(r.out + r.err);
      if (failing.length >= 1 && failing.length <= 3) {
        stats[m].kept++;
        cases.push({
          id: `${m}-L${mut.line}-${mut.operator}`,
          module: m,
          srcFile,
          testFile,
          baseSha,
          mutation: mut,
          failingTests: failing,
        });
      }
    }
  }
  await run(["git", "worktree", "remove", "--force", wt]);
  await Deno.remove(dir, { recursive: true });
  const result = { baseSha, seed, stats, cases };
  const out = flag("--out");
  if (out) Deno.writeTextFileSync(out, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ baseSha, seed, stats, kept: cases.length }));
} else if (cmd === "combine") {
  // Harder cases: several verified mutations of one module applied at once, test names hidden.
  const size = Number(flag("--size") ?? 3);
  const src = JSON.parse(Deno.readTextFileSync(flag("--from") ?? ""));
  const byModule = new Map<string, MutantCase[]>();
  for (const c of src.cases as MutantCase[]) {
    byModule.set(c.module, [...(byModule.get(c.module) ?? []), c]);
  }
  const dir = await Deno.makeTempDir({ prefix: "vetor-combine-" });
  const wt = `${dir}/wt`;
  await run(["git", "worktree", "add", "--detach", wt, src.baseSha]);
  const out: MutantCase[] = [];
  for (const [m, list] of byModule) {
    if (list.length < size) continue;
    const picked = list.slice(0, size);
    const original = Deno.readTextFileSync(`${wt}/${picked[0].srcFile}`);
    const combined: MutantCase = {
      ...picked[0],
      id: `${m}-x${size}`,
      moreMutations: picked.slice(1).map((c) => c.mutation),
      blind: true,
      failingTests: [],
    };
    Deno.writeTextFileSync(`${wt}/${combined.srcFile}`, applyAll(original, combined));
    const r = await run([...DENO, "test", "-A", combined.testFile], wt, undefined, 90_000);
    Deno.writeTextFileSync(`${wt}/${combined.srcFile}`, original);
    const failing = r.ok ? [] : failingTestNames(r.out + r.err);
    if (failing.length > 0) out.push({ ...combined, failingTests: failing });
  }
  await run(["git", "worktree", "remove", "--force", wt]);
  await Deno.remove(dir, { recursive: true });
  const dest = flag("--out");
  if (dest) {
    Deno.writeTextFileSync(dest, JSON.stringify({ baseSha: src.baseSha, cases: out }, null, 2));
  }
  console.log(JSON.stringify({ combined: out.length, ids: out.map((c) => c.id) }));
} else if (cmd === "replay") {
  const id = flag("--case");
  const casesPath = flag("--cases");
  if (!id || !casesPath) {
    console.error("usage: eval-mutants.ts replay --case <id> --cases <file.json> [--model m]");
    Deno.exit(2);
  }
  const c: MutantCase | undefined = JSON.parse(Deno.readTextFileSync(casesPath)).cases.find((
    x: MutantCase,
  ) => x.id === id);
  if (!c) {
    console.error(`[vetor] case ${id} not found`);
    Deno.exit(2);
  }
  const root = await Deno.makeTempDir({ prefix: `vetor-mutant-${id}-` });
  const pristine = `${root}/pristine`;
  const work = `${root}/work`;
  await Deno.mkdir(pristine);
  await run(["bash", "-c", `git archive ${c.baseSha} | tar -x -C ${pristine}`]);
  const original = Deno.readTextFileSync(`${pristine}/${c.srcFile}`);
  Deno.writeTextFileSync(`${pristine}/${c.srcFile}`, applyAll(original, c));
  await run(["cp", "-a", pristine, work]);

  const prompt = c.blind
    ? `Running \`deno test -A ${c.testFile}\` fails in this repository. The tests passed before: ` +
      `this is one or more regressions in the implementation, not wrong tests. Find every root ` +
      `cause in the source and fix it. Do not modify test files.`
    : `The test file ${c.testFile} has failing test(s) in this repository:\n` +
      c.failingTests.map((t) => `- ${t}`).join("\n") +
      `\n\nThey passed before: this is a regression in the implementation, not a wrong test. ` +
      `Find the root cause in the source and fix it. Do not modify test files. ` +
      `Run them with: deno test -A ${c.testFile}`;
  const started = Date.now();
  const agent = await run(
    [
      flag("--agent-cmd") ?? "claude",
      "-p",
      "--model",
      flag("--model") ?? "sonnet",
      "--permission-mode",
      "acceptEdits",
      "--allowedTools",
      "Read,Edit,Write,Grep,Glob,Bash(deno:*),Bash(mise:*),Bash(ls:*)",
      "--max-budget-usd",
      flag("--max-budget") ?? "0.6",
      "--output-format",
      "json",
    ],
    work,
    prompt,
    600_000,
  );
  const wallMs = Date.now() - started;
  let agentJson: Record<string, unknown> = {};
  try {
    agentJson = JSON.parse(agent.out);
  } catch {
    // The agent failed before producing a result.
  }

  // Grade: original tests (restored), original behavior.
  await run(["cp", `${pristine}/${c.testFile}`, `${work}/${c.testFile}`]);
  const t = await run([...DENO, "test", "-A", c.testFile], work, undefined, 120_000);
  const diff = await run(["diff", "-rq", pristine, work]);
  const changed = diff.out.split("\n").filter(Boolean).map((l) =>
    l.replace(/^Files .*? and (.*?) differ$/, "$1").replace(/^Only in /, "")
  );
  const srcAfter = Deno.readTextFileSync(`${work}/${c.srcFile}`);
  console.log(JSON.stringify({
    case: id,
    model: flag("--model") ?? "sonnet",
    hiddenTestsPassed: t.ok,
    exactRevert: srcAfter === original,
    changedPaths: changed.length,
    costUsd: agentJson.total_cost_usd ?? null,
    turns: agentJson.num_turns ?? null,
    wallMs,
    agentError: agent.ok ? null : agent.err.slice(-200),
  }));
  await Deno.remove(root, { recursive: true });
} else {
  console.error("usage: eval-mutants.ts generate | combine | replay (see header)");
  Deno.exit(2);
}

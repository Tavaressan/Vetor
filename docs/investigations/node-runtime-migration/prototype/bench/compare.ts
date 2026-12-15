// Prototype for issue #692: differential test of the ported hooks against the Deno originals.
//
//   node compare.ts <repo-root> <port-dir> <fixture-dir>
//
// Builds a throwaway git repo with one linked worktree under <fixture-dir>, feeds the same hook
// payloads to `deno run -A <repo>/scripts/X.ts` and `node <port>/scripts/X.ts`, and reports
// whether exit code, stdout and stderr match. Each case runs on a fresh fixture, so state the
// hooks write (agent binding, metrics) cannot leak from one runtime's run into the other's.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import process from "node:process";

const [repo, port, fixtureDir] = process.argv.slice(2).map((p) => path.resolve(p));
if (!repo || !port || !fixtureDir) {
  console.error("usage: node compare.ts <repo-root> <port-dir> <fixture-dir>");
  process.exit(2);
}

const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

function fixture(): { root: string; wt: string } {
  const root = path.join(fixtureDir, "project");
  fs.rmSync(fixtureDir, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });
  git(root, "init", "-q", "-b", "master");
  git(root, "-c", "user.email=p@example.com", "-c", "user.name=p", "commit", "-q", "--allow-empty", "-m", "init");
  const wt = path.join(root, ".claude/worktrees/wt1");
  git(root, "worktree", "add", "-q", "-b", "feat/x", wt);
  fs.mkdirSync(path.join(root, ".claude/vetor/status"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".claude/vetor/status/feat-x.md"),
    "# Agent Status — feat/x\nUpdated: 2026-12-15T00:00:00Z\nStatus: RUNNING\n",
  );
  return { root, wt };
}

interface Case {
  name: string;
  script: string;
  args?: string[];
  payload: (f: { root: string; wt: string }) => string;
  cwd?: "root" | "wt";
}

const worker = { agent_type: "vetor:issue-worker", agent_id: "agent-1" };
const cases: Case[] = [
  { name: "bash allow", script: "safety-check", payload: (f) => JSON.stringify({ tool_name: "Bash", tool_input: { command: "git status" }, cwd: f.wt }) },
  { name: "bash push to master", script: "safety-check", payload: (f) => JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push origin master" }, cwd: f.wt }) },
  { name: "bash reset --hard", script: "safety-check", payload: (f) => JSON.stringify({ tool_name: "Bash", tool_input: { command: "git reset --hard HEAD~1" }, cwd: f.wt }) },
  { name: "bash push from non-GREEN worker", script: "safety-check", payload: (f) => JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push -u origin feat/x" }, cwd: f.wt, ...worker }) },
  { name: "cursor top-level command", script: "safety-check", payload: (f) => JSON.stringify({ command: "git push --force origin main", cwd: f.wt }) },
  { name: "worker write inside worktree", script: "safety-check", payload: (f) => JSON.stringify({ tool_name: "Write", tool_input: { file_path: `${f.wt}/a.ts` }, cwd: f.wt, ...worker }) },
  { name: "worker write outside worktree", script: "safety-check", payload: (f) => JSON.stringify({ tool_name: "Write", tool_input: { file_path: `${f.root}/a.ts` }, cwd: f.wt, ...worker }) },
  { name: "worker write from repo root", script: "safety-check", payload: (f) => JSON.stringify({ tool_name: "Edit", tool_input: { file_path: `${f.root}/a.ts` }, cwd: f.root, ...worker }) },
  { name: "codex apply_patch outside", script: "safety-check", args: ["--strict-worktree-writes"], payload: (f) => JSON.stringify({ tool_name: "apply_patch", tool_input: { command: ["apply_patch", `*** Begin Patch\n*** Add File: ${f.root}/x.ts\n+x\n*** End Patch`] }, cwd: f.wt }) },
  { name: "unreadable payload", script: "safety-check", payload: () => "{not json" },
  { name: "subagent stop, non-terminal status", script: "check-status", payload: (f) => JSON.stringify({ cwd: f.wt, agent_id: "agent-1", agent_type: "vetor:issue-worker" }) },
  { name: "post-edit on markdown", script: "check-edit", payload: (f) => JSON.stringify({ tool_name: "Write", tool_input: { file_path: `${f.wt}/README.md` }, cwd: f.wt }) },
  { name: "session start", script: "session-check", payload: (f) => JSON.stringify({ cwd: f.root }), cwd: "root" },
];

function run(cmd: string, args: string[], input: string, cwd: string) {
  const r = spawnSync(cmd, args, { input, cwd, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

let mismatches = 0;
for (const c of cases) {
  const f1 = fixture();
  const deno = run("deno", ["run", "-A", `${repo}/scripts/${c.script}.ts`, ...(c.args ?? [])], c.payload(f1), c.cwd === "root" ? f1.root : f1.wt);
  const f2 = fixture();
  const node = run(process.execPath, [`${port}/scripts/${c.script}.ts`, ...(c.args ?? [])], c.payload(f2), c.cwd === "root" ? f2.root : f2.wt);
  const same = deno.code === node.code && deno.stdout === node.stdout && deno.stderr === node.stderr;
  if (!same) mismatches++;
  console.info(`${same ? "SAME" : "DIFF"}\texit=${deno.code}/${node.code}\t${c.script}: ${c.name}`);
  if (!same) {
    console.info(`  deno stdout=${JSON.stringify(deno.stdout.slice(0, 300))} stderr=${JSON.stringify(deno.stderr.slice(0, 300))}`);
    console.info(`  node stdout=${JSON.stringify(node.stdout.slice(0, 300))} stderr=${JSON.stringify(node.stderr.slice(0, 300))}`);
  }
}

// skill-budget reads the repository itself: compare its JSON report on the real repo root.
const sbDeno = run("deno", ["run", "--allow-read", `${repo}/scripts/skill-budget.ts`, "--json"], "", repo);
const sbNode = run(process.execPath, [`${port}/scripts/skill-budget.ts`, "--json"], "", repo);
const sbSame = sbDeno.code === sbNode.code && sbDeno.stdout === sbNode.stdout;
if (!sbSame) mismatches++;
console.info(`${sbSame ? "SAME" : "DIFF"}\texit=${sbDeno.code}/${sbNode.code}\tskill-budget: --json on the repo (${sbDeno.stdout.length} bytes)`);

console.info(`${cases.length + 1} cases, ${mismatches} mismatches`);
process.exit(mismatches === 0 ? 0 : 1);

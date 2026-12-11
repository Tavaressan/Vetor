// Replay runner for the eval harness (#702): runs one headless agent on one case in a throwaway
// worktree and prints the Observation plus cost. It spends real tokens, so it only runs on explicit
// request and always with a budget cap. It never pushes, commits or opens a PR.
//
//   deno run -A scripts/eval-replay.ts --case <id> --cases <mined.json> [--model sonnet]
//        [--max-budget 1.5] [--agent-cmd claude] [--criteria <file.json>] [--keep-diff <dir>]
//
// Frozen input: the case's `baseSha` and the text of the issue closed by the case's PR (as it is
// today; later edits to the issue are not recoverable, which is a known limit).
// Hidden tests: the test files the original fix commit changed are copied into the worktree after
// the agent finishes, and only those are run to decide `testsPassed`.

import { classifyHiddenTestFailure, type EvalCase, type Observation } from "./lib/eval.ts";

const flag = (name: string): string | undefined => {
  const i = Deno.args.indexOf(name);
  return i >= 0 ? Deno.args[i + 1] : undefined;
};

function run(cmd: string, args: string[], cwd?: string, input?: string) {
  const p = new Deno.Command(cmd, {
    args,
    cwd,
    stdin: input ? "piped" : "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  if (input) {
    const w = p.stdin.getWriter();
    w.write(new TextEncoder().encode(input));
    w.close();
  }
  return p.output().then((o) => ({
    ok: o.success,
    code: o.code,
    out: new TextDecoder().decode(o.stdout),
    err: new TextDecoder().decode(o.stderr),
  }));
}

const caseId = flag("--case");
const casesPath = flag("--cases");
if (!caseId || !casesPath) {
  console.error(
    "usage: eval-replay.ts --case <id> --cases <mined.json> [--model m] [--max-budget usd]",
  );
  Deno.exit(2);
}
const parsed = JSON.parse(Deno.readTextFileSync(casesPath));
const evalCase: (EvalCase & { subject?: string }) | undefined = (parsed.cases ?? parsed).find((
  c: EvalCase,
) => c.id === caseId);
if (!evalCase) {
  console.error(`[vetor] case ${caseId} not found`);
  Deno.exit(2);
}

const fullSha = (await run("git", ["rev-parse", caseId])).out.trim();
const pr = /\(#(\d+)\)\s*$/.exec(evalCase.subject ?? "")?.[1];
if (!pr) {
  console.error("[vetor] case has no PR number in its subject");
  Deno.exit(2);
}
const closing: number[] = (JSON.parse(
  (await run("gh", ["pr", "view", pr, "--json", "closingIssuesReferences"])).out,
).closingIssuesReferences ?? []).map((r: { number: number }) => r.number);
if (closing.length === 0) {
  console.error("[vetor] PR closes no issue; no frozen input available");
  Deno.exit(2);
}
// Every issue the PR closes is part of the input: the original fix answered all of them, so hidden
// tests may check any of them. (Feeding only the first one made such cases look unfair.)
const issues: { title: string; body: string }[] = [];
for (const n of closing) {
  issues.push(
    JSON.parse((await run("gh", ["issue", "view", String(n), "--json", "title,body"])).out),
  );
}
// Optional explicit criteria for cases whose expectation the issue text leaves implicit.
const criteriaPath = flag("--criteria");
let extra = "";
if (criteriaPath) {
  const all = JSON.parse(Deno.readTextFileSync(criteriaPath));
  const list = all[caseId]?.extraCriteria as string[] | undefined;
  if (list?.length) {
    extra = `\n\nAdditional acceptance criteria:\n${list.map((c) => `- ${c}`).join("\n")}`;
  }
}

const dir = await Deno.makeTempDir({ prefix: `vetor-replay-${caseId}-` });
const wt = `${dir}/wt`;
const added = await run("git", ["worktree", "add", "--detach", wt, evalCase.baseSha]);
if (!added.ok) {
  console.error(`[vetor] worktree add failed: ${added.err}`);
  Deno.exit(1);
}

const prompt =
  `Resolve ${
    issues.length > 1 ? "these issues" : "this issue"
  } in the repository in the current directory.\n\n` +
  issues.map((i) => `Title: ${i.title}\n\n${i.body}`).join("\n\n---\n\n") + extra +
  `\n\nMake the code change and add or update tests. Do not commit and do not push.`;

const started = Date.now();
const agent = await run(
  flag("--agent-cmd") ?? "claude",
  [
    "-p",
    "--model",
    flag("--model") ?? "sonnet",
    "--permission-mode",
    "acceptEdits",
    "--allowedTools",
    "Read,Edit,Write,Grep,Glob,Bash(deno:*),Bash(mise:*),Bash(git diff:*),Bash(git status:*),Bash(ls:*)",
    "--max-budget-usd",
    flag("--max-budget") ?? "1.5",
    "--output-format",
    "json",
  ],
  wt,
  prompt,
);
const wallMs = Date.now() - started;
let agentJson: Record<string, unknown> = {};
try {
  agentJson = JSON.parse(agent.out);
} catch {
  // Non-JSON output means the agent failed before producing a result; reported below.
}

// Observation: everything the agent changed relative to the base, including new files.
await run("git", ["add", "-N", "."], wt);
const names = (await run("git", ["diff", "--name-only", evalCase.baseSha], wt)).out.split("\n")
  .filter(Boolean);
let changedLines = 0;
for (const row of (await run("git", ["diff", "--numstat", evalCase.baseSha], wt)).out.split("\n")) {
  const [a, d] = row.split("\t");
  changedLines += (Number(a) || 0) + (Number(d) || 0);
}

const keepDir = flag("--keep-diff");
if (keepDir) {
  await Deno.mkdir(keepDir, { recursive: true });
  await Deno.writeTextFile(
    `${keepDir}/${caseId}_${flag("--model") ?? "sonnet"}.patch`,
    (await run("git", ["diff", evalCase.baseSha], wt)).out,
  );
}

// Hidden tests: the test files the original fix changed.
const fixFiles = (await run("git", ["diff", "--name-only", `${fullSha}^`, fullSha])).out.split("\n")
  .filter(Boolean);
const testFiles = fixFiles.filter((f) => /(_test|\.test)\.[a-z]+$|(^|\/)tests?\//.test(f));
let testsPassed: boolean | null = null;
let testDetail = "no test files in the original fix";
if (testFiles.length > 0) {
  for (const f of testFiles) {
    const content = await run("git", ["show", `${fullSha}:${f}`]);
    if (content.ok) {
      await Deno.mkdir(`${wt}/${f.split("/").slice(0, -1).join("/") || "."}`, { recursive: true });
      await Deno.writeTextFile(`${wt}/${f}`, content.out);
    }
  }
  const t = await run("mise", ["exec", "deno", "--", "deno", "test", "-A", ...testFiles], wt);
  const detail = t.err + t.out;
  if (t.ok) {
    testsPassed = true;
    testDetail = "hidden tests passed";
  } else if (classifyHiddenTestFailure(detail) === "unfair") {
    // The tests depend on names the issue never states: not evidence about the agent.
    testsPassed = null;
    testDetail = "unfair: hidden tests import names the issue does not state";
  } else {
    testsPassed = false;
    testDetail = detail.slice(-400);
  }
}

const observation: Observation = {
  caseId,
  testsPassed,
  changedFiles: names,
  changedLines,
  status: agentJson.is_error === false || agentJson.subtype === "success" ? "GREEN" : "FAILED",
};
console.log(JSON.stringify({
  observation,
  model: flag("--model") ?? "sonnet",
  costUsd: agentJson.total_cost_usd ?? null,
  turns: agentJson.num_turns ?? null,
  wallMs,
  agentExit: agent.code,
  testDetail,
  agentError: agent.ok ? null : agent.err.slice(-300),
}));

await run("git", ["worktree", "remove", "--force", wt]);
await Deno.remove(dir, { recursive: true });

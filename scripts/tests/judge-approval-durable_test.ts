import { assertEquals, assertStringIncludes } from "@std/assert";
import { fileURLToPath } from "node:url";
import { loadInbox, resolveDecision, suspendBlocked } from "../lib/decision-inbox.ts";

// Issue #800: judge-change approvals must outlive status-file rewrites.

const SCRIPT = fileURLToPath(new URL("../vetor-checks.sh", import.meta.url));
const NOW = new Date("2026-10-26T18:00:00Z");

const BLOCKED = `# Agent Status — feat/800-x
Updated: 2026-10-26T17:30:00Z
Status: BLOCKED_WAITING
Iteration: 2/5 (Issue #800)
Last action: waiting
Next: continue
Blocked on: which driver
Options:
1. Native client
2. Generic adapter
Recommendation: 1 — native
`;

async function sh(cmd: string, args: string[], cwd: string): Promise<string> {
  const out = await new Deno.Command(cmd, { args, cwd, stdout: "piped", stderr: "piped" })
    .output();
  if (!out.success) throw new Error(new TextDecoder().decode(out.stderr));
  return new TextDecoder().decode(out.stdout);
}

async function judgeScan(repo: string, statusFile: string) {
  const out = await new Deno.Command("bash", {
    args: [SCRIPT, "judge-scan", "main", statusFile],
    cwd: repo,
    stdout: "piped",
    stderr: "piped",
  }).output();
  return {
    code: out.code,
    text: new TextDecoder().decode(out.stdout) + new TextDecoder().decode(out.stderr),
  };
}

/** Repo with a modified/deleted pre-existing test plus a Decision Inbox root for the group. */
async function setup(
  files: Record<string, string>,
  change: (repo: string) => Promise<void>,
): Promise<{ repo: string; statusFile: string }> {
  const repo = await Deno.realPath(await Deno.makeTempDir());
  await sh("git", ["init", "-q", "-b", "main"], repo);
  await sh("git", ["config", "user.email", "t@example.com"], repo);
  await sh("git", ["config", "user.name", "T"], repo);
  for (const [path, content] of Object.entries(files)) {
    await Deno.mkdir(`${repo}/${path}`.replace(/\/[^/]+$/, ""), { recursive: true });
    await Deno.writeTextFile(`${repo}/${path}`, content);
  }
  await sh("git", ["add", "."], repo);
  await sh("git", ["commit", "-q", "-m", "initial"], repo);
  await sh("git", ["checkout", "-q", "-b", "feat/800-x"], repo);
  await change(repo);
  await sh("git", ["add", "-A"], repo);
  await sh("git", ["commit", "-q", "--allow-empty", "-m", "change"], repo);
  await Deno.mkdir(`${repo}/.claude/vetor/status`, { recursive: true });
  const statusFile = `${repo}/.claude/vetor/status/feat-800-x.md`;
  await Deno.writeTextFile(statusFile, BLOCKED);
  suspendBlocked({ root: repo, statusFile, worktreePath: repo, now: NOW });
  return { repo, statusFile };
}

const T = 'Deno.test("a", () => {\n  assertEquals(1, 1);\n});\n';
const modify = (path: string) => async (repo: string) => {
  await Deno.writeTextFile(`${repo}/${path}`, T.replace("1, 1", "1, 2"));
};

Deno.test("issue #800: approval survives a worker rewriting the status file", async () => {
  const { repo, statusFile } = await setup({ "tests/a_test.ts": T }, modify("tests/a_test.ts"));
  try {
    resolveDecision({
      root: repo,
      id: "dec-issue-800",
      decision: "Native client",
      judgeChangesApproved: "tests/a_test.ts",
      now: NOW,
    });
    assertEquals((await judgeScan(repo, statusFile)).code, 0);

    // A worker iteration rewrites the whole file without the approval line.
    await Deno.writeTextFile(statusFile, "# Agent Status — feat/800-x\nStatus: RUNNING\n");
    const after = await judgeScan(repo, statusFile);
    assertEquals(after.code, 0, after.text);
    assertStringIncludes(after.text, "JUDGE_CHANGES_APPROVED");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #800: approval survives the prepare rewrite of the status file", async () => {
  const { repo, statusFile } = await setup({ "tests/a_test.ts": T }, modify("tests/a_test.ts"));
  try {
    resolveDecision({
      root: repo,
      id: "dec-issue-800",
      decision: "Native client",
      judgeChangesApproved: "tests/a_test.ts",
      now: NOW,
    });
    // prepare overwrites the status file with `>` at PR_STAGED; emulate that truncation.
    await Deno.writeTextFile(statusFile, "# Agent Status — feat/800-x\nStatus: PR_STAGED\n");
    assertEquals((await judgeScan(repo, statusFile)).code, 0);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #800: a second approval adds its paths to the first", async () => {
  const { repo, statusFile } = await setup(
    { "tests/a_test.ts": T, "tests/b_test.ts": T },
    async (r) => {
      await modify("tests/a_test.ts")(r);
      await modify("tests/b_test.ts")(r);
    },
  );
  try {
    resolveDecision({
      root: repo,
      id: "dec-issue-800",
      decision: "Native client",
      judgeChangesApproved: "tests/a_test.ts",
      now: NOW,
    });
    assertEquals((await judgeScan(repo, statusFile)).code, 1);

    await Deno.writeTextFile(statusFile, BLOCKED);
    suspendBlocked({ root: repo, statusFile, worktreePath: repo, now: NOW });
    resolveDecision({
      root: repo,
      id: "dec-issue-800",
      decision: "Native client",
      judgeChangesApproved: "tests/b_test.ts",
      now: NOW,
    });
    await Deno.writeTextFile(statusFile, "# Agent Status — feat/800-x\nStatus: RUNNING\n");
    const result = await judgeScan(repo, statusFile);
    assertEquals(result.code, 0, result.text);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #800: a deleted non-ASCII test path is reported and approvable by exact path", async () => {
  const { repo, statusFile } = await setup({ "tests/ñ.ts": T }, async (r) => {
    await Deno.remove(`${r}/tests/ñ.ts`);
  });
  try {
    const blocked = await judgeScan(repo, statusFile);
    assertEquals(blocked.code, 1);
    assertStringIncludes(blocked.text, "tests/ñ.ts");

    resolveDecision({
      root: repo,
      id: "dec-issue-800",
      decision: "Native client",
      judgeChangesApproved: "tests/ñ.ts",
      now: NOW,
    });
    await Deno.writeTextFile(statusFile, "# Agent Status — feat/800-x\nStatus: RUNNING\n");
    assertEquals((await judgeScan(repo, statusFile)).code, 0);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #800: clean-status removes the sidecar so an old approval does not outlive the branch", async () => {
  const { repo, statusFile } = await setup({ "tests/a_test.ts": T }, modify("tests/a_test.ts"));
  try {
    resolveDecision({
      root: repo,
      id: "dec-issue-800",
      decision: "Native client",
      judgeChangesApproved: "tests/a_test.ts",
      now: NOW,
    });
    const sidecar = statusFile.replace(/\.md$/, ".judge-approvals");
    await Deno.stat(sidecar);

    await sh("bash", [SCRIPT, "clean-status", "feat/800-x"], repo);
    assertEquals(await Deno.stat(sidecar).then(() => true, () => false), false);

    // A fresh status file for the same branch must not see the old approval.
    await Deno.writeTextFile(statusFile, "# Agent Status — feat/800-x\nStatus: RUNNING\n");
    assertEquals((await judgeScan(repo, statusFile)).code, 1);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #800: a hand-written sidecar line is accepted (accidental-edit guard, not a forgery defense)", async () => {
  const { repo, statusFile } = await setup({ "tests/a_test.ts": T }, modify("tests/a_test.ts"));
  try {
    await Deno.writeTextFile(
      statusFile.replace(/\.md$/, ".judge-approvals"),
      "Judge changes approved: tests/a_test.ts (decision dec-hand-written)\n",
    );
    assertEquals((await judgeScan(repo, statusFile)).code, 0);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #800: a failed sidecar append leaves the inbox entry in place", async () => {
  const { repo, statusFile } = await setup({ "tests/a_test.ts": T }, modify("tests/a_test.ts"));
  try {
    // A directory at the sidecar path makes the append fail.
    await Deno.mkdir(statusFile.replace(/\.md$/, ".judge-approvals"));
    let threw = false;
    try {
      resolveDecision({
        root: repo,
        id: "dec-issue-800",
        decision: "Native client",
        judgeChangesApproved: "tests/a_test.ts",
        now: NOW,
      });
    } catch {
      threw = true;
    }
    assertEquals(threw, true);
    assertEquals(loadInbox(repo, NOW).pendingDecisions.length, 1);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

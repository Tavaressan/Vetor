import { assertEquals, assertStringIncludes } from "@std/assert";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../check-status.ts", import.meta.url));

async function run(cmd: string, args: string[], cwd: string): Promise<void> {
  const { code, stderr } = await new Deno.Command(cmd, {
    args,
    cwd,
    stdout: "piped",
    stderr: "piped",
  })
    .output();
  if (code !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} falhou: ${new TextDecoder().decode(stderr)}`);
  }
}

async function makeRepo(branch: string): Promise<string> {
  const dir = await Deno.makeTempDir();
  await run("git", ["init", "-q", "-b", branch], dir);
  await run("git", ["config", "user.email", "test@example.com"], dir);
  await run("git", ["config", "user.name", "Test"], dir);
  await run("git", ["commit", "-q", "--allow-empty", "-m", "init"], dir);
  return dir;
}

/** Repo raiz + um worktree linkado de fato, para simular o cenário real do hook. */
async function makeLinkedWorktree(
  branch: string,
): Promise<{ root: string; worktreePath: string }> {
  const root = await makeRepo("main");
  const worktreePath = `${root}/.claude/worktrees/${branch.replaceAll("/", "-")}`;
  await run("git", ["worktree", "add", "-b", branch, worktreePath], root);
  return { root, worktreePath };
}

async function runHook(
  cwd: string,
  agentId = "agent-1",
): Promise<{ code: number; stdout: string; stderr: string }> {
  const command = new Deno.Command("deno", {
    args: ["run", "-A", SCRIPT],
    cwd,
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  });
  const child = command.spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(JSON.stringify({ cwd, agent_id: agentId })));
  await writer.close();
  const out = await child.output();
  return {
    code: out.code,
    stdout: new TextDecoder().decode(out.stdout),
    stderr: new TextDecoder().decode(out.stderr),
  };
}

Deno.test("check-status reporta o marcador de prepare-failed ao bloquear", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("test-branch");
  try {
    await Deno.mkdir(`${worktreePath}/.claude/vetor`, { recursive: true });
    await Deno.writeTextFile(
      `${worktreePath}/.claude/vetor/prepare-failed`,
      "npm install falhou no worktree: boom\n",
    );

    const { stdout } = await runHook(worktreePath);

    assertStringIncludes(stdout, "decision");
    assertStringIncludes(stdout, "preparação de dependências deste worktree falhou");
    assertStringIncludes(stdout, "npm install falhou no worktree: boom");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status avisa em stderr sobre prepare-failed mesmo quando status é terminal", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("test-branch");
  try {
    await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
    await Deno.writeTextFile(`${root}/.claude/vetor/status/test-branch.md`, "Status: GREEN\n");
    await Deno.mkdir(`${worktreePath}/.claude/vetor`, { recursive: true });
    await Deno.writeTextFile(
      `${worktreePath}/.claude/vetor/prepare-failed`,
      "npm install falhou no worktree: boom\n",
    );

    const { stdout, stderr } = await runHook(worktreePath);

    assertStringIncludes(stdout, "");
    assertStringIncludes(stderr, "preparação de dependências falhou neste worktree");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status ignora cwd fora de um worktree linkado (raiz do projeto) — issue #57", async () => {
  const root = await makeRepo("chore/vetor-init");
  try {
    const { code, stdout, stderr } = await runHook(root);

    assertEquals(code, 0);
    assertEquals(stdout.trim(), "");
    assertStringIncludes(stderr, "cwd fora de um worktree linkado");

    let stopguardExists = true;
    try {
      await Deno.stat(`${root}/.claude/vetor/status/chore-vetor-init.md.stopguard`);
    } catch {
      stopguardExists = false;
    }
    assertEquals(stopguardExists, false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status grava agent_id e cwd bruto no stopguard, e não bloqueia duas vezes o mesmo agente", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  try {
    const first = await runHook(worktreePath, "agent-42");
    assertStringIncludes(first.stdout, "decision");

    const sentinelPath = `${root}/.claude/vetor/status/feat-x.md.stopguard`;
    const sentinel = await Deno.readTextFile(sentinelPath);
    assertStringIncludes(sentinel, "agent-42");
    assertStringIncludes(sentinel, worktreePath);

    // Segunda tentativa do mesmo agente: já foi bloqueado uma vez, deixa encerrar.
    const second = await runHook(worktreePath, "agent-42");
    assertEquals(second.code, 0);
    assertEquals(second.stdout.trim(), "");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status bloqueia worker com Status: RUNNING (não terminal) — issue #72", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("fix-bug");
  try {
    await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/.claude/vetor/status/fix-bug.md`,
      "Status: RUNNING\nIteration: 1/5 (Issue #72)\n",
    );

    const { stdout } = await runHook(worktreePath);

    assertStringIncludes(stdout, "decision");
    assertStringIncludes(stdout, "Status: RUNNING");
    assertStringIncludes(stdout, "não está em estado terminal");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status permite worker com Status: GREEN (terminal) — issue #72", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("fix-ok");
  try {
    await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/.claude/vetor/status/fix-ok.md`,
      "Status: GREEN\nIteration: 3/5 (Issue #99)\n",
    );

    const { code, stdout } = await runHook(worktreePath);

    assertEquals(code, 0);
    assertEquals(stdout.trim(), "");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status permite worker com Status: PR_STAGED (terminal) — issue #493", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("fix-staged");
  try {
    await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/.claude/vetor/status/fix-staged.md`,
      "Status: PR_STAGED\nIteration: 1/5 (Issue #493)\n",
    );

    const { code, stdout } = await runHook(worktreePath);

    assertEquals(code, 0);
    assertEquals(stdout.trim(), "");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

// Issue #559: verificação portátil do estado terminal, rodada pelo próprio worker como último
// passo. Não depende de hook nem de stdin: funciona em qualquer harness que rode shell.
async function runVerify(cwd: string): Promise<{ code: number; stdout: string }> {
  const out = await new Deno.Command("deno", {
    args: ["run", "-A", SCRIPT, "--verify"],
    cwd,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).output();
  return {
    code: out.code,
    stdout: new TextDecoder().decode(out.stdout) + new TextDecoder().decode(out.stderr),
  };
}

const writeRootStatus = async (root: string, branch: string, status: string) => {
  await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
  await Deno.writeTextFile(
    `${root}/.claude/vetor/status/${branch.replaceAll("/", "-")}.md`,
    `# Agent Status — ${branch}\nStatus: ${status}\n`,
  );
};

const writeFallback = async (worktreePath: string, status: string) => {
  await Deno.mkdir(`${worktreePath}/.claude`, { recursive: true });
  await Deno.writeTextFile(`${worktreePath}/.claude/vetor-status.md`, `Status: ${status}\n`);
};

Deno.test("check-status --verify sai 0 com status terminal no root", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat/1-a");
  try {
    await writeRootStatus(root, "feat/1-a", "GREEN");
    const { code, stdout } = await runVerify(worktreePath);
    assertEquals(code, 0);
    assertStringIncludes(stdout, "GREEN");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status --verify sai 1 com status RUNNING e diz o que gravar", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat/2-b");
  try {
    await writeRootStatus(root, "feat/2-b", "RUNNING");
    const { code, stdout } = await runVerify(worktreePath);
    assertEquals(code, 1);
    assertStringIncludes(stdout, "RUNNING");
    assertStringIncludes(stdout, "GREEN");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status --verify sai 1 sem status file nem fallback", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat/3-c");
  try {
    const { code, stdout } = await runVerify(worktreePath);
    assertEquals(code, 1);
    assertStringIncludes(stdout, "ausente");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status --verify aceita o fallback do worktree mais novo que o root", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat/4-d");
  try {
    await writeRootStatus(root, "feat/4-d", "RUNNING");
    const old = new Date(Date.now() - 60_000);
    await Deno.utime(`${root}/.claude/vetor/status/feat-4-d.md`, old, old);
    await writeFallback(worktreePath, "GREEN");
    const { code } = await runVerify(worktreePath);
    assertEquals(code, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status --verify sai 2 fora de um worktree linkado", async () => {
  const root = await makeRepo("main");
  try {
    const { code } = await runVerify(root);
    assertEquals(code, 2);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("vetor-checks.sh verify-status repassa o exit do --verify", async () => {
  const checks = fileURLToPath(new URL("../vetor-checks.sh", import.meta.url));
  const { root, worktreePath } = await makeLinkedWorktree("feat/5-e");
  try {
    const run = () =>
      new Deno.Command("bash", { args: [checks, "verify-status"], cwd: worktreePath }).output();
    assertEquals((await run()).code, 1);
    await writeRootStatus(root, "feat/5-e", "FAILED_MAX_ITERATIONS");
    assertEquals((await run()).code, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status grava métricas do worker ao permitir término terminal — issue #695", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("fix-metrics");
  try {
    await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/.claude/vetor/status/fix-metrics.md`,
      "Status: GREEN\nIteration: 2/5 (Issue #77)\n",
    );
    const transcript = `${root}/agent.jsonl`;
    await Deno.writeTextFile(
      transcript,
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-09T10:00:00.000Z",
        message: { id: "a", model: "m", content: [], usage: { output_tokens: 9 } },
      }) + "\n",
    );

    const child = new Deno.Command("deno", {
      args: ["run", "-A", SCRIPT],
      cwd: worktreePath,
      stdin: "piped",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
    const writer = child.stdin.getWriter();
    await writer.write(
      new TextEncoder().encode(JSON.stringify({
        cwd: worktreePath,
        agent_id: "agent-9",
        agent_type: "vetor:issue-worker",
        agent_transcript_path: transcript,
      })),
    );
    await writer.close();
    const out = await child.output();
    assertEquals(out.code, 0);

    const lines = (await Deno.readTextFile(`${root}/.claude/vetor/metrics/workers.jsonl`))
      .trim().split("\n");
    assertEquals(lines.length, 1);
    const rec = JSON.parse(lines[0]);
    assertEquals(rec.issue, 77);
    assertEquals(rec.status, "GREEN");
    assertEquals(rec.turns, 1);
    assertEquals(rec.agentType, "vetor:issue-worker");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status não grava métricas enquanto o worker é bloqueado (status não terminal) — issue #695", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("fix-metrics-running");
  try {
    await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
    await Deno.writeTextFile(
      `${root}/.claude/vetor/status/fix-metrics-running.md`,
      "Status: RUNNING\n",
    );
    await runHook(worktreePath);
    let exists = true;
    try {
      await Deno.stat(`${root}/.claude/vetor/metrics/workers.jsonl`);
    } catch {
      exists = false;
    }
    assertEquals(exists, false);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

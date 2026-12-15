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

// --- Done contract evidence gate in --verify (#787), with a hermetic fake `gh` -----------------

async function runVerifyWithGh(
  cwd: string,
  bodies: Record<number, string>,
): Promise<{ code: number; out: string }> {
  const bin = await Deno.makeTempDir();
  try {
    for (const [n, body] of Object.entries(bodies)) {
      await Deno.writeTextFile(`${bin}/body-${n}.md`, body);
    }
    await Deno.writeTextFile(
      `${bin}/gh`,
      `#!/usr/bin/env bash\nf="${bin}/body-$3.md"\n[ -f "$f" ] || exit 1\ncat "$f"\n`,
    );
    await Deno.chmod(`${bin}/gh`, 0o755);
    const out = await new Deno.Command("deno", {
      args: ["run", "-A", SCRIPT, "--verify"],
      cwd,
      env: { PATH: `${bin}:${Deno.env.get("PATH") ?? ""}` },
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).output();
    const dec = new TextDecoder();
    return { code: out.code, out: dec.decode(out.stdout) + dec.decode(out.stderr) };
  } finally {
    await Deno.remove(bin, { recursive: true });
  }
}

const EVIDENCE_CONTRACT = "## Done contract\nGoal: p95 under 2 s\nEvidence: timings\n";

Deno.test("check-status --verify rejects GREEN without the evidence the done contract asks for", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat/61-a");
  try {
    await writeRootStatus(root, "feat/61-a", "GREEN");
    const missing = await runVerifyWithGh(worktreePath, { 61: EVIDENCE_CONTRACT });
    assertEquals(missing.code, 1, missing.out);
    assertStringIncludes(missing.out, "timings");

    await Deno.writeTextFile(
      `${root}/.claude/vetor/status/feat-61-a.md`,
      "Status: GREEN\nEvidence:\n- timings: 3.4 s -> 1.7 s\n",
    );
    const ok = await runVerifyWithGh(worktreePath, { 61: EVIDENCE_CONTRACT });
    assertEquals(ok.code, 0, ok.out);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("check-status --verify only warns when gh fails or the contract is malformed", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat/62-b");
  try {
    await writeRootStatus(root, "feat/62-b", "GREEN");
    const failed = await runVerifyWithGh(worktreePath, {});
    assertEquals(failed.code, 0, failed.out);
    assertStringIncludes(failed.out, "#62");

    const malformed = await runVerifyWithGh(worktreePath, {
      62: "## Done contract\nBudget: 1 h\n",
    });
    assertEquals(malformed.code, 0, malformed.out);
    assertStringIncludes(malformed.out, "Goal");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

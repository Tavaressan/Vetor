// Teste de integração do hook safety-check.ts: sobe repositórios git reais em diretórios
// temporários e invoca o script como subprocesso (mesma via do PreToolUse real), verificando
// o exit code — 0 libera, 2 bloqueia (contrato descrito no topo de safety-check.ts).

import { assertEquals, assertMatch, assertStringIncludes } from "@std/assert";
import { fileURLToPath } from "node:url";
import { evaluateShellCommand } from "../lib/safety-policy.ts";

const SCRIPT = fileURLToPath(new URL("../safety-check.ts", import.meta.url));

async function git(args: string[], cwd: string): Promise<string> {
  const out = await new Deno.Command("git", { args, cwd, stdout: "piped", stderr: "piped" })
    .output();
  if (!out.success) {
    throw new Error(`git ${args.join(" ")} falhou: ${new TextDecoder().decode(out.stderr)}`);
  }
  return new TextDecoder().decode(out.stdout).trim();
}

async function makeRepo(branch: string): Promise<string> {
  // realPath: no macOS, Deno.makeTempDir() devolve um path sob /var, que é symlink para
  // /private/var — `git rev-parse --show-toplevel` resolve para o path real, então sem isso
  // a comparação de path do guard não bateria.
  const dir = await Deno.realPath(await Deno.makeTempDir());
  await git(["init", "-q", "-b", branch], dir);
  await git(["config", "user.email", "test@example.com"], dir);
  await git(["config", "user.name", "Test"], dir);
  await git(["commit", "-q", "--allow-empty", "-m", "init"], dir);
  return dir;
}

async function makeLinkedWorktree(
  branch: string,
): Promise<{ root: string; worktreePath: string }> {
  const root = await makeRepo("main");
  const worktreePath = `${root}/.claude/worktrees/${branch.replaceAll("/", "-")}`;
  await git(["worktree", "add", "-b", branch, worktreePath], root);
  return { root, worktreePath };
}

async function runHook(
  input: Record<string, unknown>,
  env?: Record<string, string>,
  scriptArgs: string[] = [],
): Promise<{ code: number; stderr: string }> {
  const command = new Deno.Command("deno", {
    args: ["run", "-A", SCRIPT, ...scriptArgs],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
    env,
  });
  const child = command.spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(JSON.stringify(input)));
  await writer.close();
  const out = await child.output();
  return { code: out.code, stderr: new TextDecoder().decode(out.stderr) };
}

Deno.test("issue-worker escrevendo fora de um worktree linkado (cwd = raiz) é bloqueado — issue #57", async () => {
  const root = await makeRepo("main");
  try {
    const { code, stderr } = await runHook({
      tool_name: "Edit",
      tool_input: { file_path: `${root}/README.md` },
      cwd: root,
      agent_type: "vetor:issue-worker",
    });

    assertEquals(code, 2);
    assertStringIncludes(stderr, "fora de um worktree linkado");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("sessão normal (sem agent_type) escrevendo na raiz não é afetada", async () => {
  const root = await makeRepo("main");
  try {
    const { code } = await runHook({
      tool_name: "Edit",
      tool_input: { file_path: `${root}/README.md` },
      cwd: root,
    });

    assertEquals(code, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("issue-worker escrevendo dentro do seu próprio worktree continua permitido", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  try {
    const { code } = await runHook({
      tool_name: "Edit",
      tool_input: { file_path: `${worktreePath}/README.md` },
      cwd: worktreePath,
      agent_type: "vetor:issue-worker",
    });

    assertEquals(code, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("coordinator pode escrever no scratchpad, na raiz e em arquivos de release", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  try {
    for (
      const target of [
        `${root}/README.md`,
        `${root}/package.json`,
        `${root}/.claude/scratchpad/pr.md`,
        `${root}/../scratchpad/pr.md`,
      ]
    ) {
      const { code, stderr } = await runHook({
        tool_name: "Write",
        tool_input: { file_path: target },
        cwd: worktreePath,
        agent_type: "vetor:coordinator",
      });
      assertEquals(code, 0, stderr);
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("issue-worker sem namespace continua bloqueado ao escrever na raiz", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  try {
    const { code } = await runHook({
      tool_name: "Write",
      tool_input: { file_path: `${root}/README.md` },
      cwd: worktreePath,
      agent_type: "issue-worker",
    });
    assertEquals(code, 2);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("flag estrita bloqueia escrita na raiz sem agent_type", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  try {
    const { code, stderr } = await runHook(
      {
        tool_name: "Write",
        tool_input: { file_path: `${root}/README.md` },
        cwd: worktreePath,
      },
      undefined,
      ["--strict-worktree-writes"],
    );
    assertEquals(code, 2);
    assertStringIncludes(stderr, "escrita fora do worktree bloqueada");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("flag estrita permite path fora do repositório", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  const scratch = await Deno.realPath(await Deno.makeTempDir());
  try {
    const { code, stderr } = await runHook(
      {
        tool_name: "Write",
        tool_input: { file_path: `${scratch}/pr.md` },
        cwd: worktreePath,
      },
      undefined,
      ["--strict-worktree-writes"],
    );
    assertEquals(code, 0, stderr);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(scratch, { recursive: true });
  }
});

Deno.test("issue-worker só pode escrever seu status Markdown na raiz — issue #71", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  try {
    const status = await runHook({
      tool_name: "Write",
      tool_input: { file_path: `${root}/.claude/vetor/status/feat-x.md` },
      cwd: worktreePath,
      agent_type: "vetor:issue-worker",
    });
    assertEquals(status.code, 0, status.stderr);

    const nonMarkdown = await runHook({
      tool_name: "Write",
      tool_input: { file_path: `${root}/.claude/vetor/status/feat-x.json` },
      cwd: worktreePath,
      agent_type: "vetor:issue-worker",
    });
    assertEquals(nonMarkdown.code, 2);
    assertStringIncludes(nonMarkdown.stderr, "escrita fora do worktree bloqueada");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("issue-worker escrevendo fora do próprio worktree (outro diretório) continua bloqueado", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  try {
    const { code, stderr } = await runHook({
      tool_name: "Edit",
      tool_input: { file_path: `${root}/README.md` },
      cwd: worktreePath,
      agent_type: "vetor:issue-worker",
    });

    assertEquals(code, 2);
    assertStringIncludes(stderr, "escrita fora do worktree bloqueada");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("escrevendo em ~/.claude/projects/ (memória do Claude Code) com cwd num worktree não é bloqueado — issue #155", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  const fakeHome = await Deno.realPath(await Deno.makeTempDir());
  try {
    const { code, stderr } = await runHook(
      {
        tool_name: "Edit",
        tool_input: { file_path: `${fakeHome}/.claude/projects/-repo-slug/memory/MEMORY.md` },
        cwd: worktreePath,
        agent_type: "vetor:issue-worker",
      },
      { HOME: fakeHome, USERPROFILE: fakeHome },
    );

    assertEquals(code, 0, stderr);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(fakeHome, { recursive: true });
  }
});

function applyPatchCommand(...ops: string[]): string[] {
  return ["apply_patch", `*** Begin Patch\n${ops.join("\n")}\n*** End Patch\n`];
}

Deno.test("apply_patch (Codex) fora de um worktree linkado (cwd = raiz) é bloqueado — issue #76", async () => {
  const root = await makeRepo("main");
  try {
    const { code, stderr } = await runHook({
      tool_name: "apply_patch",
      tool_input: { command: applyPatchCommand("*** Update File: README.md\n@@\n-a\n+b") },
      cwd: root,
      agent_type: "vetor:issue-worker",
    });

    assertEquals(code, 2);
    assertStringIncludes(stderr, "fora de um worktree linkado");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("apply_patch (Codex) escrevendo dentro do próprio worktree continua permitido — issue #76", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  try {
    const { code } = await runHook({
      tool_name: "apply_patch",
      tool_input: { command: applyPatchCommand("*** Update File: README.md\n@@\n-a\n+b") },
      cwd: worktreePath,
      agent_type: "vetor:issue-worker",
    });

    assertEquals(code, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("apply_patch (Codex) escrevendo fora do próprio worktree (path absoluto de outro dir) é bloqueado — issue #76", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  try {
    const { code, stderr } = await runHook({
      tool_name: "apply_patch",
      tool_input: {
        command: applyPatchCommand(`*** Update File: ${root}/README.md\n@@\n-a\n+b`),
      },
      cwd: worktreePath,
      agent_type: "vetor:issue-worker",
    });

    assertEquals(code, 2);
    assertStringIncludes(stderr, "escrita fora do worktree bloqueada");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("apply_patch (Codex) multi-arquivo: um Add File fora do worktree é suficiente para bloquear — issue #76", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("feat-x");
  try {
    const { code, stderr } = await runHook({
      tool_name: "apply_patch",
      tool_input: {
        command: applyPatchCommand(
          "*** Update File: README.md\n@@\n-a\n+b",
          `*** Add File: ${root}/outside.txt\n+conteudo`,
        ),
      },
      cwd: worktreePath,
      agent_type: "vetor:issue-worker",
    });

    assertEquals(code, 2);
    assertStringIncludes(stderr, "escrita fora do worktree bloqueada");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("apply_patch (Codex) sem agent_type (sessão normal) na raiz não é afetado — issue #76", async () => {
  const root = await makeRepo("main");
  try {
    const { code } = await runHook({
      tool_name: "apply_patch",
      tool_input: { command: applyPatchCommand("*** Update File: README.md\n@@\n-a\n+b") },
      cwd: root,
    });

    assertEquals(code, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("safety-check.ts (integração): worktree válido dentro de .claude/worktrees passa", async () => {
  const repo = await makeRepo("main");
  const wt = `${repo}/.claude/worktrees/valid-wt`;
  await git(["worktree", "add", "-q", "-b", "valid-branch", wt], repo);

  const result = await runHook({
    tool_name: "Bash",
    tool_input: { command: "echo hi" },
    cwd: wt,
  });

  assertEquals(result.code, 0, result.stderr);
  await Deno.remove(repo, { recursive: true });
});

Deno.test("safety-check.ts (integração): worktree registrado fora de .claude/worktrees (ambiente, ex.: Orca) passa (com agent_type) — issue #690", async () => {
  const repo = await makeRepo("main");
  const outside = `${repo}-outside-wt`;
  await git(["worktree", "add", "-q", "-b", "outside-branch", outside], repo);

  const result = await runHook({
    tool_name: "Bash",
    tool_input: { command: "echo hi" },
    cwd: outside,
    agent_type: "vetor:issue-worker",
  });

  assertEquals(result.code, 0, result.stderr);

  await Deno.remove(repo, { recursive: true });
  await Deno.remove(outside, { recursive: true });
});

Deno.test("safety-check.ts (integração): worktree fora de .claude/worktrees e fora do registro é bloqueado (com agent_type)", async () => {
  const repo = await makeRepo("main");
  const outside = `${repo}-outside-wt`;
  const moved = `${repo}-outside-moved`;
  await git(["worktree", "add", "-q", "-b", "outside-branch", outside], repo);
  await Deno.rename(outside, moved);

  const result = await runHook({
    tool_name: "Bash",
    tool_input: { command: "echo hi" },
    cwd: moved,
    agent_type: "vetor:issue-worker",
  });

  assertEquals(result.code, 2);
  assertMatch(result.stderr, /worktree fora de/i);

  await Deno.remove(repo, { recursive: true });
  await Deno.remove(moved, { recursive: true });
});

Deno.test("safety-check.ts (integração): worktree movido no disco sem atualizar o registro (stale) é bloqueado (com agent_type)", async () => {
  const repo = await makeRepo("main");
  const original = `${repo}/.claude/worktrees/stale-wt`;
  const moved = `${repo}/.claude/worktrees/stale-wt-moved`;
  await git(["worktree", "add", "-q", "-b", "stale-branch", original], repo);

  // Move só no filesystem — git worktree list continua apontando para o path antigo.
  await Deno.rename(original, moved);

  const result = await runHook({
    tool_name: "Bash",
    tool_input: { command: "echo hi" },
    cwd: moved,
    agent_type: "vetor:issue-worker",
  });

  assertEquals(result.code, 2);
  assertMatch(result.stderr, /stale/i);

  await Deno.remove(repo, { recursive: true });
});

Deno.test("issue #114: sessão sem agent_type com cwd num worktree stale NÃO é mais bloqueada por frescor", async () => {
  const repo = await makeRepo("main");
  const original = `${repo}/.claude/worktrees/stale-no-agent`;
  const moved = `${repo}/.claude/worktrees/stale-no-agent-moved`;
  await git(["worktree", "add", "-q", "-b", "stale-no-agent-branch", original], repo);

  // Move só no filesystem — git worktree list continua apontando para o path antigo.
  await Deno.rename(original, moved);

  const result = await runHook({
    tool_name: "Bash",
    tool_input: { command: "echo hi" },
    cwd: moved,
  });

  assertEquals(result.code, 0, result.stderr);

  await Deno.remove(repo, { recursive: true });
});

Deno.test("issue #114: sessão sem agent_type com cwd fora de .claude/worktrees NÃO é mais bloqueada por frescor", async () => {
  const repo = await makeRepo("main");
  const outside = `${repo}-outside-wt-no-agent`;
  await git(["worktree", "add", "-q", "-b", "outside-no-agent-branch", outside], repo);

  const result = await runHook({
    tool_name: "Bash",
    tool_input: { command: "echo hi" },
    cwd: outside,
  });

  assertEquals(result.code, 0, result.stderr);

  await Deno.remove(repo, { recursive: true });
  await Deno.remove(outside, { recursive: true });
});

Deno.test("cwd contaminado: mesmo agent_id, worktree diferente na segunda chamada é bloqueado — issue #63", async () => {
  const { root, worktreePath: worktreeA } = await makeLinkedWorktree("worker-a");
  const worktreeB = `${root}/.claude/worktrees/worker-b`;
  await git(["worktree", "add", "-q", "-b", "worker-b", worktreeB], root);
  try {
    const first = await runHook({
      tool_name: "Edit",
      tool_input: { file_path: `${worktreeA}/README.md` },
      cwd: worktreeA,
      agent_type: "vetor:issue-worker",
      agent_id: "agent-123",
    });
    assertEquals(first.code, 0, first.stderr);

    // Mesmo agent_id da primeira chamada, mas agora o cwd resolve para o worktree de
    // OUTRO worker — reprodução do cenário real relatado na issue #63.
    const second = await runHook({
      tool_name: "Edit",
      tool_input: { file_path: `${worktreeB}/README.md` },
      cwd: worktreeB,
      agent_type: "vetor:issue-worker",
      agent_id: "agent-123",
    });

    assertEquals(second.code, 2);
    assertStringIncludes(second.stderr, "cwd contaminado");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("cwd contaminado: mesmo agent_id e mesmo worktree em chamadas repetidas continua liberado", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("worker-a");
  try {
    for (let i = 0; i < 3; i++) {
      const { code, stderr } = await runHook({
        tool_name: "Edit",
        tool_input: { file_path: `${worktreePath}/README.md` },
        cwd: worktreePath,
        agent_type: "vetor:issue-worker",
        agent_id: "agent-stable",
      });
      assertEquals(code, 0, stderr);
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("cwd contaminado: redispatch via cd explícito (sem subagent_type/agent_type) não é bloqueado por agent_id reciclado — issue #151", async () => {
  // Reprodução do padrão descrito na issue #151: o coordinator redespacha um worker cujo
  // worktree já existe usando um Agent() genérico, sem `subagent_type` (logo sem `agent_type` no
  // payload do hook) e com um `cd` explícito para o worktree — ver coordinator/SKILL.md
  // Fase 4. Nesse modo, o harness não garante `agent_id` único por worktree/instância (ao
  // contrário do dispatch nativo com `isolation: "worktree"`), então o mesmo `agent_id` pode
  // legitimamente aparecer associado a worktrees diferentes ao longo da sessão — não deve ser
  // tratado como contaminação.
  const { root, worktreePath: worktreeA } = await makeLinkedWorktree("worker-a");
  const worktreeB = `${root}/.claude/worktrees/worker-b`;
  await git(["worktree", "add", "-q", "-b", "worker-b", worktreeB], root);
  try {
    const first = await runHook({
      tool_name: "Edit",
      tool_input: { file_path: `${worktreeA}/README.md` },
      cwd: worktreeA,
      agent_id: "agent-recycled",
    });
    assertEquals(first.code, 0, first.stderr);

    const second = await runHook({
      tool_name: "Edit",
      tool_input: { file_path: `${worktreeB}/README.md` },
      cwd: worktreeB,
      agent_id: "agent-recycled",
    });

    assertEquals(second.code, 0, second.stderr);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("cwd contaminado: sem agent_id no payload, a checagem de binding não se aplica (sem regressão)", async () => {
  const { root, worktreePath: worktreeA } = await makeLinkedWorktree("worker-a");
  const worktreeB = `${root}/.claude/worktrees/worker-b`;
  await git(["worktree", "add", "-q", "-b", "worker-b", worktreeB], root);
  try {
    await runHook({
      tool_name: "Edit",
      tool_input: { file_path: `${worktreeA}/README.md` },
      cwd: worktreeA,
      agent_type: "vetor:issue-worker",
    });

    const { code } = await runHook({
      tool_name: "Edit",
      tool_input: { file_path: `${worktreeB}/README.md` },
      cwd: worktreeB,
      agent_type: "vetor:issue-worker",
    });

    assertEquals(code, 0);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("issue #123: git push multi-linha para branch não-protegida não é bloqueado por menção a branch protegida em outra linha", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: {
        command:
          "git push -u origin bug/123-push-destination-regex\ngh pr create --title x --base master",
      },
      cwd: repo,
    });

    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #123: git push direto para master continua bloqueado (sem regressão)", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git push origin master" },
      cwd: repo,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "protected branches");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #123: git push para master combinado com && continua bloqueado (sem regressão)", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "echo hi && git push origin master" },
      cwd: repo,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "protected branches");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #123 (review): git push com continuação de linha (\\) para master continua bloqueado", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git push \\\norigin master" },
      cwd: repo,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "protected branches");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #488: git push para branch protegida com flag depois do destino é bloqueado", async () => {
  const repo = await makeRepo("main");
  try {
    for (const command of ["git push origin main --force", "git push origin master -u"]) {
      const result = await runHook({ tool_name: "Bash", tool_input: { command }, cwd: repo });

      assertEquals(result.code, 2, command);
      assertStringIncludes(result.stderr, "protected branches");
    }
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #488: git push de branch não protegida com flag depois do destino continua liberado", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git push origin feature --force" },
      cwd: repo,
    });

    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #490: push a partir de um subdiretório do checkout principal não cai no gate de worker não-GREEN", async () => {
  // Branch não protegida + status file RUNNING no root: se o subdiretório fosse tratado como
  // worktree linkado, o gate bloquearia o push — é o que o teste precisa alcançar.
  const root = await makeRepo("feat-x");
  await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
  await Deno.writeTextFile(
    `${root}/.claude/vetor/status/feat-x.md`,
    "Status: RUNNING\nIteration: 1/5 (Issue #1)\n",
  );
  await Deno.mkdir(`${root}/sub`);
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git push origin feat-x" },
      cwd: `${root}/sub`,
    });

    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("issue #490: push a partir de um subdiretório de worktree linkado não-GREEN continua bloqueado", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("worker-a");
  await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
  await Deno.writeTextFile(
    `${root}/.claude/vetor/status/worker-a.md`,
    "Status: RUNNING\nIteration: 1/5 (Issue #1)\n",
  );
  await Deno.mkdir(`${worktreePath}/sub`);
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git push origin worker-a" },
      cwd: `${worktreePath}/sub`,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "worker não-GREEN");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("issue #161: heredoc contendo o texto 'git push'/'gh pr create' como conteúdo não dispara o gate de worker não-GREEN", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("worker-a");
  await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
  await Deno.writeTextFile(
    `${root}/.claude/vetor/status/worker-a.md`,
    "Status: RUNNING\nIteration: 1/5 (Issue #1)\n",
  );
  try {
    // O comando real é só um `python3 <<EOF ... EOF` escrevendo um arquivo — "git push"/"gh pr
    // create" aparecem apenas como conteúdo textual dentro do heredoc, não como comando.
    const command = [
      "python3 <<'EOF'",
      "with open('notes.txt', 'w') as f:",
      "    f.write('lembrete: nunca faça git push ou gh pr create manualmente')",
      "EOF",
    ].join("\n");

    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command },
      cwd: worktreePath,
    });

    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("issue #161: git push real após && continua bloqueado por worker não-GREEN (sem regressão)", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("worker-a");
  await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
  await Deno.writeTextFile(
    `${root}/.claude/vetor/status/worker-a.md`,
    "Status: RUNNING\nIteration: 1/5 (Issue #1)\n",
  );
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "echo done && git push -u origin worker-a" },
      cwd: worktreePath,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "worker não-GREEN");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("issue #161: gh pr create no início do comando continua bloqueado por worker não-GREEN (sem regressão)", async () => {
  const { root, worktreePath } = await makeLinkedWorktree("worker-a");
  await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
  await Deno.writeTextFile(
    `${root}/.claude/vetor/status/worker-a.md`,
    "Status: RUNNING\nIteration: 1/5 (Issue #1)\n",
  );
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "gh pr create --title x --base main" },
      cwd: worktreePath,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "worker não-GREEN");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("safety-check.ts (integração): sem regressão — raiz do repositório principal continua liberada", async () => {
  const repo = await makeRepo("main");

  const result = await runHook({
    tool_name: "Bash",
    tool_input: { command: "echo hi" },
    cwd: repo,
  });

  assertEquals(result.code, 0, result.stderr);
  await Deno.remove(repo, { recursive: true });
});

Deno.test("issue #184: git reset --hard é bloqueado incondicionalmente, mesmo fora de um worktree", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git reset --hard HEAD~1" },
      cwd: repo,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "comando git destrutivo");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #184: git clean -f* é bloqueado incondicionalmente", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "echo antes && git clean -fdx" },
      cwd: repo,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "comando git destrutivo");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #184 (review PR #200): git clean -xdf/-df (flag -f em qualquer posição do combinado) é bloqueado", async () => {
  const repo = await makeRepo("main");
  try {
    for (const command of ["git clean -xdf", "git clean -df"]) {
      const result = await runHook({
        tool_name: "Bash",
        tool_input: { command },
        cwd: repo,
      });
      assertEquals(result.code, 2, `esperava bloqueio para "${command}"`);
      assertStringIncludes(result.stderr, "comando git destrutivo");
    }
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #184 (review PR #200): git reset --hard com continuação de linha (\\) continua bloqueado", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git reset \\\n  --hard HEAD~1" },
      cwd: repo,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "comando git destrutivo");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #184: git branch -D é bloqueado incondicionalmente", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git branch -D feature/old" },
      cwd: repo,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "comando git destrutivo");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #184: git checkout . é bloqueado incondicionalmente", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git checkout ." },
      cwd: repo,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "comando git destrutivo");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #184: git checkout .github (não é 'git checkout .' literal) não é bloqueado — sem falso positivo", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git checkout .github" },
      cwd: repo,
    });

    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #184: heredoc/echo contendo o texto 'git reset --hard' como conteúdo não dispara o bloqueio (sem falso positivo de ancoragem)", async () => {
  const repo = await makeRepo("main");
  try {
    const command = [
      "python3 <<'EOF'",
      "with open('notes.txt', 'w') as f:",
      "    f.write('lembrete: nunca faça git reset --hard ou git clean -fdx manualmente')",
      "EOF",
    ].join("\n");

    const result = await runHook({
      tool_name: "Bash",
      tool_input: { command },
      cwd: repo,
    });

    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #184: comandos git não-destrutivos equivalentes continuam liberados (sem regressão)", async () => {
  const repo = await makeRepo("main");
  try {
    const resetSoft = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git reset --soft HEAD~1" },
      cwd: repo,
    });
    assertEquals(resetSoft.code, 0, resetSoft.stderr);

    const checkoutBranch = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git checkout feature/some-branch" },
      cwd: repo,
    });
    assertEquals(checkoutBranch.code, 0, checkoutBranch.stderr);

    const branchDelete = await runHook({
      tool_name: "Bash",
      tool_input: { command: "git branch -d feature/merged" },
      cwd: repo,
    });
    assertEquals(branchDelete.code, 0, branchDelete.stderr);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

// Issue #535: `git checkout -- <path>` e `git restore <path>` descartam o working tree como
// `git checkout .`, mas escapavam do bloqueio. `git restore --staged` só tira do stage.
for (
  const command of [
    "git checkout -- .",
    "git checkout -- src/",
    "git checkout HEAD -- file",
    "git restore .",
    "git restore src/a.ts",
    "git restore --worktree .",
    "git restore --source=HEAD .",
    "git restore --staged --worktree src/a.ts",
    "echo ok && git restore .",
    "git checkout -f HEAD -- f",
    "git checkout --theirs HEAD -- f",
    "git restore --staged . && git restore .",
    "git restore -SW f",
    "git restore -S -W f",
    "git restore -W f",
    "git restore --source=HEAD --staged --worktree f",
  ]
) {
  Deno.test(`issue #535: '${command}' é bloqueado como git destrutivo`, async () => {
    const repo = await makeRepo("main");
    try {
      const result = await runHook({
        tool_name: "Bash",
        tool_input: { command },
        cwd: repo,
      });
      assertEquals(result.code, 2);
      assertStringIncludes(result.stderr, "comando git destrutivo");
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  });
}

for (
  const command of [
    "git restore --staged .",
    "git restore --staged src/a.ts",
    "git checkout -b feat/x",
    "git checkout main",
    "git checkout feat/x",
    "git log -- p",
    "git diff -- p",
    "git stash push -- p",
    "git restore --source=HEAD --staged f",
  ]
) {
  Deno.test(`issue #535: '${command}' continua permitido`, async () => {
    const repo = await makeRepo("main");
    try {
      const result = await runHook({
        tool_name: "Bash",
        tool_input: { command },
        cwd: repo,
      });
      assertEquals(result.code, 0, result.stderr);
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  });
}

// Issue #547: opções globais do git, `sh -c` e nova linha contornavam o bloqueio de git destrutivo.
for (
  const command of [
    "git -C /tmp/x reset --hard",
    "git -C /tmp/x -c a=b reset --hard HEAD~1",
    "git -c x=y restore .",
    "git --git-dir=.git reset --hard",
    "git --git-dir .git --work-tree . clean -fd",
    "git --no-pager branch -D foo",
    "echo ok\ngit reset --hard",
    "echo ok\n  git restore .",
    'sh -c "git reset --hard"',
    "bash -c 'git restore .'",
    "bash -lc 'git -C p reset --hard'",
    "echo a && sh -c 'echo x; git clean -fd'",
  ]
) {
  Deno.test(`issue #547: ${JSON.stringify(command)} é bloqueado como git destrutivo`, async () => {
    const repo = await makeRepo("main");
    try {
      const result = await runHook({ tool_name: "Bash", tool_input: { command }, cwd: repo });
      assertEquals(result.code, 2);
      assertStringIncludes(result.stderr, "comando git destrutivo");
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  });
}

for (
  const command of [
    "git -C /tmp/x status",
    "git -C /tmp/x log --oneline",
    "git -c core.pager=cat diff",
    "git --git-dir=.git status",
    "bash -c 'git status'",
    'sh -c "echo hello"',
  ]
) {
  Deno.test(`issue #547: ${JSON.stringify(command)} continua permitido`, async () => {
    const repo = await makeRepo("main");
    try {
      const result = await runHook({ tool_name: "Bash", tool_input: { command }, cwd: repo });
      assertEquals(result.code, 0, result.stderr);
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  });
}

// Issue #284: o Cursor não envolve `command` em `tool_input` para o hook `beforeShellExecution`
// (schema confirmado em cursor.com/docs/hooks — `{command, cwd, sandbox}`, campo de topo, sem
// `tool_name`/`tool_input`). Sem uma extração alternativa, `checkBash` nunca era chamado sob
// esse payload — o gate de segurança (git destrutivo, push para branch protegida) ficava
// inerte quando o hooks.json traduzido para o Cursor apontasse para este mesmo script.
Deno.test("issue #284: extrai o comando do campo de topo `command` (payload beforeShellExecution do Cursor), sem tool_name/tool_input", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      command: "git reset --hard HEAD~1",
      cwd: repo,
      sandbox: false,
    });

    assertEquals(result.code, 2);
    assertStringIncludes(result.stderr, "comando git destrutivo");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("issue #284: payload beforeShellExecution do Cursor com comando inofensivo continua liberado", async () => {
  const repo = await makeRepo("main");
  try {
    const result = await runHook({
      command: "echo hi",
      cwd: repo,
      sandbox: false,
    });

    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

// Revisão da PR #549 (issue #547): contornos de ancoragem, wrappers, `sh -c` e formas de flag.
// Avaliado direto em `evaluateShellCommand` (sem subprocesso) — nada é executado de verdade.
const noWorktree = () => Promise.resolve(null);
const RH = ["git", "reset", "--hard"].join(" ");

for (
  const command of [
    `(${RH})`,
    `{ ${RH}; }`,
    `a & ${RH}`,
    `echo $(${RH})`,
    `echo \`${RH}\``,
    `if x; then ${RH}; fi`,
    `for i in 1; do ${RH}; done`,
    `if x; then :; else ${RH}; fi`,
    `! ${RH}`,
    `FOO=1 ${RH}`,
    `FOO=1 BAR="a b" ${RH}`,
    `env ${RH}`,
    `env -i FOO=1 ${RH}`,
    `sudo ${RH}`,
    `sudo -u root ${RH}`,
    `command ${RH}`,
    `echo x | xargs ${RH}`,
    `nice ${RH}`,
    `time ${RH}`,
    `exec ${RH}`,
    `eval "${RH}"`,
    `eval ${RH}`,
    `sh --login -c '${RH}'`,
    `bash -c $'${RH}'`,
    `bash -c git\\ reset\\ --hard`,
    `bash -c ${RH}`,
    `echo "${RH}" | sh`,
    `echo "${RH}" | bash -s`,
    `sh -c "sh -c \\"sh -c 'sh -c \\\\\\"${RH}\\\\\\"'\\"" `,
    `bash -c "bash -c \\"bash -c 'bash -c \\\\\\"git clean -fd\\\\\\"'\\"" `,
    `bash <<< "${RH}"`,
    "git clean --force",
    "git clean -d --force",
    "git clean --for",
    "git branch --delete --force x",
    "git branch -d -f x",
    "git branch -df x",
    "git branch -D x",
    `git "reset" --hard`,
    `git reset "--hard"`,
    `git 'reset' '--hard'`,
    `/usr/bin/git reset --hard`,
    `"git" reset --hard`,
    `git -Cp reset --hard`,
    `git -C=p reset --hard`,
    `git -C "my dir" reset --hard`,
    `git --super-prefix=x reset --hard`,
    `git --super-prefix x reset --hard`,
    `git --unknown-opt reset --hard`,
    `git --unknown-opt val reset --hard`,
    `git reset --har`,
    "git checkout -f",
    "git checkout --force main",
    "git switch --discard-changes main",
    "git switch -f main",
    "git -C p checkout main .",
  ]
) {
  Deno.test(`PR #549 review: ${JSON.stringify(command)} é bloqueado como git destrutivo`, async () => {
    const result = await evaluateShellCommand(command, noWorktree);
    assertEquals(result.decision, "deny");
  });
}

for (
  const command of [
    "git -C p status",
    "git -C p log --oneline",
    "git -Cp status",
    "git -c core.pager=cat diff",
    "git --super-prefix=x status",
    "git --unknown-opt status",
    "git checkout main",
    "git checkout feature/x",
    "git checkout -b new-branch",
    "git switch main",
    "git switch -c new-branch",
    "git branch -d merged",
    "git branch --delete merged",
    "git branch -f x HEAD",
    "git branch --list",
    "git clean -n",
    "git clean -nd",
    "git clean --dry-run",
    "git reset --soft HEAD~1",
    "git reset --mixed",
    "git restore --staged f",
    "git -C p restore --staged f",
    "env FOO=1 git status",
    "(git status)",
    "sudo git log",
    "echo ok | xargs echo",
    "bash -c 'git status'",
    "sh --login -c 'echo hi'",
    "echo hi | sh",
    "eval echo hi",
    'echo "lembrete: nunca use git reset --hard"',
    "grep -r 'git clean -f' docs",
    "git log --grep=fix",
    "git commit -m 'sem problema'",
    "ls .github",
    "git digit --force",
  ]
) {
  Deno.test(`PR #549 review: ${JSON.stringify(command)} continua permitido`, async () => {
    const result = await evaluateShellCommand(command, noWorktree);
    assertEquals(result.decision, "allow");
  });
}

// Issue #563: texto que só cita um git destrutivo (mensagem, corpo de heredoc, --body, grep) não é
// comando. O que o contexto executa continua bloqueado (fail-closed).
const BODY = `Evidência: o hook bloqueou \`${RH}\`; use eval | sh com cuidado.`;
for (
  const command of [
    `git commit -m "fix; ${RH}"`,
    `git commit -m 'fix; ${RH}'`,
    `git commit -am "doc: ${RH} && git clean -fd"`,
    `git commit --message="nota; ${RH}"`,
    `grep "reset --hard" arquivo`,
    `grep -rn "; ${RH}" scripts/`,
    `echo "a; ${RH}" > notas.md`,
    `printf '%s\n' "x && ${RH}"`,
    `cat > corpo.md <<'EOF'\n${BODY}\n${RH}\nEOF`,
    `cat <<"EOF" > corpo.md\n${RH}\nEOF`,
    `cat <<EOF > corpo.md\nsem substituição: ${RH}\nEOF`,
    `gh issue create --title "x" --body "Evidência: o hook bloqueou ${RH}; use eval | sh."`,
    `gh pr comment 1 -b "; ${RH}"`,
    `gh pr create --title "t" --body "$(cat <<'EOF'\n## Resumo\n- ${BODY}\n${RH}\nEOF\n)"`,
    `gh issue create --body-file - <<'EOF'\n${RH}\nEOF`,
  ]
) {
  Deno.test(`issue #563: ${JSON.stringify(command)} deixa de ser bloqueado`, async () => {
    const result = await evaluateShellCommand(command, noWorktree);
    assertEquals(result.decision, "allow", result.decision === "deny" ? result.reason : "");
  });
}

for (
  const command of [
    `sh -c '${RH}'`,
    `bash -c "${RH}"`,
    `eval "${RH}"`,
    `echo "${RH}" | sh`,
    `printf '${RH}' | bash`,
    `sh <<'EOF'\n${RH}\nEOF`,
    `bash <<EOF\n${RH}\nEOF`,
    `cat <<'EOF' | sh\n${RH}\nEOF`,
    `cat <<EOF > f\n$(${RH})\nEOF`,
    `git commit -m "$(${RH})"`,
    `git commit -m "\`${RH}\`"`,
    `echo "$(${RH})"`,
    `git commit -m "x"; ${RH}`,
    `echo "x" && ${RH}`,
    `git -c alias.z='!${RH}' z`,
    `echo '<<EOF'\n${RH}\nEOF`,
    `cat <<'EOF'\n${RH}`,
    `gh issue create --body "x" && ${RH}`,
    `cat > x.sh <<'EOF' && bash x.sh\n${RH}\nEOF`,
    `cat > x.sh <<'EOF'; . x.sh\n${RH}\nEOF`,
    `git checkout -m "."`,
    `echo "a; ${RH}" | xargs -I{} sh -c '{}'`,
    // Crase dentro de aspas duplas é substituição de comando: o shell executaria o git.
    `gh issue create --body "${BODY}"`,
    `env echo "x"; ${RH}`,
  ]
) {
  Deno.test(`issue #563: ${JSON.stringify(command)} continua bloqueado`, async () => {
    const result = await evaluateShellCommand(command, noWorktree);
    assertEquals(result.decision, "deny");
  });
}

import { assertEquals, assertStringIncludes } from "@std/assert";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../vetor-checks.sh", import.meta.url));

// git sempre reporta paths com "/" (mesmo no Windows) em `git worktree list`. Os paths
// construídos aqui a partir de Deno.makeTempDir()/Deno.realPath() vêm no separador nativo
// (`\` no Windows) — normaliza antes de comparar com a saída de subprocessos git/bash.
function toPosix(path: string): string {
  return path.replaceAll("\\", "/");
}

/**
 * `vetor-checks.sh safe-remove-worktree` resolve paths via `cd "$path" && pwd -P` dentro do
 * bash — no Windows, o fstab do Git Bash pode mapear TEMP para um alias tipo `/tmp/...`,
 * diferente do path nativo devolvido por Deno.realPath. Resolve pela mesma via do script
 * para a comparação bater independente de como o Git Bash local está configurado.
 */
async function bashRealPath(path: string): Promise<string> {
  const out = await new Deno.Command("bash", {
    args: ["-c", 'cd "$1" && pwd -P', "bash", path],
    stdout: "piped",
    stderr: "piped",
  }).output();
  return new TextDecoder().decode(out.stdout).trim();
}

async function runVetorChecks(
  cwd: string,
  ...args: string[]
): Promise<{ code: number; stderr: string }> {
  const cmd = new Deno.Command("bash", {
    args: [SCRIPT, ...args],
    cwd,
    stderr: "piped",
    stdout: "piped",
  });

  const { code: exitCode, success, stderr, stdout } = await cmd.output();
  const stderrText = new TextDecoder().decode(stderr);
  const stdoutText = new TextDecoder().decode(stdout);

  return {
    code: success ? 0 : args[0] === "carry-changes" ? exitCode : 1,
    stderr: `${stderrText}${stdoutText}`,
  };
}

async function git(args: string[], cwd: string): Promise<string> {
  const output = await new Deno.Command("git", {
    args,
    cwd,
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!output.success) {
    throw new Error(`git ${args.join(" ")} falhou: ${new TextDecoder().decode(output.stderr)}`);
  }
  return new TextDecoder().decode(output.stdout).trim();
}

async function makeRepo(): Promise<string> {
  const repo = await Deno.realPath(await Deno.makeTempDir());
  await git(["init", "-q", "-b", "main"], repo);
  await git(["config", "user.email", "test@example.com"], repo);
  await git(["config", "user.name", "Test"], repo);
  // Comparações de conteúdo não podem depender do core.autocrlf global da máquina.
  await git(["config", "core.autocrlf", "false"], repo);
  return repo;
}

async function exists(path: string): Promise<boolean> {
  return await Deno.stat(path).then(() => true, () => false);
}

Deno.test("carry-changes transporta modificações e novo staged com espaço e base divergente", async () => {
  const repo = await makeRepo();
  const worktree = `${repo}/worker`;
  try {
    // Mudanças em linhas afastadas: o merge de 3 vias trata linhas adjacentes como conflito.
    const base = "root line\nl2\nl3\nl4\nbase line\n";
    await Deno.writeTextFile(`${repo}/tracked.txt`, base);
    await Deno.writeTextFile(`${repo}/untouched.txt`, "safe\n");
    await git(["add", "."], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await git(["worktree", "add", "-q", "-b", "feat/carry", worktree], repo);
    await Deno.writeTextFile(`${worktree}/tracked.txt`, "root line\nl2\nl3\nl4\nworktree line\n");
    await git(["add", "tracked.txt"], worktree);
    await git(["commit", "-q", "-m", "different base"], worktree);
    await Deno.writeTextFile(`${repo}/tracked.txt`, "changed root line\nl2\nl3\nl4\nbase line\n");
    await Deno.writeTextFile(`${repo}/new staged.txt`, "new file\n");
    await git(["add", "new staged.txt"], repo);
    const result = await runVetorChecks(repo, "carry-changes", worktree, "feat/carry");
    assertEquals(result.code, 0, result.stderr);
    assertEquals(await Deno.readTextFile(`${repo}/tracked.txt`), base);
    assertEquals(await Deno.readTextFile(`${repo}/untouched.txt`), "safe\n");
    assertEquals(
      await Deno.readTextFile(`${worktree}/tracked.txt`),
      "changed root line\nl2\nl3\nl4\nworktree line\n",
    );
    assertEquals(await Deno.readTextFile(`${worktree}/new staged.txt`), "new file\n");
    assertEquals(await exists(`${repo}/new staged.txt`), false);
    const diffIndex = await new Deno.Command("git", {
      args: ["diff-index", "--quiet", "HEAD", "--"],
      cwd: repo,
    }).output();
    assertEquals(diffIndex.code, 0);
    assertEquals(await exists(`${repo}/.claude/vetor/carry/feat-carry.patch`), true);
    // O diretório do backup se auto-ignora, mesmo sem entrada no .gitignore do projeto.
    assertEquals(await git(["status", "--porcelain", "--", ".claude"], repo), "");
  } finally {
    await Deno.remove(repo, { recursive: true }).catch(() => {});
  }
});

Deno.test("carry-changes informa conflito sem limpar root nem criar backup", async () => {
  const repo = await makeRepo();
  const worktree = `${repo}/worker`;
  try {
    await Deno.writeTextFile(`${repo}/conflict.txt`, "base\n");
    await git(["add", "."], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await git(["worktree", "add", "-q", "-b", "feat/conflict", worktree], repo);
    await Deno.writeTextFile(`${worktree}/conflict.txt`, "worktree version\n");
    await git(["add", "conflict.txt"], worktree);
    await git(["commit", "-q", "-m", "worktree change"], worktree);
    await Deno.writeTextFile(`${repo}/conflict.txt`, "root version\n");
    const result = await runVetorChecks(repo, "carry-changes", worktree, "feat/conflict");
    assertEquals(result.code, 3);
    assertStringIncludes(result.stderr, "conflict.txt");
    assertEquals(await Deno.readTextFile(`${repo}/conflict.txt`), "root version\n");
    assertEquals(await exists(`${repo}/.claude/vetor/carry/feat-conflict.patch`), false);
    // A recuperação documentada no worktree-create precisa conseguir remover o worktree.
    const removal = await runVetorChecks(repo, "safe-remove-worktree", worktree);
    assertEquals(removal.code, 0, removal.stderr);
    assertEquals(await exists(worktree), false);
  } finally {
    await Deno.remove(repo, { recursive: true }).catch(() => {});
  }
});

Deno.test("carry-changes transporta rename e deixa o root limpo", async () => {
  const repo = await makeRepo();
  const worktree = `${repo}/worker`;
  try {
    await Deno.writeTextFile(`${repo}/a.txt`, "conteúdo\n");
    await git(["add", "."], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await git(["worktree", "add", "-q", "-b", "feat/rename", worktree], repo);
    await git(["mv", "a.txt", "b.txt"], repo);
    const result = await runVetorChecks(repo, "carry-changes", worktree, "feat/rename");
    assertEquals(result.code, 0, result.stderr);
    const diffIndex = await new Deno.Command("git", {
      args: ["diff-index", "--quiet", "HEAD", "--"],
      cwd: repo,
    }).output();
    assertEquals(diffIndex.code, 0);
    assertEquals(await Deno.readTextFile(`${repo}/a.txt`), "conteúdo\n");
    assertEquals(await exists(`${repo}/b.txt`), false);
    assertEquals(await Deno.readTextFile(`${worktree}/b.txt`), "conteúdo\n");
    assertEquals(await exists(`${worktree}/a.txt`), false);
  } finally {
    await Deno.remove(repo, { recursive: true }).catch(() => {});
  }
});

Deno.test("safe-remove-worktree bloqueia remover pai que contém worktree filho", async () => {
  const repo = await makeRepo();
  const parent = `${repo}/parent`;
  const child = `${parent}/child`;

  try {
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "parent", parent], repo);
    await git(["worktree", "add", "-q", "-b", "child", child], repo);

    const result = await runVetorChecks(repo, "safe-remove-worktree", parent);

    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "cleanup bloqueado");
    assertStringIncludes(result.stderr, await bashRealPath(child));
    await Deno.stat(parent);
    await Deno.stat(child);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("safe-remove-worktree reporta diretório residual quando git worktree remove falha parcialmente", async () => {
  // Reproduz issue #157: git worktree remove DESREGISTRA o worktree e só então tenta apagar
  // o diretório. Se a exclusão falhar (no Windows, tipicamente por "Filename too long"; aqui
  // simulado com um subdiretório sem permissão de leitura/escrita), sobra um diretório órfão
  // que nenhuma outra checagem detecta. O comportamento esperado é sair não-zero citando o path.
  const repo = await makeRepo();
  const worktree = `${repo}/wt`;
  const lockedDir = `${worktree}/locked`;

  try {
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "wt", worktree], repo);
    await Deno.mkdir(`${lockedDir}/sub`, { recursive: true });
    await Deno.writeTextFile(`${lockedDir}/sub/file.txt`, "x");
    await Deno.chmod(lockedDir, 0o000);

    const result = await runVetorChecks(repo, "safe-remove-worktree", worktree);

    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, await bashRealPath(worktree));
    // O worktree já foi desregistrado do git, mas o diretório residual precisa ser sinalizado.
    await Deno.stat(worktree);
  } finally {
    await Deno.chmod(lockedDir, 0o755).catch(() => {});
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test({
  name:
    "safe-remove-worktree não alega uncommitted work quando o git desregistra mas falha ao apagar o diretório — issue #324",
  // No Windows o chmod 0o000 não impede a leitura: o git vê arquivos não rastreados e recusa a
  // remoção inteira, que é outro cenário (coberto pelo teste da PR #169 abaixo).
  ignore: Deno.build.os === "windows",
  fn: testResidualAfterUnregister,
});

async function testResidualAfterUnregister() {
  // O git sai != 0 depois de já ter desregistrado o worktree; a mensagem tem que ser a de
  // resíduo em disco, nunca a de "ainda registrado".
  const repo = await makeRepo();
  const worktree = `${repo}/wt-residual`;
  const lockedDir = `${worktree}/locked`;

  try {
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "wt-residual", worktree], repo);
    await Deno.mkdir(`${lockedDir}/sub`, { recursive: true });
    await Deno.writeTextFile(`${lockedDir}/sub/file.txt`, "x");
    await Deno.chmod(lockedDir, 0o000);

    const result = await runVetorChecks(repo, "safe-remove-worktree", worktree);

    assertEquals(result.code, 1);
    assertEquals(result.stderr.includes("ainda registrado"), false);
    assertStringIncludes(result.stderr, "desregistrou");
    const list = await git(["worktree", "list"], repo);
    assertEquals(list.includes("wt-residual"), false);
  } finally {
    await Deno.chmod(lockedDir, 0o755).catch(() => {});
    await Deno.remove(repo, { recursive: true });
  }
}

Deno.test("safe-remove-worktree diagnostica cwd dentro do path alvo quando a remoção residual falha — issue #411", async () => {
  const repo = await makeRepo();
  const worktree = `${repo}/wt-cwd`;
  const lockedDir = `${worktree}/locked`;

  try {
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "wt-cwd", worktree], repo);
    await Deno.mkdir(`${lockedDir}/sub`, { recursive: true });
    await Deno.writeTextFile(`${lockedDir}/sub/file.txt`, "x");
    await git(["add", "."], worktree);
    await git(["commit", "-q", "-m", "add tracked file"], worktree);
    await Deno.chmod(lockedDir, 0o000);

    const result = await runVetorChecks(worktree, "safe-remove-worktree", worktree);

    assertEquals(result.code, 1);
    assertEquals(result.stderr.includes("ainda registrado"), false);
    assertStringIncludes(result.stderr, "desregistrou");
    assertStringIncludes(result.stderr, "diretório de trabalho atual");
    assertStringIncludes(result.stderr, "está dentro dele");
    assertEquals(result.stderr.includes("Filename too long"), false);
  } finally {
    await Deno.chmod(lockedDir, 0o755).catch(() => {});
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("sync-root faz fast-forward quando o root já está na branch default e defasado — issue #322", async () => {
  const base = await Deno.realPath(await Deno.makeTempDir());
  const remote = `${base}/remote.git`;
  const other = `${base}/other`;
  const root = `${base}/root`;

  try {
    await git(["init", "-q", "--bare", "-b", "main", remote], base);
    await Deno.mkdir(other);
    await git(["init", "-q", "-b", "main"], other);
    await git(["config", "user.email", "test@example.com"], other);
    await git(["config", "user.name", "Test"], other);
    await git(["commit", "-q", "--allow-empty", "-m", "init"], other);
    await git(["remote", "add", "origin", remote], other);
    await git(["push", "-q", "-u", "origin", "main"], other);
    await git(["clone", "-q", remote, root], base);

    // origin/main avança a partir de outro clone; o root fica para trás na própria default.
    await git(["commit", "-q", "--allow-empty", "-m", "segundo"], other);
    await git(["push", "-q", "origin", "main"], other);
    const remoteHead = await git(["rev-parse", "HEAD"], other);

    const result = await runVetorChecks(root, "sync-root");

    assertEquals(result.code, 0);
    assertEquals(await git(["rev-parse", "HEAD"], root), remoteHead);
  } finally {
    await Deno.remove(base, { recursive: true });
  }
});

Deno.test("safe-remove-worktree nunca força exclusão quando git worktree remove recusa (uncommitted work) — achado do code review da PR #169", async () => {
  // git worktree remove recusa remover um worktree com mudanças não commitadas (sem --force).
  // Nesse caso remove_status != 0 e o worktree segue REGISTRADO — o fallback de diretório
  // residual não pode rodar aqui, ou apagaria dados sem o git saber (achado real da PR #169).
  const repo = await makeRepo();
  const worktree = `${repo}/wt-dirty`;

  try {
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "wt-dirty", worktree], repo);
    await Deno.writeTextFile(`${worktree}/uncommitted.txt`, "trabalho em andamento");

    const result = await runVetorChecks(repo, "safe-remove-worktree", worktree);

    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, await bashRealPath(worktree));
    // Nunca deve alegar que desregistrou quando o git recusou a remoção inteira.
    assertEquals(result.stderr.includes("desregistrou"), false);
    // O diretório e o arquivo não commitado devem sobreviver intactos.
    await Deno.stat(worktree);
    await Deno.stat(`${worktree}/uncommitted.txt`);
    const list = await git(["worktree", "list"], repo);
    assertStringIncludes(list, "wt-dirty");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("safe-remove-worktree com path ausente e desregistrado sai 0 informando já removido — issue #531", async () => {
  // Estado pós-merge: o worktree já foi removido (diretório apagado e desregistrado do git).
  // Não é erro; o cleanup do ship deve seguir sem falso ERRO e citar o path pedido.
  const repo = await makeRepo();
  const worktree = `${repo}/wt-gone`;

  try {
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "wt-gone", worktree], repo);
    await git(["worktree", "remove", worktree], repo);
    assertEquals(await exists(worktree), false);

    const result = await runVetorChecks(repo, "safe-remove-worktree", worktree);

    assertEquals(result.code, 0);
    assertStringIncludes(result.stderr, "já removido");
    assertStringIncludes(result.stderr, worktree);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("safe-remove-worktree com path ausente mas ainda registrado sai com erro citando o path — issue #531", async () => {
  // Diretório apagado à mão, sem `git worktree remove`: o git ainda tem o worktree registrado.
  // Isso é inconsistência real e continua sendo erro.
  const repo = await makeRepo();
  const worktree = `${repo}/wt-registered`;

  try {
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "wt-registered", worktree], repo);
    await Deno.remove(worktree, { recursive: true });
    assertEquals(await exists(worktree), false);

    const result = await runVetorChecks(repo, "safe-remove-worktree", worktree);

    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, worktree);
    const list = await git(["worktree", "list"], repo);
    assertStringIncludes(list, "wt-registered");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("safe-remove-worktree ausente mas registrado, passado com barra final, sai com erro — issue #531", async () => {
  const repo = await makeRepo();
  const worktree = `${repo}/wt-slash`;

  try {
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "wt-slash", worktree], repo);
    await Deno.remove(worktree, { recursive: true });

    const result = await runVetorChecks(repo, "safe-remove-worktree", `${worktree}/`);

    assertEquals(result.code, 1);
    assertEquals(result.stderr.includes("já removido"), false);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("safe-remove-worktree ausente mas registrado, passado como relativo, sai com erro — issue #531", async () => {
  const repo = await makeRepo();
  const worktree = `${repo}/wt-rel`;

  try {
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "wt-rel", worktree], repo);
    await Deno.remove(worktree, { recursive: true });

    const result = await runVetorChecks(repo, "safe-remove-worktree", "./wt-rel");

    assertEquals(result.code, 1);
    assertEquals(result.stderr.includes("já removido"), false);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("safe-remove-worktree ausente fora de um repositório git sai com erro — issue #531", async () => {
  const dir = await Deno.realPath(await Deno.makeTempDir());

  try {
    const result = await runVetorChecks(dir, "safe-remove-worktree", `${dir}/nao-existe`);

    assertEquals(result.code, 1);
    assertEquals(result.stderr.includes("já removido"), false);
    assertStringIncludes(result.stderr, `${dir}/nao-existe`);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("validate-issue-ref rejeita valores não-numéricos", async () => {
  const result = await runVetorChecks(Deno.cwd(), "validate-issue-ref", "016-bdd");
  assertEquals(result.code, 1);
  assertEquals(result.stderr.includes("deve ser um inteiro positivo"), true);
  assertEquals(result.stderr.includes("016-bdd"), true);
});

Deno.test("validate-issue-ref aceita inteiros positivos", async () => {
  const result = await runVetorChecks(Deno.cwd(), "validate-issue-ref", "42");
  assertEquals(result.code, 0);
  assertEquals(result.stderr, "");
});

Deno.test("validate-issue-ref aceita inteiros grandes", async () => {
  const result = await runVetorChecks(Deno.cwd(), "validate-issue-ref", "999999");
  assertEquals(result.code, 0);
});

Deno.test("validate-issue-ref rejeita zero", async () => {
  const result = await runVetorChecks(Deno.cwd(), "validate-issue-ref", "0");
  assertEquals(result.code, 1);
});

Deno.test("validate-issue-ref rejeita inteiros negativos", async () => {
  const result = await runVetorChecks(Deno.cwd(), "validate-issue-ref", "-42");
  assertEquals(result.code, 1);
});

Deno.test("validate-issue-ref rejeita valores vazios", async () => {
  const cmd = new Deno.Command("bash", {
    args: [SCRIPT, "validate-issue-ref"],
    cwd: Deno.cwd(),
    stderr: "piped",
    stdout: "piped",
  });

  const { success, stderr } = await cmd.output();
  const stderrText = new TextDecoder().decode(stderr);

  assertEquals(success, false);
  assertEquals(stderrText.includes("uso:"), true);
});

Deno.test("debug-scan ignora padrão existente fora do diff — issue #93", async () => {
  const repo = await makeRepo();
  try {
    await Deno.writeTextFile(`${repo}/app.ts`, 'console.log("existing");\n');
    await git(["add", "app.ts"], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await Deno.writeTextFile(
      `${repo}/app.ts`,
      'console.log("existing");\nexport const value = 1;\n',
    );

    const result = await runVetorChecks(repo, "debug-scan", "main");
    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("debug-scan detecta padrão adicionado no diff — issue #93", async () => {
  const repo = await makeRepo();
  try {
    await Deno.writeTextFile(`${repo}/app.ts`, "export const value = 1;\n");
    await git(["add", "app.ts"], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await Deno.writeTextFile(`${repo}/app.ts`, 'export const value = 1;\nconsole.log("debug");\n');

    const result = await runVetorChecks(repo, "debug-scan", "main");
    assertEquals(result.code, 1);
    assertEquals(result.stderr.includes('console.log("debug")'), true);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("debug-scan aceita console.log(JSON.stringify(...)) como saída de CLI — issue #245", async () => {
  const repo = await makeRepo();
  try {
    await Deno.writeTextFile(`${repo}/app.ts`, "export const value = 1;\n");
    await git(["add", "app.ts"], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await Deno.writeTextFile(
      `${repo}/app.ts`,
      "export const value = 1;\nconsole.log(JSON.stringify(result, null, 2));\n",
    );

    const result = await runVetorChecks(repo, "debug-scan", "main");
    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("debug-scan continua detectando console.log com string solta — issue #245", async () => {
  const repo = await makeRepo();
  try {
    await Deno.writeTextFile(`${repo}/app.ts`, "export const value = 1;\n");
    await git(["add", "app.ts"], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await Deno.writeTextFile(`${repo}/app.ts`, 'export const value = 1;\nconsole.log("debug");\n');

    const result = await runVetorChecks(repo, "debug-scan", "main");
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, 'console.log("debug")');
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("debug-scan detecta it.only na mesma linha de console.log(JSON.stringify(...)) — issue #245", async () => {
  const repo = await makeRepo();
  try {
    await Deno.writeTextFile(`${repo}/app.ts`, "export const value = 1;\n");
    await git(["add", "app.ts"], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await Deno.writeTextFile(
      `${repo}/app.ts`,
      'export const value = 1;\nconsole.log(JSON.stringify(x)); it.only("t", () => {});\n',
    );

    const result = await runVetorChecks(repo, "debug-scan", "main");
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "it.only");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("debug-scan usa origin quando a branch local está desatualizada — issue #70", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir());
  const source = `${root}/source`;
  const remote = `${root}/remote.git`;
  const worker = `${root}/worker`;
  try {
    await Deno.mkdir(source);
    await git(["init", "-q", "-b", "main"], source);
    await git(["config", "user.email", "test@example.com"], source);
    await git(["config", "user.name", "Test"], source);
    await Deno.writeTextFile(`${source}/app.ts`, "export const value = 1;\n");
    await git(["add", "app.ts"], source);
    await git(["commit", "-q", "-m", "initial"], source);
    await git(["init", "-q", "--bare", remote], source);
    await git(["remote", "add", "origin", remote], source);
    await git(["push", "-q", "-u", "origin", "main"], source);
    await git(["clone", "-q", remote, worker], root);
    await git(["config", "user.email", "test@example.com"], worker);
    await git(["config", "user.name", "Test"], worker);

    await Deno.writeTextFile(
      `${source}/app.ts`,
      'export const value = 1;\nconsole.log("shared");\n',
    );
    await git(["add", "app.ts"], source);
    await git(["commit", "-q", "-m", "remote debug line"], source);
    await git(["push", "-q"], source);
    await git(["fetch", "-q", "origin", "main"], worker);
    await Deno.writeTextFile(
      `${worker}/app.ts`,
      'export const value = 1;\nconsole.log("shared");\nexport const feature = true;\n',
    );

    // SKILL.md passes origin/$DEFAULT_BRANCH, so test must use origin/main
    const result = await runVetorChecks(worker, "debug-scan", "origin/main");
    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("worktree-audit lista worktree linkado com uncommitted=yes e exclui o root", async () => {
  const repo = await Deno.makeTempDir();
  const linked = `${repo}/linked`;

  try {
    await git(["init", "-q", "-b", "main"], repo);
    await git(["config", "user.email", "test@example.com"], repo);
    await git(["config", "user.name", "Test"], repo);
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "feat/x", linked], repo);
    await Deno.writeTextFile(`${linked}/dirty.txt`, "conteúdo não commitado\n");

    const output = await new Deno.Command("bash", {
      args: [SCRIPT, "worktree-audit"],
      cwd: repo,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const stdout = new TextDecoder().decode(output.stdout);

    assertEquals(output.code, 0);
    assertStringIncludes(stdout, `${toPosix(linked)}|feat/x|`);
    assertStringIncludes(stdout, "|yes");
    // O root (repo) não deve aparecer na listagem.
    const rootLine = stdout.split("\n").find((l) => l.startsWith(`${toPosix(repo)}|`));
    assertEquals(rootLine, undefined);
  } finally {
    await git(["worktree", "remove", "-f", linked], repo);
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("find-orphan-status detecta status file sem worktree correspondente", async () => {
  const repo = await Deno.makeTempDir();
  const statusDir = `${repo}/.claude/vetor/status`;

  try {
    await git(["init", "-q", "-b", "main"], repo);
    await git(["config", "user.email", "test@example.com"], repo);
    await git(["config", "user.name", "Test"], repo);
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await Deno.mkdir(statusDir, { recursive: true });
    const orphanPath = `${statusDir}/feat-orfao.md`;
    await Deno.writeTextFile(orphanPath, "# Agent Status\nStatus: GREEN\n");

    const output = await new Deno.Command("bash", {
      args: [SCRIPT, "find-orphan-status", statusDir],
      cwd: repo,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const stdout = new TextDecoder().decode(output.stdout);

    assertEquals(output.code, 0);
    assertStringIncludes(stdout, orphanPath);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("find-orphan-status não lista status file com worktree ativo", async () => {
  const repo = await Deno.makeTempDir();
  const linked = `${repo}/linked`;
  const statusDir = `${repo}/.claude/vetor/status`;

  try {
    await git(["init", "-q", "-b", "main"], repo);
    await git(["config", "user.email", "test@example.com"], repo);
    await git(["config", "user.name", "Test"], repo);
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "feat/ativa", linked], repo);
    await Deno.mkdir(statusDir, { recursive: true });
    await Deno.writeTextFile(`${statusDir}/feat-ativa.md`, "# Agent Status\nStatus: RUNNING\n");

    const output = await new Deno.Command("bash", {
      args: [SCRIPT, "find-orphan-status", statusDir],
      cwd: repo,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const stdout = new TextDecoder().decode(output.stdout);

    assertEquals(output.code, 0);
    assertEquals(stdout, "");
  } finally {
    await git(["worktree", "remove", "-f", linked], repo);
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("archive-orphan-status move o status file para o diretório archive/", async () => {
  const repo = await Deno.makeTempDir();
  const statusDir = `${repo}/.claude/vetor/status`;
  const target = `${statusDir}/feat-orfao.md`;

  try {
    await Deno.mkdir(statusDir, { recursive: true });
    await Deno.writeTextFile(target, "# Agent Status\nStatus: GREEN\n");

    const output = await new Deno.Command("bash", {
      args: [SCRIPT, "archive-orphan-status", target],
      cwd: repo,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const stdout = new TextDecoder().decode(output.stdout);

    assertEquals(output.code, 0);
    assertStringIncludes(stdout, "Arquivado");
    await Deno.stat(`${statusDir}/archive/feat-orfao.md`);
    let missing = false;
    try {
      await Deno.stat(target);
    } catch {
      missing = true;
    }
    assertEquals(missing, true);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("clean-status remove também o sidecar <branch>-preship.json e preserva outros status — issue #531", async () => {
  // O `ship --prepare` grava `<branch sanitizada>-preship.json` ao lado do status file.
  // O clean-status precisa removê-lo junto dos demais sidecars da branch.
  const repo = await makeRepo();
  const statusDir = `${repo}/.claude/vetor/status`;

  try {
    await Deno.mkdir(statusDir, { recursive: true });
    const sidecars = [
      "feat-531-x.md",
      "feat-531-x.md.stopguard",
      "feat-531-x-touched-files.json",
      "feat-531-x-preship.json",
      "feat-531-x-review.md",
    ];
    for (const name of sidecars) {
      await Deno.writeTextFile(`${statusDir}/${name}`, "{}");
    }
    await Deno.writeTextFile(`${statusDir}/feat-outra-preship.json`, "{}");
    // Prefixo numérico: `feat/531-x` não pode apagar o sidecar de `feat/5310-x`.
    await Deno.writeTextFile(`${statusDir}/feat-5310-x-preship.json`, "{}");

    const result = await runVetorChecks(repo, "clean-status", "feat/531-x");

    assertEquals(result.code, 0);
    for (const name of sidecars) {
      assertEquals(await exists(`${statusDir}/${name}`), false, `${name} deveria ser removido`);
    }
    assertEquals(await exists(`${statusDir}/feat-outra-preship.json`), true);
    assertEquals(await exists(`${statusDir}/feat-5310-x-preship.json`), true);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("repo-root imprime o path do repositório principal quando executado de dentro de um worktree linkado — issue #160", async () => {
  const repo = await Deno.realPath(await Deno.makeTempDir());
  const linked = `${repo}/linked`;

  try {
    await git(["init", "-q", "-b", "main"], repo);
    await git(["config", "user.email", "test@example.com"], repo);
    await git(["config", "user.name", "Test"], repo);
    await git(["commit", "-q", "--allow-empty", "-m", "init"], repo);
    await git(["worktree", "add", "-q", "-b", "feat/x", linked], repo);

    const output = await new Deno.Command("bash", {
      args: [SCRIPT, "repo-root"],
      cwd: linked,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const stdout = new TextDecoder().decode(output.stdout).trim();

    assertEquals(output.code, 0);
    assertEquals(stdout, toPosix(repo));
  } finally {
    await git(["worktree", "remove", "-f", linked], repo);
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("repo-root imprime o próprio path quando executado do root do repositório — issue #160", async () => {
  const repo = await makeRepo();

  try {
    const output = await new Deno.Command("bash", {
      args: [SCRIPT, "repo-root"],
      cwd: repo,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const stdout = new TextDecoder().decode(output.stdout).trim();

    assertEquals(output.code, 0);
    assertEquals(stdout, toPosix(repo));
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

// #428: o --carry-changes cria a branch a partir de origin/<default> enquanto a default local
// fica atrás (root sujo não recebe pull); a branch sem commits próprios deve ser removível.
async function makeRepoBehindOrigin(): Promise<{ repo: string; remote: string; other: string }> {
  const repo = await makeRepo();
  const remote = await Deno.realPath(await Deno.makeTempDir());
  const other = await Deno.realPath(await Deno.makeTempDir());
  await Deno.writeTextFile(`${repo}/a.txt`, "v1\n");
  await git(["add", "."], repo);
  await git(["commit", "-q", "-m", "initial"], repo);
  await git(["init", "-q", "--bare", "-b", "main"], remote);
  await git(["remote", "add", "origin", remote], repo);
  await git(["push", "-q", "origin", "main"], repo);
  await git(["remote", "set-head", "origin", "main"], repo);
  await git(["clone", "-q", remote, other], other);
  await git(["config", "user.email", "test@example.com"], other);
  await git(["config", "user.name", "Test"], other);
  await Deno.writeTextFile(`${other}/a.txt`, "v2\n");
  await git(["commit", "-q", "-am", "advance origin"], other);
  await git(["push", "-q", "origin", "main"], other);
  await git(["fetch", "-q", "origin"], repo);
  return { repo, remote, other };
}

Deno.test("delete-merged-branch remove branch idêntica a origin/<default> com default local atrás", async () => {
  const { repo, remote, other } = await makeRepoBehindOrigin();
  try {
    await git(["branch", "feat/carry", "origin/main"], repo);
    const result = await runVetorChecks(repo, "delete-merged-branch", "feat/carry");
    assertEquals(result.code, 0, result.stderr);
    assertEquals(await git(["branch", "--list", "feat/carry"], repo), "");
  } finally {
    for (const dir of [repo, remote, other]) {
      await Deno.remove(dir, { recursive: true }).catch(() => {});
    }
  }
});

Deno.test("delete-merged-branch preserva branch com commit próprio", async () => {
  const { repo, remote, other } = await makeRepoBehindOrigin();
  try {
    await git(["checkout", "-q", "-b", "feat/work", "origin/main"], repo);
    await Deno.writeTextFile(`${repo}/b.txt`, "trabalho\n");
    await git(["add", "b.txt"], repo);
    await git(["commit", "-q", "-m", "trabalho"], repo);
    await git(["checkout", "-q", "main"], repo);
    const result = await runVetorChecks(repo, "delete-merged-branch", "feat/work");
    assertEquals(result.code, 1);
    assertEquals(await git(["branch", "--list", "feat/work"], repo), "feat/work");
  } finally {
    for (const dir of [repo, remote, other]) {
      await Deno.remove(dir, { recursive: true }).catch(() => {});
    }
  }
});

// #497: `migrations --against <ref>` soma à árvore atual as migrations da default — um PR preparado
// antes de outro ser mergeado não enxerga, na própria árvore, a migration que colidiria com a dele.
async function commitFile(repo: string, path: string, message: string) {
  await Deno.mkdir(`${repo}/${path.slice(0, path.lastIndexOf("/"))}`, { recursive: true });
  await Deno.writeTextFile(`${repo}/${path}`, "-- sql\n");
  await git(["add", path], repo);
  await git(["commit", "-q", "-m", message], repo);
}

Deno.test("migrations sem --against só olha a árvore atual (comportamento existente)", async () => {
  const repo = await makeRepo();
  try {
    await commitFile(repo, "svc/db/migration/V14__a.sql", "a na default");
    await git(["checkout", "-q", "-b", "feat/b", "HEAD~0"], repo);
    await git(["rm", "-q", "svc/db/migration/V14__a.sql"], repo);
    await commitFile(repo, "svc/db/migration/V14__b.sql", "b na feature");
    const result = await runVetorChecks(repo, "migrations");
    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("migrations --against <ref> detecta versão duplicada entre a árvore atual e a default — issue #497", async () => {
  const repo = await makeRepo();
  try {
    await commitFile(repo, "svc/db/migration/V13__base.sql", "base");
    await git(["checkout", "-q", "-b", "feat/b"], repo);
    await commitFile(repo, "svc/db/migration/V14__b.sql", "b na feature");
    // a default avança com outra migration V14, depois do Pre-Ship da feature
    await git(["checkout", "-q", "main"], repo);
    await commitFile(repo, "svc/db/migration/V14__a.sql", "a na default");
    await git(["checkout", "-q", "feat/b"], repo);

    const alone = await runVetorChecks(repo, "migrations");
    assertEquals(alone.code, 0, "sozinha, a árvore da feature não enxerga a colisão");

    const against = await runVetorChecks(repo, "migrations", "--against", "main");
    assertEquals(against.code, 1);
    assertStringIncludes(against.stderr, "V14");
    assertStringIncludes(against.stderr, "V14__a.sql");
    assertStringIncludes(against.stderr, "V14__b.sql");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("migrations --against <ref> não acusa a mesma migration presente nos dois lados — issue #497", async () => {
  const repo = await makeRepo();
  try {
    await commitFile(repo, "svc/db/migration/V13__base.sql", "base");
    await git(["checkout", "-q", "-b", "feat/b"], repo);
    await commitFile(repo, "svc/db/migration/V14__b.sql", "b na feature");
    const result = await runVetorChecks(repo, "migrations", "--against", "main");
    assertEquals(result.code, 0, result.stderr);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("migrations --against com ref inexistente sai com erro de uso — issue #497", async () => {
  const repo = await makeRepo();
  try {
    await commitFile(repo, "svc/db/migration/V13__base.sql", "base");
    const result = await runVetorChecks(repo, "migrations", "--against", "origin/nao-existe");
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "ref inexistente");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("auto-ship-gates sem argumentos sai com erro de uso — issue #497", async () => {
  const repo = await makeRepo();
  try {
    const result = await runVetorChecks(repo, "auto-ship-gates", "42");
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "uso: vetor-checks.sh auto-ship-gates");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

// #495: check-disjoint resolve o repo-root e lê o cache de arquivos tocados de cada branch.
async function writeTouchedCache(repo: string, branch: string, modules: Record<string, string[]>) {
  const dir = `${repo}/.claude/vetor/status`;
  await Deno.mkdir(dir, { recursive: true });
  await Deno.writeTextFile(
    `${dir}/${branch.replaceAll("/", "-")}-touched-files.json`,
    JSON.stringify({ branch, files: Object.values(modules).flat(), modules }),
  );
}

Deno.test("check-disjoint imprime DISJOINT (exit 0) para branches sem interseção — issue #495", async () => {
  const repo = await makeRepo();
  try {
    await writeTouchedCache(repo, "feat/a", { cli: ["cli/a.js"] });
    await writeTouchedCache(repo, "feat/b", { scripts: ["scripts/b.ts"] });
    const result = await runVetorChecks(repo, "check-disjoint", "feat/b", "feat/a");
    assertEquals(result.code, 0, result.stderr);
    assertStringIncludes(result.stderr, "DISJOINT");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("check-disjoint imprime OVERLAP (exit 1) para branches que sobrepõem — issue #495", async () => {
  const repo = await makeRepo();
  try {
    await writeTouchedCache(repo, "feat/a", { scripts: ["scripts/common.ts"] });
    await writeTouchedCache(repo, "feat/b", { scripts: ["scripts/common.ts"] });
    const result = await runVetorChecks(repo, "check-disjoint", "feat/b", "feat/a");
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "OVERLAP: feat/a");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("check-disjoint sem argumentos suficientes sai com erro de uso — issue #495", async () => {
  const repo = await makeRepo();
  try {
    const result = await runVetorChecks(repo, "check-disjoint", "feat/b");
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "uso: vetor-checks.sh check-disjoint");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

// --- placeholder-scan (issue #707) ---------------------------------------------------------------
// O estado das issues é injetado por um `gh` falso no PATH: `gh issue view N --json state -q .state`.

const PH = "VETOR-PLACEHOLDER";

function runPlaceholderScan(
  repo: string,
  states: Record<string, string> | null,
  ...args: string[]
): Promise<{ code: number; out: string; ghCalls: number }> {
  return runPlaceholderScanWithEnv({}, repo, states, ...args);
}

async function runPlaceholderScanWithEnv(
  extraEnv: Record<string, string>,
  repo: string,
  states: Record<string, string> | null,
  ...args: string[]
): Promise<{ code: number; out: string; ghCalls: number }> {
  const bin = await Deno.makeTempDir();
  try {
    let path = Deno.env.get("PATH") ?? "";
    if (states) {
      const cases = Object.entries(states).map(([n, s]) => `${n}) echo ${s};;`).join("\n");
      await Deno.writeTextFile(
        `${bin}/gh`,
        `#!/usr/bin/env bash\necho "$*" >> "${bin}/gh.log"\nn="$3"\ncase "$n" in\n${cases}\n99) echo "network down" >&2; exit 1;;\n*) echo "GraphQL: Could not resolve to an issue" >&2; exit 1;;\nesac\n`,
      );
      await Deno.chmod(`${bin}/gh`, 0o755);
      path = `${bin}:${path}`;
    } else {
      // Sem gh: PATH só com symlinks dos utilitários necessários.
      for (
        const t of [
          "git",
          "bash",
          "awk",
          "sed",
          "grep",
          "sort",
          "cat",
          "tr",
          "head",
          "env",
          "dirname",
          "basename",
        ]
      ) {
        const w = await new Deno.Command("bash", {
          args: ["-c", `command -v ${t}`],
          stdout: "piped",
        })
          .output();
        const p = new TextDecoder().decode(w.stdout).trim();
        if (p) await Deno.symlink(p, `${bin}/${t}`).catch(() => {});
      }
      path = bin;
    }
    const out = await new Deno.Command("bash", {
      args: [SCRIPT, "placeholder-scan", "main", ...args],
      cwd: repo,
      env: { ...extraEnv, PATH: path },
      clearEnv: true,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const dec = new TextDecoder();
    const log = await Deno.readTextFile(`${bin}/gh.log`).catch(() => "");
    return {
      code: out.code,
      out: dec.decode(out.stderr) + dec.decode(out.stdout),
      ghCalls: log.split("\n").filter(Boolean).length,
    };
  } finally {
    await Deno.remove(bin, { recursive: true });
  }
}

async function phRepo(added: string, base = "export const a = 1;\n"): Promise<string> {
  const repo = await makeRepo();
  await Deno.writeTextFile(`${repo}/app.ts`, base);
  await git(["add", "app.ts"], repo);
  await git(["commit", "-q", "-m", "initial"], repo);
  await Deno.writeTextFile(`${repo}/app.ts`, base + added);
  return repo;
}

Deno.test("placeholder-scan rejeita marcador malformado, mesmo sem gh — issue #707", async () => {
  const repo = await phRepo(`// ${PH}\n`);
  try {
    const r = await runPlaceholderScan(repo, null);
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "app.ts:2 malformed marker");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("placeholder-scan rejeita issue inexistente — issue #707", async () => {
  const repo = await phRepo(`// ${PH}(#50) texto\n`);
  try {
    const r = await runPlaceholderScan(repo, { "13": "OPEN" });
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "app.ts:2");
    assertStringIncludes(r.out, "issue #50 does not exist");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("placeholder-scan rejeita issue fechada — issue #707", async () => {
  const repo = await phRepo(`// ${PH}(#13)\n`);
  try {
    const r = await runPlaceholderScan(repo, { "13": "CLOSED" });
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "issue #13 is closed");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("placeholder-scan rejeita marcador de issue que o PR fecha, mesmo fora do diff — issue #707", async () => {
  const repo = await phRepo("export const b = 2;\n", `// ${PH}(#12)\n`);
  try {
    const r = await runPlaceholderScan(repo, { "12": "OPEN" }, "--closes", "12");
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "app.ts:1");
    assertStringIncludes(r.out, "marker for issue #12, which this PR closes");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("placeholder-scan aceita issue aberta não relacionada — issue #707", async () => {
  const repo = await phRepo(`// ${PH}(#13) descrição\n`);
  try {
    const r = await runPlaceholderScan(repo, { "13": "OPEN", "12": "OPEN" }, "--closes", "12");
    assertEquals(r.code, 0, r.out);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("placeholder-scan sem gh pula estado com aviso e checa só a forma — issue #707", async () => {
  const repo = await phRepo(`// ${PH}(#13)\n`);
  try {
    const r = await runPlaceholderScan(repo, null);
    assertEquals(r.code, 0, r.out);
    assertStringIncludes(r.out, "WARNING: gh unavailable");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("placeholder-scan com falha de rede pula estado com aviso — issue #707", async () => {
  const repo = await phRepo(`// ${PH}(#99)\n`);
  try {
    const r = await runPlaceholderScan(repo, { "13": "OPEN" });
    assertEquals(r.code, 0, r.out);
    assertStringIncludes(r.out, "WARNING:");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("placeholder-scan consulta o gh no máximo uma vez por issue distinta — issue #707", async () => {
  const repo = await phRepo(`// ${PH}(#13) a\n// ${PH}(#13) b\n// ${PH}(#14) c\n// ${PH}(#13) d\n`);
  try {
    const r = await runPlaceholderScan(repo, { "13": "OPEN", "14": "OPEN" });
    assertEquals(r.code, 0, r.out);
    assertEquals(r.ghCalls, 2, "2 issues distintas => 2 consultas");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("placeholder-scan rejeita marcador real em docs/specs/outra.md e em opencode/ — issue #707", async () => {
  const repo = await phRepo("");
  try {
    for (const f of ["docs/specs/outra.md", "opencode/x.md", ".opencode/y.md"]) {
      await Deno.mkdir(`${repo}/${f.substring(0, f.lastIndexOf("/"))}`, { recursive: true });
      await Deno.writeTextFile(`${repo}/${f}`, `${PH}(#13) pendente\n`);
    }
    await git(["add", "-N", "."], repo);
    const r = await runPlaceholderScan(repo, { "13": "CLOSED" });
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "docs/specs/outra.md:1");
    assertStringIncludes(r.out, "opencode/x.md:1");
    assertStringIncludes(r.out, ".opencode/y.md:1");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("placeholder-scan reporta caminho com ':' sem truncar — issue #707", async () => {
  const repo = await phRepo("export const b = 2;\n", "");
  try {
    await Deno.writeTextFile(`${repo}/a:b.ts`, `// ${PH}(#12)\n`);
    await git(["add", "a:b.ts"], repo);
    const r = await runPlaceholderScan(repo, { "12": "OPEN" }, "--closes", "12");
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "a:b.ts:1");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

// --- placeholder-scan is independent of diff.mnemonicPrefix / diff.noprefix (issue #752) ----------
// The git diff prefix is user-configurable; the scan must give the same result with any of them.
// Config injected via GIT_CONFIG_COUNT/KEY_n/VALUE_n.

const DIFF_PREFIX_CONFIGS: Array<[string, Record<string, string>]> = [
  [
    "mnemonicPrefix",
    { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "diff.mnemonicPrefix", GIT_CONFIG_VALUE_0: "true" },
  ],
  [
    "noprefix",
    { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "diff.noprefix", GIT_CONFIG_VALUE_0: "true" },
  ],
];

for (const [label, gitEnv] of DIFF_PREFIX_CONFIGS) {
  Deno.test(`placeholder-scan rejects malformed marker with diff.${label} — issue #752`, async () => {
    const repo = await phRepo(`// ${PH}(13)\n`);
    try {
      const r = await runPlaceholderScanWithEnv(gitEnv, repo, null);
      assertEquals(r.code, 1, r.out);
      assertStringIncludes(r.out, "app.ts:2");
      assertStringIncludes(r.out, "(13)");
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  });

  Deno.test(`placeholder-scan rejects marker without number with diff.${label} — issue #752`, async () => {
    const repo = await phRepo(`// ${PH}\n`);
    try {
      const r = await runPlaceholderScanWithEnv(gitEnv, repo, null);
      assertEquals(r.code, 1, r.out);
      assertStringIncludes(r.out, "app.ts:2");
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  });

  Deno.test(`placeholder-scan rejects marker with non-numeric number with diff.${label} — issue #752`, async () => {
    const repo = await phRepo(`// ${PH}(#abc)\n`);
    try {
      const r = await runPlaceholderScanWithEnv(gitEnv, repo, null);
      assertEquals(r.code, 1, r.out);
      assertStringIncludes(r.out, "app.ts:2");
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  });

  Deno.test(`placeholder-scan rejects closed issue with diff.${label} — issue #752`, async () => {
    const repo = await phRepo(`// ${PH}(#13)\n`);
    try {
      const r = await runPlaceholderScanWithEnv(gitEnv, repo, { "13": "CLOSED" });
      assertEquals(r.code, 1, r.out);
      assertStringIncludes(r.out, "app.ts:2");
      assertStringIncludes(r.out, "#13");
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  });

  Deno.test(`placeholder-scan rejects nonexistent issue with diff.${label} — issue #752`, async () => {
    const repo = await phRepo(`// ${PH}(#50)\n`);
    try {
      const r = await runPlaceholderScanWithEnv(gitEnv, repo, { "13": "OPEN" });
      assertEquals(r.code, 1, r.out);
      assertStringIncludes(r.out, "app.ts:2");
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  });

  Deno.test(`placeholder-scan accepts valid marker of open issue with diff.${label} — issue #752`, async () => {
    const repo = await phRepo(`// ${PH}(#13) descrição\n`);
    try {
      const r = await runPlaceholderScanWithEnv(gitEnv, repo, { "13": "OPEN" });
      assertEquals(r.code, 0, r.out);
    } finally {
      await Deno.remove(repo, { recursive: true });
    }
  });
}

Deno.test("placeholder-scan reports malformed marker in quoted non-ASCII path as <unknown file> — issue #752", async () => {
  const repo = await phRepo("export const b = 2;\n", "");
  try {
    // With default core.quotePath, git emits `+++ "b/\303\251.ts"`, which no `+++ b/` rule matches.
    await Deno.writeTextFile(`${repo}/\u00e9.ts`, `// ${PH}\n`);
    await git(["add", "--", "\u00e9.ts"], repo);
    const r = await runPlaceholderScan(repo, null);
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "<unknown file>:1");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

// --- placeholder-list: exclusões compartilhadas com placeholder-scan (issue #713) -----------------

Deno.test("placeholder-list omite arquivos excluídos e lista marcador em arquivo comum — issue #713", async () => {
  const repo = await phRepo("");
  try {
    const excluded = [
      "skills/shared/references/placeholder-marker.md",
      "scripts/tests/guardian-audit_test.ts",
      "docs/specs/skeleton-first-tracked-placeholders.md",
    ];
    for (const f of [...excluded, "docs/specs/outra.md"]) {
      await Deno.mkdir(`${repo}/${f.substring(0, f.lastIndexOf("/"))}`, { recursive: true });
      await Deno.writeTextFile(`${repo}/${f}`, `${PH}(#13) pendente\n`);
    }
    await git(["add", "."], repo);
    const o = await new Deno.Command("bash", {
      args: [SCRIPT, "placeholder-list"],
      cwd: repo,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const out = new TextDecoder().decode(o.stdout);
    assertEquals(o.code, 0, new TextDecoder().decode(o.stderr));
    assertStringIncludes(out, "docs/specs/outra.md\t1\t13");
    for (const f of excluded) {
      assertEquals(out.includes(f), false, `${f} deveria estar excluído:\n${out}`);
    }
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("placeholder-scan não reprova marcador real em arquivo excluído — issue #713", async () => {
  const repo = await phRepo("");
  try {
    for (
      const f of [
        "skills/shared/references/placeholder-marker.md",
        "scripts/tests/guardian-audit_test.ts",
      ]
    ) {
      await Deno.mkdir(`${repo}/${f.substring(0, f.lastIndexOf("/"))}`, { recursive: true });
      await Deno.writeTextFile(`${repo}/${f}`, `${PH}(#13) pendente\n`);
    }
    await git(["add", "-N", "."], repo);
    const r = await runPlaceholderScan(repo, { "13": "CLOSED" }, "--closes", "13");
    assertEquals(r.code, 0, r.out);
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

// --- decisions: bloco `Decisions:` do status file GREEN (issue #712, RF-03) ---

async function runDecisions(
  status: string | null,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const dir = await Deno.makeTempDir();
  try {
    const file = `${dir}/status.md`;
    if (status !== null) await Deno.writeTextFile(file, status);
    const out = await new Deno.Command("bash", {
      args: [SCRIPT, "decisions", file],
      stdout: "piped",
      stderr: "piped",
    }).output();
    const dec = new TextDecoder();
    return { code: out.code, stdout: dec.decode(out.stdout), stderr: dec.decode(out.stderr) };
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("decisions: bloco presente é copiado e termina no fim do bloco", async () => {
  const r = await runDecisions(
    "Status: GREEN\nDecisions:\n- Nova flag --x — o CLI precisa dela\n- Dep jsr:foo — parser\nTested: abc1234 deno task test pass\n",
  );
  assertEquals(r.code, 0);
  assertEquals(r.stdout, "- Nova flag --x — o CLI precisa dela\n- Dep jsr:foo — parser\n");
  assertEquals(r.stderr, "");
});

Deno.test("decisions: bloco ou arquivo ausente não falha nem imprime", async () => {
  for (const s of ["Status: GREEN\nTested: abc1234 x pass\n", null]) {
    const r = await runDecisions(s);
    assertEquals(r.code, 0);
    assertEquals(r.stdout, "");
  }
});

Deno.test("decisions: bloco vazio ou genérico não é copiado", async () => {
  for (
    const s of [
      "Status: GREEN\nDecisions:\nTested: a pass\n",
      "Status: GREEN\nDecisions:\n- Followed the issue — as asked\n",
      "Status: GREEN\nDecisions:\n- Seguiu a issue — pedido\n",
    ]
  ) {
    const r = await runDecisions(s);
    assertEquals(r.code, 0);
    assertEquals(r.stdout, "");
  }
});

Deno.test("decisions: bloco malformado é ignorado com aviso", async () => {
  for (
    const body of [
      "- sem separador de motivo\n",
      "- a — b\n- c — d\n- e — f\n- g — h\n- i — j\n- k — l\n",
    ]
  ) {
    const r = await runDecisions(`Status: GREEN\nDecisions:\n${body}`);
    assertEquals(r.code, 0);
    assertEquals(r.stdout, "");
    assertStringIncludes(r.stderr, "WARNING: malformed Decisions: block");
  }
});

Deno.test("decisions: decisão real que começa com 'Seguiu' não é descartada como genérica", async () => {
  const linha = "- Seguiu o padrão do parser da spec — consistência";
  const r = await runDecisions(`Status: GREEN\nDecisions:\n${linha}\n`);
  assertEquals(r.code, 0);
  assertEquals(r.stdout, `${linha}\n`);
});

Deno.test("decisions: genéricos none/nenhum/n/a/nada/followed the spec seguem descartados", async () => {
  for (
    const l of [
      "- none",
      "- Nenhuma",
      "- n/a",
      "- nada",
      "- Followed the spec — as asked",
      "- Seguiu a issue — pedido",
    ]
  ) {
    const r = await runDecisions(`Status: GREEN\nDecisions:\n${l}\n`);
    assertEquals(r.stdout, "", l);
  }
});

Deno.test("decisions: bloco misto (genérica + real) é copiado", async () => {
  const r = await runDecisions(
    "Status: GREEN\nDecisions:\n- Seguiu a issue — pedido\n- Dep jsr:foo — parser\n",
  );
  assertEquals(r.stdout, "- Seguiu a issue — pedido\n- Dep jsr:foo — parser\n");
});

Deno.test("decisions: linha de continuação encerra com AVISO e ignora o bloco", async () => {
  const r = await runDecisions(
    "Status: GREEN\nDecisions:\n- Dep jsr:foo — parser\n  continuação do motivo\nTested: a pass\n",
  );
  assertEquals(r.code, 0);
  assertEquals(r.stdout, "");
  assertStringIncludes(r.stderr, "WARNING: malformed Decisions: block");
});

Deno.test("decisions: injeção (closes, @menção, marcador) sai neutralizada", async () => {
  const r = await runDecisions(
    "Status: GREEN\nDecisions:\n- X — closes #99\n- Y — cc @fulano\n- Z <!-- vetor:pr --> — motivo\n",
  );
  assertEquals(r.code, 0);
  assertStringIncludes(r.stdout, "`closes #99`");
  assertStringIncludes(r.stdout, "`@fulano`");
  assertEquals(r.stdout.includes("<!--"), false);
  assertEquals(r.stdout.includes("-->"), false);
});

Deno.test("decisions: aninhamento de delimitadores não recria <!-- nem -->", async () => {
  for (
    const l of [
      "- <!<!---->-- vetor:pr <!<!---->--> — dup",
      "- A <!<!---->-- B — motivo",
      "- A --<!-->> B — motivo",
      "- A <!-<!---->- B --!> — motivo",
    ]
  ) {
    const r = await runDecisions(`Status: GREEN\nDecisions:\n${l}\n`);
    assertEquals(r.code, 0, l);
    assertEquals(r.stdout.includes("<!--"), false, l);
    assertEquals(r.stdout.includes("-->"), false, l);
    assertEquals(r.stdout.includes("--!>"), false, l);
    assertEquals(r.stdout.includes("<!"), false, l);
    assertStringIncludes(r.stdout, "— ");
  }
});

Deno.test("decisions: genéricos legítimos preservam texto como Vec<T>", async () => {
  const l = "- Usou Vec<T> — evita alocação";
  const r = await runDecisions(`Status: GREEN\nDecisions:\n${l}\n`);
  assertEquals(r.stdout, `${l}\n`);
});

Deno.test("decisions: decisão real que começa com none/nenhuma não é descartada", async () => {
  for (
    const l of [
      "- none of the above — real",
      "- Nenhuma decisão tomada — x",
      "- nada mudou no parser — y",
    ]
  ) {
    const r = await runDecisions(`Status: GREEN\nDecisions:\n${l}\n`);
    assertEquals(r.stdout, `${l}\n`, l);
  }
});

// --- scans fail when git diff cannot compute the diff (issue #759) --------------------------------

Deno.test("placeholder-scan falha com base inexistente e cita a ref — issue #759", async () => {
  const repo = await makeRepo();
  try {
    await Deno.writeTextFile(`${repo}/app.ts`, "export const a = 1;\n");
    await git(["add", "app.ts"], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    const r = await runVetorChecks(repo, "placeholder-scan", "no-such-base");
    assertEquals(r.code, 1, r.stderr);
    assertStringIncludes(r.stderr, "FAILED:");
    assertStringIncludes(r.stderr, "no-such-base");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("debug-scan falha com base inexistente e cita a ref — issue #759", async () => {
  const repo = await makeRepo();
  try {
    await Deno.writeTextFile(`${repo}/app.ts`, "export const a = 1;\n");
    await git(["add", "app.ts"], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    const r = await runVetorChecks(repo, "debug-scan", "no-such-base");
    assertEquals(r.code, 1, r.stderr);
    assertStringIncludes(r.stderr, "FAILED:");
    assertStringIncludes(r.stderr, "no-such-base");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan fails when a pre-existing test assertion is modified", async () => {
  const repo = await makeRepo();
  try {
    await Deno.mkdir(`${repo}/tests`, { recursive: true });
    await Deno.writeTextFile(
      `${repo}/tests/app_test.ts`,
      'Deno.test("adds", () => {\n  assertEquals(add(1, 2), 3);\n});\n',
    );
    await git(["add", "."], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await Deno.writeTextFile(
      `${repo}/tests/app_test.ts`,
      'Deno.test("adds", () => {\n  assertEquals(add(1, 2), 99);\n});\n',
    );

    const result = await runVetorChecks(repo, "judge-scan", "main");
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "tests/app_test.ts");
    assertStringIncludes(
      result.stderr,
      "pre-existing test/assertion changes require human approval",
    );
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan fails when a pre-existing test is deleted", async () => {
  const repo = await makeRepo();
  try {
    await Deno.mkdir(`${repo}/tests`, { recursive: true });
    await Deno.writeTextFile(
      `${repo}/tests/app_test.ts`,
      'Deno.test("adds", () => {\n  assertEquals(add(1, 2), 3);\n});\n',
    );
    await git(["add", "."], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await Deno.writeTextFile(`${repo}/tests/app_test.ts`, "");

    const result = await runVetorChecks(repo, "judge-scan", "main");
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "tests/app_test.ts");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan passes when only new tests are added", async () => {
  const repo = await makeRepo();
  try {
    await Deno.mkdir(`${repo}/tests`, { recursive: true });
    await Deno.writeTextFile(
      `${repo}/tests/app_test.ts`,
      'Deno.test("adds", () => {\n  assertEquals(add(1, 2), 3);\n});\n',
    );
    await git(["add", "."], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await Deno.writeTextFile(
      `${repo}/tests/app_test.ts`,
      'Deno.test("adds", () => {\n  assertEquals(add(1, 2), 3);\n});\n\nDeno.test("subtracts", () => {\n  assertEquals(sub(3, 1), 2);\n});\n',
    );

    const result = await runVetorChecks(repo, "judge-scan", "main");
    assertEquals(result.code, 0, result.stderr);
    assertStringIncludes(result.stderr, "NO_JUDGE_CHANGES");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan passes when the judge change is approved in the status file", async () => {
  const repo = await makeRepo();
  try {
    await Deno.mkdir(`${repo}/tests`, { recursive: true });
    await Deno.mkdir(`${repo}/.claude/vetor/status`, { recursive: true });
    await Deno.writeTextFile(
      `${repo}/tests/app_test.ts`,
      'Deno.test("adds", () => {\n  assertEquals(add(1, 2), 3);\n});\n',
    );
    await git(["add", "."], repo);
    await git(["commit", "-q", "-m", "initial"], repo);
    await Deno.writeTextFile(
      `${repo}/tests/app_test.ts`,
      'Deno.test("adds", () => {\n  assertEquals(add(1, 2), 99);\n});\n',
    );
    await Deno.writeTextFile(
      `${repo}/.claude/vetor/status/feat-x.md`,
      "# Agent Status — feat/x\nStatus: RUNNING\n" +
        "Judge changes approved: tests/app_test.ts (decision dec-issue-1)\n",
    );

    const result = await runVetorChecks(
      repo,
      "judge-scan",
      "main",
      ".claude/vetor/status/feat-x.md",
    );
    assertEquals(result.code, 0, result.stderr);
    assertStringIncludes(result.stderr, "JUDGE_CHANGES_APPROVED");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

/** Commits `base` files on main, then applies `change` and commits it on top (judge-scan helper). */
async function judgeRepo(
  base: Record<string, string | Uint8Array>,
  change: (repo: string) => Promise<void>,
): Promise<string> {
  const repo = await makeRepo();
  for (const [path, content] of Object.entries(base)) {
    await Deno.mkdir(`${repo}/${path}`.replace(/\/[^/]+$/, ""), { recursive: true });
    if (typeof content === "string") await Deno.writeTextFile(`${repo}/${path}`, content);
    else await Deno.writeFile(`${repo}/${path}`, content);
  }
  await git(["add", "."], repo);
  await git(["commit", "-q", "-m", "initial"], repo);
  await git(["checkout", "-q", "-b", "feat/x"], repo);
  await change(repo);
  await git(["add", "-A"], repo);
  await git(["commit", "-q", "--allow-empty", "-m", "change"], repo);
  return repo;
}

const ADD_TEST = 'Deno.test("adds", () => {\n  assertEquals(add(1, 2), 3);\n});\n';

Deno.test("judge-scan flags a removed SQL line starting with '-- ' in a test file", async () => {
  const repo = await judgeRepo(
    { "tests/schema_test.sql": "-- assert: users.id is not null\nSELECT 1;\n" },
    (repo) => Deno.writeTextFile(`${repo}/tests/schema_test.sql`, "SELECT 1;\n"),
  );
  try {
    const result = await runVetorChecks(repo, "judge-scan", "main");
    assertEquals(result.code, 1, result.stderr);
    assertStringIncludes(result.stderr, "tests/schema_test.sql: -- assert: users.id is not null");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan keeps flagging removals after an added line starting with '++ '", async () => {
  const repo = await judgeRepo(
    { "tests/app_test.ts": "a();\nb();\nc();\n  assertEquals(add(1, 2), 3);\ndone();\n" },
    (repo) =>
      Deno.writeTextFile(`${repo}/tests/app_test.ts`, "a();\n++ counter;\nb();\nc();\ndone();\n"),
  );
  try {
    const result = await runVetorChecks(repo, "judge-scan", "main");
    assertEquals(result.code, 1, result.stderr);
    assertStringIncludes(result.stderr, "tests/app_test.ts:   assertEquals(add(1, 2), 3);");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan flags a pure rename out of a test path", async () => {
  const repo = await judgeRepo(
    { "tests/c_test.ts": ADD_TEST },
    (repo) => git(["mv", "tests/c_test.ts", "helper.ts"], repo).then(() => {}),
  );
  try {
    const result = await runVetorChecks(repo, "judge-scan", "main");
    assertEquals(result.code, 1, result.stderr);
    assertStringIncludes(result.stderr, "tests/c_test.ts: (test file renamed to helper.ts)");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan flags removed assertions in a rename with edits into a non-test path", async () => {
  const body = Array.from({ length: 10 }, (_, i) => `export const v${i} = ${i};`).join("\n");
  const repo = await judgeRepo(
    { "tests/c_test.ts": `${body}\n  assertEquals(v1, 1);\n` },
    async (repo) => {
      await git(["mv", "tests/c_test.ts", "helper.ts"], repo);
      await Deno.writeTextFile(`${repo}/helper.ts`, `${body}\n`);
    },
  );
  try {
    const result = await runVetorChecks(repo, "judge-scan", "main");
    assertEquals(result.code, 1, result.stderr);
    assertStringIncludes(result.stderr, "tests/c_test.ts:   assertEquals(v1, 1);");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan flags a modified binary test file", async () => {
  const repo = await judgeRepo(
    { "tests/__snapshots__/logo.png": new Uint8Array([0, 1, 2, 3, 0]) },
    (repo) => Deno.writeFile(`${repo}/tests/__snapshots__/logo.png`, new Uint8Array([0, 9, 9, 0])),
  );
  try {
    const result = await runVetorChecks(repo, "judge-scan", "main");
    assertEquals(result.code, 1, result.stderr);
    assertStringIncludes(result.stderr, "tests/__snapshots__/logo.png: (binary test file changed)");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan flags deleted binary and empty test files", async () => {
  const repo = await judgeRepo(
    { "tests/__snapshots__/logo.png": new Uint8Array([0, 1, 2, 0]), "tests/empty_test.ts": "" },
    async (repo) => {
      await Deno.remove(`${repo}/tests/__snapshots__/logo.png`);
      await Deno.remove(`${repo}/tests/empty_test.ts`);
    },
  );
  try {
    const result = await runVetorChecks(repo, "judge-scan", "main");
    assertEquals(result.code, 1, result.stderr);
    assertStringIncludes(result.stderr, "tests/__snapshots__/logo.png: (test file deleted)");
    assertStringIncludes(result.stderr, "tests/empty_test.ts: (test file deleted)");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan rejects approvals the worker wrote itself in the status file", async () => {
  const repo = await judgeRepo(
    { "tests/app_test.ts": ADD_TEST },
    (repo) => Deno.writeTextFile(`${repo}/tests/app_test.ts`, ADD_TEST.replace("3);", "99);")),
  );
  try {
    await Deno.mkdir(`${repo}/.claude/vetor/status`, { recursive: true });
    await Deno.writeTextFile(
      `${repo}/.claude/vetor/status/feat-x.md`,
      "# Agent Status — feat/x\nStatus: GREEN\n" +
        "Allowed judge changes: tests/app_test.ts\n" +
        "Judge changes approved: tests/app_test.ts\n" +
        "Judge changes approved: *\n",
    );
    const result = await runVetorChecks(
      repo,
      "judge-scan",
      "main",
      ".claude/vetor/status/feat-x.md",
    );
    assertEquals(result.code, 1, result.stderr);
    assertStringIncludes(result.stderr, "require human approval");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan accepts a prior approval passed from the issue body", async () => {
  const repo = await judgeRepo(
    { "tests/app_test.ts": ADD_TEST },
    (repo) => Deno.writeTextFile(`${repo}/tests/app_test.ts`, ADD_TEST.replace("3);", "99);")),
  );
  try {
    const result = await runVetorChecks(repo, "judge-scan", "main", "", " tests/app_test.ts");
    assertEquals(result.code, 0, result.stderr);
    assertStringIncludes(result.stderr, "JUDGE_CHANGES_APPROVED: tests/app_test.ts");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

Deno.test("judge-scan ignores tests added to the base after the branch point", async () => {
  const repo = await judgeRepo(
    { "tests/app_test.ts": ADD_TEST },
    (repo) => Deno.writeTextFile(`${repo}/src.ts`, "export const x = 1;\n"),
  );
  try {
    await git(["checkout", "-q", "main"], repo);
    await Deno.writeTextFile(`${repo}/tests/later_test.ts`, ADD_TEST);
    await git(["add", "."], repo);
    await git(["commit", "-q", "-m", "later test on main"], repo);
    await git(["checkout", "-q", "feat/x"], repo);

    const result = await runVetorChecks(repo, "judge-scan", "main");
    assertEquals(result.code, 0, result.stderr);
    assertStringIncludes(result.stderr, "NO_JUDGE_CHANGES");
  } finally {
    await Deno.remove(repo, { recursive: true });
  }
});

// --- Done contract gate (RF-03, RF-04 of docs/specs/verifiable-done-contract.md, issue #787) ----
// Issue bodies come from a fake `gh` in PATH: `gh issue view N --json body -q .body` prints the
// file `<bin>/body-N.md`, and fails when there is none.

const CONTRACT_BODY = [
  "## Description",
  "Speed up checkout.",
  "",
  "## Done contract",
  "Goal: checkout p95 under 2 s",
  "Must not change: src/payments/** ; payments API responses",
  "Evidence: before/after p95 timings",
  "Allowed judge changes: (none)",
  "",
].join("\n");

const CONTRACT_EVIDENCE = [
  "Evidence:",
  "- before/after p95 timings: 3.4 s -> 1.7 s",
  "- payments API responses: deno test tests/payments_test.ts pass",
].join("\n");

async function fakeGhBin(bodies: Record<number, string>): Promise<string> {
  const bin = await Deno.makeTempDir();
  for (const [n, body] of Object.entries(bodies)) {
    await Deno.writeTextFile(`${bin}/body-${n}.md`, body);
  }
  await Deno.writeTextFile(
    `${bin}/gh`,
    `#!/usr/bin/env bash\n[ "$1 $2" = "issue view" ] || exit 1\nf="${bin}/body-$3.md"\n[ -f "$f" ] || { echo "GraphQL: Could not resolve to an issue" >&2; exit 1; }\ncat "$f"\n`,
  );
  await Deno.chmod(`${bin}/gh`, 0o755);
  return bin;
}

async function runChecksWithGh(
  bin: string,
  cwd: string,
  ...args: string[]
): Promise<{ code: number; out: string }> {
  const out = await new Deno.Command("bash", {
    args: [SCRIPT, ...args],
    cwd,
    env: { PATH: `${bin}:${Deno.env.get("PATH") ?? ""}` },
    stdout: "piped",
    stderr: "piped",
  }).output();
  const dec = new TextDecoder();
  return { code: out.code, out: dec.decode(out.stderr) + dec.decode(out.stdout) };
}

/** Root repo with a linked worktree on `branch` and a GREEN status file with `extra` lines. */
async function contractWorktree(
  branch: string,
  extra: string,
): Promise<{ root: string; worktree: string; statusFile: string }> {
  const root = await makeRepo();
  await git(["commit", "-q", "--allow-empty", "-m", "init"], root);
  const worktree = `${root}/.claude/worktrees/${branch.replaceAll("/", "-")}`;
  await git(["worktree", "add", "-q", "-b", branch, worktree], root);
  const statusFile = `${root}/.claude/vetor/status/${branch.replaceAll("/", "-")}.md`;
  await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
  await Deno.writeTextFile(
    statusFile,
    `# Agent Status — ${branch}\nStatus: GREEN\nIteration: 1/5 (Issue #41)\n` +
      `Tested: abc1234 deno task test pass\n${extra}`,
  );
  return { root, worktree, statusFile };
}

Deno.test("verify-status rejects GREEN when the done contract requests evidence and there is no Evidence: block", async () => {
  const bin = await fakeGhBin({ 41: CONTRACT_BODY });
  const { root, worktree } = await contractWorktree("perf/41-checkout", "");
  try {
    const r = await runChecksWithGh(bin, worktree, "verify-status");
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "Evidence:");
    assertStringIncludes(r.out, "before/after p95 timings");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("verify-status rejects GREEN when an evidence item is listed as missing", async () => {
  const bin = await fakeGhBin({ 41: CONTRACT_BODY });
  const { root, worktree } = await contractWorktree(
    "perf/41-checkout",
    CONTRACT_EVIDENCE.replace("3.4 s -> 1.7 s", "missing (no device)") + "\n",
  );
  try {
    const r = await runChecksWithGh(bin, worktree, "verify-status");
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "missing");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("verify-status accepts GREEN when every evidence item and protected behavior has a line", async () => {
  const bin = await fakeGhBin({ 41: CONTRACT_BODY });
  const { root, worktree } = await contractWorktree("perf/41-checkout", CONTRACT_EVIDENCE + "\n");
  try {
    const r = await runChecksWithGh(bin, worktree, "verify-status");
    assertEquals(r.code, 0, r.out);
    assertStringIncludes(r.out, "GREEN");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("verify-status without a done contract accepts GREEN as today (RNF-03)", async () => {
  const bin = await fakeGhBin({ 41: "## Description\nNo contract here.\n" });
  const { root, worktree } = await contractWorktree("perf/41-checkout", "");
  try {
    const r = await runChecksWithGh(bin, worktree, "verify-status");
    assertEquals(r.code, 0, r.out);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("verify-status does not require evidence for BLOCKED_WAITING", async () => {
  const bin = await fakeGhBin({ 41: CONTRACT_BODY });
  const { root, worktree, statusFile } = await contractWorktree("perf/41-checkout", "");
  try {
    await Deno.writeTextFile(statusFile, "Status: BLOCKED_WAITING\nIteration: 1/5 (Issue #41)\n");
    const r = await runChecksWithGh(bin, worktree, "verify-status");
    assertEquals(r.code, 0, r.out);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("contract-gate fails naming the protected path the diff touches", async () => {
  const bin = await fakeGhBin({ 41: CONTRACT_BODY });
  const { root, worktree, statusFile } = await contractWorktree(
    "perf/41-checkout",
    CONTRACT_EVIDENCE + "\n",
  );
  try {
    await Deno.mkdir(`${worktree}/src/payments`, { recursive: true });
    await Deno.writeTextFile(`${worktree}/src/payments/charge.ts`, "export const x = 1;\n");
    await Deno.writeTextFile(`${worktree}/src/cart.ts`, "export const y = 1;\n");
    await git(["add", "."], worktree);
    await git(["commit", "-q", "-m", "change"], worktree);

    const r = await runChecksWithGh(bin, worktree, "contract-gate", "main", statusFile, "41");
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "src/payments/charge.ts");
    assertStringIncludes(r.out, "src/payments/**");
    assertEquals(r.out.includes("src/cart.ts"), false);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("contract-gate passes when no protected path changed and the evidence is complete", async () => {
  const bin = await fakeGhBin({ 41: CONTRACT_BODY });
  const { root, worktree, statusFile } = await contractWorktree(
    "perf/41-checkout",
    CONTRACT_EVIDENCE + "\n",
  );
  try {
    await Deno.writeTextFile(`${worktree}/cart.ts`, "export const y = 1;\n");
    await git(["add", "."], worktree);
    await git(["commit", "-q", "-m", "change"], worktree);

    const r = await runChecksWithGh(bin, worktree, "contract-gate", "main", statusFile, "41");
    assertEquals(r.code, 0, r.out);
    assertStringIncludes(r.out, "DONE_CONTRACT_OK");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("contract-gate fails when a protected behavior has no Evidence: line", async () => {
  const bin = await fakeGhBin({ 41: CONTRACT_BODY });
  const { root, worktree, statusFile } = await contractWorktree(
    "perf/41-checkout",
    "Evidence:\n- before/after p95 timings: 3.4 s -> 1.7 s\n",
  );
  try {
    const r = await runChecksWithGh(bin, worktree, "contract-gate", "main", statusFile, "41");
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "payments API responses");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("contract-gate without a done contract passes as today (RNF-03)", async () => {
  const bin = await fakeGhBin({ 41: "## Description\nNo contract.\n" });
  const { root, worktree, statusFile } = await contractWorktree("perf/41-checkout", "");
  try {
    await Deno.mkdir(`${worktree}/src/payments`, { recursive: true });
    await Deno.writeTextFile(`${worktree}/src/payments/charge.ts`, "export const x = 1;\n");
    await git(["add", "."], worktree);
    await git(["commit", "-q", "-m", "change"], worktree);

    const r = await runChecksWithGh(bin, worktree, "contract-gate", "main", statusFile, "41");
    assertEquals(r.code, 0, r.out);
    assertStringIncludes(r.out, "NO_DONE_CONTRACT");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("evidence prints the Evidence: block for the PR body, neutralized", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const f = `${dir}/status.md`;
    await Deno.writeTextFile(
      f,
      "Status: GREEN\nEvidence:\n- timings: 3.4 s -> 1.7 s, closes #12\n- recording: docs/e.webm\nDecisions:\n- x — y\n",
    );
    const r = await runVetorChecks(dir, "evidence", f);
    assertEquals(r.code, 0, r.stderr);
    assertEquals(
      r.stderr.trim(),
      "- timings: 3.4 s -> 1.7 s, `closes #12`\n- recording: docs/e.webm",
    );
    const none = await runVetorChecks(dir, "evidence", `${dir}/absent.md`);
    assertEquals(none.code, 0);
    assertEquals(none.stderr, "");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// --- Review round 1 of #787: fail closed in contract-gate, path forms, quotePath ---------------

Deno.test("contract-gate fails on a malformed Done contract, naming the issue and the reason", async () => {
  const bin = await fakeGhBin({ 41: "## Done contract\nEvidence: timings\n" });
  const { root, worktree, statusFile } = await contractWorktree("perf/41-checkout", "");
  try {
    const r = await runChecksWithGh(bin, worktree, "contract-gate", "main", statusFile, "41");
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "#41");
    assertStringIncludes(r.out, "Goal");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("contract-gate fails closed when the issue lookup fails", async () => {
  const bin = await fakeGhBin({});
  const { root, worktree, statusFile } = await contractWorktree("perf/41-checkout", "");
  try {
    const r = await runChecksWithGh(bin, worktree, "contract-gate", "main", statusFile, "41");
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "#41");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("verify-status only warns on a malformed contract or a failed lookup", async () => {
  const cases: Record<number, string>[] = [{ 41: "## Done contract\nEvidence: timings\n" }, {}];
  for (const bodies of cases) {
    const bin = await fakeGhBin(bodies);
    const { root, worktree } = await contractWorktree("perf/41-checkout", "");
    try {
      const r = await runChecksWithGh(bin, worktree, "verify-status");
      assertEquals(r.code, 0, r.out);
      assertStringIncludes(r.out, "#41");
    } finally {
      await Deno.remove(root, { recursive: true });
      await Deno.remove(bin, { recursive: true });
    }
  }
});

Deno.test("contract-gate protects backtick paths with spaces and bare names the repository knows", async () => {
  const body =
    "## Done contract\nGoal: p95 under 2 s\nMust not change: `src/a b/c.ts` ; Makefile\n";
  const bin = await fakeGhBin({ 41: body });
  const { root, worktree, statusFile } = await contractWorktree("perf/41-checkout", "");
  try {
    await Deno.mkdir(`${worktree}/src/a b`, { recursive: true });
    await Deno.writeTextFile(`${worktree}/src/a b/c.ts`, "export const x = 1;\n");
    await Deno.writeTextFile(`${worktree}/Makefile`, "all:\n");
    await git(["add", "."], worktree);
    await git(["commit", "-q", "-m", "change"], worktree);

    const r = await runChecksWithGh(bin, worktree, "contract-gate", "main", statusFile, "41");
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "protected path changed: src/a b/c.ts");
    assertStringIncludes(r.out, "protected path changed: Makefile");
    assertEquals(r.out.includes("no Evidence:"), false, r.out);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

Deno.test("contract-gate names a non-ASCII protected path unquoted", async () => {
  const bin = await fakeGhBin({ 41: CONTRACT_BODY });
  const { root, worktree, statusFile } = await contractWorktree(
    "perf/41-checkout",
    CONTRACT_EVIDENCE + "\n",
  );
  try {
    await Deno.mkdir(`${worktree}/src/payments`, { recursive: true });
    await Deno.writeTextFile(`${worktree}/src/payments/ação.ts`, "export const x = 1;\n");
    await git(["add", "."], worktree);
    await git(["commit", "-q", "-m", "change"], worktree);

    const r = await runChecksWithGh(bin, worktree, "contract-gate", "main", statusFile, "41");
    assertEquals(r.code, 1, r.out);
    assertStringIncludes(r.out, "src/payments/ação.ts");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(bin, { recursive: true });
  }
});

// draft-inspect (RF-08): reflow outside the formatter scope, writes outside the worktree
async function makeDraftFixture() {
  const worktree = await makeRepo();
  const root = await makeRepo();
  await Deno.writeTextFile(
    `${worktree}/deno.json`,
    JSON.stringify({ fmt: { include: ["scripts/"] } }),
  );
  await Deno.mkdir(`${worktree}/scripts`);
  await Deno.mkdir(`${worktree}/skills`);
  await Deno.writeTextFile(`${worktree}/scripts/a.ts`, "export const a = 1;\n");
  await Deno.writeTextFile(`${worktree}/skills/doc.md`, "one two three\nfour five six\n");
  await git(["add", "."], worktree);
  await git(["commit", "-q", "-m", "base"], worktree);
  await Deno.writeTextFile(`${root}/README.md`, "root\n");
  await git(["add", "."], root);
  await git(["commit", "-q", "-m", "root"], root);
  const beforeFile = `${worktree}.before`;
  const snap = await runVetorChecks(worktree, "draft-inspect", "snapshot-root", root);
  await Deno.writeTextFile(beforeFile, snap.stderr);
  return { worktree, root, beforeFile };
}

Deno.test("draft-inspect removes a reflow-only hunk outside the formatter scope", async () => {
  const { worktree, root, beforeFile } = await makeDraftFixture();
  await Deno.writeTextFile(`${worktree}/scripts/a.ts`, "export const a = 2;\n");
  await Deno.writeTextFile(`${worktree}/skills/doc.md`, "one two\nthree four five\nsix\n");
  const result = await runVetorChecks(worktree, "draft-inspect", "HEAD", root, beforeFile);
  assertEquals(result.code, 0);
  assertStringIncludes(result.stderr, "REFLOW removed (outside formatter scope): skills/doc.md");
  assertEquals(
    await Deno.readTextFile(`${worktree}/skills/doc.md`),
    "one two three\nfour five six\n",
  );
  assertEquals(await Deno.readTextFile(`${worktree}/scripts/a.ts`), "export const a = 2;\n");
});

Deno.test("draft-inspect rejects a file written outside the worktree", async () => {
  const { worktree, root, beforeFile } = await makeDraftFixture();
  await Deno.writeTextFile(`${worktree}/scripts/a.ts`, "export const a = 2;\n");
  await Deno.writeTextFile(`${root}/stray.txt`, "leak\n");
  const result = await runVetorChecks(worktree, "draft-inspect", "HEAD", root, beforeFile);
  assertEquals(result.code, 1);
  assertStringIncludes(result.stderr, "files written outside the worktree");
  assertStringIncludes(result.stderr, "stray.txt");
});

Deno.test("draft-inspect accepts a clean draft", async () => {
  const { worktree, root, beforeFile } = await makeDraftFixture();
  await Deno.writeTextFile(`${worktree}/scripts/a.ts`, "export const a = 2;\n");
  const result = await runVetorChecks(worktree, "draft-inspect", "HEAD", root, beforeFile);
  assertEquals(result.code, 0);
  assertStringIncludes(result.stderr, "CLEAN");
});

// draft-inspect round 2: real exit codes, whitespace-sensitive files, root hash snapshot
async function runChecksRaw(cwd: string, ...args: string[]) {
  const out = await new Deno.Command("bash", {
    args: [SCRIPT, ...args],
    cwd,
    stdout: "piped",
    stderr: "piped",
  })
    .output();
  return {
    code: out.code,
    stdout: new TextDecoder().decode(out.stdout),
    stderr: new TextDecoder().decode(out.stderr),
  };
}

async function makeInspectFixture(
  files: Record<string, string>,
  denoJson: string = JSON.stringify({ fmt: { include: ["scripts/"] } }),
) {
  const worktree = await makeRepo();
  const root = await makeRepo();
  await Deno.writeTextFile(`${worktree}/deno.json`, denoJson);
  await Deno.mkdir(`${worktree}/scripts`);
  await Deno.mkdir(`${worktree}/skills`);
  await Deno.writeTextFile(`${worktree}/scripts/a.ts`, "export const a = 1;\n");
  for (const [name, text] of Object.entries(files)) {
    await Deno.writeTextFile(`${worktree}/${name}`, text);
  }
  await git(["add", "."], worktree);
  await git(["commit", "-q", "-m", "base"], worktree);
  await Deno.writeTextFile(`${root}/README.md`, "root\n");
  await git(["add", "."], root);
  await git(["commit", "-q", "-m", "root"], root);
  const beforeFile = `${worktree}.before`;
  await Deno.writeTextFile(
    beforeFile,
    (await runChecksRaw(worktree, "draft-inspect", "snapshot-root", root)).stdout,
  );
  const inspect = () => runChecksRaw(worktree, "draft-inspect", "HEAD", root, beforeFile);
  return { worktree, root, beforeFile, inspect };
}

Deno.test("draft-inspect keeps 'a b' -> 'ab' (word boundary is semantic)", async () => {
  const f = await makeInspectFixture({ "skills/x.md": "a b\n" });
  await Deno.writeTextFile(`${f.worktree}/skills/x.md`, "ab\n");
  await Deno.writeTextFile(`${f.worktree}/scripts/a.ts`, "export const a = 2;\n");
  const r = await f.inspect();
  assertEquals(r.code, 0);
  assertEquals(await Deno.readTextFile(`${f.worktree}/skills/x.md`), "ab\n");
});

Deno.test("draft-inspect keeps a changed Markdown code-block indent", async () => {
  const base = "intro\n\n```yaml\nk:\n  v: 1\n```\n";
  const f = await makeInspectFixture({ "skills/x.md": base });
  const edited = "intro\n\n```yaml\nk:\n    v: 1\n```\n";
  await Deno.writeTextFile(`${f.worktree}/skills/x.md`, edited);
  await Deno.writeTextFile(`${f.worktree}/scripts/a.ts`, "export const a = 2;\n");
  assertEquals((await f.inspect()).code, 0);
  assertEquals(await Deno.readTextFile(`${f.worktree}/skills/x.md`), edited);
});

Deno.test("draft-inspect keeps a YAML indent change", async () => {
  const f = await makeInspectFixture({ "skills/x.yml": "k:\n  v: 1\n" });
  await Deno.writeTextFile(`${f.worktree}/skills/x.yml`, "k:\n    v: 1\n");
  await Deno.writeTextFile(`${f.worktree}/scripts/a.ts`, "export const a = 2;\n");
  assertEquals((await f.inspect()).code, 0);
  assertEquals(await Deno.readTextFile(`${f.worktree}/skills/x.yml`), "k:\n    v: 1\n");
});

Deno.test("draft-inspect keeps a mixed file (reflow plus a real edit)", async () => {
  const f = await makeInspectFixture({ "skills/x.md": "one two three\nfour five\n" });
  const edited = "one two\nthree four five six\n";
  await Deno.writeTextFile(`${f.worktree}/skills/x.md`, edited);
  await Deno.writeTextFile(`${f.worktree}/scripts/a.ts`, "export const a = 2;\n");
  assertEquals((await f.inspect()).code, 0);
  assertEquals(await Deno.readTextFile(`${f.worktree}/skills/x.md`), edited);
});

Deno.test("draft-inspect backs up the draft before restoring a reflow and prints streams", async () => {
  const f = await makeInspectFixture({ "skills/x.md": "one two three\nfour five\n" });
  await Deno.writeTextFile(`${f.worktree}/skills/x.md`, "one two\nthree four five\n");
  await Deno.writeTextFile(`${f.worktree}/scripts/a.ts`, "export const a = 2;\n");
  const r = await f.inspect();
  assertEquals(r.code, 0);
  assertStringIncludes(r.stdout, "REFLOW removed");
  assertStringIncludes(r.stdout, "CLEAN");
  assertStringIncludes(r.stdout, "vetor-draft-backup");
  assertEquals(await Deno.readTextFile(`${f.worktree}/skills/x.md`), "one two three\nfour five\n");
});

Deno.test("draft-inspect rejects a draft-scan finding with exit 1", async () => {
  const f = await makeInspectFixture({});
  await Deno.writeTextFile(`${f.worktree}/scripts/a.ts`, "export const a = '\u0001';\n");
  const r = await f.inspect();
  assertEquals(r.code, 1);
  assertStringIncludes(r.stderr, "REJECTED");
});

Deno.test("draft-inspect exits 2 on an unsupported fmt include and on a bad deno.json", async () => {
  const glob = await makeInspectFixture({}, JSON.stringify({ fmt: { include: ["scripts/**"] } }));
  await Deno.writeTextFile(`${glob.worktree}/scripts/a.ts`, "export const a = 2;\n");
  assertEquals((await glob.inspect()).code, 2);
  const bad = await makeInspectFixture({}, "{ not json");
  await Deno.writeTextFile(`${bad.worktree}/scripts/a.ts`, "export const a = 2;\n");
  assertEquals((await bad.inspect()).code, 2);
});

Deno.test("draft-inspect rejects a second edit to a root file that was already dirty", async () => {
  const f = await makeInspectFixture({});
  await Deno.writeTextFile(`${f.root}/README.md`, "dirty once\n");
  await Deno.writeTextFile(
    f.beforeFile,
    (await runChecksRaw(f.worktree, "draft-inspect", "snapshot-root", f.root)).stdout,
  );
  await Deno.writeTextFile(`${f.worktree}/scripts/a.ts`, "export const a = 2;\n");
  assertEquals((await f.inspect()).code, 0);
  await Deno.writeTextFile(`${f.root}/README.md`, "dirty twice\n");
  const r = await f.inspect();
  assertEquals(r.code, 1);
  assertStringIncludes(r.stderr, "outside the worktree");
});

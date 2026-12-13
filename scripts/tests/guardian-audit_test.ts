import { assert, assertEquals } from "@std/assert";
import {
  type CheckResult,
  defaultExec,
  type Exec,
  lookupIssueState,
  migrationFindings,
  renderMarkdown,
  runAudit,
} from "../guardian-audit.ts";

// Issue #578: auditoria determinística e somente leitura do guardian.

async function git(args: string[], cwd: string) {
  const out = await new Deno.Command("git", { args, cwd, stdout: "null", stderr: "piped" })
    .output();
  if (out.code !== 0) throw new Error(new TextDecoder().decode(out.stderr));
}

/** git e bash reais; gh e docker simulados. */
function execWith(fakes: Record<string, { code: number; stdout: string }>): Exec {
  return (command, args, cwd) => {
    const key = `${command} ${args.join(" ")}`;
    const fake = Object.entries(fakes).find(([prefix]) => key.startsWith(prefix));
    if (fake) return Promise.resolve(fake[1]);
    if (command === "gh" || command === "docker") return Promise.resolve({ code: 1, stdout: "" });
    return defaultExec(command, args, cwd);
  };
}

async function fixtureRepo(): Promise<string> {
  const root = await Deno.realPath(await Deno.makeTempDir());
  await git(["init", "-q", "-b", "main"], root);
  await git(["config", "user.email", "t@example.com"], root);
  await git(["config", "user.name", "T"], root);
  await git(["commit", "-q", "--allow-empty", "-m", "init"], root);
  await Deno.mkdir(`${root}/.claude/vetor/status`, { recursive: true });
  await Deno.writeTextFile(`${root}/.claude/vetor/config.json`, '{ "a": 1, }');
  await Deno.writeTextFile(`${root}/.claude/vetor/ok.json`, "{}");
  await Deno.writeTextFile(`${root}/.claude/vetor/status/feat-9-sumiu.md`, "Status: GREEN\n");
  await Deno.mkdir(`${root}/.claude/worktrees/residuo`, { recursive: true });
  await Deno.mkdir(`${root}/app/db/migration`, { recursive: true });
  for (
    const f of ["V1__init.sql", "V2__users.sql", "V4__orders.sql", "V4__dup.sql", "Vx_ruim.sql"]
  ) {
    await Deno.writeTextFile(`${root}/app/db/migration/${f}`, "");
  }
  await Deno.mkdir(`${root}/.claude/rules/vetor/best-practices`, { recursive: true });
  await Deno.writeTextFile(
    `${root}/.claude/rules/vetor/best-practices/deno.md`,
    "> Gerado por `/vetor:stack-practices` ... via Context7 em 2026-01-01.\n",
  );
  return root;
}

function snapshot(root: string): string {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of Deno.readDirSync(dir)) {
      const p = `${dir}/${e.name}`;
      if (e.name === ".git") continue;
      if (e.isDirectory) walk(p);
      else out.push(`${p}:${Deno.statSync(p).mtime?.getTime()}:${Deno.readTextFileSync(p).length}`);
      if (e.isDirectory) out.push(`${p}/`);
    }
  };
  walk(root);
  return out.sort().join("\n");
}

const byId = (results: CheckResult[], id: string) => results.find((r) => r.id === id)!;

Deno.test("guardian-audit: acha JSON inválido, migrations, residual, status órfão e regra velha", async () => {
  const root = await fixtureRepo();
  try {
    const results = await runAudit(root, execWith({}), Date.parse("2026-11-09"));
    assertEquals(byId(results, "json").findings.map((f) => f.path), [".claude/vetor/config.json"]);
    assertEquals(byId(results, "json").findings[0].fix?.kind, "rewrite-json");
    const migrations = byId(results, "migrations").findings.map((f) => f.message).join("\n");
    assert(migrations.includes("buraco de versão: V2 → V4"));
    assert(migrations.includes("V4 duplicada"));
    assert(migrations.includes("Vx_ruim.sql"));
    assertEquals(byId(results, "residual-dirs").findings.length, 1);
    const orphan = byId(results, "orphan-status");
    assertEquals(orphan.findings.length, 1);
    assert(orphan.findings[0].fix?.command?.includes("archive-orphan-status"));
    assertEquals(byId(results, "practices-staleness").findings.length, 1);
    assertEquals(byId(results, "dependabot").status, "skipped");
    assertEquals(byId(results, "docker").status, "skipped");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("guardian-audit: nunca escreve no repositório nem altera o git", async () => {
  const root = await fixtureRepo();
  try {
    const before = snapshot(root);
    await runAudit(root, execWith({}));
    assertEquals(snapshot(root), before);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("guardian-audit: Dependabot com conflito vira achado com correção de rebase", async () => {
  const root = await fixtureRepo();
  try {
    const prs = [
      { number: 7, title: "bump", mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" },
      { number: 8, title: "bump", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" },
    ];
    const results = await runAudit(
      root,
      execWith({ "gh pr list --author": { code: 0, stdout: JSON.stringify(prs) } }),
    );
    const dependabot = byId(results, "dependabot");
    assertEquals(dependabot.findings.length, 1);
    assertEquals(dependabot.findings[0].fix?.kind, "dependabot-rebase");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("guardian-audit: container parado ou unhealthy vira achado, sem correção", async () => {
  const root = await fixtureRepo();
  try {
    const results = await runAudit(
      root,
      execWith({
        "docker ps": {
          code: 0,
          stdout:
            "db|running|Up 2 hours (healthy)\napi|exited|Exited (1)\nweb|running|Up (unhealthy)\n",
        },
      }),
    );
    const docker = byId(results, "docker");
    assertEquals(docker.findings.length, 2);
    assert(docker.findings.every((f) => f.fix === undefined));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("guardian-audit: migrationFindings aceita sequência contínua", () => {
  assertEquals(migrationFindings(["V1__a.sql", "V2__b.sql", "README.md"], "db"), []);
});

Deno.test("guardian-audit: o relatório em Markdown separa Found, Hardened e Skipped", () => {
  const md = renderMarkdown([
    { id: "a", name: "A", status: "finding", findings: [{ message: "x" }] },
    { id: "b", name: "B", status: "ok", findings: [], detail: "3 arquivos" },
    { id: "c", name: "C", status: "skipped", findings: [], detail: "sem dados" },
  ], "2026-11-09");
  assert(md.includes("### Found (problemas detectados)\n- A: x"));
  assert(md.includes("- B: ✅ 3 arquivos"));
  assert(md.includes("- C: skipped (sem dados)"));
});

Deno.test("guardian-audit CLI: exit 1 com achados e Markdown no --format md", async () => {
  const root = await fixtureRepo();
  try {
    const out = await new Deno.Command("deno", {
      args: [
        "run",
        "-A",
        new URL("../guardian-audit.ts", import.meta.url).pathname,
        "--format",
        "md",
        root,
      ],
      stdout: "piped",
      stderr: "null",
    }).output();
    assertEquals(out.code, 1);
    assert(new TextDecoder().decode(out.stdout).startsWith("## Guardian Report"));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("guardian-audit: placeholders órfãos citam arquivo, linha, issue e estado, com 1 consulta por issue", async () => {
  const root = await fixtureRepo();
  try {
    await Deno.writeTextFile(
      `${root}/a.ts`,
      "x\n// VETOR-PLACEHOLDER(#1) aberta\n// VETOR-PLACEHOLDER(#2) fechada\n// VETOR-PLACEHOLDER(#2) de novo\n",
    );
    await Deno.writeTextFile(
      `${root}/b.md`,
      "VETOR-PLACEHOLDER(#3) nao planejada\nVETOR-PLACEHOLDER(#4) some\n",
    );
    await git(["add", "a.ts", "b.md"], root);
    await git(["commit", "-q", "-m", "ph"], root);
    const queried: string[] = [];
    const states: Record<string, string> = {
      "1": '{"state":"OPEN","stateReason":""}',
      "2": '{"state":"CLOSED","stateReason":"COMPLETED"}',
      "3": '{"state":"CLOSED","stateReason":"NOT_PLANNED"}',
    };
    const exec: Exec = (command, args, cwd) => {
      if (command === "gh" && args[0] === "auth") return Promise.resolve({ code: 0, stdout: "" });
      if (command === "gh" && args[0] === "issue") {
        queried.push(args[2]);
        const s = states[args[2]];
        return Promise.resolve(
          s ? { code: 0, stdout: s } : {
            code: 1,
            stdout: "",
            stderr: "GraphQL: Could not resolve to an Issue with the number of 4.",
          },
        );
      }
      return execWith({})(command, args, cwd);
    };
    const r = byId(await runAudit(root, exec), "orphan-placeholders");
    assertEquals(r.status, "finding");
    assertEquals(queried.sort(), ["1", "2", "3", "4"]);
    const msgs = r.findings.map((f) => `${f.path}|${f.message}`).sort();
    assertEquals(msgs.length, 4);
    assert(msgs.some((m) => m.includes("a.ts:3") && m.includes("#2") && m.includes("closed")));
    assert(msgs.some((m) => m.includes("b.md:1") && m.includes("#3") && m.includes("not planned")));
    assert(msgs.some((m) => m.includes("b.md:2") && m.includes("#4") && m.includes("nonexistent")));
    assert(!msgs.some((m) => m.includes("#1")));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("guardian-audit: placeholders sem gh autenticado ficam skipped", async () => {
  const root = await fixtureRepo();
  try {
    const r = byId(await runAudit(root, execWith({})), "orphan-placeholders");
    assertEquals(r.status, "skipped");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

function placeholderExec(
  gh: (issue: string) => { code: number; stdout: string; stderr?: string },
): Exec {
  return (command, args, cwd) => {
    if (command === "gh" && args[0] === "auth") return Promise.resolve({ code: 0, stdout: "" });
    if (command === "gh" && args[0] === "issue") return Promise.resolve(gh(args[2]));
    return execWith({})(command, args, cwd);
  };
}

Deno.test("guardian-audit: falha ambígua do gh não vira finding de issue inexistente", async () => {
  const root = await fixtureRepo();
  try {
    await Deno.writeTextFile(
      `${root}/a.ts`,
      "// VETOR-PLACEHOLDER(#7) x\n// VETOR-PLACEHOLDER(#8) y\n",
    );
    await git(["add", "a.ts"], root);
    await git(["commit", "-q", "-m", "ph"], root);
    const exec = placeholderExec((n) =>
      n === "7"
        ? { code: 1, stdout: "", stderr: "error connecting to api.github.com" }
        : { code: 0, stdout: '{"state":"OPEN"}' }
    );
    const r = byId(await runAudit(root, exec), "orphan-placeholders");
    assertEquals(r.findings.length, 0);
    assert(r.detail?.includes("não verificad"));
    // todas as consultas falham => skipped
    const all = placeholderExec(() => ({ code: 1, stdout: "", stderr: "timeout" }));
    assertEquals(byId(await runAudit(root, all), "orphan-placeholders").status, "skipped");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("guardian-audit: caminho com ':' não é fatiado", async () => {
  const root = await fixtureRepo();
  try {
    await Deno.mkdir(`${root}/d:e`, { recursive: true });
    await Deno.writeTextFile(`${root}/d:e/a.ts`, "x\n// VETOR-PLACEHOLDER(#9) y\n");
    await git(["add", "."], root);
    await git(["commit", "-q", "-m", "ph"], root);
    const exec = placeholderExec(() => ({ code: 0, stdout: '{"state":"CLOSED"}' }));
    const r = byId(await runAudit(root, exec), "orphan-placeholders");
    assertEquals(r.findings.length, 1);
    assertEquals(r.findings[0].path, "d:e/a.ts");
    assert(r.findings[0].message.includes("d:e/a.ts:2"));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("guardian-audit: lookupIssueState classifica estados e falhas", async () => {
  const mk = (r: { code: number; stdout: string; stderr?: string }): Exec => () =>
    Promise.resolve(r);
  const st = (r: { code: number; stdout: string; stderr?: string }) =>
    lookupIssueState("1", mk(r), ".");
  assertEquals(await st({ code: 0, stdout: '{"state":"OPEN"}' }), "open");
  assertEquals(await st({ code: 0, stdout: '{"state":"CLOSED"}' }), "closed");
  assertEquals(
    await st({ code: 0, stdout: '{"state":"CLOSED","stateReason":"NOT_PLANNED"}' }),
    "closed (not planned)",
  );
  assertEquals(
    await st({
      code: 1,
      stdout: "",
      stderr: "GraphQL: Could not resolve to an Issue with the number of 4.",
    }),
    "nonexistent",
  );
  assertEquals(await st({ code: 1, stdout: "", stderr: "rate limit exceeded" }), "unknown");
  assertEquals(await st({ code: 1, stdout: "" }), "unknown");
  assertEquals(await st({ code: 0, stdout: "<html>" }), "unknown");
  assertEquals(await st({ code: 0, stdout: "" }), "unknown");
});

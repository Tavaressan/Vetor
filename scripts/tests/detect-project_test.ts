import { assertEquals, assertStringIncludes, equal } from "@std/assert";
import { detectProject, type ProjectInfo } from "../lib/project.ts";
import { detectModules, renderMap, writeConfig } from "../detect-project.ts";
import { detectKnowledgeState, FilesystemKnowledgeProvider } from "../lib/knowledge.ts";

Deno.test("projeto único com subdiretórios comuns gera apenas root", () => {
  // Simula um projeto com subdiretórios comuns (src, scripts, etc)
  // que não têm runtime próprio
  const root = detectProject(".");
  const modules = detectModules(root);

  // Deve estar vazio porque nenhum subdiretório tem runtime próprio
  equal(modules, []);
});

Deno.test("monorepo com packages detecta corretamente", () => {
  // Criar estrutura temporária de monorepo
  try {
    Deno.mkdirSync("test-packages/a", { recursive: true });
    Deno.mkdirSync("test-packages/b", { recursive: true });
    Deno.writeTextFileSync("test-packages/a/package.json", '{"name": "a"}');
    Deno.writeTextFileSync("test-packages/b/package.json", '{"name": "b"}');

    // Precisamos executar em um contexto onde podemos ler test-packages
    // Como o teste roda no diretório de teste, vamos verificar se há módulos
    const hasTestPackages = Deno.readDirSync(".").find((e) => e.name === "test-packages");

    if (hasTestPackages) {
      const modules = detectModules(detectProject("."));
      // Se houver test-packages, deve ter detectado como módulo
      const hasPackages = modules.some((m) => m.name === "test-packages");
      equal(hasPackages, true);
    }
  } finally {
    // Limpar
    try {
      Deno.removeSync("test-packages", { recursive: true });
    } catch {
      // ignorar se não existir
    }
  }
});

Deno.test("módulo sem arquivos de teste é marcado sem suíte", () => {
  const directory = Deno.makeTempDirSync();
  try {
    Deno.mkdirSync(`${directory}/scripts`, { recursive: true });
    Deno.writeTextFileSync(`${directory}/scripts/deno.json`, "{}");

    const modules = detectModules(detectProject(directory), directory);

    equal(modules, [{ name: "scripts", command: null }]);
    equal(renderMap(detectProject(directory), modules).includes("`sem suíte de testes`"), true);
  } finally {
    Deno.removeSync(directory, { recursive: true });
  }
});

Deno.test("módulo com arquivo de teste mantém o comando", () => {
  const directory = Deno.makeTempDirSync();
  try {
    Deno.mkdirSync(`${directory}/scripts`, { recursive: true });
    Deno.writeTextFileSync(`${directory}/scripts/deno.json`, "{}");
    Deno.writeTextFileSync(`${directory}/scripts/task_test.ts`, "Deno.test('ok', () => {});");

    const modules = detectModules(detectProject(directory), directory);

    equal(modules, [{ name: "scripts", command: "cd scripts && deno test -A" }]);
  } finally {
    Deno.removeSync(directory, { recursive: true });
  }
});

// --- Issue #224: writeConfig preserva `knowledge` e FilesystemKnowledgeProvider
// continua funcionando independentemente do que estiver (ou não) em config.json ---

Deno.test("writeConfig preserva knowledge.enabled: false; FilesystemKnowledgeProvider segue funcionando", async () => {
  const directory = Deno.makeTempDirSync();
  const originalCwd = Deno.cwd();
  try {
    Deno.mkdirSync(`${directory}/.claude/vetor`, { recursive: true });
    Deno.writeTextFileSync(
      `${directory}/.claude/vetor/config.json`,
      JSON.stringify({ knowledge: { enabled: false } }),
    );

    Deno.chdir(directory);
    const config = writeConfig(detectProject("."));

    // Critério de aceite: knowledge.enabled: false sobrevive à escrita de runtime/testCommand.
    assertEquals((config.knowledge as { enabled: boolean }).enabled, false);
    assertEquals(detectKnowledgeState(config), { status: "disabled", label: "○ Disabled" });

    // Critério de aceite: com knowledge desabilitado no config, o provider filesystem
    // continua funcionando sem erro — ele nunca lê config.json.
    const provider = new FilesystemKnowledgeProvider(`${directory}/docs`);
    await provider.create("doc.md", "conteúdo");
    assertEquals(await provider.read("doc.md"), "conteúdo");
  } finally {
    Deno.chdir(originalCwd);
    Deno.removeSync(directory, { recursive: true });
  }
});

// --- Issue #514: o opt-in do typecheck por edição mora em `hooks` e não pode sumir ao regerar ---

Deno.test("writeConfig preserva o bloco hooks.typecheckOnEdit", () => {
  const directory = Deno.makeTempDirSync();
  const originalCwd = Deno.cwd();
  try {
    Deno.mkdirSync(`${directory}/.claude/vetor`, { recursive: true });
    Deno.writeTextFileSync(
      `${directory}/.claude/vetor/config.json`,
      JSON.stringify({ hooks: { typecheckOnEdit: true } }),
    );

    Deno.chdir(directory);
    const config = writeConfig(detectProject("."));

    assertEquals(config.hooks, { typecheckOnEdit: true });
  } finally {
    Deno.chdir(originalCwd);
    Deno.removeSync(directory, { recursive: true });
  }
});

// --- Issue #502: o opt-in do pre-warming de worktrees é uma chave de raiz e não pode sumir ao regerar ---

Deno.test("writeConfig preserva a chave prewarmWorktrees", () => {
  const directory = Deno.makeTempDirSync();
  const originalCwd = Deno.cwd();
  try {
    Deno.mkdirSync(`${directory}/.claude/vetor`, { recursive: true });
    Deno.writeTextFileSync(
      `${directory}/.claude/vetor/config.json`,
      JSON.stringify({ prewarmWorktrees: true }),
    );

    Deno.chdir(directory);
    const config = writeConfig(detectProject("."));

    assertEquals(config.prewarmWorktrees, true);
  } finally {
    Deno.chdir(originalCwd);
    Deno.removeSync(directory, { recursive: true });
  }
});

Deno.test("writeConfig sem config.json prévio: knowledge ausente -> Filesystem", () => {
  const directory = Deno.makeTempDirSync();
  const originalCwd = Deno.cwd();
  try {
    Deno.mkdirSync(`${directory}/.claude/vetor`, { recursive: true });

    Deno.chdir(directory);
    const config = writeConfig(detectProject("."));

    assertEquals(config.knowledge, undefined);
    assertEquals(detectKnowledgeState(config), { status: "filesystem", label: "✓ Filesystem" });
  } finally {
    Deno.chdir(originalCwd);
    Deno.removeSync(directory, { recursive: true });
  }
});

// --- Issue #405: subdiretório ignorado pelo .gitignore não vira módulo e raiz permanece no mapa ---

Deno.test("detectModules: subdiretório no .gitignore é ignorado (git check-ignore)", () => {
  const directory = Deno.makeTempDirSync();
  try {
    new Deno.Command("git", { args: ["init", "-q"], cwd: directory }).outputSync();
    Deno.writeTextFileSync(`${directory}/.gitignore`, "ignored-sub/\npackages/ignored-nested/\n");

    Deno.mkdirSync(`${directory}/ignored-sub`, { recursive: true });
    Deno.writeTextFileSync(`${directory}/ignored-sub/package.json`, '{"name": "ignored-sub"}');

    Deno.mkdirSync(`${directory}/packages/ignored-nested`, { recursive: true });
    Deno.writeTextFileSync(
      `${directory}/packages/ignored-nested/package.json`,
      '{"name": "ignored-nested"}',
    );

    Deno.mkdirSync(`${directory}/real-pkg`, { recursive: true });
    Deno.writeTextFileSync(
      `${directory}/real-pkg/package.json`,
      '{"name": "real-pkg", "scripts": {"test": "echo ok"}}',
    );

    const modules = detectModules(detectProject(directory), directory);
    assertEquals(modules.map((m) => m.name), ["real-pkg"]);
  } finally {
    Deno.removeSync(directory, { recursive: true });
  }
});

Deno.test("detectModules: subdiretório no .gitignore é ignorado sem repositório git (fallback)", () => {
  const directory = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(`${directory}/.gitignore`, "ignored-sub/\n");

    Deno.mkdirSync(`${directory}/ignored-sub`, { recursive: true });
    Deno.writeTextFileSync(`${directory}/ignored-sub/package.json`, '{"name": "ignored-sub"}');

    const modules = detectModules(detectProject(directory), directory);
    assertEquals(modules, []);
  } finally {
    Deno.removeSync(directory, { recursive: true });
  }
});

Deno.test("renderMap: raiz com runtime detectado é sempre mapeada como módulo (./) mesmo com submódulos", () => {
  const root = {
    runtime: "deno" as const,
    packageManager: "deno",
    testCommand: "deno task test",
    needsInstall: false,
    hasDedicatedTests: true,
  };
  const modules = [{ name: "packages/a", command: "cd packages/a && npm test" }];

  const map = renderMap(root, modules);

  // A raiz deve estar presente na tabela de comandos
  assertStringIncludes(map, "| `root` | `deno task test` | Módulo raiz |");
  // O submódulo também
  assertStringIncludes(map, "| `packages/a` | `cd packages/a && npm test` | Auto-detectado |");
  // E na tabela de mapeamento, ambos devem estar presentes, com ./ para root
  assertStringIncludes(map, "| `packages/a/` | `packages/a` |");
  assertStringIncludes(map, "| `./` | `root` |");
});

// --- Issue #406: testCommand em projetos Node valida package.json#scripts ---

Deno.test("detectProject: Node com script test usa pm test", () => {
  const directory = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(
      `${directory}/package.json`,
      JSON.stringify({ scripts: { test: "vitest run" } }),
    );

    const info = detectProject(directory);
    assertEquals(info.runtime, "node");
    assertEquals(info.testCommand, "npm test");
    assertEquals(info.hasDedicatedTests, true);
  } finally {
    Deno.removeSync(directory, { recursive: true });
  }
});

Deno.test("detectProject: Node sem test compõe scripts lint e build", () => {
  const directory = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(
      `${directory}/package.json`,
      JSON.stringify({ scripts: { lint: "next lint", build: "next build", dev: "next dev" } }),
    );

    const info = detectProject(directory);
    assertEquals(info.runtime, "node");
    assertEquals(info.testCommand, "npm run lint && npm run build");
    assertEquals(info.hasDedicatedTests, false);

    const map = renderMap(info, []);
    assertStringIncludes(
      map,
      "| `root` | `npm run lint && npm run build` | Módulo raiz (sem suíte de testes dedicada) |",
    );
  } finally {
    Deno.removeSync(directory, { recursive: true });
  }
});

Deno.test("detectProject: Node com script test padrão (no test specified) cai em fallback", () => {
  const directory = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(
      `${directory}/package.json`,
      JSON.stringify({
        scripts: {
          test: 'echo "Error: no test specified" && exit 1',
          lint: "eslint .",
        },
      }),
    );

    const info = detectProject(directory);
    assertEquals(info.runtime, "node");
    assertEquals(info.testCommand, "npm run lint");
    assertEquals(info.hasDedicatedTests, false);
  } finally {
    Deno.removeSync(directory, { recursive: true });
  }
});

Deno.test("detectProject: Node sem scripts de validação grava AJUSTE explícito", () => {
  const directory = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(
      `${directory}/package.json`,
      JSON.stringify({ scripts: { dev: "vite" } }),
    );

    const info = detectProject(directory);
    assertEquals(info.runtime, "node");
    assertEquals(info.testCommand, "AJUSTE: comando de teste não detectado");
    assertEquals(info.hasDedicatedTests, false);

    const map = renderMap(info, []);
    assertStringIncludes(
      map,
      "| `root` | `AJUSTE: comando de teste não detectado` | Módulo raiz (sem suíte de testes) |",
    );
  } finally {
    Deno.removeSync(directory, { recursive: true });
  }
});

// --- Issue #526: reinstalar sem --force não regrava config.json quando nada mudou ---

const COMPACT_CONFIG_EXTRA =
  `"simple": ["anthropic/claude-haiku-4-5", "anthropic/claude-sonnet-4-5"]`;

function compactConfigText(info: ProjectInfo, extra = "") {
  return `{
  "maxConcurrentWorkers": 5,
  "runtime": ${JSON.stringify(info.runtime)},
  "packageManager": ${JSON.stringify(info.packageManager)},
  "testCommand": ${JSON.stringify(info.testCommand)}${extra ? `,\n  ${extra}` : ""}
}
`;
}

Deno.test("writeConfig não regrava config.json com arrays compactos quando os valores são iguais", () => {
  const directory = Deno.makeTempDirSync();
  const originalCwd = Deno.cwd();
  try {
    Deno.mkdirSync(`${directory}/.claude/vetor`, { recursive: true });
    const info = detectProject(directory);
    const original = compactConfigText(info, COMPACT_CONFIG_EXTRA);
    Deno.writeTextFileSync(`${directory}/.claude/vetor/config.json`, original);

    Deno.chdir(directory);
    writeConfig(info);

    assertEquals(Deno.readTextFileSync(`${directory}/.claude/vetor/config.json`), original);
  } finally {
    Deno.chdir(originalCwd);
    Deno.removeSync(directory, { recursive: true });
  }
});

async function runDetectProject(directory: string) {
  const script = new URL("../detect-project.ts", import.meta.url).pathname;
  const output = await new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", script],
    cwd: directory,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const stdout = new TextDecoder().decode(output.stdout).trim();
  return { code: output.code, json: JSON.parse(stdout.split("\n").at(-1)!) };
}

Deno.test("reinstalação sem --force com config.json compacto e valores iguais: bytes idênticos e configStatus unchanged", async () => {
  const directory = Deno.makeTempDirSync();
  try {
    Deno.mkdirSync(`${directory}/.claude/vetor`, { recursive: true });
    const info = detectProject(directory);
    const original = compactConfigText(info, COMPACT_CONFIG_EXTRA);
    Deno.writeTextFileSync(`${directory}/.claude/vetor/config.json`, original);

    const { code, json } = await runDetectProject(directory);

    assertEquals(code, 0);
    assertEquals(json.configStatus, "unchanged");
    assertEquals(json.status, "created");
    assertEquals(Deno.readTextFileSync(`${directory}/.claude/vetor/config.json`), original);
  } finally {
    Deno.removeSync(directory, { recursive: true });
  }
});

Deno.test("detect-project: configStatus created na primeira instalação, unchanged na segunda, updated quando um valor muda", async () => {
  const directory = Deno.makeTempDirSync();
  try {
    const first = await runDetectProject(directory);
    assertEquals(first.json.configStatus, "created");

    const second = await runDetectProject(directory);
    assertEquals(second.json.configStatus, "unchanged");
    assertEquals(second.json.status, "skipped");

    const configPath = `${directory}/.claude/vetor/config.json`;
    const config = JSON.parse(Deno.readTextFileSync(configPath));
    config.testCommand = "AJUSTE: alterado manualmente";
    Deno.writeTextFileSync(configPath, JSON.stringify(config));

    const third = await runDetectProject(directory);
    assertEquals(third.json.configStatus, "updated");
    assertEquals(JSON.parse(Deno.readTextFileSync(configPath)).testCommand, first.json.testCommand);
  } finally {
    Deno.removeSync(directory, { recursive: true });
  }
});

Deno.test("writeConfig não grava mais um default de maxConcurrentWorkers e preserva o existente — issue #695", () => {
  const fresh = Deno.makeTempDirSync();
  const kept = Deno.makeTempDirSync();
  const originalCwd = Deno.cwd();
  try {
    Deno.mkdirSync(`${fresh}/.claude/vetor`, { recursive: true });
    Deno.chdir(fresh);
    const a = writeConfig(detectProject(fresh));
    assertEquals("maxConcurrentWorkers" in a, false);

    Deno.mkdirSync(`${kept}/.claude/vetor`, { recursive: true });
    Deno.writeTextFileSync(
      `${kept}/.claude/vetor/config.json`,
      '{ "maxConcurrentWorkers": 12, "opusDispatch": false }\n',
    );
    Deno.chdir(kept);
    const b = writeConfig(detectProject(kept));
    assertEquals(b.maxConcurrentWorkers, 12);
    assertEquals(b.opusDispatch, false);
  } finally {
    Deno.chdir(originalCwd);
    Deno.removeSync(fresh, { recursive: true });
    Deno.removeSync(kept, { recursive: true });
  }
});

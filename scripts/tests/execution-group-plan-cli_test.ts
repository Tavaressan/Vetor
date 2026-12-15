// CLI for the coordinator's assisted routing per group (#783; RF-01, RF-03, RF-05, RF-06).

import { assert, assertEquals, assertStringIncludes } from "@std/assert";

const cliPath = new URL("../execution-group-plan.ts", import.meta.url).pathname;

async function runCli(args: string[]) {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", cliPath, ...args],
    stdout: "piped",
    stderr: "piped",
  }).output();
  return {
    code: result.code,
    stdout: new TextDecoder().decode(result.stdout),
    stderr: new TextDecoder().decode(result.stderr),
  };
}

const MODULE_TEST_MAP = `| Módulo | Comando |
| --- | --- |
| root | deno task test |`;

const GROUPS = [
  {
    group: "routing",
    issues: [{ number: 775, title: "feat(x): a", body: "- [ ] a", labels: ["enhancement"] }],
  },
  {
    group: "later",
    skipped: true,
    issues: [{ number: 692, title: "fix(y): b", body: "", labels: [] }],
  },
];

async function fixture(config: unknown | undefined): Promise<string> {
  const root = await Deno.makeTempDir();
  await Deno.mkdir(`${root}/.claude/vetor`, { recursive: true });
  if (config !== undefined) {
    await Deno.writeTextFile(`${root}/.claude/vetor/config.json`, JSON.stringify(config));
  }
  await Deno.writeTextFile(`${root}/.claude/vetor/module-test-map.md`, MODULE_TEST_MAP);
  await Deno.writeTextFile(`${root}/groups.json`, JSON.stringify(GROUPS));
  return root;
}

const ASSISTED = {
  delegation: { preferredRuntime: "codex" },
  execution: {
    mode: "assisted",
    authorizedExecutors: ["claude-code", "codex", "opencode", "antigravity"],
    dataSensitivityPolicy: {
      public: ["claude-code", "codex", "opencode", "antigravity"],
      private: ["claude-code", "codex", "opencode"],
      sensitive: ["claude-code"],
      unknown: ["claude-code"],
    },
    defaultDataSensitivity: "private",
  },
};

Deno.test("group plan CLI: without an execution block routing is off and nothing else is printed", async () => {
  const root = await fixture({ testCommand: "deno task test" });
  try {
    const result = await runCli(["--root", root, "--groups-json", `${root}/groups.json`]);
    assertEquals(result.code, 0, result.stderr);
    assertEquals(JSON.parse(result.stdout), { routing: "off", mode: "manual" });
    assertEquals(result.stderr, "");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("group plan CLI: manual mode is off too", async () => {
  const root = await fixture({ execution: { mode: "manual" } });
  try {
    const result = await runCli(["--root", root, "--groups-json", `${root}/groups.json`]);
    assertEquals(result.code, 0, result.stderr);
    assertEquals(JSON.parse(result.stdout), { routing: "off", mode: "manual" });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("group plan CLI: an invalid execution block exits 1 with the validation errors", async () => {
  const root = await fixture({ execution: { mode: "assisted" } });
  try {
    const result = await runCli(["--root", root, "--groups-json", `${root}/groups.json`]);
    assertEquals(result.code, 1);
    assertEquals(result.stdout, "");
    assertStringIncludes(result.stderr, "execution.authorizedExecutors");
    assertStringIncludes(result.stderr, "execution.dataSensitivityPolicy");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("group plan CLI: assisted mode recommends per group and applies overrides", async () => {
  const root = await fixture(ASSISTED);
  try {
    const result = await runCli([
      "--root",
      root,
      "--groups-json",
      `${root}/groups.json`,
      "--overrides",
      "#775 opencode #775 antigravity",
    ]);
    assertEquals(result.code, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assertEquals(output.routing, "assisted");
    const [routing, later] = output.groups;
    assertEquals(routing.groupId, "routing");
    assertEquals(routing.executor, "opencode");
    assertEquals(routing.override, "opencode");
    assertEquals(later.status, "skipped");
    assertEquals(output.refusals.length, 1);
    assertStringIncludes(output.refusals[0].reason, "dataSensitivity");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("group plan CLI: --headless keeps the default worker and reports the recommendation", async () => {
  const root = await fixture(ASSISTED);
  try {
    const result = await runCli([
      "--root",
      root,
      "--groups-json",
      `${root}/groups.json`,
      "--headless",
    ]);
    assertEquals(result.code, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assertEquals(output.headless, true);
    const [routing] = output.groups;
    assertEquals(routing.executor, null);
    assert(routing.recommended?.primary, "the would-be recommendation is kept for the report");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("group plan CLI: --overrides is refused together with --headless", async () => {
  const root = await fixture(ASSISTED);
  try {
    const result = await runCli([
      "--root",
      root,
      "--groups-json",
      `${root}/groups.json`,
      "--headless",
      "--overrides",
      "#775 codex",
    ]);
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "--overrides");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

// Covers the type-aware subcommands of scripts/knowledge-doc.ts used by /vetor:blueprint (#724):
// `create-doc`/`update-doc --type blueprint` and the no-overwrite rule. Runs the real CLI as a
// subprocess, like knowledge-doc-cli_test.ts.

import { assertEquals, assertMatch } from "@std/assert";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../knowledge-doc.ts", import.meta.url));

async function run(
  args: string[],
  stdin?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const child = new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", SCRIPT, ...args],
    stdin: stdin !== undefined ? "piped" : "null",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  if (stdin !== undefined) {
    const writer = child.stdin.getWriter();
    await writer.write(new TextEncoder().encode(stdin));
    await writer.close();
  }
  const out = await child.output();
  return {
    code: out.code,
    stdout: new TextDecoder().decode(out.stdout),
    stderr: new TextDecoder().decode(out.stderr),
  };
}

async function withTempDir(fn: (dir: string) => Promise<void>) {
  const dir = await Deno.realPath(await Deno.makeTempDir());
  try {
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const create = (dir: string, slug = "x") => [
  "create-doc",
  "--type",
  "blueprint",
  "--slug",
  slug,
  "--project",
  "demo",
  "--root",
  dir,
];

Deno.test("create-doc --type blueprint writes blueprints/<slug>.md with type: blueprint", async () => {
  await withTempDir(async (dir) => {
    const result = await run(create(dir, "Clinic Scheduling"), "# Blueprint\n\nStarting point.\n");
    assertEquals(result.code, 0, result.stderr);
    assertEquals(JSON.parse(result.stdout), {
      identity: "blueprint:clinic-scheduling",
      path: "blueprints/clinic-scheduling.md",
    });
    const content = await Deno.readTextFile(`${dir}/blueprints/clinic-scheduling.md`);
    assertMatch(
      content,
      /^---\nid: blueprint:clinic-scheduling\ntype: blueprint\nproject: demo\nstatus: draft\n/,
    );
    assertMatch(content, /Starting point\./);
  });
});

Deno.test("create-doc never overwrites an existing blueprint", async () => {
  await withTempDir(async (dir) => {
    assertEquals((await run(create(dir), "first\n")).code, 0);
    const second = await run(create(dir), "second\n");
    assertEquals(second.code, 1);
    assertMatch(second.stderr, /ERRO/);
    const content = await Deno.readTextFile(`${dir}/blueprints/x.md`);
    assertMatch(content, /first/);
    assertEquals(content.includes("second"), false);
  });
});

Deno.test("find reports a blueprint collision and update-doc replaces the body", async () => {
  await withTempDir(async (dir) => {
    assertEquals(JSON.parse((await run(["find", "blueprint:x", "--root", dir])).stdout), null);
    await run(create(dir), "first\n");
    assertEquals(
      JSON.parse((await run(["find", "blueprint:x", "--root", dir])).stdout).path,
      "blueprints/x.md",
    );
    const upd = await run(
      ["update-doc", "--type", "blueprint", "--slug", "x", "--status", "approved", "--root", dir],
      "revised\n",
    );
    assertEquals(upd.code, 0, upd.stderr);
    const content = await Deno.readTextFile(`${dir}/blueprints/x.md`);
    assertMatch(content, /type: blueprint\nproject: demo\nstatus: approved/);
    assertMatch(content, /revised/);
  });
});

Deno.test("update-doc refuses to create a blueprint that does not exist", async () => {
  await withTempDir(async (dir) => {
    const result = await run(
      ["update-doc", "--type", "blueprint", "--slug", "ghost", "--root", dir],
      "body\n",
    );
    assertEquals(result.code, 1);
  });
});

Deno.test("create-doc requires --type", async () => {
  await withTempDir(async (dir) => {
    const result = await run(
      ["create-doc", "--slug", "x", "--project", "demo", "--root", dir],
      "a",
    );
    assertEquals(result.code, 1);
    assertMatch(result.stderr, /--type/);
  });
});

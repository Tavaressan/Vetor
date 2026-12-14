import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { fileURLToPath } from "node:url";
import { configHash } from "../lib/session-context.ts";

const HOOK = fileURLToPath(new URL("../session-check.sh", import.meta.url));

interface Fixture {
  project: string;
  home: string;
  bin: string;
  marker: string;
  cache: string;
}

async function fixture(config: Record<string, unknown> = {}): Promise<Fixture> {
  const root = await Deno.makeTempDir();
  const project = `${root}/project`;
  const home = `${root}/home`;
  const bin = `${root}/bin`;
  await Deno.mkdir(`${project}/.claude/vetor/cache`, { recursive: true });
  await Deno.mkdir(home);
  await Deno.mkdir(bin);
  await Deno.writeTextFile(
    `${project}/.claude/vetor/config.json`,
    JSON.stringify({ runtime: "deno", ...config }),
  );
  const marker = `${root}/probe-started`;
  // Fake `vetor`: records that a probe was started, never calls claude.
  await Deno.writeTextFile(bin + "/vetor", `#!/bin/sh\necho "$@" >> "${marker}"\n`);
  await Deno.chmod(bin + "/vetor", 0o755);
  return { project, home, bin, marker, cache: `${project}/.claude/vetor/cache` };
}

async function runHook(f: Fixture, env: Record<string, string> = {}) {
  const start = performance.now();
  const child = new Deno.Command("bash", {
    args: [HOOK],
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
    env: { HOME: f.home, PATH: `${f.bin}:${Deno.env.get("PATH")}`, ...env },
  }).spawn();
  // The hook may exit before reading stdin (probe guard), so a closed pipe is not an error.
  try {
    const w = child.stdin.getWriter();
    await w.write(new TextEncoder().encode(JSON.stringify({ cwd: f.project })));
    await w.close();
  } catch (err) {
    if (!(err instanceof Deno.errors.BrokenPipe)) throw err;
  }
  const out = await child.output();
  const ms = performance.now() - start;
  return { stdout: new TextDecoder().decode(out.stdout), code: out.code, ms };
}

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(path: string, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await exists(path)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

Deno.test("VETOR_CONTEXT_PROBE=1 with a missing cache starts no probe and prints nothing", async () => {
  const f = await fixture();
  const r = await runHook(f, { VETOR_CONTEXT_PROBE: "1" });
  assertEquals(r.code, 0);
  assertEquals(r.stdout, "");
  await new Promise((res) => setTimeout(res, 500));
  assertEquals(await exists(f.marker), false);
  assertEquals(await exists(`${f.cache}/context.lock`), false);
});

Deno.test("a missing cache starts one background probe and prints nothing", async () => {
  const f = await fixture();
  const r = await runHook(f);
  assertEquals(r.code, 0);
  assertEquals(r.stdout, "");
  assert(await waitFor(f.marker), "probe should start");
  assertStringIncludes(await Deno.readTextFile(f.marker), "context");
});

Deno.test("a second run while the lock is held starts no second probe", async () => {
  const f = await fixture();
  await Deno.writeTextFile(`${f.cache}/context.lock`, String(Date.now()));
  const r = await runHook(f);
  assertEquals(r.code, 0);
  assertEquals(r.stdout, "");
  await new Promise((res) => setTimeout(res, 500));
  assertEquals(await exists(f.marker), false);
});

Deno.test("a lock older than 60 s is ignored", async () => {
  const f = await fixture();
  const lock = `${f.cache}/context.lock`;
  await Deno.writeTextFile(lock, "old");
  const old = new Date(Date.now() - 61_000);
  await Deno.utime(lock, old, old);
  await runHook(f);
  assert(await waitFor(f.marker), "stale lock should not block the probe");
});

Deno.test("a stale hash starts a probe and prints nothing", async () => {
  const f = await fixture();
  await Deno.writeTextFile(
    `${f.cache}/context.json`,
    JSON.stringify({ configHash: "stale", removable: 9000, recommendedProfile: "blueprint" }),
  );
  const r = await runHook(f);
  assertEquals(r.stdout, "");
  assert(await waitFor(f.marker));
});

Deno.test("a matching hash above the limit prints the recommendation without a probe", async () => {
  const f = await fixture();
  await Deno.writeTextFile(
    `${f.cache}/context.json`,
    JSON.stringify({
      configHash: configHash(f.project, f.home),
      removable: 4200,
      recommendedProfile: "blueprint",
    }),
  );
  const r = await runHook(f);
  assertEquals(r.code, 0);
  const out = JSON.parse(r.stdout);
  assertEquals(
    out.hookSpecificOutput.additionalContext,
    "Removable context: 4200 tokens per turn. For long tasks: vetor session --profile blueprint",
  );
  assert(r.ms < 1000, `synchronous path took ${r.ms} ms`);
  await new Promise((res) => setTimeout(res, 300));
  assertEquals(await exists(f.marker), false);
});

Deno.test("a matching hash below the limit stays silent; the limit is configurable", async () => {
  const f = await fixture();
  const cache = {
    configHash: configHash(f.project, f.home),
    removable: 2500,
    recommendedProfile: "blueprint",
  };
  await Deno.writeTextFile(`${f.cache}/context.json`, JSON.stringify(cache));
  assertEquals((await runHook(f)).stdout, "");
  await Deno.writeTextFile(
    `${f.project}/.claude/vetor/config.json`,
    JSON.stringify({ runtime: "deno", contextBudget: { warnAboveRemovableTokens: 2000 } }),
  );
  assertStringIncludes((await runHook(f)).stdout, "Removable context: 2500 tokens");
});

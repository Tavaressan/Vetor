import { assert, assertEquals, assertRejects } from "@std/assert";
import type { EffectiveCapability } from "../lib/capabilities/types.ts";
import { embeddedProfiles } from "../lib/capabilities/profiles/mod.ts";
import { resolveExecutable } from "../lib/capabilities/path-probe.ts";
import {
  blenderProfile,
  blenderVersionProbe,
  parseBlenderVersion,
} from "../lib/capabilities/tools/blender.ts";
import { detectTool } from "../lib/capabilities/tools/detect.ts";
import { toolProfiles } from "../lib/capabilities/tools/mod.ts";
import { operationReportStatus, resolveToolOperations } from "../lib/capabilities/tools/resolve.ts";
import { runBounded, type RunResult } from "../lib/capabilities/tools/run.ts";
import {
  TOOL_OPERATION_ID_PATTERN,
  TOOL_OPERATION_IDS,
  type ToolObservation,
} from "../lib/capabilities/tools/types.ts";
import { validateToolDescriptor } from "../lib/capabilities/tools/validate.ts";

// Issue #673: Blender and version detection without changing the environment (ADR-003 §5.4).

const NOW = () => "2026-12-08T12:00:00.000Z";
const found = () => "/opt/blender/blender";
const missing = () => undefined;

function runner(result: RunResult, calls: string[][] = []) {
  return (executable: string, args: readonly string[]) => {
    calls.push([executable, ...args]);
    return Promise.resolve(result);
  };
}

const BANNER = "Blender 4.5.17 LTS\n\tbuild date: 2026-11-24\n\tbuild hash: abc\n";

Deno.test("parseBlenderVersion reads the banner, tolerates earlier warnings and fills the patch", () => {
  assertEquals(parseBlenderVersion(BANNER), "4.5.17");
  assertEquals(parseBlenderVersion("Color management: aviso\nBlender 5.3.1\n"), "5.3.1");
  assertEquals(parseBlenderVersion("Blender 2.79 (sub 0)\n"), "2.79.0");
  assertEquals(parseBlenderVersion("", "Blender 4.2.0 LTS\n"), "4.2.0");
  assertEquals(parseBlenderVersion("blender-5.3.1-linux-x64"), undefined);
  assertEquals(parseBlenderVersion("Read prefs: Blender\n"), undefined);
});

Deno.test("missing from PATH: not-installed, no spawn and no side effects", async () => {
  const calls: string[][] = [];
  const detection = await detectTool(blenderProfile, {
    resolveExecutable: missing,
    run: runner({ kind: "exited", code: 0, stdout: BANNER, stderr: "" }, calls),
    now: NOW,
  }, { probeVersion: blenderVersionProbe });
  assertEquals(detection.status, "not-installed");
  assertEquals(calls.length, 0);
  assertEquals(detection.observation.installed, false);
  assertEquals(detection.observation.sideEffects, "none");
  assertEquals(detection.executablePath, undefined);
});

Deno.test("passive discovery: found, without running the executable and without a version", async () => {
  const calls: string[][] = [];
  const detection = await detectTool(blenderProfile, {
    resolveExecutable: found,
    run: runner({ kind: "exited", code: 0, stdout: BANNER, stderr: "" }, calls),
    now: NOW,
  });
  assertEquals(detection.status, "found");
  assertEquals(calls.length, 0);
  assertEquals(detection.version, undefined);
  assertEquals(detection.observation.probe, "passive");
  assertEquals(detection.observation.sideEffects, "none");
});

Deno.test("successful version probe: available, version from a real execution", async () => {
  const calls: string[][] = [];
  const detection = await detectTool(blenderProfile, {
    resolveExecutable: found,
    run: runner({ kind: "exited", code: 0, stdout: BANNER, stderr: "" }, calls),
    now: NOW,
  }, { probeVersion: blenderVersionProbe });
  assertEquals(detection.status, "available");
  assertEquals(detection.version, "4.5.17");
  assertEquals(calls, [["/opt/blender/blender", "--version"]]);
  assertEquals(detection.observation.version, "4.5.17");
  assertEquals(detection.observation.sideEffects, "possible");
});

Deno.test("version outside versionRange: incompatible", async () => {
  const detection = await detectTool(blenderProfile, {
    resolveExecutable: found,
    run: runner({ kind: "exited", code: 0, stdout: "Blender 3.6.5 LTS\n", stderr: "" }),
    now: NOW,
  }, { probeVersion: blenderVersionProbe });
  assertEquals(detection.status, "incompatible");
  assertEquals(detection.version, "3.6.5");
});

Deno.test("timeout, error, non-zero code and output without version: probe-failed with a reason", async () => {
  const cases: [RunResult, string][] = [
    [{ kind: "timeout" }, "timeout"],
    [{ kind: "error", message: "permission denied" }, "error"],
    [{ kind: "exited", code: 1, stdout: "", stderr: "segfault" }, "error"],
    [{ kind: "exited", code: 0, stdout: "algo inesperado", stderr: "" }, "unparseable"],
  ];
  for (const [result, kind] of cases) {
    const detection = await detectTool(blenderProfile, {
      resolveExecutable: found,
      run: runner(result),
      now: NOW,
    }, { probeVersion: blenderVersionProbe });
    assertEquals(detection.status, "probe-failed", kind);
    assertEquals(detection.failure?.kind, kind);
    assertEquals(detection.version, undefined);
  }
});

Deno.test("the observation never stores the executable path", async () => {
  const detection = await detectTool(blenderProfile, {
    resolveExecutable: found,
    run: runner({ kind: "exited", code: 0, stdout: BANNER, stderr: "" }),
    now: NOW,
  }, { probeVersion: blenderVersionProbe });
  assertEquals(JSON.stringify(detection.observation).includes("/opt/blender"), false);
});

Deno.test("probeVersion without a runner is a programming error, not a false success", async () => {
  await assertRejects(
    () =>
      detectTool(blenderProfile, { resolveExecutable: found }, {
        probeVersion: blenderVersionProbe,
      }),
    Error,
    "deps.run",
  );
});

Deno.test("tool profiles are valid and never enter the executor registry", () => {
  for (const profile of toolProfiles) {
    assertEquals(validateToolDescriptor(profile), [], profile.id);
  }
  const executorIds = new Set(embeddedProfiles.map((p) => p.id));
  for (const profile of toolProfiles) assert(!executorIds.has(profile.id));
  for (const id of TOOL_OPERATION_IDS) assert(TOOL_OPERATION_ID_PATTERN.test(id), id);
});

Deno.test("validateToolDescriptor rejects an absolute path and unknown operations and capabilities", () => {
  const errors = validateToolDescriptor({
    ...blenderProfile,
    command: "/usr/bin/blender",
    requiresHarness: ["terminal", "gpu" as never],
    declared: { "3d.scene.fly": { state: "supported", source: "x" } } as never,
  });
  const paths = errors.map((e) => e.path).sort();
  assertEquals(paths, ["command", "declared.3d.scene.fly", "requiresHarness"]);
});

function observation(overrides: Partial<ToolObservation>): ToolObservation {
  return {
    toolId: "blender",
    observedAt: "2026-12-08T12:00:00.000Z",
    probe: "verify",
    installed: true,
    version: "4.5.17",
    operations: {},
    sideEffects: "possible",
    ...overrides,
  };
}

Deno.test("resolveToolOperations reuses the A1 merge: verified beats declared", () => {
  const effective = resolveToolOperations(blenderProfile, [
    observation({
      operations: {
        "3d.scene.inspect": { state: "supported", level: "verified", source: "probe:verify" },
        "3d.asset.export.glb": { state: "unsupported", level: "verified", source: "probe:verify" },
      },
    }),
  ]);
  assertEquals(effective["3d.scene.inspect"].level, "verified");
  assertEquals(effective["3d.asset.export.glb"].state, "unsupported");
  assert(effective["3d.asset.export.glb"].conflict?.includes("declared=supported"));
  assertEquals(effective["3d.render.preview"], {
    state: "supported",
    level: "declared",
    sources: [blenderProfile.declared["3d.render.preview"]!.source],
  });
  assertEquals(effective["3d.asset.validate"].state, "unknown");
});

Deno.test("resolveToolOperations drops declared claims when the observed version is incompatible", () => {
  const effective = resolveToolOperations(blenderProfile, [observation({ version: "3.6.0" })]);
  assertEquals(effective["3d.scene.inspect"].state, "unknown");
});

Deno.test("resolveToolOperations ignores observations of another tool", () => {
  const effective = resolveToolOperations(blenderProfile, [
    observation({
      toolId: "blender-mcp",
      operations: {
        "3d.scene.inspect": { state: "unsupported", level: "verified", source: "outra" },
      },
    }),
  ]);
  assertEquals(effective["3d.scene.inspect"].state, "supported");
});

Deno.test("operationReportStatus derives the ADR-003 §5.6 vocabulary", () => {
  const declared: EffectiveCapability = { state: "supported", level: "declared", sources: ["x"] };
  const verified: EffectiveCapability = { state: "supported", level: "verified", sources: ["x"] };
  const unsupported: EffectiveCapability = {
    state: "unsupported",
    level: "verified",
    sources: ["x"],
  };
  const unknown: EffectiveCapability = { state: "unknown", level: "declared", sources: [] };
  assertEquals(operationReportStatus({ status: "not-installed" }, declared), "unavailable");
  assertEquals(operationReportStatus({ status: "incompatible" }, declared), "unavailable");
  assertEquals(operationReportStatus({ status: "probe-failed" }, declared), "degraded");
  assertEquals(operationReportStatus({ status: "found" }, declared), "detected");
  assertEquals(operationReportStatus({ status: "available" }, declared), "detected");
  assertEquals(operationReportStatus({ status: "available" }, verified), "verified");
  assertEquals(operationReportStatus({ status: "available" }, unsupported), "unavailable");
  assertEquals(operationReportStatus({ status: "available" }, unknown), undefined);
  assertEquals(
    operationReportStatus(
      { status: "available", availability: { state: "degraded" } },
      verified,
    ),
    "degraded",
  );
});

Deno.test("resolveExecutable is passive and honors an injected PATH", () => {
  const dir = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(`${dir}/blender`, "#!/bin/sh\n");
    const env = (path: string) => ({ get: (key: string) => key === "PATH" ? path : undefined });
    assertEquals(resolveExecutable("blender", env(`::${dir}`), "linux"), `${dir}/blender`);
    assertEquals(resolveExecutable("blender", env(""), "linux"), undefined);
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test({
  name: "runBounded kills the process on timeout and returns the output when it finishes",
  ignore: Deno.build.os === "windows",
  fn: async () => {
    const dir = Deno.makeTempDirSync();
    try {
      const ok = `${dir}/ok.sh`;
      const slow = `${dir}/slow.sh`;
      Deno.writeTextFileSync(ok, '#!/bin/sh\necho "Blender 5.3.1"\n');
      Deno.writeTextFileSync(slow, "#!/bin/sh\nsleep 5\n");
      Deno.chmodSync(ok, 0o755);
      Deno.chmodSync(slow, 0o755);

      const done = await runBounded(ok, ["--version"], 5_000);
      assertEquals(done.kind, "exited");
      if (done.kind === "exited") assertEquals(parseBlenderVersion(done.stdout), "5.3.1");

      const started = Date.now();
      assertEquals((await runBounded(slow, [], 200)).kind, "timeout");
      assert(Date.now() - started < 4_000, "the process was not stopped on timeout");

      assertEquals((await runBounded(`${dir}/nao-existe`, [], 1_000)).kind, "error");
    } finally {
      Deno.removeSync(dir, { recursive: true });
    }
  },
});

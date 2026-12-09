import { assert, assertEquals, assertMatch, assertThrows } from "@std/assert";
import type { RunResult } from "../lib/capabilities/tools/run.ts";
import {
  BLENDER_VERIFY_SCRIPT,
  blenderVerifyArgs,
  parseVetorResult,
} from "../lib/capabilities/tools/blender.ts";
import {
  diagnoseTools,
  type DoctorOptions,
  formatDoctorReport,
  parseDoctorArgs,
  type ToolReport,
} from "../tool-doctor.ts";

// Issue #674: readable, actionable diagnostic of local tools; changes nothing.

const NOW = () => "2026-12-08T12:00:00.000Z";
const BANNER = "Blender 4.5.17 LTS\n";
const verifyLine = (operations: Record<string, string>, ok = true) =>
  "Blender quit\nVETOR_RESULT " + JSON.stringify({
    ok,
    probe: "probe:blender-verify@1",
    blender_version: "4.5.17",
    operations: Object.fromEntries(
      Object.entries(operations).map(([id, state]) => [id, { state, detail: "x" }]),
    ),
    ...(ok ? {} : { error: "boom" }),
  }) + "\n";
const ALL_OK = {
  "3d.scene.inspect": "supported",
  "3d.scene.edit": "supported",
  "3d.asset.export.glb": "supported",
};

function fakeRun(version: RunResult, verify?: RunResult) {
  const calls: string[][] = [];
  const run = (executable: string, args: readonly string[]) => {
    calls.push([executable, ...args]);
    if (args[0] === "--version") return Promise.resolve(version);
    return Promise.resolve(verify ?? { kind: "error", message: "unexpected" } as RunResult);
  };
  return { run, calls };
}

const exited = (stdout: string, code = 0): RunResult => ({
  kind: "exited",
  code,
  stdout,
  stderr: "",
});

async function blender(
  tier: DoctorOptions["tier"],
  found: boolean,
  run = fakeRun(exited(BANNER)).run,
  showPath = false,
): Promise<ToolReport> {
  const report = await diagnoseTools({ tier, json: true, showPath }, {
    resolveExecutable: () => found ? "/opt/blender/blender" : undefined,
    run,
    now: NOW,
  });
  return report.tools.find((tool) => tool.id === "blender")!;
}

const statusOf = (tool: ToolReport, id: string) => tool.operations.find((o) => o.id === id)?.status;

Deno.test("parseDoctorArgs: tiers, filter and usage errors", () => {
  assertEquals(parseDoctorArgs([]).tier, "passive");
  assertEquals(parseDoctorArgs(["--probe"]).tier, "version");
  assertEquals(parseDoctorArgs(["--verify", "--probe"]).tier, "verify");
  assertEquals(parseDoctorArgs(["--tool", "blender", "--json"]).tool, "blender");
  assertThrows(() => parseDoctorArgs(["--tool", "maya"]));
  assertThrows(() => parseDoctorArgs(["--tool"]));
  assertThrows(() => parseDoctorArgs(["--install"]));
});

Deno.test("without Blender: unavailable, nothing run, and only the profile's operations", async () => {
  const { run, calls } = fakeRun(exited(BANNER));
  const tool = await blender("verify", false, run);
  assertEquals(tool.status, "not-installed");
  assertEquals(calls.length, 0);
  assertEquals(tool.operations.map((o) => o.id), [
    "3d.scene.inspect",
    "3d.scene.edit",
    "3d.render.preview",
    "3d.asset.export.glb",
  ]);
  assert(tool.operations.every((o) => o.status === "unavailable"));
  assertMatch(tool.next!, /not found in PATH/);
});

Deno.test("passive and found: detected (declared only), no process started", async () => {
  const { run, calls } = fakeRun(exited(BANNER));
  const report = await diagnoseTools({ tier: "passive", json: true, showPath: false }, {
    resolveExecutable: () => "/opt/blender/blender",
    run,
    now: NOW,
  });
  assertEquals(report.sideEffects, "none");
  assertEquals(calls.length, 0);
  const tool = report.tools[0];
  assertEquals(tool.status, "found");
  assert(tool.operations.every((o) => o.status === "detected" && o.level === "declared"));
});

Deno.test("--probe: available with version; operations still only declared", async () => {
  const tool = await blender("version", true);
  assertEquals(tool.status, "available");
  assertEquals(tool.version, "4.5.17");
  assertEquals(statusOf(tool, "3d.scene.inspect"), "detected");
  assertMatch(tool.next!, /--verify/);
});

Deno.test("--probe: incompatible version is unavailable; failed probe is degraded", async () => {
  const old = await blender("version", true, fakeRun(exited("Blender 3.6.5\n")).run);
  assertEquals(old.status, "incompatible");
  assertEquals(statusOf(old, "3d.scene.edit"), "unavailable");
  const failed = await blender("version", true, fakeRun({ kind: "timeout" }).run);
  assertEquals(failed.status, "probe-failed");
  assertEquals(statusOf(failed, "3d.scene.edit"), "degraded");
  assertEquals(failed.failure?.kind, "timeout");
});

Deno.test("--verify: verified operations; render preview stays declared", async () => {
  const { run, calls } = fakeRun(exited(BANNER), exited(verifyLine(ALL_OK)));
  const tool = await blender("verify", true, run);
  assertEquals(statusOf(tool, "3d.scene.inspect"), "verified");
  assertEquals(statusOf(tool, "3d.scene.edit"), "verified");
  assertEquals(statusOf(tool, "3d.asset.export.glb"), "verified");
  assertEquals(statusOf(tool, "3d.render.preview"), "detected");
  assertEquals(tool.probes, ["version", "verify"]);
  assertEquals(calls[1].slice(1), blenderVerifyArgs());
  assertEquals(tool.next, undefined);
});

Deno.test("--verify: an operation the probe rejects is unavailable, with the conflict", async () => {
  const { run } = fakeRun(
    exited(BANNER),
    exited(verifyLine({ ...ALL_OK, "3d.asset.export.glb": "unsupported" })),
  );
  const tool = await blender("verify", true, run);
  const exportOp = tool.operations.find((o) => o.id === "3d.asset.export.glb")!;
  assertEquals(exportOp.status, "unavailable");
  assertMatch(exportOp.conflict!, /declared=supported/);
});

Deno.test("--verify: timeout, crash or failed result degrade the operations, never verify them", async () => {
  for (
    const verify of [
      { kind: "timeout" } as RunResult,
      exited("Segmentation fault\n", 139),
      exited(verifyLine(ALL_OK, false), 1),
    ]
  ) {
    const tool = await blender("verify", true, fakeRun(exited(BANNER), verify).run);
    assertEquals(tool.status, "available");
    assert(tool.failure, JSON.stringify(verify));
    assert(tool.operations.every((o) => o.status === "degraded"), JSON.stringify(tool));
    assertMatch(tool.next!, /verification failed/);
  }
});

Deno.test("the executable path appears only with --show-path", async () => {
  const hidden = await blender("version", true);
  assertEquals(JSON.stringify(hidden).includes("/opt/blender"), false);
  const shown = await blender("version", true, undefined, true);
  assertEquals(shown.executablePath, "/opt/blender/blender");
});

Deno.test("human output explains declared versus verified and what to do next", async () => {
  const report = await diagnoseTools({ tier: "version", json: false, showPath: false }, {
    resolveExecutable: () => "/opt/blender/blender",
    run: fakeRun(exited(BANNER)).run,
    now: NOW,
  });
  const text = formatDoctorReport(report);
  assertMatch(text, /blender 4\.5\.17 — available \[cli\]/);
  assertMatch(text, /not verified on this machine/);
  assertMatch(text, /next: run with --verify/);
  assertMatch(text, /Declared is never proof/);
});

Deno.test("parseVetorResult reads the last result line and ignores noise", () => {
  assertEquals(parseVetorResult('noise\nVETOR_RESULT {"ok":true}\n'), { ok: true });
  assertEquals(parseVetorResult("VETOR_RESULT not-json\n"), undefined);
  assertEquals(parseVetorResult("VETOR_RESULT [1]\n"), undefined);
  assertEquals(parseVetorResult("Blender quit\n"), undefined);
  assert(BLENDER_VERIFY_SCRIPT.endsWith("skills/blender-authoring/scripts/verify_operations.py"));
  Deno.statSync(BLENDER_VERIFY_SCRIPT);
});

Deno.test({
  name: "CLI end to end: no Blender in PATH, then a fake blender for --verify",
  ignore: Deno.build.os === "windows",
  fn: async () => {
    const cli = new URL("../tool-doctor.ts", import.meta.url).pathname;
    const dir = await Deno.makeTempDir();
    const runCli = async (path: string, args: string[]) => {
      const out = await new Deno.Command(Deno.execPath(), {
        args: ["run", "--allow-read", "--allow-env", "--allow-run", cli, ...args],
        env: { PATH: path },
        clearEnv: true,
        stdout: "piped",
        stderr: "piped",
      }).output();
      return { code: out.code, stdout: new TextDecoder().decode(out.stdout) };
    };
    try {
      const empty = await runCli(dir, ["--json"]);
      assertEquals(empty.code, 0);
      assertEquals(JSON.parse(empty.stdout).tools[0].status, "not-installed");

      const fake = `${dir}/blender`;
      await Deno.writeTextFile(
        fake,
        `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Blender 5.3.1"; exit 0; fi\n` +
          `echo 'VETOR_RESULT ${
            JSON.stringify({
              ok: true,
              probe: "probe:blender-verify@1",
              blender_version: "5.3.1",
              operations: { "3d.scene.inspect": { state: "supported" } },
            })
          }'\n`,
      );
      await Deno.chmod(fake, 0o755);
      const verified = await runCli(dir, ["--verify", "--json"]);
      assertEquals(verified.code, 0);
      const tool = JSON.parse(verified.stdout).tools[0];
      assertEquals(tool.version, "5.3.1");
      assertEquals(
        tool.operations.find((o: { id: string }) => o.id === "3d.scene.inspect").status,
        "verified",
      );
      assertEquals((await runCli(dir, ["--nope"])).code, 2);
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  },
});

// Issue #677: environment differences must not produce a false capability.
Deno.test("an executable named blender that is not Blender is never available or verified", async () => {
  const impostor = fakeRun(
    exited("usage: blender [options]\n"),
    exited(verifyLine(ALL_OK)),
  );
  const tool = await blender("verify", true, impostor.run);
  assertEquals(tool.status, "probe-failed");
  assertEquals(impostor.calls.length, 1, "verify must not run after a failed version probe");
  assert(tool.operations.every((o) => o.status === "degraded"));
});

Deno.test("a Blender version below the profile range is never verified, even if verify would pass", async () => {
  const old = fakeRun(exited("Blender 4.1.1\n"), exited(verifyLine(ALL_OK)));
  const tool = await blender("verify", true, old.run);
  assertEquals(tool.status, "incompatible");
  assertEquals(old.calls.length, 1, "verify must not run on an incompatible version");
  assert(tool.operations.every((o) => o.status === "unavailable"));
});

import { assert, assertEquals } from "@std/assert";
import { resolveExecutable } from "../lib/capabilities/path-probe.ts";

// Issue #671: os scripts da skill blender-authoring são testáveis sem GUI e sem Blender.
// - Sempre: a suíte Python pura (sem bpy) roda com python3, se houver python3.
// - Opcional: com VETOR_TEST_BLENDER=<executável>, roda o pipeline real em modo background.

const root = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");
const scripts = `${root}/skills/blender-authoring/scripts`;
const python = resolveExecutable("python3");
const blender = Deno.env.get("VETOR_TEST_BLENDER");

async function run(command: string, args: string[], cwd?: string) {
  const output = await new Deno.Command(command, {
    args,
    cwd,
    stdout: "piped",
    stderr: "piped",
    env: { PYTHONDONTWRITEBYTECODE: "1" },
  }).output();
  const decode = (b: Uint8Array) => new TextDecoder().decode(b);
  return { code: output.code, stdout: decode(output.stdout), stderr: decode(output.stderr) };
}

function result(stdout: string): Record<string, unknown> | undefined {
  const line = stdout.split("\n").reverse().find((l) => l.startsWith("VETOR_RESULT "));
  return line ? JSON.parse(line.slice("VETOR_RESULT ".length)) : undefined;
}

Deno.test({
  name: "blender-authoring: suíte Python sem bpy (spec, política de saída, versão mínima)",
  ignore: python === undefined,
  fn: async () => {
    const out = await run(python!, [
      "-I",
      "-B",
      "-m",
      "unittest",
      "discover",
      "-s",
      "tests",
      "-t",
      "tests",
    ], scripts);
    assertEquals(out.code, 0, out.stderr);
    assert(/OK/.test(out.stderr), out.stderr);
  },
});

Deno.test({
  name: "blender-authoring: pipeline real build → inspect → export → verify (VETOR_TEST_BLENDER)",
  ignore: blender === undefined,
  fn: async () => {
    const dir = await Deno.makeTempDir();
    const background = (script: string, args: string[] = []) =>
      run(blender!, [
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        `${scripts}/${script}`,
        "--",
        ...args,
      ]);
    try {
      const blend = `${dir}/lantern.blend`;
      const build = await background("build_scene.py", [
        "--spec",
        `${root}/skills/blender-authoring/examples/lantern.json`,
        "--output",
        blend,
      ]);
      assertEquals(result(build.stdout)?.ok, true, build.stdout + build.stderr);

      const again = await background("build_scene.py", [
        "--spec",
        `${root}/skills/blender-authoring/examples/lantern.json`,
        "--output",
        blend,
      ]);
      assertEquals(again.code, 2, "sobrescrita sem --overwrite deve falhar");

      const inspect = await background("inspect_scene.py", ["--blend", blend]);
      const inspected = result(inspect.stdout) as { totals: { meshes: number } } | undefined;
      assertEquals(inspected?.totals.meshes, 4, inspect.stdout);

      const glb = `${dir}/lantern.glb`;
      const exported = await background("export_glb.py", ["--blend", blend, "--output", glb]);
      assertEquals(result(exported.stdout)?.ok, true, exported.stdout + exported.stderr);
      const header = (await Deno.readFile(glb)).slice(0, 4);
      assertEquals(new TextDecoder().decode(header), "glTF");

      const verify = await background("verify_operations.py");
      const verified = result(verify.stdout) as
        | { operations: Record<string, { state: string }> }
        | undefined;
      assertEquals(verified?.operations["3d.scene.edit"].state, "supported", verify.stdout);
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  },
});

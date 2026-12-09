import { assert, assertEquals } from "@std/assert";
import {
  externalValidatorCheck,
  imageSize,
  parseCliArgs,
  validateGltf,
  type ValidationReport,
} from "../../skills/asset-validation/scripts/validate-gltf.ts";

// Issue #672: static glTF/GLB validation, without Blender and without dependencies.

const fixtures = new URL("./fixtures/gltf/", import.meta.url).pathname;
const cli = new URL("../../skills/asset-validation/scripts/validate-gltf.ts", import.meta.url)
  .pathname;
const read = (name: string) => Deno.readFileSync(`${fixtures}${name}`);
const external = (uri: string) => {
  try {
    return Deno.readFileSync(`${fixtures}${uri}`);
  } catch {
    return undefined;
  }
};
const status = (report: ValidationReport, id: string) =>
  report.checks.find((check) => check.id === id)?.status;

function glbWith(mutate: (json: Record<string, unknown>) => void): Uint8Array {
  const bytes = read("triangle.glb");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  mutate(json);
  let text = JSON.stringify(json);
  text += " ".repeat((4 - (text.length % 4)) % 4);
  const jsonBytes = new TextEncoder().encode(text);
  const bin = bytes.subarray(20 + jsonLength);
  const out = new Uint8Array(12 + 8 + jsonBytes.length + bin.length);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, 0x46546c67, true);
  outView.setUint32(4, 2, true);
  outView.setUint32(8, out.length, true);
  outView.setUint32(12, jsonBytes.length, true);
  outView.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  out.set(bin, 20 + jsonBytes.length);
  return out;
}

Deno.test("valid fixtures: GLB, glTF with a data URI and glTF with an external .bin", () => {
  for (const name of ["triangle.glb", "triangle.gltf", "triangle-external.gltf"]) {
    const report = validateGltf(name, read(name), { readExternal: external });
    assertEquals(report.status, "pass", `${name}: ${JSON.stringify(report.checks)}`);
    assertEquals(report.metrics?.triangles, 1);
    assertEquals(report.metrics?.vertices, 3);
    assertEquals(report.metrics?.materials, 1);
  }
});

Deno.test("a missing external buffer fails, never passes by omission", () => {
  const report = validateGltf("missing-buffer.gltf", read("missing-buffer.gltf"), {
    readExternal: external,
  });
  assertEquals(report.status, "fail");
  assertEquals(status(report, "buffers"), "fail");
});

Deno.test("broken references, accessor outside its bufferView and node cycle", () => {
  const report = validateGltf("broken-refs.gltf", read("broken-refs.gltf"));
  assertEquals(report.status, "fail");
  assertEquals(status(report, "accessors"), "fail");
  assertEquals(status(report, "meshes"), "fail");
  const nodes = report.checks.find((c) => c.id === "nodes")!;
  assertEquals(nodes.status, "fail");
  assert(nodes.message.includes("mesh is invalid"));
  assert(nodes.message.includes("cycle"));
});

Deno.test("truncated GLB, wrong magic and wrong version fail the container check", () => {
  assertEquals(status(validateGltf("t.glb", read("truncated.glb")), "container"), "fail");
  const wrongMagic = read("triangle.glb").slice();
  wrongMagic[0] = 0;
  assertEquals(status(validateGltf("m.glb", wrongMagic), "container"), "fail");
  const wrongVersion = read("triangle.glb").slice();
  new DataView(wrongVersion.buffer).setUint32(4, 1, true);
  assertEquals(status(validateGltf("v.glb", wrongVersion), "container"), "fail");
  assertEquals(status(validateGltf("tiny.glb", new Uint8Array(4)), "container"), "fail");
});

Deno.test("asset.version other than 2.0 and invalid JSON fail", () => {
  const report = validateGltf("v1.glb", glbWith((json) => (json.asset = { version: "1.0" })));
  assertEquals(status(report, "asset"), "fail");
  const broken = validateGltf("x.gltf", new TextEncoder().encode("{ nope"));
  assertEquals(status(broken, "json"), "fail");
  assertEquals(validateGltf("x.obj", new Uint8Array()).status, "fail");
});

Deno.test("extensions: a required one is an explicit warning; an undeclared required one fails", () => {
  const draco = validateGltf(
    "d.glb",
    glbWith((json) => {
      json.extensionsUsed = ["KHR_draco_mesh_compression"];
      json.extensionsRequired = ["KHR_draco_mesh_compression"];
    }),
  );
  assertEquals(status(draco, "extensions"), "warn");
  assertEquals(draco.status, "pass");
  const undeclared = validateGltf(
    "u.glb",
    glbWith((json) => (json.extensionsRequired = ["EXT_meshopt_compression"])),
  );
  assertEquals(status(undeclared, "extensions"), "fail");
});

Deno.test("animation with invalid sampler and target fails; node with two parents fails", () => {
  const report = validateGltf(
    "a.glb",
    glbWith((json) => {
      json.animations = [{
        samplers: [{ input: 0, output: 7 }],
        channels: [{ sampler: 3, target: { node: 9, path: "color" } }],
      }];
      json.nodes = [{ children: [1] }, {}, { children: [1] }];
    }),
  );
  assertEquals(status(report, "animations"), "fail");
  assertEquals(status(report, "nodes"), "fail");
});

Deno.test("budgets: skipped without configuration, fail when exceeded", () => {
  const none = validateGltf("triangle.glb", read("triangle.glb"));
  for (const id of ["budget-bytes", "budget-triangles", "budget-materials"]) {
    assertEquals(status(none, id), "skipped");
  }
  const tight = validateGltf("triangle.glb", read("triangle.glb"), {
    budgets: { maxBytes: 100, maxTriangles: 0, maxMaterials: 1, maxTextureSize: 512 },
  });
  assertEquals(status(tight, "budget-bytes"), "fail");
  assertEquals(status(tight, "budget-triangles"), "fail");
  assertEquals(status(tight, "budget-materials"), "pass");
  assertEquals(status(tight, "budget-texture-size"), "pass");
  assertEquals(tight.status, "fail");
});

Deno.test("embedded texture: measured PNG size and budget; unknown format is unavailable", () => {
  const png = new Uint8Array(33);
  const view = new DataView(png.buffer);
  view.setUint32(0, 0x89504e47);
  view.setUint32(4, 0x0d0a1a0a);
  view.setUint32(8, 13);
  view.setUint32(12, 0x49484452);
  view.setUint32(16, 4096);
  view.setUint32(20, 1024);
  assertEquals(imageSize(png), [4096, 1024]);

  const withImage = (bytes: Uint8Array) => {
    const uri = `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
    return glbWith((json) => {
      json.images = [{ uri }];
      json.textures = [{ source: 0 }];
      (json.materials as Record<string, unknown>[])[0].pbrMetallicRoughness = {
        baseColorTexture: { index: 0 },
      };
    });
  };
  const big = validateGltf("t.glb", withImage(png), { budgets: { maxTextureSize: 2048 } });
  assertEquals(status(big, "budget-texture-size"), "fail");
  assertEquals(big.metrics?.largestTexture, [4096, 1024]);
  const unknown = validateGltf("u.glb", withImage(new Uint8Array([1, 2, 3, 4])), {
    budgets: { maxTextureSize: 2048 },
  });
  assertEquals(status(unknown, "budget-texture-size"), "unavailable");
});

Deno.test("material referencing a missing texture fails", () => {
  const report = validateGltf(
    "m.glb",
    glbWith((json) => {
      (json.materials as Record<string, unknown>[])[0].normalTexture = { index: 4 };
    }),
  );
  assertEquals(status(report, "textures"), "fail");
});

Deno.test("missing Khronos validator yields unavailable, not success", async () => {
  const previous = Deno.env.get("PATH");
  Deno.env.set("PATH", "");
  try {
    const check = await externalValidatorCheck(`${fixtures}triangle.glb`);
    assertEquals(check.status, "unavailable");
  } finally {
    if (previous === undefined) Deno.env.delete("PATH");
    else Deno.env.set("PATH", previous);
  }
});

Deno.test("parseCliArgs: numeric budgets and usage errors", () => {
  const options = parseCliArgs(["a.glb", "--max-triangles", "20000", "--json"]);
  assertEquals(options.budgets.maxTriangles, 20000);
  assertEquals(options.json, true);
  for (const args of [[], ["a.glb", "--max-bytes", "-1"], ["a.glb", "--wat"], ["a", "b"]]) {
    let failed = false;
    try {
      parseCliArgs(args);
    } catch {
      failed = true;
    }
    assert(failed, JSON.stringify(args));
  }
});

Deno.test("CLI: exit 0 for valid, 1 for invalid, 2 for usage; JSON output", async () => {
  const runCli = async (args: string[]) => {
    const out = await new Deno.Command(Deno.execPath(), {
      args: ["run", "--allow-read", "--allow-env", cli, ...args],
      stdout: "piped",
      stderr: "piped",
    }).output();
    return { code: out.code, stdout: new TextDecoder().decode(out.stdout) };
  };
  const ok = await runCli([`${fixtures}triangle-external.gltf`, "--json"]);
  assertEquals(ok.code, 0);
  const report = JSON.parse(ok.stdout);
  assertEquals(report.status, "pass");
  assertEquals(
    report.checks.find((c: { id: string }) => c.id === "khronos-validator").status,
    "skipped",
  );
  assertEquals((await runCli([`${fixtures}broken-refs.gltf`])).code, 1);
  assertEquals((await runCli([])).code, 2);
  assertEquals((await runCli([`${fixtures}nao-existe.glb`])).code, 2);
});

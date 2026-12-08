import { assert, assertEquals } from "@std/assert";
import { toolProfiles } from "../lib/capabilities/tools/mod.ts";
import { TOOL_OPERATION_IDS } from "../lib/capabilities/tools/types.ts";

// ADR-003 Amendments A2/A3: the consuming project owns its web graphics runtime.

Deno.test("A3: the closed Vetor tool-operation contract excludes the project web runtime", () => {
  assertEquals(TOOL_OPERATION_IDS.includes("web.scene.integrate" as never), false);
  for (const profile of toolProfiles) {
    for (const operation of Object.keys(profile.declared)) {
      assert(
        (TOOL_OPERATION_IDS as readonly string[]).includes(operation),
        `profile ${profile.id} declares an operation outside TOOL_OPERATION_IDS: ${operation}`,
      );
    }
  }
});

/** Module specifiers in a source file: static and side-effect imports, re-exports, dynamic import(). */
function moduleSpecifiers(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

/**
 * True when a specifier resolves to Three.js or React Three Fiber/Drei, in any form Deno accepts:
 * bare or import-map alias ("three"), npm:/jsr: ("npm:three@0.170.0") or a CDN URL
 * ("https://esm.sh/three@0.170.0", "https://esm.sh/@react-three/fiber").
 */
function isWebGraphicsRuntime(specifier: string): boolean {
  let name = specifier.replace(/^(?:npm|jsr):\/?/, "");
  if (/^https?:\/\//.test(name)) name = new URL(name).pathname.replace(/^\/(?:v\d+\/)?/, "");
  return /^(?:three|@react-three\/[\w.-]+)(?:@[^/]*)?(?:\/.*)?$/.test(name);
}

Deno.test("A2/A3: the runtime matcher recognizes every specifier form Deno accepts", () => {
  const caught = [
    `import * as THREE from "three";`,
    `import * as THREE from "npm:three@0.170.0";`,
    `import { GLTFLoader } from "npm:three@0.170.0/examples/jsm/loaders/GLTFLoader.js";`,
    `import { Canvas } from "npm:@react-three/fiber";`,
    `import { OrbitControls } from '@react-three/drei';`,
    `const THREE = await import("three");`,
    `import * as THREE from "https://esm.sh/three@0.170.0";`,
    `import "three";`,
    `export { Canvas } from "npm:@react-three/fiber@9";`,
  ];
  for (const source of caught) {
    assert(moduleSpecifiers(source).some(isWebGraphicsRuntime), `not caught: ${source}`);
  }
  const allowed = [
    `import { assert } from "@std/assert";`,
    `import { join } from "jsr:@std/path";`,
    `import { threeWay } from "./three-way.ts";`,
    `import x from "npm:threejs-math";`,
  ];
  for (const source of allowed) {
    assertEquals(moduleSpecifiers(source).some(isWebGraphicsRuntime), false, source);
  }
});

Deno.test("A2/A3: tool discovery and asset workflows do not import a web graphics runtime", async () => {
  const roots = [
    new URL("../lib/capabilities/tools/", import.meta.url),
    new URL("../../skills/blender-authoring/scripts/", import.meta.url),
    new URL("../../skills/asset-validation/scripts/", import.meta.url),
  ];
  const files: URL[] = [new URL("../tool-doctor.ts", import.meta.url)];
  for (const root of roots) {
    for await (const entry of Deno.readDir(root)) {
      if (entry.isFile && /\.(ts|py)$/.test(entry.name)) files.push(new URL(entry.name, root));
    }
  }

  for (const file of files) {
    const found = moduleSpecifiers(await Deno.readTextFile(file)).filter(isWebGraphicsRuntime);
    assertEquals(found, [], `web graphics runtime dependency in ${file.pathname}`);
  }

  // An import-map alias would hide the dependency behind a neutral name.
  const denoJson = JSON.parse(await Deno.readTextFile(new URL("../../deno.json", import.meta.url)));
  for (const [alias, target] of Object.entries(denoJson.imports ?? {})) {
    assert(
      !isWebGraphicsRuntime(alias) && !isWebGraphicsRuntime(String(target)),
      `deno.json maps a web graphics runtime: ${alias} -> ${target}`,
    );
  }
});

Deno.test("A3: the Vetor capability boundary contains no dedicated Three.js adapter or executor", async () => {
  const files = [
    new URL("../lib/capabilities/tools/types.ts", import.meta.url),
    new URL("../lib/capabilities/tools/mod.ts", import.meta.url),
    new URL("../lib/capabilities/registry.ts", import.meta.url),
    new URL("../lib/execution/types.ts", import.meta.url),
  ];
  const forbiddenContracts = [
    /ThreeEngineAdapter/,
    /ThreeJsAdapter/,
    /WebGraphicsAdapter/,
    /ThreeJsExecutor/,
    /WebGraphicsExecutor/,
  ];
  for (const file of files) {
    const source = await Deno.readTextFile(file);
    for (const pattern of forbiddenContracts) {
      assert(!pattern.test(source), `out-of-scope graphics contract found in ${file.pathname}`);
    }
  }

  const profileModule = await Deno.readTextFile(
    new URL("../lib/capabilities/tools/mod.ts", import.meta.url),
  );
  assert(!/export\s+(?:class|function)\s+\w*Registry/.test(profileModule));
  assert(!/export\s+(?:function|const)\s+register\w*/.test(profileModule));
});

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

Deno.test("A2/A3: tool discovery and authoring workflows do not import a web graphics runtime", async () => {
  const roots = [
    new URL("../lib/capabilities/tools/", import.meta.url),
    new URL("../../skills/blender-authoring/scripts/", import.meta.url),
  ];
  const files: string[] = [];
  for (const root of roots) {
    for await (const entry of Deno.readDir(root)) {
      if (entry.isFile && /\.(ts|py)$/.test(entry.name)) {
        files.push(new URL(entry.name, root).pathname);
      }
    }
  }

  const forbiddenImports = [
    /from\s+["']three["']/,
    /from\s+["']@react-three\//,
    /import\s+["']three["']/,
    /import\s+["']@react-three\//,
  ];
  for (const file of files) {
    const source = await Deno.readTextFile(file);
    for (const pattern of forbiddenImports) {
      assert(!pattern.test(source), `web graphics runtime dependency found in ${file}`);
    }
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
  assert(!/export\\s+(?:class|function)\\s+\\w*Registry/.test(profileModule));
  assert(!/export\\s+(?:function|const)\\s+register\\w*/.test(profileModule));
});

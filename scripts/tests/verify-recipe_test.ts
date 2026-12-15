// Verify recipe (#788, RF-06 and RF-07 of docs/specs/verifiable-done-contract.md): the packet names
// the recipe when it exists, and the install skill asks for consent before writing it.

import { assert, assertEquals, assertMatch } from "@std/assert";
import {
  buildContextPacket,
  renderContextPacketPrompt,
  VERIFY_RECIPE_PATH,
} from "../lib/orchestrator/context-packet.ts";
import { verifyRecipeIfPresent } from "../context-packet.ts";

const MODULE_TEST_MAP = `## Comandos por módulo

| Módulo | Comando headless | Notas |
|--------|------------------|-------|
| \`root\` | \`deno task test\` | Módulo raiz |
`;

const INPUT = {
  issue: { number: 788, title: "feat: ui", body: "- [ ] shows the banner" },
  slug: "ui",
  worktree: { branch: "feat/788-ui", baseBranch: "master" },
  moduleTestMap: MODULE_TEST_MAP,
};

Deno.test("the recipe lives at a predictable repo-relative path", () => {
  assertEquals(VERIFY_RECIPE_PATH, ".claude/vetor/verify-recipe.md");
});

Deno.test("buildContextPacket carries context.verifyRecipe when given", () => {
  const packet = buildContextPacket({ ...INPUT, verifyRecipe: VERIFY_RECIPE_PATH });
  assertEquals(packet.context.verifyRecipe, VERIFY_RECIPE_PATH);
});

Deno.test("buildContextPacket without a recipe keeps the packet unchanged", () => {
  const packet = buildContextPacket(INPUT);
  assertEquals(Object.keys(packet.context).sort(), ["module", "targetFiles", "testCommand"]);
  assert(!renderContextPacketPrompt(packet).includes("verifyRecipe"));
});

Deno.test("the prompt tells the worker to record a failed recipe in Evidence, never skip it", () => {
  const prompt = renderContextPacketPrompt(
    buildContextPacket({ ...INPUT, verifyRecipe: VERIFY_RECIPE_PATH }),
  );
  assertMatch(prompt, /"verifyRecipe": ".claude\/vetor\/verify-recipe.md"/);
  assertMatch(prompt, /user-visible/);
  assertMatch(prompt, /fails to start the app[\s\S]*Evidence:[\s\S]*never skip/);
});

Deno.test("verifyRecipeIfPresent reports the path only when the file exists", () => {
  const root = Deno.makeTempDirSync();
  try {
    assertEquals(verifyRecipeIfPresent(root), undefined);
    assertEquals(verifyRecipeIfPresent(undefined), undefined);
    Deno.mkdirSync(`${root}/.claude/vetor`, { recursive: true });
    Deno.writeTextFileSync(`${root}/${VERIFY_RECIPE_PATH}`, "# Verify recipe\n");
    assertEquals(verifyRecipeIfPresent(root), VERIFY_RECIPE_PATH);
  } finally {
    Deno.removeSync(root, { recursive: true });
  }
});

const installSkill = Deno.readTextFileSync(
  new URL("../../skills/install/SKILL.md", import.meta.url),
);

Deno.test("install offers the verify recipe only after asking consent (RF-06)", () => {
  const step = installSkill.split(/^### 2\.f /m)[1]?.split(/^### 3 /m)[0] ?? "";
  assertMatch(step, /verify recipe/i);
  assertMatch(step, /AskUserQuestion/);
  assert(step.indexOf("AskUserQuestion") < step.indexOf("write `.claude/vetor/verify-recipe.md`"));
  assertMatch(step, /no runnable app/i);
  assertMatch(step, /nothing is created/i);
  assertMatch(step, /declined/);
});

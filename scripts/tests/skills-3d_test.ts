import { assert, assertEquals, assertMatch } from "@std/assert";

// Épico #668: as skills do piloto 3D são portáveis entre harnesses e não exigem Blender MCP.
// Cada skill nova do piloto entra em PILOT_SKILLS quando é criada.

const rootPath = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");
const read = (path: string) => Deno.readTextFileSync(`${rootPath}/${path}`);

export const PILOT_SKILLS = ["3d-production", "blender-authoring"];

function skillBundle(skill: string): string {
  const dir = `skills/${skill}`;
  const files = [`${dir}/SKILL.md`];
  try {
    for (const entry of Deno.readDirSync(`${rootPath}/${dir}/references`)) {
      if (entry.name.endsWith(".md")) files.push(`${dir}/references/${entry.name}`);
    }
  } catch {
    // skill sem references/
  }
  return files.map(read).join("\n");
}

// Ferramentas e variáveis que só existem num harness. Citar o nome do harness em prosa é
// permitido; depender da ferramenta não.
const HARNESS_SPECIFIC = [
  /\bAgent\(/,
  /\bAskUserQuestion\b/,
  /\bTodoWrite\b/,
  /CLAUDE_PLUGIN_ROOT/,
  /\bmcp__[a-z]/,
  /\.claude\//,
];

for (const skill of PILOT_SKILLS) {
  Deno.test(`${skill}: frontmatter com name igual ao diretório e compatibilidade declarada`, () => {
    const text = read(`skills/${skill}/SKILL.md`);
    const frontmatter = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
    assertMatch(frontmatter, new RegExp(`^name: ${skill}$`, "m"));
    assertMatch(frontmatter, /^description: .+/m);
    assertMatch(frontmatter, /^compatibility: .+/m);
  });

  Deno.test(`${skill}: não depende de ferramenta exclusiva de um harness`, () => {
    const bundle = skillBundle(skill);
    for (const pattern of HARNESS_SPECIFIC) {
      assertEquals(pattern.test(bundle), false, `${skill} usa ${pattern}`);
    }
  });

  Deno.test(`${skill}: Blender MCP nunca é requisito`, () => {
    const bundle = skillBundle(skill);
    for (const line of bundle.split("\n").filter((l) => /MCP/.test(l))) {
      assert(
        !/(exige|requer|obrigatório|precisa d[eo]) .*Blender MCP/i.test(line) ||
          /\b(não|nunca|sem)\b/i.test(line),
        `${skill}: linha trata Blender MCP como requisito: ${line}`,
      );
    }
  });
}

Deno.test("3d-production: tem fallback manual, checkpoints, exemplo e checklist", () => {
  const skill = read("skills/3d-production/SKILL.md");
  assertMatch(skill, /\*\*manual\*\*/);
  assertMatch(skill, /checkpoint/i);
  assertMatch(skill, /Não consegue apenas por prompt/);
  assert(skill.includes("references/review-checklist.md"));
  assert(skill.includes("references/example-run.md"));
  read("skills/3d-production/references/review-checklist.md");
  read("skills/3d-production/references/example-run.md");
});

Deno.test("blender-authoring: scripts citados existem e a skill exige a versão mínima", () => {
  const skill = read("skills/blender-authoring/SKILL.md");
  for (const match of skill.matchAll(/`([a-z_]+\.py)\b/g)) {
    read(`skills/blender-authoring/scripts/${match[1]}`);
  }
  assert(skill.includes("--factory-startup"));
  assert(skill.includes("--python-exit-code 1"));
  assert(skill.includes("--overwrite"));
  assertMatch(
    read("skills/blender-authoring/scripts/vetor_blender_common.py"),
    /MIN_BLENDER_VERSION = \(4, 2, 0\)/,
  );
});

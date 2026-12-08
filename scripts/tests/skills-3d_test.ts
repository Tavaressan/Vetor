import { assert, assertEquals, assertMatch } from "@std/assert";

// Epic #668: the 3D pilot skills are portable across harnesses and never require Blender MCP.
// Each new pilot skill joins PILOT_SKILLS when it is created.

const rootPath = new URL("../../", import.meta.url).pathname.replace(/\/$/, "");
const read = (path: string) => Deno.readTextFileSync(`${rootPath}/${path}`);

export const PILOT_SKILLS = ["3d-production", "blender-authoring", "asset-validation"];

function skillBundle(skill: string): string {
  const dir = `skills/${skill}`;
  const files = [`${dir}/SKILL.md`];
  try {
    for (const entry of Deno.readDirSync(`${rootPath}/${dir}/references`)) {
      if (entry.name.endsWith(".md")) files.push(`${dir}/references/${entry.name}`);
    }
  } catch {
    // skill without references/
  }
  return files.map(read).join("\n");
}

// Tools and variables that exist in one harness only. Naming a harness in prose is fine;
// depending on its tools is not.
const HARNESS_SPECIFIC = [
  /\bAgent\(/,
  /\bAskUserQuestion\b/,
  /\bTodoWrite\b/,
  /CLAUDE_PLUGIN_ROOT/,
  /\bmcp__[a-z]/,
  /\.claude\//,
];

for (const skill of PILOT_SKILLS) {
  Deno.test(`${skill}: frontmatter name matches the directory and declares compatibility`, () => {
    const text = read(`skills/${skill}/SKILL.md`);
    const frontmatter = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
    assertMatch(frontmatter, new RegExp(`^name: ${skill}$`, "m"));
    assertMatch(frontmatter, /^description: .+/m);
    assertMatch(frontmatter, /^compatibility: .+/m);
  });

  Deno.test(`${skill}: does not depend on a harness-specific tool`, () => {
    const bundle = skillBundle(skill);
    for (const pattern of HARNESS_SPECIFIC) {
      assertEquals(pattern.test(bundle), false, `${skill} uses ${pattern}`);
    }
  });

  Deno.test(`${skill}: Blender MCP is never a requirement`, () => {
    const bundle = skillBundle(skill);
    for (const line of bundle.split("\n").filter((l) => /MCP/.test(l))) {
      assert(
        !/(requires?|required|must (use|have)|needs?) .*Blender MCP/i.test(line) ||
          /\b(not|never|without)\b/i.test(line),
        `${skill}: line treats Blender MCP as a requirement: ${line}`,
      );
    }
  });
}

Deno.test("3d-production: has manual fallback, checkpoints, example and checklist", () => {
  const skill = read("skills/3d-production/SKILL.md");
  assertMatch(skill, /\*\*manual\*\*/);
  assertMatch(skill, /checkpoint/i);
  assertMatch(skill, /Cannot do from a prompt alone/);
  assert(skill.includes("references/review-checklist.md"));
  assert(skill.includes("references/example-run.md"));
  read("skills/3d-production/references/review-checklist.md");
  read("skills/3d-production/references/example-run.md");
});

Deno.test("blender-authoring: cited scripts exist and the skill enforces the minimum version", () => {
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

Deno.test("asset-validation: every flag the skill cites exists in the validator", () => {
  const skill = read("skills/asset-validation/SKILL.md");
  const validator = read("skills/asset-validation/scripts/validate-gltf.ts");
  const flags = [...skill.matchAll(/(--(?:max-[a-z-]+|json|external-validator))\b/g)].map((m) =>
    m[1]
  );
  assert(flags.length >= 5);
  for (const flag of new Set(flags)) assert(validator.includes(`"${flag}"`), flag);
});

Deno.test("3d-production: the sync guide covers versioning, conflicts, backup and its limits", () => {
  const skill = read("skills/3d-production/SKILL.md");
  assert(skill.includes("references/project-sync.md"));
  const guide = read("skills/3d-production/references/project-sync.md");
  for (
    const required of [
      "Git syncs files, not sessions",
      "*.blend binary",
      "evaluated, not applied",
      "separate decision",
      "Switching machines",
      "Conflicts in binary files",
      "Generated assets in conflict",
      "Backup and recovery",
    ]
  ) assert(guide.includes(required), `project-sync.md lacks: ${required}`);
  // Applying LFS is a separate decision: the guide never runs it as a step.
  assertEquals(/^\s*git lfs (track|migrate|install)/m.test(guide), false);
});

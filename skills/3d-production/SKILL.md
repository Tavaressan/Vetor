---
name: 3d-production
description: Portable 3D production workflow — task intake, reference analysis, asset breakdown, visual checkpoints, validation and delivery. Works without Blender MCP and even without Blender installed (manual fallback). Use /vetor:3d-production <request>.
license: MIT
compatibility: "Core: read, edit and run shell. Optional: local Blender (CLI/Python), questions (fallback in shared/references/harness-capabilities.md)."
metadata:
  author: vitortavares
  version: "1.0.0"
---

You take a 3D production task from request to delivery: understand what is needed, break it into
assets, choose the execution path that **this machine** can actually carry out, stop at visual
checkpoints for human review, validate the result and deliver it with traceability.

This skill organizes the work; it does not model on its own. Scene authoring through Blender
belongs to the `blender-authoring` skill, and glTF/GLB file validation belongs to the
`asset-validation` skill. Nothing here depends on a specific harness, on Blender MCP or on a GPU.

---

## Syntax

```
/vetor:3d-production <request>
/vetor:3d-production --plan-only <request>
```

- `<request>`: what to produce (e.g. "low-poly stone lantern for the garden scene").
- `--plan-only`: stop after step 3 and deliver only the plan (assets, path, checkpoints).

---

## References

> Relative paths below resolve from this skill's own directory (given when the skill is loaded,
> e.g. "Base directory for this skill: ..."), not from the working directory. In `bash`/`deno run`
> commands, prefix that absolute directory to the relative path before running it.

- `../shared/references/harness-capabilities.md` — fallback for questions (§2.4) when the session
  has no question tool.
- `references/review-checklist.md` — only in step 6, review checklist before delivery.
- `references/example-run.md` — only when you need a complete example run.
- `references/project-sync.md` — only when the project is edited on more than one machine, or
  when deciding what to version (Git, LFS, storage) and how to resolve binary conflicts.

---

## What an agent can and cannot do

Be honest with the user about this before promising a result:

| Can do, with local Blender | Cannot do from a prompt alone |
|---|---|
| Scene, collections, cameras, lights and materials by script | Detailed organic sculpting (faces, creatures, anatomy) |
| Procedural modeling, simple hard-surface, combined primitives, modifiers | Character animation topology and production-quality rigs |
| Assembling scenes from existing assets (import, place, instance) | Hand-painted textures or photogrammetry |
| Review renders and GLB export | Judging aesthetic quality without human review |

For anything in the right-hand column, the plan uses one of these: an existing asset (from the
project library or with a recorded license), work from an artist delivered in an agreed format, or
a placeholder (blockout) declared as a placeholder. Never present a blockout as a final asset.

---

## Behavior

### 1. Intake

Build the **brief** from the request and the repository. Look before asking: specs in `docs/`, an
existing asset manifest, the web runtime's asset folder and the README.

Brief fields (input contract):

| Field | Required | Example |
|---|---|---|
| Goal | yes | "decorative lantern for the garden path" |
| Target | yes | web runtime (Three.js / React Three Fiber), still render, print |
| Deliverables | yes | source `.blend`, `.glb`, review renders |
| References | no | images, links, similar assets already in the project |
| Technical budget | no | triangles, materials, `.glb` size, texture resolution |
| Scale and orientation | no | meters, Y up in glTF |
| Review owner | no | who approves each checkpoint |

If a required field is missing, ask (with the question tool, or through the fallback in
`harness-capabilities.md` §2.4), at most 3 questions per round. For optional fields, assume the
defaults below and record the assumption in the plan:

- meters as the unit, Y up in the exported glTF;
- web budget: up to 20k triangles and 2 MB per `.glb` of a single object;
- power-of-two textures, up to 2048 px.

### 2. Reference analysis

For each reference, record what it defines (shape, proportion, material, palette, lighting) and
what it does **not** define. If there is no reference, say so in the plan instead of inventing one.
Images are analyzed only if the session can read them; otherwise, ask for a description.

### 3. Breakdown and execution path

1. Split the request into assets and stages. Each asset gets a stable name (kebab-case), a type
   (object, material, scene, animation), an authoring path and a definition of done.
2. Check what this machine can do, without installing anything:

   ```bash
   command -v blender >/dev/null 2>&1 && timeout 10 blender --version | head -1 || echo "blender: not found"
   ```

   If the Vetor plugin is available, the Vetor tool diagnostic gives the same result with more
   precise states (see the `blender-authoring` skill).
3. Choose the path per asset and write it in the plan:

   | Path | When |
   |---|---|
   | Local Blender by script (`blender-authoring`) | Blender found, compatible version |
   | Blender MCP | Only if the integration is configured **and** verified in this session; never a requirement |
   | Manual | Blender missing, incompatible version, or asset outside what an agent can do (table above) |

   On the **manual** path, you deliver step-by-step instructions for a person to carry out in
   Blender (or another tool), with the names, measurements and parameters from the plan, and resume
   at the checkpoint when the file arrives.

With `--plan-only`, deliver the plan here and stop.

### 4. Production with visual checkpoints

Follow this order and stop at each checkpoint for review. Do not move on without explicit approval:

1. **Blockout:** volumes and proportions with primitives; one review render from a fixed camera.
2. **Shape:** refined geometry within budget; review render from the same angle.
3. **Materials and light:** named PBR materials; review render.
4. **Export:** `.glb` generated from the source `.blend`.

Each checkpoint delivers: the versioned source file (`<asset>-v<NN>.blend`), the review render
(`renders/<asset>-<checkpoint>.png`) and a short summary of what changed. If rendering is not
possible on this machine, say so and ask the user for a screenshot of the open file.

Never overwrite a source file you did not create in this task without explicit authorization.

### 5. Validation

Validate each `.glb` with the `asset-validation` skill (static validation, no Blender). An
`unavailable` or `skipped` result for any check is reported as such: never as approved. Static
validation does not replace the visual review of step 4.

### 6. Review and delivery

Go through `references/review-checklist.md` and deliver (output contract):

- list of produced files, with paths relative to the repository;
- for each asset: execution path used, Blender version (if used), validation result;
- assumptions made at intake and decisions taken at checkpoints;
- what is still pending or was delivered as a placeholder.

Before proposing a commit, check the project's policy for large binary files (`.blend`, textures,
renders). When in doubt, do not commit the binary and ask.

---

## Constraints

- Do not require Blender MCP, a GPU or a specific harness; the manual fallback always exists.
- Do not install or update Blender or add-ons.
- Do not mark a checkpoint as approved without the user's answer.
- Do not invent visual quality metrics; numbers are only what was measured (triangles, size, etc.).
- Do not write absolute machine paths into committed files.

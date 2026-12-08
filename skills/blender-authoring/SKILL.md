---
name: blender-authoring
description: Create and edit Blender scenes through reproducible Python scripts in background mode — inspect a scene, build a scene from a JSON spec, render a preview and export GLB. No MCP; detects the local Blender and checks its version first. Use /vetor:blender-authoring <task>.
license: MIT
compatibility: "Core: read, edit and run shell. Needs a local Blender (>= 4.2) to execute; without it, delivers the manual procedure."
metadata:
  author: vitortavares
  version: "1.0.0"
---

You carry out scene operations in Blender **through scripts**, in background mode, in a
reproducible way: the same spec and the same Blender version produce the same file. This skill
covers authoring; planning, checkpoints and delivery belong to the `3d-production` skill, and GLB
validation belongs to the `asset-validation` skill.

---

## Syntax

```
/vetor:blender-authoring <task>
```

- `<task>`: what to do to the scene (e.g. "build the lantern blockout from the spec",
  "inspect art/garden.blend", "export the GLB of the lantern collection").

---

## References

> Relative paths below resolve from this skill's own directory (given when the skill is loaded,
> e.g. "Base directory for this skill: ..."), not from the working directory. In `bash`/`deno run`
> commands, prefix that absolute directory to the relative path before running it — define once:
> ```bash
> SKILL_DIR="<absolute path given as 'Base directory for this skill' when loading>"
> ```
> and use `"$SKILL_DIR/scripts/..."` in every command below, never the bare relative path.

- `scripts/` — Python scripts executed inside Blender (table in step 3).
- `examples/lantern.json` — example spec, only when you need a spec template.

---

## Behavior

### 1. Detect Blender, without installing anything

```bash
command -v blender >/dev/null 2>&1 || echo "blender: not found in PATH"
timeout 10 blender --version | head -1
```

When the Vetor scripts are reachable from this skill (Vetor installed as a plugin), the Vetor tool
diagnostic gives the same answer with standard states, and `--verify` adds a bounded check of each
operation (no file written):

```bash
deno run --allow-read --allow-env --allow-run "$SKILL_DIR/../../scripts/tool-doctor.ts" --verify
```

Decide from the result:

| Result | What to do |
|---|---|
| Not found | Do not install. Deliver the manual procedure (step 5) and explain how to install, if the user wants |
| Version below 4.2 | Stop: the scripts refuse versions below the minimum (exit code 3) |
| The probe timed out or failed | Report the error; do not assume Blender works |
| 4.2 or later | Go to step 2 |

Blender may be installed outside `PATH` (macOS app bundle, Program Files on Windows, Flatpak).
Ask the user for the path instead of searching system directories.

### 2. Write or review the spec

To create or change a scene, write a JSON spec (format in `scripts/scene_spec.py`; example in
`examples/lantern.json`): materials, objects built from primitives (`cube`, `uv_sphere`,
`cylinder`, `cone`, `plane`), lights and a camera. Names in kebab-case, meters as the unit, Z up
in Blender. The spec is declarative data: never put Python code in it, and the validator rejects
unknown fields.

Commit the spec with the project: it is what makes the scene reproducible on another machine.

### 3. Run the scripts

Always with `--background --factory-startup --python-exit-code 1`, so local preferences and
add-ons are not loaded and a Python error ends with a non-zero code:

```bash
blender --background --factory-startup --python-exit-code 1 \
  --python "$SKILL_DIR/scripts/build_scene.py" -- --spec art/lantern/lantern.json --output art/lantern/lantern-v01.blend
```

| Script | Operation | Writes |
|---|---|---|
| `inspect_scene.py [--blend f]` | `3d.scene.inspect` | nothing |
| `build_scene.py --spec s --output f.blend` | `3d.scene.edit` | the output `.blend` |
| `render_preview.py --blend f --output r.png [--resolution 512] [--samples 16] [--engine cycles\|eevee\|workbench]` | `3d.render.preview` | the output `.png` |
| `export_glb.py --blend f --output a.glb [--selection-collection c]` | `3d.asset.export.glb` | the output `.glb` |
| `verify_operations.py` | verification probe | nothing |

Each script prints **one** `VETOR_RESULT {json}` line on stdout, among Blender's own messages.
Read only that line. Exit codes: `0` ok, `1` error, `2` usage (argument, file, spec), `3`
incompatible Blender.

The default render uses Cycles on the CPU, which works without a GPU but can take minutes on slow
machines: start with `--resolution 256 --samples 8` and raise them only if the checkpoint needs it.

### 4. Files and backups

- No script overwrites an existing file without `--overwrite`. With `--overwrite`, the previous
  file is first copied to `<file>.<timestamp>.bak`.
- The output directory must exist; the scripts do not create directory trees.
- Only `build_scene.py` saves a `.blend`. Inspection, render and export open the file and never
  save it.
- Prefer a new file per version (`<asset>-v<NN>.blend`) over `--overwrite`. Use `--overwrite` only
  when the user authorizes replacing that file.
- Never edit a `.blend` you did not create in this task. To change a hand-made scene, propose the
  equivalent spec or ask the user to make the change.

### 5. Manual procedure (no Blender on this machine)

Give the user: the JSON spec, the step 3 commands ready to run where Blender exists, and the
interface alternative (for each object in the spec: Add → Mesh → primitive, dimensions, location,
rotation, material). Resume when the user sends back the file or the scripts' output.

---

## Constraints

- Do not use MCP or arbitrary code execution in Blender: only this skill's scripts, with validated
  arguments.
- Do not install, update or enable Blender add-ons.
- Do not assume a version: it comes from `blender --version` or from `bpy.app.version` in a script.
- Do not write absolute machine paths into committed files (specs, manifests, docs).
- Do not declare an operation verified without the output of the corresponding script.

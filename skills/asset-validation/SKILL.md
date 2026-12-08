---
name: asset-validation
description: Static validation of glTF/GLB 3D assets, independent of the harness and without Blender — container, references, accessors, hierarchy, animations, extensions and configurable budgets (bytes, triangles, materials, textures). Reports what it did not verify instead of approving it. Use /vetor:asset-validation <file.glb|.gltf>.
license: MIT
compatibility: "Core: read, edit and run shell. Optional: Khronos gltf_validator in PATH."
metadata:
  author: vitortavares
  version: "1.0.0"
---

You validate glTF 2.0 assets (`.glb` or `.gltf`) before they reach the runtime, with a static
validator that has no dependencies. The result says what passed, what failed and what was **not
verified**, and why. This validation does not replace the visual review at the checkpoints of the
`3d-production` skill.

---

## Syntax

```
/vetor:asset-validation <file.glb|file.gltf> [budgets]
```

- `<file>`: the asset to validate. For several, run once per file.
- `[budgets]`: optional, in natural language ("up to 20k triangles and 2 MB") or from the
  `3d-production` brief; they become the flags of step 2.

---

## References

> Relative paths below resolve from this skill's own directory (given when the skill is loaded,
> e.g. "Base directory for this skill: ..."), not from the working directory. In `bash`/`deno run`
> commands, prefix that absolute directory to the relative path before running it — define once:
> ```bash
> SKILL_DIR="<absolute path given as 'Base directory for this skill' when loading>"
> ```
> and use `"$SKILL_DIR/scripts/..."` in every command below, never the bare relative path.

- `scripts/validate-gltf.ts` — the validator (Deno, no dependencies, no network).

---

## Behavior

### 1. Check the input

The file exists and ends in `.glb` or `.gltf`. For `.gltf`, external `.bin` files and images are
read only relative to the asset's directory; remote URIs (`http:`) and absolute paths are not
fetched and show up as read failures.

### 2. Run the validator

```bash
deno run --allow-read --allow-env "$SKILL_DIR/scripts/validate-gltf.ts" public/models/lantern.glb \
  --max-bytes 2000000 --max-triangles 20000 --max-materials 8 --max-texture-size 2048
```

- Without `--max-*`, the matching budget is reported as `skipped`, never as approved.
- `--json` produces the report as JSON, to attach to the delivery.
- `--external-validator` also runs the Khronos `gltf_validator` if it is in `PATH` (needs
  `--allow-run`). When it is missing, the item is `unavailable`. Do not install the validator
  without asking.

Exit codes: `0` no failure (warnings allowed), `1` at least one failure, `2` usage error or
unreadable file.

### 3. What is checked

| Check | Verifies |
|---|---|
| `container` | GLB header (magic, version 2, length), chunk order and alignment; or the `.gltf` JSON |
| `asset` | `asset.version` equals `2.0` |
| `buffers`, `buffer-views`, `accessors` | Data present and every range within bounds |
| `images`, `textures` | Images present (embedded, data URI or next to the file); material and texture references |
| `meshes` | Every primitive has `POSITION`; valid indices, attributes and materials |
| `nodes` | References, a single parent per node, acyclic hierarchy, existing default scene |
| `animations` | Valid samplers, channels, targets and paths; skin joints |
| `extensions` | `extensionsRequired` declared in `extensionsUsed`; required extensions become a warning for the runtime |
| `budget-*` | File bytes, triangles, materials and the largest side of an embedded PNG/JPEG texture |
| `khronos-validator` | Optional, delegated to the official validator |

### 4. Report

Copy the items with `fail`, `warn`, `skipped` and `unavailable` into the delivery, with each
message. State explicitly that the validation is static.

---

## Limitations

- It does not judge visual quality, proportions, scale in the runtime or the look of materials:
  that needs a render or human review.
- Texture size is measured only for PNG and JPEG; KTX2/WebP are `unavailable` when there is a
  budget.
- For `.gltf`, `bytes` measures only the JSON, not the external `.bin` files and images.
- Triangles are counted from the indices (or vertices) of primitives in triangle, strip or fan
  mode; instancing (`EXT_mesh_gpu_instancing`) and compression (Draco, meshopt) are not expanded.
- It does not validate each attribute's type and normalization, accessor `min`/`max` bounds, or
  sparse data in depth. For that, use `--external-validator`.

---

## Constraints

- Do not modify the asset: validation is read-only.
- Do not mark a `skipped` or `unavailable` item as approved.
- Do not invent quality metrics; report only what the validator measured.

# Example run — `3d-production`

Illustrative example of a complete run. The numbers belong to the example; they are not targets.

## Request

> /vetor:3d-production low-poly stone lantern for the garden path, for the web scene

## 1. Intake

Found in the repository: `public/models/` with other `.glb` files and a spec for the garden scene.
Brief:

| Field | Value | Source |
|---|---|---|
| Goal | Decorative stone lantern (tōrō) for the path | request |
| Target | Web runtime (React Three Fiber) | scene spec |
| Deliverables | `lantern-stone-v03.blend`, `lantern-stone.glb`, 3 review renders | default + confirmed |
| Budget | ≤ 5k triangles, ≤ 1 MB | asked the user |
| Scale | 1.2 m tall, Y up | recorded assumption |

## 2. References

One photo sent by the user: defines the silhouette (base, post, light chamber, roof) and the
material (grey stone). It does not define the moss texture, which is out of scope.

## 3. Plan

| Asset | Type | Path | Done when |
|---|---|---|---|
| `lantern-stone` | object | local Blender by script | silhouette approved and ≤ 5k triangles |
| `mat-stone-grey` | material | local Blender by script | approved in the materials render |

Machine check: `blender --version` → `Blender 4.5.17 LTS` (compatible). No Blender MCP; not
needed.

## 4. Checkpoints

1. Blockout: 4 stacked primitives. Render `renders/lantern-stone-blockout.png`. The user asked for
   a wider roof. Adjusted and approved.
2. Shape: bevels and light-chamber openings; 3.8k triangles. Approved.
3. Materials and light: `mat-stone-grey` (high roughness). Approved.
4. Export: `public/models/lantern-stone.glb` (640 KB).

## 5. Validation

`asset-validation`: glTF structure ok, 1 mesh, 1 material, 3,812 triangles, 640 KB, no missing
external textures. Visual review: done at the checkpoints.

## 6. Delivery

- Files: `art/lantern-stone/lantern-stone-v03.blend`, `public/models/lantern-stone.glb`,
  `art/lantern-stone/renders/*.png`.
- Blender 4.5.17 LTS, script path.
- Assumption: 1.2 m tall.
- Pending: moss texture (out of scope).
- The `.blend` is 1.9 MB; the project policy commits sources up to 5 MB, so it goes in the commit.

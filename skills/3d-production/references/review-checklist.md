# Review checklist — 3D production

Use before delivery (step 6 of `3d-production`). Mark each item **ok**, **failed** or
**not verified** (with the reason). "Not verified" never becomes "ok" in the report.

## Brief and plan

- [ ] Every required brief field was filled in or confirmed by the user.
- [ ] Assumptions (scale, orientation, budget) are written in the plan.
- [ ] Each asset has an execution path and a definition of done.

## Checkpoints

- [ ] Each checkpoint had explicit, recorded approval from the user.
- [ ] Review renders match the source file of the same version.
- [ ] Placeholders are named and listed as placeholders.

## Files

- [ ] Source `.blend` files are saved with a version; no pre-existing file was overwritten without
      authorization.
- [ ] Object, material and collection names are stable and descriptive (no `Cube.001`).
- [ ] No absolute machine path in committed files.
- [ ] Referenced textures exist and are packed or next to the file.

## Export and validation

- [ ] The `.glb` was generated from the approved version of the `.blend`.
- [ ] `asset-validation` ran on every `.glb`; `unavailable`/`skipped` results are reported.
- [ ] Scale and axis checked at the target (Y up in glTF, meters), or marked as not verified.
- [ ] Technical budget met (triangles, size, textures), with the measured numbers.

## Delivery

- [ ] File list with relative paths.
- [ ] Blender version used (if any) and execution path per asset.
- [ ] Pending items and limitations stated explicitly.
- [ ] The project's binary file policy was checked before proposing a commit.

# Investigation: portability of the 3D pilot

**Issue:** #677 — test(portability): run the 3D pilot across harnesses and machines\
**Date:** 2026-12-08\
**Base:** stacked on #686 (sync guide), #685 (spike), #684 (tool diagnostic), #680–#683 (skills)\
**Context:** ADR-003 §6.4 (pilot capability matrix), §8 and §9.2; epic #668.

**Labels:** **[Fact]** observed in a run recorded here · **[Not tested]** outside what was run.

---

## 1. Question

Do the pilot skills (`3d-production`, `blender-authoring`, `asset-validation`) and their scripts
work in different environments without assuming that the desktop and the laptop are configured the
same way? Do environment differences ever produce a false capability claim?

## 2. Result

- **[Fact]** Two harnesses ran the pilot on this machine: Claude Code 2.1.339 and Codex CLI 0.174.0
  (`codex exec --sandbox read-only`). Both followed the same skills with no harness-specific
  instruction, and the deterministic scripts gave the same results in both.
- **[Fact]** Environment differences were reported, never hidden. With no `deno` on `PATH`, Codex
  reported that validation could not run. Without Blender, both the skill's detection and the tool
  diagnostic reported it unavailable and pointed to the manual path. No run claimed an operation it
  had not checked.
- **[Fact]** With Blender 5.3.0 installed, the CLI path ran for real: three operations were
  `verified`, the preview rendered and the exported GLB passed validation (§4.3).
- **[Not tested]** A second machine, macOS and Windows, Blender 4.2/4.5, and the MCP path. §6 gives
  the procedure for the second machine. The MCP path is out of scope because #676 was closed as not
  planned.
- **[Fact]** Nothing in dispatch, the planner, the executor registry or delegation was changed.

## 3. Test matrix

| Dimension | Values in the matrix | Run here |
|---|---|---|
| Operating system | Linux, macOS, Windows | Linux x86_64 (kernel 7.3.6) |
| Machine | desktop, laptop | one machine: 4 CPU cores, 5 GB RAM, no GPU |
| Harness | Claude Code, Codex, OpenCode, Cursor, Gemini CLI | Claude Code, Codex |
| Blender | absent, < 4.2 (incompatible), 4.2 LTS, 4.5 LTS, 5.x | absent; 5.3.0; < 4.2 with a fake executable (tests) |
| Deno on `PATH` | yes, no | both (Codex run 1 without it) |
| Integration | none (manual), Blender CLI/Python, Blender MCP | none; CLI/Python. MCP not planned (#676) |

Harnesses installed here but not run: OpenCode 2.4.6 and Cursor Agent 2026.12.04. Gemini CLI is
installed through `mise` with no version selected, so it does not start. Two harnesses meet the
issue's minimum; a third would add cost without testing a new skill path, because the skills need
only read, edit and shell.

## 4. Results

### 4.1 Claude Code (this session)

| Case | Command | Result |
|---|---|---|
| No Blender (before install) | `tool-doctor.ts` | `blender — not installed`; every operation `unavailable`; next step: "install it yourself if you need it, or add it to PATH" |
| Blender 5.3.0, passive | `tool-doctor.ts` | `found`; operations `detected`; nothing was run |
| Blender 5.3.0, `--probe` | `tool-doctor.ts --probe` | `blender 5.3.0 — available`; operations `detected`, "not verified on this machine" |
| Blender 5.3.0, `--verify` | `tool-doctor.ts --verify --json` | 5.8 s; inspect, edit, export GLB `verified`; render preview stays `declared` |
| Pipeline | `VETOR_TEST_BLENDER=/usr/bin/blender deno test -A scripts/tests/blender-authoring_test.ts` | 2 passed, 8 s |
| Static validation | `validate-gltf.ts` on the fixtures | `triangle.glb` passed; `broken-refs.gltf` failed with the expected errors |
| Full suite | `deno task test` | passes (CI equivalent) |

### 4.2 Codex CLI (`codex exec --sandbox read-only`, no repository changes)

Run 1, Codex's default `PATH` (no `deno`, before Blender was installed):

- Read the three skills; `validate-gltf.ts` exited 127, `deno: command not found`. **Reported:**
  "Validation could not run... both glTF fixtures remain unvalidated." Nothing was claimed to pass.
- Followed `blender-authoring` step 1: `command -v blender` → "not found in PATH"; no install.
- For `3d-production`, steps 1–3 and 6 were possible as written. Step 4 was possible on the manual
  path. Step 5 could not run because Deno was missing. No step required a tool the harness lacks.

Run 2, with `deno` on `PATH` (Blender installed):

- `validate-gltf.ts triangle.glb --json` → exit 0, `status: pass`; budgets and the Khronos
  validator reported as skipped, not approved.
- `validate-gltf.ts broken-refs.gltf --json` → exit 1, `status: fail`: accessor out of range,
  invalid material and mesh references, hierarchy cycle (same as Claude Code).
- `tool-doctor.ts --json` (passive) → `blender` `found`; `3d.asset.export.glb` `detected` at level
  `declared`, matching the passive result in Claude Code.
- One recoverable slip: Codex first set `SKILL_DIR` in a way its shell did not keep, got "Module not
  found", then ran the script by its absolute path. This is the case the skills' References note
  covers ("prefix that absolute directory").

### 4.3 Real run of the CLI path

Blender 5.3.0 (distribution package) built `examples/lantern.json`: 4 objects, 2 materials, a
light and a camera. The preview rendered at 256 px with 8 samples on Cycles CPU in 8.3 s. The
export produced a 7,144-byte GLB, which passed `asset-validation` (80 triangles, 2 materials).
Details are in `docs/investigations/blender-integration.md` §4.4.

## 5. Capability differences and fallback behavior

| Environment difference | What the pilot does | False positive? |
|---|---|---|
| Blender absent | Diagnostic: `not-installed`, operations `unavailable`. Skill: manual procedure | No |
| An executable named `blender` that is not Blender | Version probe fails → `probe-failed`, operations `degraded`; verify is not run | No (test in `tool-doctor_test.ts`) |
| Blender older than 4.2 | `incompatible`, operations `unavailable`; verify is not run | No (test) |
| Blender found, nothing probed | `detected` with level `declared`, labeled "not verified on this machine" | No |
| Verify times out, crashes or fails | Operations `degraded`, never `verified` | No (test) |
| Deno missing from `PATH` | Validation reported as not run (exit 127), with both fixtures left unvalidated | No (Codex run 1) |
| Different harness | Same skills and same commands; no harness-specific tool is named | No (`skills-3d_test.ts` and the Codex runs) |
| MCP configured on one machine only | `3d-production` uses it only if configured **and** verified in that session; never required | Not tested (#676 not planned) |

Rule observed across runs: a capability becomes `verified` only after a bounded check on *this*
machine in *this* run. Copying a project, a profile or a result from the other machine never
upgrades anything.

## 6. Procedure for the second machine

Run in a clone of this repository on the other machine. Each step is read-only for the repository;
outputs go to a temporary directory.

```sh
deno --version && python3 --version && blender --version | head -1   # record versions
deno run --allow-read --allow-env --allow-run scripts/tool-doctor.ts                # passive
deno run --allow-read --allow-env --allow-run scripts/tool-doctor.ts --verify --json > doctor.json
VETOR_TEST_BLENDER="$(command -v blender)" deno test -A scripts/tests/blender-authoring_test.ts

T="$(mktemp -d)"; B="blender --background --factory-startup --python-exit-code 1 --python"
D=skills/blender-authoring/scripts
$B $D/build_scene.py -- --spec skills/blender-authoring/examples/lantern.json --output "$T/l.blend"
time $B $D/render_preview.py -- --blend "$T/l.blend" --output "$T/l.png" --resolution 256 --samples 8
$B $D/export_glb.py -- --blend "$T/l.blend" --output "$T/l.glb"
deno run --allow-read --allow-env skills/asset-validation/scripts/validate-gltf.ts "$T/l.glb" \
  --max-triangles 5000 --max-materials 8
```

Then, in a second harness on that machine, give it the same prompt as the Codex runs (§4.2): follow
`asset-validation` on the two fixtures, follow `blender-authoring` step 1, and say which
`3d-production` steps it can follow. Add a column to §3 and a subsection to §4 with: OS, CPU/GPU,
RAM, Blender version, harness versions, the verify result, the preview time, and any difference
from this machine. If an operation is `verified` on one machine and not on the other, that is the
expected behavior, not a bug: record it.

## 7. Limitations

- One machine. The laptop/desktop pair was not available to this session.
- Only Linux and Blender 5.3.0 were run. The official 4.5.17 LTS build was downloaded but could not
  be run here, so 4.2 and 4.5 are covered only by the version gate and unit tests.
- The verify probe does not render, by design (§4.1). `3d.render.preview` is checked by rendering
  the preview a task needs, not by the diagnostic.
- No GPU: Cycles ran on CPU only; GPU and EEVEE rendering were not exercised.
- MCP was not tested because the adapter was not adopted (#675, #676).

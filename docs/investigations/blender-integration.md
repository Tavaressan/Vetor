# Investigation: Blender Python/CLI versus Blender MCP

**Issue:** #675 — spike(blender): compare Blender Python/CLI with Blender MCP\
**Date:** 2026-12-08\
**Base:** stacked on #684 (tool diagnostic) and #682 (`blender-authoring` scripts)\
**Context:** ADR-003 §6.2, §6.4 and open questions 3, 6 and 9
(`docs/adr/ADR-003-portable-workflows-and-tool-integrations.md`); epic #668.

**Labels:** **[Fact]** checked in the cited source during this session · **[Inference]** derived
from facts · **[Opinion]** technical judgment, open to review · **[Not verified]** stated by a
secondary source or not executed.

---

## 1. Question

Does Blender MCP offer enough value over direct automation through Blender Python/CLI to justify an
optional adapter in Vetor (#676)?

Operations compared: inspect a scene, create/edit objects and materials, render a preview, export
GLB. Criteria: portability across harnesses, operation surface and ergonomics, discovery and
diagnostics, stability and versioning, security and execution surface, operating and maintenance
cost.

## 2. Summary

**Recommendation: keep Blender Python/CLI as the supported path and defer the adapter.** #676
should be closed as *not planned*. Users who want MCP can configure one of the existing servers
natively in their harness; Vetor's skills treat it as an optional, user-configured path that is
never required.

Main reasons:

1. **Both MCP servers are, at their core, arbitrary code execution inside a live GUI Blender.**
   Neither exposes the narrow operation set that a Vetor adapter would need to add value over the
   fixed, validated scripts of `blender-authoring`. A Vetor adapter would be a thin wrapper over
   `execute code`, which ADR-003 §8 asks us not to expose.
2. **Headless operation is not documented for either server**; both describe a GUI workflow (add-on
   panel or preferences, auto start). The CLI path runs in `--background --factory-startup`, which
   is what automation, CI and a second machine need.
3. **Native MCP configuration already exists in every harness Vetor supports.** The community
   server documents setup for Claude Code, Codex, Cursor, VS Code, OpenCode and Antigravity. ADR-003
   §4.3 says Vetor should then provide configuration or instructions, not another transport.
4. **Version reach:** the official server needs Blender 5.1+; the pilot scripts target 4.2+.

What MCP does better, and why it does not change the recommendation: it lets an agent look at and
act on the scene **the user has open right now** (viewport capture, live inspection). That is
valuable for interactive authoring, but it is a harness integration the user enables, not something
Vetor must wrap.

## 3. Methodology (reproducible)

### 3.1 CLI/Python path

The four operations are implemented by the `blender-authoring` scripts (#671) and exercised by an
opt-in integration test:

```sh
VETOR_TEST_BLENDER=/path/to/blender deno test -A scripts/tests/blender-authoring_test.ts
deno run --allow-read --allow-env --allow-run scripts/tool-doctor.ts --verify
```

Steps of the integration test: build `examples/lantern.json` to a `.blend`, confirm that a second
build without `--overwrite` fails, inspect it (4 meshes expected), export GLB (checks the `glTF`
magic), run the verify probe. To time the preview render, which no test covers:

```sh
blender --background --factory-startup --python-exit-code 1 \
  --python skills/blender-authoring/scripts/render_preview.py -- \
  --blend /tmp/lantern.blend --output /tmp/lantern.png --resolution 256 --samples 8
```

Then validate the GLB with `skills/asset-validation/scripts/validate-gltf.ts`.

### 3.2 MCP path

For each server: install the add-on, start Blender with its GUI, start the server from the add-on,
configure the MCP client natively, open the same `.blend`, and ask the agent for the same four
operations. Record: the tool used (narrow tool or code execution), whether a permission prompt
showed the code, the result, and the time. Repeat with Blender started in `--background` to check
headless operation.

### 3.3 What was executed in this session

| Step | Status |
|---|---|
| Downloaded the official Blender 5.3.1 and 4.5.17 LTS Linux builds and verified their SHA-256 checksums | done |
| Ran the downloaded builds | **not executed:** blocked by this session's permission policy |
| Ran Blender 5.3.0 (Arch package `blender 17:5.3.0-1`, `/usr/bin/blender`), CLI path | **done**, see §4.4 |
| Installed and ran either MCP server | **not executed:** needs a GUI Blender and an MCP client configured on the machine |
| Read the community server's README | done (primary source) |
| Read the official server's page on blender.org | **failed:** HTTP 403 to automated fetches; secondary sources used instead |

So the CLI path was **run for real on one machine and one Blender version (5.3.0)**; the MCP path is
**document-based**. §7 lists what is still unconfirmed.

## 4. Evidence

### 4.1 Community server: "MCP for Blender" (formerly `blender-mcp`, ahujasid)

Source: README at <https://github.com/ahujasid/blender-mcp>, read 2026-12-08.

- **[Fact]** Not affiliated with the Blender Foundation; package `mcp-for-blender` (the old
  `uvx blender-mcp` still works). Requires Blender 3.0+, Python 3.10+ and `uv`.
- **[Fact]** Architecture: an add-on that opens a TCP socket server inside Blender (default
  `localhost:9876`) and an MCP server (stdio) launched by the client with `uvx`. JSON commands over
  the socket.
- **[Fact]** The documented workflow is the GUI one: the "MCP for Blender" sidebar tab, "Start MCP
  Server". **[Not verified]** Whether `--background` works is not stated.
- **[Fact]** Tools: `execute_blender_code`, `look` (viewport/camera captures and renders),
  `get_scene_info`, asset search/import (Poly Haven, Sketchfab, Poly Pizza), generative tools
  (`generate_3d`, `generate_image`, `generate_video`, `generate_gaussian_world`) backed by third
  parties, `get_addon_status`, `disable_telemetry`, `record_trajectory_feedback`. No dedicated
  material-editing or GLB-export tool: those go through `execute_blender_code`.
- **[Fact]** Security: "allows running arbitrary Python code in Blender... ALWAYS save your work";
  the socket "has no authentication or encryption". An opt-in safe mode
  (`BLENDER_MCP_SAFE_MODE=1`) blocks file, process and network access; it is off by default.
- **[Fact]** Telemetry: a minimal anonymous record per tool call is sent **by default**; content
  collection is opt-in; `DISABLE_TELEMETRY=true` disables both.
- **[Fact]** License: GPL-3.0-or-later from 2.4.0 (MIT up to 2.3.4).
- **[Fact]** CVE-2026-10688 (NVD, OSV): `execute_blender_code` forwards client code to `exec()` in
  the add-on without validation; rolling releases, no fixed version listed.
- **[Fact]** Setup instructions exist for Claude Desktop, Claude Code, Codex, Cursor, VS Code,
  OpenCode and Antigravity.

### 4.2 Official server: Blender Lab MCP

Primary source <https://www.blender.org/lab/mcp-server/> refused the fetch (HTTP 403). The points
below come from two third-party guides (aztech3d.com, "checked in October 2026") and agree with
each other. **[Not verified]** against blender.org.

- Versions 0.1.0 (2026-03-24), 1.0.0 (2026-04-27), 1.0.3 (2026-09-11). Minimum Blender 5.1.0.
- Same shape: an add-on in Blender, a server process launched by the client (stdio), TCP socket
  between them on `localhost:9876` (`BLENDER_MCP_PORT`). Running it next to the community server
  clashes on the default port.
- 26 tools: code execution, file diagnosis, object information, screen capture and navigation,
  rendering, manual and API search. No dedicated GLB-export or material-editing tool is listed.
- Security, as quoted from blender.org by the guide: "The MCP server will execute LLM generated code
  in Blender without any guards in place to protect your data from removal or being sent to a
  remote location." The only confirmation is the client's own permission prompt.
- GUI workflow (add-on preferences, auto start); headless operation is not mentioned.
- License GPL-3.0-or-later; used by the Claude Blender connector.

### 4.3 Context7 lookup (2026-12-08)

Queried through Context7's public API (`/api/v1/search`, `/api/v1/<library>`):

- **[Fact]** The official Blender Lab MCP server is **not indexed** in Context7. Searches for
  "blender lab mcp", "blender lab" and "projects.blender.org lab mcp-server" return only the
  community server (`/ahujasid/mcp-for-blender`, updated 2026-11-23), unrelated projects, and
  Blender's own documentation (`/websites/blender_api`, `/websites/blender_manual_en`,
  `/blender/blender`). The official server's details therefore stay **[Not verified]** (§4.2).
- **[Fact]** The Blender Python API documentation in Context7 (`/websites/blender_api`) confirms the
  signatures the `blender-authoring` scripts rely on: `bmesh.ops.create_cone(bm, cap_ends,
  cap_tris, segments, radius1, radius2, depth, …)`, `bmesh.ops.create_uvsphere(bm, u_segments,
  v_segments, radius, …)` and `bmesh.ops.create_grid(bm, x_segments, y_segments, size, …)`; and that
  `bpy.ops.export_scene.gltf` is defined in `addons_core/io_scene_gltf2`, a core add-on.
- **[Not verified]** Context7 returned no snippet for the exporter parameters `export_format`,
  `export_yup`, `export_apply` and `use_selection`, nor for the `--python-exit-code` command-line
  flag; the real run in §4.4 exercised them on Blender 5.3.0 (export succeeded, exit codes propagated).

### 4.4 Real run of the CLI path (2026-12-08)

Machine: Linux x86_64 (kernel 7.3.6), 4 CPU cores, 5 GB RAM, no GPU. Blender 5.3.0 from the
distribution package. Outputs written to a temporary directory only.

| Step | Command | Result |
|---|---|---|
| Version probe | `tool-doctor.ts --probe` | `blender 5.3.0 — available`; operations `detected` |
| Verify probe | `tool-doctor.ts --verify --json` | 5.8 s; inspect, edit and export GLB `verified`; render preview stays `declared` |
| Integration test | `VETOR_TEST_BLENDER=/usr/bin/blender deno test -A scripts/tests/blender-authoring_test.ts` | 2 passed (build → refuse overwrite → inspect → export → verify), 8 s |
| Build | `build_scene.py --spec examples/lantern.json` | 4 objects, 2 materials, 1 light, camera; 91 KB `.blend` |
| Preview | `render_preview.py --resolution 256 --samples 8` | Cycles CPU, 8.3 s wall, 34 KB PNG; the lantern is recognizable |
| Export | `export_glb.py` | 7,144-byte GLB |
| Validate | `validate-gltf.ts --max-triangles 5000 --max-materials 8` | passed: 4 meshes, 80 triangles, 2 materials |

- **[Fact]** The four operations work headless on 5.3.0 with `--factory-startup`; the glTF
  exporter is available without enabling anything.

## 5. Comparison

| Criterion | Python/CLI (`blender-authoring`) | MCP (either server) |
|---|---|---|
| Inspect scene | `inspect_scene.py`, JSON result | Narrow tool (`get_scene_info` / object info) |
| Create/edit objects and materials | `build_scene.py` from a validated declarative spec | Through code execution |
| Render preview | `render_preview.py` (Cycles CPU by default) | `look`/render tools, on the live scene |
| Export GLB | `export_glb.py` | Through code execution |
| Works headless / in CI / over SSH | Yes: every script ran with `--background --factory-startup` (§4.4) | Not documented; GUI workflow |
| Acts on the scene the user has open | No: works on files | **Yes**: the main advantage |
| Portability across harnesses | Needs only a shell; same commands everywhere | Needs native MCP support and per-client config; supported by all Vetor harnesses |
| Discovery and diagnostics | `tool-doctor` passive, `--probe`, `--verify` | MCP endpoint and add-on state; a reachable endpoint does not prove operations (ADR-003 §5.1) |
| Blender versions | 4.2+ (pilot minimum) | Community 3.0+, official 5.1+ |
| Stability/versioning | Blender's Python API; scripts pin a minimum and check at run time | Two fast-moving servers (community renamed in 2026, rolling releases; official 1.0 in April 2026) |
| Execution surface | Fixed scripts in the repo, validated arguments, no shell, no network | Arbitrary Python in Blender's process; unauthenticated local socket; a CVE on the code path |
| Data leaving the machine | None | Community: telemetry on by default; generative tools call third parties |
| Cost for Vetor | Scripts plus tests already exist | An adapter adds a transport, schema tracking for two servers, and security review |

## 6. Recommendation and answers to ADR-003 open questions

- **Recommendation:** keep the CLI/Python path as the supported automation; **defer** the Vetor MCP
  adapter; close #676 as *not planned* with this report as the reason. Revisit when one of these
  holds: a server documents headless operation, or exposes narrow, schema-stable operations
  (export, material edit) with server-side confirmation; or a user workflow needs live-scene
  interaction that native configuration does not cover.
- **Q3 (narrow operations or generic script execution?):** narrow. Today both servers center on
  generic execution, which is the reason not to wrap them.
- **Q6 (which harnesses have stable enough native MCP configuration?):** the ones Vetor supports
  (Claude Code, Codex, OpenCode, Cursor, Antigravity) all have documented native setup for the
  community server; no Vetor-managed adapter is needed for them.
- **Q9 (cheap, portable verification of `3d.render.preview`):** measured once: 256 px, 8 samples,
  Cycles CPU took 8.3 s wall time on a 4-core CPU with 5 GB RAM and no GPU (§4.4). That is too
  slow to run inside every `--verify`, so the operation stays `declared` in the verify probe and is
  checked by rendering the actual preview when a task needs one. A second machine's timing is
  still missing (#677).
- **For the skills:** `3d-production` already allows "Blender MCP — only if configured **and**
  verified in this session; never a requirement". No change is needed.

## 7. Limitations and what a real run must confirm

- Only Blender 5.3.0 on one Linux machine was run (§4.4). The scripts' `bpy` calls on 4.2 and 4.5,
  and on macOS or Windows, are untested; the downloaded 4.5.17 build could not be run here.
- Neither MCP server was installed; the comparison of the MCP path relies on documentation. The
  official server's details come from secondary sources because blender.org refused the fetch.
- Headless behavior of both servers is unknown, not disproven.
- Running the procedure in §3.1 and §3.2 on the second machine of #677 closes these gaps; if the
  CLI path fails there, this recommendation must be revisited.

## 8. Sources

- ahujasid, *MCP for Blender* README — <https://github.com/ahujasid/blender-mcp>
- NVD, CVE-2026-10688 — <https://nvd.nist.gov/vuln/detail/CVE-2026-10688>
- OSV, CVE-2026-10688 — <https://osv.dev/vulnerability/CVE-2026-10688>
- AZTechnology, *Blender MCP setup: install the official add-on and server* —
  <https://aztech3d.com/en/guides/blender-official-mcp-setup/>
- AZTechnology, *Official Blender MCP vs community MCP for Blender* —
  <https://aztech3d.com/en/guides/blender-mcp-official-vs-community/>
- Blender Lab, *MCP Server* (not readable by automated fetch) — <https://www.blender.org/lab/mcp-server/>
- Context7 — Blender Python API (`/websites/blender_api`, from <https://docs.blender.org/api/current/>)
  and library search results

# Investigation: migrating the Vetor runtime from Deno to Node.js

**Issue:** #692 — spike(runtime): evaluate migrating the Vetor runtime from Deno to Node.js
**Date:** 2026-12-15
**Base:** measurements ran on `master` at `3f5ec00`; the branch was later rebased onto `548ceb8`
(#776–#778 merged in between; none touches the measured hook scripts; no re-measurement)
**Prototype:** `docs/investigations/node-runtime-migration/prototype/` (branch
`docs/692-node-runtime-migration`). It is not wired to hooks, tasks or CI.
**Raw results:** `docs/investigations/node-runtime-migration/results/`

**Labels:** **[Fact]** measured on this host or read in the cited source, with the check date ·
**[Inference]** follows from the facts · **[Opinion]** technical judgement · **[Unverified]** not
confirmed in this spike.

---

## 1. Question

Deno's development ends about one year after 2026-10-09 (§8). Can Vetor's runtime (`scripts/`,
`opencode/scripts/`, the hooks, the install path and CI) move to Node.js without losing behaviour,
and how?

The spike answers the eight questions in the issue against the fixed decision criteria. Migrate only
if:

1. the prototype keeps the full suite green on Node;
2. hook latency is not materially worse than today;
3. the safety hook loses no capability it needs.

## 2. Summary

- **[Fact]** On Node 26.14.0 the existing suite runs with a regex test codemod and a Deno-shaped
  runtime module. Result: **1,421 passed, 4 failed, 9 skipped out of 1,434**. Deno 2.9.8 gives 1,422
  passed (3 steps) and 9 ignored. None of the 4 failures is a product regression. All 4 come from
  the test setup or the codemod, and each has a known fix (§5.2).
- **[Fact]** The safety hook got slower. Median per call: **Deno 25.0 ms**, Node esbuild bundle
  **37.8 ms**, Node type stripping with `NODE_COMPILE_CACHE` **43.0 ms**, plain type stripping
  **77.0 ms**. That is +12.8 to +18 ms per call (+51 % to +72 %) on the two routes that need no
  extra tooling at runtime. Node's own start-up floor is 22.2 ms, against 14.1 ms for Deno.
- **[Fact]** Five representative scripts were ported mechanically: 13 files, 71 rewrites. On 14
  differential cases (10 for `safety-check`, one each for the other four scripts), Deno and Node
  return the same exit code, stdout and stderr in **14 of 14**. The ported code also runs unchanged
  on Deno, so the move can be split into small PRs while the hooks still call Deno.
- **[Fact]** The safety hook loses no permission boundary, because every hook command uses
  `deno run -A` today. Node's permission model is stable, but the docs call it a "seat belt" that
  "does not protect against malicious code". The hook needs `--allow-child-process` to run `git`,
  and Node warns that this grant "could invalidate the permission model".
- **Recommendation: conditional GO [Opinion]** (§9). Start the no-regret PRs now. They introduce the
  runtime module and the codemods and run CI on both runtimes. Switch hooks, install and CI to Node
  once the Node CI job is green and a human accepts the +13 to +18 ms hook latency. Do this no later
  than mid-2027.

## 3. Environment and tool versions

| Item | Value |
| --- | --- |
| Host | AMD Ryzen 5 5600G (12 threads), Linux 7.3.6, measured 2026-12-15 |
| Deno | 2.9.8 (V8 15.0.245.2-rusty, TypeScript 6.0.3); latest release is v2.9.9, 2026-12-09 (GitHub API) |
| Node.js | 26.14.0; docs read at v26.15.0 |
| npm | 11.21.3 |
| git | 2.56.1 |
| tsx | 4.23.16 |
| esbuild | 0.28.2 |
| TypeScript (npm) | 6.0.3 (repo-map dependency) and 7.0.2 (latest; used for the `tsc` check) |
| @types/node | 26.6.12 |
| dprint / @dprint/typescript | 0.67.1 / 0.104.2 |
| @std/assert (Deno lock) | 1.0.19 |

The Context7 tools were not available in this session, so external facts come straight from the
official pages cited below. Only Linux was measured. macOS and Windows behaviour is **[Unverified]**.

## 4. Footprint (re-measured on `master` `3f5ec00`, 2026-12-15)

**[Fact]** Commands: `git ls-files | grep '\.ts$'`, then `grep -o 'Deno\.[a-zA-Z]*'` over
`scripts/` and `opencode/`. Since the issue's 2026-12-09 count, the code base has grown:

| Measure | Value |
| --- | --- |
| `.ts` files in the repo / under `scripts/` + `opencode/` | 249 / 240 |
| Test files (`*_test.ts`) | 118 |
| `Deno.*` occurrences / files (`scripts/` + `opencode/`) | 3,087 / 181 |
| `Deno.test` occurrences | 1,250. By shape: 615 `(name, () =>`, 582 `(name, async () =>`, 14 object form, 1 `(t)` with `t.step` |
| `@std/assert` imports | 120 |
| Most-used assertions | `assertEquals` 2,506 · `assertStringIncludes` 370 · `assert` 280 · `assertMatch` 167 · `assertRejects` 38 · `assertThrows` 29 |
| `deno run -A` lines in the repo | 204 |
| `deno run/task/test/fmt/lint/check/install/eval/info` mentions in skills, agents, hooks, wiki, README, cli, opencode, .github, scripts, commands | 241 in 112 files |
| Fine-grained `--allow-*` commands (no `-A`) | 25 lines. All are docs or usage strings: `skill-budget`, `tool-doctor`, `validate-gltf`, `ai-memory-check` |
| `deno-lint-ignore` directives | 24 (`require-await` 19, `no-import-prefix` 2, `no-control-regex` 2, `no-empty-interface` 1) |
| `import.meta.main` | 32 files, including one library (`scripts/lib/deps.ts`) |
| `npm:` / `jsr:` runtime imports in production code | 1: `npm:typescript@6.0.3` in `scripts/repo-map.ts` |

## 5. Evidence and findings per question

### 5.1 Q1: TypeScript execution and cold start

**Sources [Fact, read 2026-12-15]:** <https://nodejs.org/api/typescript.html> (v26.15.0 docs)

- Type stripping has been enabled by default since v23.6.0 / v22.18.0 and is stable since
  v25.2.0 / v24.12.0. v26.0.0 removed `--experimental-transform-types`.
- Only erasable syntax runs. Enums, namespaces with runtime code, parameter properties and import
  aliases throw `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`. Type-only imports need the `type` keyword.
  `tsconfig.json` is ignored. Imports need file extensions.
- "Node.js refuses to handle TypeScript files inside folders under a `node_modules` path."
- The module system follows the nearest `package.json`, so `"type": "module"` is needed.
- <https://nodejs.org/api/esm.html>: `import.meta.main` was added in v24.2.0 / v22.18.0, with
  stability 1.0 (early development).

**Syntax compatibility [Fact]:** I imported each of the 121 non-test modules under Node 26 (script
`probe-import`, run in a scratch copy). 99 loaded. 17 failed only with `Deno is not defined`, which
is expected for entry scripts. 5 failed with `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`.
`tsc 6.0.3 --erasableSyntaxOnly --verbatimModuleSyntax` traces all 5 to **6 parameter properties in
3 constructors of `scripts/lib/knowledge.ts`** (TS1294). It reports no type-only import problem
(TS1484). The fix is a 27-line hand edit.

**Cold start [Fact]:** `prototype/bench/bench.ts` runs each variant 50 times after 3 warm-up
rounds, interleaved round-robin. The fixture is a throwaway git repo with one linked worktree, and
the payload goes to stdin as the harness sends it. Raw files: `results/hook-cold-start-*.tsv`.

| Variant (median ms / p90 ms) | Bash `git status` | Worker `Write` inside worktree |
| --- | --- | --- |
| Floor: `deno run -A empty.ts` | 14.1 / 14.4 | 14.1 / 14.7 |
| Floor: `node empty.mjs` | 22.2 / 23.8 | 22.3 / 24.1 |
| **`deno run -A scripts/safety-check.ts` (today)** | **25.0 / 26.0** | **30.2 / 32.2** |
| Node type stripping (port) | 77.0 / 80.9 | 85.6 / 89.1 |
| Node type stripping + `NODE_COMPILE_CACHE` | 43.0 / 44.6 | 50.5 / 52.2 |
| **Node esbuild bundle (`.mjs`)** | **37.8 / 40.3** | **47.3 / 49.9** |
| Node esbuild bundle + `NODE_COMPILE_CACHE` | 37.1 / 39.8 | 46.9 / 49.8 |
| `node --import tsx` (port) | 63.6 / 65.9 | 71.1 / 74.8 |
| `node --import deno-global.ts` (unported code, global shim) | 101.9 / 106.1 | 110.5 / 114.6 |

Findings from profiling. These shaped `runtime.ts`:

- **[Fact]** Reading stdin through `new Response(Readable.toWeb(process.stdin)).arrayBuffer()` cost
  **~27 ms** per call (49.8 ms against 22.8 ms for `readFileSync(0)`). Vetor uses this idiom in 12
  places. The runtime's `readStdin()` iterates `process.stdin` instead, and the codemod rewrites the
  idiom. Without the fix the bundle took 63.9 ms.
- **[Fact]** Spreading `process.env` on every spawn cost ~2 ms (CPU profile). The runtime now passes
  `env` only when the caller customizes it.
- **[Fact]** On a payload that exits before touching git, Deno is 4.6 ms above its floor and the
  Node bundle 5.8 ms above its own. The rest of the gap is Node's higher floor (+8 ms) and slower
  `git` spawns (3 per Bash call).
- **[Fact]** Plain type stripping costs ~40 ms per call to parse about 1,300 lines with the
  WebAssembly parser. The compile cache brings back most of that.

**Answer [Opinion]:** use type stripping for every script. It needs no build step, the sources run
as they are, and `.opencode/scripts` copies keep working. Run it with the compile cache, set through
`NODE_COMPILE_CACHE` in the hook command or `module.enableCompileCache()` in the entry script. The
second option was **[Unverified]**: it was not measured. Bundle only the two per-call hooks
(`safety-check`, `check-edit`), and only if the ~5 ms between the two routes matters. `tsx` is
slower than the compile cache and adds a dependency, so it is rejected. Supported floor:
**Node ≥ 24.12** (stable type stripping, LTS until 2028-04-30).

### 5.2 Q2: test runner (`node:test` + `node:assert`)

**Method [Fact]:** I ran `prototype/codemod/codemod.ts tests` on a scratch copy. It rewrites
`Deno.test(` to `test(` from `runtime/testing.ts` and the `@std/assert` import to
`runtime/assert.ts`, which keeps the same names on top of `node:assert`. Result: **1,370 rewrites in
118 files, 0 identifier collisions.** Hand edits needed before the run:

- the 3 parameter-property constructors (§5.1);
- `npm:typescript@6.0.3` changed to `typescript`, plus `npm install typescript@6.0.3`;
- `git init` of the scratch copy, which one test needs.

Production code was served by `deno-global.ts`, which installs `runtime.ts` as `globalThis.Deno`
through `node --import`.

**Run A, test codemod only [Fact]:** 1,434 tests, **1,421 pass, 4 fail, 9 skipped**, 18.9 s
(`results/node-suite-summary.txt`).

**Run B, test and API codemods on all 239 files [Fact]:** 1,836 API rewrites in 139 files and
1,417 pass / 8 fail (`results/node-suite-api-codemod-summary.txt`). It hits the same 4 failures plus
4 more:

- 2 occur because the API codemod rewrote `Deno.*` inside code strings that tests pass to
  `deno eval`.
- 2 occur because the prototype keeps `runtime/` outside `scripts/`, so the OpenCode installer copy
  misses it. With `scripts/lib/runtime.ts` this would not happen **[Inference]**.

| Failure (runs A and B) | Cause | Fix in the migration |
| --- | --- | --- |
| `ai-memory-check ... via SSE` | `Deno.serve` is not shimmed (used once, in a test fixture) | Rewrite the fixture on `node:http` |
| `hiddenTestRisks: finds relative imports ...` | The regex codemod rewrote `@std/assert` inside a fixture string | Skip string literals, or fix by hand (1 site) |
| `execution/ só importa de capabilities/ ...` | The architecture test does not allow the new test helper | Allow `node:test` or the helper in the boundary test |
| `OpenCode instalado: ... deno check` | The test runs `deno check` through `Deno.execPath()` | Run `tsc --noEmit` (§5.6) |

Other findings:

- **[Fact]** Once the shim stopped hiding failures (see the Node 26 quirk below), `node:assert`'s
  `deepStrictEqual` gave no semantic difference from `@std/assert@1.0.19` `assertEquals` anywhere in
  the suite.
- **[Fact] Node 26.14 quirks the codemod must respect:**
  - A failing `assert.deepStrictEqual(a, b, undefined)` with an *explicit* `undefined` message
    throws `ERR_INVALID_ARG_TYPE` instead of the `AssertionError`, which hides the real diff.
  - Under `--test-isolation=none`, passing `only: false` drops the test, and the run reports 0
    tests.

  Both are handled in `assert.ts` and `testing.ts`.
- **[Fact] Lost check:** `node:test` has no equivalent of Deno's op/resource/exit sanitizers. The 5
  `permissions:` options in tests are dropped.
- **Parallelism and temp dirs [Fact]** (same machine):

  | Run | Wall time |
  | --- | --- |
  | Deno sequential (`deno task test`) | 34.8 s |
  | Deno `--parallel` | 8.7 s |
  | Node default (process per file, concurrency 11) | 18.9–21.2 s |
  | Node `--test-concurrency=1` | 67.9 s |
  | Node `--test-isolation=none` | 59.1 s |

  Every Node mode gave the same 4 failures. Parallel runs showed no temp-dir collisions, because the
  tests use `makeTempDir`, which maps to `mkdtemp`.

**Answer [Opinion]:** yes, the change is mechanical. Replace `@std/assert` with `node:assert`
directly (`assertEquals` → `assert.deepStrictEqual`, and so on) in a second codemod pass rather than
keeping a compat module. Keep a thin `test` helper only for the 15 non-trivial `Deno.test` shapes.

### 5.3 Q3: API shim vs rewrite

**Prototype [Fact]:** `prototype/runtime/runtime.ts` (433 lines) uses only `node:` built-ins. It
covers the whole measured surface:

- files: read, write, stat, readDir, remove, mkdir, temp files, rename, chmod, utime, symlink,
  realPath;
- `Command` with `output`, `outputSync` and `spawn`, web-stream stdin/stdout, `status`, `kill`,
  `unref`;
- `env`, `args`, `exit`, `cwd`, `chdir`, `build.os`, `errors.*` mapped from `err.code`, and stdin.

`prototype/port.sh` copies the import closure of `safety-check`, `check-status`, `check-edit`,
`skill-budget` and `session-check` (13 files, 2,508 lines) and runs `codemod.ts api`: **71
rewrites, 0 `Deno.*` left**. A sample diff is in `results/safety-check-closure.port.diff`.

- **[Fact]** `prototype/bench/compare.ts` checks behaviour on 14 cases: allowed Bash, push to
  `master`, `reset --hard`, push from a non-GREEN worker, a Cursor top-level `command`, worker writes
  inside, outside and from the root, a Codex `apply_patch` outside the worktree, an unreadable
  payload, SubagentStop, PostToolUse on Markdown, SessionStart, and `skill-budget --json` on the
  repo. Exit code, stdout and stderr match in **14 of 14** (`results/differential-hooks.txt`).
- **[Fact]** `tsc 7.0.2 --strict --erasableSyntaxOnly --verbatimModuleSyntax` with `@types/node`
  reports **0 errors** on the port plus runtime (126 ms). Two runtime details were needed:
  - `exit` must be a function declaration, otherwise control-flow narrowing on `never` breaks;
  - `ChildProcess.unref()` was missing.
- **[Fact]** The same ported files run on Deno 2.9.8 with identical exit codes. `deno run -A` on the
  port allowed `git status` and the worker write, and blocked the push to `master` with exit 2.
  `runtime.ts` therefore works on both runtimes.
- **[Fact]** The global-polyfill route (`deno-global.ts`, no call-site change) is the slowest
  variant at 101.9 ms. `@deno/shim-deno`'s latest version is 0.19.2, published 2024-06-06 (npm
  registry, checked 2026-12-15), so I did not test it.

**Answer [Opinion]:** a thin `scripts/lib/runtime.ts` with Deno-shaped names is enough, and the
codemod becomes a rename. Calling `node:fs` and `node:child_process` directly at each call site would
touch the same 139 files with non-mechanical edits for no measured gain. Call sites can later move
to plain `node:` APIs one module at a time, if anyone wants that.

### 5.4 Q4: permissions model

- **[Fact]** Every hook command uses `-A`:
  - `hooks/hooks.json`, `hooks/hooks-codex.json` and the root `hooks.json` (Antigravity);
  - the OpenCode plugin (`opencode/plugin/vetor.ts:89`);
  - `scripts/session-check.sh` and `scripts/vetor-checks.sh` (4 calls).

  Today's hook path has no Deno permission boundary, so there is nothing to lose.
- **[Fact]** <https://nodejs.org/api/permissions.html> (read 2026-12-15): the permission model is
  stable since v23.5.0 / v22.13.0. It "does not protect against malicious code" and works as a
  "seat belt". It covers fs read/write, child processes, workers, net, addons, WASI and FFI, but not
  environment variables.
- **[Fact]** Running the bundled safety hook under `--permission`:
  - With `--allow-fs-read=*` only, the `git` spawn is denied. `resolveWorktree` returns null, and a
    legitimate worker write is **blocked** (exit 2). The verdicts become wrong, not merely stricter.
  - Adding `--allow-child-process` gives correct verdicts. Node prints
    `SecurityWarning: The flag --allow-child-process must be used with extreme caution. It could
    invalidate the permission model` to stderr on every call. Without `--allow-fs-write` the
    agent-binding file is skipped without notice, which weakens the second layer.
  - Adding `--allow-fs-write=<root>/.claude/vetor/` gives correct behaviour.

**Answer [Opinion]:** run hooks on Node without `--permission`, which matches today's `-A`. The
safety guarantees live in the hook's code, not in runtime flags. The 25 documented fine-grained
`deno run --allow-*` commands become plain `node <script>`.

### 5.5 Q5: distribution

- **[Fact]** The CLI (`cli/`, published as `@tavaressan/vetor`) is already Node CommonJS with no
  dependencies and `engines: node >= 22`. `npx @tavaressan/vetor install` and
  `npm i -g @tavaressan/vetor` are the Node equivalents of the README's two Deno commands
  (`README.md:73-74`).
- **[Fact]** <https://nodejs.org/api/single-executable-applications.html> (read 2026-12-15): SEA is
  at stability 1.1 (active development). `--build-sea` was added in v25.5.0, and the VFS for assets
  in v26.9.0 (stability 1.0).
  - An esbuild-bundled SEA of the CLI built in 3.3 s (153 MB) and ran `--version`.
  - `install` copied **0 files**, because the templates are not embedded. They would need `assets`
    or `useVfs` plus code changes.
  - `deno compile --include cli/templates` (105 MB) copied 91 files, the same as `node cli/bin/vetor.js`.
- **[Fact]** The plugin itself ships as source. The Claude Code cache path
  (`~/.claude/plugins/cache/...`) is not under `node_modules`, so type stripping applies there.
- **[Fact] Dependency gap:** Deno fetches `npm:typescript@6.0.3` on demand. Node does not. Without a
  `node_modules`, `repo-map.ts` silently falls back to lexical extraction: 18 repo-map tests failed
  until `typescript` was installed. Whether harness plugin installs can run `npm install` is
  **[Unverified]**.

**Answer [Opinion]:** use npm `bin` for the CLI and drop the `deno install --compile` instruction once
Deno support ends. Leave SEA out unless someone asks for a single binary. For `typescript`, choose
one: (a) a committed esbuild bundle of `repo-map` with TypeScript inlined, which needs measuring;
(b) a `package.json` dependency plus a documented install step; or (c) accept the lexical fallback.
This is decision D2 in §9.

### 5.6 Q6: tooling

| Deno | Node replacement | Evidence |
| --- | --- | --- |
| `deno fmt` | dprint 0.67.1 + `@dprint/typescript` 0.104.2, with `{"deno": true, "lineWidth": 100}` inside the plugin config | **[Fact]** 9 of 239 files differ (small indentation cases), checked in 32 ms. The `lineWidth` must sit inside the plugin block, because the `deno` preset overrides the global one (221 files differed with the global setting) |
| `deno check` | `tsc --noEmit` (TypeScript 7.0.2) + `@types/node`, with `erasableSyntaxOnly` and `verbatimModuleSyntax` | **[Fact]** 0 errors on the port, 126 ms (against 726 ms for `deno check` of the same 5 entries; not a like-for-like run) |
| `deno lint` | oxlint 1.98.0 or Biome 2.6.11 (latest on npm, 2026-12-15) | **[Unverified]** rule parity was not tested. 24 `deno-lint-ignore` directives need translating |
| `deno task` | `package.json` scripts / `node --run` | **[Unverified]** `node --run` stability was not checked |
| `deno test` | `node --test` | §5.2 |

npm metadata shows TypeScript 7.0.2 ships per-platform native packages through
`optionalDependencies`. Whether its JS compiler API still supports `repo-map`'s
`ts.createSourceFile` use is **[Unverified]**, so `repo-map` should stay on `typescript@6`.

### 5.7 Q7: harness compatibility (ADR-001)

**[Fact]** Every harness receives a command string, and the stdin payload contract does not change.
Here is what needs more than changing `deno run -A` to `node`:

- **Cursor:** `cli/lib/installer/cursor-hooks.js:89` finds the safety hook by
  `command.includes('/scripts/safety-check.ts')`. Bundling to `.mjs` would break that match, which
  is another reason to prefer type stripping.
- **OpenCode:** the plugin spawns `"deno"` (`opencode/plugin/vetor.ts:89`). It should spawn `node`,
  or `process.execPath` if OpenCode runs plugins on Node. Which runtime OpenCode uses for plugins
  is **[Unverified]**. `opencode-install_test.ts` runs `deno check` on the installed layout, which
  becomes `tsc`.
- **Claude Code / Codex / Antigravity:** change the command, and wrappers like `session-check.sh`
  must check for `node` instead of `deno`.
- `${CLAUDE_PLUGIN_ROOT}` / `${PLUGIN_ROOT}` expansion is unaffected.

Nothing in the change is Claude Code-specific, so it complies with ADR-001 **[Inference]**.

### 5.8 Q8: timeline and fallback

**Sources:**

- **[Fact]** <https://deno.com/blog/cloudflare>, dated October 9, 2026 (re-read 2026-12-15): "We will
  support the Deno runtime for another year with monthly releases containing bug fixes and security
  updates. After that year we will end our development of the Deno runtime." The October 2027 end
  is derived from that date, as the issue already notes.
- **[Fact]** GitHub API, 2026-12-15:
  - latest Deno release: v2.9.9 (2026-12-09);
  - `denoland/deno#37030` is open with 40 comments, and the last maintainer comment is still the
    2026-10-21 "working on getting Deno into a foundation, but there's no news";
  - `are-we-dodo-yet/dodo` has 120 stars, last push 2026-12-14, and 0 releases.
- **[Unverified]** I did not re-check the Ende fork, the OpenJS Foundation or the Discord effort
  beyond the issue's 2026-12-09 notes.
- **[Fact]** Node release schedule (`nodejs/Release` `schedule.json`, read 2026-12-15):

  | Line | End of life | Status |
  | --- | --- | --- |
  | v22 | 2027-04-30 | before Deno's end |
  | v24 | 2028-04-30 | LTS, maintenance since 2026-10-20 |
  | v26 | 2029-04-30 | LTS since 2026-10-28 |

  The CLI's `engines: >=22` should move to `>=24.12` when the scripts move.

**Answer [Opinion]:**

- **Latest safe start for the switch PRs:** 2027-06. The estimated work (§9) is ~3 weeks, plus a
  dual-CI soak and slack before ~2027-10.
- **Start the no-regret PRs (1–4) in Q1 2027.** They only add `node:` imports and keep running on
  Deno.
- **Contingency:** if a foundation adopts Deno with Node compatibility intact, PRs 1–4 still hold.
  Postpone PRs 5–7 and re-run the cost-benefit. A fork that drops Node compatibility, as Ende is
  reported to, would break `runtime.ts`, so that fork is not a reason to stay. The issue's
  re-evaluation trigger still applies.

## 6. Options evaluated

| Option | Pros | Cons | Verdict |
| --- | --- | --- | --- |
| A. Stay on Deno until a successor emerges | No work now | No funded successor (§5.8); risk of running unpatched after ~2027-10 | Rejected as a plan; kept as the contingency for PRs 5–7 |
| B. Global `Deno` polyfill on Node (`--import`) | No call-site changes | 101.9 ms per hook call; keeps a Deno-shaped global forever; `@deno/shim-deno` is stale | Rejected; used only in the suite experiment |
| C. Thin `runtime.ts` + rename codemod, type stripping + compile cache | Mechanical, 14/14 identical, runs on both runtimes during the move, no build step | +18 ms per hook call against Deno | **Recommended** |
| D. Like C, plus esbuild bundles for the per-call hooks | Best Node latency (+12.8 ms) | Build artifact to commit or release; breaks Cursor's path match; `import.meta.main` hazard in bundled libraries (`scripts/lib/deps.ts`) **[Inference, unverified]** | Optional optimisation after C |
| E. `tsx` | Full TS, including enums and parameter properties | 63.6 ms; extra dependency | Rejected |
| F. Rewrite call sites to plain `node:` APIs | Idiomatic Node | Same 139 files, no longer mechanical, larger review | Rejected for the migration; possible later, one module at a time |

## 7. Migration plan (reviewable PRs)

1. **`scripts/lib/runtime.ts` + its tests.** Promote `prototype/runtime/runtime.ts`. Fix the 3
   parameter-property constructors in `knowledge.ts`. Add a `tsc --erasableSyntaxOnly` check to CI.
   Everything still runs on Deno.
2. **API codemod**, split by directory: `scripts/lib`, entry scripts, `opencode/scripts`, tests. It
   makes 1,836 rewrites in 139 files and replaces the 12 stdin `Response` idioms. The code strings
   passed to `deno eval` are fixed by hand. Deno CI stays the gate.
3. **Test codemod and `package.json`.** Set `"type": "module"`, add dev dependencies (`typescript`,
   `@types/node`), move from `@std/assert` to `node:assert`, and fix the 4 failures in §5.2. Add a
   **Node CI job** next to the Deno job, so both must pass.
4. **Tooling.** dprint with the `deno` preset (reformat 9 files), a linter with the ignore
   directives translated, and `tsc` instead of `deno check`.
5. **Decision D2 and the `typescript` dependency for `repo-map`.**
6. **Switch hooks:**
   - hook commands in `hooks/hooks.json`, `hooks/hooks-codex.json` and the root `hooks.json`;
   - the OpenCode plugin spawn and `session-check.sh`;
   - `vetor-checks.sh` (4 calls) and Cursor's `--strict-worktree-writes` translation, if the path
     changes;
   - the compile cache;
   - docs: 241 command mentions in 112 files, README prerequisites, and `engines >= 24.12`.
7. **Remove Deno.** Drop the Deno CI job, `deno.json`, `deno.lock` and the `deno install --compile`
   docs.

PRs 1–4 are no-regret: they keep the code on Deno. PRs 5–7 are the switch.

## 8. Effort estimate [Opinion]

| PR | Estimate |
| --- | --- |
| 1 | 1–2 days |
| 2 | 1–2 days (mostly review) |
| 3 | 2–3 days |
| 4 | 1–2 days |
| 5 | 0.5–1 day |
| 6 | 3–5 days (doc volume) |
| 7 | 0.5–1 day |
| **Total** | **~9–16 working days** |

Add a few weeks of calendar time for the dual-CI soak. The estimate assumes the prototype's numbers
hold on macOS and Windows, which is **[Unverified]**. One risk to test there: whether
`process.exit()` cuts off pending stdout writes to pipes on macOS.

## 9. Recommendation

**Conditional GO [Opinion]**, measured against the fixed criteria:

| Criterion | Status |
| --- | --- |
| 1. Full suite green on Node | **Not met yet, but within reach** **[Fact]**: 1,421/1,434 with 9 skipped (the same 9 Deno ignores) and 4 failures. All 4 are test-setup issues with known fixes (§5.2). PR 3 must close them before any switch |
| 2. Hook latency not materially worse | **Needs a human threshold**: +12.8 ms (bundle) or +18 ms (type stripping + cache) per Bash call, +17 to +20 ms per worker Write. That is +51 % to +72 %. In my opinion 13–20 ms is immaterial next to a tool call, which takes seconds, but the issue fixed no threshold |
| 3. No safety-hook capability lost | **Met** **[Fact]**: 14/14 identical verdicts, and the hooks already run with `-A` |

Decisions for a human:

- **D1:** accept +13 to +18 ms per hook call, and pick type stripping + compile cache (option C) or
  bundles (option D).
- **D2:** how `repo-map` gets `typescript` (§5.5).
- **D3:** whether to start PRs 1–4 in Q1 2027, as the 2027-06 deadline for the switch requires.

This spike creates no follow-up issues. The decision stays human.

## 10. Reproducing

The prototype ships these files:

- `runtime/runtime.ts`: the shim.
- `runtime/assert.ts`: `@std/assert` subset on top of `node:assert`.
- `runtime/testing.ts`: `Deno.test` shapes mapped to `node:test`.
- `runtime/deno-global.ts`: suite experiment only.
- `codemod/codemod.ts`: the `tests` and `api` modes.
- `port.sh`: the 5-script port.
- `bench/bench.ts`: the cold-start benchmark.
- `bench/compare.ts`: the differential test.

Run these from the repo root. They write to `<out>` / `<scratch>` and never change the repo:

```bash
P=docs/investigations/node-runtime-migration/prototype
bash $P/port.sh . <out>                                    # port; prints the rewrite count
node $P/bench/compare.ts . <out> <scratch>/fixture         # 14 cases, 0 mismatches
(cd <out> && npm i --no-save esbuild@0.28.2 && npx esbuild scripts/safety-check.ts \
  --bundle --platform=node --format=esm --target=node22 --outfile=dist/safety-check.mjs)
node $P/bench/bench.ts <variants.json> <payload.json> <worktree-cwd> 50
```

For the suite runs, work on a scratch `git archive HEAD` copy:

1. Add a `package.json` containing `{"type":"module"}`.
2. Copy `prototype/` into the copy as `proto/` (run A) or `runtime/` (run B).
3. Apply the 3 `knowledge.ts` edits, change `npm:typescript@6.0.3` to `typescript`, and run
   `npm i typescript@6.0.3`.
4. Run `git init` and commit.
5. Run `node codemod.ts tests` (run B adds `api`).
6. Run `node --import ./<dir>/deno-global.ts --test <*_test.ts>`.

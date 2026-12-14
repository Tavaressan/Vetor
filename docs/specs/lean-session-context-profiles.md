---
id: spec:lean-session-context-profiles
type: spec
project: Vetor
status: draft
created: 2026-12-12
updated: 2026-12-13
---
# Lean Session: Context Profiles to Cut MCP, Plugin and Skill Overhead

## Summary

Give Vetor an automatic way to open Claude Code sessions with only what the task needs. A diagnostic (`vetor context`) measures how much of the fixed context comes from each source (claude.ai connectors, MCP servers, plugins, skills, CLAUDE.md, memory), and a launcher (`vetor session --profile <name>`) opens Claude Code with a profile that turns the rest off, using only official startup mechanisms and without changing the user's permanent settings. The `/vetor:blueprint` skill, `/vetor:now` and the session start hook recommend the right profile when the overhead goes over the limit.

## Context

- **The problem:** every Claude Code turn resends the session's fixed context. claude.ai connectors, plugin MCP servers and the skill list are part of it. Even with tool schemas deferred by tool search, server instructions and skill descriptions are still sent. In a real maintainer session there were about 15 MCP servers (AWS, Figma, Gmail, Calendar, Drive, Docs, Sheets, Slides, Mobbin, Atlassian, Datadog, Linear, Notion, PagerDuty, Slack, Miro, among others) and more than 100 listed skills, for an architecture conversation that used none of them.
- **Direct motivation:** subscription plan limits push the maintainer to do the architecture phase in external chats (see `docs/specs/system-blueprint.md`, RNF-04).
- **Mechanisms Claude Code offers** (settings, MCP and skills documentation at code.claude.com, and tests on the version installed on 2026-12-12):
  - startup flags `--settings <file-or-json>`, `--mcp-config <files>` and `--strict-mcp-config`. Measured: `--strict-mcp-config` also drops plugin MCP servers, not only those from `.mcp.json`;
  - `disableClaudeAiConnectors: true` at any settings scope, or `ENABLE_CLAUDEAI_MCP_SERVERS=false` in the environment, turns claude.ai connectors off for the session (documented and measured, same effect);
  - `enabledPlugins` with `false` turns the whole plugin off: skills, hooks and MCPs. Measured: it also works for plugins synced from claude.ai (`<name>@synced`), which the documentation does not cover;
  - `syncClaudeAiSkills: false` and `syncClaudeAiPlugins: false` turn off skills and plugins synced from claude.ai. They are accepted through `--settings` and ignored when they come from `.claude/settings.json`;
  - `disableBundledSkills: true` turns off the skills bundled with Claude Code;
  - `skillOverrides` maps a skill name to `"on"`, `"name-only"`, `"user-invocable-only"` or `"off"`. It does not affect plugin skills;
  - `enabledMcpServers`/`disabledMcpServers` are not settings: they are per-project lists in `~/.claude.json`, written by `/mcp`, and they persist across sessions. `enabledMcpjsonServers`/`disabledMcpjsonServers` are settings and only approve or reject `.mcp.json` servers;
  - `--bare` exists, but requires `ANTHROPIC_API_KEY` and never reads OAuth, so it does not serve subscription plan users.
- **Real, free measurement is possible:** `claude -p "/context" --output-format json` runs the command locally (`num_turns: 0`, `total_cost_usd: 0`) and returns, in the `result` field, the usage table by category and item. It takes 1.3 s (lean profile) to 3.6 s (full). The behavior is not documented for `-p`. Hooks, including `SessionStart`, also run in that `claude -p` process.
- **Measurements on the maintainer's machine** (`/context` through `-p`, no history):

  | Configuration | Fixed context |
  |---|---:|
  | Full (10 connectors, 4 plugins, ~90 skills) | 16.8k to 17.5k |
  | No claude.ai connectors | 12.8k to 13.5k |
  | No connectors, plugins, synced, bundled or user skills | 11.6k to 12.3k |

  With deferred loading (Claude Code 2.1.341), most connector tools are not sent each turn: `/context` reports them as `MCP tools (deferred)` (147.1k on the test machine) and leaves them out of the total (16.8k). The 2026-12-12 per-connector measurements counted those schemas and overstated what a connector costs per turn. What a connector still costs every turn is its server instructions plus the few tools that are not deferred. `vetor context` therefore shows `Tokens` (loaded each turn) and `Deferred` (on demand) separately, and only the loaded part counts as removable.

  Connectors account for about 4k (3.3k of server instructions and 0.7k of loaded tools). The skill list has a ceiling of ~10k, the same on Haiku, Sonnet and Opus: turning off some skills does not reduce the total, because the remaining descriptions stop being truncated. With few tools, tool search stops deferring the system tools, which then take 8.7k even with `ENABLE_TOOL_SEARCH=true`. That is why the floor stays near 12k and the gain beyond connectors is ~1k. The list of deferred tool names, injected in the first message, does not show in `/context` without history and was not measured.
- **What Vetor already has:** `wiki/MCPs.md` documents the plugin's three MCPs and the use of `disabledMcpjsonServers` in its own repository; the CLI (`cli/lib/router.js`) has `install`, `update`, `status`, `doctor` and `uninstall`; the `SessionStart` hook runs `scripts/session-check.sh`.
- **Technical limit:** a session already open does not unload MCPs or skills. The reduction has to happen at startup, so the automatic part is choosing and assembling the profile and relaunching, not "turning off live".

## Goals

- Show, before a long task, how much fixed context each source takes.
- Open with one command a session with only what is needed, without editing the user's global configuration.
- Recommend the profile automatically when the overhead goes over the limit.
- Measure the gain by comparing sessions with and without a profile.

## Non-Goals

- Do not unload MCPs or skills from a session already running.
- Do not change `~/.claude/settings.json`, `~/.claude.json` or the account's connectors on claude.ai.
- Do not change the context of subagents dispatched by the coordinator: the `issue-worker` already has a tool allowlist.
- Do not cover the other harnesses (Codex, Antigravity, OpenCode, Cursor) in this version.
- Do not use `--bare`, which does not work with a subscription plan.

## Users / Personas

- **Maintainer on a subscription plan** who wants a cheap blueprint or ideation session.
- **The `/vetor:blueprint` and `/vetor:now` skills**, which recommend the profile.

## Functional Requirements

### RF-01 - Overhead diagnostic (`vetor context`)

**Priority:** Must

**Description:** A command measures, without opening an interactive session and at no token cost, the fixed context per source and points out what is removable.

**Acceptance Criteria:**

- [ ] The measurement runs `claude -p "/context" --output-format json` in the current directory and reads the table in the `result` field: total, categories (system prompt, system tools, MCP tools, MCP server instructions, memory, skills) and the list of skills by origin.
- [ ] Every `claude -p` the measurement starts runs with `VETOR_CONTEXT_PROBE=1` in its environment, so Vetor hooks inside that process know they are part of a probe (see RF-04).
- [ ] The measurement checks that `num_turns` and `total_cost_usd` are `0`. If they are not, or if the table is not recognized, the command falls back to the static estimate (characters / 4, like `skill-budget.ts`) and says so in the header.
- [ ] It also measures the floor, running the same read with the leanest profile, and shows the removable part (total minus floor) per source.
- [ ] It sorts from the largest to the smallest source and shows the total.
- [ ] It names the recommended profile for the current directory (RF-02).
- [ ] `--json` emits the same information as JSON, for use by skills and hooks.
- [ ] The result is written to `.claude/vetor/cache/context.json` with the hash of the configuration files read (settings, `~/.claude.json`, `.mcp.json`) and the Claude Code version, for the RF-04 hook to reuse.
- [ ] It warns that the list of deferred tool names, injected in the first message, is not part of the measurement.

### RF-02 - Context profiles

**Priority:** Must

**Description:** A profile is an allowlist of what the session loads. Vetor ships ready-made profiles, and the user can create their own.

**Acceptance Criteria:**

- [ ] The profile declares: which MCP servers of its kept plugins it keeps (`pluginMcpServers`, a list of server names; absent means all of them) and kept MCP servers (becomes `--mcp-config` with `--strict-mcp-config`), kept plugins (the others get `false` in `enabledPlugins`, including `@synced` ones), claude.ai connectors (`disableClaudeAiConnectors`), synced skills and plugins (`syncClaudeAiSkills`, `syncClaudeAiPlugins`), bundled skills (`disableBundledSkills`) and `skillOverrides` for user skills.
- [ ] Ready-made profiles: `blueprint` (only the Vetor plugin, none of its bundled MCP servers, no connectors and no other plugins), `dev` (Vetor, keeping the `context7` and `chrome-devtools` servers) and `full` (nothing off, for comparison).
- [ ] The profile documentation states that, per the Context measurements, connectors are the largest gain and that turning off some skills does not reduce the total while the list is at its ceiling.
- [ ] User profiles live in `.claude/vetor/profiles/<name>.json` (project) or `~/.config/vetor/profiles/<name>.json` (user), and the project one takes precedence.
- [ ] A profile naming a nonexistent server or plugin produces a warning, not an error.

### RF-03 - Launcher (`vetor session`)

**Priority:** Must

**Description:** `vetor session --profile <name> [-- <claude args>]` assembles the profile's configuration and opens Claude Code with it.

**Acceptance Criteria:**

- [ ] The launcher generates, in a temporary directory, a settings file and an MCP file from the profile, and runs `claude --settings <settings> --strict-mcp-config --mcp-config <mcp> <args>`.
- [ ] Because `--strict-mcp-config` also drops plugin MCP servers, the generated MCP file includes the MCP server definitions of the plugins the profile keeps, read from that plugin's manifest and filtered by the profile's `pluginMcpServers`. `blueprint` keeps none of the Vetor plugin's bundled servers; `dev` keeps `context7` and `chrome-devtools`.
- [ ] The launcher never adds an MCP server that a normal session in the same directory would not load: only plugins enabled for the current project (`enabledPlugins` of user settings, overridden by the project's `settings.json` and `settings.local.json`) contribute servers. A kept plugin that is not enabled produces a warning and no servers.
- [ ] Limitations: the enabled-plugin check reads only user, project and local settings, so managed settings, `CLAUDE_CONFIG_DIR` and `--settings` are not seen; this can only produce false negatives (a server left out), never an extra server. `pluginMcpServers` filters by server name across all kept plugins; a listed name that no kept plugin declares produces a warning, and servers left out by the filter are dropped silently (that is the intent of the list).
- [ ] With deferred MCP tools, `vetor context` treats the `MCP tools (deferred)` category as the authoritative deferred total; the per-server table covers only part of it, so the remainder is shown as `MCP tools (deferred, not itemized)`. The table cannot separate loaded from deferred tools, so server rows are shown as deferred and the loaded `MCP tools` category is not added again.
- [ ] claude.ai connectors are turned off by the profile through `disableClaudeAiConnectors` in the generated settings and `ENABLE_CLAUDEAI_MCP_SERVERS` in the process environment.
- [ ] Plugins outside the profile are turned off through `enabledPlugins` in the generated settings.
- [ ] No user or project configuration file is changed. The temporary files are deleted when the session ends.
- [ ] The `claude` executed is the first one on `PATH`, to respect system wrappers (for example, account launchers).
- [ ] `--dry-run` prints the command and the generated files without running them, followed by the kept MCP servers with their source (`plugin <id>` or `user config`).

**Happy Path:**

1. The user runs `vetor context` and sees that connectors and plugins take most of the fixed context.
2. Runs `vetor session --profile blueprint`.
3. Claude Code opens with the Vetor plugin (skills only, no MCP servers) and nothing else, and the user runs `/vetor:blueprint`.

**Alternative Flows:**

- The Claude Code version does not recognize one of the settings: the launcher warns which one and opens anyway with those that work.

### RF-04 - Automatic recommendation

**Priority:** Should

**Description:** Vetor recommends the profile without the user having to remember.

**Acceptance Criteria:**

- [ ] With `VETOR_CONTEXT_PROBE=1` in the environment, `session-check.sh` exits at once, prints nothing and starts no measurement. This prevents a probe's own `claude -p` from starting another probe.
- [ ] Otherwise, the `SessionStart` hook (`scripts/session-check.sh`) reads the RF-01 result from the cache, without calling `claude` (in under 1 s, see RNF-02), and, above the limit, prints one line: `Removable context: <n> tokens per turn. For long tasks: vetor session --profile <recommended>`.
- [ ] If the cache is missing or its hash differs, the hook starts RF-01 in the background for the next session and prints nothing. A lock file under `.claude/vetor/cache/` ensures at most one background measurement per directory at a time.
- [ ] The limit applies to the removable part, not to the total, because the floor changes with the Claude Code version. It comes from `.claude/vetor/config.json` (`contextBudget.warnAboveRemovableTokens`), defaulting to 3,000 tokens: below the measured cost of connectors (~4k) and above the gain from turning off only skills and plugins (~1k).
- [ ] The `/vetor:blueprint` skill runs the same check at the start and, above the limit, offers to stop and relaunch with the `blueprint` profile, resuming later with `--resume`.
- [ ] `/vetor:now` shows the estimate in the daily summary.
- [ ] The hook never blocks the session and finishes within the current `session-check.sh` timeout.

### RF-05 - Shortcut for external launchers

**Priority:** Could

**Description:** For those who open Claude Code through another tool (IDE, managed terminal), Vetor generates the line equivalent to the profile.

**Acceptance Criteria:**

- [ ] `vetor session --profile <name> --print-alias` prints a shell alias and the equivalent environment variables, for the user to paste wherever they prefer.

### RF-06 - Connectors off per project in `/vetor:install`

**Priority:** Should

**Description:** `/vetor:install` offers to turn off claude.ai connectors for the project, so every project with Vetor already opens its sessions without them, without depending on the launcher and without affecting other directories.

**Acceptance Criteria:**

- [ ] A new install step, placed after the last optional step 2.x (after step 2.e, multi-harness delegation detection, introduced by PR #703) and only in Claude Code, shows the measured cost of connectors in the project (RF-01) and asks whether to write `"disableClaudeAiConnectors": true` to `.claude/settings.local.json`.
- [ ] With consent, it adds only that key and keeps the rest of the file. Without consent, or if the key already exists with any value, it changes nothing.
- [ ] It writes to `settings.local.json`, never to `.claude/settings.json`: the choice belongs to each person, not to the repository.
- [ ] With no active connectors, or with a measured cost below the RF-04 limit, the step is skipped and recorded as "not applicable".
- [ ] The step 3 summary gains the line `claude.ai connectors <off in this project | already configured | declined | not applicable>` and says how to undo it (delete the key).
- [ ] `/vetor:uninstall` does not remove the key, because the user may have written it themselves.

## Non-Functional Requirements

### RNF-01 - Non-destructive

**Priority:** Must

**Description:** Nothing the profile turns off may stay off outside the launched session.

**Acceptance Criteria:**

- [ ] Tests confirm that, after `vetor session`, the user and project configuration files have the same hash as before.

### RNF-02 - Cost of the diagnostic

**Priority:** Must

**Description:** The diagnostic runs at the start of every session, so it must be cheap.

**Acceptance Criteria:**

- [ ] The hook diagnostic (RF-04) finishes in under 1 s, reading only the local cache, with no network and without starting MCP servers.
- [ ] The full RF-01 measurement (two `/context` calls through `-p`, measured at 1.3 s to 3.6 s each) finishes in under 10 s and never runs on the hook's synchronous path.

### RNF-03 - Measuring the gain

**Priority:** Should

**Description:** It must be possible to tell whether the profile pays off.

**Acceptance Criteria:**

- [ ] Consumption of sessions launched with a profile is recorded in the `scripts/worker-metrics.ts` format, with the profile name, for comparison with `full` sessions.

## Behavior / States

Typical flow: diagnostic → recommendation → relaunch with profile → work → session end with cleanup of the temporary files. The profile applies only to the launched process.

## Data

Profile:

```json
{
  "name": "blueprint",
  "mcpServers": [],
  "plugins": ["vetor@vetor"],
  "claudeAiConnectors": false,
  "claudeAiSyncedSkills": false,
  "claudeAiSyncedPlugins": false,
  "bundledSkills": false,
  "skillOverrides": {}
}
```

Probe guard: environment variable `VETOR_CONTEXT_PROBE=1`.

## Integrations / Dependencies

- Claude Code: `-p "/context" --output-format json`, `--settings`, `--mcp-config`, `--strict-mcp-config`, `disableClaudeAiConnectors`, `ENABLE_CLAUDEAI_MCP_SERVERS`, `enabledPlugins`, `syncClaudeAiSkills`, `syncClaudeAiPlugins`, `disableBundledSkills`, `skillOverrides`.
- `cli/lib/router.js` (new `context` and `session` commands).
- `skills/install/SKILL.md` (new step after 2.e and a line in the step 3 summary); depends on PR #703 being merged.
- `scripts/session-check.sh` (`SessionStart` hook).
- `skills/now/SKILL.md` and `docs/specs/system-blueprint.md` (RNF-04).
- `scripts/skill-budget.ts` (same characters / 4 estimate) and `scripts/worker-metrics.ts`.

## Edge Cases

- **Vetor's own MCP inside the Vetor repository:** the project `.mcp.json` is already off through `disabledMcpjsonServers` (`wiki/MCPs.md`). The profile must keep the `plugin:vetor:*` servers and not reactivate the project copies.
- **A plugin the user needs but the profile lacks:** `vetor session --profile blueprint --keep-plugin <id>` adds it for that session only.
- **Organization-managed settings:** they take precedence over the profile. The launcher warns when something in the profile was overridden.
- **Untrusted folder:** Claude Code already does not start local servers in that case. The diagnostic marks those servers as "not started".
- **Key name differs between Claude Code versions:** the launcher checks the version and warns when a profile key is not recognized.
- **Server turned off by the user in `/mcp`:** it stays in `disabledMcpServers` in `~/.claude.json` and remains off in the launched session. The launcher neither reads nor writes those lists.
- **`/context` format changes in a new version:** RF-01 falls back to the static estimate and `vetor doctor` points out the version.

## Error Handling

- `claude` not found on `PATH`: error with the install instruction, without trying another path.
- Nonexistent profile: lists the available profiles and exits with the incorrect-usage code.
- Failure deleting the temporary files: warning with the path, without affecting the session's exit code.
- Stale lock file from a crashed background measurement: ignored after 60 s.

## Security / Privacy

- The temporary files must not contain secrets. The profile only references servers and never copies their credentials. Secret-bearing variables of the kept servers keep coming from the original configuration.
- The diagnostic reads local configuration and sends nothing to the network.

## Rollout

1. RF-01 (diagnostic, with the probe guard variable) and the ready-made profiles of RF-02.
2. RF-03 (launcher) with `--dry-run`.
3. RF-04 (recommendation in the hook, the blueprint and `/vetor:now`) and RF-06 (install, after PR #703 merges).
4. RNF-03 (measurement) and RF-05.

## Open Questions

Answered on 2026-12-12 (see Context and DEC-03 to DEC-05):

- Non-interactive measurement: `claude -p "/context" --output-format json`, at no cost.
- Default limit: 3,000 removable tokens.
- `enabledMcpServers`/`disabledMcpServers`: per-project lists in `~/.claude.json`, outside the launcher's reach.

Validated against the real `claude` 2.1.341 on 2026-12-13 (issue #745):

- The `/context` table format parses as expected. Real differences handled by the parser: token cells can carry a `~` prefix (`~80`), skill sources read `Plugin (<name>)`, MCP server names use underscores (`claude_ai_<Name>`, `plugin_<plugin>_<server>`) and categories include `(deferred)` variants that are not part of the `**Tokens:**` total. A recorded, anonymized output is the test fixture `cli/test/fixtures/context-result-real.json`.
- The 3,000 token limit is a default, not a measured constant: a real session with ten connectors measured 16.8k total, with the connector tools deferred and listed separately (they are not removable per-turn cost). What remains loaded per connector is server instructions plus a few tools (about 4k for ten connectors), so the default still separates a lean session from a connector-heavy one and is kept. It stays configurable through `contextBudget.warnAboveRemovableTokens`.
- The `dev` profile plugin ids (`context7@claude-plugins-official`, `chrome-devtools-mcp@claude-plugins-official`) are defaults tied to the marketplace name: on the measuring machine the Chrome DevTools plugin is installed as `chrome-devtools-mcp@chrome-devtools-plugins`. Override the profile with `.claude/vetor/profiles/dev.json` (project) or `~/.config/vetor/profiles/dev.json` (user) when the marketplace differs.
- `installedPlugins` also reads `enabledPlugins` from the project's `.claude/settings.json` and `.claude/settings.local.json` (read-only), so the `blueprint` floor turns them off.
- The `.claude/vetor/cache/context.json` cache is reused only while `configHash` and the Claude Code version are unchanged; otherwise `vetor context` measures again.

Still open:

- ⚠️ ABERTO: how much the list of deferred tool names in the first message weighs, which `/context` without history does not show. Measure in a real session with and without connectors.
- ⚠️ ABERTO: `/context` through `-p` is undocumented. Open a request on the Claude Code repository to make it stable, or for a dedicated JSON output.

## Decisions

- **DEC-01:** the profile applies only to the launched process, built with `--settings` and `--strict-mcp-config`, instead of editing configuration files. It is reversible by construction and does not leave the user without an MCP they forgot to turn back on.
- **DEC-02:** the recommendation is a one-line notice, never a block, because the open session cannot be slimmed down and interrupting the user would cost more than the overhead.
- **DEC-03:** measure with `/context` itself instead of estimating. The static estimate sees neither the skill list ceiling nor the tool search switch, which change the result by thousands of tokens.
- **DEC-04:** the launcher does not use `disabledMcpServers`. It is the user's persistent state in `~/.claude.json`, and `--strict-mcp-config` with `--mcp-config` already does a per-session allowlist.
- **DEC-05:** the limit applies to the removable part. With the floor near 12k and connectors worth ~4k, a limit on the total would fire because of the system prompt, which no profile reduces.
- **DEC-06:** the probe guard is an environment variable checked first thing in the hook, because the hook also runs inside the probe's `claude -p` and a missing or stale cache would otherwise start probes in a loop.

## References

- Claude Code help (`claude --help`): `--settings`, `--mcp-config`, `--strict-mcp-config`, `--bare`
- `wiki/MCPs.md`
- `cli/lib/router.js`, `scripts/session-check.sh`, `scripts/skill-budget.ts`, `scripts/worker-metrics.ts`
- `docs/specs/system-blueprint.md`
- Claude Code documentation at code.claude.com: `docs/en/settings`, `docs/en/mcp` ("Disable a server without removing it", "Disable claude.ai connectors"), `docs/en/skills` (`skillOverrides`, `syncClaudeAiSkills`), read on 2026-12-12

## Revision History

| Date | Author | Change |
|------|--------|--------|
| 2026-12-12 | Vitor Tavares Chaves | Initial draft |
| 2026-12-12 | Vitor Tavares Chaves | Open questions answered with documentation and measurements; real measurement through `/context`; limit on the removable part |
| 2026-12-12 | Vitor Tavares Chaves | RF-06: install offers to turn off connectors per project |
| 2026-12-13 | Vitor Tavares Chaves | Translated to English; probe guard against hook recursion (RF-01, RF-04, DEC-06); launcher keeps the MCP servers of kept plugins (RF-03); RF-06 placed after step 2.e of PR #703 |
| 2026-12-13 | Vitor Tavares Chaves | #754: context separates loaded from deferred tokens; profiles choose which plugin MCP servers they keep and only enabled plugins contribute (RF-02, RF-03) |
| 2026-12-14 | Claude | #722: sessions record `profile` in worker metrics (`--by profile`); `--print-alias` prints inline settings/MCP (no temporary files) |

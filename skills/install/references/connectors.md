# Install step 2.h: turn off claude.ai connectors in this project

This step writes one key to `.claude/settings.local.json`; the choice is personal, so
`.claude/settings.json` is never touched.

1. Outside Claude Code, record "not applicable".
2. Measure and decide:
   `vetor context --json | deno run -A "$SKILL_DIR/../../scripts/connectors-off.ts" --assess`.
   It prints `{state, tokens, limit}`. Without the `vetor` CLI, or if the measurement fails, the
   state is `not applicable`. Deferred connectors count as zero, and the offer needs
   `tokens >= limit` (RF-06; `vetor context` itself recommends on strict `>`).
3. On `already configured` (the key exists with any value) or `not applicable` (no active
   connectors, or cost below the `contextBudget` limit), change nothing and record it. On `invalid`
   (`settings.local.json` unparseable, JSONC with comments, or not an object), do not offer and
   record "not applicable (settings.local.json unreadable)".
4. On `offer`, ask once via `AskUserQuestion` (turn off / skip), stating `tokens`. On "skip" or in a
   non-interactive run, change nothing and record "declined".
5. On "turn off", run `deno run -A "$SKILL_DIR/../../scripts/connectors-off.ts" --write`. It adds
   only `"disableClaudeAiConnectors": true`, keeping every other key, and records "off in this
   project". Tell the user to undo it by deleting the key.

The key only takes effect from Claude Code 2.1.182; on an older version it is ignored. This step
does not check the version: when `claude --version` is older, add that note to the summary line.

Removing the plugin leaves the key in place: the file belongs to the user.

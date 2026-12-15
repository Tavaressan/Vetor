# Install step 2.h: turn off claude.ai connectors in this project

This step writes one key to `.claude/settings.local.json`; the choice is personal, so
`.claude/settings.json` is never touched.

1. Outside Claude Code, record "not applicable".
2. Measure and decide:
   `vetor context --json | deno run -A "$SKILL_DIR/../../scripts/connectors-off.ts" --assess`.
   It prints `{state, tokens, limit}`. Without the `vetor` CLI, or if the measurement fails, record
   "not applicable".
3. On `already configured` (the key exists with any value) or `not applicable` (no active
   connectors, or cost below the `contextBudget` limit), change nothing and record it.
4. On `offer`, ask once via `AskUserQuestion` (turn off / skip), stating `tokens`. On "skip" or in a
   non-interactive run, change nothing and record "declined".
5. On "turn off", run `deno run -A "$SKILL_DIR/../../scripts/connectors-off.ts" --write`. It adds
   only `"disableClaudeAiConnectors": true`, keeping every other key, and records "off in this
   project". Tell the user to undo it by deleting the key.

Removing the plugin leaves the key in place: the file belongs to the user.

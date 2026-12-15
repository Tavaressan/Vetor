# Install step 2.g: detect other harnesses and offer delegation

Handing mechanical tasks to another installed AI CLI saves tokens in the main harness. This step
only detects and offers; nothing is saved without consent.

```bash
deno run -A "$SKILL_DIR/../../scripts/detect-delegation.ts" [--headless]
```

Detection is passive: it looks for `agy`, `opencode`, `codex`, `copilot`, `cursor-agent`, `qwen` and
`kiro-cli` on the PATH and never runs them. The JSON carries `available`, `preferred` (from
`delegation.preferredRuntime`) and `selection`.

1. If `available` is empty, or `preferred` is already set, record the state and move on without
   asking.
2. In a `--headless` session, only report the detected runtimes in the summary. Without anyone to
   answer, delegation is never assumed.
3. Otherwise ask **one** question via `AskUserQuestion`. List the detected runtimes and explain the
   scope: the runtime drafts text, logs and conflict resolutions; Vetor validates; merge, tests and
   commit stay with the agent. Whole groups go to a runtime only under the contract of
   `issue-coordinator-dispatch.md` ("Dispatch para runtime externo"). The options are one detected
   runtime each, or "do not delegate". In a harness without structured questions, ask in chat.
4. For a chosen runtime, run `detect-delegation.ts --save <runtime>`, which only writes
   `delegation.preferredRuntime`. On "do not delegate", write nothing: the skills stay inline.

Record "saved: <runtime>", "already set", "declined", "none detected" or "headless" (reported
only).

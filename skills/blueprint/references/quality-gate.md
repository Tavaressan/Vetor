# Blueprint Quality Gate

Read this at the end of step 4, right after the document is written (or presented, when the
Knowledge Provider is disabled). The gate reports; it never blocks the write.

```bash
deno run -A "$SKILL_DIR/../../scripts/blueprint-gate.ts" --file <temp-file>
```

It prints `Blueprint Quality: <score>/100 (<gate>)`, one line per gap and the open-item verdict.
Thresholds come from `specValidate.thresholds` in `.claude/vetor/config.json`, as in
`spec --validate`.

## Criteria (20 points each)

1. End point: at least one concrete scenario.
2. A non-empty "Out of scope and budget" section.
3. A skeleton slice.
4. At least two parts with a declared boundary in the Parts table.
5. Every contract names both parts, each one present in the Parts table (a missing contract
   section is a gap too).

A section holding only `⚠️ ABERTO` counts as missing. A "Deferred to <place>: ..." entry counts as
decided, matching the status rule of step 4.

## What to do with the result

- Show the score and the gaps in two or three lines. Offer a targeted edit per gap (`update-doc`),
  never a full rewrite, and never close, rename or rewrite an existing issue.
- Gaps are asked about the same way as open items in step 4.1: one question per gap, with options.
- `Open items` above 0 means the status stays `draft`. The gate and rule 3 of step 4 must agree: if
  you are about to run `update-doc ... --status approved`, run the gate first and require
  `Open items: none`.
- Gaps do not stop a `draft` from being saved.

# Blueprint: cached project summary and delegated divergence

Spec: `docs/specs/system-blueprint.md`, RF-11 and RF-03. Read this file at step 1 (summary) and at
steps 3 and 4 (delegation). `SKILL_DIR` is the blueprint skill directory.

## 1. Project summary (RF-11)

The summary is a conceptual digest of README, `docs/`, ADRs and `module-test-map.md`, kept at
`.claude/vetor/cache/project-summary.md` (about 3,000 tokens at most) with the SHA of the commit it
was generated at.

1. Check it:
   `deno run -A "$SKILL_DIR/../../scripts/project-summary.ts" check`
   prints `{"fresh":bool,"reason":"fresh|missing|no-sha|stale","changedPaths":[...]}`. It is stale
   only when README, `docs/`, ADRs or `module-test-map.md` changed since the stored SHA.
2. `fresh`: read the summary instead of the project documents. Do not reread them.
3. Otherwise regenerate. Either:
   - delegate it (`../../shared/references/delegate-tasks.md` §4.8) after the consent in section 2;
     or
   - hand the documents to a cheaper-model subagent and ask for a conceptual summary: purpose,
     modules and their boundaries, design patterns, constraints, ADR decisions. No code, no file
     listings, at most ~3,000 tokens.
4. Save it, stamping the current SHA:
   `deno run -A "$SKILL_DIR/../../scripts/project-summary.ts" write < <temp-file>`.
   A size warning means shorten it and write again.

## 2. Delegated divergence and critique (RF-03)

Two steps may run on another runtime: the alternative architectures (step 3) and the adversarial
critique of the draft (step 4, before writing). Follow `../../shared/references/delegate-to-runtime.md`
(§2 selection, §2.1 consent, §3 failure) and add these rules:

1. **Consent each time.** Ask before every delegated call, naming what is sent and to which
   runtime. No answer means inline. The consent never carries over to the next call.
2. **Read the runtime table, do not keep a list.** Run
   `deno run -A "$SKILL_DIR/../../scripts/project-summary.ts" runtimes`: it reads the table of
   `delegate-to-runtime.md` and prints only the runtimes whose stdin is marked `confirmado`. Detect
   them on PATH as that file's §1 says. No stdin-confirmed runtime available: run inline.
3. **What is sent.** The one-sentence brief, the decisions so far and the project summary, piped on
   stdin. Never the session history, the seed's comments or the `--from` material verbatim.
4. **Alternatives request.** Ask for 2 or 3 alternative architectures: the parts, the trade-offs and
   what would make each the wrong choice.
5. **Critique request.** Send the draft and ask for an adversarial review: risks, gaps and a better
   alternative if one exists. State explicitly that it is not a rewrite, and discard any rewritten
   text in the answer.
6. **Presenting.** Show the answer separately from your own and summarize it. The user decides what
   to take in.
7. **Failure.** Any failure (exit not 0, empty or corrupt output, permission denial) runs the step
   inline at once, with no retry and no change of runtime. Say in the conversation that it ran
   inline.

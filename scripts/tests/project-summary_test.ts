import { assertEquals } from "@std/assert";
import {
  checkSummary,
  isSummaryRelevantPath,
  parseStdinConfirmedRuntimes,
  parseSummaryHeader,
  stampSummary,
} from "../lib/project-summary.ts";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

Deno.test("stampSummary writes the SHA header that parseSummaryHeader reads back", () => {
  const text = stampSummary("# Summary\nbody\n", SHA_A, "2026-12-14T10:00:00Z");
  assertEquals(parseSummaryHeader(text), { sha: SHA_A, generated: "2026-12-14T10:00:00Z" });
});

Deno.test("a summary without a header is missing its SHA", () => {
  assertEquals(parseSummaryHeader("# Summary\n"), null);
  assertEquals(checkSummary({ summaryText: "# Summary\n", headSha: SHA_A, changedPaths: [] }), {
    fresh: false,
    reason: "no-sha",
    changedPaths: [],
  });
});

Deno.test("no summary file means regenerate", () => {
  assertEquals(
    checkSummary({ summaryText: null, headSha: SHA_A, changedPaths: [] }).reason,
    "missing",
  );
});

Deno.test("same SHA is fresh without looking at paths", () => {
  const text = stampSummary("x", SHA_A, "t");
  assertEquals(
    checkSummary({ summaryText: text, headSha: SHA_A, changedPaths: ["docs/a.md"] }).fresh,
    true,
  );
});

Deno.test("different SHA with no relevant changed path stays fresh", () => {
  const text = stampSummary("x", SHA_A, "t");
  const r = checkSummary({
    summaryText: text,
    headSha: SHA_B,
    changedPaths: ["src/a.ts", "scripts/x.ts"],
  });
  assertEquals(r, { fresh: true, reason: "fresh", changedPaths: [] });
});

Deno.test("different SHA with a relevant changed path is stale and lists the paths", () => {
  const text = stampSummary("x", SHA_A, "t");
  const r = checkSummary({
    summaryText: text,
    headSha: SHA_B,
    changedPaths: ["src/a.ts", "README.md", "docs/adr/001.md"],
  });
  assertEquals(r, {
    fresh: false,
    reason: "stale",
    changedPaths: ["README.md", "docs/adr/001.md"],
  });
});

Deno.test("relevant paths: README, docs/, ADRs and module-test-map.md only", () => {
  for (
    const p of [
      "README.md",
      "readme.pt.md",
      "docs/specs/a.md",
      "docs/adr/1.md",
      "adr/2.md",
      "module-test-map.md",
      ".claude/vetor/module-test-map.md",
    ]
  ) {
    assertEquals(isSummaryRelevantPath(p), true, p);
  }
  for (const p of ["src/docs.ts", "scripts/readme-lint.ts", "skills/x/SKILL.md", "package.json"]) {
    assertEquals(isSummaryRelevantPath(p), false, p);
  }
});

Deno.test("module-test-map newer than the summary makes it stale even when git cannot see it", () => {
  const text = stampSummary("x", SHA_A, "2026-12-14T10:00:00Z");
  const r = checkSummary({
    summaryText: text,
    headSha: SHA_A,
    changedPaths: [],
    moduleTestMapMtime: "2026-12-14T11:00:00Z",
  });
  assertEquals(r.fresh, false);
  assertEquals(r.changedPaths, ["module-test-map.md"]);
});

Deno.test("runtime table is read from delegate-to-runtime.md, only stdin-confirmed rows", async () => {
  const doc = await Deno.readTextFile(
    new URL("../../skills/shared/references/delegate-to-runtime.md", import.meta.url),
  );
  const rows = parseStdinConfirmedRuntimes(doc);
  assertEquals(rows.map((r) => r.binary).sort(), ["codex", "opencode"]);
});

Deno.test("parseStdinConfirmedRuntimes ignores unconfirmed rows", () => {
  const doc = [
    "| Runtime | Binary | Stdin |",
    "|---|---|---|",
    "| Foo | `foo` | não no modo padrão |",
    "| Bar | `bar` | confirmado |",
  ].join("\n");
  assertEquals(parseStdinConfirmedRuntimes(doc), [{ name: "Bar", binary: "bar" }]);
});

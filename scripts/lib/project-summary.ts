// Cached project summary for /vetor:blueprint (#725, RF-11). The summary lives at
// .claude/vetor/cache/project-summary.md and carries the commit SHA it was generated at; it is
// regenerated only when README, docs/, ADRs or module-test-map.md changed since that SHA.
// Also reads the runtime table of delegate-to-runtime.md so the skill never keeps its own list.

export interface SummaryHeader {
  sha: string;
  generated: string;
}

export interface SummaryCheck {
  fresh: boolean;
  reason: "fresh" | "missing" | "no-sha" | "stale";
  changedPaths: string[];
}

const HEADER_RE = /^<!-- vetor-summary sha=([0-9a-f]{7,40}) generated=(\S+) -->\r?\n/;

/** Approximate size cap (~3,000 tokens at ~4 chars per token). */
export const SUMMARY_MAX_CHARS = 12000;

/** Prepends the SHA header, replacing a previous one. */
export function stampSummary(body: string, sha: string, generated: string): string {
  return `<!-- vetor-summary sha=${sha} generated=${generated} -->\n${body.replace(HEADER_RE, "")}`;
}

export function parseSummaryHeader(text: string): SummaryHeader | null {
  const m = text.match(HEADER_RE);
  return m ? { sha: m[1], generated: m[2] } : null;
}

/** README, anything under docs/ or an adr/ directory, and module-test-map.md. */
export function isSummaryRelevantPath(path: string): boolean {
  const p = path.replace(/\\/g, "/");
  return /^readme[^/]*$/i.test(p) ||
    p.startsWith("docs/") ||
    p.startsWith("adr/") ||
    p.split("/").pop() === "module-test-map.md";
}

export function checkSummary(params: {
  summaryText: string | null;
  headSha: string;
  /** Paths changed between the summary SHA and HEAD (git diff --name-only). */
  changedPaths: string[];
  /** ISO mtime of module-test-map.md, which git may not track. */
  moduleTestMapMtime?: string;
}): SummaryCheck {
  if (params.summaryText === null) return { fresh: false, reason: "missing", changedPaths: [] };
  const header = parseSummaryHeader(params.summaryText);
  if (!header) return { fresh: false, reason: "no-sha", changedPaths: [] };

  const relevant = header.sha === params.headSha
    ? []
    : params.changedPaths.filter(isSummaryRelevantPath);
  if (
    params.moduleTestMapMtime &&
    Date.parse(params.moduleTestMapMtime) > Date.parse(header.generated) &&
    !relevant.some((p) => p.endsWith("module-test-map.md"))
  ) {
    relevant.push("module-test-map.md");
  }
  return relevant.length === 0
    ? { fresh: true, reason: "fresh", changedPaths: [] }
    : { fresh: false, reason: "stale", changedPaths: relevant };
}

/** Rows of the runtime table in delegate-to-runtime.md whose stdin cell starts with "confirmado". */
export function parseStdinConfirmedRuntimes(doc: string): { name: string; binary: string }[] {
  const out: { name: string; binary: string }[] = [];
  for (const line of doc.split(/\r?\n/)) {
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length < 3) continue;
    const binary = cells[1].match(/^`([^`]+)`$/)?.[1];
    if (binary && /^confirmado/i.test(cells[2])) out.push({ name: cells[0], binary });
  }
  return out;
}

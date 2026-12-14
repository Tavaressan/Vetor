// Per-worker metrics for the cycle-length / overhead spike (#695).
//
// Pure functions: no I/O, no harness dependency. A record is built from the worker's final status
// file text plus, when the harness exposes one, the transcript of the worker (JSONL). Records hold
// numbers and identifiers only — never prompt, issue body or tool output text.

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
}

export interface TranscriptSummary {
  /** Distinct assistant messages (one model turn each). */
  turns: number;
  toolCalls: number;
  /** Tool calls that look like Vetor ceremony rather than task work (heuristic, see below). */
  ceremonyToolCalls: number;
  tokens: TokenUsage;
  model: string | null;
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
}

export interface WorkerRecord {
  schema: 1;
  recordedAt: string;
  harness: string;
  agentId: string | null;
  agentType: string | null;
  /** Context profile of a `vetor session` launch (#722); null for workers and old records. */
  profile?: string | null;
  branch: string;
  issue: number | null;
  status: string;
  iteration: number | null;
  iterationBudget: number | null;
  /** False when no transcript was available: turn and token fields are then null. */
  hasTranscript: boolean;
  turns: number | null;
  toolCalls: number | null;
  ceremonyToolCalls: number | null;
  tokens: TokenUsage | null;
  model: string | null;
  durationMs: number | null;
}

interface ContentBlock {
  type?: string;
  name?: string;
  input?: Record<string, unknown>;
}

interface TranscriptRow {
  type?: string;
  timestamp?: string;
  message?: {
    id?: string;
    model?: string;
    content?: unknown;
    usage?: Record<string, unknown>;
  };
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * Heuristic: a tool call is "ceremony" when it only serves Vetor's own bookkeeping — writing the
 * status file, running verify-status, reading skill/reference files, or using the memory MCP.
 * It is an estimate to size the overhead, not a classification the workflow depends on.
 */
export function isCeremonyToolCall(name: string, input: Record<string, unknown>): boolean {
  if (name.startsWith("mcp__ai-memory__")) return true;
  const text = JSON.stringify(input);
  if (/vetor\/status\/|vetor-status\.md|verify-status/.test(text)) return true;
  if (name === "Read" && /\/(skills|references)\/[^"]*\.md/.test(text)) return true;
  return false;
}

/** Summarizes a Claude Code-style JSONL transcript. Unknown or malformed rows are skipped. */
export function summarizeTranscript(jsonl: string): TranscriptSummary {
  // The same assistant message can appear in several rows while it streams; the last row of an id
  // carries its final usage, so keep one entry per id.
  const byId = new Map<string, TranscriptRow>();
  let anonymous = 0;
  let first: string | null = null;
  let last: string | null = null;

  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let row: TranscriptRow;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row.timestamp) {
      first ??= row.timestamp;
      last = row.timestamp;
    }
    if (row.type !== "assistant" || !row.message) continue;
    byId.set(row.message.id ?? `anonymous-${anonymous++}`, row);
  }

  const tokens: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 };
  let toolCalls = 0;
  let ceremony = 0;
  let model: string | null = null;

  for (const row of byId.values()) {
    const usage = row.message?.usage ?? {};
    tokens.input += num(usage.input_tokens);
    tokens.output += num(usage.output_tokens);
    tokens.cacheRead += num(usage.cache_read_input_tokens);
    tokens.cacheCreation += num(usage.cache_creation_input_tokens);
    model ??= row.message?.model ?? null;
    const content = row.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content as ContentBlock[]) {
      if (block.type !== "tool_use") continue;
      toolCalls++;
      if (isCeremonyToolCall(block.name ?? "", block.input ?? {})) ceremony++;
    }
  }

  const startMs = first ? Date.parse(first) : NaN;
  const endMs = last ? Date.parse(last) : NaN;
  return {
    turns: byId.size,
    toolCalls,
    ceremonyToolCalls: ceremony,
    tokens,
    model,
    startedAt: first,
    endedAt: last,
    durationMs: Number.isNaN(startMs) || Number.isNaN(endMs) ? null : endMs - startMs,
  };
}

export interface StatusFields {
  status: string;
  iteration: number | null;
  iterationBudget: number | null;
  issue: number | null;
}

/** Reads `Status:` and `Iteration: N/M (Issue #K)` from a status file's text. */
export function parseStatusFields(text: string): StatusFields {
  const status = text.match(/^Status: *(.+)$/m)?.[1]?.trim() ?? "";
  const it = text.match(/^Iteration: *(\d+) *\/ *(\d+)(?: *\(Issue #(\d+)[^)]*\))?/m);
  return {
    status,
    iteration: it ? Number(it[1]) : null,
    iterationBudget: it ? Number(it[2]) : null,
    issue: it?.[3] ? Number(it[3]) : null,
  };
}

export interface BuildRecordInput {
  harness: string;
  branch: string;
  statusText: string;
  agentId?: string | null;
  agentType?: string | null;
  profile?: string | null;
  transcript?: TranscriptSummary | null;
  now?: Date;
}

export function buildRecord(input: BuildRecordInput): WorkerRecord {
  const fields = parseStatusFields(input.statusText);
  const t = input.transcript ?? null;
  return {
    schema: 1,
    recordedAt: (input.now ?? new Date()).toISOString(),
    harness: input.harness,
    agentId: input.agentId ?? null,
    agentType: input.agentType ?? null,
    profile: input.profile ?? null,
    branch: input.branch,
    issue: fields.issue,
    status: fields.status,
    iteration: fields.iteration,
    iterationBudget: fields.iterationBudget,
    hasTranscript: t !== null,
    turns: t?.turns ?? null,
    toolCalls: t?.toolCalls ?? null,
    ceremonyToolCalls: t?.ceremonyToolCalls ?? null,
    tokens: t?.tokens ?? null,
    model: t?.model ?? null,
    durationMs: t?.durationMs ?? null,
  };
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export interface GroupSummary {
  key: string;
  n: number;
  withTranscript: number;
  medianTurns: number | null;
  medianToolCalls: number | null;
  /** Median share of tool calls that are ceremony, 0..1. */
  medianCeremonyShare: number | null;
  medianOutputTokens: number | null;
  medianDurationMs: number | null;
  statuses: Record<string, number>;
}

/** Groups records by `keyOf` and summarizes each group. Medians ignore records without data. */
export function summarize(
  records: WorkerRecord[],
  keyOf: (r: WorkerRecord) => string,
): GroupSummary[] {
  const groups = new Map<string, WorkerRecord[]>();
  for (const r of records) {
    const key = keyOf(r);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const defined = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
  return [...groups.entries()].map(([key, rs]) => {
    const statuses: Record<string, number> = {};
    for (const r of rs) statuses[r.status || "(none)"] = (statuses[r.status || "(none)"] ?? 0) + 1;
    const shares = rs
      .filter((r) => r.toolCalls && r.ceremonyToolCalls !== null)
      .map((r) => (r.ceremonyToolCalls as number) / (r.toolCalls as number));
    return {
      key,
      n: rs.length,
      withTranscript: rs.filter((r) => r.hasTranscript).length,
      medianTurns: median(defined(rs.map((r) => r.turns))),
      medianToolCalls: median(defined(rs.map((r) => r.toolCalls))),
      medianCeremonyShare: median(shares),
      medianOutputTokens: median(defined(rs.map((r) => r.tokens?.output ?? null))),
      medianDurationMs: median(defined(rs.map((r) => r.durationMs))),
      statuses,
    };
  }).sort((a, b) => a.key.localeCompare(b.key));
}

export function parseRecords(jsonl: string): WorkerRecord[] {
  const out: WorkerRecord[] = [];
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r?.schema === 1) out.push(r);
    } catch { /* skip a torn line */ }
  }
  return out;
}

const fmt = (v: number | null, digits = 0) => v === null ? "-" : v.toFixed(digits);

/** Markdown table for `report`. Always prints n so small groups are not over-read. */
export function formatReport(groups: GroupSummary[], groupLabel: string): string {
  if (groups.length === 0) return "No worker records yet.\n";
  const rows = groups.map((g) =>
    `| ${g.key} | ${g.n} | ${g.withTranscript} | ${fmt(g.medianTurns, 1)} | ${
      fmt(g.medianToolCalls, 1)
    } | ${
      g.medianCeremonyShare === null ? "-" : (g.medianCeremonyShare * 100).toFixed(0) + "%"
    } | ${fmt(g.medianOutputTokens)} | ${
      g.medianDurationMs === null ? "-" : (g.medianDurationMs / 60000).toFixed(1)
    } | ${Object.entries(g.statuses).map(([s, c]) => `${s}:${c}`).join(" ")} |`
  );
  return [
    `| ${groupLabel} | n | with transcript | median turns | median tool calls | median ceremony share | median output tokens | median minutes | statuses |`,
    "|---|---:|---:|---:|---:|---:|---:|---:|---|",
    ...rows,
    "",
  ].join("\n");
}

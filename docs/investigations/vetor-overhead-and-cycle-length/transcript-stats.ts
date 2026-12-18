// Transcript statistics for the #695 spike. Reads Claude Code subagent transcripts and prints
// numbers only (no prompt, tool input or output text), so the result can be published.
//
//   deno run --allow-read docs/investigations/vetor-overhead-and-cycle-length/transcript-stats.ts \
//     <claude-projects-dir-of-this-repo> [agentType=vetor:issue-worker]
//
// The directory is the one Claude Code keeps per project (its subagents live in
// `<session>/subagents/agent-*.jsonl` with a sibling `.meta.json`). Only finished subagents count.
// Tool calls are counted by unique `tool_use` id across all rows of a message: Claude Code writes
// one row per content block, so keeping only the last row of a message id undercounts parallel
// calls (the bug noted in the report for `scripts/lib/worker-metrics.ts`).

const CEREMONY = new Set(["status", "verify", "refread", "skill", "memory"]);

interface ToolUse {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

// Same buckets as the report. A heuristic over the tool name and input, never published itself.
export function category(name: string, input: Record<string, unknown>): string {
  const text = JSON.stringify(input);
  if (name.startsWith("mcp__ai-memory")) return "memory";
  if (name === "Skill") return "skill";
  if (/vetor\/status\/|vetor-status\.md/.test(text)) return "status";
  if (text.includes("verify-status")) return "verify";
  if (name === "Read" && /plugins\/cache\/|CLAUDE_PLUGIN_ROOT/.test(text)) return "refread";
  if (["Read", "Grep", "Glob"].includes(name)) return "task_read";
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(name)) return "task_edit";
  if (name !== "Bash") return "other";
  const cmd = String(input.command ?? "");
  if (
    /plugins\/cache\/|CLAUDE_PLUGIN_ROOT/.test(cmd) && /\b(cat|sed|head|grep|ls|wc)\b/.test(cmd)
  ) {
    return "refread";
  }
  if (cmd.includes("git commit")) return "commit";
  if (/deno task test|deno test|npm (run )?test|vitest|pytest|cargo test/.test(cmd)) return "test";
  if (
    /deno task (lint|budget|check|fmt)|deno (lint|fmt|check)|debug-scan|judge-scan|diff --check/
      .test(cmd)
  ) {
    return "gates";
  }
  if (/\bgit\b|\bgh\b/.test(cmd)) return "git";
  const bare = cmd.trim().replace(/^cd [^&;]*(&&|;)\s*/, "");
  if (/^(sed|grep|cat|ls|wc|head|tail|rg|find)\b/.test(bare)) return "task_read";
  return "other_bash";
}

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

function processed(u: Usage): number {
  return (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) +
    (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
}

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);

// Read metrics (#812). A re-read is a Read of a file already read and not touched by
// Edit/Write/MultiEdit since (a change through Bash is invisible, so it is an upper bound).
export function readMetrics(jsonl: string) {
  const reads = new Map<string, { path: string; ranged: boolean; reread: boolean }>();
  const seen = new Set<string>();
  const clean = new Set<string>();
  const m = {
    readResultTokens: 0,
    fullReads: 0,
    rangedReads: 0,
    unchangedRereads: 0,
    unchangedRereadTokens: 0,
    savedOutputReads: 0,
  };
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const content = Array.isArray(row.message?.content) ? row.message.content : [];
    for (const b of content) {
      if (b?.type === "tool_use" && !seen.has(b.id)) {
        seen.add(b.id);
        const path = String(b.input?.file_path ?? "");
        if (EDIT_TOOLS.has(b.name)) clean.delete(path);
        if (b.name !== "Read") continue;
        const ranged = b.input?.offset !== undefined || b.input?.limit !== undefined;
        const reread = clean.has(path);
        clean.add(path);
        reads.set(b.id, { path, ranged, reread });
        if (ranged) m.rangedReads++;
        else m.fullReads++;
        if (reread) m.unchangedRereads++;
        if (path.includes("/tool-results/")) m.savedOutputReads++;
      } else if (b?.type === "tool_result" && reads.has(b.tool_use_id)) {
        const r = reads.get(b.tool_use_id)!;
        reads.delete(b.tool_use_id);
        const text = typeof b.content === "string"
          ? b.content
          : (Array.isArray(b.content)
            ? b.content.map((c: { text?: string }) => c.text ?? "").join("")
            : "");
        const tokens = Math.round(text.length / 4);
        m.readResultTokens += tokens;
        if (r.reread) m.unchangedRereadTokens += tokens;
      }
    }
  }
  return m;
}

function summarize(jsonl: string) {
  const usage = new Map<string, Usage>();
  const blocksByMessage = new Map<string, Map<string, ToolUse>>();
  const times: number[] = [];
  let model: string | null = null;
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row.timestamp) times.push(Date.parse(row.timestamp));
    if (row.type !== "assistant" || !row.message) continue;
    const id = row.message.id ?? `anon-${usage.size}`;
    model ??= row.message.model ?? null;
    usage.set(id, row.message.usage ?? {});
    const blocks = blocksByMessage.get(id) ?? new Map<string, ToolUse>();
    for (const b of Array.isArray(row.message.content) ? row.message.content : []) {
      if (b?.type === "tool_use") {
        blocks.set(b.id, { id: b.id, name: b.name, input: b.input ?? {} });
      }
    }
    blocksByMessage.set(id, blocks);
  }
  const ids = [...usage.keys()];
  const categories: Record<string, number> = {};
  let ceremonyOnlyTurns = 0;
  let ceremonyOnlyTokens = 0;
  let totalTokens = 0;
  for (const id of ids) {
    const cats = [...(blocksByMessage.get(id)?.values() ?? [])].map((b) =>
      category(b.name, b.input)
    );
    for (const c of cats) categories[c] = (categories[c] ?? 0) + 1;
    const t = processed(usage.get(id) ?? {});
    totalTokens += t;
    if (cats.length > 0 && cats.every((c) => CEREMONY.has(c))) {
      ceremonyOnlyTurns++;
      ceremonyOnlyTokens += t;
    }
  }
  const first = usage.get(ids[0]) ?? {};
  times.sort((a, b) => a - b);
  // Active time: gaps over 10 min (an idle worker waiting for a resume) count as 10 min.
  let activeMs = 0;
  for (let i = 1; i < times.length; i++) activeMs += Math.min(times[i] - times[i - 1], 600_000);
  const sum = (k: keyof Usage) => ids.reduce((s, id) => s + (usage.get(id)?.[k] ?? 0), 0);
  return {
    model,
    turns: ids.length,
    toolCalls: Object.values(categories).reduce((a, b) => a + b, 0),
    categories,
    ceremonyOnlyTurns,
    ceremonyOnlyTokenShare: totalTokens ? ceremonyOnlyTokens / totalTokens : 0,
    firstTurnContext: processed({ ...first, output_tokens: 0 }),
    outputTokens: sum("output_tokens"),
    cacheReadTokens: sum("cache_read_input_tokens"),
    activeMinutes: activeMs / 60_000,
    ...readMetrics(jsonl),
  };
}

if (import.meta.main) {
  const [dir, agentType = "vetor:issue-worker"] = Deno.args;
  if (!dir) {
    console.error("usage: transcript-stats.ts <claude-projects-dir> [agentType]");
    Deno.exit(2);
  }
  const rows = [];
  for (const session of Deno.readDirSync(dir)) {
    if (!session.isDirectory) continue;
    const sub = `${dir}/${session.name}/subagents`;
    let entries: Deno.DirEntry[] = [];
    try {
      entries = [...Deno.readDirSync(sub)];
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.name.endsWith(".meta.json")) continue;
      const meta = JSON.parse(Deno.readTextFileSync(`${sub}/${e.name}`));
      if (meta.agentType !== agentType || meta.finished !== true) continue;
      const transcript = Deno.readTextFileSync(`${sub}/${e.name.replace(".meta.json", ".jsonl")}`);
      const issue = String(meta.description ?? "").match(/#(\d+)/)?.[1];
      // Replay arm of the Part A protocol ("Replay #N (<arm>)"); null for regular workers.
      const arm = String(meta.description ?? "").match(/\((current|current-opus|long)\)/)?.[1];
      const s = summarize(transcript);
      rows.push({
        issue: issue ? Number(issue) : null,
        arm: arm ?? null,
        requestedModel: meta.model ?? null,
        ...s,
      });
    }
  }
  console.log(JSON.stringify(rows, null, 1));
}

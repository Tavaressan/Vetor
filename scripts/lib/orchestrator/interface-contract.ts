/**
 * Interface contract (RF-02, RF-03, RF-04 and RNF-01 of docs/specs/module-interface-contract.md,
 * issue #729): parses the Spec's `## Interface Contract` table, decides which dependency edges
 * may run in parallel by contract, plans the `O_0` contract PR wave and derives the contract
 * entries a worker receives in its ContextPacket. Everything here is gated by the
 * `interfaceContracts` config key; with the key off, `planContractWave` relaxes nothing.
 */

import { parseSpec } from "../spec-parser.ts";

export interface ContractEntry {
  symbol: string;
  signature: string;
  module: string;
  producer: number;
  consumers: number[];
}

export type ContractRole = "producer" | "consumer";

export interface ContextPacketContract {
  role: ContractRole;
  entries: ContractEntry[];
  /** What the worker must and must not do with these entries. */
  instruction: string;
}

const PRODUCER_INSTRUCTION =
  "Implement these entries and replace the VETOR-PLACEHOLDER stubs. Do not change any signature: " +
  "if you need to, write BLOCKED_WAITING instead (a contract change is a human decision).";
const CONSUMER_INSTRUCTION =
  "Use these entries and test against the interface, without depending on the implementation. " +
  "Do not change any signature: if you need to, write BLOCKED_WAITING instead.";

function issueNumbers(cell: string): number[] {
  return [...cell.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
}

/** Entries of the `## Interface Contract` table; malformed rows (no symbol, signature or producer) are skipped. */
export function parseContractEntries(specMarkdown: string): ContractEntry[] {
  const body = parseSpec(specMarkdown).sections.get("Interface Contract") ?? "";
  const entries: ContractEntry[] = [];
  for (const line of body.split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    const cells = line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) =>
      c.trim().replace(/\\\|/g, "|")
    );
    if (cells.every((c) => /^:?-*:?$/.test(c)) || /^symbol$/i.test(cells[0])) continue;
    const [symbol = "", signature = "", module = "", producerCell = "", consumersCell = ""] = cells;
    const producer = issueNumbers(producerCell)[0];
    if (!symbol || /^(?:-|—|–|\.\.\.)?$/.test(signature) || producer === undefined) continue;
    entries.push({ symbol, signature, module, producer, consumers: issueNumbers(consumersCell) });
  }
  return entries;
}

/** `status` from the Spec front matter, or undefined. */
export function specStatus(specMarkdown: string): string | undefined {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(specMarkdown)?.[1];
  return front?.match(/^status:\s*(\S+)\s*$/m)?.[1];
}

export interface ContractSpec {
  slug: string;
  markdown: string;
}

export interface ContractEdge {
  /** Producer issue (A in `A → B`). */
  from: number;
  /** Consumer issue (B). */
  to: number;
  /** Edge comes from a native GitHub `blocked_by` (fact), not a textual heuristic. */
  native: boolean;
  /** Spec both issues reference; absent when none was found. */
  spec?: ContractSpec;
  /** Contract symbols B depends on. */
  symbols: string[];
}

export interface ContractPlanInput {
  /** The `interfaceContracts` config key. */
  enabled: boolean;
  headless: boolean;
  edges: ContractEdge[];
  /** Spec slugs whose contract PR is already merged into the default branch. */
  mergedSpecs?: string[];
  /** Spec slugs whose contract PR failed CI (the edge falls back to serial). */
  failedSpecs?: string[];
}

export interface EdgeDecision {
  from: number;
  to: number;
  /** True when the edge no longer serializes producer and consumer. */
  parallel: boolean;
  specSlug?: string;
  /** Wave rationale line, e.g. `#20 → #21 by contract (spec:slug)`. */
  note: string;
}

export interface ContractWave {
  specSlug: string;
  /** Contract symbols the dedicated contract-only worker adds. */
  entries: ContractEntry[];
  /** Modules the contract PR may touch; a diff outside them is rejected. */
  modules: string[];
  /** Interactive sessions confirm this merge with the user even with `merges autorizados`. */
  confirmMerge: boolean;
}

export interface ContractPlan {
  decisions: EdgeDecision[];
  /** `O_0`: one contract PR per eligible, not yet merged contract. Empty with the key off. */
  o0: ContractWave[];
}

function eligibility(
  edge: ContractEdge,
  input: ContractPlanInput,
): { ok: true; entries: ContractEntry[] } | { ok: false; reason: string } {
  const { spec } = edge;
  if (!spec) return { ok: false, reason: "no Spec" };
  if (specStatus(spec.markdown) !== "approved") return { ok: false, reason: "Spec not approved" };
  const entries = parseContractEntries(spec.markdown);
  if (edge.symbols.length === 0) return { ok: false, reason: "no contract symbols" };
  const used: ContractEntry[] = [];
  for (const symbol of edge.symbols) {
    const entry = entries.find((e) => e.symbol === symbol && e.producer === edge.from);
    if (!entry) return { ok: false, reason: `${symbol} not in the contract with #${edge.from}` };
    used.push(entry);
  }
  if (input.failedSpecs?.includes(spec.slug)) return { ok: false, reason: "contract PR failed CI" };
  if (input.headless && !input.mergedSpecs?.includes(spec.slug)) {
    return { ok: false, reason: "contract PR not merged (--headless)" };
  }
  return { ok: true, entries };
}

/** Decides each edge and builds the `O_0` wave. With the key off nothing is relaxed (#717 behavior). */
export function planContractWave(input: ContractPlanInput): ContractPlan {
  const decisions: EdgeDecision[] = [];
  const waves = new Map<string, ContractWave>();
  for (const edge of input.edges) {
    const base = { from: edge.from, to: edge.to, specSlug: edge.spec?.slug };
    if (!input.enabled) {
      decisions.push({ ...base, parallel: false, note: `#${edge.from} → #${edge.to} serial` });
      continue;
    }
    const result = eligibility(edge, input);
    if (!result.ok) {
      decisions.push({
        ...base,
        parallel: false,
        note: `#${edge.from} → #${edge.to} serial (${result.reason})`,
      });
      continue;
    }
    const slug = edge.spec!.slug;
    decisions.push({
      ...base,
      parallel: true,
      note: `#${edge.from} → #${edge.to} by contract (spec:${slug})`,
    });
    if (input.mergedSpecs?.includes(slug)) continue;
    const wave = waves.get(slug) ??
      { specSlug: slug, entries: [], modules: [], confirmMerge: !input.headless };
    for (const entry of result.entries) {
      if (!wave.entries.some((e) => e.symbol === entry.symbol)) wave.entries.push(entry);
      if (entry.module && !wave.modules.includes(entry.module)) wave.modules.push(entry.module);
    }
    waves.set(slug, wave);
  }
  return { decisions, o0: [...waves.values()] };
}

/** RF-03: the contract PR diff is rejected if it touches files outside the declared modules. */
export function contractDiffViolations(files: string[], modules: string[]): string[] {
  const roots = modules.map((m) => m.replace(/\/?$/, "/"));
  return files.filter((f) => !roots.some((root) => f.startsWith(root)));
}

/** RF-04: the entries a worker receives; undefined when the issue is neither producer nor consumer. */
export function contractForIssue(
  entries: ContractEntry[],
  issueNumber: number,
): ContextPacketContract | undefined {
  const produced = entries.filter((e) => e.producer === issueNumber);
  if (produced.length > 0) {
    return { role: "producer", entries: produced, instruction: PRODUCER_INSTRUCTION };
  }
  const used = entries.filter((e) => e.consumers.includes(issueNumber));
  if (used.length > 0) {
    return { role: "consumer", entries: used, instruction: CONSUMER_INSTRUCTION };
  }
  return undefined;
}

/**
 * Contract check at merge (RF-05) and contract shortcut metrics (RNF-02) of
 * docs/specs/module-interface-contract.md, issue #730. Compares the signatures of the contract
 * symbols on a branch with those in the Spec using the Repo Map extractor. A language the
 * extractor cannot read signatures from (plain JavaScript, shell) is reported as `not_checkable`,
 * never as a pass.
 */

import { extractSymbols } from "../../repo-map.ts";
import type { ContractEntry } from "./interface-contract.ts";

export type FindingKind = "signature_changed" | "symbol_missing" | "stub_left" | "not_checkable";

export interface ContractFinding {
  kind: FindingKind;
  symbol?: string;
  path?: string;
  detail: string;
}

export interface ContractCheckResult {
  /** `fail` > `not_checkable` > `pass`: only a fully checked, clean group passes. */
  status: "pass" | "fail" | "not_checkable";
  findings: ContractFinding[];
}

export interface ContractCheckInput {
  entries: ContractEntry[];
  /** Branch sources by repo-relative path (at least the files under the contract modules). */
  files: Record<string, string>;
  /** When checking the producer's group: no stub may still carry `VETOR-PLACEHOLDER(#N)`. */
  producerIssue?: number;
}

const CHECKABLE_EXT = /\.(?:ts|tsx|mts|cts)$/;

/** Drops `export`/`declare`/`async`/`function`/`const` prefixes, bodies, `;` and extra spaces. */
export function normalizeSignature(signature: string): string {
  return signature
    .replace(/\s*\{\s*(?:\.\.\.)?\s*\}?\s*$/s, "")
    .replace(/;\s*$/, "")
    .replace(
      /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\*?\s+|const\s+)?/,
      "",
    )
    .replace(/\s+/g, " ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/,\s*\)/g, ")")
    .replace(/\s*([:,])\s*/g, "$1 ")
    .trim();
}

function inModule(path: string, module: string): boolean {
  const root = module.replace(/\/?$/, "/");
  return path.startsWith(root);
}

export async function checkContractSignatures(
  input: ContractCheckInput,
): Promise<ContractCheckResult> {
  const findings: ContractFinding[] = [];
  const cache = new Map<string, Awaited<ReturnType<typeof extractSymbols>>>();
  for (const entry of input.entries) {
    if (entry.symbol.includes(".")) {
      findings.push({
        kind: "not_checkable",
        symbol: entry.symbol,
        detail: "member symbols are not top-level exports, the extractor cannot compare them",
      });
      continue;
    }
    const paths = Object.keys(input.files).filter((p) => inModule(p, entry.module));
    const checkable = paths.filter((p) => CHECKABLE_EXT.test(p));
    if (checkable.length === 0) {
      findings.push({
        kind: "not_checkable",
        symbol: entry.symbol,
        detail: `no TypeScript file under ${entry.module}/ (plain JavaScript and shell have no ` +
          "explicit signatures)",
      });
      continue;
    }
    let found = false;
    for (const path of checkable) {
      let extracted = cache.get(path);
      if (!extracted) {
        extracted = await extractSymbols(path, input.files[path]);
        cache.set(path, extracted);
      }
      const symbol = extracted.symbols.find((s) => s.name === entry.symbol && s.exported);
      if (!symbol) continue;
      found = true;
      if (normalizeSignature(symbol.signature) !== normalizeSignature(entry.signature)) {
        findings.push({
          kind: "signature_changed",
          symbol: entry.symbol,
          path,
          detail: `Spec: ${entry.signature} | branch: ${symbol.signature}`,
        });
      }
      break;
    }
    if (!found) {
      findings.push({
        kind: "symbol_missing",
        symbol: entry.symbol,
        detail: `${entry.symbol} is not exported under ${entry.module}/`,
      });
    }
  }
  if (input.producerIssue !== undefined) {
    const marker = `VETOR-PLACEHOLDER(#${input.producerIssue})`;
    for (const [path, source] of Object.entries(input.files)) {
      if (source.includes(marker)) {
        findings.push({ kind: "stub_left", path, detail: `${path} still carries ${marker}` });
      }
    }
  }
  const status = findings.some((f) => f.kind !== "not_checkable")
    ? "fail"
    : findings.length > 0
    ? "not_checkable"
    : "pass";
  return { status, findings };
}

export interface ContractMetricsInput {
  specSlug: string;
  /** Waves the issues of this contract would take if the edges stayed serial. */
  serialWaves: number;
  /** Waves they actually took. */
  actualWaves: number;
  /** Issues that produce or consume this contract. */
  issues: number[];
  /** Workers in BLOCKED_WAITING and their `Blocked on` text. */
  blocked: { issue: number; blockedOn: string }[];
}

export interface ContractMetrics {
  specSlug: string;
  wavesSaved: number;
  blockedOnSignature: number;
}

export function contractMetrics(input: ContractMetricsInput): ContractMetrics {
  return {
    specSlug: input.specSlug,
    wavesSaved: Math.max(0, input.serialWaves - input.actualWaves),
    blockedOnSignature:
      input.blocked.filter((b) =>
        input.issues.includes(b.issue) && /signature|contract/i.test(b.blockedOn)
      ).length,
  };
}

/** Coordinator Report lines, one per contract. */
export function renderContractMetrics(metrics: ContractMetrics[]): string {
  return metrics.map((m) =>
    `- spec:${m.specSlug}: waves saved ${m.wavesSaved}, workers blocked asking for a signature change ${m.blockedOnSignature}`
  ).join("\n");
}

// Blueprint Quality Gate (#728, RF-05 of docs/specs/system-blueprint.md).
//
// Equivalent of `spec --validate` for blueprints: five structural criteria, each worth 20 points,
// scored over the document body written by /vetor:blueprint (skills/blueprint/references/
// template.md). It reuses `Gap`, the thresholds and `gateFor` of the Spec Quality Model
// (spec-quality.ts). The five Spec dimensions (completeness, testability...) do not fit a
// blueprint, so `computeQuality` is not reused. The gate only reports; it never blocks the write.

import {
  DEFAULT_THRESHOLDS,
  type Gap,
  type Gate,
  gateFor,
  type Thresholds,
} from "./spec-quality.ts";

export interface BlueprintQuality {
  /** 0-100: 20 points per criterion, the contract criterion scaled by valid contracts. */
  score: number;
  gate: Gate;
  gaps: Gap[];
  /** `⚠️ ABERTO` lines outside a "Deferred to ..." entry. Above 0, the status must be `draft`. */
  openItems: number;
}

const OPEN = "⚠️ ABERTO";
const CRITERION_POINTS = 20;

const END_POINT = "End point (scenarios)";
const OUT_OF_SCOPE = "Out of scope and budget";
const PARTS = "Parts and boundaries";
const CONTRACTS = "Contracts between parts";
const SKELETON = "Skeleton slice";

/** Sections by `## ` heading. Matching is by prefix, case-insensitive, so a retitled heading such
 * as "End point" still counts. */
function sectionBodies(body: string): Map<string, string> {
  const sections = new Map<string, string>();
  let current: string | null = null;
  let lines: string[] = [];
  let inFence = false;
  const flush = () => {
    if (current !== null) sections.set(current, lines.join("\n"));
  };
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const heading = !inFence ? /^##\s+(.+?)\s*$/.exec(line) : null;
    if (heading) {
      flush();
      current = heading[1].toLowerCase();
      lines = [];
    } else {
      lines.push(line);
    }
  }
  flush();
  return sections;
}

function findSection(sections: Map<string, string>, title: string): string {
  const wanted = title.toLowerCase();
  const short = wanted.split(/\s*[(]|\s+and\s+/)[0];
  const exact = sections.get(wanted);
  if (exact !== undefined) return exact;
  for (const [key, value] of sections) {
    if (key.startsWith(short)) return value;
  }
  return "";
}

function stripFences(text: string): string {
  return text.replace(/^\s*(```|~~~)[^\n]*\n[\s\S]*?^\s*\1\s*$/gm, "");
}

/** Real content: anything beyond blanks, HTML comments and unresolved `⚠️ ABERTO` lines. A
 * "Deferred to ..." entry is content: the user decided where it gets settled. */
function hasContent(text: string): boolean {
  return stripFences(text).split("\n").some((raw) => {
    const line = raw.replace(/<!--.*?-->/g, "").trim();
    if (line === "") return false;
    return !line.includes(OPEN) || /deferred to/i.test(line);
  });
}

function tableRows(text: string): string[][] {
  const rows: string[][] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    const cells = trimmed.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
    rows.push(cells);
  }
  return rows.slice(1); // drop the header row
}

const cleanName = (raw: string) =>
  raw.replace(/^[\s\-*\d.)]+/, "").replace(/[`*_[\]]/g, "").trim().toLowerCase();

/** A "Deferred to <place>: ..." entry, optionally after a list marker or an open marker. */
const isDeferredEntry = (line: string) =>
  new RegExp(`^[\\s\\-*]*(${OPEN}[\\s:-]*)?deferred to\\b`, "i").test(line);

function countOpenItems(body: string): number {
  const visible = stripFences(body).replace(/<!--[\s\S]*?-->/g, "");
  return visible.split("\n").filter((l) => l.includes(OPEN) && !/deferred to/i.test(l)).length;
}

function gap(location: string, problem: string, impact: string, suggestedAction: string): Gap {
  return { location, problem, impact, suggestedAction };
}

export function validateBlueprint(
  body: string,
  thresholds: Thresholds = DEFAULT_THRESHOLDS,
): BlueprintQuality {
  const sections = sectionBodies(body);
  const gaps: Gap[] = [];
  let points = 0;

  if (hasContent(findSection(sections, END_POINT))) {
    points += CRITERION_POINTS;
  } else {
    gaps.push(gap(
      END_POINT,
      "No concrete scenario of the finished system in use.",
      "Without an end point there is nothing to test the parts and the skeleton against.",
      "Write two or three scenarios, each with who does what and what they see.",
    ));
  }

  if (hasContent(findSection(sections, OUT_OF_SCOPE))) {
    points += CRITERION_POINTS;
  } else {
    gaps.push(gap(
      OUT_OF_SCOPE,
      'The "Out of scope" section is empty.',
      "An undeclared scope drifts, and the budget has nothing to hold on to.",
      "List what stays out and the scope budget, or write `Deferred to <place>: ...`.",
    ));
  }

  const partsText = findSection(sections, PARTS);
  const rows = tableRows(stripFences(partsText));
  const parts = rows.filter((r) => r[0] && !r[0].includes(OPEN));
  const withBoundary = parts.filter((r) => {
    const boundary = r[r.length - 1] ?? "";
    return r.length >= 2 && boundary !== "" && !boundary.includes(OPEN);
  });
  if (withBoundary.length >= 2) {
    points += CRITERION_POINTS;
  } else {
    gaps.push(gap(
      PARTS,
      `${withBoundary.length} part(s) with a declared boundary; at least 2 are needed.`,
      "Without boundaries the parts cannot be built or reviewed apart.",
      'Fill the "Boundary (what it never does)" column of the Parts table for at least two parts.',
    ));
  }

  const contractLines = stripFences(findSection(sections, CONTRACTS)).split("\n")
    .filter((l) => isDeferredEntry(l) || (l.includes("->") && !l.includes(OPEN)));
  const partNames = new Set(parts.map((r) => cleanName(r[0])));
  let validContracts = 0;
  for (const line of contractLines) {
    if (isDeferredEntry(line)) {
      validContracts++;
      continue;
    }
    const [leftRaw, rest] = [line.slice(0, line.indexOf("->")), line.slice(line.indexOf("->") + 2)];
    const left = cleanName(leftRaw);
    const right = cleanName(rest.split(":")[0]);
    const named = left !== "" && right !== "";
    const known = partNames.size === 0 || (partNames.has(left) && partNames.has(right));
    if (named && known) {
      validContracts++;
    } else {
      gaps.push(gap(
        CONTRACTS,
        `Contract "${line.trim().replace(/^[-*]\s*/, "").slice(0, 80)}" does not name both parts ` +
          "from the Parts table.",
        "A contract that names one side hides who owns the change when it breaks.",
        "Write it as `A -> B: <what crosses, in which form>` using Part names from the table.",
      ));
    }
  }
  if (contractLines.length === 0) {
    gaps.push(gap(
      CONTRACTS,
      "No contract between parts.",
      "Parts without a stated contract cannot be integrated by the skeleton slice.",
      "Add one line per contract: `A -> B: <what crosses, in which form>`.",
    ));
  } else {
    points += Math.round(CRITERION_POINTS * validContracts / contractLines.length);
  }

  if (hasContent(findSection(sections, SKELETON))) {
    points += CRITERION_POINTS;
  } else {
    gaps.push(gap(
      SKELETON,
      "No skeleton slice.",
      "Nothing proves that the parts connect before each is built in depth.",
      "Describe the thinnest end-to-end slice, to be built first.",
    ));
  }

  const score = Math.min(100, points);
  return { score, gate: gateFor(score, thresholds), gaps, openItems: countOpenItems(body) };
}

/** Plain-text report for the skill: score, gate, one block per gap and the status verdict. */
export function formatBlueprintQuality(result: BlueprintQuality): string {
  const lines = [`Blueprint Quality: ${result.score}/100 (${result.gate})`];
  for (const g of result.gaps) {
    lines.push(`- ${g.location}: ${g.problem} Impact: ${g.impact} Action: ${g.suggestedAction}`);
  }
  if (result.gaps.length === 0) lines.push("No gaps.");
  lines.push(
    result.openItems === 0
      ? "Open items: none (status approved is allowed)."
      : `Open items: ${result.openItems} (status must stay draft until resolved or deferred).`,
  );
  return lines.join("\n");
}

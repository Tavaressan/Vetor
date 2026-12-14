// Fila de revisão humana do coordinator (issue #709, docs/specs/human-review-budget.md RF-01/RF-02).
// Informativa: sem limite e sem chave de config. Funções puras; a lista de PRs é injetável.

export const PR_MARKER = "<!-- vetor:pr -->";
const MAX_LISTED = 10;
const DAY_MS = 86_400_000;

export interface PrInfo {
  number: number;
  headRefName: string;
  body: string;
  createdAt: string;
}

export interface StatusItem {
  branch: string;
  status: string;
  pr?: number;
  updatedAt: string;
}

export interface QueueItem {
  label: string;
  ageDays: number;
}

export interface ReviewQueue {
  count: number;
  items: QueueItem[];
  incomplete: boolean;
  unavailable: boolean;
}

/**
 * Vetor PR: marker in the body; during the transition, a `<type>/<n>-<slug>` branch plus the
 * tested-modules heading, either the old Portuguese one or the English one (issue #753).
 */
export function isVetorPr(pr: Pick<PrInfo, "headRefName" | "body">): boolean {
  const body = pr.body ?? "";
  if (body.includes(PR_MARKER)) return true;
  return /^[a-z]+\/\d+-/.test(pr.headRefName) &&
    (body.includes("## Módulos testados") || body.includes("## Tested modules"));
}

export function parseStatusFile(text: string): StatusItem | null {
  const branch = text.match(/^# Agent Status — (.+)$/m)?.[1]?.trim();
  const status = text.match(/^Status:\s*(\S+)/m)?.[1];
  if (!branch || !status) return null;
  const pr = text.match(/^PR:\s*#(\d+)/m)?.[1];
  const updatedAt = text.match(/^Updated:\s*(\S+)/m)?.[1] ?? "";
  return { branch, status, ...(pr ? { pr: Number(pr) } : {}), updatedAt };
}

function ageDays(iso: string, now: number): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((now - t) / DAY_MS));
}

/**
 * `prs`: lista de PRs abertos; `null` = gh indisponível/sem login (só status files, fila incompleta);
 * `"error"` = `gh pr list` falhou (fila indisponível).
 */
export function computeReviewQueue(
  { prs, statuses, now }: {
    prs: PrInfo[] | null | "error";
    statuses: StatusItem[];
    now: number;
  },
): ReviewQueue {
  if (prs === "error") return { count: 0, items: [], incomplete: true, unavailable: true };
  const items: QueueItem[] = [];
  const open = prs ?? [];
  for (const pr of open) {
    if (isVetorPr(pr)) items.push({ label: `#${pr.number}`, ageDays: ageDays(pr.createdAt, now) });
  }
  const openBranches = new Set(open.map((p) => p.headRefName));
  for (const s of statuses) {
    if (s.status !== "GREEN" && s.status !== "PR_STAGED") continue;
    if (prs !== null) {
      // Branch com PR aberto: já contado (ou não é do Vetor). PR citado no status = já tem PR
      // (aberto, contado acima, ou mergeado/fechado): nunca entra pelo status file.
      if (openBranches.has(s.branch) || s.pr !== undefined) continue;
    }
    items.push({ label: s.branch, ageDays: ageDays(s.updatedAt, now) });
  }
  items.sort((a, b) => b.ageDays - a.ageDays);
  return { count: items.length, items, incomplete: prs === null, unavailable: false };
}

export interface ReviewLimit {
  /** Positive integer limit, or null when the key is missing, `0` or invalid (no limit). */
  limit: number | null;
  warning?: string;
}

/** Validates the root key `maxPendingReview` (issue #718): missing or `0` means no limit. */
export function parseMaxPendingReview(value: unknown): ReviewLimit {
  if (value === undefined || value === 0) return { limit: null };
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return { limit: value };
  return {
    limit: null,
    warning: `⚠️ maxPendingReview ignored: expected a positive integer, got ${
      JSON.stringify(value)
    }`,
  };
}

export type LimitState = "no-limit" | "below" | "reached" | "bypassed" | "unknown";

/**
 * Reached when the queue is at or above the limit. An unavailable queue never blocks dispatch
 * (spec Error Handling); `proceedAnyway` records the interactive choice.
 */
export function evaluateReviewLimit(
  q: ReviewQueue,
  limit: number | null,
  proceedAnyway = false,
): LimitState {
  if (limit === null) return "no-limit";
  if (q.unavailable) return "unknown";
  if (q.count < limit) return "below";
  return proceedAnyway ? "bypassed" : "reached";
}

export function renderReviewLimit(q: ReviewQueue, limit: number | null, state: LimitState): string {
  const base = renderReviewQueue(q);
  if (limit === null || state === "unknown") return base;
  const lines = base.split("\n");
  lines[0] += ` / ${limit}`;
  if (state === "reached") {
    lines.splice(1, 0, "Limit reached: do not dispatch new groups or waves");
  } else if (state === "bypassed") {
    lines.splice(1, 0, "Limit reached: proceeding anyway this session (user choice)");
  }
  return lines.join("\n");
}

export function renderReviewQueue(q: ReviewQueue): string {
  if (q.unavailable) return "⚠️ review queue unavailable";
  const lines = [
    `Review queue: ${q.count}${
      q.incomplete ? " (fila incompleta: só status files, gh indisponível)" : ""
    }`,
  ];
  for (const i of q.items.slice(0, MAX_LISTED)) lines.push(`- ${i.label} (${i.ageDays}d)`);
  if (q.items.length > MAX_LISTED) lines.push(`(+ ${q.items.length - MAX_LISTED} itens omitidos)`);
  return lines.join("\n");
}

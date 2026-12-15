// Fallback ordenado que nunca relaxa restrições (ADR-002 F2-6,
// docs/investigations/contrato-minimo-fase-1.md §4.5, §6.1).
// Parte do ranking de `rankExecutors`, cujos candidatos já passaram por TODOS os filtros
// (autorização, sensibilidade, requisitos/evidência e disponibilidade). Esta função só
// remove e trunca: nunca adiciona executor fora do ranking nem relaxa filtro.
// Função pura e determinística; sem I/O.

import type { CapabilityRegistry } from "../capabilities/registry.ts";
import type { RankedCandidate } from "./scorer.ts";
import type { PlannedExecutor, RejectedBy } from "./types.ts";

export interface FallbackExclusion {
  executorId: string;
  rejectedBy: Extract<RejectedBy, "attempted" | "preference">;
  detail: string;
}

export interface BuildFallbacksInput {
  registry: CapabilityRegistry;
  /** Resultado de `rankExecutors`; só candidatos elegíveis e já ordenados. */
  ranking: readonly RankedCandidate[];
  /** Executores já tentados nesta execução; nunca voltam como fallback. */
  attempted?: readonly string[];
  /** Retentativas APÓS o primeiro dispatch (`ExecutionPolicy.maxRetryAttempts`). */
  maxRetryAttempts: number;
  /** Preferência explícita (`delegation.preferredRuntime`). */
  preferredRuntime?: string;
}

export interface FallbackResult {
  /** `rank` 2, 3, ... (o primário é 1 e não entra aqui). */
  fallbacks: PlannedExecutor[];
  /** Candidatos do ranking que ficaram de fora por `attempted` ou `preference`. */
  excluded: FallbackExclusion[];
  reasons: string[];
}

/**
 * Monta a lista de fallbacks a partir do ranking.
 *
 * - O primário é `ranking[0]` e não aparece nos fallbacks.
 * - Executores em `attempted` saem.
 * - A lista tem no máximo `maxRetryAttempts` itens.
 * - Preferência explícita que não está no ranking (indisponível, sem a capacidade requerida,
 *   não autorizada) não é substituída: não há fallback.
 */
export function buildFallbacks(input: BuildFallbacksInput): FallbackResult {
  const { registry, ranking, preferredRuntime } = input;
  const max = input.maxRetryAttempts;
  if (!Number.isSafeInteger(max) || max < 0) {
    throw new RangeError("maxRetryAttempts deve ser um inteiro seguro não negativo");
  }

  const excluded: FallbackExclusion[] = [];
  const reasons: string[] = [];
  const rest = ranking.slice(1);

  if (preferredRuntime !== undefined && !ranking.some((c) => c.executorId === preferredRuntime)) {
    for (const candidate of rest) {
      excluded.push({
        executorId: candidate.executorId,
        rejectedBy: "preference",
        detail:
          `preferência explícita "${preferredRuntime}" não está elegível; não é substituída por fallback`,
      });
    }
    reasons.push(
      `preferência explícita "${preferredRuntime}" indisponível ou sem a capacidade requerida: sem fallback`,
    );
    return { fallbacks: [], excluded, reasons };
  }

  const attempted = new Set(input.attempted ?? []);
  const remaining: RankedCandidate[] = [];
  for (const candidate of rest) {
    if (attempted.has(candidate.executorId)) {
      excluded.push({
        executorId: candidate.executorId,
        rejectedBy: "attempted",
        detail: `executor "${candidate.executorId}" já foi tentado nesta execução`,
      });
    } else {
      remaining.push(candidate);
    }
  }

  const selected = remaining.slice(0, max);
  const fallbacks = selected.map((candidate, index): PlannedExecutor => {
    const descriptor = registry.get(candidate.executorId);
    if (!descriptor) {
      throw new RangeError(`executor "${candidate.executorId}" não está no CapabilityRegistry`);
    }
    return {
      executorId: candidate.executorId,
      mode: descriptor.kind,
      rank: index + 2,
    };
  });

  if (fallbacks.length === 0) {
    reasons.push("nenhum fallback restante após filtros, tentativas e limite de retentativas");
  } else if (remaining.length > selected.length) {
    reasons.push(`fallbacks limitados a maxRetryAttempts=${max}`);
  }
  return { fallbacks, excluded, reasons };
}

// --- Runtime fallback (ADR-002 Phase 3, RF-09/RF-10; #785) ---
// Pure functions: they decide the next executor after a failure but do not dispatch,
// create worktrees or touch the network.

export type FailureReason =
  | "executor-not-found"
  | "quota"
  | "rate-limit"
  | "non-zero-exit"
  | "timeout"
  | "empty-output"
  | "draft-rejected"
  | "host-tests-failed";

/** Failure triggers that move a group to the next approved fallback (RF-09). */
export const FAILURE_TRIGGERS: readonly FailureReason[] = [
  "executor-not-found",
  "quota",
  "rate-limit",
  "non-zero-exit",
  "timeout",
  "empty-output",
  "draft-rejected",
  "host-tests-failed",
];

/** Failures that make an executor unavailable for the rest of the session (RF-10). */
export const SESSION_UNAVAILABLE_REASONS: readonly FailureReason[] = ["quota", "rate-limit"];

export function isSessionUnavailableReason(reason: FailureReason): boolean {
  return reason === "quota" || reason === "rate-limit";
}

export interface AttemptRecord {
  executorId: string;
  reason: FailureReason;
}

export interface NextExecutorInput {
  /** Approved executors in order: primary first, then fallbacks. */
  approved: readonly string[];
  /** Retries after the first dispatch (ExecutionPolicy.maxRetryAttempts). */
  maxRetryAttempts: number;
  /** Failed attempts so far, in order. */
  attempts: readonly AttemptRecord[];
  /** Executors unavailable for the rest of this session (e.g. quota/rate limit). */
  unavailable: ReadonlySet<string>;
}

export interface SkippedExecutor {
  executorId: string;
  reason: "availability";
  detail: string;
}

export interface RetryDecision {
  action: "retry";
  executorId: string;
  /** 1-based attempt number for this next dispatch. */
  attempt: number;
  skipped: SkippedExecutor[];
  reasons: string[];
}

export interface DefaultWorkerDecision {
  action: "default-worker";
  /** 1-based attempt number the default worker will run as. */
  attempt: number;
  skipped: SkippedExecutor[];
  reasons: string[];
}

export type NextExecutorDecision = RetryDecision | DefaultWorkerDecision;

/**
 * Executors that must not be tried again in this session because they failed with a
 * quota/rate-limit reason. The returned set includes `previous`.
 */
export function unavailableFromAttempts(
  attempts: readonly AttemptRecord[],
  previous: ReadonlySet<string> = new Set(),
): Set<string> {
  const out = new Set(previous);
  for (const attempt of attempts) {
    if (isSessionUnavailableReason(attempt.reason)) out.add(attempt.executorId);
  }
  return out;
}

function assertMaxRetryAttempts(maxRetryAttempts: number): void {
  if (!Number.isSafeInteger(maxRetryAttempts) || maxRetryAttempts < 0) {
    throw new RangeError("maxRetryAttempts must be a non-negative safe integer");
  }
}

function skipUnavailable(executorId: string): SkippedExecutor {
  return {
    executorId,
    reason: "availability",
    detail: `executor "${executorId}" is unavailable for this session (quota/rate limit)`,
  };
}

/**
 * Picks the next executor for a dispatch attempt (RF-09, RF-10).
 *
 * - Only executors in `approved` are ever returned.
 * - Each consumed attempt counts toward `maxRetryAttempts` (retries after the first dispatch).
 * - Executors in `unavailable` (or already attempted) are skipped with an `availability` reason.
 * - When no approved executor remains within the retry budget, returns `default-worker`.
 */
export function nextExecutor(input: NextExecutorInput): NextExecutorDecision {
  assertMaxRetryAttempts(input.maxRetryAttempts);
  const failedCount = input.attempts.length;
  const totalAllowed = 1 + input.maxRetryAttempts;
  const attempt = failedCount + 1;
  const attempted = new Set(input.attempts.map((a) => a.executorId));
  const skipped: SkippedExecutor[] = [];
  const reasons: string[] = [];

  if (failedCount >= totalAllowed) {
    reasons.push(
      `retry limit reached (${input.maxRetryAttempts} retries after the first dispatch)`,
    );
    return { action: "default-worker", attempt, skipped, reasons };
  }

  for (const executorId of input.approved) {
    if (attempted.has(executorId)) continue;
    if (input.unavailable.has(executorId)) {
      skipped.push(skipUnavailable(executorId));
      continue;
    }
    reasons.push(`selected approved executor "${executorId}" for attempt ${attempt}`);
    return { action: "retry", executorId, attempt, skipped, reasons };
  }

  reasons.push("no approved executor available; falling back to the default worker");
  return { action: "default-worker", attempt, skipped, reasons };
}

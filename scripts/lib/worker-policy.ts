// Dispatch policy for workers (#695): which model a worker group gets and how many run at once.
// Pure functions, no I/O. The coordinator prose in `issue-coordinator-dispatch.md` and
// `references/worker-cap.md` describes the same rules; this module is the tested reference.

export type WorkerModel = "haiku" | "sonnet" | "opus";

export interface IssueSignals {
  /** Conventional type: `feat`, `fix`, `chore`, `refactor`, `docs`, `test`, `spike`... */
  type: string;
  /** Modules touched according to the Spec/design gate (more than one is a complexity signal). */
  modules: number;
  /** UI/design frontend work, by the same criterion as `frontend-design-enforcement.md`. */
  visual: boolean;
}

export interface ModelPolicyConfig {
  /** `workerModel` from config.json: when set, it wins over everything. */
  workerModel?: string;
  /** `opusDispatch` from config.json: `false` turns Opus off. Default on. */
  opusDispatch?: boolean;
}

export interface ModelChoice {
  model: string;
  reason: string;
}

const SIMPLE_TYPES = new Set(["chore", "fix"]);

/** True when a single issue calls for the strongest model. */
export function needsPrecision(issue: IssueSignals): string | null {
  if (issue.visual) return "visual/frontend work";
  if (issue.modules >= 2 && issue.type !== "spike") return "touches more than one module";
  return null;
}

/**
 * First-dispatch model for a group of issues: `workerModel` override, else `opus` for precision
 * work, else `haiku` when every issue is a simple `chore`/`fix`, else `sonnet`.
 */
export function chooseWorkerModel(
  group: IssueSignals[],
  config: ModelPolicyConfig = {},
): ModelChoice {
  if (config.workerModel && config.workerModel.trim()) {
    return { model: config.workerModel.trim(), reason: "workerModel override" };
  }
  if (config.opusDispatch !== false) {
    for (const issue of group) {
      const why = needsPrecision(issue);
      if (why) return { model: "opus", reason: why };
    }
  }
  const simple = group.length > 0 && group.every((i) => SIMPLE_TYPES.has(i.type) && i.modules <= 1);
  return simple
    ? { model: "haiku", reason: "only simple chore/fix issues" }
    : { model: "sonnet", reason: "feat/refactor or several issues" };
}

/**
 * Model for a redispatch after the previous attempt exhausted its iterations. Steps up one tier
 * (haiku → sonnet → opus); returns null when there is no higher tier to try (eject instead).
 * A `workerModel` override is already the user's top choice, so it never escalates.
 */
export function escalateModel(
  previous: string,
  config: ModelPolicyConfig = {},
): ModelChoice | null {
  if (config.workerModel && config.workerModel.trim()) return null;
  if (previous === "haiku") return { model: "sonnet", reason: "escalation after haiku" };
  if (previous === "sonnet" && config.opusDispatch !== false) {
    return { model: "opus", reason: "escalation after sonnet" };
  }
  return null;
}

/** Soft ceiling for unattended runs when the user configured no explicit number. */
export const HEADLESS_SOFT_CEILING = 8;
/** Above this, interactive runs get a cost/noise warning (a recommendation, never a limit). */
export const WARN_ABOVE = 8;

export interface CapInput {
  /** Number of groups that can run in parallel in the widest wave. */
  waveWidth: number;
  /** `maxConcurrentWorkers` from config.json, when the user set one. */
  configured?: unknown;
  headless: boolean;
}

export interface CapRecommendation {
  n: number;
  reason: string;
  warn: boolean;
}

function explicitCap(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

/**
 * Recommended concurrency. `maxConcurrentWorkers` is an upper bound only when the user set it;
 * without it the recommendation follows the width of the widest wave (not a fixed 5). Headless runs
 * without an explicit number stop at a soft ceiling of 8 so an unattended session cannot fan out
 * without bound. The user can always answer a different number interactively.
 */
export function recommendWorkerCap(input: CapInput): CapRecommendation {
  const width = Math.max(1, Math.floor(input.waveWidth) || 1);
  const configured = explicitCap(input.configured);
  if (width === 1) return { n: 1, reason: "widest wave has one group", warn: false };
  if (configured !== null) {
    const n = Math.min(width, configured);
    return { n, reason: `min(wave width ${width}, configured ${configured})`, warn: false };
  }
  if (input.headless) {
    const n = Math.min(width, HEADLESS_SOFT_CEILING);
    return {
      n,
      reason: `min(wave width ${width}, headless soft ceiling ${HEADLESS_SOFT_CEILING})`,
      warn: false,
    };
  }
  return { n: width, reason: `wave width ${width}, no configured limit`, warn: width > WARN_ABOVE };
}

const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);

export interface EffortChoice {
  effort: string | null;
  reason: string;
}

/**
 * Optional reasoning-effort passthrough (`workerEffort` in config.json), the counterpart of
 * `workerModel`. Absent or unknown values mean "do not pass anything": the harness default applies.
 * It is a passthrough only; a harness without an effort setting ignores it.
 */
export function resolveWorkerEffort(config: { workerEffort?: unknown } = {}): EffortChoice {
  const v = typeof config.workerEffort === "string" ? config.workerEffort.trim().toLowerCase() : "";
  if (EFFORTS.has(v)) return { effort: v, reason: "workerEffort configured" };
  return { effort: null, reason: v ? `unknown workerEffort "${v}"` : "no workerEffort configured" };
}

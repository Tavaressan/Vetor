// Review dosing for the coordinator and `ship`: decides when a `code-review` is worth its tokens.
// Pure functions, no I/O. The prose in `skills/coordinator/references/delivery.md` and
// `skills/ship/SKILL.md` describes the same rules; this module is the tested reference.

/** `risk`: only groups with a risk signal; `batch`: one review for the groups ready now; `always`: one per group; `off`: none. */
export type ReviewMode = "risk" | "batch" | "always" | "off";

export const DEFAULT_REVIEW_MODE: ReviewMode = "risk";
export const DEFAULT_MAX_LINES = 400;

const MODES = new Set<string>(["risk", "batch", "always", "off"]);

export interface ReviewConfig {
  /** `review.mode` from config.json. Unknown values fall back to the default. */
  mode?: unknown;
  /** `review.maxLines`: changed lines above which a group counts as risky. */
  maxLines?: unknown;
}

export interface GroupSignals {
  id: string;
  /** Modules touched according to the Spec/design gate. */
  modules?: number;
  /** UI/design frontend work. */
  visual?: boolean;
  /** The worker needed a model escalation (it struggled, so the diff deserves a second look). */
  escalated?: boolean;
  /** Added + deleted lines of the group's diff against the base. */
  changedLines?: number;
  /** Paths changed by the group's diff against the base. */
  files?: string[];
}

/** Paths where a mistake is expensive: credentials, auth, hooks, CI, migrations, safety rules. */
const SENSITIVE =
  /(^|\/)(\.env[^/]*|\.github\/workflows\/.*|hooks?\/.*|migrations?\/.*)$|(auth|secret|credential|token|permission|safety|security|crypto|password|payment|billing)/i;

export function sensitivePaths(files: string[] = []): string[] {
  return files.filter((f) => SENSITIVE.test(f));
}

export function resolveMode(config: ReviewConfig = {}): ReviewMode {
  return typeof config.mode === "string" && MODES.has(config.mode)
    ? config.mode as ReviewMode
    : DEFAULT_REVIEW_MODE;
}

function resolveMaxLines(config: ReviewConfig): number {
  const v = config.maxLines;
  return typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : DEFAULT_MAX_LINES;
}

/** Risk reasons for one group; empty means low risk. */
export function riskReasons(group: GroupSignals, config: ReviewConfig = {}): string[] {
  const reasons: string[] = [];
  if (group.visual) reasons.push("visual/frontend work");
  if ((group.modules ?? 0) >= 2) reasons.push("touches more than one module");
  if (group.escalated) reasons.push("worker needed a model escalation");
  const max = resolveMaxLines(config);
  if ((group.changedLines ?? 0) > max) reasons.push(`diff above ${max} changed lines`);
  const sensitive = sensitivePaths(group.files);
  if (sensitive.length > 0) reasons.push(`sensitive paths (${sensitive.slice(0, 3).join(", ")})`);
  return reasons;
}

export interface ReviewPlan {
  mode: ReviewMode;
  /** Each entry is one `code-review` dispatch covering the listed groups. */
  reviews: { groupIds: string[]; reason: string }[];
  skipped: { id: string; reason: string }[];
}

export function planReviews(groups: GroupSignals[], config: ReviewConfig = {}): ReviewPlan {
  const mode = resolveMode(config);
  if (mode === "off") {
    return {
      mode,
      reviews: [],
      skipped: groups.map((g) => ({ id: g.id, reason: "review.mode is off" })),
    };
  }
  if (mode === "always") {
    return {
      mode,
      reviews: groups.map((g) => ({ groupIds: [g.id], reason: "review.mode is always" })),
      skipped: [],
    };
  }
  if (mode === "batch") {
    return {
      mode,
      reviews: groups.length > 0
        ? [{ groupIds: groups.map((g) => g.id), reason: "one review for the groups ready now" }]
        : [],
      skipped: [],
    };
  }
  const plan: ReviewPlan = { mode, reviews: [], skipped: [] };
  for (const g of groups) {
    const reasons = riskReasons(g, config);
    if (reasons.length > 0) plan.reviews.push({ groupIds: [g.id], reason: reasons.join("; ") });
    else plan.skipped.push({ id: g.id, reason: "low risk: no risk signal" });
  }
  return plan;
}

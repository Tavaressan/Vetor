// CLI over scripts/lib/review-policy.ts.
//
//   deno run -A scripts/review-policy.ts plan '<json>'   # {"groups":[{"id","modules","visual","escalated","changedLines","files"}]}
//   deno run -A scripts/review-policy.ts check [--base <ref>] [--modules N] [--visual] [--escalated]
//
// `check` derives changed lines and paths from `git diff <base>...HEAD` in the current directory
// (default base: origin/HEAD's branch) and prints {"review":bool,"mode","reasons"} for one change.
// Reads `review.mode` and `review.maxLines` from <repo-root>/.claude/vetor/config.json.

import { resolveWorktree } from "./lib/status.ts";
import {
  type GroupSignals,
  planReviews,
  type ReviewConfig,
  riskReasons,
} from "./lib/review-policy.ts";

async function readReviewConfig(): Promise<ReviewConfig> {
  const wt = await resolveWorktree(Deno.cwd());
  const root = wt?.root ?? Deno.cwd();
  try {
    const cfg = JSON.parse(Deno.readTextFileSync(`${root}/.claude/vetor/config.json`));
    return cfg && typeof cfg.review === "object" && cfg.review ? cfg.review : {};
  } catch {
    return {};
  }
}

function git(args: string[]): string {
  const out = new Deno.Command("git", { args, stdout: "piped", stderr: "null" }).outputSync();
  return out.success ? new TextDecoder().decode(out.stdout) : "";
}

const flag = (name: string): string | undefined => {
  const i = Deno.args.indexOf(name);
  return i >= 0 ? Deno.args[i + 1] : undefined;
};

const cmd = Deno.args[0];
const config = await readReviewConfig();

if (cmd === "plan") {
  let input: { groups?: GroupSignals[] };
  try {
    input = JSON.parse(Deno.args[1] ?? "");
  } catch {
    console.error("[vetor] plan needs a JSON argument.");
    Deno.exit(2);
  }
  console.log(JSON.stringify(planReviews(input.groups ?? [], config)));
} else if (cmd === "check") {
  const base = flag("--base") ??
    (git(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).trim() || "origin/main");
  const files = git(["diff", "--name-only", `${base}...HEAD`]).split("\n").filter(Boolean);
  let changedLines = 0;
  for (const row of git(["diff", "--numstat", `${base}...HEAD`]).split("\n")) {
    const [a, d] = row.split("\t");
    changedLines += (Number(a) || 0) + (Number(d) || 0);
  }
  const group = {
    id: "change",
    files,
    changedLines,
    modules: Number(flag("--modules") ?? 0) || 0,
    visual: Deno.args.includes("--visual"),
    escalated: Deno.args.includes("--escalated"),
  };
  const plan = planReviews([group], config);
  const reasons = riskReasons(group, config);
  console.log(JSON.stringify({
    review: plan.reviews.length > 0,
    mode: plan.mode,
    reasons: plan.reviews[0]?.reason ?? plan.skipped[0]?.reason ?? "",
    signals: reasons,
  }));
} else {
  console.error(
    "usage: review-policy.ts plan '<json>' | check [--base ref] [--modules N] [--visual] [--escalated]",
  );
  Deno.exit(2);
}

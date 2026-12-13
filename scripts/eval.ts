// CLI over scripts/lib/eval.ts (#702). Offline: it never starts a worker or calls a model.
//
//   deno run -A scripts/eval.ts mine [--limit N] [--since <date>] [--window <days>] [--loose]   # candidate cases from git history
//   deno run -A scripts/eval.ts select <mined.json> [--min-lines N] [--max-lines N] [--exclude id,id]
//   deno run -A scripts/eval.ts observe --base <sha> [--tests-passed|--tests-failed] [--status GREEN]
//   deno run -A scripts/eval.ts grade <cases.json> <observations.json>
//   deno run -A scripts/eval.ts compare <results-a.json> <results-b.json>
//   deno run -A scripts/eval.ts cluster [workers.jsonl]
//   deno run -A scripts/eval.ts graduation <results.json>
//
// `observe` measures the current worktree against a base commit and prints one Observation.
// All other commands print one JSON object.

import {
  type CaseResult,
  clusterFailures,
  type Commit,
  compareRuns,
  type EvalCase,
  exportsSymbol,
  gradeCase,
  graduationEvidence,
  hiddenTestRisks,
  isBookkeeping,
  isHeldOut,
  type IssueType,
  labelOutcomes,
  type Observation,
} from "./lib/eval.ts";

function git(args: string[]): string {
  const out = new Deno.Command("git", { args, stdout: "piped", stderr: "null" }).outputSync();
  return out.success ? new TextDecoder().decode(out.stdout) : "";
}

function gitOk(args: string[]): boolean {
  return new Deno.Command("git", { args, stdout: "null", stderr: "null" }).outputSync().success;
}

const flag = (name: string): string | undefined => {
  const i = Deno.args.indexOf(name);
  return i >= 0 ? Deno.args[i + 1] : undefined;
};

const readJson = <T>(path: string): T => JSON.parse(Deno.readTextFileSync(path));

function typeOf(subject: string): IssueType | null {
  const m = /^(feat|fix|chore|refactor|docs|test|spike)(\(|:|!)/i.exec(subject);
  return m ? m[1].toLowerCase() as IssueType : null;
}

function commitsFromGit(limit: number, since?: string): Commit[] {
  const args = [
    "log",
    "--no-merges",
    "--reverse",
    "--name-only",
    "--format=%x1e%H%x1f%s%x1f%cI%x1f%b%x1d",
    `-n${limit}`,
  ];
  if (since) args.push(`--since=${since}`);
  const raw = git(args);
  return raw.split("\x1e").filter((b) => b.trim()).map((block) => {
    const [meta, filesPart = ""] = block.split("\x1d");
    const [sha, subject, date, body = ""] = meta.split("\x1f");
    return {
      sha,
      subject,
      date,
      message: `${subject}\n${body}`,
      files: filesPart.split("\n").filter(Boolean),
    };
  });
}

const cmd = Deno.args[0];

if (cmd === "mine") {
  const limit = Number(flag("--limit") ?? 200) || 200;
  const labeled = labelOutcomes(
    commitsFromGit(limit, flag("--since")),
    {
      windowDays: Number(flag("--window") ?? 14) || 14,
      requireReference: !Deno.args.includes("--loose"),
    },
  );
  const cases = labeled.flatMap((c) => {
    const type = typeOf(c.subject);
    // A case needs a parent to start from and a clear outcome label; docs-only commits add noise.
    const parent = git(["rev-parse", `${c.sha}^`]).trim();
    if (!type || type === "docs" || isBookkeeping(c.subject) || !/^[0-9a-f]{40}$/.test(parent)) {
      return [];
    }
    const id = c.sha.slice(0, 12);
    const evalCase: EvalCase & { outcome: string; evidence: string | null; subject: string } = {
      id,
      type,
      baseSha: parent,
      issue: Number(/#(\d+)/.exec(c.subject)?.[1]) || null,
      rationale: c.outcome === "stable"
        ? "merged and not reverted or fixed forward within the window"
        : `${c.outcome} by ${
          c.evidence?.slice(0, 12)
        }: weak signal, a later change touched the same files; confirm by hand`,
      expected: { testsMustPass: true, maxChangedLines: 400 },
      heldOut: isHeldOut(id),
      outcome: c.outcome,
      evidence: c.evidence,
      subject: c.subject,
    };
    return [evalCase];
  });
  const byOutcome: Record<string, number> = {};
  for (const c of cases) byOutcome[c.outcome] = (byOutcome[c.outcome] ?? 0) + 1;
  console.log(JSON.stringify({ total: cases.length, byOutcome, cases }));
} else if (cmd === "select") {
  // Replay candidates with the fairness guards applied before any agent runs: every closing issue
  // present, hidden test files exist, test imports exist at the base commit, no wording assertions.
  const list = readJson<{ cases: (EvalCase & { subject?: string })[] }>(Deno.args[1]).cases;
  const minLines = Number(flag("--min-lines") ?? 40);
  const maxLines = Number(flag("--max-lines") ?? 300);
  const exclude = new Set((flag("--exclude") ?? "").split(",").filter(Boolean));
  const picked: unknown[] = [];
  const rejected: Record<string, number> = {};
  const reject = (why: string) => rejected[why] = (rejected[why] ?? 0) + 1;
  for (const c of list) {
    if (exclude.has(c.id) || !/^(fix|feat)/i.test(c.subject ?? "")) continue;
    const pr = /\(#(\d+)\)\s*$/.exec(c.subject ?? "")?.[1];
    if (!pr) {
      reject("no PR number");
      continue;
    }
    const full = git(["rev-parse", c.id]).trim();
    const files = git(["diff", "--name-only", `${full}^`, full]).split("\n").filter(Boolean);
    const tests = files.filter((f) => f.endsWith("_test.ts"));
    let lines = 0;
    for (const row of git(["diff", "--numstat", `${full}^`, full]).split("\n")) {
      const [a, d] = row.split("\t");
      lines += (Number(a) || 0) + (Number(d) || 0);
    }
    if (tests.length === 0) {
      reject("no _test.ts in fix");
      continue;
    }
    if (lines < minLines || lines > maxLines || files.length > 8) {
      reject("size out of range");
      continue;
    }
    let wording = 0;
    let missingImport = false;
    let missingSymbol = false;
    for (const t of tests) {
      const src = git(["show", `${full}:${t}`]);
      const risks = hiddenTestRisks(src);
      wording += risks.wordingAssertions;
      for (const imp of risks.importedSymbols) {
        const parts = [...t.split("/").slice(0, -1)];
        for (const seg of imp.path.split("/")) {
          if (seg === "..") parts.pop();
          else if (seg !== ".") parts.push(seg);
        }
        const baseSrc = git(["show", `${c.baseSha}:${parts.join("/")}`]);
        if (baseSrc && imp.names.some((n) => !exportsSymbol(baseSrc, n))) missingSymbol = true;
      }
      const dir = t.split("/").slice(0, -1);
      for (const imp of risks.relativeImports) {
        const parts = [...dir];
        for (const seg of imp.split("/")) {
          if (seg === "..") parts.pop();
          else if (seg !== ".") parts.push(seg);
        }
        if (!gitOk(["cat-file", "-e", `${c.baseSha}:${parts.join("/")}`])) {
          missingImport = true;
        }
      }
    }
    if (missingSymbol) {
      reject("test imports a symbol absent at base");
      continue;
    }
    if (missingImport) {
      reject("test imports a module absent at base");
      continue;
    }
    if (wording > 0) {
      reject("asserts message wording");
      continue;
    }
    const refs = new Deno.Command("gh", {
      args: [
        "pr",
        "view",
        pr,
        "--json",
        "closingIssuesReferences",
        "-q",
        ".closingIssuesReferences[].number",
      ],
      stdout: "piped",
      stderr: "null",
    }).outputSync();
    const closing = new TextDecoder().decode(refs.stdout).split("\n").filter(Boolean).map(Number);
    if (closing.length === 0) {
      reject("PR closes no issue");
      continue;
    }
    picked.push({
      id: c.id,
      subject: c.subject,
      pr: Number(pr),
      closing,
      lines,
      files: files.length,
      tests: tests.length,
    });
  }
  console.log(JSON.stringify({ picked: picked.length, rejected, cases: picked }));
} else if (cmd === "observe") {
  const base = flag("--base");
  if (!base) {
    console.error("[vetor] observe needs --base <sha>.");
    Deno.exit(2);
  }
  const files = git(["diff", "--name-only", `${base}...HEAD`]).split("\n").filter(Boolean);
  let changedLines = 0;
  for (const row of git(["diff", "--numstat", `${base}...HEAD`]).split("\n")) {
    const [a, d] = row.split("\t");
    changedLines += (Number(a) || 0) + (Number(d) || 0);
  }
  const obs: Observation = {
    caseId: flag("--case") ?? "",
    testsPassed: Deno.args.includes("--tests-passed")
      ? true
      : Deno.args.includes("--tests-failed")
      ? false
      : null,
    changedFiles: files,
    changedLines,
    status: flag("--status") ?? "GREEN",
  };
  console.log(JSON.stringify(obs));
} else if (cmd === "grade") {
  const cases = readJson<{ cases?: EvalCase[] } | EvalCase[]>(Deno.args[1]);
  const list = Array.isArray(cases) ? cases : cases.cases ?? [];
  const observations = readJson<Observation[]>(Deno.args[2]);
  const byId = new Map(list.map((c) => [c.id, c]));
  const results: CaseResult[] = [];
  const missing: string[] = [];
  for (const o of observations) {
    const c = byId.get(o.caseId);
    if (c) results.push(gradeCase(c, o));
    else missing.push(o.caseId);
  }
  console.log(JSON.stringify({ results, unknownCases: missing }));
} else if (cmd === "compare") {
  const a = readJson<{ results: CaseResult[] }>(Deno.args[1]).results;
  const b = readJson<{ results: CaseResult[] }>(Deno.args[2]).results;
  console.log(JSON.stringify(compareRuns(a, b)));
} else if (cmd === "cluster") {
  const path = Deno.args[1] ?? ".claude/vetor/metrics/workers.jsonl";
  let text = "";
  try {
    text = Deno.readTextFileSync(path);
  } catch {
    console.log(JSON.stringify({ rows: 0, clusters: [], note: `no records at ${path}` }));
    Deno.exit(0);
  }
  const rows = text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  console.log(JSON.stringify({ rows: rows.length, clusters: clusterFailures(rows) }));
} else if (cmd === "graduation") {
  const results = readJson<{ results: CaseResult[] }>(Deno.args[1]).results;
  console.log(JSON.stringify(graduationEvidence(results)));
} else {
  console.error(
    "usage: eval.ts mine | observe | grade | compare | cluster | graduation (see header)",
  );
  Deno.exit(2);
}

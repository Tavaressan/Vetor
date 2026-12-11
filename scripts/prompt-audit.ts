// Prompt audit CLI (#695 Part B). Counts emphasis markers, prescriptive steps and visible budget
// phrases in skills and agents. A measurement, not a verdict.
//
//   deno run -A scripts/prompt-audit.ts [--json]

import { auditAll } from "./lib/prompt-audit.ts";

const root = new URL("..", import.meta.url).pathname;
const files: { file: string; text: string }[] = [];

function walk(dir: string, rel: string) {
  for (const e of Deno.readDirSync(dir)) {
    const path = `${dir}/${e.name}`;
    const r = `${rel}/${e.name}`;
    if (e.isDirectory) walk(path, r);
    else if (e.name.endsWith(".md")) files.push({ file: r, text: Deno.readTextFileSync(path) });
  }
}
walk(`${root}skills`, "skills");
walk(`${root}agents`, "agents");

const rows = auditAll(files);
if (Deno.args.includes("--json")) {
  console.log(JSON.stringify(rows));
} else {
  const total = rows.reduce((a, r) => ({
    emphasis: a.emphasis + r.emphasis,
    steps: a.steps + r.prescriptiveSteps,
    budget: a.budget + r.visibleBudget,
  }), { emphasis: 0, steps: 0, budget: 0 });
  console.log("| file | emphasis | steps | visible budget |\n|---|---:|---:|---:|");
  for (const r of rows.slice(0, 15)) {
    console.log(`| ${r.file} | ${r.emphasis} | ${r.prescriptiveSteps} | ${r.visibleBudget} |`);
  }
  console.log(
    `\ntotal over ${rows.length} files: emphasis ${total.emphasis}, steps ${total.steps}, visible budget ${total.budget}`,
  );
}

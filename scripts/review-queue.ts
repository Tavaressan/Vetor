// Imprime a fila de revisão humana (issue #709).
//
// Uso: deno run -A scripts/review-queue.ts [--status-dir=<dir>] [--prs-file=<json>]
// --prs-file injeta a saída de `gh pr list --json number,headRefName,body,createdAt` (sem rede).
// Sai com 2 em erro de uso (--prs-file inválido); fora isso sempre 0: falha de gh vira aviso na saída, nunca interrompe a sessão.
import {
  computeReviewQueue,
  parseStatusFile,
  type PrInfo,
  renderReviewQueue,
  type StatusItem,
} from "./lib/review-queue.ts";

async function gh(args: string[]): Promise<{ ok: boolean; stdout: string } | null> {
  try {
    const out = await new Deno.Command("gh", { args, stdout: "piped", stderr: "piped" }).output();
    return { ok: out.success, stdout: new TextDecoder().decode(out.stdout) };
  } catch {
    return null;
  }
}

const arg = (name: string) =>
  Deno.args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

const statusDir = arg("status-dir") ?? ".claude/vetor/status";
const statuses: StatusItem[] = [];
try {
  for (const e of Deno.readDirSync(statusDir)) {
    if (!e.isFile || !e.name.endsWith(".md")) continue;
    const s = parseStatusFile(Deno.readTextFileSync(`${statusDir}/${e.name}`));
    if (s) statuses.push(s);
  }
} catch { /* sem diretório de status: fila só de PRs */ }

let prs: PrInfo[] | null | "error";
const prsFile = arg("prs-file");
if (prsFile) {
  try {
    prs = JSON.parse(Deno.readTextFileSync(prsFile)) as PrInfo[];
  } catch (e) {
    console.error(
      `erro de uso: --prs-file ilegível ou JSON inválido (${prsFile}): ${(e as Error).message}`,
    );
    Deno.exit(2);
  }
} else if (!(await gh(["auth", "status"]))?.ok) {
  prs = null;
} else {
  const r = await gh([
    "pr",
    "list",
    "--state",
    "open",
    "--limit",
    "200",
    "--json",
    "number,headRefName,body,createdAt",
  ]);
  try {
    prs = r?.ok ? (JSON.parse(r.stdout) as PrInfo[]) : "error";
  } catch {
    prs = "error";
  }
}

Deno.stdout.writeSync(
  new TextEncoder().encode(
    renderReviewQueue(computeReviewQueue({ prs, statuses, now: Date.now() })) + "\n",
  ),
);

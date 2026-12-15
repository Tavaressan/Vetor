// Guarda do status file (hook SubagentStop, matcher vetor:issue-worker).
//
// O coordinator agrega o andamento dos workers lendo <root>/.claude/vetor/status/.
// Um worker que termina sem escrever o seu status file some do painel sem deixar rastro.
// Aqui, se o status estiver ausente ou ainda RUNNING, o worker é impedido de encerrar e
// volta a trabalhar — com o motivo no contexto.
//
// Contrato do Claude Code: exit 0 + {"decision":"block","reason":...} impede o subagente
// de parar. Não existe campo de reentrância (como o stop_hook_active do Stop), então a
// proteção contra loop é nossa: bloqueia UMA vez por agente, via arquivo sentinela. Na
// segunda passagem deixa terminar — o coordinator já trata worker sem status como falha.
//
// Modo `--verify` (issue #559): verificação portátil, sem hook nem stdin, que o próprio worker
// roda como último passo em qualquer harness. Considera o status file do root e o fallback do
// worktree. Exit 0 = terminal; 1 = não terminal ou ausente; 2 = cwd fora de um worktree linkado.

import { recordWorker } from "./lib/worker-metrics-store.ts";
import {
  evidenceGaps,
  gitKnownFiles,
  issueNumbersFor,
  loadDoneContracts,
} from "./lib/done-contract.ts";
import {
  effectiveStatus,
  isTerminal,
  prepareFailedMarkerPath,
  readStatus,
  resolveWorktree,
  statusFilePath,
  TERMINAL_STATES,
  type WorktreeInfo,
} from "./lib/status.ts";

interface HookInput {
  cwd?: string;
  agent_id?: string;
  agent_type?: string;
  /** Transcript of the subagent, when the harness provides one (used only for metrics, #695). */
  agent_transcript_path?: string;
}

function allow(): never {
  Deno.exit(0);
}

function block(reason: string): never {
  console.log(JSON.stringify({ decision: "block", reason }));
  Deno.exit(0);
}

function sentinelPath(statusFile: string): string {
  return `${statusFile}.stopguard`;
}

/** True se este mesmo agente já foi bloqueado uma vez. */
function alreadyBlocked(sentinel: string, agentId: string): boolean {
  try {
    // Primeira linha do sentinel é o agent_id; a segunda (opcional) é o cwd bruto, só para
    // correlação em diagnóstico — não entra na comparação de identidade.
    return Deno.readTextFileSync(sentinel).split("\n")[0].trim() === agentId;
  } catch {
    return false;
  }
}

/** Conteúdo do marcador gravado por prepareDeps quando a instalação de deps falhou, se houver. */
function readPrepareFailedWarning(worktreeToplevel: string): string | null {
  try {
    return Deno.readTextFileSync(prepareFailedMarkerPath(worktreeToplevel)).trim();
  } catch {
    return null;
  }
}

/** Metrics for the cycle-length spike (#695). Best effort: never changes the stop decision. */
function recordMetrics(wt: WorktreeInfo, input: HookInput): void {
  try {
    const { path } = effectiveStatus(wt.root, wt.branch, wt.toplevel);
    recordWorker({
      root: wt.root,
      branch: wt.branch,
      statusText: Deno.readTextFileSync(path),
      harness: "claude-code",
      agentId: input.agent_id,
      agentType: input.agent_type,
      transcriptPath: input.agent_transcript_path,
    });
  } catch { /* metrics are optional */ }
}

/** RF-03 (#787): GREEN needs the evidence the issue's done contract asks for. Exits 1 on gaps. */
async function verifyDoneContract(wt: WorktreeInfo, path: string): Promise<void> {
  const statusText = Deno.readTextFileSync(path);
  const issues = issueNumbersFor(wt.branch, statusText);
  if (issues.length === 0) return;
  // Malformed sections and failed lookups only warn here; `prepare` (contract-gate) fails closed.
  const { contracts, malformed, lookupFailed } = await loadDoneContracts(issues, wt.toplevel);
  for (const issue of lookupFailed) {
    console.error(
      `[vetor] note: gh issue view #${issue} failed; its done contract was not checked`,
    );
  }
  for (const { issue, error } of malformed) {
    console.error(`[vetor] note: #${issue}: ${error}; contract ignored (prepare will fail)`);
  }
  const gaps = evidenceGaps(contracts, statusText, await gitKnownFiles(wt.toplevel));
  if (gaps.length === 0) return;
  console.error(
    `[vetor] ERROR: GREEN lacks the evidence the done contract asks for (${path}):\n` +
      gaps.map((gap) => `  - ${gap}`).join("\n") +
      "\nWrite an `Evidence:` block with one `- <item>: <value or path>` line per item and per " +
      "protected behavior, or set the Status to BLOCKED_WAITING.",
  );
  Deno.exit(1);
}

async function verify(cwd: string): Promise<never> {
  const wt = await resolveWorktree(cwd);
  if (!wt?.isLinked) {
    console.error("[vetor] --verify precisa rodar dentro do worktree linkado do worker.");
    Deno.exit(2);
  }
  const { path, status } = effectiveStatus(wt.root, wt.branch, wt.toplevel);
  if (status === "GREEN") await verifyDoneContract(wt, path);
  if (isTerminal(status)) {
    console.log(`Status terminal: ${status} (${path})`);
    Deno.exit(0);
  }
  const observed = status === null ? "arquivo ausente" : `Status: ${status || "vazio"}`;
  console.error(
    `[vetor] ERRO: o status do worker não está em estado terminal (${observed}, ${path}).\n` +
      `Grave um Status entre ${TERMINAL_STATES.join(", ")} antes de encerrar.`,
  );
  Deno.exit(1);
}

async function main() {
  if (Deno.args.includes("--verify")) await verify(Deno.cwd());

  const raw = new TextDecoder().decode(await new Response(Deno.stdin.readable).arrayBuffer());

  let input: HookInput;
  try {
    input = JSON.parse(raw);
  } catch {
    allow();
  }

  const rawCwd = input.cwd ?? Deno.cwd();
  const wt = await resolveWorktree(rawCwd);
  if (!wt) allow();

  // O matcher deste hook (vetor:issue-worker) só deveria disparar dentro de um worktree
  // linkado (.claude/worktrees/<slug>). Se cwd resolveu para a raiz do repositório principal
  // (isLinked: false), algo entregou um cwd incorreto ao agente — rastrear/bloquear aqui
  // criaria um stopguard órfão para uma branch que não é de worker (issue #57).
  if (!wt.isLinked) {
    console.error(
      `[vetor] AVISO: check-status disparou com cwd fora de um worktree linkado (${rawCwd}); ` +
        `resolveu para a raiz do repositório (branch: ${wt.branch}). Ignorando.`,
    );
    allow();
  }

  const statusFile = statusFilePath(wt.root, wt.branch);
  const sentinel = sentinelPath(statusFile);
  const status = readStatus(statusFile);
  const prepareWarning = readPrepareFailedWarning(wt.toplevel);

  if (isTerminal(status)) {
    try {
      Deno.removeSync(sentinel);
    } catch { /* nunca houve bloqueio: nada a limpar */ }
    if (prepareWarning) {
      console.error(
        `[vetor] AVISO: preparação de dependências falhou neste worktree: ${prepareWarning}`,
      );
    }
    recordMetrics(wt, input);
    allow();
  }

  const agentId = input.agent_id ?? "unknown";
  if (alreadyBlocked(sentinel, agentId)) allow();

  try {
    Deno.mkdirSync(`${wt.root}/.claude/vetor/status`, { recursive: true });
    Deno.writeTextFileSync(sentinel, `${agentId}\n${rawCwd}\n`);
  } catch {
    // Sem conseguir marcar, bloquear arriscaria um loop infinito.
    allow();
  }

  const observed = status === null ? "arquivo ausente" : `Status: ${status || "vazio"}`;
  const prepareNote = prepareWarning
    ? `\n\nAVISO: a preparação de dependências deste worktree falhou: ${prepareWarning}\n` +
      "Instale as dependências manualmente antes de rodar testes."
    : "";
  block(
    `O status file do worker não está em estado terminal (${observed}).\n` +
      `Escreva ${statusFile} com um Status entre GREEN, PR_STAGED, FAILED_MAX_ITERATIONS ou ` +
      "BLOCKED_WAITING antes de encerrar — o coordinator depende dele para agregar o " +
      "resultado. O formato está em skills/shared/references/agent-status.template.md." +
      prepareNote,
  );
}

await main();

// Insere/atualiza um bloco delimitado e idempotente com o resumo das capacidades do Vetor em
// CLAUDE.md/AGENTS.md do projeto-alvo. Nunca cria o arquivo — só edita um que já existe (issue #86).

export const START_MARKER = "<!-- vetor:capabilities:start -->";
export const END_MARKER = "<!-- vetor:capabilities:end -->";

export type InjectResult =
  | "inserted"
  | "updated"
  | "skipped_missing_file"
  | "skipped_imports_agents";

function exists(path: string): boolean {
  try {
    Deno.statSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Detecta se o conteúdo de CLAUDE.md importa AGENTS.md (ex.: `@AGENTS.md`).
 */
export function importsAgentsMd(content: string): boolean {
  return /(?:^|\s)@(?:\.?\/)?AGENTS\.md\b/m.test(content);
}

/**
 * Acha o bloco delimitado por START_MARKER/END_MARKER em `path` e o substitui por `body`
 * (envolvido pelos marcadores). Se o bloco não existir, insere no fim do arquivo. Se o
 * arquivo não existir, não faz nada — o Vetor não opina sobre convenção de onboarding do
 * projeto-alvo.
 *
 * Se `path` for um CLAUDE.md que importa AGENTS.md (ex.: linha `@AGENTS.md`), pula a
 * injeção para evitar que o Claude Code duplique o bloco na sessão (issue #408).
 */
export function injectBlock(path: string, body: string): InjectResult {
  if (!exists(path)) return "skipped_missing_file";

  const current = Deno.readTextFileSync(path);

  const isClaudeMd = /(?:^|[\\/])CLAUDE\.md$/i.test(path);
  if (isClaudeMd && importsAgentsMd(current)) {
    return "skipped_imports_agents";
  }

  const block = `${START_MARKER}\n${body}\n${END_MARKER}`;

  const startIdx = current.indexOf(START_MARKER);
  const endIdx = current.indexOf(END_MARKER);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = current.slice(0, startIdx);
    const after = current.slice(endIdx + END_MARKER.length);
    Deno.writeTextFileSync(path, `${before}${block}${after}`);
    return "updated";
  }

  const separator = current.endsWith("\n") ? "\n" : "\n\n";
  Deno.writeTextFileSync(path, `${current}${separator}${block}\n`);
  return "inserted";
}

/** Resumo padrão inserido em CLAUDE.md/AGENTS.md — mantido em um só lugar (fonte única). */
export const CAPABILITIES_BODY = `## Vetor (plugin instalado)

Automação de ciclo de desenvolvimento (issues → worktrees → fix loop → PR). Skills e agentes:

- \`/vetor:install\` (\`install\`) — inicializa e configura o ambiente do Vetor neste projeto.
- \`/vetor:now\` (\`now\`) — kickoff da sessão, resume o estado do projeto e orienta os próximos passos.
- \`/vetor:spec\` (\`spec\`) — descobre contexto do projeto e rascunha uma Spec a partir de um tema; \`--validate <path>\` valida a qualidade de uma Spec contra o Quality Model do Vetor.
- \`/vetor:backlog\` (\`backlog\`) — propõe issues a partir de gaps do código/docs.
- \`/vetor:coordinator\` (\`coordinator\`) — orquestra workers paralelos em worktrees isolados para issues do backlog.
- \`/vetor:worktree-create\` (\`worktree-create\`) — cria um worktree isolado para uma issue.
- \`/vetor:fix\` (\`fix\`) — itera build/test até verde num worktree existente.
- \`/vetor:design\` (\`design\`) — setup de Design System, handoff de protótipos e loop de autocorreção visual de UI.
- \`/vetor:ship\` (\`ship\`) — pipeline headless de entrega (testes, push, PR draft, CI, merge, sync root e cleanup).
- \`/vetor:guardian\` (\`guardian\`) — auditoria e auto-fix de integridade (JSONs, migrations, worktrees, status files, containers).
- \`/vetor:stack-practices\` (\`stack-practices\`) — detecta frameworks da stack e gera regras de melhores práticas (Context7).
- \`/vetor:architecture-review\` (\`architecture-review\`) — survey de dívida arquitetural, hot spots e deletion test.
- \`/vetor:3d-production\` (\`3d-production\`) — portable 3D production workflow (brief, visual checkpoints, validation), without requiring Blender MCP.
- \`/vetor:blender-authoring\` (\`blender-authoring\`) — Blender scenes through reproducible Python scripts (inspection, spec, preview, GLB).
- \`/vetor:asset-validation\` (\`asset-validation\`) — static glTF/GLB validation (structure, references, budgets), without Blender.
- Agentes \`code-review\` e \`issue-worker\` — usados internamente pelos comandos acima.

Detalhes de cada skill: \`skills/<nome>/SKILL.md\` no plugin.`;

if (import.meta.main) {
  const path = Deno.args[0];
  if (!path) {
    console.error("uso: inject-capabilities-doc.ts <caminho-do-arquivo>");
    Deno.exit(1);
  }
  const result = injectBlock(path, CAPABILITIES_BODY);
  console.log(JSON.stringify({ path, result }));
}

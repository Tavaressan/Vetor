#!/usr/bin/env bash
# Tabela de monitoramento do coordinator, construída de fontes externas
# (status files + git worktree list) — não de estado em memória. Pode rodar no root
# ou de dentro de qualquer worktree (issue #339).
#
# Uso: vetor-status.sh
# Saída: tabela markdown com uma linha por worker: o status file em .claude/vetor/status/ ou, quando
#        ele não existe/é mais antigo, o fallback <worktree>/.claude/vetor-status.md (issue #540;
#        empate de mtime -> o do root vence). Worktree em detached HEAD (rebase, checkout de SHA) não
#        tem linha "branch" no porcelain e, portanto, não tem fallback lido (nem conta como ativo).
#        Worktree correspondente removido manualmente -> "cancelled (worktree removed)".
#        Worktree recém-despachado -> "aguardando worktree" (issue #347).
#        Worktree sem status file -> ⚠️ WARNING (possível falha anômala, issue #72).
#
# Latência (issue #515):
#  - Todo git roda com --no-optional-locks, para não disputar o index.lock com workers em paralelo.
#  - O gh só é chamado se algum status file está GREEN ou PR_STAGED, e a listagem fica em cache de
#    PR_CACHE_TTL segundos em <root>/.claude/vetor/cache/pr-list-cache.txt (nunca versionado: o
#    diretório se auto-ignora). Consequência: a anotação "(já mergeado via #N)" pode atrasar até
#    PR_CACHE_TTL segundos depois do merge; é só exibição — vetor-merge.sh consulta o gh direto.

set -uo pipefail

# TTL do cache da listagem de PRs, em segundos.
PR_CACHE_TTL=15

# Resolve o root do repositório principal (suporta execução de dentro de worktrees — issue #339)
# Usa --no-optional-locks para evitar atritos de index.lock com subagentes paralelos
REPO_ROOT=$(git --no-optional-locks worktree list --porcelain 2>/dev/null | head -1 | sed 's/^worktree //')
if [ -z "$REPO_ROOT" ]; then
  REPO_ROOT=$(git --no-optional-locks rev-parse --show-toplevel 2>/dev/null || echo ".")
fi

STATUS_DIR="${REPO_ROOT}/.claude/vetor/status"

# Branch principal (main worktree) — excluída da lista de workers ativos.
default_branch=$(git --no-optional-locks worktree list --porcelain 2>/dev/null | sed -n '3s#^branch refs/heads/##p')
if [ -z "$default_branch" ]; then
  default_branch=$(git --no-optional-locks symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##' || git --no-optional-locks symbolic-ref --short HEAD 2>/dev/null || echo "")
fi

# Branches com worktree ativo (workers), sanitizadas com a mesma convenção dos status files (/ -> -).
# Exclui a branch principal do repositório.
# Issue #690: só worktrees de workers (`*/.claude/worktrees/*`, inclusive os criados sob um worktree do ambiente) contam; worktrees do ambiente (ex.: Orca)
# ficam fora de .claude/worktrees e não são falha anômala de worker.
active=$(git --no-optional-locks worktree list --porcelain 2>/dev/null | awk '
  /^worktree / { keep = (index(substr($0, 10), "/.claude/worktrees/") > 0) }
  /^branch refs\/heads\// && keep { sub(/^branch refs\/heads\//, ""); print }' | tr '/' '-' | grep -v "^${default_branch}$")

# Issue #502 (RF-06): worktrees pré-aquecidos ainda sem dono não têm status file até o dispatch — o
# prewarm-worktrees.ts lista as branches deles (já sanitizadas) neste arquivo; não são falha anômala.
pending_file="${REPO_ROOT}/.claude/vetor/prewarm-pending.txt"
alertable="$active"
if [ -s "$pending_file" ]; then
  alertable=$(printf '%s\n' "$active" | grep -vxF -f "$pending_file")
fi

# Issue #540: workers isolados (isolation: "worktree") podem ter a escrita em <root>/.claude/vetor/status/
# recusada pela plataforma e gravar só o fallback <worktree>/.claude/vetor-status.md. Para não exigir
# que o coordinator copie o fallback à mão, cada worktree ativo contribui com o fallback quando o
# status file do root não existe ou é mais antigo; em empate (mesmo mtime) o do root vence.
file_mtime() {
  stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null || echo 0
}

# Entradas "nome<TAB>arquivo<TAB>origem" (origem: root | fallback), uma por worker.
TAB=$(printf '\t')
entries=""
if [ -d "$STATUS_DIR" ]; then
  for f in "$STATUS_DIR"/*.md; do
    [ -f "$f" ] || continue
    entries="${entries}$(basename "$f" .md)${TAB}${f}${TAB}root
"
  done
fi

wt_path=""
while IFS= read -r line; do
  case "$line" in
    "worktree "*) wt_path="${line#worktree }" ;;
    "branch refs/heads/"*)
      fb="${wt_path}/.claude/vetor-status.md"
      b=$(printf '%s' "${line#branch refs/heads/}" | tr '/' '-')
      if [ "$b" != "$default_branch" ] && [ -f "$fb" ]; then
        cur=$(printf '%s\n' "$entries" | awk -F"$TAB" -v n="$b" '$1 == n { print $2; exit }')
        if [ -z "$cur" ]; then
          entries="${entries}${b}${TAB}${fb}${TAB}fallback
"
        elif [ "$(file_mtime "$fb")" -gt "$(file_mtime "$cur")" ]; then
          entries=$(printf '%s\n' "$entries" | awk -F"$TAB" -v n="$b" '$1 != n')
          entries="${entries}
${b}${TAB}${fb}${TAB}fallback
"
        fi
      fi
      ;;
  esac
done < <(git --no-optional-locks worktree list --porcelain 2>/dev/null)
entries=$(printf '%s\n' "$entries" | sed '/^$/d')

# Lista de PRs (headRefName=número=estado) via gh CLI. Só serve para anotar status file
# GREEN/PR_STAGED, então sem nenhum deles o gh nem é chamado (issue #515: durante a fase de código
# a chamada de rede era latência pura).
prs=""
needs_prs=0
if [ -n "$entries" ]; then
  # Loop em vez de xargs: `xargs -d` é extensão GNU e não existe no BSD xargs (macOS).
  while IFS= read -r ef; do
    if grep -Eq '^Status: *(GREEN|PR_STAGED)' -- "$ef" 2>/dev/null; then
      needs_prs=1
      break
    fi
  done < <(printf '%s\n' "$entries" | cut -f2)
fi
if [ "$needs_prs" -eq 1 ]; then
  cache_dir="${REPO_ROOT}/.claude/vetor/cache"
  cache_file="${cache_dir}/pr-list-cache.txt"
  now_epoch=$(date +%s 2>/dev/null || echo 0)
  use_cache=0

  if [ -f "$cache_file" ]; then
    # GNU stat (Linux, Git Bash) aceita -c %Y; o stat BSD (macOS) só -f %m.
    cache_mtime=$(stat -c %Y "$cache_file" 2>/dev/null || stat -f %m "$cache_file" 2>/dev/null || echo 0)
    case "$cache_mtime" in '' | *[!0-9]*) cache_mtime=0 ;; esac
    cache_age=$((now_epoch - cache_mtime))
    if [ "$cache_age" -ge 0 ] && [ "$cache_age" -lt "$PR_CACHE_TTL" ]; then
      use_cache=1
    fi
  fi

  if [ "$use_cache" -eq 1 ]; then
    prs=$(cat "$cache_file" 2>/dev/null || echo "")
  else
    prs=$(gh pr list --state all --json headRefName,number,state -q '.[] | "\(.headRefName | gsub("/"; "-"))=\(.number)=\(.state)"' 2>/dev/null || echo "")
    if [ -n "$prs" ] && mkdir -p "$cache_dir" 2>/dev/null; then
      # Diretório que se auto-ignora: o .gitignore do projeto-alvo pode não cobrir .claude/vetor/cache/.
      [ -f "$cache_dir/.gitignore" ] || printf '*\n' > "$cache_dir/.gitignore" 2>/dev/null || true
      printf '%s\n' "$prs" > "$cache_file" 2>/dev/null || true
    fi
  fi
fi

echo "## Status — $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo

if [ -z "$entries" ]; then
  # Sem status files — verificar se há worktrees ativos sem status (falha anômala)
  if [ -n "$alertable" ]; then
    echo "⚠️ **ALERTA: worktrees ativos sem status file (possível falha anômala — issue #72):**"
    echo
    echo "| Worker (branch) | Status | Worktree |"
    echo "|---|---|---|"
    while IFS= read -r branch; do
      echo "| $branch | ⚠️ SEM STATUS FILE | ativo |"
    done <<< "$alertable"
    echo
  else
    echo "(nenhum status file em $STATUS_DIR)"
  fi
  exit 0
fi

echo "| Worker (branch) | Status | Iteração | Última ação | Worktree |"
echo "|---|---|---|---|---|"

# Rastrear branches que já apareceram em status files (compatível com bash 3.2)
seen_branches=""
# Decision Inbox (issue #500): workers SUSPENDED, uma linha "- <branch>: <Blocked on>" cada.
suspended=""

while IFS="$TAB" read -r name f origin; do
  [ -z "$name" ] && continue
  status=$(sed -n 's/^Status: *//p' "$f" | head -1 | tr -d '\r')
  iter=$(sed -n 's/^Iteration: *//p' "$f" | head -1 | tr -d '\r')
  last=$(sed -n 's/^Last action: *//p' "$f" | head -1 | tr -d '\r')

  # Issue #156: o orçamento de 5 iterações não é enforced por hook — destaca na tabela quando o
  # agente estourou (N > 5), sinal de que deveria ter registrado BLOCKED_WAITING/FAILED_MAX_ITERATIONS
  # em vez de continuar sozinho.
  iter_n=$(printf '%s' "$iter" | sed -n 's#^\([0-9][0-9]*\)/.*#\1#p')
  if [ -n "$iter_n" ] && [ "$iter_n" -gt 5 ]; then
    iter="⚠️ ${iter}"
  fi
  if printf '%s\n' "$active" | grep -qx "$name"; then
    wt="ativo"
    [ "$origin" = "fallback" ] && wt="ativo (status via fallback do worktree)"
  else
    # Issue #347: status recém-criado pelo coordinator antes do harness criar o worktree
    if [ "$status" = "RUNNING" ] && { [ -z "$iter_n" ] || [ "$iter_n" -le 1 ]; }; then
      wt="aguardando worktree"
    elif [ "$status" = "EJECTED" ]; then
      # Issue #501: a ejeção graciosa limpa o worktree de propósito; a branch é preservada.
      wt="ejetado (worktree removido; branch preservada)"
    else
      wt="cancelled (worktree removed)"
    fi
  fi
  seen_branches="${seen_branches}${name}
"

  if [ "$status" = "SUSPENDED" ]; then
    blocked_on=$(sed -n 's/^Blocked on: *//p' "$f" | head -1 | tr -d '\r')
    suspended="${suspended}- ${name}: ${blocked_on:-?}
"
  fi

  if { [ "$status" = "GREEN" ] || [ "$status" = "PR_STAGED" ]; } && [ -n "$prs" ]; then
    pr_info=$(printf '%s\n' "$prs" | grep "^${name}=" | head -1 || echo "")
    if [ -n "$pr_info" ]; then
      pr_num=$(printf '%s\n' "$pr_info" | cut -d'=' -f2)
      pr_state=$(printf '%s\n' "$pr_info" | cut -d'=' -f3)
      if [ "$pr_state" = "OPEN" ]; then
        status="${status} (PR #${pr_num} aberta)"
      elif [ "$pr_state" = "MERGED" ]; then
        status="${status} (já mergeado via #${pr_num})"
      fi
    fi
  fi

  echo "| $name | ${status:-?} | ${iter:--} | ${last:--} | $wt |"
done <<< "$entries"

# Notificação não-bloqueante (issue #500): não interrompe o loop de monitoramento do coordinator.
if [ -n "$suspended" ]; then
  echo
  echo "🔔 **Decision Inbox — decisões aguardando (workers SUSPENDED; a vaga no teto N já foi liberada):**"
  echo
  printf '%s' "$suspended"
fi

# Detectar worktrees ativos sem nenhum status file (possível falha anômala — issue #72)
missing_status=""
while IFS= read -r branch; do
  if ! printf '%s\n' "$seen_branches" | grep -qx "$branch"; then
    missing_status="${missing_status}${branch}
"
  fi
done <<< "$alertable"

if [ -n "$missing_status" ]; then
  echo
  echo "⚠️ **ALERTA: worktrees ativos sem status file (possível falha anômala — issue #72):**"
  echo
  echo "| Worker (branch) | Status | Worktree |"
  echo "|---|---|---|"
  while IFS= read -r branch; do
    [ -z "$branch" ] && continue
    echo "| $branch | ⚠️ SEM STATUS FILE | ativo |"
  done <<< "$missing_status"
fi

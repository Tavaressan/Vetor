# Delegação — Copilot, Cursor, Qwen e Kiro

> Lida só quando `copilot`, `cursor-agent`, `qwen` ou `kiro-cli` é o runtime selecionado em
> `delegate-to-runtime.md` §2. Flags lidas do `--help` de cada CLI (Copilot CLI 1.0.124,
> cursor-agent 2026.12.10, Qwen Code 0.29.8, kiro-cli 3.8.2), sem chamada a modelo.

**Nenhum dos quatro tem stdin confirmado (Copilot e Kiro falharam no teste de eco; Cursor e Qwen não autenticados)** (regra de `delegate-to-runtime.md` §1): nenhum serve às tarefas via
pipe de `delegate-tasks.md` até o teste de eco passar. Embuta o conteúdo no argumento do prompt ou siga
inline. Em todos, **não passe flags que liberam tudo** (`--allow-all`, `--yolo`, `-f`, `-a`): o runtime só
rascunha, e quem escreve em disco é o agente.

## Copilot (`copilot`)

- **Invocação:** `copilot -p "<prompt>" -s --no-ask-user`. `-p` roda um prompt único e sai; `-s` imprime
  só a resposta; `--no-ask-user` impede que ele pare para perguntar.
- Sem `--allow-all*`/`--allow-tool`, ferramentas sem permissão prévia não rodam em modo não interativo.
  Use `--deny-tool` para vetar o que não deve rodar. `copilot help permissions` documenta os padrões.
- **Teste real (Copilot CLI 1.0.124, 2026-12-11):** `copilot -p "Reply with exactly: OK" -s --no-ask-user`
  devolveu `OK` (exit 0). O teste de eco de stdin **falhou**: `echo "<marcador>" | copilot -p "..." -s
  --no-ask-user` saiu com 1 e "No response was returned" na 1ª tentativa e, na 2ª, com 0 e saída vazia.
  Stdin segue **não confirmado** (e inutilizável por enquanto); o caso "exit 0 sem saída" é o que
  `delegate-to-runtime.md` §3 trata como falha, com fallback inline. Embuta o conteúdo no argumento.
- Cada chamada consome a cota do plano Copilot do usuário; delegue só o que compensa.

## Cursor (`cursor-agent`)

- **Invocação:** `cursor-agent -p --mode ask "<prompt>"`. `--mode ask` é o modo de perguntas e respostas
  sem edição; `--mode plan` é somente leitura. Sem `--mode`, `-p` tem acesso a todas as ferramentas,
  inclusive escrita e shell: **sempre passe `--mode ask`** (ou `plan`).
- `--output-format text` (padrão) basta; `json` só se for parsear.
- **Teste de eco (2026-12-11):** não executado, o CLI saiu com exit 1 pedindo `agent login`/`CURSOR_API_KEY`.
  Sem autenticação, stdin segue não confirmado.

## Qwen Code (`qwen`)

- **Invocação:** `qwen "<prompt>"` (prompt posicional, one-shot). `-p` está deprecado.
- O help diz que o prompt é anexado ao stdin quando há stdin, mas isso não foi confirmado
  empiricamente aqui. Não passe `--yolo` nem desligue o sandbox.
- **Teste de eco (0.29.8, 2026-12-11):** não executado, exit 1 com "No auth type is selected". Sem
  autenticação configurada, stdin segue não confirmado.

## Kiro (`kiro-cli`)

- **Invocação:** `kiro-cli chat --no-interactive "<prompt>"`, sem `--trust-all-tools`/`-a`. Sem trust,
  ferramentas que pedem permissão não rodam sem usuário. Para forçar só leitura: `--trust-tools=` (vazio
  confia em nenhuma).
- **Teste de eco (kiro-cli 3.8.2, 2026-12-11): stdin NÃO é consumido.** `echo "<marcador>" | kiro-cli chat
  --no-interactive "..."` saiu com 0 e respondeu que não recebeu nenhum marcador por stdin. É o caso que
  a regra do stdin descreve (exit 0 com resposta plausível sobre input que nunca chegou), e o §3 não o
  detecta: **nunca use o Kiro nas tarefas via pipe**; embuta o conteúdo no argumento.

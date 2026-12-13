# Marcador de placeholder: `VETOR-PLACEHOLDER(#N)`

Um placeholder intencional (stub, texto provisório, dado fictício que uma issue posterior vai
substituir) leva o marcador `VETOR-PLACEHOLDER(#N)`, onde `N` é a issue que o removerá. Spec:
`docs/specs/skeleton-first-tracked-placeholders.md` (RF-02, RF-03).

## Forma aceita

Exatamente `VETOR-PLACEHOLDER(#<número>)`, opcionalmente seguido de uma descrição livre. Pode ficar em
comentário de código ou em texto (Markdown, scripts, JSON de conteúdo).

```
// VETOR-PLACEHOLDER(#13) trocar pelo cálculo real de frete
```

Rejeitados: `VETOR-PLACEHOLDER` sem número, `VETOR-PLACEHOLDER(#abc)`, `VETOR-PLACEHOLDER(13)`.

## Regras

- O worker que implementa uma issue de esqueleto marca cada placeholder listado nos critérios de
  aceitação.
- O worker que refina (a issue `N`) remove o marcador `VETOR-PLACEHOLDER(#N)` do próprio trabalho.

## Checagem no `ship --prepare`

`vetor-checks.sh placeholder-scan <base> [--closes N,N]` roda no `prepare`, ao lado do `debug-scan`,
e falha (exit 1) listando arquivo, linha e issue quando:

- o diff adiciona um marcador sem número, ou de issue inexistente ou fechada;
- a árvore rastreada (`git grep`) tem marcador de uma issue que o PR fecha.

Marcadores de issues abertas e alheias ao PR passam. Há no máximo uma consulta `gh` por issue
distinta. Sem `gh`, ou com falha de rede, o estado é pulado com aviso e só a forma é checada; marcador
malformado é sempre rejeitado. Os arquivos que documentam o marcador (este, a spec, `issue-worker.md`
e os scripts de checagem) ficam fora da busca.

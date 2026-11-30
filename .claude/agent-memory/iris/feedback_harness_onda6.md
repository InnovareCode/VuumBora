---
name: feedback-harness-onda6
description: Receitas da QA da onda 6 do admin (27/11/2026) — npm ci só de 3 workspaces (170 MB), API falsa com cookie por contexto para rodar os 3 motores em paralelo, contraste pela pilha real (elementsFromPoint), mutate.mjs com restauração por git, sondas da Lyra sem tocar na galeria dela
metadata:
  type: feedback
---

Contexto: [[project-onda6-admin-qa]]. Base reaproveitada: [[feedback-harness-d7]].

**Disco cheio: instale só o admin.** `npm ci -w @vuumbora/admin -w @vuumbora/api-client -w @vuumbora/domain`
na worktree = 170 MB em 20 s (o monorepo inteiro tem Expo/RN). Só `-w @vuumbora/admin` NÃO basta: o
`test/documentReviewContract.test.ts` e o `tsconfig.contract.json` importam `@vuumbora/api-client`, que o
`package.json` do admin não declara (funciona no CI só por içamento do workspace inteiro).
**Why:** a máquina estava com 8 GB livres. **How to apply:** toda QA só do admin.

**Rodar os 3 motores em paralelo contra a API falsa REAL:** estado global (`ctl.role`) faz um motor pisar no
outro. Solução que funcionou: sobrescritas por cookie do contexto (`iris_role`, `iris_signed`, `iris_mode`
`caminho|slow/empty/error`, `iris_2fa`, `iris_ctx`) — cookie de `localhost` vale para as duas portas; login e
logout respondem com `Set-Cookie`. `/__log?ctx=` conta pedidos só daquele contexto (prova "seta não chama a
API, Enter chama 1"). Arquivo: `scratchpad/pw/iris-o6/servers.mjs` (portas e `/__ctl` iguais aos da D7, então
`iris-d7-http.mjs` roda contra ele sem mudança — mas SOZINHO, porque `__reset` zera o estado de todos).

**Contraste independente do da Lyra:** compor a pilha real de pintura no ponto do texto
(`document.elementsFromPoint` a partir do nó de texto via Range), não só a cadeia de ancestrais; cair para
ancestrais quando o elemento está coberto ou tem `pointer-events:none`. A mutação de placeholder `/70` mediu
exatamente 3,22:1, o número que a Lyra anotou no comentário do código: prova de que o alpha está composto.

**h1 "único":** contar só o que está na árvore de acessibilidade (sem `display:none`/`aria-hidden`/`inert`
em ancestral). Assim um 2º h1 escondido abaixo de `lg` não dá falso FAIL a 390 e dá FAIL real a 1280.

**Mutação:** `iris-o6/mutate.mjs <id>` falha se o trecho não existir; `restore` faz `git checkout` e EXIGE
`git diff` vazio. O vite dev (mock) pega a mudança sozinho (esperar ~2 s). Para o modo http, rebuild.

**Sondas da Lyra contra mutantes:** rode `onda6/mock.mjs` com `BASE=` (porta minha), `GALERIA=` e `SHOTS=`
apontando para pasta MINHA — o padrão grava por cima da galeria que ela entrega ao dono.

**WebKit no Windows** desenha a Plus Jakarta Sans fina (títulos e abas sem negrito). É do motor
(Playwright WinCairo), não da onda; peso computado continua 700/900. Não reprovar por isso.

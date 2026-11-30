---
name: feedback-boxshadow-inset-confirma-ring-inset-sem-pixel
description: para confirmar que um anel de foco é ring-inset (Tailwind) de verdade, getComputedStyle(el).boxShadow basta -- a palavra "inset" aparece na string; só o CONTRASTE do anel exige pixel real
metadata:
  type: feedback
---

**Diferença importante com [[feedback-contraste-de-anel-so-por-pixel-real]]:** aquela regra vale para CONTRASTE
(cor do traço contra o fundo atrás dele) — aí `getComputedStyle` subindo ancestrais erra porque o fundo real depende
de onde o anel fica desenhado na tela (dentro ou fora da caixa). Mas para confirmar SE o anel é `inset` ou "outside"
(a props que decide se ele pode ser cortado na borda da viewport), basta ler `getComputedStyle(elementoFocado).boxShadow`
no próprio elemento (sem subir ancestral nenhum) — a string trái "inset" explícito quando o Tailwind aplica
`focus-visible:ring-inset`. Verificado no QA do F1 (30/11/2026, `UsersPage`/`DocumentReviewQueuePage`/
`DriverApplicationsListPage`): `rgb(110, 168, 255) 0px 0px 0px 2px inset` nos botões corrigidos, sem "inset" na
versão antiga.

**Como aplicar:** Tab real até o elemento (Playwright), `getComputedStyle(document.activeElement).boxShadow`,
procurar a palavra `inset`. Rápido, sem precisar de screenshot — mas não substitui o pixel real quando a pergunta é
CONTRASTE, só quando é "o anel está por dentro ou por fora da caixa".

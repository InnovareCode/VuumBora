---
name: feedback-geometria-scroll-vs-overflow
description: ao medir geometria à mão (fora de tools/qualidade-tela), copiar a regra da sonda oficial — overflow vertical em tela com AppShell scroll é normal, só overflow horizontal e "CTA fora da viewport sem rolar" contam como achado
metadata:
  type: feedback
---

Escrevi um script manual (Playwright) para medir telas fora de `screens.config.mjs` (P02c/código, P02d/e) na onda 1
e, na primeira versão, marquei qualquer elemento cujo `getBoundingClientRect().bottom > viewport.height` como "fora
da viewport" — isso deu falso positivo enorme (5-10 elementos por tela) em toda tela com `AppShell scroll`, porque
rolar verticalmente é o comportamento ESPERADO do React Native Web, não um bug.

**Regra certa (copiada de `tools/qualidade-tela/lib/probes/geometria.mjs`, G-09):** só overflow HORIZONTAL conta
(`r.right > vw+1 || r.left < -1`) — vertical é normal. G-11 (CTA visível sem rolar) é um indício separado: pega o
maior `<button>`/`role=button` da tela e testa `rect.top >= 0 && rect.bottom <= viewportHeight`, não
`scrollHeight`.

**Como not perceber o erro antes de reportar:** rodar a mesma tela numa versão JÁ APROVADA (linha de base) com o
script errado — se ela também "reprova", o script está errado, não a tela. Foi assim que pesquei o próprio erro
antes de incluir no veredito.

Ver [[project-portao-onda1-telas-de-entrada]].

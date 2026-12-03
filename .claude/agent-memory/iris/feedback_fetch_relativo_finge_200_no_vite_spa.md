---
name: feedback-fetch-relativo-finge-200-no-vite-spa
description: fetch('/v1/admin/...') de dentro de uma pagina Vite sem baseURL absoluto bate no fallback SPA do Vite (200, HTML) em vez de 404/403 — quase virou achado falso de seguranca
metadata:
  type: feedback
---

Ao tentar provar que o backend bloqueia um admin sem papel (403 real, não só a tela escondendo o menu), chamei
`fetch('/v1/admin/users', {credentials:'include'})` de dentro da página do admin (Vite dev server). Deu
`200`. Quase reportei como vazamento de permissão (GET liberado pra todo papel). Era falso: o caminho é
RELATIVO, resolve contra a origem da PÁGINA (a porta do Vite, não a da API), e o Vite serve o fallback de SPA
(`index.html`, `200`) pra qualquer rota desconhecida — não é a API respondendo, é o dev server mentindo que
"achou" a rota.

**Por quê:** nesta QA a API (3199) e o admin (4397) rodam em origens diferentes de propósito (ambiente ad-hoc
isolado, sem tocar no `.env.local` do Vega). `fetch` relativo nessas condições SEMPRE aponta pro app, nunca
pra API — mesmo que o app em produção normalmente leia a mesma origem.

**Como evitar:** ao provar comportamento de rede de dentro de uma página via `page.evaluate`, usar sempre a
URL ABSOLUTA da API (a mesma `baseUrl` que o `http-adapter` do app usa), nunca caminho relativo — e, melhor
ainda, usar o MESMO fluxo que a tela usaria (deixar a própria SPA fazer a chamada, por exemplo navegando pra
`/users` logado como o papel sem acesso, e inspecionar a resposta real via listener de `response`) em vez de
"simular" a chamada à mão. Corrigi reescrevendo com a URL absoluta (`http://localhost:3199/...`) e só então o
403 genuíno apareceu. Ver [[project-portao-l5-padrao-layout-admin-qa]].

**Como aplicar:** sempre que for provar "o backend bloqueia X", chamar com a origem absoluta da API (ou deixar
o próprio app fazer a chamada) — nunca com caminho relativo de dentro de uma SPA servida por dev server com
fallback de rota.

---
name: feedback_teste_render_mini_dom_admin
description: apps/admin renderiza componentes no `node --test` com um DOM mínimo próprio (sem jsdom no monorepo) — react-dom/client + act, efeitos e cliques reais. Pega `useEffect` indevido que teste de porta não pega. Armadilhas do shim.
metadata:
  type: feedback
---

Criado na correção da D7 (27/11/2026) porque um `useEffect` que pedia a URL do documento na montagem passou
por 54 testes que só chamavam a porta. jsdom/happy-dom/testing-library NÃO existem no monorepo, e instalar mexe
no `package-lock.json` (fora da zona do admin).

**Peças:** `apps/admin/test/helpers/miniDom.ts` (nós, atributos, estilo, foco, eventos captura/borbulha),
`render.ts` (`render/click/type/button/findAll/flush` com `act`), `fakeApi.ts` (porta falsa que conta chamadas,
`auth.me` para o `AuthProvider` de verdade), `register-css.mjs` (`registerHooks` stubando `*.module.css`;
cai em `register` em Node < 22.15). `ApiProvider` aceita `api` injetada (só teste). Testes em `.ts` com
`createElement` (o glob é `test/*.test.ts`); passe `children` NAS PROPS (senão o tsc reclama do overload).

**Armadilhas do shim (cada uma custou uma rodada):**
- `import './helpers/miniDom'` tem de ser o PRIMEIRO import do teste: react-dom decide `canUseDOM` ao carregar,
  e o `react-router-dom` importa react-dom.
- `'oninput' in document` tem de ser true, senão o React usa o polyfill por foco e `onChange` de textarea não dispara.
- Atributo HTML sem diferenciar maiúsculas (React manda `referrerPolicy`).
- `type`/`value` de `<input>` o React põe como PROPRIEDADE, não atributo — ache o rádio por `el.type`.
- Não é navegador: layout, contraste e foco visível continuam no Playwright.

**Prova de que o teste presta:** rodei contra o código antigo (git show) e contra a mutação da Íris — falharam
7 e 3 casos; os de rede (comportamento que já era certo) passaram nos dois.

**Onda 6 (27/11/2026):** `register-css.mjs` também troca import de imagem (`.png/.svg/...`) pelo nome do arquivo —
sem isso, qualquer componente com a `BrandLogo` quebra o teste com `ERR_UNKNOWN_FILE_EXTENSION`. Tecla no shim:
`Object.assign(new MiniEvent('keydown', { bubbles: true, cancelable: true }), { key: 'ArrowRight' })` — o React lê
`nativeEvent.key`. `tabIndex` o React grava como ATRIBUTO (`getAttribute('tabindex')`). Exemplo: `test/filterTabs.test.ts`.

---
name: feedback_bootstrap_sessao_mock_qualidade_tela
description: Como capturar/testar uma tela atrás de Stack.Protected (precisa de sessão) com Playwright, sem perder a sessão num reload — útil pra qualquer tela de (app), não só P03/P04.
metadata:
  type: reference
---

**ATUALIZADO (C9c, 02/12/2026): a ferramenta oficial JÁ bootstrapa sessão — não reinvente.**
Desde `auth-bootstrap.mjs` (onda 2, 3 ressalvas do portão), `cli.mjs capturar`/`abrirTela`
chamam `garantirSessaoEDestino` sozinhos: toda tela de `apps/<app>/app/(app)` (atrás de
`Stack.Protected`) é alcançada SEM eu escrever register/verifyEmail/login à mão. O jeito mais
barato de medir algo ad hoc (fora de `cli.mjs capturar`, ex.: provar um ERRO específico que a
matriz de `screens.config.mjs` não cobre) é importar os módulos da ferramenta DIRETO, por
caminho absoluto (`pathToFileURL`, `import()` dinâmico — `import('C:/...')` cru falha com
`ERR_UNSUPPORTED_ESM_URL_SCHEME` no Windows):

```js
import { pathToFileURL } from 'node:url';
const TOOL = 'C:/Projetos/Web/Vuumbora/tools/qualidade-tela';
const toFileUrl = (p) => pathToFileURL(p).href;
const { getChromium } = await import(toFileUrl(TOOL + '/lib/browsers.mjs'));
const { iniciarServidorDev } = await import(toFileUrl(TOOL + '/lib/dev-server.mjs'));
const { abrirTela } = await import(toFileUrl(TOOL + '/lib/abrir-tela.mjs'));
```

Isola a porta ANTES do import de `dev-server.mjs` (`process.env.QUALIDADE_TELA_PORTA_PASSAGEIRO = '8291'`
— lida em runtime dentro de `porta()`, então só precisa estar setada antes da CHAMADA de
`iniciarServidorDev`, não antes do `import`). Depois: `iniciarServidorDev('passageiro', {timeoutMs})`
→ `getChromium().launch()` → `abrirTela({ browser, baseUrl: server.url, tela: {app, rota}, estado:
'padrao', tamanho })` — devolve `{ context, page, fechar }` já com a sessão mock criada, logada, e
navegada até `tela.rota`, e já esperou o conteúdo montar. Pra mais de um passo na MESMA sessão (ex.:
testar um 2º e um 3º cenário da mesma tela), reusar a `page` e navegar por `pushState`+`popstate`
(NUNCA `page.goto` de novo — a sessão só vive em memória da página, `page.goto` zera):

```js
await page.evaluate((rota) => {
  window.history.pushState({}, '', rota);
  window.dispatchEvent(new PopStateEvent('popstate'));
}, '/historico-detalhe?id=outro-id');
await page.waitForFunction(() => !!document.querySelector('[data-testid="..."]'), null, { timeout: 10000 });
```

`window.__vuumboraIdentity`/`__vuumboraRide`/etc. (ganchos `__DEV__ && Platform.OS==='web'`) seguem
disponíveis em `page.evaluate` pra fabricar estado que a UI sozinha não produziria (ex.: criar e
avançar uma corrida até uma fase específica via `window.__vuumboraRide.port`/`.control`, ver
[[project_c9c_comprovante_receipt_endpoint]]). Sempre fechar com `browser.close()` + `server.close()`
no `finally` — confirmei com `netstat` que a porta isolada volta pra `TIME_WAIT` (sem `LISTENING`
sobrando) depois disso.

Ver também: [[feedback_qualidade_tela_saida_compartilhada_entre_agentes]] — `.saida` é
compartilhada entre quem roda a ferramenta ao mesmo tempo.

---
name: feedback-harness-c9-devphase-e-navegacao-spa
description: receitas da QA C9 — page.goto() mata a sessao mock (so memoria), pushState+popstate resolve; CDP pra tel:; e o padrao recorrente dos buracos em useDevRidePhaseOverride.ts
metadata:
  type: feedback
---

- **`page.goto()` destrói a sessão do passageiro (identity mock web é SÓ memória).** Depois de
  logar via `window.__vuumboraIdentity` (register+verifyEmail código `123456`+login), qualquer
  `page.goto()` subsequente é reload cheio e volta pra `/boas-vindas`. Navegar DENTRO da sessão
  com `page.evaluate(() => { history.pushState({}, '', '/rota?query'); dispatchEvent(new
  PopStateEvent('popstate')); })` — o expo-router escuta isso como back/forward do navegador e
  troca de tela sem perder a sessão em memória. Vale pra qualquer app desta squad no modo mock web.
- **`RegisterInput` exige `privacyAccepted`/`termsVersion`/`privacyVersion`** (não só
  `termsAccepted`) — pegar de `identity.legalCurrent()` antes de registrar, senão `409
  consent_required`.
- **Playwright só está disponível via cache do npx** neste ambiente
  (`%LOCALAPPDATA%\npm-cache\_npx\<hash>\node_modules\playwright`, achar com um loop de `for d in
  .../_npx/*/node_modules/playwright`), não como dependência do projeto. Em ESM, importar com
  `createRequire(import.meta.url)` — import dinâmico de um pacote CJS devolve o shape errado
  (`chromium` fica dentro de `default`, não no topo). Chromium/Firefox/WebKit já ficam cacheados em
  `%LOCALAPPDATA%\ms-playwright`.
- **Prova de `tel:` sem log de console**: CDP `Page.enable` + `Page.frameRequestedNavigation`
  (`reason: 'scriptInitiated'`, `url: 'tel:190'`) — confirma [[feedback-harness-onda4]]. Pra provar
  ORDEM (discador x chamada em paralelo), monkeypatch o método real do `safetyPort`/porta exposta
  via gancho de QA (ver abaixo) pra cronometrar com `Date.now()` e comparar com o timestamp do
  evento CDP.
- **Gancho de QA temporário em módulo singleton**: quando a tela não expõe a store/porta pro
  `window` (mesmo padrão de `__vuumboraIdentity`/`__vuumboraGeo`), é legítimo acrescentar
  `if (__DEV__) globalThis.__algumaCoisaQA = objetoReal;` temporariamente pra inspecionar/
  monkeypatchar de verdade (nunca mockar) — só reverter com `git checkout --` no arquivo antes de
  entregar. Precisa reiniciar o Metro (`CI=1`) depois de editar: o gancho é side-effect de módulo,
  fast refresh não garante reaplicar.
- **Padrão de bug recorrente em `useDevRidePhaseOverride.ts`**: toda vez que um `case` desse
  `switch` precisa que o MOCK (não só a store local) reflita o estado pra alguma chamada real
  funcionar depois (`rate()`, `request()`, etc.), e alguém adiciona/corrige isso só no `case` que
  motivou a mudança, esquece de replicar nos `case`s vizinhos. Aconteceu 2x no mesmo commit
  (`completed` corrigido, `failed` não; e `completed` nem chama `setDriverSummary`). Da próxima
  vez que esse arquivo for tocado, conferir os `case`s TODOS, não só o que o commit visava.

Ver [[project-c9-p07-p10-qa]].

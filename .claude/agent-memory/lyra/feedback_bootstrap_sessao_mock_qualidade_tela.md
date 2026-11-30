---
name: feedback_bootstrap_sessao_mock_qualidade_tela
description: Como capturar/testar uma tela atrás de Stack.Protected (precisa de sessão) com Playwright, sem perder a sessão num reload — útil pra qualquer tela de (app), não só P03/P04.
metadata:
  type: reference
---

`tools/qualidade-tela/cli.mjs capturar` ainda NÃO bootstrapa sessão (mesmo gap documentado
para a M05 em `screens.config.mjs`). Toda tela de `apps/<app>/app/(app)` fica atrás de
`Stack.Protected` — navegar direto pela rota com Playwright cai na tela de boas-vindas.

**Caminho que funciona (script ad hoc, fora da ferramenta oficial — não editei `capture.mjs`
pra não colidir com outro agente mexendo no mesmo arquivo):**

1. `page.goto(baseUrl + '/boas-vindas')`, esperar o bundle montar.
2. `page.evaluate(async () => { const id = window.__vuumboraIdentity; ... })` — register (com
   `legalCurrent()` pras versões de termos/privacidade) → `verifyEmail` com o código mock fixo
   `'123456'` (`packages/api-client/src/identity/mock-adapter.ts`) → `login`. Tudo dentro do
   MESMO `page.evaluate`, email fixo (cada `browser.newContext()` já é um mock isolado, não
   precisa de e-mail único por rodada).
3. **NUNCA dar outro `page.goto()` depois do login** — a sessão no web só vive em MEMÓRIA
   (`identityClient.ts`: "no web SÓ memória... a sessão some ao recarregar a página"). Pra
   navegar para outra rota protegida (ex.: P04 a partir da Home), usar navegação CLIENT-SIDE:
   `page.getByRole('button', { name: /.../ }).click()` num elemento que o próprio app usa pra
   navegar (ex.: a pílula de destino da Home leva à P04).
4. `window.__vuumboraIdentity` só existe com `__DEV__ && Platform.OS === 'web'`
   (`identityClient.ts`) — o `dev-server.mjs` já sobe com `VUUMBORA_BUILD_PROFILE=development`,
   então está sempre presente nessa ferramenta.

Reusei `lib/browsers.mjs` e `lib/dev-server.mjs` da própria ferramenta via import de caminho
absoluto (`pathToFileURL`), sem copiar a lógica. Script fica em scratchpad, não no repo — se
isto voltar a ser necessário (M05 é o próximo caso óbvio), vale promover pra
`tools/qualidade-tela/lib/login-bootstrap.mjs` de verdade.

Ver também: [[feedback_qualidade_tela_saida_compartilhada_entre_agentes]] — `.saida` é
compartilhada entre quem roda a ferramenta ao mesmo tempo.

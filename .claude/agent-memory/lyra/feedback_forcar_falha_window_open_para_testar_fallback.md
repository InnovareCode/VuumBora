---
name: feedback_forcar_falha_window_open_para_testar_fallback
description: Como provar num navegador REAL um fallback que só aparece quando Linking.openURL falha (ex. "WhatsApp não abriu" → "Copiar número"), sem adicionar nenhum gancho de dev no código do app. Use quando a tela só mostra o estado de erro em condição que o Playwright não reproduz por acidente (popup sempre "abre" num Chromium automatizado).
metadata:
  type: feedback
---

**O problema:** `Linking.openURL` do `react-native-web` chama `window.open(url, '_blank',
'noopener')` e resolve a Promise QUALQUER que seja o retorno de `window.open` (não checa se
voltou `null`, nem se o popup foi bloqueado) — ver
`node_modules/react-native-web/dist/cjs/exports/Linking/index.js`. Resultado: clicar de verdade
em "Falar no WhatsApp" num Chromium automatizado quase sempre resolve `ok:true`, e o estado de
falha (que mostra "Copiar número" na P14) nunca aparece organicamente.

**Solução, sem mexer no app:** antes de clicar, sobrescrever `window.open` na própria página via
`page.evaluate`, para lançar uma exceção — isso é o MESMO caminho que um popup bloqueado por
sandbox/política do navegador percorre (`Linking.openURL` tem um `try/catch` que rejeita a
Promise), então é uma falha real do ponto de vista do código, não um mock:

```js
await page.evaluate(() => {
  window.open = () => { throw new Error('popup bloqueado de propósito'); };
});
await page.click('[data-testid="help-whatsapp-row"]');
await page.waitForSelector('[data-testid="help-whatsapp-failure"]:visible');
```

Com isso dá para provar o fluxo inteiro de ponta a ponta: clicar "Copiar número", ler o valor
REAL da área de transferência (`context = await browser.newContext({ permissions:
['clipboard-read','clipboard-write'] })`, depois `page.evaluate(() => navigator.clipboard.readText())`),
e confirmar que o `Toast` de confirmação aparece E desaparece sozinho (`waitForSelector(...,
{ state: 'detached' })`).

**Reuso de infraestrutura:** `tools/qualidade-tela/lib/dev-server.mjs` (sobe o Metro de
`development` na porta fixa do app), `lib/browsers.mjs` (`getChromium()`, acha o Playwright em
cache que casa com o Chromium já instalado) e `lib/auth-bootstrap.mjs`
(`garantirSessaoEDestino`, cria conta mock e navega por cliente até a rota protegida) — tudo
importável por caminho absoluto (`pathToFileURL`) de um script ad hoc fora do repositório, sem
editar a ferramenta oficial. Ver [[feedback_medir_site_sem_browser_tool]] para achar o
`playwright-core` certo quando a sessão não tem MCP de navegador.

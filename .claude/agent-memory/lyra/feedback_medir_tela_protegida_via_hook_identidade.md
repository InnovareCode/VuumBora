---
name: feedback_medir_tela_protegida_via_hook_identidade
description: Como medir de verdade (Playwright) uma tela atrás de Stack.Protected/sessão nos apps VuumBora, sem preencher formulário de cadastro/código na mão — usar window.__vuumboraIdentity.
metadata:
  type: feedback
---

A ferramenta `tools/qualidade-tela` (capture.mjs) navega direto para `tela.rota` sem autenticar —
funciona só para rotas públicas (`(auth)`). Qualquer tela sob `(app)` (M05 em diante, e as internas
do passageiro) fica atrás de `Stack.Protected`, e a sessão mock é SÓ em memória (zera a cada
`page.goto`) — navegar direto cai na tela de login, não na tela que você queria medir.

**Como logar de verdade sem UI, em qualquer app:** os dois `identityClient.ts` (`apps/driver` e
`apps/passenger`) expõem o cliente real em `window.__vuumboraIdentity` quando `__DEV__ && web`
(gancho de prova, não precisa editar nada). Como ele é o MESMO singleton que o `SessionProvider`
observa via `useSyncExternalStore`, chamar os métodos assíncronos dele por `page.evaluate` atualiza
a sessão de verdade e a guarda de rota redireciona sozinha:

```js
await page.waitForFunction(() => Boolean(window.__vuumboraIdentity));
await page.evaluate(async () => {
  const identity = window.__vuumboraIdentity;
  const email = `algo.${Date.now()}@example.com`;
  const password = 'SenhaForte123';
  await identity.register({ fullName: 'X', email, password, birthDate: '1990-01-01',
    termsAccepted: true, privacyAccepted: true, termsVersion: 'mock-1', privacyVersion: 'mock-1' });
  await identity.verifyEmail({ identifier: email, code: '123456', password }); // código mock FIXO
  await identity.login({ identifier: email, password });
});
await page.waitForFunction(() => window.location.pathname === '/');
```

**Por que:** `code: '123456'` é fixo no mock (`packages/api-client/src/identity/mock-adapter.ts:129`,
`options.verificationCode ?? '123456'`); `termsVersion`/`privacyVersion` precisam bater com
`mockLegal` de `mode.mock.ts` (hoje `'mock-1'`/`'mock-1'`) ou a API devolve `consent_outdated`.

**Por que:** evita simular preenchimento de 5 campos + 2 checkboxes só para chegar numa tela que não
é a de cadastro — mais rápido e menos frágil a mudança de testID de formulário.

**Como aplicar:** sempre que a próxima tarefa pedir para medir/capturar uma tela atrás de login
(driver ou passenger) e a ferramenta compartilhada ainda não tiver passo de login embutido no
`screens.config.mjs`/`capture.mjs`. Se for medir muitas telas protegidas na mesma fatia, considere
propor a extensão de `capture.mjs` com isso embutido (opt-in por `tela.loginFlow`), em vez de repetir
o script ad hoc — eu não fiz essa extensão porque a tarefa era só a M05 e outro agente mexia na
mesma pasta em paralelo.

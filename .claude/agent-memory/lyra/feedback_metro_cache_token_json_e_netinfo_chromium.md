---
name: feedback_metro_cache_token_json_e_netinfo_chromium
description: Duas armadilhas de medição achadas em 22/11/2026 — Metro cacheia o JSON de tokens e um `expo start` sem --clear serve um `theme` desatualizado (token novo vira `undefined`, quebra setTimeout); e NetInfo no Chromium headless escuta `navigator.connection` (não existe no WebKit), então `context.setOffline()` do Playwright não dispara nada lá — testar offline no WebKit.
metadata:
  type: feedback
---

**Metro cacheia o JSON de tokens entre reinícios "normais" do `expo start`.** Depois de acrescentar
`motion.duration.toast` ao `vuumbora.tokens.json` e reiniciar o `expo start --web` (sem `--clear`), o
bundle servido continuava com o `theme.motion.duration` ANTIGO — `theme.motion.duration.toast` virava
`undefined` dentro do app, e um parâmetro default `duration = theme.motion.duration.toast` recebendo
`undefined` faz `setTimeout(fn, undefined)` disparar quase imediatamente (equivalente a `setTimeout(fn, 0)`),
não em 2600ms — o sintoma foi um `Toast` que "nunca aparecia" (sumia em menos de 5ms). Resolvido com
`npx expo start --web --port <porta> --clear` ("Bundler cache is empty, rebuilding" confirma que era isso).
**Sempre que um token novo entrar no JSON e o dev server já estiver de pé, reiniciar com `--clear`** antes
de desconfiar do componente.

**NetInfo no Chromium headless não reage a `context.setOffline()` do Playwright.**
`@react-native-community/netinfo` no web (`nativeModule.web.js`) escolhe a fonte do evento de conectividade
em tempo de import: se `navigator.connection` existir, escuta `connection.addEventListener('change', …)`;
senão, cai para `window.addEventListener('online'/'offline', …)`. **Chromium expõe `navigator.connection`**
(confirmado: `!!navigator.connection` → `true`); **WebKit não** (→ `false`). `context.setOffline()` do
Playwright muda `navigator.onLine` e dispara os eventos `online`/`offline` do `window` (confirmado também,
com um listener próprio) — mas NÃO dispara `connection: change`. Resultado: um `NetworkBanner`/
`useNetworkStatus` corretos não aparecem nunca no Chromium headless sob `setOffline()`, não porque o
componente esteja errado, mas porque o NetInfo está escutando a API ERRADA pra esse teste. **Testar
estado offline sempre no WebKit** (ou, se precisar confirmar em Chromium, mockar `navigator.connection`
antes de navegar, ou disparar `connection.dispatchEvent(new Event('change'))` manualmente). Em aparelho
(iOS/Android, sem DOM) nenhum dos dois caminhos vale — é o módulo nativo de verdade, continua sem prova.

**RESOLVIDO no DS em 27/11/2026:** o `useNetworkStatus` soma os eventos `online`/`offline` do `window`
(`packages/ui/src/browserOnline.ts`, testado no `node --test`) ao NetInfo. Provado no Chromium com `setOffline()` PURO
(sem `connection.change`): faixa aparece, "Aceitar" da M06 desabilita, e volta ao reconectar; controle negativo com o hook
antigo: faixa não aparece. Não precisa mais testar offline só no WebKit, e o contorno `useRobustOnlineStatus` do
motorista foi apagado. O `sem-rede.mjs` da ferramenta continua disparando o `change` (inofensivo).

**Metro travado depois de `npm install` de outro agente (27/11):** com o `node_modules` reescrito por baixo (Vulcano
instalando módulos do Expo), os dois `expo start` vivos pararam de responder (`curl` 000 em 120 s, 1,2 GB cada). Matar a
árvore (`taskkill //F //T //PID`) e subir de novo com `--clear`. Conferir `ls -lt node_modules | head` quando o Metro
"some" sem erro no log.

Relacionado: [[project_f09_onda0_premium_componentes]], [[bug_confirmdialog_pressable_decorativo_quebra_focusfirstdescendant]].

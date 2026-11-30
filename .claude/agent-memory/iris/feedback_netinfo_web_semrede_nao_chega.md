---
name: feedback-netinfo-web-semrede-nao-chega
description: o estado "sem-rede" do portão (context.setOffline) NÃO chega à tela no Chromium — NetInfo web só escuta navigator.connection "change"; disparar o evento à mão
metadata:
  type: feedback
---

As capturas e sondas `sem-rede` do `tools/qualidade-tela` são, na prática, iguais às `padrao` no Chromium:
`context.setOffline(true)` põe `navigator.onLine=false`, mas o `@react-native-community/netinfo` 12 (web) escuta
**só** `navigator.connection` "change" quando a API existe (Chromium tem), e o Playwright não dispara esse evento.
`useNetworkStatus` nunca vira offline: sem `NetworkBanner`, botões nunca desabilitam. Medido em 27/11/2026 (onda 4):
20 s offline, banner nunca apareceu.

**Why:** eu quase reprovei a M06/M07 por "Aceitar/Cheguei não desabilitam sem rede" — era o harness, não o app.
E todo G-18 "provado" pelo portão em ondas anteriores não provou nada do estado offline.

**How to apply:** depois do `setOffline(true)`, rodar
`page.evaluate(() => navigator.connection?.dispatchEvent(new Event('change')))` e esperar ~2 s; aí o banner e os
`disabled` aparecem de verdade. Nunca aceitar captura `sem-rede` como prova de G-18 sem conferir o banner nela.
Pendência para o Vulcano: a ferramenta fazer isso sozinha. Ver [[project-portao-onda4-corrida-qa]].

**ATUALIZAÇÃO (c87ac9b, 27/11/2026):** o app passou a ouvir `online`/`offline` do window, e `setOffline` sozinho já
chega à tela. A ferramenta (07580fa) dispara o `change` por conta própria, e por isso **mascara a regressão**: com a
correção desfeita (mutante MI1), o sem-rede da ferramenta continua mostrando a faixa. Para provar ou guardar essa
correção, usar `setOffline` puro mais um espião meu no `change` (tem que contar 0). Ver [[project-ds-dividas-c87ac9b-qa]].

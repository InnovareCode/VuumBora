---
name: project_pp8_location_e_copiar_numero_qa
description: QA independente das duas dívidas do PP-8 no passageiro (locationPort nativo com expo-location, "Copiar número" na P14). Como reproduzi a falha forçada de window.open e o que fica sem prova (GPS real).
metadata:
  type: project
---

**Validado (01/12/2026), trabalho não commitado da Lyra:** `npm run check` limpo (confirmado
por mim), `npm test -w @vuumbora/passenger` 7/7 — mas atenção: esses 7 testes são de
`quoteSelection` e **não tocam** `locationPort`/`clipboardPort`; "7/7 verde" não prova nada sobre
esta fatia por si só, é só o portão de regressão geral.

A prova real foi ponta a ponta num Chromium de verdade contra o `expo start --web` vivo
(reaproveitando `tools/qualidade-tela/lib/{dev-server,browsers,auth-bootstrap}.mjs`, importados
por caminho absoluto de um script ad hoc — ver
[[feedback_forcar_falha_window_open_para_testar_fallback]] da Lyra, a receita já estava pronta):
sobrescrevi `window.open` para lançar (mesmo caminho que um popup bloqueado percorre dentro do
`try/catch` do `Linking.openURL` do `react-native-web`), cliquei "Falar no WhatsApp", a
`InlineAlert` de falha apareceu, cliquei "Copiar número", o `Toast` "Número copiado" apareceu e
desapareceu sozinho, e `navigator.clipboard.readText()` devolveu exatamente `(84) 3113-2584` (o
mesmo texto mostrado na tela). **Mutação de prova:** quebrei `clipboardPort.web.ts` pra copiar um
sufixo extra — o roteiro falhou como esperado — revertido e confirmado limpo de novo
(`git diff` zero antes de fechar).

Também rodei `expo export --platform web` de produção de verdade (precisa de
`EXPO_PUBLIC_API_URL` https fake no ambiente, senão `metro.config.js` aborta o build) e grepei o
bundle da rota `ajuda` por `writeText` (presente) e pelo texto do mutante (ausente) — bundle
limpo confirmado por mim, não só pela palavra da Lyra.

**Não verificado (e não dava pra verificar aqui):** leitura real de GPS do `expo-location` em
aparelho/emulador Android ou iOS — este ambiente não tem nenhum. A lógica do `locationPort.ts`
nativo (cache até 60s, timeout manual de 10s via `Promise` manual, mapeamento de
`PermissionStatus`) só foi confirmada por `tsc` + leitura pareada contra `locationPort.web.ts`
(mesmo contrato, mesmas constantes) — nível "lido + tipos", não "rodado". Fica pendente para
quando alguém tiver um aparelho/emulador à mão.

---
name: project_g6_passageiro_geo_cotacao
description: Fatia G6 (27/11/2026) — P03-P06 do passageiro sobre o mock do K0 (GeoPort/FareQuotePort): onde mora cada peça, como as duas cotações convivem até o M5, decisões que não estão no plano e o que só se prova com API/aparelho.
metadata:
  type: project
---

**Escopo:** `apps/passenger/**` + entradas do passageiro em `tools/qualidade-tela/screens.config.mjs`, sobre `main`
`5ebe919`. Sem tocar `packages/*`. Plano: `docs/plano-m3-m4.md` (N6, N8, N9, D2), roteiro no fim de
`packages/api-client/README.md`.

**Onde mora:** `src/geo/geoClient.ts` (singleton do `createMockPassengerGeo`, `allowTestFares: __DEV__`, gancho
`window.__vuumboraGeo` com `control` + `failNextOn(op, code, times)`), `src/geo/geoProblems.ts` (texto+ação por código,
`Record` sobre TODO o `GEO_QUOTE_ERRORS` → código novo quebra o tsc), `src/geo/geoFormat.ts` (centavos/metros/segundos →
texto; `toQuotePoint`, `placeFromConfirmedPin`, `offsetByMeters`), `src/location/` (porta `.ts` nativo = `unavailable`,
`.web.ts` = navigator; store zustand compartilhada P03/P04 + `useCurrentLocationPlace`), `src/destination/useAddressSearch.ts`,
`src/components/destination/PinPicker.tsx`, `src/components/map/RouteOverlay.tsx` (SVG), `src/dev/devGeo.ts`
(`?devLocal=`, `?devGeoErro=`), `scripts/check-sem-cifra-g6.mjs` (aceite D2, falta ligar no CI).

**Duas cotações até o M5:** a tela só conhece a NOVA (`FareQuotePort`, preço fechado, `isTestFare`, polilinha). A store
entrega ao simulador `{categorySlug, origin, destination}`; `rideSimulator.legacyQuoteIdFor` pede a cotação ANTIGA
(`PassengerRidePort.quote`) só para o `quoteId` da mesma categoria que o `request()` exige. Nada da antiga vai para a tela.
P06 confere a nova com `getQuote` antes de pedir (409/404 → recota + "O preço foi atualizado" + 2º toque).

**Decisões fora do plano (perguntar ao Atlas antes de desfazer):** todo resultado de busca passa pelo pino (N6 "confirmação
sempre" vence a ficha P04 §2 "vai direto"); salvos/recentes seguem direto. Pino move por setas de 50 m (fundo não é
georreferenciado; arrasto só com Mapbox). Busca chama `kind=address` e `kind=place` em paralelo e junta (contrato não tem
"os dois"). "Chega em N min" saiu da P05/P06 (contrato M4 não tem ETA de embarque). Preço "fechado" (D-06): rótulo "Preço",
rodapé "vale até HH:MM", comprovante P10 = preço cotado (taxa inventada de R$ 1,90 saiu). Rota desenhada com origem
sempre acima (giro 180° quando precisa). `MOCK_CURRENT_LOCATION` e `placesClient` apagados.

**Provado:** roteiro `scratchpad/g6/roteiro-g6.mjs` (81 checagens, Chromium 390 e WebKit 320, localização REAL do
navegador via `geolocation` do Playwright, cada código do catálogo). **Não provado:** `expo-location` (não instalado),
API real (G3/G4), Firefox, leitor de tela, fonte 200%.

Relacionado: [[project_d6_cadastro_motorista_m02_m03_m04]], [[project_f08b_ride_mock_adapter]],
[[bug_qualidade_tela_saida_compartilhada_entre_agentes]], [[feedback_controle_negativo_git_checkout_apaga_edicao]].

**Reprovação da Íris (9f6f94c) e correção (27/11):** o `refreshQuote` caía em `quotes[0]` quando a categoria escolhida sumia
da cotação nova — na P06 "VuumBora R$ 25,76" virava "Conforto R$ 35,96" e o 2º toque pedia Conforto (valor cobrado mudando
sem a pessoa escolher). Regra agora PURA em `src/store/quoteSelection.ts` (`node --test` em `apps/passenger/test/`):
escolha que sumiu = nenhuma + `categoryUnavailable` ("Essa categoria não está mais disponível. Escolha outra."); só a
1ª cotação de uma corrida pré-seleciona. `confirmSelectedQuote` ESPERA a recotação; sumiu → `category_unavailable` → P06
volta à P05. "Continuar" da P05 não desliga sem categoria (tocar anuncia o aviso) — necessário também porque botão com
`disabled` nativo trava o `click()` do Playwright 30 s. Junto: busca com `maxLength` 100 (o 400 repetia em laço),
"Centralizar" com leitura nova (`fresh`, `maximumAge` 0), aviso compacto (`InlineAlert`) no lugar do `EmptyState` na P05
sem cotação (a 320 o texto ficava atrás do rodapé), motivo real no rótulo do Solicitar desligado, e o check D2 pegando
'R$ ' montado, número solto em dinheiro, `${12} min` e soma de constante (13/13 mutantes da Íris mortos).

---
name: project-c5b-auditoria-orion-raio-e-teto
description: Correção pós-auditoria do Órion na C5b (02/12/2026) — raio dedicado da cotação (0035, supply_radius_km) e teto de rajada por minuto anti-trilateração (QUOTE_SUPPLY_PROBE_PER_MINUTE); como escolhi o número do teto medindo o app real
metadata:
  type: project
---

Zona: [[project-m5-c5b-estimate-supply]] (contexto completo da fatia original). Esta entrada é só o que
mudou na correção de 02/12/2026, pedida pela auditoria do Órion (`docs/privado/revisao-seguranca-m5-c5b-estimate-supply.md`,
achado "Pergunta 2" + "Pergunta 1").

**Achado 1 — raio fixo (`max_radius_km`, 10km) na cotação cria canal que o despacho não cria:** o despacho real
cresce de `initial_radius_km` (3km) até `max_radius_km` (10km) ao longo de 180s; a cotação pulava direto para
10km, sempre, imediatamente, de graça e repetível — bem mais exposição do que a experiência real de pedir
corrida jamais revelaria tão rápido. Corrigido com coluna NOVA `dispatch_settings.supply_radius_km` (migração
`0035_add_quote_supply_radius.sql`, rollback em `docs/sql/rollback/0035_down.sql`), padrão = `initial_radius_km`
(3km), com `CHECK (supply_radius_km > 0 AND supply_radius_km <= max_radius_km)` — o operador pode afinar sem
deploy, mas NUNCA configurar acima do que o despacho real algum dia alcançaria. `DispatchSettingsRow.supplyRadiusKm`
(`dispatch/types.ts`), lido em `findDispatchSettings` (`dispatch/repository.ts`), consumido em
`estimate-supply.ts` (`radiusKm: settings.supplyRadiusKm`, não mais `settings.maxRadiusKm`).

**Achado 2 — oráculo de limiar (`availability`) permite trilateração da frota, sem criar corrida, sem custo:**
deslocando a origem entre células vizinhas e observando onde `none` vira `low`/`high`, dá para localizar
motorista — vale para TODA categoria já ligada (Standard/Conforto), não só nicho. Mitigação: teto de rajada
POR MINUTO dedicado, bem abaixo do genérico `QUOTES_PER_MINUTE` (20) — `QUOTE_SUPPLY_PROBE_PER_MINUTE`
(`geo-config.ts`, padrão **6**), um TERCEIRO `AccountRateLimiter` somado ao array `quoteLimiters` em
`geo-route.ts` (`overLimit` já confere TODAS as janelas antes de consumir qualquer uma — reaproveitado, não
reinventado).

**Como escolhi o número (6/min), medindo o app real, não advinhando:** li `apps/passenger/src/store/useRideRequestStore.ts`
— `refreshQuote()` só chama o servidor quando origem E destino JÁ existem, e só dispara em `setOrigin`/
`setDestination`/`setRoute` (escolha explícita) e em dois pontos de retomada (preço vencido ao continuar,
erro com ação "tentar de novo"/"requote"). **Não existe** recotação automática por arrastar o mapa, nem
polling/`setInterval` chamando `refreshQuote` (conferi `grep` por `setInterval`/`setTimeout` em toda a store e
nas telas `categoria.tsx`/`confirmacao.tsx` — os únicos timers são do simulador de corrida e de UI, não de
cotação). Uma sessão normal portanto cota 1 a poucas vezes por minuto (trocar origem/destino algumas vezes); 6
dá margem folgada sobre isso e ainda é 70% abaixo do genérico, suficiente para encarecer MUITO uma varredura de
célula em célula (que precisa de dezenas de chamadas na MESMA janela pra ser eficiente). O teto DIÁRIO genérico
(`QUOTES_PER_DAY`, 150) já cobria o lado "repetir por muito tempo"; o que faltava era o lado "rajada".

**Teste novo, prova por regressão de verdade (não só cobertura):** `test/estimate-supply.test.ts`, describe "raio
da cotação (0035)" — candidato a ~5,5km (fora do raio padrão de 3km, dentro do `max_radius_km` de 10km): `none`
com o padrão, `low` depois de `UPDATE dispatch_settings SET supply_radius_km = 10`. CONFIRMEI que pega a
regressão de verdade: reverti `radiusKm: settings.supplyRadiusKm` para `settings.maxRadiusKm` sem tocar o teste
e ele falhou (reproduzindo o achado do Órion); desfiz e voltou a passar. `test/quote-routes.test.ts`: teste
dedicado com `quoteSupplyProbePerMinute: 1` (e `quotesPerMinute` no padrão ALTO de teste, 10000) — a 2ª chamada
recusa, provando que é o teto NOVO quem bloqueou, não um alias do genérico.

**Armadilha de config em teste:** `testGeoConfig()` (`test/helpers/mapbox-replay.ts`) sobe TODOS os limites
genéricos para 10000 no ambiente de teste, de propósito (senão qualquer teste com 2+ cotações na mesma
"janela" de minuto real quebraria aleatoriamente). Todo campo NOVO de `GeoConfig` com teto baixo por padrão
precisa entrar nessa lista também — esqueci isso na primeira passada (writing geo-config.ts) e só lembrei ao
olhar os outros `QUOTES_PER_*`/`GEO_*_PER_*` já na lista; sem isso, ~800 testes existentes que chamam
`POST /v1/quotes` mais de 6x por execução teriam começado a falhar de forma intermitente e difícil de
diagnosticar (dependente do relógio real, não do `now` controlado).

**Como provei (cluster descartável, mesma receita de [[project-m5-c5b-estimate-supply]]):** Postgres 18, porta
5500, banco `vuumbora_c5b_fix_test` (TEM que terminar em `_test` — `test/helpers/setup.ts` recusa outro nome
de propósito, achado ao tentar `vuumbora_c5b_fix` sem o sufixo). `CREATE ROLE vuumbora_api` já existia no
cluster (reaproveitado de sessão anterior no mesmo cluster/porta — `role already exists` é esperado, só
precisa `GRANT USAGE ON SCHEMA public` no banco NOVO). Suíte inteira, `--test-concurrency=1`: **852/852**
(850 que já existiam + 2 novos deste arquivo).

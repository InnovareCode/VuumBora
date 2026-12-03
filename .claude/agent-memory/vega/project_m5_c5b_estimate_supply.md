---
name: project-m5-c5b-estimate-supply
description: Fatia C5b (01-02/12/2026) — estimateSupply na cotação (availability/pickupEtaRangeS por categoria), decisão N23; migração 0034, cache por célula, teste de mutação do limiar, bug de concorrência na invocação manual de testes
metadata:
  type: project
---

Zona: `apps/api/src/dispatch/estimate-supply.ts` (novo), chamado por `services/quote-service.ts` em
PARALELO com a Directions. Contrato alvo: `packages/api-client/src/passenger/types.ts`
(`CategoryQuote.availability`/`pickupEtaRangeS`, decisão N23 da Nova — ver
[[project-oferta-na-cotacao]] na memória dela). Migração `0034_add_quote_supply_settings.sql` (2 colunas
em `dispatch_settings`: `supply_high_min_drivers`, `supply_eta_range_width_s`), rollback em
`docs/sql/rollback/0034_down.sql`.

**Decisões de design que o código não explica sozinho:**
- `estimateSupply` reaproveita `findCandidates` (dispatch/repository.ts) passando um `tripId =
  randomUUID()` fabricado — a corrida não existe ainda (é cotação, pré-pedido). Funciona porque o filtro
  de exclusão é um `NOT EXISTS` contra `trip_dispatch_exclusions`, nunca uma FK: um id que não existe em
  `trips` nunca casa com nenhuma linha, então o filtro é vacuamente verdadeiro. Esse padrão já existia
  (`dispatch-flow.test.ts`, teste de candidatos, comentário "só filtro de exclusão, não precisa existir em
  trips") — eu só reaproveitei o MESMO truque em código de produção, não inventei.
- Raio de busca: `dispatch_settings.max_radius_km` (já existia, 0027) — não criei uma coluna nova só para
  isto. "Tem motorista que o despacho JAMAIS alcançaria" não deveria aparecer como 'low'/'high'.
- Classificação por CONTAGEM de candidatos (`supply_high_min_drivers`), não por tempo de chegada: mais
  simples de explicar ("tem N perto") e evita acoplar o rótulo de disponibilidade ao mesmo número que
  também define o máximo da faixa.
- Faixa: `min = haversineEstimate` do mais próximo; `max = min + supply_eta_range_width_s` (dado do
  operador). NUNCA a Matrix do Mapbox aqui — o teto de chamadas por minuto é o MESMO do despacho.
- Privacidade (N23, nota da Nova: "com poucos motoristas, disponibilidade por categoria localiza o
  motorista"): categoria de NICHO (`MODIFIER_CATEGORIES` — motorista_mulher, pet) sai SEMPRE com
  `pickupEtaRangeS: null`, só `availability`. Pendência para o Órion revisar (registrado no handoff).
- Cache por célula (`roundNear`, ~1,1 km) + categoria, 30s, com o `TtlCache` já existente
  (`lib/ttl-cache.ts`) — reaproveitado, não implementei cache novo.
- Nunca lança: timeout interno por `Promise.race` (sem cancelar a query de verdade — este `pg` 8.23 não
  tem `query_timeout` por chamada; limitação aceita e documentada no código) + `try/catch` externo
  cobrindo qualquer exceção. Falha/timeout ⇒ `{availability:'unknown', pickupEtaRangeS:null}`.
- `GET /v1/quotes/:id` (`getQuote`) RECALCULA a estimativa ao vivo (não congela o valor da emissão) —
  decisão tomada ao ver que o teste existente "GET devolve a mesma cotação" (`quote-routes.test.ts`) fazia
  `deepEqual` estrito entre o corpo do POST e do GET. `fare_quotes` não guarda `availability`/
  `pickupEtaRangeS` (é info decorativa, nunca parte do preço assinado) — por isso precisei acrescentar
  `origin_lat`/`origin_lng` ao `SELECT` de `findQuote` (`repositories/geo-repository.ts`, `StoredQuote`)
  para o `getQuote` poder chamar `estimate()` de novo com a mesma origem.

**api-client (mesma tarefa, Vega também é dono deste pacote — ver precedentes em
[[project-api-client-identity-a2]]/[[project-m5-c7-adaptadores-http]]):** `FareQuote`
(`passenger/geo-types.ts`) ganhou os 2 campos (sempre presentes na resposta, nunca opcionais — o SERVIDOR
é quem decide 'unknown'/null, nunca o adaptador). `ride-http-adapter.ts#quote()` deixou de HARDCODAR
`'unknown'`/`null` e passa a repassar o que o servidor mandou (a razão de existir da fatia C5b). Precisei
achar e corrigir um teste (`passenger-ride-http.test.ts`) que fazia `deepEqual` com o hardcode antigo — ia
passar "verde" mesmo com o pass-through quebrado, se eu não tivesse atualizado o fixture.

**Prova por mutação (pedida explicitamente no aceite):** `test/estimate-supply.test.ts`, describe "PROVA
POR MUTAÇÃO" — os MESMOS 2 motoristas/posições, `UPDATE dispatch_settings SET supply_high_min_drivers`
de 2 para 3 entre as duas chamadas (com um `createSupplyEstimator` NOVO na segunda, pra não o cache
mascarar a mutação): `high` vira `low`. Mesma receita para `supply_eta_range_width_s` (a largura da
faixa muda com o UPDATE). Sem isto, bastaria eu ter hardcoded os limiares e nenhum teste "funcional"
pegaria — a mutação é o que prova que o valor realmente veio do banco.

**Bug de teste (meu, não de produção) — concorrência na invocação manual:** rodei
`node --test test/quote-routes.test.ts test/estimate-supply.test.ts ...` (múltiplos arquivos) SEM
`--test-concurrency=1` pra conferir rápido — os arquivos rodaram em PARALELO, e
`dispatch-flow.test.ts`/`estimate-supply.test.ts` deixam motorista online na MESMA coordenada que
`quote-routes.test.ts` usa como `MIDWAY` fixo, contaminando a leitura. Reproduzi com `--test-concurrency=1`
(a flag que `npm test` SEMPRE usa) e sumiu — não era bug de produção, era eu invocando errado. **Regra:
ao rodar um subconjunto de arquivos de teste manualmente contra Postgres real, sempre repetir a MESMA
flag de concorrência do script oficial (`package.json#scripts.test`), nunca confiar no padrão do runner.**

**Como provei (cluster descartável):** Postgres 18, porta 5499, `vuumbora_c5b_test`,
`CREATE ROLE vuumbora_api LOGIN PASSWORD 'x'; GRANT USAGE ON SCHEMA public TO vuumbora_api;` ANTES de
migrar (nunca GRANT ALL) — mesma receita de [[project-m5-c4-nucleo-corrida-servidor]]. Suíte inteira
(`test/*.test.ts`, `--test-concurrency=1`): 850/850 (839 que já existiam + 11 novos deste arquivo).

Ver [[project-g2-g4-geo-cotacao]] (quote-service.ts original), [[project-m5-c5-despacho]]
(`findCandidates`/`dispatch_settings`), [[project-m5-c7-adaptadores-http]] (o `'unknown'`/`null` hardcoded
que esta fatia substitui).

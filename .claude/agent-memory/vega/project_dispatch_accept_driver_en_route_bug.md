---
name: project_dispatch_accept_driver_en_route_bug
description: acceptOffer parava em driver_assigned e nunca fazia a segunda transição automática para driver_en_route (03/12/2026) — 5ª vez do padrão "regra do plano existe, código não cobre"
metadata:
  type: project
---

Bug real encontrado pelo Atlas (não pela suíte): `apps/api/src/dispatch/offer-service.ts#acceptOffer`
levava a corrida só até `driver_assigned` e parava. O plano (`docs/plano-m5.md` §2.1) é explícito:
`driver_assigned -> driver_en_route` é do **sistema**, na **mesma transação do aceite**, com **dois
eventos e dois `state_seq`**. Como `trip_status_transitions` (0027) só tem a aresta
`driver_assigned -> driver_en_route` (nunca `searching_driver -> driver_en_route` direto), toda
corrida ficava TRAVADA em `driver_assigned` — `arrived()`/`start()`/`complete()` caíam SEMPRE em
`invalid_transition`, para QUALQUER cliente (não só o app oficial).

**Por que a suíte não via:** `dispatch-flow.test.ts`/`trip-lifecycle-routes.test.ts` fabricam
`driver_en_route` direto por SQL (`advanceTo`/`completedTripBetween`) — exatamente a mesma classe de
"regra existe, teste nunca passa pela porta da frente" já registrada em várias memórias anteriores
([[project_m5_c11_c12_avaliacao_favorito_sos_compartilhar]], [[comprovante-sem-endpoint-proprio]] na
memória do Atlas). `acceptOffer` -> `arrived()` encadeados de verdade nunca foi exercitado.

**Correção:** segunda chamada a `applyTripTransition`(`driver_assigned -> driver_en_route`, `set: {}`)
+ segundo `insertTripEvent` (`actorType: 'system'`, `actorId: null`) dentro da MESMA transação do
aceite, depois do evento `driver`. `trip_events.idempotency_key` repetido nas duas linhas é permitido
(só há CHECK de tamanho, não UNIQUE) — não colide com nenhuma leitura de replay existente (essas
filtram por `actor_type`, nunca pegam a linha do `system`).

**Teste de regressão (sem fabricar SQL):** `trip-lifecycle-routes.test.ts`, descrição
`§2.1/C5: acceptOffer (pela rota) deixa a corrida em driver_en_route...`. Cadeia 100% real: `POST
/v1/trips` -> despacho real invocado DIRETO para o tripId conhecido (`createDispatchJobHandler(...)({
id, kind: 'dispatch', tripId, payload: {}, attempts: 0 }, client)`, dentro de uma transação própria)
-> `POST /v1/driver/offers/:id/accept` (rota) -> `POST /v1/driver/trips/:id/arrived` (rota).

**Armadilha de teste encontrada ao escrever a prova:** NÃO usar `claimAndRun`/a fila genérica de jobs
para processar SÓ o trabalho do seu trip — o banco de teste persiste entre execuções e
`dispatch-flow.test.ts` deixa trabalhos `dispatch` antigos pendentes na MESMA tabela, nas MESMAS
coordenadas (ORIGIN/DESTINATION fixos do arquivo). Um `claimAndRun` sem filtro pode reivindicar um
trabalho de uma corrida ANTIGA primeiro, que "rouba" o motorista recém-criado como candidato (mesma
posição) antes do job do SEU trip rodar — o seu trip então acha zero candidatos e você vê um
`trip_offers` pendente para o motorista, mas de outro `trip_id`. Diagnóstico: comparar
`NOT EXISTS (trip_offers WHERE driver_id=X AND status=pending)` (por motorista) contra a consulta por
`trip_id` — se o motorista tem oferta mas não para o SEU trip, é poluição de fila entre testes, não
bug de produção. Correção: chamar o handler do despacho DIRETO com o `tripId` conhecido, nunca drenar
a fila compartilhada, quando o teste não é sobre o próprio mecanismo de fila (esse já é coberto por
[[project_m5_c3_fila_trabalhador]]).

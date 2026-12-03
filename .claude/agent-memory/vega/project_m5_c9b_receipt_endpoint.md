---
name: project-m5-c9b-receipt-endpoint
description: GET /v1/trips/:id/receipt (02/12/2026) — comprovante por id separado do status; not_completed por fase terminal (não só completed); como reusar toPassengerHistoryEntry sem forma nova
metadata:
  type: project
---

Lacuna achada conferindo a C9b (app passageiro lendo a API de verdade): não existia endpoint de
comprovante por id. `GET /v1/trips/:id` existe, mas `toPassengerSnapshot` devolve só status/seq/motorista —
sem endereço/preço/distância, DE PROPÓSITO (é consultada em laço durante a corrida).

**Decisão de contrato (do dono, não reabrir):** rota NOVA `GET /v1/trips/:id/receipt`, nunca engordar
`GET /v1/trips/:id`. Devolve o MESMO DTO de um item de histórico (`PassengerTripHistoryEntryDto`/
`PassengerTripHistoryEntry`) — reusei `toPassengerHistoryEntry` (`apps/api/src/trips/mapping.ts`) e
`findQuoteRouteAndPrice`/`getTripById` do repositório, igual a `getPassengerTripHistory`
(`apps/api/src/trips/passenger-service.ts`). Zero forma nova.

**Regras:**
- Dono errado e corrida inexistente → MESMA resposta `404 not_found` (checa `trip.passengerId !== accountId`
  ANTES de olhar status — nunca revela que a corrida existe para outra conta).
- Corrida própria mas NÃO terminal → `409 conflict` com `reason: 'not_completed'`. Fiz questão de checar
  contra `TERMINAL_STATUSES` (`completed`/`cancelled`/`failed`), NÃO contra `status === 'completed'` —
  diferente do `rate()`/`RateConflictReason.not_completed`, que só aceita `completed` (só se avalia quem
  concluiu). Mesma string `not_completed`, SENTIDO DIFERENTE por rota — documentei a diferença no JSDoc de
  `receiptConflict` (`packages/api-client/src/trip/result.ts`) para quem for copiar o padrão não confundir.
  Uma corrida CANCELADA também tem comprovante (testado).
- Endereço anonimizado (migrações 0031/0037) continua anonimizado: nenhum SQL novo, só o mapeamento que já
  respeita isso.

**Acréscimos no api-client (os 3 lados, senão a tela não alcança a rota):**
- `PassengerRidePort.receipt(tripId)` em `packages/api-client/src/passenger/types.ts`.
- `ride-http-adapter.ts`: `GET /v1/trips/:id/receipt`, reaproveita `parseHistoryEntry` que já existia para
  `history()` — não escrevi parser novo.
- `mock-adapter.ts`: reaproveita `historyEntries` (só tem corrida TERMINAL, mesmo array do PP-12); `404` se
  nem existe na store, `409 not_completed` se existe mas não é terminal ainda.
- Catálogo `PASSENGER_TRIP_ERRORS` (`trip/trip-errors.ts`) é COMPARTILHADO por status/current/history/cancel/
  receipt — só acrescentei `not_completed: 409` nele, não um catálogo novo.

**Testes de integração de verdade (não só do serviço)** — mesmo motivo do achado "defesa morre na camada
HTTP" (memória do Atlas: campo existe no domínio/banco, mas a rota sem teste de integração nunca prova que
ele chega) — em
`apps/api/test/trip-lifecycle-routes.test.ts`, 4 casos: completed (deepEqual contra o item que `GET /v1/trips`
devolveria), 404 inexistente, 409 não-terminal, cancelled com comprovante (sem `fare`, P2 da PP-12).

**Armadilha de cobertura, não de lógica:** toda rota nova de conta autenticada precisa entrar em
`ROUTE_POLICY` de `test/consent-gate-coverage.test.ts` (`account-exempt`, com motivo — leitura não cria
compromisso) ou aquele teste reprova sozinho com "SEM CLASSIFICAÇÃO". `rate-limit-coverage.test.ts` não
precisa de lista: só confere que a rota tem `config.rateLimit` próprio, e `passengerOnly` (que já reusei)
já carrega isso.

Ver [[project_m5_c0_contrato_corrida]] (DTOs do C0) e [[project_pp12_acrescimos_contrato]] (P1/P2, de onde vem
a regra "dinheiro só em completed" que o teste cancelled confirma de novo).

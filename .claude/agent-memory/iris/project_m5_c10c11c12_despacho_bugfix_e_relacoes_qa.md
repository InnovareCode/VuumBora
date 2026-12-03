---
name: project-m5-c10c11c12-despacho-bugfix-e-relacoes-qa
description: QA (03/12/2026) do fix crítico de acceptOffer (driver_en_route) + rotas C11/C12 (avaliação, favorito, SOS, link) + trava de modo do app motorista — APROVADO, 3 mutações próprias confirmam as 3 invariantes mais críticas
metadata:
  type: project
---

**APROVADO.** Trabalho não commitado (duas frentes, Vega+Lyra) sobre `main` em `9b78349`. Veredito completo
no handoff ao Atlas. Pontos que valem registrar:

**O bug documentado em [[project_dispatch_accept_driver_en_route_bug]] (memória do Vega) foi corrigido
e a correção é real** — provei com script PRÓPRIO (`apps/api/test/zz-iris-fullchain.test.ts`, temporário,
apagado ao final), não só lendo o teste do Vega: pedido → despacho REAL (`createDispatchJobHandler` direto
no `tripId`, nunca a fila compartilhada — [[project_dispatch_accept_driver_en_route_bug]] já registra essa
armadilha) → aceite PELA ROTA → `trips.state_seq` sobe exatamente +2 → dois `trip_events` (`driver`→
`driver_assigned`, depois `system`→`driver_en_route`, `actor_id=null` no segundo) → `arrived()` → `start()`
com PIN REAL → `complete()`, tudo pela porta da frente.

**Mutação de prova em 3 pontos, todas restauradas e `git status`/`git diff --stat` confirmados idênticos
ao estado entregue antes de fechar:**
1. Removi a segunda `applyTripTransition`+`insertTripEvent` de `offer-service.ts#acceptOffer` → MEU teste
   E os 2 testes do Vega (`trip-lifecycle-routes.test.ts`, `dispatch-flow.test.ts`) viraram vermelhos com
   a mesma assinatura (`driver_assigned` em vez de `driver_en_route`).
2. Acrescentei `'suporte'` a `requireTripOpsAccess` (`admin-route.ts`) → o teste "suporte leva 403" de
   `GET /v1/admin/safety-alerts` (C15) virou 200/403 errado.
3. Removi o `TERMINAL_STATUSES.has(trip.status)` de `viewSharedTrip` (`relation-service.ts`, C12) → o
   teste "link expira no fim da corrida" passou a ler o snapshot depois de `completed` (200 em vez de 404).

**Trava de modo do motorista (`apps/driver/src/ride/mode.ts`) — unit tests da própria Lyra já cobrem bem**
(5 casos, puro, sem RN): `!__DEV__` sempre cai em `http`, SEM a env var; `grep` em `src/ride/`+`app/` não
achou nenhum caminho que leia `mode.mock`/`createMockDriverRidePort` fora de `driverRideClient.ts`, e lá só
sob `RIDE_MODE.mode === 'mock'` (decidido uma vez, no load do módulo). Não achei bypass.

**Cobertura das rotas C11+C12 (Vega, 23 testes) é real** — já confirmada pela suíte completa contra
Postgres (ver abaixo) E por 2 das 3 mutações acima. Não repeti os outros 21 casos com mutação própria
(orçamento); ficou como pendência de rodada futura se o Atlas quiser mais fundo (favorito sem corrida
completada, avaliação duplicada).

Ver [[feedback_mutacao_restaurar_e_confirmar_diff_identico]] e [[project_s1_ambiente_de_teste_e_ferramentas]]
(cluster `127.0.0.1:5502`/`vuumbora_test`, já migrado e pronto, reusado sem subir cluster novo).

Suíte completa, Postgres real, `vuumbora_api` role: `apps/api` 910/910 (237 suítes, ~405s,
`--test-concurrency=1` + `--test-isolation=process` é lento mas estável), `api-client` 577/577,
`domain` 97/97, `apps/driver` 5/5. `npm run typecheck` limpo em `apps/api` e `apps/driver`.

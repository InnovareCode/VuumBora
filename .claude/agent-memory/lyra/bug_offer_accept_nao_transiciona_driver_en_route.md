---
name: bug_offer_accept_nao_transiciona_driver_en_route
description: apps/api/src/dispatch/offer-service.ts::acceptOffer só transiciona a corrida até 'driver_assigned' — nunca chega a 'driver_en_route' na mesma transação, como docs/plano-m5.md §2.1 exige. Sem isso, arrived()/start()/complete() do motorista FALHAM SEMPRE (invalid_transition) contra a API real, em qualquer app. Achado 03/12/2026 ao provar C10 contra API local — não corrigido (fora da zona de Lyra).
metadata:
  type: project
---

Ao provar a fatia C10 (motorista, modo `http`) contra uma API local de verdade (Postgres +
`apps/api` reais, não o mock), consegui `offerPort.current()` e `offerPort.accept()` com sucesso
(`origin:"real"`), mas `tripPort.arrived()` voltou `409 conflict / invalid_transition` — e
continuou voltando a MESMA coisa em toda tentativa seguinte, inclusive as 6 tentativas de PIN que
eu queria usar para provar o cuidado do `429`.

**Causa raiz, confirmada contra o próprio plano:** `docs/plano-m5.md` §2.1 (tabela de transições)
diz, linha a linha:

```
driver_assigned → driver_en_route | sistema | — | mesma transação do aceite (dois eventos, dois seq)
```

Ou seja: aceitar a oferta deveria, na MESMA transação, fazer DOIS `applyTripTransition` —
`searching_driver → driver_assigned` E `driver_assigned → driver_en_route` — com dois eventos,
dois `seq`. Em `apps/api/src/dispatch/offer-service.ts` (função que trata `POST /v1/driver/offers/
:id/accept`, por volta das linhas 108-135, lido em 03/12/2026), só o PRIMEIRO `applyTripTransition`
existe (`to: 'driver_assigned'`) e só UM evento é inserido (`fromStatus:'searching_driver',
toStatus:'driver_assigned'`). O segundo passo (`driver_assigned → driver_en_route`) simplesmente
não existe em lugar nenhum do código (`grep -rn "driver_en_route" src` não acha NENHUM
`applyTripTransition`/`UPDATE trips SET status` que produza esse valor — só o enum, comentários e
filtros `WHERE status IN (...)`).

**Por que isso não apareceu antes:** o mock (`createMockDriverRidePort`,
`@vuumbora/api-client/driver`) e os testes de `dispatch-flow.test.ts` fabricam o estado
`driver_assigned`/`driver_en_route` diretamente (`UPDATE trips SET status = $2 WHERE id = $1`, em
`completedTripBetween`), nunca exercitando o `acceptOffer` de ponta a ponta seguido de `arrived()`
sobre a mesma corrida — por isso o gap passou sem ninguém notar até uma fatia (C10) que de fato
precisava falar com a API real, motorista aceitando e depois chegando.

**Impacto:** TOTAL e silencioso — qualquer app (passageiro OU motorista) rodando contra a API real
nunca conseguiria completar NENHUMA corrida: `arrived()` sempre `invalid_transition`, então
`start()`/PIN e `complete()` nunca são alcançados. Bloqueia qualquer prova de ponta a ponta contra
produção/homologação, não só esta fatia.

**Não corrigido por mim** — `apps/api/**` está fora da minha zona nesta delegação ("há duas frentes
rodando agora"). Reportar a Vega/Atlas como bloqueio real, não cosmético: provavelmente falta um
segundo `applyTripTransition(client, { tripId, from: ['driver_assigned'], to: 'driver_en_route' })`
+ `insertTripEvent` dentro da MESMA transação de `acceptOffer`, ANTES do commit.

Relacionado: [[project_c10_driver_mock_http]].

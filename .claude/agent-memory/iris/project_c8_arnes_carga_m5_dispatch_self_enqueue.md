---
name: project-c8-arnes-carga-m5-dispatch-self-enqueue
description: Arnês de carga M5 (C8, 200 pedidos locais) provou zero dupla atribuição (A1-A4 + mutação I2/I3); achou e revalidou a correção de um bug real em dispatch-job.ts (reagendamento de si mesmo); testou a janela nova que a correção (0038) abriu
metadata:
  type: project
---

**ATUALIZAÇÃO 02/12/2026 (2ª rodada):** Vega corrigiu na migração `0038_jobs_allow_reschedule_while_running.sql`
— NÃO troquei `enqueueJob` por `enqueueOrRescheduleJob` como eu tinha sugerido (Vega testou e isso move o
bug, não resolve: o `DO UPDATE` atualizaria a MESMA linha que `claimAndRun` vai marcar `done` pelo `id`
capturado antes do handler). A correção real foi no índice: `UNIQUE (kind, trip_id) WHERE status='pending'
AND locked_at IS NULL` — o trabalho em execução (`locked_at` preenchido) sai do universo do índice, então o
reagendamento cria uma linha NOVA e livre em vez de colidir com a própria linha em voo. Revalidei: **0
corridas presas em 200** (era 19). E porque essa correção abre, em teoria, uma janela que antes era
impossível (duas execuções de `dispatch` rodando ao mesmo tempo pela MESMA corrida — uma locked+em voo,
outra livre+reagendada), construí `tools/carga-m5/src/concurrency-race.ts`: chama
`createDispatchJobHandler` DUAS A CINCO vezes de verdade em paralelo (`Promise.all`, transações separadas)
para a MESMA corrida, 20 repetições variando motoristas candidatos (0/1/5) — **0 violações**. A trava
`FOR UPDATE` em `trips` (`lockTripById`) + a conferência `hasPendingOfferForTrip` depois dela seguram a
invariante mesmo com a concorrência nova; a 0038 não tocou nessa trava, só no índice da fila. Suíte de
`apps/api` com a correção: 880/880, 232 suítes (era 878/231 — Vega acrescentou 2 testes/1 suíte).

**02/12/2026, `tools/carga-m5/**`.** Arnês de carga da fatia C8 (`docs/plano-m5.md` §11/§12), versão SEM
homologação: 50 robôs motoristas + 20 passageiros, 200 pedidos reais (`requestTrip`) contra Postgres local
(cluster descartável), com os 4 adversários do §11 (aceite duplo em duas conexões, aceite tardio, aceite de
oferta alheia, cancelamento no mesmo instante do aceite). **A1-A4 = 0** nas quatro rodadas que fiz, e a
**prova por mutação** (DROP/CREATE dos índices I2 `trip_offers_one_pending_per_driver` e I3
`trips_one_active_per_driver`, DDL idêntico ao da migração 0027) achou a dupla atribuição com a guarda
removida e confirmou 0 depois de restaurar — ver [[feedback_harness_carga_m5]].

**Achado crítico, fora do que me foi pedido para medir, mas real e determinístico:**
`apps/api/src/dispatch/dispatch-job.ts` tenta reagendar A SI MESMO (`enqueueJob(client, {kind:'dispatch',
tripId})`) em dois pontos — "sem candidato agora, tenta em 5s" e "insertOffer bateu em conflito de I1/I2,
tenta de novo". Nos dois, o índice `jobs_one_pending_per_trip_kind (kind,trip_id) WHERE status='pending'`
vê a PRÓPRIA linha do job que está rodando (ainda `pending` na tabela — `claimAndRun` só marca `done`
DEPOIS do handler terminar) e o `ON CONFLICT ... DO NOTHING` descarta o reagendamento em silêncio, sem
lançar erro, `id: null` que o handler nunca confere. Resultado: a corrida nunca mais recebe `dispatch` e só
termina 180s depois, em `failed`, mesmo com motorista disponível. **Confirmado por repro isolado e
determinístico** (1 corrida, zero motoristas online, uma chamada a `claimAndRun`): sobra 1 job `dispatch`
`done` e zero reagendamento. Em 200 pedidos reais, bateu em ~19 corridas (todas com a MESMA assinatura: 1
job dispatch, 0 ofertas, 0 exclusões).

**Fix que eu sugeri (ERRADO, Vega testou e descartou):** troquei as duas chamadas de `enqueueJob` por
`enqueueOrRescheduleJob` na minha sugestão original — Vega mostrou que isso só move o bug (ver atualização
no topo). Lição: quando o reagendamento é da MESMA linha identificada por `id`, `DO UPDATE` não ajuda; o
que resolve é o trabalho em voo deixar de existir para o ÍNDICE (via `locked_at`), não mudar o que o
`INSERT` faz ao colidir.

**Veredito final (2ª rodada):** APROVADO, sem ressalva — achado corrigido e revalidado, mais a janela nova
testada — ver `docs/veredito-iris-m5-carga.md`.

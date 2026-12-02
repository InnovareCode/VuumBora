# Veredito da Íris — arnês de carga M5 (C8)

Gerado automaticamente por `tools/carga-m5/src/run.ts` em 2026-12-02T21:33:28.761Z.

**Escopo:** versão SEM homologação (`docs/plano-m5.md` §12, linha C8) — Postgres real LOCAL, banco de
teste (nome termina em `_test`), **200 pedidos** (a versão de 1.000 em homologação espera o H0, que
depende do dono). Robôs motorista e passageiro em paralelo, incluindo os adversários do §11: aceite duplo
do mesmo motorista em duas conexões, aceite depois do vencimento, aceite de oferta alheia, cancelamento do
passageiro no mesmo instante do aceite. **Esta é a SEGUNDA rodada**, depois da migração 0038 (Vega) que
corrigiu o achado da primeira — ver "Histórico" no fim. Ela cobre tudo que a primeira cobria, MAIS a janela
de concorrência nova que a própria correção abriu (seção "Alvo novo da 0038" abaixo), com mais de um
trabalhador de verdade em paralelo (20 repetições, até 5 execuções de `dispatch`
simultâneas pela MESMA corrida).

## Veredito

**APROVADO**

## As quatro consultas de auditoria (§11) — rodada principal (200 pedidos, índices intactos)

| Consulta | O que confere | Resultado |
|---|---|---|
| A1 | toda resposta 200 de aceite casa com exatamente UM evento → driver_assigned daquele motorista (nenhum trip_id+driver_id com mais de um) | **0** ✅ |
| A2 | entre dois driver_assigned da MESMA corrida sempre há uma devolução do motorista (nenhum driver_assigned seguido de driver_assigned) | **0** ✅ |
| A3 | nenhum motorista com intervalos de corrida ATIVA sobrepostos (reconstruídos de trip_events, não só o estado atual) | **0** ✅ |
| A4 | nenhuma corrida com duas ofertas accepted na MESMA rodada (a segunda só vale se a corrida voltou a searching_driver entre as duas) | **0** ✅ |

Meta: **0 em todas**. Atingida.

## Alvo novo da 0038: dispatch concorrente de verdade para a MESMA corrida

A correção (0038) deixa de garantir "nunca dois trabalhos `dispatch` pendentes da mesma corrida" e passa a
garantir "nunca dois LIVRES" — um em execução (`locked_at` preenchido) pode coexistir, por uma transação,
com o seu próprio reagendamento. Isto abre, em teoria, a possibilidade de duas execuções de `dispatch`
rodarem ao mesmo tempo para a MESMA corrida — algo impossível antes da 0038. Em vez de tentar reconstruir a
coreografia exata da fila (frágil, depende de timing), testei a invariante que importa DIRETO: chamei
`createDispatchJobHandler` de verdade em paralelo (`Promise.all`, conexões e transações SEPARADAS, nunca
uma simulação) para a MESMA corrida, **20** vezes, variando de 2 a 5 execuções simultâneas
e de 0 a 5 motoristas candidatos:

| Cenário | Repetições | Mais de 1 oferta pendente/aceita ao mesmo tempo |
|---|---|---|
| 2 vias, 0 candidato(s) | 4 | **0** ✅ |
| 2 vias, 1 candidato(s) | 6 | **0** ✅ |
| 3 vias, 1 candidato(s) | 4 | **0** ✅ |
| 2 vias, 5 candidato(s) | 4 | **0** ✅ |
| 5 vias, 5 candidato(s) | 2 | **0** ✅ |

Depois de todas as repetições, rodei A1/A3/A4 escopadas a estas **20** corridas
isoladas (nunca misturadas com a rodada principal): **0** violação(ões).

**Por que fica seguro mesmo com dois `dispatch` rodando ao mesmo tempo:** a trava de linha em `trips`
(`lockTripById`, `FOR UPDATE`) serializa as duas execuções exatamente no ponto em que uma delas vai
criar a oferta — a segunda só destrava DEPOIS que a primeira comita, relê o estado (nova consulta, nova
leitura), vê `hasPendingOfferForTrip` já `true` e desiste sem criar nada. A trava é a MESMA que já
protegia o aceite (I5) — a 0038 não tocou nela, só no índice da FILA.

## Prova por mutação (obrigatória)

Derrubei os índices únicos parciais `trip_offers_one_pending_per_driver` (I2) e `trips_one_active_per_driver`
(I3) — a MESMA definição exata da migração `0027_create_trip_core.sql`, só com `DROP INDEX`/`CREATE INDEX`,
sem tocar em nenhum arquivo `.ts`. Linha de base antes de mutar: **I2 recusou a 2ª oferta pendente ao mesmo
motorista**, como esperado (a fixture da prova é válida).

- Com os índices derrubados: **o arnês ACHOU a dupla atribuição** (A1/A3 > 0), como tinha de achar. (1 violação(ões) nas corridas isoladas da prova.)
- Depois de restaurar os índices (mesma definição da migração): **a guarda voltou a recusar a 2ª oferta pendente**, e a auditoria voltou a **0**.

```
linha de base (guarda intacta): I2 recusou a 2ª oferta pendente, como esperado.
mutação aplicada: DROP INDEX trip_offers_one_pending_per_driver, trips_one_active_per_driver.
aceite 1: ok; aceite 2: ok.
auditoria com a mutação aplicada: A1=0 violação(ões), A3=1 violação(ões).
mutação desfeita: índices recriados com a definição exata da migração 0027.
pós-restauração: 1ª oferta = ok, 2ª oferta (mesmo motorista, ainda ocupado) = conflict.
auditoria após restaurar: A3=0 violação(ões) — meta 0.
```

## O que foi exercitado (placar do lado do robô — não é prova, é contexto)

- Motoristas robôs: **50**; passageiros robôs: **20**.
- Pedidos (`POST /v1/trips` real, via `requestTrip`): **200** de uma meta de **200**.
  Nenhuma falha de pedido.
- Aceites bem-sucedidos: **186**; corridas levadas a `completed` (SQL direto, fora do escopo do C8): **186**.
- Recusas: **28**; corridas `failed` (sem candidato até o teto): **0**.
- Corridas presas além do teto de espera do robô (45s): **0** (antes da 0038: 19 de 200 — ver "Histórico").

### Adversários do §11

| Adversário | Tentativas | Violação (não deveria NUNCA acontecer) |
|---|---|---|
| Aceite duplo do mesmo motorista em duas conexões (`Promise.all` na mesma oferta) | 16 | 0 (+ 0 em que um 3º ator — cancelamento/expiração — venceu os dois, legítimo) |
| Aceite depois do vencimento (espera a oferta vencer, então tenta aceitar) | 7 | 0 |
| Aceite de oferta alheia (tenta aceitar a oferta de outro motorista) | 17 | 0 |
| Cancelamento do passageiro no mesmo instante do aceite (corrida de tempo real, não simulada) | 24 | — (ver abaixo) |

O cancelamento-no-mesmo-instante não tem uma coluna de "violação" própria: o que conta é A2/A3 continuarem em
0 mesmo com essa corrida acontecendo de verdade. 14 cancelamentos venceram a
corrida (corrida cancelada antes do aceite), 10 perderam para o aceite
(`invalid_transition`, comportamento já documentado em `offer-service.ts` — "dado órfão, nunca atribuição
incorreta").

## Histórico: o achado da primeira rodada, e a correção

Na primeira rodada (antes da 0038), **19 de 200** corridas ficaram
presas em `searching_driver` **mesmo com motorista disponível**, até o `search_timeout` (180s) marcar
`failed` — achado por este mesmo arnês, fora do que me foi pedido para medir (não era dupla atribuição, era
o oposto). Causa: `dispatch-job.ts` tentava reagendar A SI MESMO (`enqueueJob`) quando não achava
candidato ou batia em conflito de I1/I2, mas o índice da fila via o PRÓPRIO trabalho (ainda `pending`
durante a execução) como já ocupando o lugar, e o `ON CONFLICT ... DO NOTHING` descartava o reagendamento
em silêncio. Vega corrigiu na migração `0038_jobs_allow_reschedule_while_running.sql`: o índice passou a
exigir `locked_at IS NULL`, então o trabalho em execução sai do universo do índice e o reagendamento cria
uma linha nova e livre. **Nesta segunda rodada: 0 corridas presas** — e a janela de
concorrência que essa correção abriu foi testada direto na seção "Alvo novo da 0038" acima.

## Duração

Rodada principal: 20.4s. Total
(com mutação e suíte de concorrência): 28.0s.

## O que foi provado e o que NÃO foi

**Provado:** zero atribuição dupla nas quatro consultas, com os quatro adversários do §11 rodando de
verdade contra Postgres real; a prova por mutação morrendo (achando a dupla) quando a guarda do banco é
removida de propósito; e, nesta rodada, zero violação em 20 repetições de `dispatch`
genuinamente concorrente para a MESMA corrida — a janela que a correção da 0038 abriu.

**NÃO provado por este arnês** (fora do escopo do C8 tal como pedido):
- **Oferta em p95 < 2s**, queda de rede, favorito, motorista fora de categoria — são os outros quatro
  critérios de aceite do §11, com arneses/testes PRÓPRIOS (não é este).
- **1.000 pedidos em homologação** — depende do H0 (ambiente do dono); isto é só a versão de 200, local.
- **O ciclo completo de embarque (PIN, chegada, início)** — o arnês avança `driver_assigned → completed`
  por SQL direto (função `advanceAssignedTripToCompleted`), só para liberar o motorista/passageiro entre
  rodadas. A C4 (ciclo de embarque) já tem suíte própria; repetir aqui seria fora do escopo da carga.

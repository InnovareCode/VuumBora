---
name: project-m5-c0b-contrato-corrida-faltante
description: Fatia C0b do M5 (01/12/2026) — admin de corrida (AdminTripPort/AdminDriverCategoriesPort), DriverPreferencesPort.get() que faltava, e o link compartilhado da corrida (TripSharePort/PublicShareViewPort); decisões não óbvias e onde cada coisa mora
metadata:
  type: project
---

Entregue em 01/12/2026, sem commit (o Atlas commita). Fonte: `docs/plano-m5.md` §9 (tabela de
rotas) — era o que faltou cobrir na fatia C0 (`[[project-m5-c0-contrato-corrida]]`). Zona:
`packages/api-client/**` — `packages/domain/**` não precisou de nenhuma mudança (reusei
`cancelTrip`/`transitionTrip`/`TRIP_TRANSITIONS` como já estavam). `npm run check` verde, domain
97/97 (inalterado), api-client 532/532 (29 novos, em `test/m5-c0b-contract-mock.test.ts`).

## O pedido dizia "leitura de preferências do passageiro" — não existe isso no plano

Procurei em TODO o `docs/` (plano-sistema*.md, fichas-de-tela, conferências) por "preferências do
passageiro" e não achei NADA — só existe `DriverPreferences` (motorista: `acceptsPets`/
`acceptsFavorite`) e o favorito do passageiro (`FavoriteDriverPort`, que já tinha `get()` desde a
C0). O gap REAL e verificável no código era `DriverPreferencesPort` só ter `set()` — sem leitura, a
tela de preferências do motorista não tem como mostrar o estado atual dos dois interruptores ao
abrir, sem adivinhar. Interpretei o pedido como esse gap (motorista, não passageiro) e documentei a
interpretação no handoff — é a leitura mais defensável quando a memória/pedido cita algo que o
código não sustenta: achar o gap real mais próximo e registrar a decisão, não inventar um conceito
novo (`passenger preferences`) que nenhuma fonte do projeto menciona.

## AdminTripPort/AdminDriverCategoriesPort — N18 pela PORTA, não por lista copiada

`cancel()` chama `cancelTrip(status, 'admin')` do domínio — não uma lista de status escrita à mão
no mock. É a mesma lição da reprovação da rodada 1 do C0 (lá foi I4; aqui é N18): um mock que decide
por conta própria quais estados são canceláveis pode divergir do servidor real e aprovar algo que o
banco nunca aceitaria. Prova no teste: cancelar a corrida já `completed` da semente dá
`409 invalid_transition` (não um "sempre aceita"), e a `in_progress` TRAVADA (o caso de uso real do
N18) cancela normalmente.

Self-contido (como `document-review-mock-adapter.ts`, não como `TripStore` compartilhada): a lista
de corridas, motoristas conhecidos e concessões de categoria vivem SÓ neste adaptador, com semente
de demonstração (3 corridas: buscando, `in_progress` travada, e uma `completed` — prova que
`activeTrips()` exclui terminal mas `trip()` ainda acha). Motivo de não compartilhar `TripStore` com
passageiro/motorista: ela não guarda nome do passageiro, categoria, nem uma linha do tempo
(`trip_events`) — dado que o admin precisa e que nenhum outro mock hoje registra. Trilha
(`AdminTripEvent[]`) só cresce por `push`, nunca editada (I7).

`AdminRole` ganhou `canOperateTrips` (papéis `dono`+`operacao`, mesmo padrão de
`canReviewDocuments`/`canManageFares` — o papel mais alto nunca fica de fora de um papel mais
específico). `GrantableDriverCategory = 'conforto' | 'motorista_mulher'` (não `vuumbora`/`pet`/
`entrega` — esses não são concedidos pelo admin, §3.4 do plano).

## Link compartilhado — tipo neutro (`trip/types.ts`), implementação no mock do PASSAGEIRO

`TripShareLink`/`SharedTripSnapshot`/`TripSharePort`/`PublicShareViewPort` moram em
`trip/types.ts` (neutro) porque quem LÊ o link (`GET /v1/share/:token`) não é passageiro nem
motorista — é uma página pública fora dos dois apps (C12). Mas a CRIAÇÃO (`PassengerRidePort`
ganhou `extends TripSharePort`) e a leitura pública (`publicSharePort`, devolvido ao lado de
`favoritePort`/`safetyPort` por `createMockPassengerRidePort`) estão as duas implementadas dentro
de `passenger/mock-adapter.ts`, porque as duas precisam da MESMA `TripStore` e do MESMO
`driverSummaryFor` privado que já existia ali — criar um módulo neutro à parte (como
`safety-mock.ts`) exigiria injetar esse callback de fora sem ganho real, já que só o passageiro cria
o link hoje.

**Expiração é por EVENTO, não por campo:** `expiresAt` no `TripShareLink` é só um teto de
demonstração (`SHARE_LINK_TTL_MS`, 6h) — o que faz o link morrer de verdade é `view()` recusando
(`404`, igual a "nunca existiu" — não vaza qual dos dois) qualquer corrida que já chegou a um estado
TERMINAL, calculado NA HORA da leitura, não gravado no momento da criação (naquele momento ainda não
se sabe quando a corrida vai terminar). Idempotente por corrida (não por chave): a MESMA corrida
sempre devolve o MESMO token, mesmo com `idempotencyKey` diferentes — é o link único da viagem.
Fingerprint da chave inclui o `tripId` (R6, mesma lição do `cancel()` do passageiro).

## Armadilha de teste: `notFound()`/`conflict` do `trip/result.ts` NÃO têm `.code`

Catálogo de erro do painel (`catalogError`, `admin/types.ts`) sempre anexa `.code` (até em 404).
Mas `notFound()`/`cancelConflict()`/`shareConflict()` em `trip/result.ts` (usados pelos mocks de
passageiro/motorista) retornam só `{kind}` ou `{kind, reason}` — SEM `code`. Um `expectError`
genérico que confere `.code` falha nesses quatro casos (vi isso rodando: 4 testes vermelhos até eu
trocar para `assert.deepEqual(result.error, {kind:'not_found'})`/`{kind:'conflict', reason:...}`,
mesmo padrão já usado em `m5-contract-mock.test.ts`). Checar ANTES de escrever o helper de asserção
qual família de erro (`trip/result.ts` vs. catálogo do painel) a porta usa.

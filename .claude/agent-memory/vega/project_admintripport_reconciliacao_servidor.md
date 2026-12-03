---
name: project_admintripport_reconciliacao_servidor
description: AdminTripPort/types.ts reconciliado com a forma real do servidor (03/12/2026) — sem adaptador HTTP, mutação da Íris vista em admin-service.ts
metadata:
  type: project
---

`packages/api-client/src/admin/types.ts` documentava `AdminTripPort` com uma forma que o servidor
real (`apps/api/src/trips/admin-service.ts`) nunca teve — provavelmente escrito antes do C4/C15
existirem. Reconciliado seguindo a instrução do Atlas: "a forma do servidor é a verdade".

**Mudanças de forma (servidor manda):**
- `AdminTripSummary`: `{ tripId, status, passengerId, driverId: string|null, categoryId,
  requestedAt }` — nunca `categorySlug`/`passengerFirstName`/`driverFirstName` (o servidor devolve
  IDs puros, não nomes resolvidos).
- `AdminTripEvent`: `{ createdAt, fromStatus, toStatus, actorType, actorId, reason }` — era
  `{ at, actor }` (campo renomeado, tipo mudou de união simples pra `actorType`+`actorId`).
- `AdminTripPort.activeTrips()`: devolve `readonly AdminTripSummary[]` direto — **sem paginação**
  (o servidor não pagina essa lista; é teto fixo operacional, ver `ADMIN_ACTIVE_LIST_LIMIT` em
  admin-service.ts). Não inventar `{items, nextCursor}` aqui.
- `AdminTripPort.cancel()`: devolve só `{ status }` — quem quer a timeline pós-cancelamento chama
  `trip()` de novo. Não devolve `AdminTripDetail` inteiro.
- Acréscimo: `AdminTripPort.safetyAlerts()` (ver [[project_m5_c11_c12_avaliacao_favorito_sos_compartilhar]]).

**Decisão de escopo (não construí):** nenhum adaptador HTTP para `AdminTripPort` existe — só mock.
O próprio cabeçalho do pacote já dizia que isso é escolha de quem integra (D7) e `apps/admin` hoje
não depende deste pacote. Construir um adaptador HTTP novo com cookie/CSRF do zero, sem precedente
no pacote, seria escopo novo — fiquei só na reconciliação de tipos + mock, e flaguei isso no
handoff em vez de decidir sozinho por conta própria.

**Rota "conceder categoria" no servidor:** não existe ainda e foi explicitamente adiada pelo Atlas
— `AdminDriverCategoriesPort`/`isValidCategoryReason` (10-500 chars) ficou como estava, só
`isValidCancelReason` (1-300) foi alinhado com a regra real do `adminCancelTrip`.

**Mutação da Íris vista ao vivo:** durante este trabalho, `admin-service.ts` mudou no disco —
Íris substituiu a chamada `insertAuditLog(...)` dentro de `adminCancelTrip` por um comentário
("mutação temporária da Íris para provar a cobertura do teste de auditoria"). Não revertido —
ver [[feedback_teste_mutacao_e_banco_compartilhado]]: mutante em arquivo compartilhado não se
desfaz sem avisar quem está testando.

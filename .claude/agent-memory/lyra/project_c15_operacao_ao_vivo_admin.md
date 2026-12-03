---
name: project_c15_operacao_ao_vivo_admin
description: Tela de operação ao vivo do admin (C15) — lista de corridas ativas, detalhe com linha do tempo, cancelamento administrativo. Contrato real vs. o que o briefing pediu (categoria/SOS não existem no servidor).
metadata:
  type: project
---

Construí em `apps/admin/src/{api,hooks,components/trips,pages}` seguindo o padrão L0-L4
([[project_admin_padrao_layout_l0_l4]]): `ActiveTripsPage` (`Page width="list"`) e `TripDetailPage`
(`Page width="detail"`, `back`, `PageHeader.badge`), rota `/trips` e `/trips/:id`, item de menu em
`nav/adminNav.ts` com `roles: ADMIN_TRIP_ROLES` (`dono`/`operacao` — o mecanismo existente do
`AppShell`/`NoAccessPage` já faz a tela desaparecer para quem não tem o papel, sem código novo).

**Achado que mudou o escopo**: o briefing pedia "conceder categoria" e "alertas de segurança (SOS)"
além da lista/timeline/cancelamento. Conferi `apps/api/src/trips/admin-route.ts` (o contrato
"pronto") e **só existem 3 rotas**: `GET /trips`, `GET /trips/:id`, `POST /trips/:id/cancel`. Não há
rota nem serviço para `PUT /drivers/:id/categories` nem para listar `trip_safety_alerts` (a tabela
existe desde a 0029, mas sem porta admin). Pior: `packages/api-client/src/admin/types.ts` TEM os tipos
`AdminTripPort`/`AdminDriverCategoriesPort` documentados (comentário cita `plano-m5.md §9`), mas com
**forma de dado diferente da rota real** (`passengerFirstName`/`categorySlug`/`actor` objeto vs. o que
`admin-service.ts` de fato devolve: `passengerId`/`categoryId`/`actorType`+`actorId`) — nenhum
adaptador HTTP daquele pacote existe para esta porta, só mock. Decisão: construí o espelho do painel
(`adminTripTypes.ts`) contra a FORMA REAL do servidor, não contra o pacote (que está dessincronizado
desta rota específica — diferente do padrão de `documentReviewTypes.ts`, que espelha um contrato onde
pacote e servidor batem). Reportei como pendência para Vega/Nova reconciliarem.

**Regra de cancelamento (N18) é mais ampla do que o briefing sugeria**: o domínio
(`CANCELLABLE_FROM.admin` em `@vuumbora/domain/trip-lifecycle`) deixa `admin` cancelar de QUALQUER
fase não terminal (`requested` … `in_progress`), não só `in_progress`. O botão "Cancelar corrida"
segue essa lista completa (reescrita sem importar o domínio, mesmo motivo do Dockerfile de
`documentReviewTypes.ts`), não um cheque fixo em `status === 'in_progress'`.

Sem endpoint, mock novo (`adminTripMock.ts`) para a tela ter o que mostrar em dev — 3 corridas
semeadas (procurando motorista, motorista a caminho, em andamento), cancelamento idempotente e com a
mesma régua de transição do domínio. Medido com `playwright-core` em 1440/390: `h1.x` da lista/detalhe
novos bate exatamente com o das telas já migradas (312px a 1440, 16px a 390) — nenhum vazamento de
padrão. Fluxo de cancelamento provado de ponta a ponta no mock (diálogo → confirmação → pílula vira
"Cancelada" → evento novo na linha do tempo com motivo e ator "Equipe de suporte").

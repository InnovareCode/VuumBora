---
name: project_c15_operacao_ao_vivo_admin_qa
description: QA independente da tela de operação ao vivo (C15, admin) sobre cb3c664 — APROVADO; 403 real nas 3 rotas, N18 além de in_progress e admin_audit_log provados no servidor, componente renderizado cobre 403/contract_mismatch/403-tardio
metadata:
  type: project
---

Entrega da Lyra ([[project_c15_operacao_ao_vivo_admin]]), ainda não conferida por ninguém, sobre `cb3c664`
(working tree — arquivos da C15 estavam todos `??` untracked). **APROVADO.**

## O que a Lyra só tinha provado em mock, e eu provei de verdade

1. **403 por papel nas 3 rotas (lista/detalhe/cancelar), não só a lista.** `apps/api/src/trips/admin-route.ts`
   já aplicava `requireAdminRole('dono','operacao')` nas 3; só havia teste de servidor pra lista
   (`trip-lifecycle-routes.test.ts`). Acrescentei teste com Postgres real + `app.inject` provando 403 no
   detalhe E no cancelamento (e que o cancelamento recusado NÃO toca a corrida).
2. **N18 além de `in_progress`:** o teste existente só cancelava a partir de `in_progress`. O front usa
   `CANCELLABLE_BY_ADMIN` com a MESMA lista de `CANCELLABLE_FROM.admin` (`@vuumbora/domain`), mas nada
   provava isso no servidor para uma fase mais cedo. Acrescentei teste cancelando em `driver_assigned` (200,
   `cancelled`) — mutação em `CANCELLABLE_FROM.admin` (reduzi pra só `['in_progress']`) FAZ esse teste
   quebrar (409 em vez de 200), confirmando que pega regressão de verdade.
3. **`admin_audit_log` do cancelamento:** nenhum teste conferia a linha gravada. Acrescentei: `action =
   'trip.admin_cancelled'`, `target_type = 'trip'`, `after.reason` bate com o motivo enviado. Mutação
   (comentar a chamada de `insertAuditLog`) derruba o teste.
4. **Componente renderizado** (`apps/admin/test/adminTripPage.test.ts`, novo, 13 testes, padrão de
   `documentReviewDriverPage.test.ts`): `ActiveTripsPage`/`TripDetailPage` contra porta FALSA (não HTTP real)
   — 403 por papel tira TODO dado sensível da tela (não só a chamada), `contract_mismatch` cai em
   `ErrorState` (nunca "undefined" nem tabela vazia disfarçada de sucesso), botão "Cancelar corrida" segue
   papel + fase (inclusive `requested`, não só `in_progress` — mutação confirma), e 403 TARDIO (depois de já
   ter mostrado dado, seja na atualização manual da lista ou na recarga pós-cancelamento do detalhe) descarta
   tudo — mesmo padrão que quebrou no D7 antes. 4 mutações diferentes (front: `CANCELLABLE_BY_ADMIN`
   restrito; front: 403 tardio não limpa `items`) confirmaram que os testes pegam regressão de verdade, não
   só passam.

## Medição visual (padrão L0-L5, `docs/padrao-layout-admin.md`)

Subi o admin em modo mock (`VITE_API_MODE=mock npm run dev`, SEM tocar `.env.local` que já apontava pra API
HTTP de outro agente em voo) + Playwright (`chromium`, sessão mock via `page.addInitScript` — ver
[[feedback_mock_session_addinitscript_nao_evaluate]]). `h1.x` de `/trips` e `/trips/:id` bate EXATAMENTE com
`/users` (já migrada): 312px a 1440, 16px a 390 — mesma borda, nenhum vazamento de padrão. Capturas em
`C:/Projetos/Web/Vuumbora/.saida/trips-admin/{trips,trip-detail}-{1440,390}.png`.

## Pendência que não é desta fatia

`apps/api/src/trips/admin-service.ts`/`admin-route.ts` e `packages/api-client/src/admin/*` estavam sendo
editados AO VIVO por outro agente (Vega, SOS/`trip_safety_alerts` — `ops.sos`, fora do escopo da C15) durante
toda a minha sessão de QA. Não toquei nesse trabalho; minhas mutações de prova usaram `Edit` (substituição
pontual de string), nunca reescrita de arquivo inteiro, pra não arriscar perder o que o outro agente já
tinha escrito — ver [[feedback_mutacao_em_arquivo_editado_ao_vivo_por_outro_agente]].

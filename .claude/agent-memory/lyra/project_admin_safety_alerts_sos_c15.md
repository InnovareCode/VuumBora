---
name: project_admin_safety_alerts_sos_c15
description: apps/admin — tela de Alertas de SOS (quadro ops.sos, §8/C15), GET /v1/admin/safety-alerts?cursor&limit. Lista por cursor, papel dono/operacao, medido no navegador (1440/390).
metadata:
  type: project
---

Construí sobre `GET /v1/admin/safety-alerts` (`apps/api/src/trips/admin-route.ts` +
`admin-service.ts#listSafetyAlertsForAdminPanel`), rota que já existia pronta — só faltava a tela
(03/12/2026).

**Padrão seguido**: espelho manual do contrato (não importa `@vuumbora/api-client/admin` em runtime,
mesmo motivo do Dockerfile/COPY de [[project_c15_operacao_ao_vivo_admin]]/[[project_d7_fila_documentos_admin]]).
`SAFETY_ALERT_ROLES` é literalmente o MESMO array que `ADMIN_TRIP_ROLES` (reexportado, não duplicado
por valor) porque é o MESMO `preHandler` (`requireTripOpsAccess`) no MESMO arquivo de rota — diferente
do caso Documentos×Corridas, onde os valores coincidem mas são matrizes diferentes por acaso.

Peças: `api/safetyAlertTypes.ts` (DTO + `SAFETY_ALERT_ROLES`), `safetyAlertResponses.ts` (parser fail-closed,
mesmo padrão autocontido de `adminTripResponses.ts`), `safetyAlert.ts` (porta + http), `safetyAlertMock.ts`
(mock explícito, 3 alertas semeados — um sem `point`, pra provar que "Sem localização" aparece e não
`undefined`), `hooks/useSafetyAlerts.ts` (cursor pra frente, `reload()` refaz a PRIMEIRA página —
mesmo padrão de `useDocumentReviewQueue`, `loadMore()` acrescenta ao fim), `pages/SafetyAlertsPage.tsx`
(tabela: Alerta/Corrida/Acionado por/Localização, link pra `/trips/:id` já existente). Entrou no grupo
"Operação" do nav, ao lado de "Corridas ao vivo", ícone `Siren`. Rota lazy em `App.tsx`.

**Decisão de visual**: toda linha leva o destaque "danger" (faixa + fundo tingido), não condicional —
diferente do padrão "vencido" da fila de documentos (que é condicional por item), aqui TODA linha da
tabela é urgência por definição (é uma tabela só de alertas de SOS).

**Medido de verdade** (`playwright-core` 1.60.0 contra `vite` em mock, porta isolada 4455 — ver
[[feedback_medir_site_sem_browser_tool]]): 1440px, `h1.x=312` (bate exatamente com o padrão L0-L4 de
telas `list`, [[project_admin_padrao_layout_l0_l4]]); 3 linhas, ordem mais-recente-primeiro confirmada
por timestamp; link pra corrida com alvo de toque 44px de altura; sem overflow horizontal em 390px;
screenshot 1440 e 390 conferidos visualmente (sem corte, sem vazamento). **Não medido**: o 403 por
papel em tela renderizada de verdade no navegador (o login mock sempre devolve papel `dono` fixo,
`FAKE_USER` em `auth.ts` — não dá pra trocar de papel por e-mail). Essa parte foi provada só pelos 138
testes `node --test` (13 novos cobrindo papel/contrato/paginação/403 tardio, incluindo "Carregar mais"
acrescenta sem substituir a primeira página) — não é a mesma categoria de prova que medir no navegador.

**Armadilha do próprio teste** (não do produto): `formatShortId` corta em 8 caracteres + "…" — um
teste que procura a string INTEIRA de um ID fictício maior que 8 chars no texto renderizado sempre
falha, mesmo com o componente certo. Usar `formatShortId(id)` na asserção, não o ID cru.

`npm run build` passa com `.env.local` real (`VITE_API_MODE=http`); `SafetyAlertsPage` saiu em chunk
próprio (lazy por rota, 5.64 kB), confirmando que o `lazy()` novo em `App.tsx` funcionou.

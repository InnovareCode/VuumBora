---
name: project_m5_c11_c12_avaliacao_favorito_sos_compartilhar
description: M5 C11+C12 — rotas de avaliação, motorista favorito, SOS e link de compartilhamento (03/12/2026); 4ª ocorrência do padrão "tabela+domínio+contrato existem, rota não"
metadata:
  type: project
---

Migração 0029 (Cronos), domínio e contrato do api-client já existiam para 4 funcionalidades — mas
nenhuma tinha rota HTTP. É a 4ª vez que esse exato padrão aparece no projeto (ver
[[defesa-morre-na-camada-http]] na memória do Atlas): regra de negócio sem teste de integração
front-door morre sem ninguém notar.

**Arquivos novos:**
- `apps/api/src/trips/relation-repository.ts` — SQL das 4 tabelas da 0029 (`trip_favorite_drivers`,
  `trip_ratings`, `trip_safety_alerts`, `trip_share_links`).
- `apps/api/src/trips/relation-service.ts` — `rateTrip`, `getFavoriteDriver`/`setFavoriteDriver`/
  `clearFavoriteDriver`, `raiseSafetyAlert`, `shareTrip`, `viewSharedTrip`.
- `apps/api/src/trips/relation-route.ts` — registra as rotas (ver contrato abaixo).
- `apps/api/test/trip-relation-routes.test.ts` — 23 testes, HTTP real contra Postgres real.

**Contrato (para Lyra/Íris):**
- `POST /v1/trips/:id/rating` — passageiro ou motorista, UMA vez por corrida, janela de 7 dias
  depois de `completed_at` (SAVEPOINT isola a violação `UNIQUE(trip_id, rated_by_role)` do resto da
  transação — mesma técnica de [[project_m5_c4_nucleo_corrida_servidor]]). Body opcional
  `favoriteDriver: boolean` seta o favorito na MESMA transação quando `rated_by_role='passenger'`.
- `GET/PUT/DELETE /v1/favorite-driver` — só passageiro; **recusa setar favorito se a corrida citada
  nunca chegou a `completed` com aquele motorista atribuído** (regra do pedido original: "rejeitado
  sem corrida completada"). N22 continua valendo: resposta nunca inclui disponibilidade.
- `POST /v1/trips/:id/sos` (passageiro) e `POST /v1/driver/trips/:id/sos` (motorista) — grava em
  `trip_safety_alerts`; A3 (404, nunca 403, se não for o dono/atribuído).
- `POST /v1/trips/:id/share` — idempotente por `UNIQUE(trip_id)` (não por `idempotency_keys`,
  mesma classe de problema que [[project_m5_c4_nucleo_corrida_servidor]] com FK de accounts).
- `GET /v1/share/:token` — **sem auth**, registrado ANTES do bloco `authConfig` em
  `relation-route.ts`. Expira quando a corrida sai de fase não-terminal (`TERMINAL_STATUSES`) — é
  assim que "expira no fim da corrida" foi implementado, sem coluna de expiração própria.

**Admin — SOS no painel (acréscimo pós-C11/C12, mesmo dia):**
- `GET /v1/admin/safety-alerts` em `apps/api/src/trips/admin-route.ts` +
  `listSafetyAlertsForAdminPanel` em `admin-service.ts` + `listSafetyAlertsForAdmin` em
  `relation-repository.ts`. Cursor (`created_at DESC, id DESC`), teto 50, papel `dono`/`operacao`
  (reaproveita o `readOnly` preHandler que já existia para `/v1/admin/trips`). Auditado
  (`trip.safety_alerts_listed`).

**Postgres de teste:** cluster descartável em `pgdata-5490` (porta 5490), igual à receita de
[[postgres-local-existe-nao-empurre-pro-ci]].

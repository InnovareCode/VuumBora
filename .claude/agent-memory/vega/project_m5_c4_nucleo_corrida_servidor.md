---
name: project-m5-c4-nucleo-corrida-servidor
description: M5 fatia C4 (01-02/12/2026) — pedido/cancelamento/PIN/conclusão/histórico/admin da corrida; dois bugs reais de transação (SAVEPOINT e idempotência admin) e como provar contra Postgres real
metadata:
  type: project
---

Zona: `apps/api/src/trips/` (12 arquivos: types, idempotency, repository, pickup-code-repository, mapping,
passenger-service/-route, driver-service/driver-trip-route, admin-service/-route, index) + teste em
`apps/api/test/trip-lifecycle-routes.test.ts`. Registrado em `app.ts` (só eu toco este arquivo nesta onda, per
combinação com o Atlas). Entregue sem commit (o Atlas commita).

**Bug real 1 — SAVEPOINT antes de um 23505 esperado.** `POST /v1/trips` roda dentro de `withIdempotency`
(trava por `pg_advisory_xact_lock` + grava `idempotency_keys` no fim). Catturar o 23505 de
`trips_one_active_per_passenger`/`trips_fare_quote_key` em JS e devolver um valor normal NÃO limpa o estado do
Postgres: a transação continua ABORTADA, e o `INSERT INTO idempotency_keys` seguinte (dentro do mesmo
`withIdempotency`) falha com 25P02, que o catch genérico transforma em 503 `unavailable` — o 409 certo nunca
sai. Correção: `SAVEPOINT`/`RELEASE SAVEPOINT`/`ROLLBACK TO SAVEPOINT` em volta do `INSERT` arriscado
(exatamente o padrão que o `docs/plano-m5.md` §3.2 já descreve para o despacho: "desfaz até o SAVEPOINT").
**Regra geral para quem mexer em `trips/*.ts` depois:** qualquer `catch` que converte um erro de Postgres
ESPERADO em um valor de retorno normal (não um `throw`), DENTRO de uma transação que ainda vai fazer mais
coisa (gravar idempotência, continuar o fluxo), precisa de `SAVEPOINT` antes do comando arriscado. Sem isso, o
teste nem sempre pega: só aparece quando o comando SEGUINTE também é real (ex.: a prova por mutação).

**Bug real 2 — `idempotency_keys.account_id` tem FK só para `accounts`.** A tabela genérica da 0027 foi
desenhada para passageiro/motorista (conta dos apps); um `admin_users.id` nunca casa na FK (23503). Rotas
ADMIN que mutam (aqui, `POST /v1/admin/trips/:id/cancel`) não podem usar `idempotency.ts#withIdempotency`.
Solução: travar por `pg_advisory_xact_lock` (mesmo mecanismo) e checar replay por
`SELECT ... FROM trip_events WHERE actor_type='admin' AND actor_id=$adminId AND idempotency_key=$chave` —
`trip_events.idempotency_key` já existia na 0027 para exatamente isso. Sem comparação de fingerprint do corpo
(diferente de `withIdempotency`): simplificação aceita para esta única rota. **Se mais rotas admin de corrida
precisarem de idempotência, extraia esse padrão para uma função em `idempotency.ts` em vez de copiar.**

**Decisões de contrato (documentar para Nova/C7):**
- `fare_quotes` (0026) não guarda `address`/`neighborhood`, só `lat/lng/label` — o pedido usa `label` também
  como `address` e `neighborhood` fica `NULL`. Lacuna pré-existente da G4, não desta fatia; se importar,
  `fare_quotes` precisaria de duas colunas novas (migração do Cronos).
- `estimatedPayout`/histórico `payout` do motorista = `fare_quotes.price_cents` cheio, SEM desconto de taxa de
  plataforma (D-23/decisão 7 ainda não definida). Dívida consciente, documentada no código.
- Checklist de `quote-service.ts` (passo 4, recompute HMAC) não se aplica: `RequestRideInput` (C0) só leva
  `quoteId`, nunca a assinatura — não há o que recomputar contra. A ownership já vem do `WHERE account_id=$`.
- Não implementei a dupla trava de `ALLOW_TEST_FARES` em `POST /v1/trips` (checklist pedia): como N17 já
  tranca a rota INTEIRA fora de homologação, e as duas flags são forçadas junto em produção
  (`lib/homologation-flags.ts`), a checagem redundante não muda o resultado prático — Órion deve confirmar.

**O que NÃO está em C4 (gap conhecido para C5):** `searching_driver -> driver_assigned` (aceite de oferta) e
`searching_driver -> failed` (`search_timeout`) não têm handler — `dispatch`/`search_timeout` são enfileirados
(no pedido e na devolução do motorista) mas ficam pendentes até C5 registrar os handlers em `jobs/registry.ts`.
Em produção isso significa: nenhuma corrida sai de `searching_driver` sozinha até C5 subir. Os testes simulam
o aceite por SQL direto (`advanceTo`, mesma técnica de `trip-core-db.test.ts`).

**Como provar (receita completa testada hoje):** Postgres 18 dedicado, `initdb -A trust -U postgres -E UTF8
--locale=C -D <dir>`, `pg_ctl -o "-p 5495" -l <log> start` (sem `-w`), `createdb vuumbora_api_test`,
`CREATE ROLE vuumbora_api LOGIN PASSWORD 'x'; GRANT USAGE ON SCHEMA public TO vuumbora_api;` ANTES de migrar —
**NUNCA `GRANT ALL`** (receita errada que eu mesmo usei antes de descobrir o bug: `GRANT ALL` inclui `CREATE`
no schema, e a migração 0012 só faz `CREATE ROLE`+`GRANT USAGE` quando o papel NÃO existe ainda — pré-criar o
papel com `GRANT ALL` deixa `CREATE` vazando pra sempre, sem nenhuma migração pra revogar; `conferir-papel-api.mjs`
pega isso: "[FALHA] DDL (CREATE TABLE) é recusado"). Migrações 0012+ fazem `GRANT`/`REVOKE` adicionais condicionais
a esse papel já existir, sempre sobre DML, nunca sobre `CREATE` do schema. Migrar com
`pathToFileURL('.../src/migrate.ts')` + `prepararBanco({pool, databaseUrl, criarBanco:false})` via `tsx`
(script temporário DENTRO de `apps/api/`, não em scratchpad — `pg`/`tsx` resolvem módulo pelo diretório do
arquivo, scratchpad não tem `node_modules`). Rodar os testes com `DOTENV_CONFIG_PATH` apontando a um `.env`
cópia com `DATABASE_URL` trocado — nunca editar o `.env` real. `runtime-role.test.ts` e `trip-core-db.test.ts`
(Cronos) continuam verdes contra este banco — prova que o papel restrito tem os grants que C4 precisa.

**Armadilha de teste própria:** `fare_quotes` é IMUTÁVEL (gatilho da 0026) — não dá para `UPDATE expires_at`
para fabricar cotação vencida. Mesma técnica de `trip-core-db.test.ts` para a TTL da oferta: insere com TTL de
1s e espera passar (`setTimeout` 1100ms) — mede o relógio do banco de verdade, não o mocka.

**Rate limit:** toda rota nova precisa de `config.rateLimit` próprio (`rate-limit-coverage.test.ts` falha sem
isso) — acrescentei `TRIP_ROUTES_RATE_LIMIT_MAX` (padrão 60/min) e reusei `adminRouteRateLimit()` nas rotas do
painel. **Aceite pendente:** toda rota nova fora de `/v1/admin` precisa entrar em `ROUTE_POLICY` de
`consent-gate-coverage.test.ts` como `account-gated` (cria compromisso) ou `account-exempt` (com motivo) —
`POST /v1/trips` é a ÚNICA `account-gated` desta fatia.

Ver [[project-m5-c3-fila-trabalhador]] (jobs/registry.ts, onde C5 registra os handlers) e
[[feedback_fastify_hook_async_recusa_nao_para]] (padrão de `preHandler` em cadeia já usado aqui).

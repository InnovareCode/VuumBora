---
name: vuumbora-nucleo-corrida
description: Migracao 0027 (nucleo da corrida, M5/C1) - I1-I7, N15, grafo semeado, transacao aberta vazando entre testes
metadata:
  type: project
---

0027_create_trip_core.sql (docs/plano-m5.md §10, §3.1). Nasce: `trip_status_transitions` (grafo semeado,
I6), `trips`, `trip_offers`, `trip_events` (append-only, I7), `trip_dispatch_exclusions`,
`trip_pickup_codes`/`trip_pickup_attempts` (apagados por gatilho SECURITY DEFINER ao entrar em in_progress
ou fase terminal — N16, mesmo padrão de `fare_quotes_purge_deleted_account`/0026), `idempotency_keys`,
`jobs` (UNIQUE kind+trip_id WHERE pending), `dispatch_settings` (semente Natal 15s/180s/3-10km).

**I1-I4 são índices únicos parciais** (zero código): oferta pendente por corrida/motorista, corrida ativa
por motorista, corrida não-terminal por passageiro. **I5 é padrão de aplicação** (dois UPDATE condicionais
na mesma transação, cada um exigindo 1 linha) — o banco NÃO impede sozinho a corrida que ataca só a
corrida (ver abaixo); quem fecha é a API checando as DUAS contagens antes de comitar. **I6** é gatilho
`trips_guard()` contra a tabela `trip_status_transitions`, semeada com TRIP_TRANSITIONS do domínio MAIS a
aresta de N18 (`in_progress -> cancelled`, ainda ausente do domínio na data desta migração — ver pendência
abaixo). **I7** é `append_only_block_mutation()`, função GENÉRICA por `TG_TABLE_NAME` (admin_audit_log/0012
tinha o nome da tabela hardcoded na mensagem; esta é reutilizável por qualquer tabela append-only futura).
**N15** (categoria imutável) é o mesmo `trips_guard()`: 42501, `trips_category_immutable`.

**Armadilha medida (I5): a 2ª UPDATE (trips) NÃO valida a validade da oferta por si só.** Com
`WHERE status='searching_driver' AND current_offer_id=$offer`, uma oferta VENCIDA ainda deixa esse UPDATE
casar (1 linha) mesmo com `offerRows=0` no UPDATE de `trip_offers` (que tem `expires_at > clock_timestamp()`
na condição). Quem fecha o invariante é a API: só comita se as DUAS contagens vierem 1; senão ROLLBACK. Um
teste que só olhasse a 2ª contagem teria passado sem provar nada — testado por mutação (ver abaixo).

**Armadilha de teste (não do banco): transação aberta que vaza entre testes.** Num teste com `BEGIN` em
conexão dedicada (`pool.connect()`), se um `assert` lança ANTES do `ROLLBACK`/`COMMIT`, o `finally` que só
faz `c.release()` solta a conexão AINDA em transação aberta — o próximo `owner.query()` pode reusar essa
MESMA conexão física e herdar o estado. Sintoma visto: um teste totalmente não relacionado (`trip_events`
append-only) falhou com "Missing expected rejection" porque o INSERT anterior rodou dentro da transação
pendurada do teste anterior. Correção: SEMPRE `await c.query('ROLLBACK').catch(() => undefined)` no
`finally`, antes do `release()` — nunca só no caminho feliz.

**Fixture de motorista aprovado NÃO é direto.** `drivers_guard` (0024/0025) força toda linha nova a nascer
`pending` (ignora o status enviado) e só libera `status='approved'` se `driver_approval_blockers()` vier
vazio — isso exige conta verificada, `link_driver_application()`, etapa 2 completa, veículo e os 5 tipos de
documento federais `approved` (CNH, CRLV, antecedentes, INSS, foto). Não existe atalho; reusei a sequência
de `driver-documents-db.test.ts` (`fullyDocumentedDriver`).

**Regressão real pega só no `npm test` da suíte inteira (não no arquivo isolado): gatilho de TRUNCATE em
`trip_events` quebrou as 5 suítes de identidade.** `identity*.test.ts` resetam estado com `TRUNCATE accounts
CASCADE` entre casos; `accounts -> trips -> trip_events` entra no CASCADE, e minha primeira versão tinha
`trip_events_no_truncate` (BEFORE TRUNCATE) bloqueando até a credencial dona — isso derrubava o `TRUNCATE
accounts CASCADE` inteiro com 42501 em QUALQUER teste de identidade. O precedente já existia e eu não tinha
olhado: `account_consents` (0019) documenta exatamente essa escolha — "NÃO há gatilho de TRUNCATE... os
testes usam TRUNCATE accounts CASCADE, que passa por aqui. A defesa contra TRUNCATE é de privilégio". Corrigi
`trip_events` para o mesmo desenho (UPDATE/DELETE bloqueados pelo gatilho; TRUNCATE só por REVOKE, camada 2).
**Lição geral: qualquer tabela nova alcançável a partir de `accounts` por FK precisa aceitar `TRUNCATE ...
CASCADE` sem gatilho de TRUNCATE — só a app-only guard de UPDATE/DELETE, nunca a de TRUNCATE.** Rodar só o
arquivo novo isolado não pega isso: só apareceu rodando `npm test` (todos os arquivos, concorrência 1).

**Prova por mutação feita nesta fatia** (dropando a proteção e vendo o teste ficar vermelho, depois
restaurando): índice `trip_offers_one_pending_per_trip` (I1), gatilho `trips_guard` (I6 e N15 ficam vermelhos
juntos — é a mesma função), gatilho `trip_events_no_update_delete` (I7). As quatro foram confirmadas.

**Pendência registrada na própria migração para o Vega (C0):** `packages/domain/src/trip-lifecycle.ts`
(`TRIP_TRANSITIONS`) ainda não tem a aresta de N18. O grafo do banco JÁ tem (é o que o plano manda) — por
isso não escrevi um teste comparando programaticamente banco x domínio (acusaria divergência por um motivo
que não é bug, até o C0 landar).

**Setup de Postgres local para rodar a suíte** (sem servidor do dono): ver [vuumbora-identidade-e-auditoria](vuumbora-identidade-e-auditoria.md)
pelo recipe de initdb/pg_ctl/porta; faltava só: `ALTER accounts`/`drivers` fixtures citados acima, e
`DOTENV_CONFIG_PATH` apontando cópia do `.env.example` SEM a linha `DATABASE_URL=` (dotenv não sobrescreve
env já setado, mas o arquivo precisa existir — `ALLOWED_ORIGINS` é exigido pela suíte desde 11/2026).

---
name: vuumbora-m5-5-anonimizacao-trips
description: Migração 0031 (M5-5) — endereço de trips anonimizado 5 anos após a conta excluída; prazo como DADO (privacy_retention_settings), GREATEST(NULL,...) não é "nunca", trips_guard ganha trava de definitividade
metadata:
  type: project
---

0031_anonymize_trip_addresses.sql (01/12/2026). Rollback em docs/sql/rollback/0031_down.sql. Próximo número: 0032.
Decisão do dono em docs/decisoes-do-dono.md M5-5 (commit ef981ea: 5 anos é sugestão da EQUIPE, não confirmação de
advogado — por isso o prazo é dado, não literal).

**Decisão de modelagem (de quem é a exclusão que conta, já que `trips` tem DOIS lados):** o relógio só dispara
quando **TODAS as contas envolvidas na corrida estão excluídas** — `passenger_id` sempre, `driver_id` também
quando não é NULL (corrida que nunca casou não tem motorista). Só o passageiro excluído e vencido NÃO basta se
o motorista ainda está ativo: a corrida pode interessar à defesa DELE. O prazo conta da exclusão MAIS TARDE
entre os dois lados (GREATEST), não da mais antiga.

**Armadilha real pega ESCREVENDO a condição (não só lendo): `GREATEST(a, b)` em Postgres IGNORA NULL — não
propaga como "nunca".** `GREATEST(deleted_at_passageiro, deleted_at_motorista)` com o motorista ainda ATIVO
(`deleted_at` NULL) devolve a data do PASSAGEIRO, não NULL — o oposto do que eu queria (se um lado não foi
excluído, a linha não devia ser candidata NUNCA). A saída: filtrar `p.deleted_at IS NOT NULL AND (driver_id IS
NULL OR d.deleted_at IS NOT NULL)` ANTES do GREATEST na mesma cláusula WHERE — aí, quando os dois (ou só o
passageiro, se não há motorista) já estão garantidos não-NULL, o GREATEST calcula certo. Testado por mutação:
um teste prova exatamente este caso (motorista ativo não é candidato) e outro prova GREATEST com os dois
excluídos em datas diferentes.

**Prazo como DADO, não literal (pedido explícito do Atlas/dono):** `privacy_retention_settings` (tabela
singleton, `id=1`, CHECK `id = 1`) guarda `trip_address_retention INTERVAL`. A função
`anonymize_old_trip_addresses()` lê dessa tabela — trocar o prazo é um `UPDATE`, nunca `CREATE OR REPLACE
FUNCTION`. Mesmo padrão de `dispatch_settings` (0027): "parâmetro por cima do código". Testado: mudar de 5
para 1 ano no meio dos testes já pega retroativamente contas que antes não venciam.

**`trips_guard()` (0027) ganhou uma trava nova:** depois que `address_anonymized_at` é marcado, nenhuma das
colunas de endereço volta atrás — nem para o dono (mesmo espírito de N15/`trips_category_immutable`, mesmo
função, `CREATE OR REPLACE`, zero downtime). `origin_lat/lng` e `destination_lat/lng` perderam o `NOT NULL`
(ALTER metadado, instantâneo) para caber o "não sei mais onde foi"; os CHECKs de faixa e de tamanho de rótulo
continuam valendo para linha NÃO anonimizada (CHECK com operando NULL é UNKNOWN, não viola).

**Fixture de motorista para este teste NÃO precisa ser aprovado** (diferente de `trip-core-db.test.ts`): a FK
de `trips.driver_id` só exige uma linha em `drivers(account_id)`, qualquer `status`. Bastou
`link_driver_application()` (nasce `pending`) + um veículo — sem os 5 documentos federais. Ver
[[vuumbora-nucleo-corrida]] para o fixture COMPLETO (quando o status aprovado importa).

**Armadilha de teste (isolamento, não do banco): estado GLOBAL (`privacy_retention_settings`, uma linha só)
compartilhado por todos os testes do arquivo, numa suíte que roda sequencial no MESMO banco.** Um teste que
baixa o prazo para pegar sua própria linha também resgata candidatas "esquecidas" de testes ANTERIORES que
ficaram deliberadamente dentro do prazo antigo (ex.: conta excluída há 4 anos, prazo 5 anos — ninguém
anonimiza — some quando outro teste baixa o prazo para 1 ano). Sintoma: `assert.equal(await run(), N)` falha
por contagem (2 em vez de 1) mesmo com a lógica certa. Correção: depois de mudar um parâmetro GLOBAL, não
confiar na contagem AGREGADA da chamada — conferir a PRÓPRIA linha (`tripRow(tripId)`), que é imune a
candidatas de outros testes.

Simulei "conta excluída há N anos" com `UPDATE accounts SET status='deleted', deleted_at = now() -
make_interval(years => N)` DIRETO (sem `session_replication_role=replica`): não existe gatilho que recusa ou
reescreve `deleted_at` fora de `delete_account()` (que só é usado para o caminho real da API) — útil porque
`delete_account()` sempre grava `now()`, nunca um valor passado.

Suíte completa `apps/api` rodada por mim, Postgres 18 local (porta 5441, `-E UTF8 --locale=C`, ver
[[vuumbora-identidade-e-auditoria]]): 792/792, 0 falhas.

**Provado por mutação (não só lido):** reaplicando no banco uma versão da função SEM o filtro de motorista
(só olha `passenger.deleted_at`), os dois testes de "lado do motorista" falham na hora (a corrida anonimiza
mesmo com motorista ativo, e ignora o GREATEST). Reaplicando `trips_guard()` na forma da 0027 (sem a trava de
M5-5), o teste de definitividade falha (o UPDATE que deveria ser recusado passa). As duas vezes, reaplicar a
0031 de verdade (`psql -f migrations/0031_...sql`, idempotente) devolveu a suíte a 9/9.

**Pendência para o Vega:** `anonymize_old_trip_addresses(lote)` existe e tem `GRANT EXECUTE` para
`vuumbora_api`, mas **nada chama ela ainda** — mesma lacuna que já existia em `purge_fare_quotes` antes do
Vega escrever `scripts/purge-fare-quotes.mjs` (0026/0030). Sugestão de nome simétrico:
`scripts/anonymize-trip-addresses.mjs` + `npm run trips:anonymize-addresses`, mesmo contrato (lote, trava
consultiva `pg_try_advisory_lock`, só contagens no log, roda em cron do operador).

Ver [[vuumbora-fix-0030-purge-trip-fk]] (o mesmo par passenger/driver em `trips`, a pendência que esta
migração resolve) e [[vuumbora-nucleo-corrida]] (schema de `trips`, `trips_guard`).

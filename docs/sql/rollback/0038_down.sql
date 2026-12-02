-- Reverte 0038. Rodar com a credencial DONA do banco.
--
-- ATENÇÃO: isto reabre o bug corrigido pela 0038 — reagendar o PRÓPRIO trabalho (`dispatch`/`expire_offer`)
-- enquanto ele está rodando (dentro de `claimAndRun`) volta a colidir com a linha em execução e o
-- reagendamento é descartado em silêncio (`enqueueJob`/`enqueueOrRescheduleJob`, `ON CONFLICT DO
-- NOTHING`/`DO UPDATE`). Só descer isto junto com a reversão de `src/jobs/queue.ts` para o predicado antigo
-- (`WHERE status = 'pending'`, sem `locked_at IS NULL`) — caindo só o índice e deixando o código novo, todo
-- `INSERT` de `enqueueJob`/`enqueueOrRescheduleJob` falha com 42P10 (nenhum índice único casa a
-- especificação de conflito do `ON CONFLICT`).
BEGIN;

DROP INDEX IF EXISTS jobs_one_free_pending_per_trip_kind;

CREATE UNIQUE INDEX IF NOT EXISTS jobs_one_pending_per_trip_kind ON jobs (kind, trip_id) WHERE status = 'pending';

COMMENT ON TABLE jobs IS
    'Fila de trabalhos (N11). UNIQUE (kind, trip_id) WHERE pending: nunca dois do mesmo tipo no ar para a mesma corrida.';

DELETE FROM schema_migrations WHERE id = '0038_jobs_allow_reschedule_while_running.sql';

COMMIT;

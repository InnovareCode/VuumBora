-- Reverte 0032. Rodar com a credencial DONA do banco.
--
-- Totalmente reversível: a 0032 só CRIOU gatilhos/funções de `NOTIFY` (nenhuma tabela, nenhuma coluna,
-- nenhum dado gravado em lugar nenhum — `pg_notify` não persiste nada). Descer isto apaga os três
-- gatilhos e as três funções; não há "dado perdido" para avisar, diferente de 0031/0030/0022.
--
-- ATENÇÃO (efeito funcional, não de schema): depois disto, `GET /v1/realtime` (fatia C6) para de
-- receber qualquer `trip.status`/`trip.location`/revogação de sessão em tempo real — a API continua
-- funcionando pelo REST normalmente, só o PUSH do WebSocket fica mudo até a 0032 subir de novo.
BEGIN;

DROP TRIGGER IF EXISTS refresh_token_families_notify_revoked ON refresh_token_families;
DROP FUNCTION IF EXISTS refresh_token_families_notify_revoked();

DROP TRIGGER IF EXISTS trip_location_points_notify ON trip_location_points;
DROP FUNCTION IF EXISTS trip_location_points_notify();

DROP TRIGGER IF EXISTS trips_notify_event ON trips;
DROP FUNCTION IF EXISTS trips_notify_event();

DELETE FROM schema_migrations WHERE id = '0032_notify_realtime_events.sql';

COMMIT;

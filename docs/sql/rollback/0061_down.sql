-- Reverte 0061. Rodar com a credencial DONA do banco.
BEGIN;

DROP TRIGGER IF EXISTS accounts_purge_driver_presence_periods ON accounts;
DROP FUNCTION IF EXISTS driver_presence_periods_purge_deleted_account();

DROP TRIGGER IF EXISTS driver_online_state_track_periods ON driver_online_state;
DROP FUNCTION IF EXISTS driver_online_state_track_periods();

DROP TABLE IF EXISTS driver_presence_periods;

DELETE FROM schema_migrations WHERE id = '0061_create_driver_presence_periods.sql';

COMMIT;

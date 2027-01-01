-- Reverte 0063. Rodar com a credencial DONA do banco. O que já foi apagado não volta.
BEGIN;
DROP FUNCTION IF EXISTS purge_identity_leftovers(INTEGER);
DELETE FROM schema_migrations WHERE id = '0063_purge_identity_leftovers.sql';
COMMIT;

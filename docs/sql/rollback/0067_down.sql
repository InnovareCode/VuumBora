-- Reverte 0067. Rodar com a credencial DONA do banco, depois de voltar o servidor à versão anterior. Apaga as conversas em andamento.
BEGIN;
DROP TRIGGER IF EXISTS trips_close_conversation ON trips;
DROP FUNCTION IF EXISTS trips_close_conversation();
DROP TABLE IF EXISTS trip_messages;
DROP FUNCTION IF EXISTS trip_messages_guard();
DROP FUNCTION IF EXISTS trip_messages_notify();
DELETE FROM schema_migrations WHERE id = '0067_create_trip_messages.sql';
COMMIT;

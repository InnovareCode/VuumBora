-- Reverte 0050. Rodar com a credencial DONA do banco.
BEGIN;

DROP TABLE IF EXISTS privacy_export_tokens;
DROP TABLE IF EXISTS privacy_request_deadlines;
DROP TABLE IF EXISTS privacy_request_events;
DROP TRIGGER IF EXISTS privacy_requests_guard_trigger ON privacy_requests;
DROP TABLE IF EXISTS privacy_requests;
DROP TABLE IF EXISTS privacy_request_transitions;

DROP FUNCTION IF EXISTS privacy_requests_guard();
DROP FUNCTION IF EXISTS privacy_request_events_block_mutation();

DELETE FROM schema_migrations WHERE id = '0050_create_privacy_request_queue.sql';

COMMIT;

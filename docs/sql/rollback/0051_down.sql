-- Reverte 0051. Rodar com a credencial DONA do banco.
BEGIN;

DROP TABLE IF EXISTS risk_holds;
DROP TABLE IF EXISTS risk_signals;
DROP TABLE IF EXISTS risk_cases;
DROP TABLE IF EXISTS risk_rules;

DROP FUNCTION IF EXISTS risk_signals_guard();
DROP FUNCTION IF EXISTS risk_rules_notify_changed();

DELETE FROM schema_migrations WHERE id = '0051_create_risk_tables.sql';

COMMIT;

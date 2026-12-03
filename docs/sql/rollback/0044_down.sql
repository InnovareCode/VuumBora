-- Reverte 0044. Rodar com a credencial DONA do banco.
--
-- APAGA toda versão de comissão/taxa de cancelamento (histórico de preço é auditoria financeira).
-- Exportar antes se precisar manter histórico:
--   pg_dump --data-only -t platform_fee_versions -t platform_fee_rates ...
-- NUNCA rodar isto se `trips.platform_fee_version_id` (M6) já existir e referenciar linhas aqui.
BEGIN;

DROP TRIGGER IF EXISTS platform_fee_versions_notify_changed ON platform_fee_versions;
DROP FUNCTION IF EXISTS platform_fee_versions_notify_changed();

DROP VIEW IF EXISTS current_platform_fees;
DROP VIEW IF EXISTS platform_fee_version_periods;

DROP TABLE IF EXISTS platform_fee_rates;
DROP TABLE IF EXISTS platform_fee_versions;

DROP FUNCTION IF EXISTS current_platform_fee_version(TEXT);
DROP FUNCTION IF EXISTS platform_fee_rates_guard();
DROP FUNCTION IF EXISTS platform_fee_versions_guard();
DROP FUNCTION IF EXISTS platform_fee_catalog_no_truncate();

DELETE FROM schema_migrations WHERE id = '0044_create_platform_fee_versions.sql';

COMMIT;

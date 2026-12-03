-- Reverte 0041. Rodar com a credencial DONA do banco.
--
-- APAGA toda credencial de gateway cadastrada (cifrada) e o roteamento Pix/cartão. Exportar antes se
-- precisar manter histórico:
--   pg_dump --data-only -t payment_gateway_configs -t payment_settings ...
BEGIN;

DROP TRIGGER IF EXISTS payment_settings_notify_changed ON payment_settings;
DROP TRIGGER IF EXISTS payment_gateway_configs_notify_changed ON payment_gateway_configs;
DROP FUNCTION IF EXISTS payment_settings_notify_changed();

DROP TRIGGER IF EXISTS payment_settings_bump_config_version ON payment_settings;
DROP TRIGGER IF EXISTS payment_settings_set_updated_at ON payment_settings;
DROP TRIGGER IF EXISTS payment_gateway_configs_bump_config_version ON payment_gateway_configs;
DROP TRIGGER IF EXISTS payment_gateway_configs_set_updated_at ON payment_gateway_configs;

DROP TABLE IF EXISTS payment_settings;
DROP TABLE IF EXISTS payment_gateway_configs;

DELETE FROM schema_migrations WHERE id = '0041_create_payment_gateway_settings.sql';

COMMIT;

-- Reverte 0042. Rodar com a credencial DONA do banco.
--
-- APAGA a configuração do provedor de geografia (inclusive o token cifrado, se já tiver sido semeado ou
-- salvo pelo painel). Depois disto, sem a tabela, o código volta a precisar das variáveis MAPBOX_*/GEO_*
-- diretamente (reverter também o código que lê daqui, Vega).
BEGIN;

DROP TRIGGER IF EXISTS geo_provider_settings_notify_changed ON geo_provider_settings;
DROP FUNCTION IF EXISTS geo_provider_settings_notify_changed();
DROP TRIGGER IF EXISTS geo_provider_settings_bump_config_version ON geo_provider_settings;
DROP TRIGGER IF EXISTS geo_provider_settings_set_updated_at ON geo_provider_settings;

DROP TABLE IF EXISTS geo_provider_settings;

DELETE FROM schema_migrations WHERE id = '0042_create_geo_provider_settings.sql';

COMMIT;

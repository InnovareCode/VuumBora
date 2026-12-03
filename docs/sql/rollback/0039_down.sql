-- Reverte 0039. Rodar com a credencial DONA do banco.
--
-- Remove o direito de escrita do papel de runtime em dispatch_settings (volta à regra da 0027, "só o
-- operador escreve"), os gatilhos de versão/NOTIFY e as colunas novas. ATENÇÃO: depois disto, qualquer
-- rota admin que dependa de favorite_max_eta_s/favorite_max_multiple/missed_offers_threshold/
-- candidate_limit/quote_ttl_seconds/updated_by/config_version perde a coluna — descer o código (Vega)
-- ANTES ou junto, senão a rota passa a falhar com "coluna não existe".
BEGIN;

REVOKE UPDATE (
    offer_ttl_seconds, search_timeout_seconds, initial_radius_km, max_radius_km,
    supply_high_min_drivers, supply_eta_range_width_s, supply_radius_km,
    favorite_max_eta_s, favorite_max_multiple, missed_offers_threshold, candidate_limit,
    quote_ttl_seconds, updated_by
) ON dispatch_settings FROM vuumbora_api;

DROP TRIGGER IF EXISTS dispatch_settings_notify_changed ON dispatch_settings;
DROP FUNCTION IF EXISTS dispatch_settings_notify_changed();
DROP TRIGGER IF EXISTS dispatch_settings_bump_config_version ON dispatch_settings;

ALTER TABLE dispatch_settings
    DROP CONSTRAINT IF EXISTS dispatch_settings_favorite_max_eta_s_range,
    DROP CONSTRAINT IF EXISTS dispatch_settings_favorite_max_multiple_range,
    DROP CONSTRAINT IF EXISTS dispatch_settings_missed_offers_threshold_range,
    DROP CONSTRAINT IF EXISTS dispatch_settings_candidate_limit_range,
    DROP CONSTRAINT IF EXISTS dispatch_settings_quote_ttl_seconds_range;

ALTER TABLE dispatch_settings
    DROP COLUMN IF EXISTS favorite_max_eta_s,
    DROP COLUMN IF EXISTS favorite_max_multiple,
    DROP COLUMN IF EXISTS missed_offers_threshold,
    DROP COLUMN IF EXISTS candidate_limit,
    DROP COLUMN IF EXISTS quote_ttl_seconds,
    DROP COLUMN IF EXISTS updated_by,
    DROP COLUMN IF EXISTS config_version;

COMMENT ON TABLE dispatch_settings IS 'Parâmetros de despacho por cidade (§14, item 8): mudam sem deploy, só o operador escreve.';

-- `bump_config_version()` é reusada por 0041-0044: só sai daqui se nenhuma delas ainda existir (rollback
-- em ordem — 0044 a 0040 primeiro). CASCADE é rede de segurança se a ordem for descumprida.
DROP FUNCTION IF EXISTS bump_config_version() CASCADE;

DELETE FROM schema_migrations WHERE id = '0039_dispatch_settings_admin_editable.sql';

COMMIT;

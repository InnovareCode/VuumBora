-- Reverte 0034. Rodar com a credencial DONA do banco.
--
-- Remove as duas colunas novas de dispatch_settings (supply_high_min_drivers, supply_eta_range_width_s)
-- e os CHECKs delas. ATENÇÃO: depois disto, `estimate-supply.ts` (`findDispatchSettings`) volta a usar
-- os valores padrão embutidos no código (`DEFAULT_SETTINGS`/fallback de leitura) para TODA cidade — a
-- fatia C5b continua funcionando (nunca lança, nunca bloqueia a cotação), só deixa de ser ajustável sem
-- deploy.
BEGIN;

ALTER TABLE dispatch_settings
    DROP CONSTRAINT IF EXISTS dispatch_settings_supply_high_min_drivers_range,
    DROP CONSTRAINT IF EXISTS dispatch_settings_supply_eta_range_width_range;

ALTER TABLE dispatch_settings
    DROP COLUMN IF EXISTS supply_high_min_drivers,
    DROP COLUMN IF EXISTS supply_eta_range_width_s;

DELETE FROM schema_migrations WHERE id = '0034_add_quote_supply_settings.sql';

COMMIT;

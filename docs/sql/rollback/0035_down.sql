-- Reverte 0035. Rodar com a credencial DONA do banco.
--
-- Remove a coluna supply_radius_km de dispatch_settings e o CHECK dela. ATENÇÃO: depois disto,
-- `estimate-supply.ts` (`findDispatchSettings`) volta a usar o valor padrão embutido no código
-- (`DEFAULT_SETTINGS.supplyRadiusKm`) para TODA cidade — a fatia C5b continua funcionando, só deixa
-- de ser ajustável sem deploy.
BEGIN;

ALTER TABLE dispatch_settings
    DROP CONSTRAINT IF EXISTS dispatch_settings_supply_radius_range;

ALTER TABLE dispatch_settings
    DROP COLUMN IF EXISTS supply_radius_km;

DELETE FROM schema_migrations WHERE id = '0035_add_quote_supply_radius.sql';

COMMIT;

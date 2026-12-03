-- Configuração do provedor de geografia (Mapbox), editável pelo painel (arquitetura de configuração
-- editável, `docs/arquitetura-configuracao-painel.md` §2.4, F2). Singleton SEMEADO VAZIO por esta
-- migração: `seeded_from_env_at` é preenchido UMA vez pela API no boot, lendo as variáveis de ambiente
-- (MAPBOX_SERVER_TOKEN, MAPBOX_TIMEOUT_MS, ...) e cifrando o token — rotina de Vega, não desta migração.
-- Depois disso quem manda é o painel; o boot ignora as variáveis (loga o nome das que ainda existirem).
--
-- Segredo SEMPRE em coluna `*_enc` (AES-256-GCM, `lib/secret-box.ts`). NUNCA texto claro.
--
-- Privilégio: SELECT, UPDATE — sem INSERT, porque a linha única vem desta migração (nunca de uma
-- requisição da API). Nunca DELETE/TRUNCATE.
--
-- Reversão: docs/sql/rollback/0042_down.sql.

CREATE TABLE IF NOT EXISTS geo_provider_settings (
    id                          SMALLINT    PRIMARY KEY DEFAULT 1,
    server_token_enc            TEXT        NULL,
    timeout_ms                  INTEGER     NOT NULL DEFAULT 5000,
    directions_profile          TEXT        NOT NULL DEFAULT 'driving',
    cache_ttl_seconds           INTEGER     NOT NULL DEFAULT 0,
    daily_budget_geocoding      INTEGER     NOT NULL DEFAULT 0,
    daily_budget_searchbox      INTEGER     NOT NULL DEFAULT 0,
    daily_budget_reverse        INTEGER     NOT NULL DEFAULT 0,
    daily_budget_directions     INTEGER     NOT NULL DEFAULT 0,
    search_per_minute           INTEGER     NOT NULL DEFAULT 0,
    search_per_day              INTEGER     NOT NULL DEFAULT 0,
    reverse_per_minute          INTEGER     NOT NULL DEFAULT 0,
    reverse_per_day             INTEGER     NOT NULL DEFAULT 0,
    quotes_per_minute           INTEGER     NOT NULL DEFAULT 0,
    quotes_per_day              INTEGER     NOT NULL DEFAULT 0,
    quote_supply_probe_per_minute INTEGER   NOT NULL DEFAULT 0,
    matrix_timeout_ms           INTEGER     NOT NULL DEFAULT 1000,
    matrix_per_minute           INTEGER     NOT NULL DEFAULT 0,
    -- NULL = o boot ainda não semeou a partir do ambiente (primeiro boot). Preenchida uma vez; depois,
    -- quem manda é o painel (as variáveis MAPBOX_*/GEO_*/QUOTES_*/DISPATCH_MATRIX_* passam a ser ignoradas).
    seeded_from_env_at          TIMESTAMPTZ NULL,
    updated_by                  UUID        NULL REFERENCES admin_users (id),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    config_version              BIGINT      NOT NULL DEFAULT 1,
    CONSTRAINT geo_provider_settings_singleton CHECK (id = 1),
    CONSTRAINT geo_provider_settings_timeout_ms_range CHECK (timeout_ms BETWEEN 500 AND 10000),
    CONSTRAINT geo_provider_settings_directions_profile_valid CHECK (
        directions_profile IN ('driving', 'driving-traffic', 'walking', 'cycling')),
    CONSTRAINT geo_provider_settings_cache_ttl_seconds_range CHECK (cache_ttl_seconds BETWEEN 0 AND 600),
    CONSTRAINT geo_provider_settings_daily_budget_geocoding_range CHECK (daily_budget_geocoding >= 0),
    CONSTRAINT geo_provider_settings_daily_budget_searchbox_range CHECK (daily_budget_searchbox >= 0),
    CONSTRAINT geo_provider_settings_daily_budget_reverse_range CHECK (daily_budget_reverse >= 0),
    CONSTRAINT geo_provider_settings_daily_budget_directions_range CHECK (daily_budget_directions >= 0),
    CONSTRAINT geo_provider_settings_search_per_minute_range CHECK (search_per_minute >= 0),
    CONSTRAINT geo_provider_settings_search_per_day_range CHECK (search_per_day >= 0),
    CONSTRAINT geo_provider_settings_reverse_per_minute_range CHECK (reverse_per_minute >= 0),
    CONSTRAINT geo_provider_settings_reverse_per_day_range CHECK (reverse_per_day >= 0),
    CONSTRAINT geo_provider_settings_quotes_per_minute_range CHECK (quotes_per_minute >= 0),
    CONSTRAINT geo_provider_settings_quotes_per_day_range CHECK (quotes_per_day >= 0),
    CONSTRAINT geo_provider_settings_quote_supply_probe_per_minute_range CHECK (quote_supply_probe_per_minute >= 0),
    CONSTRAINT geo_provider_settings_matrix_timeout_ms_range CHECK (matrix_timeout_ms BETWEEN 100 AND 5000),
    CONSTRAINT geo_provider_settings_matrix_per_minute_range CHECK (matrix_per_minute >= 0)
);

COMMENT ON TABLE geo_provider_settings IS
    'Configuração do provedor de geografia (Mapbox), singleton. seeded_from_env_at NULL = boot ainda não leu o ambiente; depois disso, só o painel manda. Token cifrado em server_token_enc.';

INSERT INTO geo_provider_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS geo_provider_settings_set_updated_at ON geo_provider_settings;
CREATE TRIGGER geo_provider_settings_set_updated_at BEFORE UPDATE ON geo_provider_settings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS geo_provider_settings_bump_config_version ON geo_provider_settings;
CREATE TRIGGER geo_provider_settings_bump_config_version BEFORE UPDATE ON geo_provider_settings
    FOR EACH ROW EXECUTE FUNCTION bump_config_version();

CREATE OR REPLACE FUNCTION geo_provider_settings_notify_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('settings_changed', 'geo');
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS geo_provider_settings_notify_changed ON geo_provider_settings;
CREATE TRIGGER geo_provider_settings_notify_changed AFTER UPDATE ON geo_provider_settings
    FOR EACH ROW EXECUTE FUNCTION geo_provider_settings_notify_changed();

-- Privilégios do papel de runtime (camada 2). A 0012 deixou DML completo como padrão para tabela nova; o
-- REVOKE é aqui. O boot semeia com UPDATE (seeded_from_env_at IS NULL), não com INSERT.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0042] o papel vuumbora_api não existe; geo_provider_settings segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        REVOKE INSERT, DELETE, TRUNCATE ON geo_provider_settings FROM vuumbora_api;
        GRANT SELECT, UPDATE ON geo_provider_settings TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0042] sem permissão para ajustar grants; geo_provider_settings segue só com o operador.';
    END;
END;
$$;

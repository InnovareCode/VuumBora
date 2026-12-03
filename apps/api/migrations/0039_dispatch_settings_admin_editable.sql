-- Painel admin ganha direito de ESCREVER em dispatch_settings (arquitetura de configuração editável,
-- `docs/arquitetura-configuracao-painel.md` §2.2, F1). Decisão do dono, 03/12/2026: toda a configuração
-- da VuumBora passa a ser editável pelo painel — inclusive despacho, que a 0027 reservou "só para o
-- operador escreve". Isto MUDA DE PROPÓSITO, conscientemente, aquela regra: não é reversão da 0027, é
-- decisão posterior e explícita do dono sobre ONDE o parâmetro deve morar.
--
-- O que segura o risco de abrir escrita para o papel de runtime (R2 do documento): GRANT por COLUNA (nunca
-- a tabela inteira), CHECK de faixa em cada coluna nova (o pior valor possível continua limitado pelo
-- banco, não só pela rota admin) e as interdependências que já existiam (`dispatch_settings_radius_range`,
-- 0027; `supply_radius_km <= max_radius_km`, 0035) continuam valendo sem mudança.
--
-- Colunas novas (zero downtime: só ADD COLUMN ... DEFAULT, sem reescrever a tabela):
--   favorite_max_eta_s       — hoje a constante FAVORITE_MAX_ETA_S (dispatch-job.ts), 600s = 10min.
--   favorite_max_multiple    — hoje FAVORITE_MAX_MULTIPLE_OF_NEAREST (dispatch-job.ts), 2.
--   missed_offers_threshold  — hoje MISSED_OFFERS_THRESHOLD (expire-job.ts), 2.
--   candidate_limit          — hoje CANDIDATE_LIMIT (dispatch-job.ts), 10; teto 24 = MAX_DESTINATIONS da Matrix.
--   quote_ttl_seconds        — hoje QUOTE_TTL_SECONDS (domain/geo-fare-rules.ts), 300s.
--   updated_by, config_version — auditoria e controle de concorrência otimista (`expectedConfigVersion`
--                                 no contrato admin); Vega lê/grava estas colunas, não cria linha nova
--                                 (cidade nova continua sendo migração).
--
-- `bump_config_version()` é genérica: as próximas migrações de configuração (0041-0044) reusam a MESMA
-- função, nunca redefinem.
--
-- `pg_notify('settings_changed', 'dispatch:<city_code>')`: mesmo padrão de canal da 0032 (identificador
-- só, o ouvinte relê a linha). Os dois processos (API e worker.ts) descartam o cache do domínio ao ouvir.
--
-- Reversão: docs/sql/rollback/0039_down.sql.

CREATE OR REPLACE FUNCTION bump_config_version() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.config_version := OLD.config_version + 1;
    RETURN NEW;
END;
$$;

ALTER TABLE dispatch_settings
    ADD COLUMN IF NOT EXISTS favorite_max_eta_s      SMALLINT    NOT NULL DEFAULT 600,
    ADD COLUMN IF NOT EXISTS favorite_max_multiple    NUMERIC(3,1) NOT NULL DEFAULT 2,
    ADD COLUMN IF NOT EXISTS missed_offers_threshold  SMALLINT    NOT NULL DEFAULT 2,
    ADD COLUMN IF NOT EXISTS candidate_limit          SMALLINT    NOT NULL DEFAULT 10,
    ADD COLUMN IF NOT EXISTS quote_ttl_seconds        SMALLINT    NOT NULL DEFAULT 300,
    ADD COLUMN IF NOT EXISTS updated_by               UUID        NULL REFERENCES admin_users (id),
    ADD COLUMN IF NOT EXISTS config_version           BIGINT      NOT NULL DEFAULT 1;

ALTER TABLE dispatch_settings
    ADD CONSTRAINT dispatch_settings_favorite_max_eta_s_range CHECK (favorite_max_eta_s BETWEEN 60 AND 1800),
    ADD CONSTRAINT dispatch_settings_favorite_max_multiple_range CHECK (favorite_max_multiple BETWEEN 1 AND 5),
    ADD CONSTRAINT dispatch_settings_missed_offers_threshold_range CHECK (missed_offers_threshold BETWEEN 1 AND 10),
    ADD CONSTRAINT dispatch_settings_candidate_limit_range CHECK (candidate_limit BETWEEN 1 AND 24),
    ADD CONSTRAINT dispatch_settings_quote_ttl_seconds_range CHECK (quote_ttl_seconds BETWEEN 60 AND 900);

COMMENT ON TABLE dispatch_settings IS
    'Parâmetros de despacho por cidade (§14, item 8). Desde 03/12/2026 (decisão do dono): editável pelo painel — o papel de runtime tem UPDATE só nas colunas listadas em 0039 (GRANT por coluna); city_code e created_at continuam só do operador.';
COMMENT ON COLUMN dispatch_settings.favorite_max_eta_s IS 'C2 (favorito): tempo máximo até o favorito para a oferta direta disparar (antes: constante FAVORITE_MAX_ETA_S).';
COMMENT ON COLUMN dispatch_settings.favorite_max_multiple IS 'C2 (favorito): múltiplo do ETA do candidato mais próximo que ainda aceita o favorito (antes: FAVORITE_MAX_MULTIPLE_OF_NEAREST).';
COMMENT ON COLUMN dispatch_settings.missed_offers_threshold IS 'C1 (despacho): ofertas perdidas em sequência até forçar o motorista offline (antes: MISSED_OFFERS_THRESHOLD).';
COMMENT ON COLUMN dispatch_settings.candidate_limit IS 'C1 (despacho): teto de candidatos buscados por rodada (antes: CANDIDATE_LIMIT; teto 24 = MAX_DESTINATIONS da Matrix).';
COMMENT ON COLUMN dispatch_settings.quote_ttl_seconds IS 'G1/G9 (cotação): validade da cotação de preço (antes: QUOTE_TTL_SECONDS).';
COMMENT ON COLUMN dispatch_settings.config_version IS 'Incrementada pelo gatilho a cada UPDATE; suporta o `expectedConfigVersion` do contrato admin (409 config_conflict).';

DROP TRIGGER IF EXISTS dispatch_settings_bump_config_version ON dispatch_settings;
CREATE TRIGGER dispatch_settings_bump_config_version BEFORE UPDATE ON dispatch_settings
    FOR EACH ROW EXECUTE FUNCTION bump_config_version();

CREATE OR REPLACE FUNCTION dispatch_settings_notify_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('settings_changed', 'dispatch:' || NEW.city_code);
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS dispatch_settings_notify_changed ON dispatch_settings;
CREATE TRIGGER dispatch_settings_notify_changed AFTER UPDATE ON dispatch_settings
    FOR EACH ROW EXECUTE FUNCTION dispatch_settings_notify_changed();

-- Privilégios do papel de runtime (camada 2): GRANT POR COLUNA, nunca a tabela inteira. A linha nasce só
-- por migração (cidade nova); por isso nem INSERT. Nunca DELETE/TRUNCATE (já revogados pela 0027).
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0039] o papel vuumbora_api não existe; dispatch_settings segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        GRANT UPDATE (
            offer_ttl_seconds, search_timeout_seconds, initial_radius_km, max_radius_km,
            supply_high_min_drivers, supply_eta_range_width_s, supply_radius_km,
            favorite_max_eta_s, favorite_max_multiple, missed_offers_threshold, candidate_limit,
            quote_ttl_seconds, updated_by
        ) ON dispatch_settings TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0039] sem permissão para ajustar grants; dispatch_settings segue só com o operador.';
    END;
END;
$$;

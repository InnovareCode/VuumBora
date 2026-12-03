-- Comissão da plataforma e taxa de cancelamento, VERSIONADAS (arquitetura de configuração editável,
-- `docs/arquitetura-configuracao-painel.md` §2.5, F4). Mesma FORMA da tarifa (`fare_rule_versions`/
-- `fare_rule_rates`, 0026) porque é dinheiro e precisa responder "qual regra valia nesta corrida":
-- rascunho -> publicada (valid_from preenchido pelo gatilho, com o relógio do banco) -> imutável.
-- `valid_to` não é coluna: é o `valid_from` da versão seguinte (view `platform_fee_version_periods`).
--
-- Comissão em PONTOS-BASE (2000 = 20%); o valor em centavos da corrida é calculado no servidor e gravado
-- como centavos fixos no split (decisão D-03 do documento de gateway: nunca percentual direto do
-- gateway). Os NÚMEROS (cortes da faixa 20-25%, taxa de cancelamento) são do dono (decisões 3 e 15); esta
-- migração só dá a estrutura — nenhuma versão é semeada aqui.
--
-- `trips.platform_fee_version_id` (carimbo da regra na corrida) é coluna do M6, não desta migração.
--
-- Privilégio: platform_fee_versions → SELECT, INSERT, UPDATE (o gatilho limita o UPDATE ao rascunho, como
-- fare_rule_versions); platform_fee_rates → SELECT, INSERT (valor só entra, nunca muda depois de
-- publicado). Nunca DELETE/TRUNCATE nas duas.
--
-- Reversão: docs/sql/rollback/0044_down.sql.

CREATE TABLE IF NOT EXISTS platform_fee_versions (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    city_code       TEXT        NOT NULL REFERENCES cities (code),
    -- Sempre o dono (step-up na rota); diferente de fare_rule_versions, não há versão de teste sem autor.
    created_by      UUID        NOT NULL REFERENCES admin_users (id),
    -- Idempotency-Key de POST /v1/admin/settings/platform-fees: a mesma chave do mesmo dono devolve a mesma versão.
    idempotency_key TEXT        NULL,
    note            TEXT        NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- NULL = rascunho. Preenchido pelo gatilho ao publicar; depois disso, imutável.
    valid_from      TIMESTAMPTZ NULL,
    CONSTRAINT platform_fee_versions_note_len CHECK (note IS NULL OR length(btrim(note)) BETWEEN 1 AND 500),
    CONSTRAINT platform_fee_versions_idempotency_key_len CHECK (
        idempotency_key IS NULL OR length(idempotency_key) BETWEEN 1 AND 200)
);

CREATE UNIQUE INDEX IF NOT EXISTS platform_fee_versions_idempotency_key
    ON platform_fee_versions (created_by, idempotency_key) WHERE idempotency_key IS NOT NULL;

COMMENT ON TABLE platform_fee_versions IS
    'Comissão e taxa de cancelamento versionadas (decisões 3/15 do dono). Rascunho -> publicada (valid_from) -> imutável, mesma forma de fare_rule_versions.';

CREATE TABLE IF NOT EXISTS platform_fee_rates (
    version_id             UUID    NOT NULL REFERENCES platform_fee_versions (id) ON DELETE CASCADE,
    category_slug          TEXT    NOT NULL REFERENCES ride_categories (slug),
    -- Pontos-base: 2000 = 20%. Teto 5000 (50%) pega erro de digitação, não é a faixa de negócio.
    commission_bp          INTEGER NOT NULL,
    -- Centavos fixos cobrados do passageiro que cancela fora da janela. Teto R$ 100 pega erro de digitação.
    cancellation_fee_cents INTEGER NOT NULL,
    CONSTRAINT platform_fee_rates_pkey PRIMARY KEY (version_id, category_slug),
    CONSTRAINT platform_fee_rates_commission_bp_range CHECK (commission_bp BETWEEN 0 AND 5000),
    CONSTRAINT platform_fee_rates_cancellation_fee_cents_range CHECK (cancellation_fee_cents BETWEEN 0 AND 10000)
);

COMMENT ON TABLE platform_fee_rates IS
    'Comissão (pontos-base) e taxa de cancelamento (centavos) por categoria, numa versão. Só entra enquanto a versão é rascunho (platform_fee_rates_guard).';

-- A versão VIGENTE da cidade (a publicada mais recente). NULL = cidade sem regra publicada ainda.
CREATE OR REPLACE FUNCTION current_platform_fee_version(p_city_code TEXT) RETURNS UUID
LANGUAGE sql STABLE AS $$
    SELECT v.id FROM platform_fee_versions v
     WHERE v.city_code = p_city_code AND v.valid_from IS NOT NULL
     ORDER BY v.valid_from DESC
     LIMIT 1
$$;

REVOKE ALL ON FUNCTION current_platform_fee_version(TEXT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION platform_fee_versions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_role  TEXT;
    v_deact TIMESTAMPTZ;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.valid_from IS NULL THEN
            RETURN OLD; -- rascunho descartado (os valores vão em cascata)
        END IF;
        RAISE EXCEPTION 'platform_fee_versions: versão publicada é imutável (DELETE não é permitido)'
            USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'INSERT' THEN
        -- Toda versão nasce rascunho: publicar é um passo explícito, depois dos valores.
        NEW.valid_from := NULL;
        NEW.created_at := now();
    ELSE
        IF OLD.valid_from IS NOT NULL THEN
            RAISE EXCEPTION 'platform_fee_versions: versão publicada (vigente ou fechada) é imutável; publique a versão seguinte'
                USING ERRCODE = '42501';
        END IF;
        IF NEW.id IS DISTINCT FROM OLD.id OR NEW.city_code IS DISTINCT FROM OLD.city_code
           OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at
           OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key THEN
            RAISE EXCEPTION 'platform_fee_versions: no rascunho só mudam note e a publicação'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    -- Autor: só dono com acesso ativo (conferido ao criar e de novo ao publicar), igual à tarifa.
    SELECT a.role, a.deactivated_at INTO v_role, v_deact FROM admin_users a WHERE a.id = NEW.created_by;
    IF v_role IS DISTINCT FROM 'dono' OR v_deact IS NOT NULL THEN
        RAISE EXCEPTION 'platform_fee_versions: só o dono, com acesso ativo, cria e publica comissão/cancelamento'
            USING ERRCODE = '42501', TABLE = 'platform_fee_versions', CONSTRAINT = 'platform_fee_versions_author_role';
    END IF;

    IF TG_OP = 'INSERT' OR NEW.valid_from IS NULL THEN
        RETURN NEW; -- criação ou edição do rascunho
    END IF;

    -- Publicação. Publicações entram uma de cada vez; o relógio é lido DEPOIS da trava.
    PERFORM pg_advisory_xact_lock(hashtextextended('platform_fee_versions', 0));
    NEW.valid_from := clock_timestamp();
    IF NOT EXISTS (SELECT 1 FROM platform_fee_rates r WHERE r.version_id = NEW.id) THEN
        RAISE EXCEPTION 'platform_fee_versions: a versão precisa de ao menos uma categoria com valor'
            USING ERRCODE = '23514', TABLE = 'platform_fee_versions', CONSTRAINT = 'platform_fee_versions_has_rates';
    END IF;
    IF EXISTS (SELECT 1 FROM platform_fee_versions v
                WHERE v.city_code = NEW.city_code AND v.id <> NEW.id AND v.valid_from >= NEW.valid_from) THEN
        RAISE EXCEPTION 'platform_fee_versions: publicação não é posterior à vigente (relógio do banco voltou?)'
            USING ERRCODE = '23514', TABLE = 'platform_fee_versions', CONSTRAINT = 'platform_fee_versions_valid_from_monotonic';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION platform_fee_catalog_no_truncate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '%: TRUNCATE não é permitido (comissão e taxa de cancelamento são dinheiro versionado)', TG_TABLE_NAME
        USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS platform_fee_versions_guard ON platform_fee_versions;
CREATE TRIGGER platform_fee_versions_guard BEFORE INSERT OR UPDATE OR DELETE ON platform_fee_versions
    FOR EACH ROW EXECUTE FUNCTION platform_fee_versions_guard();
DROP TRIGGER IF EXISTS platform_fee_versions_no_truncate ON platform_fee_versions;
CREATE TRIGGER platform_fee_versions_no_truncate BEFORE TRUNCATE ON platform_fee_versions
    FOR EACH STATEMENT EXECUTE FUNCTION platform_fee_catalog_no_truncate();

-- Valor só muda enquanto a versão é rascunho. FOR SHARE na versão: a publicação (UPDATE) espera este valor.
CREATE OR REPLACE FUNCTION platform_fee_rates_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_valid_from TIMESTAMPTZ;
    v_version    UUID;
    v_versions   UUID[] := ARRAY[]::UUID[];
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        v_versions := v_versions || OLD.version_id;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        v_versions := v_versions || NEW.version_id;
    END IF;
    FOREACH v_version IN ARRAY v_versions
    LOOP
        SELECT v.valid_from INTO v_valid_from FROM platform_fee_versions v WHERE v.id = v_version FOR SHARE;
        IF FOUND AND v_valid_from IS NOT NULL THEN
            RAISE EXCEPTION 'platform_fee_rates: a versão já foi publicada e é imutável (% não é permitido)', TG_OP
                USING ERRCODE = '42501';
        END IF;
    END LOOP;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS platform_fee_rates_guard ON platform_fee_rates;
CREATE TRIGGER platform_fee_rates_guard BEFORE INSERT OR UPDATE OR DELETE ON platform_fee_rates
    FOR EACH ROW EXECUTE FUNCTION platform_fee_rates_guard();
DROP TRIGGER IF EXISTS platform_fee_rates_no_truncate ON platform_fee_rates;
CREATE TRIGGER platform_fee_rates_no_truncate BEFORE TRUNCATE ON platform_fee_rates
    FOR EACH STATEMENT EXECUTE FUNCTION platform_fee_catalog_no_truncate();

-- Só a PUBLICAÇÃO notifica (INSERT nasce sempre rascunho, forçado pelo guard acima — nunca tem o que avisar).
CREATE OR REPLACE FUNCTION platform_fee_versions_notify_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.valid_from IS NULL AND NEW.valid_from IS NOT NULL THEN
        PERFORM pg_notify('settings_changed', 'platform_fees:' || NEW.city_code);
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS platform_fee_versions_notify_changed ON platform_fee_versions;
CREATE TRIGGER platform_fee_versions_notify_changed AFTER UPDATE ON platform_fee_versions
    FOR EACH ROW EXECUTE FUNCTION platform_fee_versions_notify_changed();

-- O período de cada versão publicada. valid_to = valid_from da seguinte (NULL = vigente).
CREATE OR REPLACE VIEW platform_fee_version_periods AS
    SELECT v.id, v.city_code, v.note, v.created_by, v.created_at, v.valid_from,
           lead(v.valid_from) OVER (PARTITION BY v.city_code ORDER BY v.valid_from) AS valid_to
      FROM platform_fee_versions v
     WHERE v.valid_from IS NOT NULL;

COMMENT ON VIEW platform_fee_version_periods IS
    'Versões publicadas de comissão/cancelamento com o período (valid_to = valid_from da seguinte; NULL = vigente).';

-- A definição ÚNICA da comissão/cancelamento vigente por categoria: o que a corrida carimba ao fechar.
CREATE OR REPLACE VIEW current_platform_fees AS
    SELECT v.city_code, v.id AS version_id, v.valid_from,
           r.category_slug, r.commission_bp, r.cancellation_fee_cents
      FROM (SELECT DISTINCT ON (x.city_code) x.*
              FROM platform_fee_versions x
             WHERE x.valid_from IS NOT NULL
             ORDER BY x.city_code, x.valid_from DESC) v
      JOIN platform_fee_rates r ON r.version_id = v.id;

COMMENT ON VIEW current_platform_fees IS
    'Comissão (pontos-base) e taxa de cancelamento (centavos) vigentes por categoria, por cidade.';

-- Privilégios do papel de runtime (camada 2). A 0012 deixou DML completo como padrão para tabela (e view)
-- nova; o REVOKE é aqui. Nunca derruba o boot.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0044] o papel vuumbora_api não existe; comissão/cancelamento seguem só com o operador.';
        RETURN;
    END IF;

    BEGIN
        REVOKE DELETE, TRUNCATE ON platform_fee_versions FROM vuumbora_api;
        GRANT SELECT, INSERT, UPDATE ON platform_fee_versions TO vuumbora_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON platform_fee_rates FROM vuumbora_api;
        GRANT SELECT, INSERT ON platform_fee_rates TO vuumbora_api;
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON platform_fee_version_periods, current_platform_fees FROM vuumbora_api;
        GRANT SELECT ON platform_fee_version_periods, current_platform_fees TO vuumbora_api;
        GRANT EXECUTE ON FUNCTION current_platform_fee_version(TEXT) TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0044] sem permissão para ajustar grants; comissão/cancelamento seguem só com o operador.';
    END;
END;
$$;

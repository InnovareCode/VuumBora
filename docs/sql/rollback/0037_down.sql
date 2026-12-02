-- Reverte 0037. Rodar com a credencial DONA do banco.
--
-- NÃO desfaz anonimização já feita (não existe "desanonimizar" — mesma honestidade da 0022/0030/0031). Só
-- desfaz SCHEMA.
--
-- ATENÇÃO: se alguma linha de `fare_quotes` já foi anonimizada (origin_lat/origin_lng/destination_lat/
-- destination_lng NULL), o `ALTER COLUMN ... SET NOT NULL` abaixo FALHA de propósito (23502) — não dá para
-- fingir que a coluna nunca teve NULL. Nesse caso não há como voltar ao schema anterior sem perder a marca
-- de quem já foi anonimizado; pare e decida caso a caso (não force um valor fabricado só para a migração
-- descer).
BEGIN;

-- Devolve a função à forma de 0031 (SECURITY INVOKER, só trips) — mesmo corpo de antes da 0037.
CREATE OR REPLACE FUNCTION anonymize_old_trip_addresses(p_batch_size INTEGER DEFAULT 5000) RETURNS INTEGER
LANGUAGE plpgsql AS $$
DECLARE
    v_count     INTEGER;
    v_retention INTERVAL;
BEGIN
    IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 50000 THEN
        RAISE EXCEPTION 'anonymize_old_trip_addresses: lote entre 1 e 50000'
            USING ERRCODE = '22023';
    END IF;

    SELECT trip_address_retention INTO v_retention FROM privacy_retention_settings WHERE id = 1;
    IF v_retention IS NULL THEN
        RAISE EXCEPTION 'anonymize_old_trip_addresses: privacy_retention_settings sem linha (id=1)'
            USING ERRCODE = '55000';
    END IF;

    WITH due AS (
        SELECT t.id
          FROM trips t
          JOIN accounts p ON p.id = t.passenger_id
          LEFT JOIN accounts d ON d.id = t.driver_id
         WHERE t.address_anonymized_at IS NULL
           AND p.deleted_at IS NOT NULL
           AND (t.driver_id IS NULL OR d.deleted_at IS NOT NULL)
           AND GREATEST(p.deleted_at, d.deleted_at) < now() - v_retention
         ORDER BY GREATEST(p.deleted_at, d.deleted_at)
         LIMIT p_batch_size
    )
    UPDATE trips t
       SET origin_label             = 'Endereço anonimizado',
           origin_address            = 'Endereço anonimizado',
           origin_lat                = NULL,
           origin_lng                = NULL,
           origin_neighborhood       = NULL,
           destination_label         = 'Endereço anonimizado',
           destination_address       = 'Endereço anonimizado',
           destination_lat           = NULL,
           destination_lng           = NULL,
           destination_neighborhood  = NULL,
           address_anonymized_at     = now()
      FROM due
     WHERE t.id = due.id;

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION anonymize_old_trip_addresses(INTEGER) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        BEGIN
            GRANT EXECUTE ON FUNCTION anonymize_old_trip_addresses(INTEGER) TO vuumbora_api;
        EXCEPTION
            WHEN insufficient_privilege THEN NULL;
        END;
    END IF;
END;
$$;

-- Devolve fare_quotes_guard() à forma da 0026 (UPDATE sempre recusado, sem exceção).
CREATE OR REPLACE FUNCTION fare_quotes_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_type       TEXT;
    v_status     TEXT;
    v_city       TEXT;
    v_valid_from TIMESTAMPTZ;
    v_min        INTEGER;
    v_west       DOUBLE PRECISION;
    v_south      DOUBLE PRECISION;
    v_east       DOUBLE PRECISION;
    v_north      DOUBLE PRECISION;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'fare_quotes: cotação emitida é imutável (preço fechado, D-06); cote de novo'
            USING ERRCODE = '42501';
    END IF;

    NEW.created_at := clock_timestamp();

    SELECT a.account_type, a.status INTO v_type, v_status FROM accounts a WHERE a.id = NEW.account_id;
    IF FOUND AND (v_type <> 'passenger' OR v_status <> 'active') THEN
        RAISE EXCEPTION 'fare_quotes: só conta de passageiro ativa recebe cotação'
            USING ERRCODE = '23514', TABLE = 'fare_quotes', CONSTRAINT = 'fare_quotes_passenger_account';
    END IF;

    SELECT v.city_code, v.valid_from INTO v_city, v_valid_from FROM fare_rule_versions v WHERE v.id = NEW.fare_version_id;
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;
    IF v_valid_from IS NULL OR current_fare_rule_version(v_city) IS DISTINCT FROM NEW.fare_version_id THEN
        RAISE EXCEPTION 'fare_quotes: a versão de tarifa não é a vigente da cidade (publicada durante a cotação?)'
            USING ERRCODE = '23514', TABLE = 'fare_quotes', CONSTRAINT = 'fare_quotes_version_current';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM ride_categories c WHERE c.slug = NEW.category_slug AND c.is_enabled) THEN
        RAISE EXCEPTION 'fare_quotes: categoria desligada não cota'
            USING ERRCODE = '23514', TABLE = 'fare_quotes', CONSTRAINT = 'fare_quotes_category_enabled';
    END IF;

    SELECT r.minimum_fare_cents INTO v_min FROM fare_rule_rates r
     WHERE r.version_id = NEW.fare_version_id AND r.category_slug = NEW.category_slug;
    IF FOUND AND NEW.price_cents < v_min THEN
        RAISE EXCEPTION 'fare_quotes: preço abaixo do mínimo da categoria na versão'
            USING ERRCODE = '23514', TABLE = 'fare_quotes', CONSTRAINT = 'fare_quotes_price_at_least_minimum';
    END IF;

    SELECT a.bbox_west, a.bbox_south, a.bbox_east, a.bbox_north INTO v_west, v_south, v_east, v_north
      FROM service_areas a WHERE a.city_code = v_city AND a.is_active;
    IF NOT FOUND
       OR NEW.origin_lng NOT BETWEEN v_west AND v_east OR NEW.origin_lat NOT BETWEEN v_south AND v_north
       OR NEW.destination_lng NOT BETWEEN v_west AND v_east OR NEW.destination_lat NOT BETWEEN v_south AND v_north THEN
        RAISE EXCEPTION 'fare_quotes: origem ou destino fora da área atendida'
            USING ERRCODE = '23514', TABLE = 'fare_quotes', CONSTRAINT = 'fare_quotes_inside_service_area';
    END IF;
    RETURN NEW;
END;
$$;

ALTER TABLE fare_quotes DROP COLUMN IF EXISTS address_anonymized_at;
ALTER TABLE fare_quotes ALTER COLUMN origin_lat SET NOT NULL;
ALTER TABLE fare_quotes ALTER COLUMN origin_lng SET NOT NULL;
ALTER TABLE fare_quotes ALTER COLUMN destination_lat SET NOT NULL;
ALTER TABLE fare_quotes ALTER COLUMN destination_lng SET NOT NULL;

DELETE FROM schema_migrations WHERE id = '0037_anonymize_fare_quote_addresses.sql';

COMMIT;

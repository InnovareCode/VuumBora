-- Reverte 0053. Rodar com a credencial DONA do banco.
--
-- Restaura `fare_quotes_guard()` ao corpo EXATO da 0037 (sem o `IF EXISTS` de `risk_holds`) e
-- `driver_availability_blockers()` ao corpo EXATO da 0025 (sem o blocker `driver_under_review`) — byte a
-- byte, nenhuma reformatação. Remove o gatilho/função `risk_holds_force_driver_offline` e devolve o CHECK
-- de `offline_reason` ao vocabulário da 0028 (sem `'under_review'`).
--
-- ATENÇÃO: se alguma linha de `driver_online_state` já tiver `offline_reason = 'under_review'` (contenção
-- ativada em produção antes do rollback), o `ADD CONSTRAINT` abaixo FALHA de propósito (23514) — decida
-- caso a caso (liberar a contenção ou não reverter) em vez de forçar um valor fabricado.
BEGIN;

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
        -- M5-5/0037: a ÚNICA mutação admitida numa cotação emitida é a anonimização de endereço, na forma
        -- EXATA que anonymize_old_trip_addresses() grava (ver comentário no topo do arquivo da migração
        -- 0037) — linha ainda não tocada, valores fixos nas 6 colunas de endereço, nenhuma outra coluna
        -- muda. Qualquer UPDATE fora dessa forma cai no 42501 de sempre, de qualquer credencial.
        IF OLD.address_anonymized_at IS NULL
           AND NEW.address_anonymized_at IS NOT NULL
           AND NEW.origin_lat IS NULL AND NEW.origin_lng IS NULL
           AND NEW.destination_lat IS NULL AND NEW.destination_lng IS NULL
           AND NEW.origin_label = 'Endereço anonimizado'
           AND NEW.destination_label = 'Endereço anonimizado'
           AND to_jsonb(NEW) - '{origin_lat,origin_lng,destination_lat,destination_lng,origin_label,destination_label,address_anonymized_at}'::text[]
             = to_jsonb(OLD) - '{origin_lat,origin_lng,destination_lat,destination_lng,origin_label,destination_label,address_anonymized_at}'::text[] THEN
            RETURN NEW;
        END IF;

        RAISE EXCEPTION 'fare_quotes: cotação emitida é imutável (preço fechado, D-06); cote de novo'
            USING ERRCODE = '42501';
    END IF;

    -- O relógio é o do banco; o enviado é descartado.
    NEW.created_at := clock_timestamp();

    SELECT a.account_type, a.status INTO v_type, v_status FROM accounts a WHERE a.id = NEW.account_id;
    IF FOUND AND (v_type <> 'passenger' OR v_status <> 'active') THEN
        RAISE EXCEPTION 'fare_quotes: só conta de passageiro ativa recebe cotação'
            USING ERRCODE = '23514', TABLE = 'fare_quotes', CONSTRAINT = 'fare_quotes_passenger_account';
    END IF;

    SELECT v.city_code, v.valid_from INTO v_city, v_valid_from FROM fare_rule_versions v WHERE v.id = NEW.fare_version_id;
    IF NOT FOUND THEN
        RETURN NEW; -- quem recusa é a FK fare_quotes_rate_fkey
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

CREATE OR REPLACE FUNCTION driver_availability_blockers(p_driver_id UUID)
RETURNS TABLE (blocker TEXT, type_code TEXT)
LANGUAGE sql STABLE AS $$
    SELECT x.blocker, x.type_code FROM (
        SELECT CASE dr.status WHEN 'pending' THEN 'driver_not_approved'
                              WHEN 'suspended' THEN 'driver_suspended'
                              ELSE 'driver_deleted' END AS blocker,
               NULL::text AS type_code, 0 AS ord, 0::bigint AS n
          FROM drivers dr
         WHERE dr.account_id = p_driver_id AND dr.status <> 'approved'
        UNION ALL
        SELECT b.blocker, b.type_code, 1, b.n
          FROM driver_approval_blockers(p_driver_id) WITH ORDINALITY AS b (blocker, type_code, n)
    ) x
    ORDER BY x.ord, x.n
$$;

DROP TRIGGER IF EXISTS risk_holds_force_driver_offline ON risk_holds;
DROP FUNCTION IF EXISTS risk_holds_force_driver_offline();

ALTER TABLE driver_online_state
    DROP CONSTRAINT IF EXISTS driver_online_state_offline_reason_valid;

ALTER TABLE driver_online_state
    ADD CONSTRAINT driver_online_state_offline_reason_valid CHECK (
        offline_reason IS NULL OR offline_reason IN ('missed_offers', 'document_expired', 'suspended'));

COMMENT ON COLUMN driver_online_state.offline_reason IS
    'Por que ficou offline da ÚLTIMA vez que o sistema (não o próprio motorista) desligou — mesmo vocabulário de DriverAvailabilityEvent.reason (packages/api-client/src/driver/types.ts).';

DELETE FROM schema_migrations WHERE id = '0053_risk_holds_enforcement.sql';

COMMIT;

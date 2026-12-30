-- A oferta do motorista mostra só o BAIRRO dos dois lados (decisão do dono, 22/11/2026), mas a cotação (0026)
-- nunca guardou bairro: o pedido copiava `fare_quotes` para `trips` com `*_neighborhood = NULL` e a oferta
-- saía sempre "Bairro não informado". Aqui a cotação ganha o bairro dos dois pontos; o pedido passa a copiá-lo.
--
-- NULL = não se sabe o bairro (app antigo, ponto sem nome). A oferta continua com o texto neutro, nunca com o
-- endereço. Cotação já emitida fica NULL (vale no máximo 5 min; não há o que preencher para trás).
--
-- Bairro é localização: entra na MESMA anonimização da 0037, nas duas funções abaixo. `fare_quotes_guard()`
-- compara a linha inteira menos as colunas conhecidas, então a coluna nova já nasceria travada; sem recriar as
-- duas, a rotina de 5 anos apagaria o endereço e deixaria o bairro para sempre.
--   fare_quotes_guard()            = corpo da 0053 + bairro na forma exata da anonimização.
--   anonymize_old_trip_addresses() = corpo da 0037 + bairro da cotação (o da corrida ela já apagava).
--
-- Privilégio: nenhuma GRANT nova. O papel vuumbora_api tem SELECT/INSERT de TABELA em fare_quotes (0026).
-- Ordem de publicação: esta migração ANTES do código novo da API. O código antigo segue funcionando com ela.
-- Reversão: docs/sql/rollback/0058_down.sql.

ALTER TABLE fare_quotes
    ADD COLUMN IF NOT EXISTS origin_neighborhood      TEXT NULL,
    ADD COLUMN IF NOT EXISTS destination_neighborhood TEXT NULL;

ALTER TABLE fare_quotes DROP CONSTRAINT IF EXISTS fare_quotes_neighborhoods_len;
ALTER TABLE fare_quotes ADD CONSTRAINT fare_quotes_neighborhoods_len CHECK (
    (origin_neighborhood IS NULL OR length(btrim(origin_neighborhood)) BETWEEN 1 AND 80)
    AND (destination_neighborhood IS NULL OR length(btrim(destination_neighborhood)) BETWEEN 1 AND 80));

COMMENT ON COLUMN fare_quotes.origin_neighborhood IS 'Bairro do embarque (0058), copiado para a corrida no pedido: é o que a oferta mostra. NULL = desconhecido.';
COMMENT ON COLUMN fare_quotes.destination_neighborhood IS 'Bairro do destino (0058), copiado para a corrida no pedido: é o que a oferta mostra. NULL = desconhecido.';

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
        -- 0037) — linha ainda não tocada, valores fixos nas 8 colunas de endereço (0058: + bairro), nenhuma outra coluna
        -- muda. Qualquer UPDATE fora dessa forma cai no 42501 de sempre, de qualquer credencial.
        IF OLD.address_anonymized_at IS NULL
           AND NEW.address_anonymized_at IS NOT NULL
           AND NEW.origin_lat IS NULL AND NEW.origin_lng IS NULL
           AND NEW.destination_lat IS NULL AND NEW.destination_lng IS NULL
           AND NEW.origin_label = 'Endereço anonimizado'
           AND NEW.destination_label = 'Endereço anonimizado'
           AND NEW.origin_neighborhood IS NULL AND NEW.destination_neighborhood IS NULL
           AND to_jsonb(NEW) - '{origin_lat,origin_lng,destination_lat,destination_lng,origin_label,destination_label,origin_neighborhood,destination_neighborhood,address_anonymized_at}'::text[]
             = to_jsonb(OLD) - '{origin_lat,origin_lng,destination_lat,destination_lng,origin_label,destination_label,origin_neighborhood,destination_neighborhood,address_anonymized_at}'::text[] THEN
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

    -- A3 (§A3.5, defesa em profundidade): mesmo que o serviço esqueça de checar, o banco recusa. "Vigente"
    -- é SEMPRE released_at IS NULL + ainda não vencida — nunca released_at IS NULL sozinho (AF6: contenção
    -- vencida não precisa de ninguém para voltar a liberar).
    IF EXISTS (
        SELECT 1 FROM risk_holds h
         WHERE h.subject_account_id = NEW.account_id AND h.kind = 'no_new_trips'
           AND h.released_at IS NULL AND h.expires_at > clock_timestamp()
    ) THEN
        RAISE EXCEPTION 'fare_quotes: conta em contenção do antifraude não cota (§A3)'
            USING ERRCODE = '23514', TABLE = 'fare_quotes', CONSTRAINT = 'fare_quotes_account_not_under_review';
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

CREATE OR REPLACE FUNCTION anonymize_old_trip_addresses(p_batch_size INTEGER DEFAULT 5000) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_count     INTEGER;
    v_retention INTERVAL;
    v_trip_ids  UUID[];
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

    -- Mesmo critério de sempre (0031): candidata quando passageiro excluído E (sem motorista OU motorista
    -- também excluído), vencida pelo GREATEST dos dois lados. Calculado UMA vez e reusado abaixo nas duas
    -- tabelas — não existe um segundo critério para `fare_quotes` divergir deste no futuro.
    SELECT array_agg(due.id) INTO v_trip_ids
      FROM (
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
      ) due;

    IF v_trip_ids IS NULL THEN
        RETURN 0;
    END IF;

    -- A cotação que originou a corrida guarda a MESMA coordenada exata (0030 a tirou da purga de 30 dias
    -- por existir a corrida) — anonimiza ANTES de tocar `trips`, pela FK trips.fare_quote_id (ainda
    -- resolvível aqui). `q.address_anonymized_at IS NULL` é só defesa a mais (idempotência): o filtro real
    -- de "já processado" é `t.address_anonymized_at IS NULL` no array acima.
    UPDATE fare_quotes q
       SET origin_lat            = NULL,
           origin_lng            = NULL,
           origin_label          = 'Endereço anonimizado',
           destination_lat       = NULL,
           destination_lng       = NULL,
           destination_label     = 'Endereço anonimizado',
           origin_neighborhood      = NULL,
           destination_neighborhood = NULL,
           address_anonymized_at = now()
      FROM trips t
     WHERE t.fare_quote_id = q.id
       AND t.id = ANY(v_trip_ids)
       AND q.address_anonymized_at IS NULL;

    UPDATE trips t
       SET origin_label             = 'Endereço anonimizado',
           origin_address           = 'Endereço anonimizado',
           origin_lat               = NULL,
           origin_lng               = NULL,
           origin_neighborhood      = NULL,
           destination_label        = 'Endereço anonimizado',
           destination_address      = 'Endereço anonimizado',
           destination_lat          = NULL,
           destination_lng          = NULL,
           destination_neighborhood = NULL,
           address_anonymized_at    = now()
     WHERE t.id = ANY(v_trip_ids);

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

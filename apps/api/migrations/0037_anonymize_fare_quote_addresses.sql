-- A decisão M5-5 (docs/decisoes-do-dono.md, migração 0031) anonimiza endereço de origem/destino em `trips`
-- 5 anos após a exclusão das contas envolvidas — mas `fare_quotes` (0026) guarda a MESMA coordenada exata
-- (origin_lat/lng/label, destination_lat/lng/label) e a 0030 tirou da purga de 30 dias justamente a cotação
-- que uma corrida referencia (para não quebrar a FK `trips_fare_quote_id_fkey`). Resultado antes desta
-- migração: a cotação de QUALQUER corrida real nunca é purgada E nunca é anonimizada — o endereço some de
-- um lado (`trips`) e sobra para sempre, com coordenada exata, no outro (`fare_quotes`). A decisão do dono
-- não se cumpria. Esta migração fecha o buraco: a cotação é anonimizada NA MESMA rodada, com o MESMO
-- critério (GREATEST dos dois lados, retenção de `privacy_retention_settings`) que já anonimiza a sua
-- corrida — nenhum critério novo para divergir do de `trips` no futuro.
--
-- ---------- Por que a função ganha SECURITY DEFINER (e não uma GRANT UPDATE a vuumbora_api) ----------
-- `fare_quotes` é a tabela mais travada da base: desde a 0026 o papel de runtime NÃO tem UPDATE/DELETE
-- nela (REVOKE explícito) — a cotação assinada (preço, rota, versão) só é gravável por quem a emite
-- (INSERT) e nunca mexível depois. Duas saídas foram consideradas:
--   a) abrir uma GRANT UPDATE (mesmo que só nas colunas de endereço) para `vuumbora_api` e confiar só no
--      gatilho para limitar o que entra;
--   b) seguir o MESMO caminho que `purge_fare_quotes`/`fare_quotes_purge_deleted_account` (0026/0030) já
--      usam para esta mesma tabela: função SECURITY DEFINER, sem NENHUMA GRANT nova em `fare_quotes` para
--      o papel de runtime — o privilégio mínimo de 0026 fica como está.
-- Fui pela (b): é o padrão já estabelecido (duas vezes) para "a API precisa de uma operação pontual numa
-- tabela que ela não pode escrever livremente", e evita que uma mudança de app (ou um bug) possa um dia
-- fazer UPDATE arbitrário em `fare_quotes` só porque a coluna de endereço está liberada — hoje isso é
-- estruturalmente impossível (zero GRANT), não apenas bloqueado por um CHECK.
--
-- IMPORTANTE: SECURITY DEFINER não dispensa o gatilho. Diferente de uma GRANT, SECURITY DEFINER só troca o
-- papel usado na checagem de PRIVILÉGIO (quem pode rodar o UPDATE) — o gatilho BEFORE UPDATE continua
-- disparando para QUALQUER UPDATE, inclusive o da própria função, inclusive para o dono da credencial.
-- `fare_quotes_guard()` (0026) hoje recusa TODO UPDATE sem olhar para o conteúdo (42501, sempre). Por isso
-- esta migração também abre uma exceção ESTREITA no gatilho: só passa um UPDATE que (1) a linha ainda não
-- tinha sido anonimizada, (2) grava exatamente os valores fixos da anonimização nas 6 colunas de endereço
-- e (3) não toca em NENHUMA outra coluna (preço, assinatura, rota, versão, categoria, conta, criação,
-- validade) — a forma do dado é a prova, não quem está rodando o UPDATE. Qualquer outro UPDATE, de
-- qualquer credencial, continua caindo no 42501 de sempre.
--
-- `distance_m`/`duration_s` da cotação NÃO são tocados (fora desta frente, decisão do dono).
--
-- ---------- O que muda no schema ----------
-- `fare_quotes.origin_lat/lng`/`destination_lat/lng` perdem o NOT NULL (metadado, instantâneo) para caber
-- o "não sei mais onde foi" — os CHECKs de faixa (`fare_quotes_points_range`) e de rótulo
-- (`fare_quotes_labels_len`) continuam valendo para linha NÃO anonimizada (CHECK com operando NULL é
-- UNKNOWN, não derruba a linha). Os rótulos ficam NOT NULL (texto genérico fixo, igual a `trips`).
-- `fare_quotes.address_anonymized_at` (NULL até acontecer) marca o que já foi tocado, mesmo papel que a
-- coluna homônima já tem em `trips` desde a 0031.
--
-- Zero downtime: dois ALTER COLUMN DROP NOT NULL (metadado), um ADD COLUMN NULL (metadado, PG11+),
-- CREATE OR REPLACE em duas funções/um gatilho já existentes. Nenhuma tabela é reescrita, nenhum índice
-- novo, nenhuma trava longa.
--
-- Reversão: docs/sql/rollback/0037_down.sql. Mesma honestidade da 0031: não existe "desanonimizar" — só
-- desfaz SCHEMA.

-- ======================================================================
-- 1) fare_quotes: espaço para anonimizar + marca definitiva
-- ======================================================================

ALTER TABLE fare_quotes ALTER COLUMN origin_lat DROP NOT NULL;
ALTER TABLE fare_quotes ALTER COLUMN origin_lng DROP NOT NULL;
ALTER TABLE fare_quotes ALTER COLUMN destination_lat DROP NOT NULL;
ALTER TABLE fare_quotes ALTER COLUMN destination_lng DROP NOT NULL;
ALTER TABLE fare_quotes ADD COLUMN IF NOT EXISTS address_anonymized_at TIMESTAMPTZ NULL;

COMMENT ON COLUMN fare_quotes.address_anonymized_at IS
    'M5-5/0037: NULL até anonimizar (mesma rodada e critério de trips.address_anonymized_at, 0031). Marcado, é definitivo (fare_quotes_guard).';

-- ======================================================================
-- 2) fare_quotes_guard(): exceção ESTREITA para a forma exata da anonimização
-- ======================================================================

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
           -- "nenhuma OUTRA coluna muda" comparando a linha INTEIRA menos as 7 que a anonimização
           -- escreve — não uma lista das outras. A lista enumerada não sobrevive ao esquema crescer:
           -- coluna acrescentada por migração futura ficaria FORA da conferência e passaria livre
           -- dentro de um UPDATE que imita a forma da anonimização (o `id` já estava de fora assim).
           -- Com `to_jsonb` menos as chaves conhecidas, coluna nova entra na trava por padrão —
           -- esquecer de incluí-la aqui FECHA, não abre.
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

-- (trigger já existe, mesma função/mesmo nome — nada a recriar aqui)

-- ======================================================================
-- 3) anonymize_old_trip_addresses(): agora SECURITY DEFINER, e também anonimiza a cotação da corrida
-- ======================================================================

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

-- Mesma GRANT/REVOKE da 0031 (CREATE OR REPLACE preserva ACL; restated só por clareza/idempotência —
-- NENHUMA grant nova em fare_quotes para vuumbora_api: ver nota no topo do arquivo).
REVOKE ALL ON FUNCTION anonymize_old_trip_addresses(INTEGER) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        BEGIN
            GRANT EXECUTE ON FUNCTION anonymize_old_trip_addresses(INTEGER) TO vuumbora_api;
        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE '[0037] sem permissão para ajustar grants; a função já exige SECURITY DEFINER para funcionar.';
        END;
    END IF;
END;
$$;

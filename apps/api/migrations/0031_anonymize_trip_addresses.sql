-- Decisão do dono (01/12/2026, M5-5 em docs/decisoes-do-dono.md): o endereço de origem e destino em `trips`
-- NÃO fica para sempre (gap exposto pela 0030) nem some na hora — é ANONIMIZADO 5 anos depois que a conta é
-- EXCLUÍDA, seguindo o precedente da 0022 ("exclusão é anonimização": a linha fica, o dado pessoal sai).
--
-- Até o prazo, a base legal é obrigação legal/defesa em disputa de cobrança (LGPD art. 16, II/III — CDC), não
-- consentimento; depois dele, origem e destino somem (texto genérico + coordenada NULL), do mesmo jeito que
-- `accounts.phone`/`birth_date` somem na 0022. O NÚMERO (5 anos) é sugestão da equipe, não confirmação de
-- advogado (ver docs/decisoes-do-dono.md M5-5) — por isso mora em DADO (`privacy_retention_settings`), não em
-- literal espalhado pela função: o operador troca com um UPDATE, sem migração nova (mesmo padrão de
-- `dispatch_settings`/0027: "parâmetro por cima do código, não código").
--
-- ---------- De qual conta o relógio começa a contar? ----------
-- `trips` tem DOIS lados: `passenger_id` (sempre) e `driver_id` (NULL até o aceite — corrida cancelada/falha
-- antes de casar nunca tem motorista). Uma corrida pode interessar à defesa de QUALQUER um dos dois lados
-- numa disputa de cobrança; por isso o endereço só vira candidato a anonimizar quando TODAS as contas
-- envolvidas estiverem excluídas — se só o passageiro excluiu a conta e o motorista (quando existe) ainda
-- está ativo, a corrida fica, porque o motorista pode precisar dela. O relógio em si é a conta excluída MAIS
-- TARDE entre as envolvidas (GREATEST): só depois que a última delas passa do prazo é que anonimiza. Quando
-- não há motorista (driver_id NULL), só o passageiro conta. Conta nunca excluída = nunca anonimiza (mesmo
-- raciocínio de `accounts`: sem exclusão não há "exclusão é anonimização" para disparar).
-- "Quando a conta foi excluída" é literal: `accounts.deleted_at` (0010/0022), não a data da corrida.
--
-- ---------- O que muda no schema ----------
-- `origin_lat`/`origin_lng`/`destination_lat`/`destination_lng` perdem o NOT NULL (metadado só, instantâneo,
-- sem reescrever a tabela) para caber o "não sei mais onde foi" da anonimização — os CHECKs de faixa
-- (`trips_points_range`) e de rótulo (`trips_labels_len`) continuam valendo para linha NÃO anonimizada (CHECK
-- com operando NULL não derruba a linha: é UNKNOWN, não FALSE). `origin_neighborhood`/`destination_neighborhood`
-- já eram NULLable. Rótulo e endereço (TEXT NOT NULL) viram um texto genérico fixo, igual ao
-- 'Conta excluída' da 0022 — nunca NULL, porque a coluna é NOT NULL e o CHECK de tamanho exige 1-200/1-300.
--
-- `trips.address_anonymized_at` (NULL até acontecer) marca o que já foi tocado — evita reprocessar e serve de
-- prova de quando. `trips_guard()` (0027) ganha uma trava: depois de marcado, a própria anonimização é
-- DEFINITIVA (nenhuma das colunas tocadas volta atrás), mesmo para o dono — mesmo espírito do resto da base
-- (gatilho vale até para quem tem a credencial dona).
--
-- `anonymize_old_trip_addresses(lote)`: SECURITY INVOKER (padrão) — a API já tem UPDATE em `trips` e SELECT em
-- `accounts` (0017); só falta SELECT em `privacy_retention_settings` (grant abaixo), nada de privilégio extra
-- como a 0026 precisou (DEFINER lá porque a API não tem DELETE em fare_quotes; aqui é UPDATE, que ela já tem).
-- Em lotes, mais antigas primeiro, quem chama repete até voltar 0 — mesmo contrato de `purge_fare_quotes`.
-- Quem agenda é o operador ou o job da API (fora desta migração; ver PARA O PRÓXIMO no handoff do Cronos).
--
-- Zero downtime: dois ALTER COLUMN DROP NOT NULL (metadado), um ADD COLUMN NULL (metadado, PG11+), uma tabela
-- nova pequena, duas CREATE OR REPLACE FUNCTION. Nenhum índice novo, nenhuma reescrita de `trips`.
--
-- Reversão: docs/sql/rollback/0031_down.sql — só desfaz SCHEMA (não existe "desanonimizar": a anonimização já
-- feita, se houver, não volta — mesma honestidade da 0022/0030 sobre o que é reversível de verdade).

-- ======================================================================
-- 1) privacy_retention_settings — o prazo é DADO, não literal na função
-- ======================================================================

CREATE TABLE IF NOT EXISTS privacy_retention_settings (
    id                     INTEGER     PRIMARY KEY DEFAULT 1,
    -- M5-5: sugestão da equipe (CDC), não confirmação de advogado — o operador troca sem migração.
    trip_address_retention INTERVAL    NOT NULL DEFAULT '5 years',
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT privacy_retention_settings_singleton CHECK (id = 1),
    CONSTRAINT privacy_retention_settings_positive CHECK (trip_address_retention > interval '0')
);

COMMENT ON TABLE privacy_retention_settings IS
    'Prazos de retenção/anonimização ajustáveis pelo operador sem migração (M5-5: trip_address_retention).';

INSERT INTO privacy_retention_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS privacy_retention_settings_set_updated_at ON privacy_retention_settings;
CREATE TRIGGER privacy_retention_settings_set_updated_at BEFORE UPDATE ON privacy_retention_settings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ======================================================================
-- 2) trips: espaço para anonimizar + marca definitiva
-- ======================================================================

ALTER TABLE trips ALTER COLUMN origin_lat DROP NOT NULL;
ALTER TABLE trips ALTER COLUMN origin_lng DROP NOT NULL;
ALTER TABLE trips ALTER COLUMN destination_lat DROP NOT NULL;
ALTER TABLE trips ALTER COLUMN destination_lng DROP NOT NULL;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS address_anonymized_at TIMESTAMPTZ NULL;

COMMENT ON COLUMN trips.address_anonymized_at IS
    'M5-5: NULL até anonimizar o endereço (5 anos — privacy_retention_settings — depois que as contas envolvidas forem excluídas). Marcado, é definitivo (trips_guard).';

CREATE OR REPLACE FUNCTION trips_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
        NEW.requested_at := now();
        NEW.status := 'requested'; -- nunca nasce noutra fase
        NEW.state_seq := 1;
        RETURN NEW;
    END IF;

    -- N15 + imutabilidade de identidade/origem do pedido: nenhuma delas muda depois de criada.
    IF NEW.passenger_id IS DISTINCT FROM OLD.passenger_id
       OR NEW.category_slug IS DISTINCT FROM OLD.category_slug
       OR NEW.fare_quote_id IS DISTINCT FROM OLD.fare_quote_id
       OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'trips: categoria, passageiro, cotação e pedido são imutáveis (N15: pedido novo é cotação nova)'
            USING ERRCODE = '42501', TABLE = 'trips', CONSTRAINT = 'trips_category_immutable';
    END IF;

    -- M5-5: endereço anonimizado é definitivo — nenhuma das colunas tocadas pela anonimização volta atrás,
    -- mesmo para o dono (mesmo espírito de N15 acima e do resto da base).
    IF OLD.address_anonymized_at IS NOT NULL AND (
        NEW.address_anonymized_at IS DISTINCT FROM OLD.address_anonymized_at
        OR NEW.origin_label IS DISTINCT FROM OLD.origin_label
        OR NEW.origin_address IS DISTINCT FROM OLD.origin_address
        OR NEW.origin_lat IS DISTINCT FROM OLD.origin_lat
        OR NEW.origin_lng IS DISTINCT FROM OLD.origin_lng
        OR NEW.origin_neighborhood IS DISTINCT FROM OLD.origin_neighborhood
        OR NEW.destination_label IS DISTINCT FROM OLD.destination_label
        OR NEW.destination_address IS DISTINCT FROM OLD.destination_address
        OR NEW.destination_lat IS DISTINCT FROM OLD.destination_lat
        OR NEW.destination_lng IS DISTINCT FROM OLD.destination_lng
        OR NEW.destination_neighborhood IS DISTINCT FROM OLD.destination_neighborhood
    ) THEN
        RAISE EXCEPTION 'trips: endereço anonimizado é definitivo (M5-5)'
            USING ERRCODE = '42501', TABLE = 'trips', CONSTRAINT = 'trips_address_anonymization_final';
    END IF;

    -- I6: toda mudança de ESTADO passa pelo grafo semeado, mesmo que um bug de aplicação tente outra coisa.
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NOT EXISTS (SELECT 1 FROM trip_status_transitions t WHERE t.from_status = OLD.status AND t.to_status = NEW.status) THEN
            RAISE EXCEPTION 'trips: transição de corrida inválida: "%" -> "%"', OLD.status, NEW.status
                USING ERRCODE = '23514', TABLE = 'trips', CONSTRAINT = 'trips_transition_guard';
        END IF;
        NEW.state_seq := OLD.state_seq + 1;
    ELSE
        NEW.state_seq := OLD.state_seq;
    END IF;
    RETURN NEW;
END;
$$;

-- ======================================================================
-- 3) anonymize_old_trip_addresses() — rotina de lote (quem agenda é o operador/job da API, fora desta migração)
-- ======================================================================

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

    -- Candidata: endereço ainda não anonimizado, passageiro excluído, E (sem motorista OU motorista também
    -- excluído) — GREATEST ignora NULL (não "contamina" com NULL quando só um lado foi excluído): por isso o
    -- filtro de excluído dos dois lados vem ANTES, não depois, do GREATEST.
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

-- ======================================================================
-- 4) Privilégios do papel de runtime (camada 2)
-- ======================================================================
-- A 0012 deixou DML completo como padrão para tabela nova: o REVOKE é aqui. Nunca derruba o boot.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0031] o papel vuumbora_api não existe; só o gatilho protege a anonimização do endereço.';
        RETURN;
    END IF;

    BEGIN
        -- Prazo: dado do operador (troca sem migração); a API só lê para aplicar.
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON privacy_retention_settings FROM vuumbora_api;
        GRANT SELECT ON privacy_retention_settings TO vuumbora_api;
        GRANT EXECUTE ON FUNCTION anonymize_old_trip_addresses(INTEGER) TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0031] sem permissão para ajustar grants; só o gatilho protege a anonimização do endereço.';
    END;
END;
$$;

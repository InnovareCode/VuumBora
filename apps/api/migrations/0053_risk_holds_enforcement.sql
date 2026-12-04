-- Fase A3 do antifraude (docs/arquitetura-antifraude-e-fila-lgpd.md §A3): a contenção temporária
-- (`risk_holds`, migração 0051) passa a valer de verdade. Até aqui a tabela existia, mas NADA a lia: a
-- varredura (A1) nunca gravava uma linha (`action='hold'` tratada como `case`, de propósito — comentário
-- no topo de `services/risk-sweep-service.ts`), e cotação/despacho não sabiam que ela existe.
--
-- O que esta migração acrescenta, em DUAS camadas (o mesmo padrão de `fare_quotes_guard`/
-- `driver_online_state_guard` desde a 0025/0026 — nunca só o serviço lembrar):
--
-- 1) `fare_quotes_guard()` (função já existente, recriada pela 0026 e pela 0037): ganha UM `IF EXISTS`
--    novo, bem no início (junto da checagem "só passageiro ativo"), que recusa INSERT quando a conta tem
--    uma contenção `no_new_trips` VIGENTE (`released_at IS NULL AND expires_at > clock_timestamp()` — a
--    mesma forma de "vigente" usada em todo o resto desta fatia, nunca `released_at IS NULL` sozinho:
--    uma contenção pode estar simplesmente VENCIDA sem que ninguém tenha liberado, §A3.4/AF6). Resto da
--    função, byte a byte igual ao da 0037 (inclusive a exceção estreita de UPDATE da anonimização de
--    endereço, M5-5/0037) — CREATE OR REPLACE precisa do corpo inteiro, não só do trecho novo.
--
-- 2) `driver_availability_blockers()` (0025): ganha um blocker novo, `driver_under_review`, quando existe
--    contenção `no_new_offers` vigente para a conta. Como a função já é a ÚNICA fonte de "pode ficar
--    online" — consultada pelo SERVIÇO (`availabilityBlockers`/`availabilityConflict`, camada 1) E pelo
--    GATILHO `driver_online_state_guard` (0028, camada 2, para QUALQUER caminho que tente `online=TRUE`,
--    inclusive um bug que pule o serviço) — as duas camadas da cotação se repetem aqui de graça, sem
--    duplicar lógica: um lugar só decide "pode", dois lugares o consultam.
--
--    Isso cobre "tentar LIGAR enquanto contido". Para o motorista que JÁ está online quando a contenção
--    nasce, a varredura (abaixo) o tira do ar na hora — sem esperar o próximo toggle. É por isso que o
--    despacho (`findCandidates`/`findFavoriteCandidate`, que já filtra `s.online = TRUE`) não precisa de
--    NENHUMA condição nova: ficando offline, ele já desaparece dali, de graça.
--
-- 3) Trigger novo `risk_holds_force_driver_offline` (AFTER INSERT ON risk_holds, só `kind='no_new_offers'`,
--    SECURITY DEFINER — mesmo molde de `drivers_offline_on_exit`, 0028 seção 6): no INSTANTE em que a
--    contenção nasce, força `driver_online_state.online = FALSE`, `offline_reason = 'under_review'`. Não
--    apaga `driver_presence` (contenção não é saída definitiva como suspensão/exclusão — o motorista pode
--    ser liberado em poucos dias; perder a posição não ajuda ninguém).
--
-- 4) `driver_online_state_offline_reason_valid` (0028): o vocabulário fechado ganha `'under_review'`.
--
-- ---------- Quem agora ESCREVE em `risk_holds` ----------
-- A varredura (`risk-sweep-service.ts`, mesma transação do caso) passa a INSERIR quando `action='hold'`
-- — só se o sujeito não tiver JÁ uma contenção vigente do mesmo `kind` (nunca acumula). Nenhuma regra
-- nasce com `action='hold'` (0051); isto só dispara depois que o DONO ligar pelo painel
-- (`POST /v1/admin/risk/rules/:code`, também desta fatia, com step-up). O GRANT de INSERT em `risk_holds`
-- já existia (0051) — nada a mudar em privilégio aqui.
--
-- ---------- Zero downtime ----------
-- Dois `CREATE OR REPLACE FUNCTION` (não bloqueiam leitura/escrita concorrente), um `ALTER TABLE ... DROP/
-- ADD CONSTRAINT` (revalida as linhas existentes sozinho — hoje nenhuma tem `offline_reason` fora do
-- vocabulário antigo, então não há linha a violar o CHECK mais largo), um gatilho novo.
--
-- Reversão: docs/sql/rollback/0053_down.sql.

BEGIN;

-- ======================================================================
-- 1) fare_quotes_guard(): recusa conta com contenção `no_new_trips` vigente (AF5, camada 2)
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

-- (trigger já existe, mesma função/mesmo nome — nada a recriar aqui)

-- ======================================================================
-- 2) driver_availability_blockers(): acrescenta `driver_under_review` (0025) — ÚNICA fonte de "pode ficar
--    online", consultada pelo serviço (camada 1) e pelo gatilho `driver_online_state_guard` (camada 2).
-- ======================================================================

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
        UNION ALL
        -- A3 (§A3.4): contenção `no_new_offers` vigente — mesma regra de "vigente" da cotação (released_at
        -- IS NULL E ainda não vencida). `ord=2`: só aparece além do status/aprovação, nunca no lugar deles.
        -- EXISTS, nao `LIMIT 1`: num braco de UNION ALL o LIMIT prende na UNIAO INTEIRA, e a funcao
        -- passaria a devolver UMA pendencia so (quebra provada por driver-documents-db.test.ts).
        SELECT 'driver_under_review', NULL::text, 2, 0::bigint
         WHERE EXISTS (
               SELECT 1 FROM risk_holds h
                WHERE h.subject_account_id = p_driver_id AND h.kind = 'no_new_offers'
                  AND h.released_at IS NULL AND h.expires_at > now())
    ) x
    ORDER BY x.ord, x.n
$$;

-- ======================================================================
-- 3) risk_holds_force_driver_offline: a contenção `no_new_offers` tira o motorista do ar NA HORA, mesmo
--    que ele já estivesse online quando ela nasceu (o despacho lê `driver_online_state.online`, não
--    reavalia bloqueio a cada oferta — ver findCandidates/findFavoriteCandidate, dispatch/repository.ts).
-- ======================================================================

CREATE OR REPLACE FUNCTION risk_holds_force_driver_offline() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    UPDATE driver_online_state
       SET online = FALSE, offline_reason = 'under_review', consecutive_missed_offers = 0
     WHERE driver_id = NEW.subject_account_id;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION risk_holds_force_driver_offline() FROM PUBLIC;

DROP TRIGGER IF EXISTS risk_holds_force_driver_offline ON risk_holds;
CREATE TRIGGER risk_holds_force_driver_offline AFTER INSERT ON risk_holds
    FOR EACH ROW WHEN (NEW.kind = 'no_new_offers') EXECUTE FUNCTION risk_holds_force_driver_offline();

-- ======================================================================
-- 4) driver_online_state: vocabulário fechado de offline_reason ganha 'under_review' (0028)
-- ======================================================================

ALTER TABLE driver_online_state
    DROP CONSTRAINT IF EXISTS driver_online_state_offline_reason_valid;

ALTER TABLE driver_online_state
    ADD CONSTRAINT driver_online_state_offline_reason_valid CHECK (
        offline_reason IS NULL OR offline_reason IN ('missed_offers', 'document_expired', 'suspended', 'under_review'));

COMMENT ON COLUMN driver_online_state.offline_reason IS
    'Por que ficou offline da ÚLTIMA vez que o sistema (não o próprio motorista) desligou — acrescenta under_review (A3, contenção do antifraude) à 0028.';

COMMIT;

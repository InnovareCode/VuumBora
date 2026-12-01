-- Favorito, avaliação e segurança da corrida (fatia C2 de docs/plano-m5.md §10, linha 3) — mesmo padrão
-- das 0027/0028: a regra que pode virar linha recusada no banco entra como gatilho/índice, não como
-- confiança em o código da aplicação checar antes.
--
-- ---------- O que nasce aqui (§10 da linha 3) ----------
--
--   passenger_favorite_drivers  favorito do passageiro (`GET/PUT/DELETE /v1/favorite-driver`,
--                                packages/api-client/src/passenger/types.ts FavoriteDriverPort). O
--                                CONTRATO real é UM favorito por passageiro (set() SOBRESCREVE, get()
--                                devolve um só) — não a lista N:N do rascunho antigo em
--                                plano-sistema-dados.md, que ficou superado por esta decisão (M5 C0b).
--                                Gatilho exige corrida COMPLETED do par (§9: 409 no_completed_trip_with_driver).
--   trip_ratings                 avaliação (`POST /v1/trips/:id/rating`, PassengerRidePort.rate). Só o
--                                passageiro avalia hoje (decisão 18/11) — rater_role é CHECK fixo, não
--                                coluna omitida, para a mútua entrar um dia sem migração estrutural.
--   trip_safety_alerts           SOS (§8, SafetyPort.raiseAlert). Append-only, mesmo trade-off de
--                                trip_events (0027): TRUNCATE só por REVOKE (camada 2), NUNCA por gatilho
--                                — accounts -> trips -> trip_safety_alerts entra no `TRUNCATE accounts
--                                CASCADE` que os testes de identidade usam para resetar estado.
--   trip_share_links              link de viagem compartilhada (§9, C12, TripSharePort.share). UNIQUE
--                                (trip_id): share() nunca gera token novo para a mesma corrida, qualquer
--                                que seja a idempotencyKey.
--
-- ---------- As duas invariantes com teste dos dois lados (pedido explícito desta fatia) ----------
--
--   Favorito (passenger_favorite_drivers_guard): INSERT/UPDATE sem corrida completed do par é RECUSADO
--   (23514, passenger_favorite_drivers_requires_completed_trip); COM a corrida completed, PASSA. O rate()
--   com `favorite: true` (packages/api-client/src/passenger/types.ts) e o PUT direto caem no MESMO gatilho.
--
--   Avaliação (trip_ratings_guard): fora de completed, ator que não é o da corrida, ou depois da janela de
--   7 dias (RATING_WINDOW_DAYS, packages/domain/src/ride-thresholds.ts — duplicado aqui de propósito, igual
--   trips.status espelhar TripStatus) são RECUSADOS; dentro de completed, com o par certo e dentro da
--   janela, PASSA. UNIQUE(trip_id) fecha "uma vez só" (already_rated vira unique_violation).
--
-- ---------- Integridade por desenho ----------
--   - trip_safety_alerts_guard: quem alerta tem de ser o passageiro OU o motorista ATRIBUÍDO desta corrida
--     (mesma regra A3 de visibilidade do §2.1) — defesa contra um bug de rota que gravasse o alerta errado.
--   - passenger_favorite_drivers: "apagar conta de qualquer lado apaga a linha" (§10) — gatilho em
--     `accounts` (seção 6), não em `drivers`: cobre o lado passageiro E o lado motorista com uma função só
--     (driver_id aqui referencia drivers.account_id, que É accounts.id).
--
-- ---------- Zero downtime ----------
-- Só tabelas novas + um gatilho ADICIONAL em `accounts` (seção 6, mesmo padrão não-bloqueante de
-- accounts_purge_fare_quotes/0026). Nenhuma tabela existente é reescrita.
--
-- ---------- Privilégio mínimo (camada 2) ----------
--   passenger_favorite_drivers  INSERT/UPDATE/DELETE ficam (set()/clear() são diretos da API); só TRUNCATE sai.
--   trip_ratings                 só INSERT — append-only (gatilho bloqueia UPDATE/DELETE; TRUNCATE só por REVOKE).
--   trip_safety_alerts           só INSERT — mesmo desenho de trip_ratings/trip_events.
--   trip_share_links              só INSERT — imutável (nasce e nunca muda; share() repetido relê a linha via
--                                UNIQUE(trip_id)).
--
-- Matriz em test/runtime-role.test.ts (WRITES) — toda tabela nova entra lá.
--
-- Reversão: docs/sql/rollback/0029_down.sql

-- ======================================================================
-- 1) passenger_favorite_drivers
-- ======================================================================

CREATE TABLE IF NOT EXISTS passenger_favorite_drivers (
    -- PK no passageiro (não (passenger_id, driver_id)): o contrato real é UM favorito por vez, não uma lista.
    passenger_id UUID        PRIMARY KEY REFERENCES accounts (id),
    driver_id    UUID        NOT NULL REFERENCES drivers (account_id),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE passenger_favorite_drivers IS
    'Favorito do passageiro (M5 §9). UM por passageiro — set() sobrescreve, get() devolve um só (não é N:N).';

-- O despacho (§3.3) acha o passageiro a partir do motorista favoritado.
CREATE INDEX IF NOT EXISTS passenger_favorite_drivers_driver_idx ON passenger_favorite_drivers (driver_id);

CREATE OR REPLACE FUNCTION passenger_favorite_drivers_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.passenger_id IS DISTINCT FROM OLD.passenger_id THEN
        RAISE EXCEPTION 'passenger_favorite_drivers: passenger_id é a identidade da linha, imutável'
            USING ERRCODE = '42501', TABLE = 'passenger_favorite_drivers', CONSTRAINT = 'passenger_favorite_drivers_identity_immutable';
    END IF;

    -- 409 no_completed_trip_with_driver (FavoriteDriverPort.set, packages/api-client/src/passenger/types.ts):
    -- nunca houve corrida CONCLUÍDA entre este par.
    IF NOT EXISTS (
        SELECT 1 FROM trips t
         WHERE t.passenger_id = NEW.passenger_id AND t.driver_id = NEW.driver_id AND t.status = 'completed') THEN
        RAISE EXCEPTION 'passenger_favorite_drivers: nenhuma corrida concluída deste passageiro com este motorista'
            USING ERRCODE = '23514', TABLE = 'passenger_favorite_drivers', CONSTRAINT = 'passenger_favorite_drivers_requires_completed_trip';
    END IF;

    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS passenger_favorite_drivers_guard ON passenger_favorite_drivers;
CREATE TRIGGER passenger_favorite_drivers_guard BEFORE INSERT OR UPDATE ON passenger_favorite_drivers
    FOR EACH ROW EXECUTE FUNCTION passenger_favorite_drivers_guard();

-- ======================================================================
-- 2) trip_ratings
-- ======================================================================

CREATE TABLE IF NOT EXISTS trip_ratings (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id    UUID        NOT NULL REFERENCES trips (id),
    -- CHECK fixo, não coluna omitida: quando a avaliação mútua entrar, basta relaxar o CHECK e inserir
    -- 'driver' — sem tabela nova nem migração estrutural (decisão 18/11, já no plano-sistema-dados.md).
    rater_role TEXT        NOT NULL DEFAULT 'passenger',
    rater_id   UUID        NOT NULL REFERENCES accounts (id),
    ratee_id   UUID        NOT NULL REFERENCES drivers (account_id),
    stars      SMALLINT    NOT NULL,
    comment    TEXT        NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Uma corrida, uma avaliação: a 2ª tentativa vira unique_violation (API mapeia para 409 already_rated).
    CONSTRAINT trip_ratings_trip_key UNIQUE (trip_id),
    CONSTRAINT trip_ratings_rater_role_valid CHECK (rater_role = 'passenger'),
    CONSTRAINT trip_ratings_stars_range CHECK (stars BETWEEN 1 AND 5),
    CONSTRAINT trip_ratings_comment_len CHECK (comment IS NULL OR length(btrim(comment)) BETWEEN 1 AND 500)
);

COMMENT ON TABLE trip_ratings IS
    'Avaliação da corrida (§9). rater_role fixo em passenger (decisão 18/11) — relaxar o CHECK quando a mútua entrar.';

-- Nota média do motorista (ratee_id) — a consulta mais comum sobre esta tabela.
CREATE INDEX IF NOT EXISTS trip_ratings_ratee_idx ON trip_ratings (ratee_id);

CREATE OR REPLACE FUNCTION trip_ratings_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_status       TEXT;
    v_passenger_id UUID;
    v_driver_id    UUID;
    v_completed_at TIMESTAMPTZ;
BEGIN
    SELECT t.status, t.passenger_id, t.driver_id, t.completed_at
      INTO v_status, v_passenger_id, v_driver_id, v_completed_at
      FROM trips t WHERE t.id = NEW.trip_id;

    -- 409 not_completed (PassengerRidePort.rate): existe, mas não terminou em completed.
    IF v_status IS DISTINCT FROM 'completed' THEN
        RAISE EXCEPTION 'trip_ratings: corrida "%" não está completed (%)', NEW.trip_id, coalesce(v_status, 'inexistente')
            USING ERRCODE = '23514', TABLE = 'trip_ratings', CONSTRAINT = 'trip_ratings_requires_completed_trip';
    END IF;

    -- Defesa em profundidade: quem avalia e quem é avaliado têm de ser o par REAL desta corrida.
    IF NEW.rater_id IS DISTINCT FROM v_passenger_id OR NEW.ratee_id IS DISTINCT FROM v_driver_id THEN
        RAISE EXCEPTION 'trip_ratings: rater/ratee não casam com a corrida'
            USING ERRCODE = '23514', TABLE = 'trip_ratings', CONSTRAINT = 'trip_ratings_actor_mismatch';
    END IF;

    -- 409 rating_window_closed: RATING_WINDOW_DAYS (packages/domain/src/ride-thresholds.ts) = 7 dias.
    -- clock_timestamp(): precisa do instante real do INSERT, não do início da transação.
    IF clock_timestamp() > v_completed_at + interval '7 days' THEN
        RAISE EXCEPTION 'trip_ratings: janela de avaliação (7 dias) encerrada'
            USING ERRCODE = '23514', TABLE = 'trip_ratings', CONSTRAINT = 'trip_ratings_window_closed';
    END IF;

    NEW.created_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trip_ratings_guard ON trip_ratings;
CREATE TRIGGER trip_ratings_guard BEFORE INSERT ON trip_ratings
    FOR EACH ROW EXECUTE FUNCTION trip_ratings_guard();

-- Append-only (igual trip_events/0027): TRUNCATE é só REVOKE (camada 2) — ver nota no cabeçalho, mesma
-- armadilha já paga na 0027 (accounts -> trips -> trip_ratings entra no TRUNCATE accounts CASCADE dos
-- testes de identidade; um gatilho de TRUNCATE aqui quebraria esse reset).
DROP TRIGGER IF EXISTS trip_ratings_no_update_delete ON trip_ratings;
CREATE TRIGGER trip_ratings_no_update_delete BEFORE UPDATE OR DELETE ON trip_ratings
    FOR EACH ROW EXECUTE FUNCTION append_only_block_mutation();

-- ======================================================================
-- 3) trip_safety_alerts (§8)
-- ======================================================================

CREATE TABLE IF NOT EXISTS trip_safety_alerts (
    id             UUID             PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id        UUID             NOT NULL REFERENCES trips (id),
    raised_by_role TEXT             NOT NULL,
    raised_by_id   UUID             NOT NULL REFERENCES accounts (id),
    -- best effort (SafetyAlertInput.point?): pode não ter GPS na mão.
    point_lat      DOUBLE PRECISION NULL,
    point_lng      DOUBLE PRECISION NULL,
    created_at     TIMESTAMPTZ      NOT NULL DEFAULT now(),
    CONSTRAINT trip_safety_alerts_role_valid CHECK (raised_by_role IN ('passenger', 'driver')),
    CONSTRAINT trip_safety_alerts_point_together CHECK ((point_lat IS NULL) = (point_lng IS NULL)),
    CONSTRAINT trip_safety_alerts_point_range CHECK (
        point_lat IS NULL OR (point_lat BETWEEN -90 AND 90 AND point_lng BETWEEN -180 AND 180))
);

COMMENT ON TABLE trip_safety_alerts IS
    'SOS (§8). Append-only (mesmo trade-off de trip_events/0027): TRUNCATE só por REVOKE, nunca por gatilho.';

-- Linha do tempo de uma corrida e o quadro ops.sos (mais recentes primeiro, entre corridas).
CREATE INDEX IF NOT EXISTS trip_safety_alerts_trip_idx ON trip_safety_alerts (trip_id, created_at);
CREATE INDEX IF NOT EXISTS trip_safety_alerts_created_at_idx ON trip_safety_alerts (created_at DESC);

CREATE OR REPLACE FUNCTION trip_safety_alerts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_passenger_id UUID;
    v_driver_id    UUID;
BEGIN
    SELECT t.passenger_id, t.driver_id INTO v_passenger_id, v_driver_id FROM trips t WHERE t.id = NEW.trip_id;
    IF v_passenger_id IS NULL THEN
        RAISE EXCEPTION 'trip_safety_alerts: corrida "%" não existe', NEW.trip_id
            USING ERRCODE = '23503', TABLE = 'trip_safety_alerts', CONSTRAINT = 'trip_safety_alerts_trip_fkey';
    END IF;
    -- Mesma regra de visibilidade A3 do §2.1: só o passageiro da corrida ou o motorista ATRIBUÍDO alertam.
    IF (NEW.raised_by_role = 'passenger' AND NEW.raised_by_id IS DISTINCT FROM v_passenger_id)
       OR (NEW.raised_by_role = 'driver' AND NEW.raised_by_id IS DISTINCT FROM v_driver_id) THEN
        RAISE EXCEPTION 'trip_safety_alerts: quem alerta precisa ser o passageiro ou o motorista ATRIBUÍDO desta corrida'
            USING ERRCODE = '23514', TABLE = 'trip_safety_alerts', CONSTRAINT = 'trip_safety_alerts_actor_mismatch';
    END IF;
    NEW.created_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trip_safety_alerts_guard ON trip_safety_alerts;
CREATE TRIGGER trip_safety_alerts_guard BEFORE INSERT ON trip_safety_alerts
    FOR EACH ROW EXECUTE FUNCTION trip_safety_alerts_guard();

DROP TRIGGER IF EXISTS trip_safety_alerts_no_update_delete ON trip_safety_alerts;
CREATE TRIGGER trip_safety_alerts_no_update_delete BEFORE UPDATE OR DELETE ON trip_safety_alerts
    FOR EACH ROW EXECUTE FUNCTION append_only_block_mutation();

-- ======================================================================
-- 4) trip_share_links (§9, C12)
-- ======================================================================

CREATE TABLE IF NOT EXISTS trip_share_links (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id    UUID        NOT NULL REFERENCES trips (id),
    token      TEXT        NOT NULL,
    created_by UUID        NOT NULL REFERENCES accounts (id),
    -- TETO de segurança, não a validade real: a validade de verdade é "corrida ainda não chegou a um
    -- estado terminal" (PublicShareViewPort confere trips.status na LEITURA, não este timestamp). 24h é
    -- uma suposição deste plano (o dono não deu um número) — generoso o bastante para qualquer corrida
    -- real, curto o bastante para não deixar link órfão vivo por uma corrida que nunca terminou por bug.
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '24 hours'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- share() nunca gera token novo para a mesma corrida, qualquer que seja a idempotencyKey.
    CONSTRAINT trip_share_links_trip_key UNIQUE (trip_id),
    CONSTRAINT trip_share_links_token_key UNIQUE (token),
    CONSTRAINT trip_share_links_token_format CHECK (token ~ '^[A-Za-z0-9_-]{16,64}$'),
    CONSTRAINT trip_share_links_expires_after_created CHECK (expires_at > created_at)
);

COMMENT ON TABLE trip_share_links IS
    'Link de corrida compartilhada (§9, C12). UNIQUE(trip_id): um só, para sempre. expires_at é teto; o gate real é a corrida não ser terminal (API, na leitura).';

-- ======================================================================
-- 5) Privilégios do papel de runtime (camada 2)
-- ======================================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0029] o papel vuumbora_api não existe; só os gatilhos protegem favorito, avaliação e segurança.';
        RETURN;
    END IF;

    BEGIN
        -- set()/clear() são INSERT/UPDATE/DELETE diretos da API; só TRUNCATE sai.
        REVOKE TRUNCATE ON passenger_favorite_drivers FROM vuumbora_api;
        -- Append-only: o gatilho já bloqueia UPDATE/DELETE até para o dono; aqui é só reforço de camada 2.
        REVOKE UPDATE, DELETE, TRUNCATE ON trip_ratings FROM vuumbora_api;
        REVOKE UPDATE, DELETE, TRUNCATE ON trip_safety_alerts FROM vuumbora_api;
        -- Imutável: nasce e nunca muda (share() repetido relê a linha via UNIQUE(trip_id)).
        REVOKE UPDATE, DELETE, TRUNCATE ON trip_share_links FROM vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0029] sem permissão para ajustar grants; só os gatilhos protegem favorito, avaliação e segurança.';
    END;
END;
$$;

-- ======================================================================
-- 6) Saída de qualquer lado (passageiro OU motorista) apaga o favorito (§10)
-- ======================================================================
-- Um gatilho só cobre os dois lados: driver_id em passenger_favorite_drivers referencia drivers.account_id,
-- que É accounts.id — então NEW.id (a conta que acabou de virar 'deleted') casa com QUALQUER das duas
-- colunas, seja a conta do passageiro, seja a do motorista. SECURITY DEFINER: mesmo motivo de
-- fare_quotes_purge_deleted_account (0026) — delete_account() roda como vuumbora_api, que não precisa (e
-- não deve) ter DELETE aqui só para este caso.
CREATE OR REPLACE FUNCTION passenger_favorite_drivers_purge_deleted_account() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    DELETE FROM passenger_favorite_drivers WHERE passenger_id = NEW.id OR driver_id = NEW.id;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION passenger_favorite_drivers_purge_deleted_account() FROM PUBLIC;

DROP TRIGGER IF EXISTS accounts_purge_favorite_driver ON accounts;
CREATE TRIGGER accounts_purge_favorite_driver AFTER UPDATE OF status ON accounts
    FOR EACH ROW WHEN (NEW.status = 'deleted' AND OLD.status IS DISTINCT FROM 'deleted')
    EXECUTE FUNCTION passenger_favorite_drivers_purge_deleted_account();

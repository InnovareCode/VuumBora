-- Núcleo da corrida (fatia C1 de docs/plano-m5.md §10). O critério "zero atribuição dupla em 1.000
-- pedidos" (§11) é garantido AQUI, no banco — não no código: quatro índices únicos parciais (I1-I4)
-- mais um gatilho que recusa transição fora do grafo (I6), para o caso de um bug de aplicação chegar
-- a tentar. Se a garantia dependesse de "o código lembrar de checar", a fatia estaria errada.
--
-- ---------- As sete invariantes (N10, §3.1 do plano) ----------
--
--   I1  Uma corrida tem no máximo uma oferta PENDENTE       -> UNIQUE (trip_id)   WHERE status='pending' em trip_offers
--   I2  Um motorista tem no máximo uma oferta PENDENTE      -> UNIQUE (driver_id) WHERE status='pending' em trip_offers
--   I3  Um motorista tem no máximo uma corrida ATIVA        -> UNIQUE (driver_id)    WHERE status IN (assigned..in_progress) em trips
--   I4  Um passageiro tem no máximo uma corrida NÃO TERMINAL -> UNIQUE (passenger_id) WHERE status NOT IN (completed,cancelled,failed) em trips
--   I5  O aceite só vence se a oferta ainda é a vigente     -> dois UPDATE condicionais na mesma transação (aplicação, C4);
--       o banco contribui com I1/I2/I3 — sem eles o "zero linhas" do UPDATE não bastaria contra dois despachos simultâneos.
--   I6  Transição fora do grafo é recusada mesmo com bug    -> gatilho trips_guard() contra trip_status_transitions (semeada
--       abaixo, espelhando packages/domain/src/trip-lifecycle.ts TRIP_TRANSITIONS + N18, ver nota de pendência no fim)
--   I7  trip_events é só acréscimo                          -> gatilho (UPDATE/DELETE) + REVOKE (TRUNCATE, camada 2 só —
--       mesmo desenho de account_consents/0019, não admin_audit_log/0012: ver a nota em "Privilégio mínimo")
--
--   N15 A categoria do PEDIDO é imutável (trips_guard(), 42501): "trocar categoria" não existe,
--       é pedido novo com cotação nova (consentimento do §5.3, à prova de bug futuro, não só de rota ausente).
--
-- ---------- O que nasce aqui (§10 da linha 1) ----------
--
--   trip_status_transitions   o GRAFO semeado (catálogo, só leitura da API) — I6.
--   trips                     a corrida. category_slug e fare_quote_id imutáveis; state_seq incrementado SÓ pelo
--                             gatilho (nunca pela aplicação — ela só pede a transição); current_offer_id com FK
--                             composta para trip_offers (acrescentada depois, abaixo: referência circular).
--   trip_events               auditoria de transição, append-only (I7). actor_id POLIMÓRFICO, sem FK (mesmo trade-off
--                             do plano-sistema-dados.md: accounts.id OU admin_users.id OU NULL em 'system' — é trilha
--                             de auditoria imutável, não dado transacional).
--   trip_offers               oferta de despacho. UNIQUE (id, trip_id) para a FK composta de trips.current_offer_id
--                             garantir que a oferta "vigente" apontada É da MESMA corrida, não de outra.
--   trip_dispatch_exclusions  quem já saiu da busca desta corrida (recusou, expirou ou devolveu) — §3.2 passo 1.
--   trip_pickup_codes         o PIN (N16, D-12): 4 algarismos, SOME (trigger) ao entrar em in_progress ou terminal —
--                             minimização por desenho, não por o código da API lembrar de apagar.
--   trip_pickup_attempts      contagem de tentativas por (corrida, motorista) — mesmo gatilho apaga junto com o PIN.
--   idempotency_keys          chave + rota + hash do corpo + resposta, por conta. Purga em 24h (purge_idempotency_keys()).
--   jobs                      fila no Postgres (N11): UNIQUE (kind, trip_id) WHERE pending — nunca dois `dispatch`
--                             da mesma corrida no ar. O formato exato de claim (SKIP LOCKED) é do C3 (Vega); aqui só
--                             o contrato que não pode mudar depois: o índice.
--   dispatch_settings         parâmetros de despacho por cidade (dado, não código) — semente de Natal (15s/180s/3-10km).
--
-- ---------- Zero downtime ----------
-- Só tabelas NOVAS (nenhuma reescrita de tabela existente) + a FK composta de trips.current_offer_id, adicionada
-- depois de criar trip_offers — trips está vazia neste momento (tabela nova na mesma migração), então a validação
-- da FK não varre nada e não trava nada em produção.
--
-- ---------- Privilégio mínimo (camada 2; a camada 1 são os gatilhos) ----------
-- A 0012 dá DML completo por padrão a toda tabela nova; aqui cada REVOKE documenta o que a API NÃO escreve:
--   trip_status_transitions, dispatch_settings  só leitura (grafo e parâmetros são do operador).
--   trip_events                                  só INSERT (I7). TRUNCATE sem gatilho de propósito (mesmo desenho de
--                                                 account_consents/0019): só REVOKE protege, para `TRUNCATE accounts
--                                                 CASCADE` (reset dos testes de identidade) não quebrar no meio do caminho.
--   trip_pickup_codes, trip_pickup_attempts      sem UPDATE/DELETE da API — quem apaga é o gatilho trips_purge_pickup_code
--                                                 (SECURITY DEFINER, mesmo padrão de fare_quotes_purge_deleted_account/0026).
--   trip_dispatch_exclusions                     sem UPDATE/DELETE (linha nasce e não muda: TG_OP é só INSERT).
--   idempotency_keys                              sem UPDATE/DELETE (replay = ler a linha).
--   jobs                                          sem DELETE (claim/completar/falhar é UPDATE).
--   trips, trip_offers                            sem DELETE (a aplicação muda status; terminal não é DELETE).
-- Matriz em test/runtime-role.test.ts (WRITES) — PRECISA entrar toda tabela nova, senão o teste reprova de propósito.
--
-- ---------- Pendência para o Vega (C0) ----------
-- packages/domain/src/trip-lifecycle.ts (TRIP_TRANSITIONS) ainda NÃO tem a aresta de N18 (in_progress -> cancelled,
-- só admin/sistema). O grafo semeado abaixo JÁ a tem (é o que o plano manda, §2.1 e N18) — o domínio precisa alcançar
-- o banco, não o contrário. Até o C0 landar, um teste que comparasse os dois programaticamente acusaria divergência
-- nessa UMA aresta; não escrevi esse teste aqui por isso (ficaria vermelho por um motivo que não é bug). A guarda de
-- QUEM pode fazer essa transição (só admin/system) é da API (C4), não do banco: o gatilho só sabe que o CAMINHO existe.
--
-- Reversão: docs/sql/rollback/0027_down.sql

-- ======================================================================
-- 0) Peças comuns
-- ======================================================================

-- Mesmo padrão de admin_audit_log_block_mutation (0012), genérico por TG_TABLE_NAME: reusável por qualquer
-- tabela append-only futura (trip_events é a primeira depois de admin_audit_log/access_log/account_consents,
-- que já tinham a própria função antes deste helper existir). Serve tanto quem quer bloquear TRUNCATE também
-- (BEFORE TRUNCATE FOR EACH STATEMENT) quanto quem, como trip_events, só liga UPDATE/DELETE.
CREATE OR REPLACE FUNCTION append_only_block_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '%: é append-only (% não é permitido)', TG_TABLE_NAME, TG_OP
        USING ERRCODE = '42501';
END;
$$;

-- ======================================================================
-- 1) trip_status_transitions — o grafo (I6), catálogo semeado
-- ======================================================================

CREATE TABLE IF NOT EXISTS trip_status_transitions (
    from_status TEXT NOT NULL,
    to_status   TEXT NOT NULL,
    PRIMARY KEY (from_status, to_status)
);

COMMENT ON TABLE trip_status_transitions IS
    'Grafo de transições válidas de trips.status (I6). Espelha packages/domain/src/trip-lifecycle.ts TRIP_TRANSITIONS + N18.';

-- Mesma tabela de packages/domain/src/trip-lifecycle.ts (TRIP_TRANSITIONS), MAIS a aresta de N18
-- (in_progress -> cancelled: só admin/sistema, checagem de ATOR é da API — aqui só o grafo de ESTADOS).
INSERT INTO trip_status_transitions (from_status, to_status) VALUES
    ('requested',         'searching_driver'),
    ('requested',         'cancelled'),
    ('searching_driver',  'driver_assigned'),
    ('searching_driver',  'cancelled'),
    ('searching_driver',  'failed'),
    ('driver_assigned',   'driver_en_route'),
    ('driver_assigned',   'cancelled'),
    ('driver_assigned',   'searching_driver'),
    ('driver_en_route',   'driver_arrived'),
    ('driver_en_route',   'cancelled'),
    ('driver_en_route',   'searching_driver'),
    ('driver_arrived',    'in_progress'),
    ('driver_arrived',    'cancelled'),
    ('in_progress',       'completed'),
    ('in_progress',       'cancelled')
ON CONFLICT DO NOTHING;

-- ======================================================================
-- 2) trips
-- ======================================================================

CREATE TABLE IF NOT EXISTS trips (
    id                        UUID             PRIMARY KEY DEFAULT gen_random_uuid(),
    passenger_id              UUID             NOT NULL REFERENCES accounts (id),
    -- NULL até o aceite; o par (driver_id, vehicle_id) nasce e some junto (CHECK abaixo).
    driver_id                 UUID             NULL REFERENCES drivers (account_id),
    vehicle_id                UUID             NULL REFERENCES vehicles (id),
    -- Categoria PEDIDA (N15, imutável) — pode diferir da categoria do veículo (pet sobre um Conforto).
    category_slug             TEXT             NOT NULL REFERENCES ride_categories (slug),
    -- Uma cotação, um pedido (UNIQUE abaixo): nunca NULL, toda corrida nasce de uma cotação fechada (D-06).
    fare_quote_id             UUID             NOT NULL REFERENCES fare_quotes (id),
    status                    TEXT             NOT NULL DEFAULT 'requested',
    -- Incrementado SÓ pelo gatilho a cada mudança de status (nunca pela aplicação) — contrato B5/R8 do app.
    state_seq                 INTEGER          NOT NULL DEFAULT 1,
    -- FK composta acrescentada depois de criar trip_offers (referência circular): garante que a oferta "vigente"
    -- apontada aqui É da MESMA corrida.
    current_offer_id          UUID             NULL,
    prefer_favorite           BOOLEAN          NOT NULL DEFAULT FALSE,
    matched_via               TEXT             NULL,
    search_started_at         TIMESTAMPTZ      NULL,
    failure_reason            TEXT             NULL,
    -- N17: corrida sem cobrança só fora de produção (ALLOW_UNBILLED_TRIPS). O banco só valida o valor; a decisão é da API.
    billing_mode              TEXT             NOT NULL DEFAULT 'unbilled',
    origin_label               TEXT             NOT NULL,
    origin_address              TEXT             NOT NULL,
    origin_lat                DOUBLE PRECISION NOT NULL,
    origin_lng                DOUBLE PRECISION NOT NULL,
    origin_neighborhood        TEXT             NULL,
    destination_label          TEXT             NOT NULL,
    destination_address        TEXT             NOT NULL,
    destination_lat            DOUBLE PRECISION NOT NULL,
    destination_lng            DOUBLE PRECISION NOT NULL,
    destination_neighborhood   TEXT             NULL,
    requested_at              TIMESTAMPTZ      NOT NULL DEFAULT now(),
    matched_at                TIMESTAMPTZ      NULL,
    arrived_at                TIMESTAMPTZ      NULL,
    started_at                TIMESTAMPTZ      NULL,
    completed_at               TIMESTAMPTZ      NULL,
    cancelled_at               TIMESTAMPTZ      NULL,
    cancelled_by                TEXT             NULL,
    cancellation_reason        TEXT             NULL,
    final_price_cents          INTEGER          NULL,
    final_distance_m           INTEGER          NULL,
    final_duration_s           INTEGER          NULL,
    engaged_seconds            INTEGER          NULL,
    created_at                 TIMESTAMPTZ      NOT NULL DEFAULT now(),
    updated_at                 TIMESTAMPTZ      NOT NULL DEFAULT now(),
    CONSTRAINT trips_fare_quote_key UNIQUE (fare_quote_id),
    -- Alvo da FK composta de trip_offers.current_offer: a oferta vigente só pode ser desta corrida.
    CONSTRAINT trips_id_key UNIQUE (id),
    CONSTRAINT trips_status_valid CHECK (status IN (
        'requested', 'searching_driver', 'driver_assigned', 'driver_en_route', 'driver_arrived',
        'in_progress', 'completed', 'cancelled', 'failed')),
    CONSTRAINT trips_matched_via_valid CHECK (matched_via IS NULL OR matched_via IN ('dispatch', 'favorite')),
    CONSTRAINT trips_failure_reason_valid CHECK (failure_reason IS NULL OR failure_reason = 'no_driver_found'),
    CONSTRAINT trips_billing_mode_valid CHECK (billing_mode IN ('unbilled', 'billed')),
    CONSTRAINT trips_cancelled_by_valid CHECK (cancelled_by IS NULL OR cancelled_by IN ('passenger', 'driver', 'admin', 'system')),
    CONSTRAINT trips_cancellation_reason_len CHECK (cancellation_reason IS NULL OR length(btrim(cancellation_reason)) BETWEEN 1 AND 300),
    -- Nasce e some junto: aceite grava os dois na mesma transação (§2.1); devolver à busca limpa os dois.
    CONSTRAINT trips_driver_vehicle_together CHECK ((driver_id IS NULL) = (vehicle_id IS NULL)),
    CONSTRAINT trips_points_range CHECK (
        origin_lat BETWEEN -90 AND 90 AND destination_lat BETWEEN -90 AND 90
        AND origin_lng BETWEEN -180 AND 180 AND destination_lng BETWEEN -180 AND 180),
    CONSTRAINT trips_labels_len CHECK (
        length(btrim(origin_label)) BETWEEN 1 AND 200 AND length(btrim(destination_label)) BETWEEN 1 AND 200
        AND length(btrim(origin_address)) BETWEEN 1 AND 300 AND length(btrim(destination_address)) BETWEEN 1 AND 300),
    CONSTRAINT trips_state_seq_positive CHECK (state_seq >= 1),
    CONSTRAINT trips_completed_has_fields CHECK (
        status <> 'completed' OR (completed_at IS NOT NULL AND final_price_cents IS NOT NULL)),
    CONSTRAINT trips_cancelled_has_fields CHECK (status <> 'cancelled' OR (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL)),
    CONSTRAINT trips_failed_has_reason CHECK (status <> 'failed' OR failure_reason IS NOT NULL),
    CONSTRAINT trips_final_price_range CHECK (final_price_cents IS NULL OR final_price_cents BETWEEN 0 AND 1000000),
    CONSTRAINT trips_final_route_range CHECK (
        (final_distance_m IS NULL OR final_distance_m BETWEEN 0 AND 500000)
        AND (final_duration_s IS NULL OR final_duration_s BETWEEN 0 AND 86400)),
    CONSTRAINT trips_engaged_seconds_range CHECK (engaged_seconds IS NULL OR engaged_seconds BETWEEN 0 AND 86400)
);

COMMENT ON TABLE trips IS
    'Corrida (plano-m5.md §10). category_slug/fare_quote_id imutáveis (gatilho); state_seq só o gatilho incrementa.';

-- I3: no máximo UMA corrida ATIVA por motorista (não segura duas corridas ao mesmo tempo).
CREATE UNIQUE INDEX IF NOT EXISTS trips_one_active_per_driver ON trips (driver_id)
    WHERE status IN ('driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress');
-- I4: no máximo UMA corrida NÃO TERMINAL por passageiro (409 active_trip_exists na API).
CREATE UNIQUE INDEX IF NOT EXISTS trips_one_active_per_passenger ON trips (passenger_id)
    WHERE status NOT IN ('completed', 'cancelled', 'failed');
-- Histórico (plano-sistema-dados.md §trips) e fila operacional (corridas "vivas").
CREATE INDEX IF NOT EXISTS trips_passenger_history_idx ON trips (passenger_id, created_at DESC);
CREATE INDEX IF NOT EXISTS trips_driver_history_idx ON trips (driver_id, created_at DESC) WHERE driver_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS trips_active_status_idx ON trips (status) WHERE status NOT IN ('completed', 'cancelled', 'failed');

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

DROP TRIGGER IF EXISTS trips_set_updated_at ON trips;
CREATE TRIGGER trips_set_updated_at BEFORE UPDATE ON trips
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trips_guard ON trips;
CREATE TRIGGER trips_guard BEFORE INSERT OR UPDATE ON trips
    FOR EACH ROW EXECUTE FUNCTION trips_guard();

-- ======================================================================
-- 3) trip_offers (I1, I2)
-- ======================================================================

CREATE TABLE IF NOT EXISTS trip_offers (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id        UUID        NOT NULL REFERENCES trips (id),
    driver_id      UUID        NOT NULL REFERENCES drivers (account_id),
    status         TEXT        NOT NULL DEFAULT 'pending',
    -- §3.3: a primeira oferta ao favorito (N22: sem aviso ao passageiro — isto é registro interno).
    is_favorite    BOOLEAN     NOT NULL DEFAULT FALSE,
    decline_reason TEXT        NULL,
    -- Por que saiu de pending sem resposta do motorista (§2.2): a corrida cancelou/falhou, ou a oferta venceu.
    revoked_reason TEXT        NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at     TIMESTAMPTZ NOT NULL,
    responded_at   TIMESTAMPTZ NULL,
    -- Alvo da FK composta de trips.current_offer_id: a oferta apontada como vigente É desta corrida.
    CONSTRAINT trip_offers_id_trip_key UNIQUE (id, trip_id),
    CONSTRAINT trip_offers_status_valid CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'revoked')),
    CONSTRAINT trip_offers_decline_reason_valid CHECK (
        decline_reason IS NULL OR decline_reason IN ('too_far', 'low_payout', 'wrong_direction', 'other')),
    CONSTRAINT trip_offers_revoked_reason_valid CHECK (revoked_reason IS NULL OR revoked_reason IN ('cancelled', 'expired')),
    CONSTRAINT trip_offers_decline_only_declined CHECK (decline_reason IS NULL OR status = 'declined'),
    CONSTRAINT trip_offers_revoked_has_reason CHECK (status <> 'revoked' OR revoked_reason IS NOT NULL),
    CONSTRAINT trip_offers_responded_consistent CHECK (status IN ('pending', 'revoked') OR responded_at IS NOT NULL),
    CONSTRAINT trip_offers_ttl CHECK (expires_at > created_at)
);

COMMENT ON TABLE trip_offers IS 'Oferta de despacho (§3, §2.2). I1/I2 pelos índices únicos parciais abaixo.';

-- I1: no máximo uma oferta PENDENTE por corrida.
CREATE UNIQUE INDEX IF NOT EXISTS trip_offers_one_pending_per_trip ON trip_offers (trip_id) WHERE status = 'pending';
-- I2: no máximo uma oferta PENDENTE por motorista (não segura duas corridas enquanto decide).
CREATE UNIQUE INDEX IF NOT EXISTS trip_offers_one_pending_per_driver ON trip_offers (driver_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS trip_offers_trip_idx ON trip_offers (trip_id, created_at);

CREATE OR REPLACE FUNCTION trip_offers_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
        NEW.status := 'pending';
        NEW.responded_at := NULL;
        NEW.revoked_reason := NULL;
        NEW.decline_reason := NULL;
        RETURN NEW;
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.trip_id IS DISTINCT FROM OLD.trip_id
       OR NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.is_favorite IS DISTINCT FROM OLD.is_favorite THEN
        RAISE EXCEPTION 'trip_offers: identidade, corrida, motorista, prazo e favorito são imutáveis'
            USING ERRCODE = '42501';
    END IF;
    IF OLD.status <> 'pending' AND NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'trip_offers: oferta "%" é terminal (a vaga já foi liberada: I1/I2)', OLD.status
            USING ERRCODE = '23514', TABLE = 'trip_offers', CONSTRAINT = 'trip_offers_terminal';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'pending' THEN
        NEW.responded_at := coalesce(NEW.responded_at, now());
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trip_offers_guard ON trip_offers;
CREATE TRIGGER trip_offers_guard BEFORE INSERT OR UPDATE ON trip_offers
    FOR EACH ROW EXECUTE FUNCTION trip_offers_guard();

-- Referência circular resolvida agora: trips está vazia (zero downtime, nada para validar de verdade).
ALTER TABLE trips DROP CONSTRAINT IF EXISTS trips_current_offer_fkey;
ALTER TABLE trips ADD CONSTRAINT trips_current_offer_fkey
    FOREIGN KEY (id, current_offer_id) REFERENCES trip_offers (trip_id, id);

-- ======================================================================
-- 4) trip_events — auditoria de transição, append-only (I7)
-- ======================================================================

CREATE TABLE IF NOT EXISTS trip_events (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id         UUID        NOT NULL REFERENCES trips (id),
    from_status     TEXT        NULL,
    to_status       TEXT        NOT NULL,
    actor_type      TEXT        NOT NULL,
    -- Polimórfico, SEM FK de propósito (accounts.id, admin_users.id, ou NULL em 'system'): é trilha de auditoria
    -- imutável, não dado transacional (mesmo trade-off do plano-sistema-dados.md §trip_events).
    actor_id        UUID        NULL,
    reason          TEXT        NULL,
    idempotency_key TEXT        NULL,
    metadata        JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT trip_events_actor_type_valid CHECK (actor_type IN ('passenger', 'driver', 'system', 'admin')),
    CONSTRAINT trip_events_to_status_valid CHECK (to_status IN (
        'requested', 'searching_driver', 'driver_assigned', 'driver_en_route', 'driver_arrived',
        'in_progress', 'completed', 'cancelled', 'failed')),
    CONSTRAINT trip_events_from_status_valid CHECK (from_status IS NULL OR from_status IN (
        'requested', 'searching_driver', 'driver_assigned', 'driver_en_route', 'driver_arrived',
        'in_progress', 'completed', 'cancelled', 'failed')),
    CONSTRAINT trip_events_reason_len CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 1 AND 300),
    CONSTRAINT trip_events_idempotency_key_len CHECK (idempotency_key IS NULL OR length(idempotency_key) BETWEEN 1 AND 200)
);

COMMENT ON TABLE trip_events IS 'Auditoria de transição de corrida, append-only (I7). actor_id é polimórfico, sem FK.';

CREATE INDEX IF NOT EXISTS trip_events_trip_idx ON trip_events (trip_id, created_at);

-- NÃO há gatilho de TRUNCATE aqui — mesmo desenho de account_consents (0019): trip_events é alcançada por
-- `TRUNCATE accounts CASCADE` (accounts -> trips -> trip_events), que os testes de identidade usam para
-- resetar estado entre casos. Um gatilho de TRUNCATE bloquearia esse CASCADE inteiro para QUALQUER tabela a
-- partir de accounts (medido: quebrou identity.test.ts e as outras 4 suítes de identidade na suíte completa —
-- 42501 "trip_events: é append-only (TRUNCATE não é permitido)"). A defesa contra TRUNCATE aqui é SÓ de
-- privilégio (REVOKE abaixo, camada 2): a API nunca tem TRUNCATE; só a credencial dona pode, e só DDL/operação
-- deliberada chega lá. UPDATE e DELETE continuam bloqueados pelo gatilho (vale até para o dono).
DROP TRIGGER IF EXISTS trip_events_no_update_delete ON trip_events;
CREATE TRIGGER trip_events_no_update_delete BEFORE UPDATE OR DELETE ON trip_events
    FOR EACH ROW EXECUTE FUNCTION append_only_block_mutation();

-- ======================================================================
-- 5) trip_dispatch_exclusions — §3.2 passo 1 (quem já saiu da busca desta corrida)
-- ======================================================================

CREATE TABLE IF NOT EXISTS trip_dispatch_exclusions (
    trip_id    UUID        NOT NULL REFERENCES trips (id),
    driver_id  UUID        NOT NULL REFERENCES drivers (account_id),
    reason     TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (trip_id, driver_id),
    CONSTRAINT trip_dispatch_exclusions_reason_valid CHECK (reason IN ('declined', 'expired', 'returned'))
);

COMMENT ON TABLE trip_dispatch_exclusions IS
    'Motorista fora da busca desta corrida (recusou, expirou ou devolveu) — §3.2. Uma linha nasce e não muda.';

-- ======================================================================
-- 6) trip_pickup_codes / trip_pickup_attempts — PIN (N16, D-12)
-- ======================================================================

CREATE TABLE IF NOT EXISTS trip_pickup_codes (
    trip_id    UUID        PRIMARY KEY REFERENCES trips (id),
    code       TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT trip_pickup_codes_format CHECK (code ~ '^[0-9]{4}$')
);

COMMENT ON TABLE trip_pickup_codes IS 'PIN de embarque (N16). Some (gatilho) ao entrar em in_progress ou fase terminal.';

CREATE TABLE IF NOT EXISTS trip_pickup_attempts (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id    UUID        NOT NULL REFERENCES trips (id),
    driver_id  UUID        NOT NULL REFERENCES drivers (account_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS trip_pickup_attempts_lookup_idx ON trip_pickup_attempts (trip_id, driver_id, created_at);

-- Minimização por desenho (N16: "apagado ao iniciar a corrida ou ao terminar"): o PIN e as tentativas somem no
-- MOMENTO em que a corrida entra em in_progress ou numa fase terminal, nunca dependendo de a API lembrar disso.
-- SECURITY DEFINER (mesmo padrão de fare_quotes_purge_deleted_account, 0026): a API não precisa de DELETE nas duas
-- tabelas para o gatilho funcionar — privilégio mínimo (0017) continua valendo.
CREATE OR REPLACE FUNCTION trips_purge_pickup_code() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.status IN ('in_progress', 'completed', 'cancelled', 'failed') THEN
        DELETE FROM trip_pickup_codes WHERE trip_id = NEW.id;
        DELETE FROM trip_pickup_attempts WHERE trip_id = NEW.id;
    END IF;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION trips_purge_pickup_code() FROM PUBLIC;

DROP TRIGGER IF EXISTS trips_purge_pickup_code ON trips;
CREATE TRIGGER trips_purge_pickup_code AFTER UPDATE OF status ON trips
    FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status)
    EXECUTE FUNCTION trips_purge_pickup_code();

-- ======================================================================
-- 7) idempotency_keys
-- ======================================================================

CREATE TABLE IF NOT EXISTS idempotency_keys (
    account_id      UUID        NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    route           TEXT        NOT NULL,
    idempotency_key TEXT        NOT NULL,
    request_hash    TEXT        NOT NULL,
    response_status SMALLINT    NOT NULL,
    response_body   JSONB       NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, route, idempotency_key),
    CONSTRAINT idempotency_keys_route_len CHECK (length(btrim(route)) BETWEEN 1 AND 120),
    CONSTRAINT idempotency_keys_key_len CHECK (length(idempotency_key) BETWEEN 1 AND 200),
    CONSTRAINT idempotency_keys_hash_format CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT idempotency_keys_status_range CHECK (response_status BETWEEN 200 AND 599)
);

COMMENT ON TABLE idempotency_keys IS 'Resposta de requisição idempotente, por conta+rota+chave. Purga em 24h (purge_idempotency_keys).';

CREATE INDEX IF NOT EXISTS idempotency_keys_created_at_idx ON idempotency_keys (created_at);

-- Purga de 24h, mesmo padrão de purge_fare_quotes (0026): em lotes, mais antigas primeiro.
CREATE OR REPLACE FUNCTION purge_idempotency_keys(p_batch_size INTEGER DEFAULT 5000) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 50000 THEN
        RAISE EXCEPTION 'purge_idempotency_keys: lote entre 1 e 50000'
            USING ERRCODE = '22023';
    END IF;
    DELETE FROM idempotency_keys k
     WHERE (k.account_id, k.route, k.idempotency_key) IN (
               SELECT x.account_id, x.route, x.idempotency_key FROM idempotency_keys x
                WHERE x.created_at < now() - interval '24 hours'
                ORDER BY x.created_at
                LIMIT p_batch_size);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION purge_idempotency_keys(INTEGER) FROM PUBLIC;

-- ======================================================================
-- 8) jobs — fila no Postgres (N11)
-- ======================================================================

CREATE TABLE IF NOT EXISTS jobs (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    kind       TEXT        NOT NULL,
    trip_id    UUID        NULL REFERENCES trips (id) ON DELETE CASCADE,
    payload    JSONB       NOT NULL DEFAULT '{}'::jsonb,
    run_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    status     TEXT        NOT NULL DEFAULT 'pending',
    attempts   SMALLINT    NOT NULL DEFAULT 0,
    last_error TEXT        NULL,
    locked_at  TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT jobs_kind_valid CHECK (kind IN ('dispatch', 'expire_offer', 'search_timeout')),
    CONSTRAINT jobs_status_valid CHECK (status IN ('pending', 'done', 'failed')),
    CONSTRAINT jobs_attempts_range CHECK (attempts BETWEEN 0 AND 100)
);

COMMENT ON TABLE jobs IS
    'Fila de trabalhos (N11). UNIQUE (kind, trip_id) WHERE pending: nunca dois do mesmo tipo no ar para a mesma corrida.';

-- Contrato duro do §3.2: "nunca há dois dispatch da mesma corrida no ar" — vale para os três tipos de trabalho.
CREATE UNIQUE INDEX IF NOT EXISTS jobs_one_pending_per_trip_kind ON jobs (kind, trip_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS jobs_pending_run_at_idx ON jobs (run_at) WHERE status = 'pending';

-- ======================================================================
-- 9) dispatch_settings — parâmetros por cidade (dado, não código)
-- ======================================================================

CREATE TABLE IF NOT EXISTS dispatch_settings (
    city_code             TEXT         PRIMARY KEY REFERENCES cities (code),
    offer_ttl_seconds      SMALLINT     NOT NULL DEFAULT 15,
    search_timeout_seconds SMALLINT     NOT NULL DEFAULT 180,
    initial_radius_km      NUMERIC(5,2) NOT NULL DEFAULT 3,
    max_radius_km           NUMERIC(5,2) NOT NULL DEFAULT 10,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT dispatch_settings_offer_ttl_range CHECK (offer_ttl_seconds BETWEEN 5 AND 120),
    CONSTRAINT dispatch_settings_search_timeout_range CHECK (search_timeout_seconds BETWEEN offer_ttl_seconds AND 1800),
    CONSTRAINT dispatch_settings_radius_range CHECK (initial_radius_km > 0 AND max_radius_km >= initial_radius_km AND max_radius_km <= 50)
);

COMMENT ON TABLE dispatch_settings IS 'Parâmetros de despacho por cidade (§14, item 8): mudam sem deploy, só o operador escreve.';

DROP TRIGGER IF EXISTS dispatch_settings_set_updated_at ON dispatch_settings;
CREATE TRIGGER dispatch_settings_set_updated_at BEFORE UPDATE ON dispatch_settings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Semente de Natal (plano §10: "15s, 180s, 3km, 10km").
INSERT INTO dispatch_settings (city_code, offer_ttl_seconds, search_timeout_seconds, initial_radius_km, max_radius_km)
VALUES ('natal', 15, 180, 3, 10)
ON CONFLICT (city_code) DO NOTHING;

-- ======================================================================
-- 10) Privilégios do papel de runtime (camada 2)
-- ======================================================================
-- A 0012 deixou DML completo como padrão para tabela nova: o REVOKE é aqui. Nunca derruba o boot (0012/0017/0026).
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0027] o papel vuumbora_api não existe; só os gatilhos protegem o núcleo da corrida.';
        RETURN;
    END IF;

    BEGIN
        -- Catálogos: só o operador muda (grafo de transição e parâmetros de despacho).
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON trip_status_transitions, dispatch_settings FROM vuumbora_api;
        GRANT SELECT ON trip_status_transitions, dispatch_settings TO vuumbora_api;

        -- Auditoria de transição: só acrescenta (I7, mesmo padrão de admin_audit_log/0012).
        REVOKE UPDATE, DELETE, TRUNCATE ON trip_events FROM vuumbora_api;

        -- PIN e tentativas: quem apaga é o gatilho SECURITY DEFINER, não a API em runtime.
        REVOKE UPDATE, DELETE, TRUNCATE ON trip_pickup_codes, trip_pickup_attempts FROM vuumbora_api;

        -- Exclusão de despacho: nasce e não muda.
        REVOKE UPDATE, DELETE, TRUNCATE ON trip_dispatch_exclusions FROM vuumbora_api;

        -- Idempotência: replay é ler a linha, nunca mudar.
        REVOKE UPDATE, DELETE, TRUNCATE ON idempotency_keys FROM vuumbora_api;
        GRANT EXECUTE ON FUNCTION purge_idempotency_keys(INTEGER) TO vuumbora_api;

        -- Fila de trabalhos: claim/completar/falhar é UPDATE; nunca DELETE pela API.
        REVOKE DELETE, TRUNCATE ON jobs FROM vuumbora_api;

        -- Corrida e oferta: a API muda estado (status), nunca apaga a linha (trilha fiscal/auditoria).
        REVOKE DELETE, TRUNCATE ON trips, trip_offers FROM vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0027] sem permissão para ajustar grants; só os gatilhos protegem o núcleo da corrida.';
    END;
END;
$$;

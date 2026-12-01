-- Presença e elegibilidade do motorista (fatia C2 de docs/plano-m5.md §10, linha 2). Continua o mesmo
-- raciocínio da 0027: o que pode ficar impossível no banco fica impossível no banco, não "o código lembra
-- de checar". Esta migração fecha duas lacunas que o próprio plano (introdução) apontava como inexistentes
-- no código: "estado online não persistido" (N12) e "elegibilidade por categoria".
--
-- ---------- O que nasce aqui (§10 da linha 2) ----------
--
--   driver_online_state       estado online REGISTRADO (hoje só existe a REGRA, em memória nenhuma —
--                              driver-onboarding-service.ts::setAvailability). Re-valida
--                              driver_availability_blockers() (0025) antes de aceitar online=true — mesma
--                              defesa em profundidade da 0025, agora contra um estado que persiste.
--                              consecutive_missed_offers é o contador do N20 (2 ofertas perdidas seguidas
--                              tira o motorista do ar); quem incrementa é o despacho (C5, fora do banco).
--   driver_presence            posição "AGORA" do motorista (§5). UNLOGGED de propósito: ver nota abaixo.
--   trip_location_points       trilha DURÁVEL e amostrada da corrida (§5, §11). Retenção 90 dias
--                              (purge_trip_location_points). Gatilho recusa `at` fora da janela aceita
--                              (30s no futuro, 10min no passado) — defende contra relógio de cliente
--                              adulterado ou GPS retransmitindo ponto velho como se fosse novo.
--   driver_category_eligibility candidatura/opt-in por categoria MODIFIER (§3.4). O ideal já estava escrito
--                              em docs/plano-sistema-dados.md: "FK condicionada por outra coluna" não existe
--                              nativo no Postgres — o gatilho é quem recusa `category_slug` de categoria
--                              base_tier aqui (motorista_mulher/pet/entrega são modifier; a elegibilidade de
--                              base_tier é automática, deriva de vehicles.category_slug, não desta tabela).
--   driver_preferences          as duas chaves do motorista (§9: acceptsPets D-09 nasce FALSE, acceptsFavorite
--                              §3.3 nasce TRUE — mesmos padrões do mock, packages/api-client/src/driver/types.ts).
--
-- ---------- Integridade por desenho (não por confiança na API) ----------
--   - "ponto dentro de faixas válidas" (§10): CHECK de lat/lng/heading/accuracy em driver_presence e
--     trip_location_points — as duas tabelas que recebem coordenada bruta do aparelho.
--   - "elegibilidade só para motorista approved" (§10): o gatilho de driver_category_eligibility recusa
--     INSERT se drivers.status <> 'approved' no momento da candidatura/opt-in.
--   - driver_online_state nunca aceita online=TRUE com qualquer blocker vivo (suspenso, documento vencido,
--     não aprovado) — mesma função STABLE da 0025, chamada de dentro do gatilho.
--   - Saída do motorista (suspenso ou excluído) força offline, apaga a posição "agora" e some com o
--     atributo sensível de elegibilidade — tudo num gatilho em `drivers` (seção 6), não espalhado pela API.
--
-- ---------- Zero downtime ----------
-- Só tabelas NOVAS. Nenhuma coluna, índice nem gatilho entra em tabela existente além do novo gatilho
-- AFTER UPDATE OF status ON drivers (seção 6) — gatilho ADICIONAL, não substitui os da 0024/0025; não
-- reescreve a tabela (CREATE TRIGGER não bloqueia leitura/escrita concorrente de drivers).
--
-- ---------- Privilégio mínimo (camada 2) ----------
--   driver_online_state     sem DELETE/TRUNCATE — a linha nasce e muda (online/offline); quem a zera de
--                           vez quando o motorista sai é o gatilho da seção 6 (SECURITY DEFINER).
--   driver_presence         sem DELETE/TRUNCATE — a API só faz UPSERT (upload de posição, §5); apagar é
--                           o mesmo gatilho da seção 6 quando o motorista sai.
--   trip_location_points    só INSERT — append-only (trilha); UPDATE/DELETE/TRUNCATE são só do gatilho de
--                           purga (SECURITY DEFINER) e do operador. Mesmo padrão de trip_pickup_codes/0027:
--                           SEM gatilho de bloqueio de UPDATE/DELETE (só REVOKE) — um gatilho bloquearia a
--                           própria purga interna, que PRECISA de DELETE.
--   driver_category_eligibility / driver_preferences  sem DELETE/TRUNCATE — nascem e mudam de estado,
--                           nunca são apagadas pela API.
--
-- Matriz em test/runtime-role.test.ts (WRITES) — toda tabela nova entra lá.
--
-- Reversão: docs/sql/rollback/0028_down.sql

-- ======================================================================
-- 1) driver_online_state — estado online REGISTRADO (N12)
-- ======================================================================

CREATE TABLE IF NOT EXISTS driver_online_state (
    driver_id                 UUID        PRIMARY KEY REFERENCES drivers (account_id),
    online                    BOOLEAN     NOT NULL DEFAULT FALSE,
    -- N20: 2 ofertas perdidas seguidas tiram o motorista do ar sozinho. Quem incrementa/zera é o despacho
    -- (C5); o banco só garante a faixa e zera ao voltar a ficar online (ver gatilho abaixo).
    consecutive_missed_offers SMALLINT    NOT NULL DEFAULT 0,
    -- Por que ficou offline da ÚLTIMA vez que o sistema (não o próprio motorista) desligou — mesmo
    -- vocabulário de DriverAvailabilityEvent.reason (packages/api-client/src/driver/types.ts).
    offline_reason            TEXT        NULL,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT driver_online_state_offline_reason_valid CHECK (
        offline_reason IS NULL OR offline_reason IN ('missed_offers', 'document_expired', 'suspended')),
    -- O motivo só faz sentido enquanto offline; voltar a ficar online limpa o motivo (gatilho). CUIDADO:
    -- é "online implica motivo NULO" (NOT online OR ... NULL), não o contrário — online=FALSE pode ter
    -- motivo ou não; online=TRUE nunca pode ter motivo.
    CONSTRAINT driver_online_state_reason_only_offline CHECK (NOT online OR offline_reason IS NULL),
    CONSTRAINT driver_online_state_missed_offers_range CHECK (consecutive_missed_offers BETWEEN 0 AND 50)
);

COMMENT ON TABLE driver_online_state IS
    'Estado online PERSISTIDO (N12). online=TRUE só passa pelo gatilho se driver_availability_blockers() vier vazio (0025).';

CREATE OR REPLACE FUNCTION driver_online_state_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_blocker TEXT;
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
    END IF;

    IF NEW.online THEN
        -- Mesma função da 0025 (driver_availability_blockers): suspenso, não aprovado, documento vencido etc.
        -- Reforço de defesa em profundidade — a API já confere isto ANTES de escrever (setAvailability); se
        -- um bug chegar aqui mesmo assim, o banco recusa.
        SELECT b.blocker INTO v_blocker FROM driver_availability_blockers(NEW.driver_id) b LIMIT 1;
        IF v_blocker IS NOT NULL THEN
            RAISE EXCEPTION 'driver_online_state: motorista não pode ficar online (%)', v_blocker
                USING ERRCODE = '23514', TABLE = 'driver_online_state', CONSTRAINT = 'driver_online_state_available';
        END IF;
        -- Voltar a ficar online (de propósito ou depois de forçado offline) é um recomeço: zera o motivo e
        -- o contador do N20. Mesmo espírito do "sair da suspensão exige autor" da 0025 — aqui não precisa de
        -- autor porque é o PRÓPRIO motorista decidindo, não uma decisão administrativa.
        NEW.offline_reason := NULL;
        NEW.consecutive_missed_offers := 0;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS driver_online_state_guard ON driver_online_state;
CREATE TRIGGER driver_online_state_guard BEFORE INSERT OR UPDATE ON driver_online_state
    FOR EACH ROW EXECUTE FUNCTION driver_online_state_guard();
DROP TRIGGER IF EXISTS driver_online_state_set_updated_at ON driver_online_state;
CREATE TRIGGER driver_online_state_set_updated_at BEFORE UPDATE ON driver_online_state
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ======================================================================
-- 2) driver_presence — posição "AGORA" (§5), UNLOGGED de propósito
-- ======================================================================
-- UNLOGGED: sem WAL, não sobrevive a um crash — e não PRECISA sobreviver (plano-sistema-dados.md, decisão
-- de trade-off já tomada: "perder não importa", o próximo ping do motorista (até 10s online, até 5s em
-- corrida) repõe a linha). Ganha-se escrita mais barata numa tabela reescrita a cada poucos segundos por
-- motorista online — e é exatamente por isso que ela NÃO leva índice além da PK: volume é "centenas de
-- linhas" (§3.2, não milhares), a caixa+haversine do despacho varre tudo sem dor, e todo índice extra
-- aqui só encareceria a reescrita constante sem ganho medido.
CREATE UNLOGGED TABLE IF NOT EXISTS driver_presence (
    driver_id   UUID             PRIMARY KEY REFERENCES drivers (account_id),
    lat         DOUBLE PRECISION NOT NULL,
    lng         DOUBLE PRECISION NOT NULL,
    heading     DOUBLE PRECISION NULL,
    accuracy_m  DOUBLE PRECISION NULL,
    -- expo-location: leitura simulada (emulador/mock de localização) — sinal de antifraude, não bloqueio.
    mocked      BOOLEAN          NOT NULL DEFAULT FALSE,
    -- Instante do GPS no aparelho (pode chegar atrasado); received_at é quando o SERVIDOR recebeu.
    fix_at      TIMESTAMPTZ      NOT NULL,
    received_at TIMESTAMPTZ      NOT NULL DEFAULT now(),
    CONSTRAINT driver_presence_point_range CHECK (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180),
    CONSTRAINT driver_presence_heading_range CHECK (heading IS NULL OR heading BETWEEN 0 AND 360),
    CONSTRAINT driver_presence_accuracy_range CHECK (accuracy_m IS NULL OR accuracy_m BETWEEN 0 AND 100000)
);

COMMENT ON TABLE driver_presence IS
    '"Agora" do motorista (§5). UNLOGGED: perder num crash não importa, o próximo ping (<=10s) repõe. A trilha durável é trip_location_points.';

-- ======================================================================
-- 3) trip_location_points — trilha DURÁVEL e amostrada (§5, §11)
-- ======================================================================

CREATE TABLE IF NOT EXISTS trip_location_points (
    id          UUID             PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id     UUID             NOT NULL REFERENCES trips (id),
    driver_id   UUID             NOT NULL REFERENCES drivers (account_id),
    lat         DOUBLE PRECISION NOT NULL,
    lng         DOUBLE PRECISION NOT NULL,
    heading     DOUBLE PRECISION NULL,
    accuracy_m  DOUBLE PRECISION NULL,
    mocked      BOOLEAN          NOT NULL DEFAULT FALSE,
    -- Instante do GPS (§5); created_at é a chegada ao servidor. Dedup por (driver_id, at): reenvio depois
    -- de queda de rede (fila local do app) nunca duplica o mesmo ponto.
    at          TIMESTAMPTZ      NOT NULL,
    created_at  TIMESTAMPTZ      NOT NULL DEFAULT now(),
    CONSTRAINT trip_location_points_driver_at_key UNIQUE (driver_id, at),
    CONSTRAINT trip_location_points_point_range CHECK (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180),
    CONSTRAINT trip_location_points_heading_range CHECK (heading IS NULL OR heading BETWEEN 0 AND 360),
    CONSTRAINT trip_location_points_accuracy_range CHECK (accuracy_m IS NULL OR accuracy_m BETWEEN 0 AND 100000)
);

COMMENT ON TABLE trip_location_points IS
    'Trilha amostrada da corrida (§5, critério de posição do §11). Retenção 90 dias (purge_trip_location_points).';

-- Trilha de UMA corrida em ordem (gráfico/critério do §11: maior intervalo entre "at" consecutivos).
CREATE INDEX IF NOT EXISTS trip_location_points_trip_idx ON trip_location_points (trip_id, at);
-- Varredura do purge_trip_location_points (ORDER BY at, mesmo padrão de idempotency_keys_created_at_idx/0027).
CREATE INDEX IF NOT EXISTS trip_location_points_at_idx ON trip_location_points (at);

-- Defende contra relógio de cliente adulterado ou ponto velho retransmitido como novo (§5: "recusa ponto
-- com at mais de 30s no futuro ou mais de 10min no passado"). clock_timestamp() (não now()): precisa do
-- relógio real do banco no INSTANTE do INSERT, não o início da transação.
CREATE OR REPLACE FUNCTION trip_location_points_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.at > clock_timestamp() + interval '30 seconds' OR NEW.at < clock_timestamp() - interval '10 minutes' THEN
        RAISE EXCEPTION 'trip_location_points: "at" fora da janela aceita (até 30s no futuro, até 10min no passado)'
            USING ERRCODE = '22007', TABLE = 'trip_location_points', CONSTRAINT = 'trip_location_points_at_window';
    END IF;
    NEW.created_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trip_location_points_guard ON trip_location_points;
CREATE TRIGGER trip_location_points_guard BEFORE INSERT ON trip_location_points
    FOR EACH ROW EXECUTE FUNCTION trip_location_points_guard();

-- Retenção de 90 dias, mesmo padrão em lotes de purge_idempotency_keys/purge_fare_quotes (0026/0027).
CREATE OR REPLACE FUNCTION purge_trip_location_points(p_batch_size INTEGER DEFAULT 5000) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 50000 THEN
        RAISE EXCEPTION 'purge_trip_location_points: lote entre 1 e 50000'
            USING ERRCODE = '22023';
    END IF;
    DELETE FROM trip_location_points p
     WHERE p.id IN (
               SELECT x.id FROM trip_location_points x
                WHERE x.at < now() - interval '90 days'
                ORDER BY x.at
                LIMIT p_batch_size);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION purge_trip_location_points(INTEGER) FROM PUBLIC;

-- ======================================================================
-- 4) driver_category_eligibility — candidatura/opt-in por categoria MODIFIER (§3.4)
-- ======================================================================

CREATE TABLE IF NOT EXISTS driver_category_eligibility (
    driver_id     UUID        NOT NULL REFERENCES drivers (account_id),
    category_slug TEXT        NOT NULL REFERENCES ride_categories (slug),
    status        TEXT        NOT NULL DEFAULT 'pending',
    requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_by   UUID        NULL REFERENCES admin_users (id),
    reviewed_at   TIMESTAMPTZ NULL,
    -- Ponto de minimização por desenho (docs/plano-sistema-dados.md): é AQUI, e só aqui, que mora o
    -- autodeclarado de gênero de quem candidata a motorista_mulher — nunca em `drivers`, que vale para
    -- todo motorista, candidato ou não a esta categoria específica.
    attributes    JSONB       NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (driver_id, category_slug),
    CONSTRAINT driver_category_eligibility_status_valid CHECK (status IN ('pending', 'approved', 'rejected', 'active')),
    CONSTRAINT driver_category_eligibility_reviewed_together CHECK ((reviewed_at IS NULL) = (reviewed_by IS NULL)),
    CONSTRAINT driver_category_eligibility_review_required CHECK (status NOT IN ('approved', 'rejected') OR reviewed_at IS NOT NULL)
);

COMMENT ON TABLE driver_category_eligibility IS
    'Elegibilidade por categoria MODIFIER (§3.4): motorista_mulher (requires_approval), pet/entrega (opt_in). attributes é minimização de dado sensível.';

-- Fila de aprovação de motorista_mulher e lista de ativos em pet/entrega (é o que o despacho consulta).
CREATE INDEX IF NOT EXISTS driver_category_eligibility_category_status_idx ON driver_category_eligibility (category_slug, status);

CREATE OR REPLACE FUNCTION driver_category_eligibility_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND (NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.category_slug IS DISTINCT FROM OLD.category_slug) THEN
        RAISE EXCEPTION 'driver_category_eligibility: motorista e categoria são a identidade da linha, imutáveis'
            USING ERRCODE = '42501', TABLE = 'driver_category_eligibility', CONSTRAINT = 'driver_category_eligibility_identity_immutable';
    END IF;

    -- "FK condicionada por outra coluna" (docs/plano-sistema-dados.md): só categoria MODIFIER entra aqui.
    -- base_tier (vuumbora/conforto) é elegibilidade automática via vehicles.category_slug, fora desta tabela.
    IF NOT EXISTS (SELECT 1 FROM ride_categories rc WHERE rc.slug = NEW.category_slug AND rc.kind = 'modifier') THEN
        RAISE EXCEPTION 'driver_category_eligibility: categoria "%" não é modifier', NEW.category_slug
            USING ERRCODE = '23514', TABLE = 'driver_category_eligibility', CONSTRAINT = 'driver_category_eligibility_requires_modifier';
    END IF;

    IF TG_OP = 'INSERT' THEN
        -- §10: "elegibilidade só para motorista approved".
        IF NOT EXISTS (SELECT 1 FROM drivers d WHERE d.account_id = NEW.driver_id AND d.status = 'approved') THEN
            RAISE EXCEPTION 'driver_category_eligibility: só motorista approved pode se candidatar/optar por categoria'
                USING ERRCODE = '23514', TABLE = 'driver_category_eligibility', CONSTRAINT = 'driver_category_eligibility_requires_approved_driver';
        END IF;
        NEW.created_at := now();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS driver_category_eligibility_guard ON driver_category_eligibility;
CREATE TRIGGER driver_category_eligibility_guard BEFORE INSERT OR UPDATE ON driver_category_eligibility
    FOR EACH ROW EXECUTE FUNCTION driver_category_eligibility_guard();

-- ======================================================================
-- 5) driver_preferences (§9)
-- ======================================================================

CREATE TABLE IF NOT EXISTS driver_preferences (
    driver_id        UUID        PRIMARY KEY REFERENCES drivers (account_id),
    -- D-09: categoria Pet nasce desligada — o opt-in do motorista nasce FALSE (mesmo padrão do mock).
    accepts_pets     BOOLEAN     NOT NULL DEFAULT FALSE,
    -- §3.3: aceitar a janela exclusiva do favorito é o padrão seguro (nasce TRUE; o motorista desliga se quiser).
    accepts_favorite BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE driver_preferences IS
    'GET/PUT /v1/driver/preferences (§9). accepts_pets nasce FALSE (D-09); accepts_favorite nasce TRUE (§3.3).';

DROP TRIGGER IF EXISTS driver_preferences_set_updated_at ON driver_preferences;
CREATE TRIGGER driver_preferences_set_updated_at BEFORE UPDATE ON driver_preferences
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ======================================================================
-- 6) Saída do motorista (suspenso ou excluído) força offline (defesa em profundidade sobre as tabelas acima)
-- ======================================================================
-- SECURITY DEFINER: a API não precisa (e não deve) ter DELETE em driver_presence/UPDATE irrestrito em
-- driver_category_eligibility para este gatilho funcionar — mesmo padrão de fare_quotes_purge_deleted_account
-- (0026) e trips_purge_pickup_code (0027). Dispara em QUALQUER caminho até 'suspended'/'deleted', inclusive
-- delete_account() (0022/0025), que também grava drivers.status='deleted' na mesma transação.
CREATE OR REPLACE FUNCTION drivers_offline_on_exit() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    UPDATE driver_online_state
       SET online = FALSE,
           offline_reason = CASE WHEN NEW.status = 'suspended' THEN 'suspended' ELSE NULL END,
           consecutive_missed_offers = 0
     WHERE driver_id = NEW.account_id;

    -- Posição "agora" de quem saiu não serve mais o despacho nem deveria continuar disponível.
    DELETE FROM driver_presence WHERE driver_id = NEW.account_id;

    -- Exclusão é definitiva (suspensão é reversível, reinstated_at da 0025): só aqui o atributo sensível some.
    IF NEW.status = 'deleted' THEN
        UPDATE driver_category_eligibility SET attributes = NULL
         WHERE driver_id = NEW.account_id AND attributes IS NOT NULL;
    END IF;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION drivers_offline_on_exit() FROM PUBLIC;

DROP TRIGGER IF EXISTS drivers_offline_on_exit ON drivers;
CREATE TRIGGER drivers_offline_on_exit AFTER UPDATE OF status ON drivers
    FOR EACH ROW WHEN (NEW.status IN ('suspended', 'deleted') AND NEW.status IS DISTINCT FROM OLD.status)
    EXECUTE FUNCTION drivers_offline_on_exit();

-- ======================================================================
-- 7) Privilégios do papel de runtime (camada 2)
-- ======================================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0028] o papel vuumbora_api não existe; só os gatilhos protegem presença e elegibilidade.';
        RETURN;
    END IF;

    BEGIN
        -- Nasce e muda (online/offline); quem a zera de vez na saída é o gatilho SECURITY DEFINER acima.
        REVOKE DELETE, TRUNCATE ON driver_online_state FROM vuumbora_api;
        -- UPSERT a cada poucos segundos; apagar é só o gatilho de saída.
        REVOKE DELETE, TRUNCATE ON driver_presence FROM vuumbora_api;
        -- Append-only: a purga por idade é SECURITY DEFINER, não a API em runtime.
        REVOKE UPDATE, DELETE, TRUNCATE ON trip_location_points FROM vuumbora_api;
        GRANT EXECUTE ON FUNCTION purge_trip_location_points(INTEGER) TO vuumbora_api;
        -- Candidatura/opt-in muda de estado, nunca é apagada pela API.
        REVOKE DELETE, TRUNCATE ON driver_category_eligibility FROM vuumbora_api;
        REVOKE DELETE, TRUNCATE ON driver_preferences FROM vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0028] sem permissão para ajustar grants; só os gatilhos protegem presença e elegibilidade.';
    END;
END;
$$;

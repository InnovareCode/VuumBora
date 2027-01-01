-- Conversa entre passageiro e motorista durante a corrida (A9, docs/paridade-uber-99.md). Só existe enquanto há motorista
-- na corrida: quando ela termina, ou o motorista a devolve, o próprio banco apaga as mensagens. Assim não há retenção a
-- cuidar, e o motorista seguinte nunca lê o que foi dito ao anterior.
-- Reversão: docs/sql/rollback/0067_down.sql
CREATE TABLE IF NOT EXISTS trip_messages (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Ordem da conversa: duas mensagens no mesmo instante não trocam de lugar.
    seq         BIGINT      GENERATED ALWAYS AS IDENTITY,
    trip_id     UUID        NOT NULL REFERENCES trips (id),
    sender_role TEXT        NOT NULL,
    sender_id   UUID        NOT NULL REFERENCES accounts (id),
    -- Gerado pelo app: repetir o envio depois de uma queda de rede devolve a mesma mensagem, não cria outra.
    client_id   UUID        NOT NULL,
    body        TEXT        NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    read_at     TIMESTAMPTZ NULL,
    CONSTRAINT trip_messages_role_valid CHECK (sender_role IN ('passenger', 'driver')),
    CONSTRAINT trip_messages_body_length CHECK (char_length(body) BETWEEN 1 AND 500),
    CONSTRAINT trip_messages_client_key UNIQUE (trip_id, sender_id, client_id)
);
CREATE INDEX IF NOT EXISTS trip_messages_trip_idx ON trip_messages (trip_id, seq);

CREATE OR REPLACE FUNCTION trip_messages_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_trip trips%ROWTYPE;
BEGIN
    -- FOR SHARE: a corrida não termina no meio do envio. Quem a encerra espera, e aí apaga esta mensagem também.
    SELECT * INTO v_trip FROM trips WHERE id = NEW.trip_id FOR SHARE;
    IF v_trip.status IS NULL OR v_trip.status NOT IN ('driver_assigned', 'driver_en_route', 'driver_arrived', 'in_progress') THEN
        RAISE EXCEPTION 'trip_messages: a conversa só existe com motorista na corrida'
            USING ERRCODE = '23514', TABLE = 'trip_messages', CONSTRAINT = 'trip_messages_trip_open';
    END IF;
    IF NEW.sender_id IS DISTINCT FROM (CASE NEW.sender_role WHEN 'passenger' THEN v_trip.passenger_id ELSE v_trip.driver_id END) THEN
        RAISE EXCEPTION 'trip_messages: só o passageiro e o motorista desta corrida conversam'
            USING ERRCODE = '23514', TABLE = 'trip_messages', CONSTRAINT = 'trip_messages_sender_mismatch';
    END IF;
    NEW.created_at := now();
    NEW.read_at := NULL;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trip_messages_guard ON trip_messages;
CREATE TRIGGER trip_messages_guard BEFORE INSERT ON trip_messages
    FOR EACH ROW EXECUTE FUNCTION trip_messages_guard();

-- SECURITY DEFINER: o papel da API não pode apagar mensagens; só o fim da conversa apaga.
CREATE OR REPLACE FUNCTION trips_close_conversation() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    DELETE FROM trip_messages WHERE trip_id = NEW.id;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION trips_close_conversation() FROM PUBLIC;

DROP TRIGGER IF EXISTS trips_close_conversation ON trips;
CREATE TRIGGER trips_close_conversation AFTER UPDATE OF status, driver_id ON trips
    FOR EACH ROW
    WHEN (OLD.driver_id IS DISTINCT FROM NEW.driver_id
          OR (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('completed', 'cancelled', 'failed')))
    EXECUTE FUNCTION trips_close_conversation();

-- O aviso leva só a corrida, nunca o texto; quem recebe relê a conversa (mesmo padrão da 0032 e da 0066).
CREATE OR REPLACE FUNCTION trip_messages_notify() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('trip_message', NEW.trip_id::text);
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trip_messages_notify ON trip_messages;
CREATE TRIGGER trip_messages_notify AFTER INSERT OR UPDATE OF read_at ON trip_messages
    FOR EACH ROW EXECUTE FUNCTION trip_messages_notify();

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        BEGIN
            REVOKE ALL ON trip_messages FROM vuumbora_api;
            GRANT SELECT, INSERT, UPDATE (read_at) ON trip_messages TO vuumbora_api;
        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE '[0067] sem permissão para ajustar grants; rode com a credencial dona.';
        END;
    END IF;
END;
$$;

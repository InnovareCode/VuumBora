-- Lugares salvos do passageiro (casa, trabalho e favoritos) e comentário na avaliação.
-- Reversão: docs/sql/rollback/0068_down.sql
CREATE TABLE IF NOT EXISTS passenger_saved_places (
    passenger_id UUID             NOT NULL REFERENCES accounts (id),
    -- Gerado pelo app: repetir o envio depois de uma queda de rede não cria outro lugar.
    id           UUID             NOT NULL,
    kind         TEXT             NOT NULL,
    name         TEXT             NOT NULL,
    address      TEXT             NOT NULL,
    neighborhood TEXT             NULL,
    lat          DOUBLE PRECISION NOT NULL,
    lng          DOUBLE PRECISION NOT NULL,
    created_at   TIMESTAMPTZ      NOT NULL DEFAULT now(),
    PRIMARY KEY (passenger_id, id),
    CONSTRAINT passenger_saved_places_kind_valid CHECK (kind IN ('home', 'work', 'favorite')),
    CONSTRAINT passenger_saved_places_name_len CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
    CONSTRAINT passenger_saved_places_address_len CHECK (char_length(btrim(address)) BETWEEN 2 AND 300),
    CONSTRAINT passenger_saved_places_neighborhood_len CHECK (neighborhood IS NULL OR char_length(btrim(neighborhood)) BETWEEN 1 AND 120),
    CONSTRAINT passenger_saved_places_point_range CHECK (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180)
);
-- Uma casa e um trabalho por pessoa; favoritos, quantos couberem no teto do serviço.
CREATE UNIQUE INDEX IF NOT EXISTS passenger_saved_places_single_kind ON passenger_saved_places (passenger_id, kind) WHERE kind <> 'favorite';

-- Comentário é texto livre de uma pessoa: sai junto com a conta dela. A nota fica (é do motorista). Para isso a avaliação
-- deixa de ser imutável em um único ponto: o comentário pode ser apagado, nunca reescrito.
CREATE OR REPLACE FUNCTION trip_ratings_only_erase_comment() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.comment IS NULL
       AND (to_jsonb(NEW) - 'comment') = (to_jsonb(OLD) - 'comment') THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'trip_ratings: é append-only (% não é permitido)', TG_OP
        USING ERRCODE = '42501';
END;
$$;
DROP TRIGGER IF EXISTS trip_ratings_no_update_delete ON trip_ratings;
CREATE TRIGGER trip_ratings_no_update_delete BEFORE UPDATE OR DELETE ON trip_ratings
    FOR EACH ROW EXECUTE FUNCTION trip_ratings_only_erase_comment();

-- SECURITY DEFINER: o papel da API não pode alterar avaliação nenhuma; só a saída da conta apaga o texto.
CREATE OR REPLACE FUNCTION accounts_purge_saved_places_and_comments() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    DELETE FROM passenger_saved_places WHERE passenger_id = NEW.id;
    UPDATE trip_ratings SET comment = NULL WHERE rater_id = NEW.id AND comment IS NOT NULL;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION accounts_purge_saved_places_and_comments() FROM PUBLIC;

DROP TRIGGER IF EXISTS accounts_purge_saved_places_and_comments ON accounts;
CREATE TRIGGER accounts_purge_saved_places_and_comments AFTER UPDATE OF status ON accounts
    FOR EACH ROW WHEN (NEW.status = 'deleted' AND OLD.status IS DISTINCT FROM 'deleted')
    EXECUTE FUNCTION accounts_purge_saved_places_and_comments();

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        BEGIN
            REVOKE ALL ON passenger_saved_places FROM vuumbora_api;
            GRANT SELECT, INSERT, UPDATE, DELETE ON passenger_saved_places TO vuumbora_api;
        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE '[0068] sem permissão para ajustar grants; rode com a credencial dona.';
        END;
    END IF;
END;
$$;

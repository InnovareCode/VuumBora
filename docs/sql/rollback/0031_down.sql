-- Reverte 0031. Rodar com a credencial DONA do banco.
--
-- NÃO desfaz anonimização já feita (não existe "desanonimizar": o dado já saiu da linha tocada — mesma
-- honestidade da 0022/0030 sobre o que é reversível de verdade). Só desfaz SCHEMA.
--
-- ATENÇÃO: se alguma linha de `trips` já foi anonimizada (origin_lat/origin_lng/destination_lat/destination_lng
-- NULL), o `ALTER COLUMN ... SET NOT NULL` abaixo FALHA de propósito (23502) — não dá para fingir que a
-- coluna nunca teve NULL. Nesse caso não há como voltar ao schema anterior sem perder a marca de quem já foi
-- anonimizado; pare e decida caso a caso (não force um valor fabricado só para a migração descer).
BEGIN;

CREATE OR REPLACE FUNCTION trips_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
        NEW.requested_at := now();
        NEW.status := 'requested';
        NEW.state_seq := 1;
        RETURN NEW;
    END IF;

    IF NEW.passenger_id IS DISTINCT FROM OLD.passenger_id
       OR NEW.category_slug IS DISTINCT FROM OLD.category_slug
       OR NEW.fare_quote_id IS DISTINCT FROM OLD.fare_quote_id
       OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'trips: categoria, passageiro, cotação e pedido são imutáveis (N15: pedido novo é cotação nova)'
            USING ERRCODE = '42501', TABLE = 'trips', CONSTRAINT = 'trips_category_immutable';
    END IF;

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

DROP FUNCTION IF EXISTS anonymize_old_trip_addresses(INTEGER);

ALTER TABLE trips DROP COLUMN IF EXISTS address_anonymized_at;
ALTER TABLE trips ALTER COLUMN origin_lat SET NOT NULL;
ALTER TABLE trips ALTER COLUMN origin_lng SET NOT NULL;
ALTER TABLE trips ALTER COLUMN destination_lat SET NOT NULL;
ALTER TABLE trips ALTER COLUMN destination_lng SET NOT NULL;

DROP TABLE IF EXISTS privacy_retention_settings;

DELETE FROM schema_migrations WHERE id = '0031_anonymize_trip_addresses.sql';

COMMIT;

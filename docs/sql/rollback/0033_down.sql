-- Reverte 0033. Rodar com a credencial DONA do banco.
--
-- Devolve `driver_online_state_guard()` à forma da 0028 (sem a checagem de TRANSIÇÃO). ATENÇÃO: isso
-- reabre o bug corrigido pela 0033 — qualquer UPDATE em `driver_online_state` enquanto o motorista já
-- está online volta a zerar `consecutive_missed_offers`/`offline_reason` sozinho, e N20 ("duas ofertas
-- perdidas seguidas tiram o motorista do ar") deixa de funcionar. Só descer isto de propósito.
BEGIN;

CREATE OR REPLACE FUNCTION driver_online_state_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_blocker TEXT;
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
    END IF;

    IF NEW.online THEN
        SELECT b.blocker INTO v_blocker FROM driver_availability_blockers(NEW.driver_id) b LIMIT 1;
        IF v_blocker IS NOT NULL THEN
            RAISE EXCEPTION 'driver_online_state: motorista não pode ficar online (%)', v_blocker
                USING ERRCODE = '23514', TABLE = 'driver_online_state', CONSTRAINT = 'driver_online_state_available';
        END IF;
        NEW.offline_reason := NULL;
        NEW.consecutive_missed_offers := 0;
    END IF;
    RETURN NEW;
END;
$$;

DELETE FROM schema_migrations WHERE id = '0033_fix_driver_online_state_missed_offers_reset.sql';

COMMIT;

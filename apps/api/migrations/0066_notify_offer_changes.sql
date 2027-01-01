-- O app do motorista só descobria o fim da oferta perguntando: depois do aceite de um, os outros seguiam tocando por
-- 3 a 5 s (visto pelo dono em 01/01/2027). Mesmo padrão da 0032: o aviso leva só o id e a API relê a oferta.
CREATE OR REPLACE FUNCTION trip_offers_notify_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('driver_offer', NEW.id::text);
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trip_offers_notify_change ON trip_offers;
CREATE TRIGGER trip_offers_notify_change AFTER INSERT OR UPDATE OF status ON trip_offers
    FOR EACH ROW EXECUTE FUNCTION trip_offers_notify_change();

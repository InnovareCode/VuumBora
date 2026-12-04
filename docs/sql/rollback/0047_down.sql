-- Reverte 0047. Rodar com a credencial DONA do banco.
--
-- ATENÇÃO: só reverter DEPOIS de desfazer/retirar qualquer linha com status='revoked' (ex.:
-- `UPDATE driver_category_eligibility SET status = 'rejected' WHERE status = 'revoked'`) — o CHECK
-- antigo não aceita 'revoked' e o ALTER abaixo falha (23514) se alguma linha ainda usar esse valor.
BEGIN;

ALTER TABLE driver_category_eligibility
    DROP CONSTRAINT IF EXISTS driver_category_eligibility_status_valid;
ALTER TABLE driver_category_eligibility
    ADD CONSTRAINT driver_category_eligibility_status_valid CHECK (status IN ('pending', 'approved', 'rejected', 'active'));

ALTER TABLE driver_category_eligibility
    DROP COLUMN IF EXISTS decision_idempotency_key;

COMMENT ON TABLE driver_category_eligibility IS
    'Elegibilidade por categoria MODIFIER (§3.4): motorista_mulher (requires_approval), pet/entrega (opt_in). attributes é minimização de dado sensível.';

CREATE OR REPLACE FUNCTION driver_category_eligibility_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND (NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.category_slug IS DISTINCT FROM OLD.category_slug) THEN
        RAISE EXCEPTION 'driver_category_eligibility: motorista e categoria são a identidade da linha, imutáveis'
            USING ERRCODE = '42501', TABLE = 'driver_category_eligibility', CONSTRAINT = 'driver_category_eligibility_identity_immutable';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM ride_categories rc WHERE rc.slug = NEW.category_slug AND rc.kind = 'modifier') THEN
        RAISE EXCEPTION 'driver_category_eligibility: categoria "%" não é modifier', NEW.category_slug
            USING ERRCODE = '23514', TABLE = 'driver_category_eligibility', CONSTRAINT = 'driver_category_eligibility_requires_modifier';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NOT EXISTS (SELECT 1 FROM drivers d WHERE d.account_id = NEW.driver_id AND d.status = 'approved') THEN
            RAISE EXCEPTION 'driver_category_eligibility: só motorista approved pode se candidatar/optar por categoria'
                USING ERRCODE = '23514', TABLE = 'driver_category_eligibility', CONSTRAINT = 'driver_category_eligibility_requires_approved_driver';
        END IF;
        NEW.created_at := now();
    END IF;
    RETURN NEW;
END;
$$;

DELETE FROM schema_migrations WHERE id = '0047_driver_category_eligibility_admin_grant.sql';

COMMIT;

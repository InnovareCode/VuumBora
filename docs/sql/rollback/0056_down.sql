-- Reverte 0056. Rodar com a credencial DONA do banco.
BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        REVOKE DELETE ON driver_applications FROM vuumbora_api;
        REVOKE DELETE ON waitlist_signups FROM vuumbora_api;
    END IF;
END;
$$;

DELETE FROM schema_migrations WHERE id = '0056_privacy_deletion_grant.sql';

COMMIT;

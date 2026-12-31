-- Reverte 0062. Rodar com a credencial DONA do banco.
BEGIN;

-- delete_account() volta para a forma EXATA da 0059 (a última a fazer CREATE OR REPLACE desta função
-- antes desta migração — 0060/0061 não tocam nela).
CREATE OR REPLACE FUNCTION delete_account(
    p_account_id           UUID,
    p_scrub_password_hash  TEXT
) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE
    v_status TEXT;
BEGIN
    SELECT a.status INTO v_status FROM accounts a WHERE a.id = p_account_id FOR UPDATE;

    IF v_status IS NULL THEN
        RETURN 'not_found';
    END IF;
    IF v_status = 'deleted' THEN
        RETURN 'already_deleted';
    END IF;

    IF EXISTS (
        SELECT 1 FROM trips t
         WHERE (t.passenger_id = p_account_id OR t.driver_id = p_account_id)
           AND t.status NOT IN ('completed', 'cancelled', 'failed')
    ) THEN
        RETURN 'active_trip';
    END IF;

    UPDATE accounts AS a
       SET email        = 'excluida-' || p_account_id || '@excluida.vuumbora.invalid',
           full_name    = 'Conta excluída',
           phone        = NULL,
           birth_date   = NULL,
           status       = 'deleted',
           deleted_at   = now(),
           block_reason = NULL
     WHERE a.id = p_account_id;

    UPDATE account_credentials AS c
       SET password_hash = p_scrub_password_hash
     WHERE c.account_id = p_account_id;

    PERFORM delete_account_google_data(p_account_id);

    UPDATE devices AS d
       SET device_label = NULL,
           revoked_at   = COALESCE(d.revoked_at, now())
     WHERE d.account_id = p_account_id;

    UPDATE refresh_token_families AS f
       SET revoked_at = now(), revoke_reason = 'account_deleted'
     WHERE f.account_id = p_account_id AND f.revoked_at IS NULL;

    UPDATE account_email_codes AS c
       SET closed_at = now(), close_reason = 'account_deleted'
     WHERE c.account_id = p_account_id AND c.closed_at IS NULL;

    UPDATE driver_documents AS doc
       SET status = 'withdrawn', review_note = NULL
     WHERE doc.driver_id = p_account_id AND (doc.status <> 'withdrawn' OR doc.review_note IS NOT NULL);

    UPDATE vehicles AS v
       SET status = 'inactive'
     WHERE v.driver_id = p_account_id AND v.status = 'active';

    UPDATE drivers AS dr
       SET status = 'deleted',
           cpf = NULL, cnh_number = NULL, cnh_category = NULL, cnh_expires_on = NULL,
           address_postal_code = NULL, address_street = NULL, address_number = NULL, address_complement = NULL,
           address_neighborhood = NULL, address_city = NULL, address_state = NULL,
           suspended_at = NULL, suspended_by = NULL, suspension_reason = NULL,
           reinstated_at = NULL, reinstated_by = NULL
     WHERE dr.account_id = p_account_id AND dr.status <> 'deleted';

    RETURN 'ok';
END;
$$;

DROP FUNCTION IF EXISTS upsert_push_device_token(UUID, TEXT, TEXT, TEXT);
DROP TABLE IF EXISTS push_device_tokens;

DELETE FROM schema_migrations WHERE id = '0062_create_push_device_tokens.sql';

COMMIT;

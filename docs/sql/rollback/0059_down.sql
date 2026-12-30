-- Reverte 0059. Rodar com a credencial DONA do banco.
BEGIN;

-- delete_account() volta para a forma EXATA da 0055 (sem a chamada a delete_account_google_data) —
-- a 0055 é a última a fazer CREATE OR REPLACE desta função antes desta migração.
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

    -- L4: corrida NÃO TERMINAL do titular, como passageiro OU como motorista, recusa a exclusão sem
    -- alterar nada (LG2). Mesmo conjunto terminal de I3/I4 (0027).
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

    -- 0024/0025: motorista (nenhuma linha para conta de passageiro).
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

DROP FUNCTION IF EXISTS consume_google_challenge(TEXT, TEXT);
DROP FUNCTION IF EXISTS delete_account_google_data(UUID);
DROP FUNCTION IF EXISTS purge_google_challenges(INTEGER);

DROP TABLE IF EXISTS google_auth_challenges;
DROP TABLE IF EXISTS account_federated_identities;

ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_id_type_key;

-- access_log volta à lista de eventos da 0054 (a última a mudar este CHECK antes desta migração).
ALTER TABLE access_log DROP CONSTRAINT IF EXISTS access_log_event_valid;
ALTER TABLE access_log ADD CONSTRAINT access_log_event_valid CHECK (event IN (
    'login_success', 'login_failure', 'login_blocked', 'token_refresh',
    'token_reuse_detected', 'logout', 'logout_all', 'password_changed',
    'register', 'email_code_sent', 'email_verified', 'password_reset_requested', 'password_reset_completed',
    'account_deleted', 'driver_application_linked', 'privacy_export_downloaded'
));

DELETE FROM schema_migrations WHERE id = '0059_create_google_sign_in.sql';

COMMIT;

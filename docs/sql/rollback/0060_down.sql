-- Reverte 0060: `reset_password_with_code` volta à forma EXATA da 0018 (UPDATE simples, sem `created`).
-- Credencial dona. Conta só-Google que tenha criado senha por aqui FICA com a senha (reversão não apaga dado);
-- só a função volta a não criar senha nova numa conta que ainda não tenha uma.
BEGIN;

DROP FUNCTION IF EXISTS reset_password_with_code(UUID, TEXT, TEXT, TEXT, INTEGER);

CREATE FUNCTION reset_password_with_code(
    p_account_id    UUID,
    p_code_hash     TEXT,
    p_new_password_hash TEXT,
    p_new_hash_algo TEXT DEFAULT 'bcrypt',
    p_max_failures  INTEGER DEFAULT NULL
) RETURNS TABLE (outcome TEXT, attempts_left INTEGER)
LANGUAGE plpgsql AS $$
DECLARE
    r_outcome TEXT;
    r_left    INTEGER;
BEGIN
    SELECT x.outcome, x.attempts_left INTO r_outcome, r_left
      FROM consume_email_code(p_account_id, 'password_reset', p_code_hash, p_max_failures) x;

    IF r_outcome <> 'ok' THEN
        RETURN QUERY SELECT r_outcome, r_left;
        RETURN;
    END IF;

    UPDATE account_credentials AS cr
       SET password_hash = p_new_password_hash, hash_algo = p_new_hash_algo,
           password_changed_at = now()
     WHERE cr.account_id = p_account_id;

    UPDATE refresh_token_families AS f
       SET revoked_at = now(), revoke_reason = 'password_changed'
     WHERE f.account_id = p_account_id AND f.revoked_at IS NULL;

    UPDATE account_email_codes AS c
       SET closed_at = now(), close_reason = 'password_changed'
     WHERE c.account_id = p_account_id AND c.closed_at IS NULL;

    RETURN QUERY SELECT 'ok'::TEXT, r_left;
END;
$$;

DELETE FROM schema_migrations WHERE id = '0060_reset_password_creates_password.sql';

COMMIT;

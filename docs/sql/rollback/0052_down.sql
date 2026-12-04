-- Reverte 0052. Rodar com a credencial DONA do banco.
--
-- LIMITAÇÃO: o ALTER TABLE abaixo falha se existir alguma linha viva (ou histórica) de
-- `account_email_codes` com `purpose = 'privacy_request'` — a mesma situação de qualquer rollback que
-- estreita um CHECK depois de dado já gravado. Rodar só antes de qualquer envio real de código de
-- verificação de pedido LGPD, ou apagar essas linhas primeiro (nunca como parte automática deste script).
BEGIN;

ALTER TABLE account_email_codes DROP CONSTRAINT aec_purpose_valid;
ALTER TABLE account_email_codes ADD CONSTRAINT aec_purpose_valid
    CHECK (purpose IN ('verify_email', 'password_reset'));

-- Restaura issue_email_code() como era na 0018 (mesma assinatura — CREATE OR REPLACE, sem DROP).
CREATE OR REPLACE FUNCTION issue_email_code(
    p_account_id   UUID,
    p_purpose      TEXT,
    p_code_hash    TEXT,
    p_ttl          INTERVAL DEFAULT INTERVAL '15 minutes',
    p_min_interval INTERVAL DEFAULT INTERVAL '60 seconds',
    p_max_per_hour INTEGER  DEFAULT 5,
    p_max_reset_failures INTEGER DEFAULT NULL
) RETURNS TABLE (outcome TEXT, code_id UUID, retry_after_s INTEGER)
LANGUAGE plpgsql AS $$
DECLARE
    a_status   TEXT;
    a_verified TIMESTAMPTZ;
    last_at    TIMESTAMPTZ;
    hour_count INTEGER;
    oldest_in_hour TIMESTAMPTZ;
    new_id     UUID;
BEGIN
    IF p_purpose NOT IN ('verify_email', 'password_reset') THEN
        RAISE EXCEPTION 'purpose inválido: %', p_purpose USING ERRCODE = '22023';
    END IF;

    -- Trava a conta: dois pedidos simultâneos de reenvio se serializam, então
    -- o intervalo mínimo e o teto por hora não têm corrida.
    SELECT a.status, a.email_verified_at INTO a_status, a_verified
      FROM accounts a WHERE a.id = p_account_id FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY SELECT 'unknown'::TEXT, NULL::UUID, NULL::INTEGER;
        RETURN;
    END IF;
    IF a_status <> 'active' THEN
        RETURN QUERY SELECT 'account_inactive'::TEXT, NULL::UUID, NULL::INTEGER;
        RETURN;
    END IF;
    IF p_purpose = 'verify_email' AND a_verified IS NOT NULL THEN
        RETURN QUERY SELECT 'already_verified'::TEXT, NULL::UUID, NULL::INTEGER;
        RETURN;
    END IF;
    IF p_purpose = 'password_reset' AND a_verified IS NULL THEN
        RETURN QUERY SELECT 'email_not_verified'::TEXT, NULL::UUID, NULL::INTEGER;
        RETURN;
    END IF;
    IF p_purpose = 'password_reset' AND p_max_reset_failures IS NOT NULL
       AND reset_failures_last_day(p_account_id) >= p_max_reset_failures THEN
        RETURN QUERY SELECT 'reset_locked'::TEXT, NULL::UUID, NULL::INTEGER;
        RETURN;
    END IF;

    SELECT max(c.created_at) INTO last_at
      FROM account_email_codes c
     WHERE c.account_id = p_account_id AND c.purpose = p_purpose;
    IF last_at IS NOT NULL AND last_at + p_min_interval > now() THEN
        RETURN QUERY SELECT 'too_soon'::TEXT, NULL::UUID,
            GREATEST(1, ceil(extract(epoch FROM (last_at + p_min_interval - now())))::INTEGER);
        RETURN;
    END IF;

    SELECT count(*)::INTEGER, min(c.created_at) INTO hour_count, oldest_in_hour
      FROM account_email_codes c
     WHERE c.account_id = p_account_id AND c.purpose = p_purpose
       AND c.created_at > now() - INTERVAL '1 hour';
    IF hour_count >= p_max_per_hour THEN
        RETURN QUERY SELECT 'rate_limited'::TEXT, NULL::UUID,
            GREATEST(1, ceil(extract(epoch FROM (oldest_in_hour + INTERVAL '1 hour' - now())))::INTEGER);
        RETURN;
    END IF;

    UPDATE account_email_codes AS c
       SET closed_at = now(), close_reason = 'superseded'
     WHERE c.account_id = p_account_id AND c.purpose = p_purpose AND c.closed_at IS NULL;

    INSERT INTO account_email_codes (account_id, purpose, code_hash, expires_at)
    VALUES (p_account_id, p_purpose, p_code_hash, now() + p_ttl)
    RETURNING id INTO new_id;

    RETURN QUERY SELECT 'issued'::TEXT, new_id, NULL::INTEGER;
END;
$$;

DELETE FROM schema_migrations WHERE id = '0052_privacy_request_identity_code.sql';
COMMIT;

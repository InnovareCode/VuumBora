-- Login com Google (docs/plano-login-google.md §2.3, fatia V1): "POST /v1/auth/reset-password numa conta sem
-- senha CRIA a senha (o código por e-mail prova o e-mail, como hoje)."
--
-- `reset_password_with_code` (0014/0018) só fazia `UPDATE account_credentials ... WHERE account_id = $1`. Numa
-- conta só-Google (0059) não existe linha nessa tabela: o UPDATE afeta zero linhas, não erra, não avisa — e o
-- `outcome` continuava 'ok'. O app (e a pessoa) acreditaria que a senha foi trocada quando NADA foi gravado, e
-- o login por senha continuaria impossível. Troca para `INSERT ... ON CONFLICT (account_id) DO UPDATE`
-- (`account_credentials.account_id` é PK desde a 0010, então o UPSERT é direto).
--
-- `created` (coluna nova no retorno): diz se a conta NÃO tinha senha antes desta chamada, para o serviço (Vega)
-- escolher o texto do e-mail de aviso ("senha criada" x "senha alterada") e o evento de access_log. É `NULL`
-- em qualquer saída que não seja 'ok' (nada foi gravado, a pergunta não se aplica).
--
-- Reversão: docs/sql/rollback/0060_down.sql.

DROP FUNCTION IF EXISTS reset_password_with_code(UUID, TEXT, TEXT, TEXT, INTEGER);

CREATE FUNCTION reset_password_with_code(
    p_account_id    UUID,
    p_code_hash     TEXT,
    p_new_password_hash TEXT,
    p_new_hash_algo TEXT DEFAULT 'bcrypt',
    p_max_failures  INTEGER DEFAULT NULL
) RETURNS TABLE (outcome TEXT, attempts_left INTEGER, created BOOLEAN)
LANGUAGE plpgsql AS $$
DECLARE
    r_outcome TEXT;
    r_left    INTEGER;
    v_created BOOLEAN;
BEGIN
    SELECT x.outcome, x.attempts_left INTO r_outcome, r_left
      FROM consume_email_code(p_account_id, 'password_reset', p_code_hash, p_max_failures) x;

    IF r_outcome <> 'ok' THEN
        RETURN QUERY SELECT r_outcome, r_left, NULL::BOOLEAN;
        RETURN;
    END IF;

    v_created := NOT EXISTS (SELECT 1 FROM account_credentials WHERE account_id = p_account_id);

    INSERT INTO account_credentials (account_id, password_hash, hash_algo, password_changed_at)
    VALUES (p_account_id, p_new_password_hash, p_new_hash_algo, now())
    ON CONFLICT (account_id) DO UPDATE
       SET password_hash = EXCLUDED.password_hash,
           hash_algo = EXCLUDED.hash_algo,
           password_changed_at = now();

    UPDATE refresh_token_families AS f
       SET revoked_at = now(), revoke_reason = 'password_changed'
     WHERE f.account_id = p_account_id AND f.revoked_at IS NULL;

    UPDATE account_email_codes AS c
       SET closed_at = now(), close_reason = 'password_changed'
     WHERE c.account_id = p_account_id AND c.closed_at IS NULL;

    RETURN QUERY SELECT 'ok'::TEXT, r_left, v_created;
END;
$$;

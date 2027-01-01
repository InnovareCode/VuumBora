-- Limpeza diária da identidade pelo TRABALHADOR, sem a credencial dona. Até aqui só `scripts/retention-identity.mjs`
-- apagava isto, e ele precisa da conta dona do banco (`access_log` é só-acréscimo para `vuumbora_api`, 0012). Deixar a
-- credencial dona num processo sempre no ar seria pior que o problema: aqui o prazo fica FIXO no banco e o papel da API
-- ganha só EXECUTE, mesmo molde de purge_fare_quotes (0030) e purge_google_challenges (0059).
--
-- Prazos iguais aos padrões de `src/lib/identity-retention.ts`. De fora, de propósito: `driver_applications` e
-- `waitlist_signups`, cujo prazo depende do advogado e seguem só no script manual.
CREATE OR REPLACE FUNCTION purge_identity_leftovers(p_batch_size INTEGER DEFAULT 5000) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_count INTEGER;
    v_total INTEGER := 0;
BEGIN
    IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 50000 THEN
        RAISE EXCEPTION 'purge_identity_leftovers: lote entre 1 e 50000'
            USING ERRCODE = '22023';
    END IF;

    -- Conta ativa que nunca provou o e-mail, parada há 7 dias (o código mais recente marca a última atividade).
    -- A cascata leva credencial e códigos.
    DELETE FROM accounts a
     WHERE a.id IN (
         SELECT x.id FROM accounts x
          WHERE x.status = 'active' AND x.email_verified_at IS NULL
            AND COALESCE((SELECT max(c.created_at) FROM account_email_codes c WHERE c.account_id = x.id), x.created_at)
                < now() - INTERVAL '7 days'
            -- Conta sob análise do antifraude fica (e a referência dela recusaria o DELETE, travando a limpeza toda).
            AND NOT EXISTS (SELECT 1 FROM risk_cases r WHERE r.subject_account_id = x.id)
            AND NOT EXISTS (SELECT 1 FROM risk_holds h WHERE h.subject_account_id = x.id)
          LIMIT p_batch_size)
       -- Repetido fora da subconsulta: se a pessoa confirmou o e-mail no meio, a linha relida não cai.
       AND a.status = 'active' AND a.email_verified_at IS NULL;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_total := v_total + v_count;

    DELETE FROM login_attempts t
     WHERE t.id IN (SELECT x.id FROM login_attempts x WHERE x.attempted_at < now() - INTERVAL '2 days' LIMIT p_batch_size);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_total := v_total + v_count;

    DELETE FROM access_log l
     WHERE l.id IN (SELECT x.id FROM access_log x WHERE x.occurred_at < now() - INTERVAL '180 days' LIMIT p_batch_size);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_total := v_total + v_count;

    DELETE FROM refresh_token_families f
     WHERE f.id IN (
         SELECT x.id FROM refresh_token_families x
          WHERE x.expires_at < now() - INTERVAL '7 days' OR x.revoked_at < now() - INTERVAL '7 days'
          LIMIT p_batch_size);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_total := v_total + v_count;

    DELETE FROM account_email_codes c
     WHERE c.id IN (
         SELECT x.id FROM account_email_codes x
          WHERE x.expires_at < now() - INTERVAL '7 days' OR x.closed_at < now() - INTERVAL '7 days'
          LIMIT p_batch_size);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_total := v_total + v_count;

    RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION purge_identity_leftovers(INTEGER) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        BEGIN
            GRANT EXECUTE ON FUNCTION purge_identity_leftovers(INTEGER) TO vuumbora_api;
        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE '[0063] sem permissão para ajustar grants; rode com a credencial dona.';
        END;
    END IF;
END;
$$;

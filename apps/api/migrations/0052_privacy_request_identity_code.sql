-- Fase L1 da fila LGPD (docs/arquitetura-antifraude-e-fila-lgpd.md §B5): `account_email_codes` ganha o
-- motivo `'privacy_request'`. Mesma tabela, mesmo ciclo de vida (emitido/usado/expirado/tentativas, 0014)
-- — só mais um `purpose`. Serve à verificação de identidade do titular de um pedido LGPD que já está
-- vinculado a uma CONTA (`privacy_requests.subject_kind = 'account'`): candidatura e inscrição não têm
-- `account_id`, então este `purpose` nunca se aplica a elas — a verificação delas, nesta fase, é só
-- `'manual'` (fora desta migração: é a camada 2 de privilégio de `account_email_codes`, que já não deixa
-- a API escrever fora das colunas do ciclo de vida).
--
-- `issue_email_code()` e `consume_email_code()` (0018) já são GENÉRICOS no corpo: os ramos específicos de
-- `'verify_email'`/`'password_reset'` são condicionais em `p_purpose`, então `'privacy_request'` passa por
-- eles sem acioná-los (não exige e-mail verificado, não marca nada em `accounts` ao consumir). Só a LISTA
-- de motivo válido precisa mudar — no CHECK da tabela e na validação de entrada de `issue_email_code`
-- (`consume_email_code` nunca validou a lista, filtra só por `WHERE purpose = $2`: nada a mudar lá).
--
-- A janela "3 códigos por PEDIDO por dia" (§B7) NÃO mora aqui: esta tabela conta por CONTA (o índice
-- `aec_one_live_per_purpose`/o teto por hora de `issue_email_code` são por `account_id, purpose`), e uma
-- conta pode ter mais de um pedido LGPD ao mesmo tempo. O teto por pedido é contado pelo SERVIÇO, lendo
-- `privacy_request_events.kind = 'identity_code_sent'` (a trilha append-only que já existe desde a 0050) —
-- esta migração só garante a defesa mais grosseira (por conta, por hora), que já existia para os outros
-- dois motivos.
--
-- Reversão: docs/sql/rollback/0052_down.sql

ALTER TABLE account_email_codes DROP CONSTRAINT aec_purpose_valid;
ALTER TABLE account_email_codes ADD CONSTRAINT aec_purpose_valid
    CHECK (purpose IN ('verify_email', 'password_reset', 'privacy_request'));

-- Mesma assinatura da 0018 (CREATE OR REPLACE, sem DROP: nenhum parâmetro muda) — só a lista do primeiro
-- IF. O resto do corpo é idêntico, byte a byte, ao da 0018.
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
    IF p_purpose NOT IN ('verify_email', 'password_reset', 'privacy_request') THEN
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

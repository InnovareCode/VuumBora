-- Login/cadastro com Google no app do PASSAGEIRO (docs/plano-login-google.md §2.2/§2.4/§3, fatia C1). A API
-- nunca aceita nome/e-mail/"id do Google" vindos do app: tudo sai do ID token do Google, DEPOIS de
-- verificado (assinatura, iss, aud, exp, nonce, email_verified) — essa verificação é da Vega (V1); aqui só o
-- que o banco garante por desenho.
--
-- Duas tabelas novas:
--   `account_federated_identities` — o vínculo, uma linha por (conta, provedor). Hoje só 'google'; o desenho
--   já é por provedor para não precisar de outra migração quando a Apple entrar (§5 do plano).
--   `google_auth_challenges` — os TRÊS desafios de uso único do fluxo (nonce do seletor, ticket de cadastro,
--   ticket de vínculo), numa tabela só: o ciclo de vida (emitido, vivo até expirar/ser usado) é idêntico nos
--   três, mesma razão da 0014 ter uma tabela só para verificação e redefinição de senha.
--
-- `account_type` entra em `account_federated_identities` amarrado ao tipo REAL da conta por FOREIGN KEY
-- composta — não por gatilho: accounts ganha a UNIQUE (id, account_type) que falta (account_type já é
-- imutável desde a 0010, accounts_block_identity_change) e a FK (account_id, account_type) REFERENCES
-- accounts (id, account_type) torna "vínculo com o tipo errado" estruturalmente impossível, não só
-- conferido. account_type aceita 'passenger' E 'driver' nas DUAS tabelas novas: a API só habilita Google
-- para 'passenger' por ora (§2.2, 403 provider_not_enabled para 'driver') — é política de produto, não uma
-- verdade estrutural do banco, e não deve virar CHECK que uma migração teria que desfazer quando o
-- motorista entrar.
--
-- `account_credentials.password_hash` CONTINUA NOT NULL (§2.4): conta só-Google não tem linha nessa tabela
-- (login por senha já faz INNER JOIN — "sem credencial não loga"). Nenhuma migração aqui.
--
-- Por que `delete_account()` ganha só UMA chamada nova, e não vira SECURITY DEFINER: a função é SECURITY
-- INVOKER desde a 0022 por desenho — o teste `runtime-role.test.ts` ("a API só tem UPDATE, nunca DELETE")
-- prova isso. Apagar o vínculo e os desafios pendentes da conta exigiria DELETE em
-- `account_federated_identities`/`google_auth_challenges`, e dar esse DELETE direto ao papel da API abriria
-- uma porta maior que o necessário (qualquer UPDATE/INSERT malicioso na API também apagaria à vontade).
-- Mesma saída já usada nesta base para "operação pontual numa tabela que a API não escreve livremente"
-- (0030/0037, `purge_fare_quotes`/`anonymize_old_trip_addresses`): uma função PRÓPRIA e ESTREITA, SECURITY
-- DEFINER, que só apaga o que é DESTA conta nas duas tabelas — `delete_account()` (que continua INVOKER)
-- chama essa função, e o papel da API ganha EXECUTE nela (não DELETE nas tabelas). O vínculo some por ser
-- identificador pessoal (o 'sub' do Google); o ticket de vínculo ('link', o único que carrega account_id)
-- some porque apontaria para uma conta que não existe mais para ser vinculada. A mesma função serve ao
-- futuro "desconectar o Google" do perfil (G7, opcional): apaga por account_id, não por provedor, então já
-- cobre um dia ter mais de um provedor.
--
-- Reversão: docs/sql/rollback/0059_down.sql

-- ======================================================================
-- 1) accounts: a UNIQUE que falta para a FK composta amarrar account_type ao tipo real da conta
-- ======================================================================

ALTER TABLE accounts ADD CONSTRAINT accounts_id_type_key UNIQUE (id, account_type);

-- ======================================================================
-- 2) account_federated_identities: o vínculo
-- ======================================================================

CREATE TABLE IF NOT EXISTS account_federated_identities (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id       UUID NOT NULL,
    account_type     TEXT NOT NULL,
    provider         TEXT NOT NULL DEFAULT 'google',
    -- O 'sub' do Google: só ele identifica a pessoa (§2.1) — o e-mail é dado de contato, nunca a chave.
    provider_subject TEXT NOT NULL,
    -- Minimização (§3.6): só sub, e-mail NO MOMENTO do vínculo e nome (este não mora aqui — vira
    -- accounts.full_name, editável). Sem foto, sem token do Google.
    email_at_link    TEXT NOT NULL,
    linked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT afi_provider_valid CHECK (provider IN ('google')),
    CONSTRAINT afi_account_type_valid CHECK (account_type IN ('passenger', 'driver')),
    CONSTRAINT afi_subject_len CHECK (length(provider_subject) BETWEEN 1 AND 255),
    CONSTRAINT afi_email_normalized CHECK (
        email_at_link = lower(btrim(email_at_link)) AND length(email_at_link) BETWEEN 3 AND 254
        AND position('@' IN email_at_link) > 1
    ),
    -- account_type é o da conta de verdade, nunca um valor solto que a aplicação jura estar certo. A FK é
    -- composta (sem FK solta em account_id) para não duplicar a amarração em duas constraints: só esta.
    CONSTRAINT afi_account_type_fk FOREIGN KEY (account_id, account_type)
        REFERENCES accounts (id, account_type) ON DELETE CASCADE
);

-- O MESMO Google não vincula duas contas do MESMO tipo (um passageiro por sub; §2.2/§8.6 do plano: o mesmo
-- Google pode ter uma conta de passageiro E uma de motorista, como já vale para e-mail).
CREATE UNIQUE INDEX IF NOT EXISTS afi_provider_subject_key
    ON account_federated_identities (provider, account_type, provider_subject);
-- Uma conta só tem UM vínculo por provedor (hoje só 'google': repetir o vínculo é achar o existente, não
-- inserir outro).
CREATE UNIQUE INDEX IF NOT EXISTS afi_account_provider_key
    ON account_federated_identities (account_id, provider);

-- ======================================================================
-- 3) google_auth_challenges: nonce (seletor), ticket de cadastro e ticket de vínculo — uma tabela só
-- ======================================================================

CREATE TABLE IF NOT EXISTS google_auth_challenges (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purpose        TEXT NOT NULL,
    account_type   TEXT NOT NULL,
    -- HMAC-SHA256 (hex) do valor bruto — nada em claro, mesmo padrão de account_email_codes.code_hash.
    challenge_hash TEXT NOT NULL,
    -- O 'sub' do Google: NULL só para 'nonce' (emitido ANTES de o app falar com o Google); obrigatório para
    -- 'signup'/'link' (emitidos DEPOIS de verificar o ID token — é o que o ticket amarra).
    subject        TEXT NULL,
    -- Só para 'link': a conta com senha já existente a que o ticket se amarra (§2.2).
    account_id     UUID NULL,
    -- Só para 'signup': o e-mail verificado do Google, para o /complete criar a conta sem precisar
    -- reverificar o ID token (a API nunca aceita e-mail vindo do corpo do /complete).
    email          TEXT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at     TIMESTAMPTZ NOT NULL,
    -- NULL = vivo. Uso único: consumido por consume_google_challenge().
    used_at        TIMESTAMPTZ NULL,
    CONSTRAINT gac_purpose_valid CHECK (purpose IN ('nonce', 'signup', 'link')),
    CONSTRAINT gac_account_type_valid CHECK (account_type IN ('passenger', 'driver')),
    CONSTRAINT gac_hash_len CHECK (length(challenge_hash) = 64),
    CONSTRAINT gac_subject_required CHECK ((purpose = 'nonce') = (subject IS NULL)),
    CONSTRAINT gac_account_required CHECK ((purpose = 'link') = (account_id IS NOT NULL)),
    CONSTRAINT gac_email_required CHECK ((purpose = 'signup') = (email IS NOT NULL)),
    CONSTRAINT gac_email_normalized CHECK (
        email IS NULL OR (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254 AND position('@' IN email) > 1)
    ),
    -- TTL curto e DIFERENTE por finalidade (§2.2): nonce no máximo 5 min; ticket (cadastro/vínculo) no
    -- máximo 15 min. O banco impõe o teto; quem emite não decide um prazo maior sozinho.
    CONSTRAINT gac_ttl_valid CHECK (
        expires_at > created_at AND (
            (purpose = 'nonce' AND expires_at <= created_at + INTERVAL '5 minutes')
            OR (purpose IN ('signup', 'link') AND expires_at <= created_at + INTERVAL '15 minutes')
        )
    ),
    -- account_id amarrado ao tipo informado por FK composta (MATCH SIMPLE: linha de 'nonce'/'signup', com
    -- account_id NULL, não entra na checagem). Se a conta some (nunca acontece — exclusão é anonimização,
    -- não DELETE), o ticket de vínculo cai sozinho: não há mais o que vincular.
    CONSTRAINT gac_account_type_fk FOREIGN KEY (account_id, account_type)
        REFERENCES accounts (id, account_type) ON DELETE CASCADE
);

-- Consumo: por (finalidade, hash) — o mesmo hash não é reaproveitado entre finalidades.
CREATE UNIQUE INDEX IF NOT EXISTS gac_hash_key ON google_auth_challenges (purpose, challenge_hash);
-- Retenção (purge_google_challenges, abaixo): varredura por vencimento.
CREATE INDEX IF NOT EXISTS gac_expires_at_idx ON google_auth_challenges (expires_at);

-- Confere e CONSOME (uso único) um desafio. Devolve SEMPRE uma linha:
--   ok         hash certo e vivo: foi consumido agora (used_at = now()).
--   not_found  hash não existe para esta finalidade.
--   used       já tinha sido consumido.
--   expired    passou do prazo (não é fechado aqui: a retenção apaga depois; ver purge_google_challenges).
-- Mesmo padrão de consume_email_code (0014): sem levantar exceção nas recusas (uma exceção desfaria a
-- distinção "used" vs "expired" que o chamador precisa para a mensagem certa).
CREATE OR REPLACE FUNCTION consume_google_challenge(
    p_purpose        TEXT,
    p_challenge_hash TEXT
) RETURNS TABLE (outcome TEXT, id UUID, account_id UUID, subject TEXT, email TEXT, account_type TEXT)
LANGUAGE plpgsql AS $$
DECLARE
    c_id      UUID;
    c_expires TIMESTAMPTZ;
    c_used    TIMESTAMPTZ;
    c_account UUID;
    c_subject TEXT;
    c_email   TEXT;
    c_type    TEXT;
BEGIN
    IF p_purpose NOT IN ('nonce', 'signup', 'link') THEN
        RAISE EXCEPTION 'consume_google_challenge: purpose inválido: %', p_purpose USING ERRCODE = '22023';
    END IF;

    SELECT g.id, g.expires_at, g.used_at, g.account_id, g.subject, g.email, g.account_type
      INTO c_id, c_expires, c_used, c_account, c_subject, c_email, c_type
      FROM google_auth_challenges g
     WHERE g.purpose = p_purpose AND g.challenge_hash = p_challenge_hash
       FOR UPDATE;

    IF c_id IS NULL THEN
        RETURN QUERY SELECT 'not_found'::TEXT, NULL::UUID, NULL::UUID, NULL::TEXT, NULL::TEXT, NULL::TEXT;
        RETURN;
    END IF;
    IF c_used IS NOT NULL THEN
        RETURN QUERY SELECT 'used'::TEXT, NULL::UUID, NULL::UUID, NULL::TEXT, NULL::TEXT, NULL::TEXT;
        RETURN;
    END IF;
    IF c_expires <= now() THEN
        RETURN QUERY SELECT 'expired'::TEXT, NULL::UUID, NULL::UUID, NULL::TEXT, NULL::TEXT, NULL::TEXT;
        RETURN;
    END IF;

    -- "id" sozinho seria ambíguo aqui: RETURNS TABLE declara uma coluna de saída chamada "id" (vira
    -- variável implícita do plpgsql), então o alias da tabela é obrigatório, não estilo.
    UPDATE google_auth_challenges AS g SET used_at = now() WHERE g.id = c_id;
    RETURN QUERY SELECT 'ok'::TEXT, c_id, c_account, c_subject, c_email, c_type;
END;
$$;

-- ======================================================================
-- 4) delete_account_google_data(): a ÚNICA porta de DELETE nas duas tabelas desta migração
-- ======================================================================

-- SECURITY DEFINER e ESTREITA de propósito (ver nota no topo do arquivo): apaga o vínculo da conta dada
-- (qualquer provedor) e qualquer ticket de VÍNCULO ('link') pendente que aponte para ela — nonce/ticket de
-- CADASTRO nunca têm account_id (checado pela própria FK/CHECK da tabela), então não são alcançados aqui;
-- a retenção deles é só o vencimento normal (purge_google_challenges). Chamada por delete_account()
-- (abaixo) e, no futuro, por "desconectar o Google" (G7).
CREATE OR REPLACE FUNCTION delete_account_google_data(p_account_id UUID) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_identities  INTEGER;
    v_challenges  INTEGER;
BEGIN
    DELETE FROM account_federated_identities WHERE account_id = p_account_id;
    GET DIAGNOSTICS v_identities = ROW_COUNT;
    DELETE FROM google_auth_challenges WHERE account_id = p_account_id;
    GET DIAGNOSTICS v_challenges = ROW_COUNT;
    RETURN v_identities + v_challenges;
END;
$$;

REVOKE ALL ON FUNCTION delete_account_google_data(UUID) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        BEGIN
            GRANT EXECUTE ON FUNCTION delete_account_google_data(UUID) TO vuumbora_api;
        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE '[0059] sem permissão para ajustar grants; delete_account_google_data já exige SECURITY DEFINER para funcionar.';
        END;
    END IF;
END;
$$;

-- ======================================================================
-- 5) purge_google_challenges(): retenção (mesmo molde de purge_fare_quotes, 0030)
-- ======================================================================

-- "Fechados ou vencidos há mais de 1 dia" (plano §2.4): um desafio USADO fecha em used_at; um não usado
-- fecha ao vencer (expires_at). COALESCE pega o que aconteceu primeiro, por linha.
CREATE OR REPLACE FUNCTION purge_google_challenges(p_batch_size INTEGER DEFAULT 5000) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF p_batch_size IS NULL OR p_batch_size NOT BETWEEN 1 AND 50000 THEN
        RAISE EXCEPTION 'purge_google_challenges: lote entre 1 e 50000'
            USING ERRCODE = '22023';
    END IF;

    DELETE FROM google_auth_challenges g
     WHERE g.id IN (
         SELECT x.id FROM google_auth_challenges x
          WHERE COALESCE(x.used_at, x.expires_at) < now() - INTERVAL '1 day'
          ORDER BY COALESCE(x.used_at, x.expires_at)
          LIMIT p_batch_size
     );
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION purge_google_challenges(INTEGER) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        BEGIN
            GRANT EXECUTE ON FUNCTION purge_google_challenges(INTEGER) TO vuumbora_api;
        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE '[0059] sem permissão para ajustar grants; purge_google_challenges já exige SECURITY DEFINER para funcionar.';
        END;
    END IF;
END;
$$;

-- ======================================================================
-- 6) delete_account(): base vigente (0055) + apaga vínculo e tickets Google da conta (SECURITY INVOKER, sem mudar)
-- ======================================================================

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

    -- 0059: o 'sub' do Google é identificador pessoal — sem apagar, a pessoa não conseguiria criar conta
    -- nova com o mesmo Google (afi_provider_subject_key continuaria ocupada). Junto, qualquer ticket de
    -- vínculo pendente desta conta (não serve mais: a conta que ele ligaria não existe como tal). Função
    -- própria estreita (nota no topo do arquivo): delete_account() segue SECURITY INVOKER.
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

-- ======================================================================
-- 7) access_log: eventos novos do fluxo Google (mesmo molde da 0054)
-- ======================================================================

ALTER TABLE access_log DROP CONSTRAINT IF EXISTS access_log_event_valid;
ALTER TABLE access_log ADD CONSTRAINT access_log_event_valid CHECK (event IN (
    'login_success', 'login_failure', 'login_blocked', 'token_refresh',
    'token_reuse_detected', 'logout', 'logout_all', 'password_changed',
    'register', 'email_code_sent', 'email_verified', 'password_reset_requested', 'password_reset_completed',
    'account_deleted', 'driver_application_linked', 'privacy_export_downloaded',
    'google_signin', 'google_signup', 'google_linked', 'google_reauth'
));

-- ======================================================================
-- 8) Privilégios do papel de runtime (camada 2). A 0012 deixou DML completo como padrão para tabela nova.
-- ======================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0059] o papel vuumbora_api não existe; login com Google segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        -- account_federated_identities: nasce (INSERT) e muda só last_used_at (a cada login); nunca apaga
        -- pela API — apagar é só delete_account_google_data() (SECURITY DEFINER, acima).
        REVOKE DELETE, TRUNCATE ON account_federated_identities FROM vuumbora_api;
        REVOKE UPDATE ON account_federated_identities FROM vuumbora_api;
        GRANT UPDATE (last_used_at) ON account_federated_identities TO vuumbora_api;

        -- google_auth_challenges: nasce (nonce/ticket) e só fecha (used_at); nunca apaga pela API — a purga
        -- é purge_google_challenges() (SECURITY DEFINER, acima), rodada pelo operador como as outras.
        REVOKE DELETE, TRUNCATE ON google_auth_challenges FROM vuumbora_api;
        REVOKE UPDATE ON google_auth_challenges FROM vuumbora_api;
        GRANT UPDATE (used_at) ON google_auth_challenges TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0059] sem permissão para ajustar grants (a credencial não é dona das tabelas).';
    END;
END;
$$;

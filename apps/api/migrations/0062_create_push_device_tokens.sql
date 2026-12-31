-- Push remoto com o app fechado (M5, fatia C13 — docs/plano-m5.md §12; decisão M5-3,
-- docs/decisoes-do-dono.md: "a fatia C13 nasce pronta para receber o FCM"). O Android mata o processo do
-- app pouco depois de sair da tela (provado hoje): sem um canal fora do socket, oferta e mudança de fase
-- nunca chegam com o app morto. `push_device_tokens` é esse canal — um TOKEN do Firebase Cloud Messaging
-- por aparelho/instalação, amarrado à CONTA (nunca ao tipo de app sozinho: o tipo vem da própria conta).
--
-- Por que NÃO reaproveitei `devices` (0010, sessão/refresh): aquela tabela é sobre A SESSÃO (installation_id,
-- revoked_at ao deslogar, UPDATE só) — misturar o ciclo de vida de um token de push (que muda de conta
-- quando o aparelho troca de login, e que a API precisa APAGAR de verdade, não só marcar revogado) na mesma
-- tabela acoplaria dois conceitos com regras de escrita diferentes. Tabela própria, FK composta para o tipo
-- real da conta (mesmo padrão da 0059: `accounts_id_type_key`, criada ali, amarra `account_type` ao que o
-- banco garante, nunca ao que o cliente jura).
--
-- "Token que muda de conta sai da anterior" (aceite do C13): o índice único é no PRÓPRIO TOKEN (não em
-- `(account_id, token)`) — um token de FCM identifica um aparelho/instalação, nunca duas contas ao mesmo
-- tempo. O `UPSERT` de `upsert_push_device_token` (abaixo) faz exatamente isso: o mesmo token muda de dono
-- em vez de duplicar linha.
--
-- "Apagados ao sair, excluir conta ou token inválido" (aceite): três portas de DELETE, nenhuma delas uma
-- função SECURITY DEFINER (diferente do padrão de 0059/0030) — esta tabela não é trilha de auditoria nem
-- dado sensível por si (o token não identifica a pessoa fora do Firebase do próprio dono), então o papel de
-- runtime ganha DELETE direto, de verdade, nas três situações: (1) `DELETE /v1/devices/push-token` no
-- logout do app (Vega, rota nova); (2) `delete_account()` (abaixo, mesmo molde da 0059: uma linha nova no
-- corpo já existente); (3) a própria API apaga o token quando o FCM responde "não registrado"
-- (`services/push-notification-service.ts`, nunca aqui dentro — SQL não fala com o FCM).
--
-- Reversão: docs/sql/rollback/0062_down.sql

-- ======================================================================
-- 1) push_device_tokens
-- ======================================================================

CREATE TABLE IF NOT EXISTS push_device_tokens (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id   UUID NOT NULL,
    account_type TEXT NOT NULL,
    -- Hoje só os dois apps nativos mandam push (nunca web: sem push remoto no navegador nesta fatia).
    platform     TEXT NOT NULL,
    -- O token do FCM em si (até ~4 KB documentados pelo Firebase; nunca logado — ver o serviço de envio).
    push_token   TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT push_device_tokens_platform_valid CHECK (platform IN ('android', 'ios')),
    CONSTRAINT push_device_tokens_account_type_valid CHECK (account_type IN ('passenger', 'driver')),
    CONSTRAINT push_device_tokens_token_len CHECK (length(push_token) BETWEEN 16 AND 4096),
    -- account_type é o da conta DE VERDADE (FK composta, mesmo padrão da 0059) — nunca um valor que a rota
    -- jure estar certo sem conferir no banco.
    CONSTRAINT push_device_tokens_account_type_fk FOREIGN KEY (account_id, account_type)
        REFERENCES accounts (id, account_type) ON DELETE CASCADE
);

-- O TOKEN é a chave de unicidade (ver nota no topo): "token que muda de conta sai da anterior".
CREATE UNIQUE INDEX IF NOT EXISTS push_device_tokens_token_key ON push_device_tokens (push_token);
-- "listar/enviar para os aparelhos desta conta" (services/push-notification-service.ts).
CREATE INDEX IF NOT EXISTS push_device_tokens_account_idx ON push_device_tokens (account_id);

-- ======================================================================
-- 2) upsert_push_device_token(): registra OU move o token para a conta que está pedindo agora, e aplica o
--    TETO de aparelhos por conta (achado 3 da revisão do Órion na C13).
-- ======================================================================

-- PL/pgSQL (o teto exige um passo condicional depois do UPSERT) — SECURITY INVOKER (padrão): quem chama já
-- é o papel de runtime, com os privilégios concedidos na seção 4.
--
-- Teto de 10 aparelhos por conta: ao gravar o 11º, o(s) mais ANTIGO(S) por `updated_at` saem. Isso também
-- é o que limita a CONCORRÊNCIA do envio (`services/push-notification-service.ts` nunca manda para mais
-- que 10 tokens de uma vez — `findPushTokensForAccount`, `repositories/push-device-repository.ts`, tem o
-- MESMO teto como segunda linha de defesa, por `LIMIT`). "Mais antigo" é por `updated_at`, não
-- `created_at`: um aparelho que segue mandando o MESMO token (app aberto todo dia) nunca é o mais antigo só
-- por ter sido o primeiro a se cadastrar.
CREATE OR REPLACE FUNCTION upsert_push_device_token(
    p_account_id   UUID,
    p_account_type TEXT,
    p_platform     TEXT,
    p_push_token   TEXT
) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
    v_count BIGINT;
BEGIN
    INSERT INTO push_device_tokens (account_id, account_type, platform, push_token, updated_at)
    VALUES (p_account_id, p_account_type, p_platform, p_push_token, now())
    ON CONFLICT (push_token) DO UPDATE
       SET account_id   = EXCLUDED.account_id,
           account_type = EXCLUDED.account_type,
           platform     = EXCLUDED.platform,
           updated_at   = now();

    SELECT count(*) INTO v_count FROM push_device_tokens WHERE account_id = p_account_id;
    IF v_count > 10 THEN
        DELETE FROM push_device_tokens
         WHERE id IN (
             SELECT t.id FROM push_device_tokens t
              WHERE t.account_id = p_account_id
              ORDER BY t.updated_at ASC
              LIMIT v_count - 10
         );
    END IF;
END;
$$;

-- ======================================================================
-- 3) delete_account(): base vigente (0059) + apaga os tokens de push da conta — DELETE direto (seção 4
--    já dá esse privilégio ao papel de runtime), sem precisar de função SECURITY DEFINER própria.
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
    -- própria estreita: delete_account() segue SECURITY INVOKER.
    PERFORM delete_account_google_data(p_account_id);

    -- 0062: o aparelho não vai mais receber push desta conta (excluída) — DELETE direto, não é SECURITY
    -- DEFINER (nota no topo do arquivo: este token não é trilha de auditoria).
    DELETE FROM push_device_tokens WHERE account_id = p_account_id;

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
-- 4) Privilégios do papel de runtime (camada 2). Tabela NOVA — a 0012 deixou DML completo como padrão,
--    então sem este bloco o papel já teria tudo; aqui só deixamos EXPLÍCITO o que a API de fato faz
--    ("grants mínimos" do aceite: TRUNCATE fora, nada além de SELECT/INSERT/UPDATE/DELETE desta tabela).
-- ======================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0062] o papel vuumbora_api não existe; push remoto segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        REVOKE TRUNCATE ON push_device_tokens FROM vuumbora_api;
        GRANT SELECT, INSERT, UPDATE, DELETE ON push_device_tokens TO vuumbora_api;
        -- Achado 1 da revisão do Órion na C13: toda função SECURITY DEFINER/com GRANT próprio desta base
        -- tira o `PUBLIC` antes de conceder ao papel certo (mesmo padrão de `delete_account_google_data`/
        -- `purge_google_challenges`, 0059) — aqui a função é SECURITY INVOKER, mas o hábito é o mesmo:
        -- ninguém além de `vuumbora_api` ganha EXECUTE por acidente (o `PUBLIC` do Postgres dá EXECUTE a
        -- QUALQUER papel por padrão em funções novas).
        REVOKE ALL ON FUNCTION upsert_push_device_token(UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION upsert_push_device_token(UUID, TEXT, TEXT, TEXT) TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0062] sem permissão para ajustar grants (a credencial não é dona das tabelas).';
    END;
END;
$$;

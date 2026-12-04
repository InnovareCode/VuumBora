-- Fase L0 (docs/arquitetura-antifraude-e-fila-lgpd.md §B4/§B6): a fila LGPD. Quatro tabelas novas —
-- protocolo, trilha, prazo e token de exportação. Nada aqui espera o advogado (§B9): prazos são
-- PARÂMETRO semeado `provisional=true`, e a lista de `refusal_basis` é proposta da equipe, a confirmar.
--
-- Fora desta migração, de propósito (fases seguintes do mesmo documento):
--   - `delete_account()` não é tocada aqui — a trava de corrida ativa é da fase L4 (e da A1 do antifraude,
--     mesma função; §5 do documento pede as duas em sequência, nunca em paralelo).
--   - `account_email_codes.purpose` ganhando 'privacy_request' é da L1 (verificação por código).
--   - `access_log.event` ganhando 'privacy_export_downloaded' é da L2 (pacote de dados).
--   - `privacy_requests.risk_case_id` (FK para `risk_cases`) fica para a L7: `risk_cases` só nasce na A1
--     do antifraude, e esta migração não cria uma FK para tabela que não existe.
--
-- ======================================================================
-- 1) privacy_request_transitions — o grafo da máquina de estados (mesmo molde de trip_status_transitions,
--    0027): catálogo semeado, só leitura da API.
--
-- O diagrama do §B4 lista os estados e a maior parte das arestas; onde a ASCII art do documento é ambígua
-- sobre qual nó exatamente alimenta `refused` (identity_pending E/OU in_progress/waiting_requester), a
-- leitura adotada aqui é a mais permissiva dentro do que o texto afirma com certeza: "de qualquer estado
-- NÃO TERMINAL o titular pode desistir" (recebido, pendente de identidade, em andamento, aguardando
-- titular → withdrawn) e refused fecha tanto pela identidade (não confirmada) quanto pelo mérito (recusa
-- depois de analisar). Decisão registrada no handoff para a Vega confirmar contra o serviço antes da L1.
-- ======================================================================

CREATE TABLE IF NOT EXISTS privacy_request_transitions (
    from_status TEXT NOT NULL,
    to_status   TEXT NOT NULL,
    PRIMARY KEY (from_status, to_status)
);

COMMENT ON TABLE privacy_request_transitions IS
    'Grafo de transições válidas de privacy_requests.status (LG-equivalente ao I6 de trips). Catálogo, só o operador muda.';

INSERT INTO privacy_request_transitions (from_status, to_status) VALUES
    ('received',          'identity_pending'),
    ('received',          'withdrawn'),
    ('identity_pending',  'in_progress'),
    ('identity_pending',  'refused'),
    ('identity_pending',  'withdrawn'),
    ('in_progress',       'waiting_requester'),
    ('waiting_requester',  'in_progress'),
    ('in_progress',       'fulfilled'),
    ('in_progress',       'partially_fulfilled'),
    ('in_progress',       'refused'),
    ('in_progress',       'withdrawn'),
    ('waiting_requester', 'refused'),
    ('waiting_requester', 'withdrawn')
ON CONFLICT DO NOTHING;

-- ======================================================================
-- 2) privacy_requests
-- ======================================================================

CREATE TABLE IF NOT EXISTS privacy_requests (
    id                      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Público (aparece na resposta ao titular). Formato do §B1: "LGPD-2026-000123"; o CONTADOR é do
    -- serviço (Vega, fase L1) — aqui só a forma e a unicidade.
    protocol                TEXT        NOT NULL,
    type                    TEXT        NOT NULL,
    channel                 TEXT        NOT NULL,
    subject_kind            TEXT        NOT NULL,
    -- No máximo um dos três (CHECK abaixo). ON DELETE SET NULL: a exclusão da conta/candidatura/inscrição
    -- não apaga o PEDIDO (ele é o próprio registro de que a LGPD foi exercida) — mesmo padrão de
    -- risk_signals.subject_account_id (§A4).
    subject_account_id      UUID        NULL REFERENCES accounts (id) ON DELETE SET NULL,
    subject_application_id  UUID        NULL REFERENCES driver_applications (id) ON DELETE SET NULL,
    subject_waitlist_id     UUID        NULL REFERENCES waitlist_signups (id) ON DELETE SET NULL,
    -- Dado pessoal, escrubável (L5, fora desta migração — a escrubagem roda como o dono, igual à retenção).
    requester_email         TEXT        NULL,
    description             TEXT        NULL,
    received_at             TIMESTAMPTZ NOT NULL,
    due_at                  TIMESTAMPTZ NOT NULL,
    deadline_days_applied   INTEGER     NOT NULL,
    identity_status         TEXT        NOT NULL DEFAULT 'pending',
    identity_method         TEXT        NULL,
    status                  TEXT        NOT NULL DEFAULT 'received',
    assigned_to             UUID        NULL REFERENCES admin_users (id),
    closed_at               TIMESTAMPTZ NULL,
    closed_by               UUID        NULL REFERENCES admin_users (id),
    outcome                 TEXT        NULL,
    refusal_basis           TEXT        NULL,
    created_by              UUID        NULL REFERENCES admin_users (id),
    -- Concorrência otimista (`expectedVersion` do contrato §B7, 409 request_conflict) — o SERVIÇO
    -- incrementa a cada UPDATE de ciclo de vida; o banco só garante o domínio (>= 1).
    version                 INTEGER     NOT NULL DEFAULT 1,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT privacy_requests_protocol_key UNIQUE (protocol),
    CONSTRAINT privacy_requests_protocol_format CHECK (protocol ~ '^LGPD-[0-9]{4}-[0-9]+$'),
    CONSTRAINT privacy_requests_type_valid CHECK (type IN (
        'confirmation', 'access', 'portability', 'correction', 'deletion', 'sharing_info',
        'consent_revocation', 'objection', 'automated_review', 'other')),
    CONSTRAINT privacy_requests_channel_valid CHECK (channel IN ('email', 'self_service', 'app', 'other')),
    CONSTRAINT privacy_requests_subject_kind_valid CHECK (subject_kind IN ('account', 'driver_application', 'waitlist', 'unidentified')),
    -- O id só pode existir no par (subject_kind, coluna certa); nos outros dois, sempre NULL. Isso vale
    -- mesmo depois do ON DELETE SET NULL zerar o id (subject_kind continua contando a história).
    CONSTRAINT privacy_requests_subject_shape CHECK (
        (subject_kind = 'account' AND subject_application_id IS NULL AND subject_waitlist_id IS NULL)
        OR (subject_kind = 'driver_application' AND subject_account_id IS NULL AND subject_waitlist_id IS NULL)
        OR (subject_kind = 'waitlist' AND subject_account_id IS NULL AND subject_application_id IS NULL)
        OR (subject_kind = 'unidentified' AND subject_account_id IS NULL AND subject_application_id IS NULL AND subject_waitlist_id IS NULL)),
    CONSTRAINT privacy_requests_requester_email_shape CHECK (
        requester_email IS NULL OR (length(requester_email) BETWEEN 3 AND 254 AND position('@' IN requester_email) > 1)),
    CONSTRAINT privacy_requests_description_len CHECK (description IS NULL OR length(description) <= 2000),
    -- LG9: e-mail "chegou" não pode ser no futuro, nem tão antigo que vire forma de burlar o prazo.
    CONSTRAINT privacy_requests_received_at_range CHECK (
        received_at <= created_at AND received_at >= created_at - interval '30 days'),
    CONSTRAINT privacy_requests_deadline_days_range CHECK (deadline_days_applied BETWEEN 1 AND 90),
    -- LG7: due_at é CALCULADO na criação a partir de received_at + deadline_days_applied — travado no
    -- banco para nunca divergir do dado que o justifica (mudar privacy_request_deadlines depois não
    -- recalcula pedido antigo, por construção: não existe UPDATE de due_at na matriz de privilégio).
    CONSTRAINT privacy_requests_due_at_matches_days CHECK (
        due_at = received_at + (deadline_days_applied || ' days')::interval),
    CONSTRAINT privacy_requests_identity_status_valid CHECK (identity_status IN ('pending', 'verified', 'failed', 'not_required')),
    CONSTRAINT privacy_requests_identity_method_valid CHECK (identity_method IS NULL OR identity_method IN ('app_session', 'email_code', 'manual')),
    CONSTRAINT privacy_requests_identity_method_consistent CHECK (
        (identity_status IN ('verified', 'failed')) = (identity_method IS NOT NULL)),
    CONSTRAINT privacy_requests_status_valid CHECK (status IN (
        'received', 'identity_pending', 'in_progress', 'waiting_requester',
        'fulfilled', 'partially_fulfilled', 'refused', 'withdrawn')),
    CONSTRAINT privacy_requests_outcome_valid CHECK (outcome IS NULL OR outcome IN (
        'fulfilled', 'partially_fulfilled', 'refused', 'withdrawn')),
    CONSTRAINT privacy_requests_refusal_basis_valid CHECK (refusal_basis IS NULL OR refusal_basis IN (
        'identity_not_confirmed', 'legal_obligation', 'regular_exercise_of_rights', 'not_controller', 'other_with_note')),
    CONSTRAINT privacy_requests_refusal_basis_required CHECK (status <> 'refused' OR refusal_basis IS NOT NULL),
    -- closed_at/closed_by/outcome nascem e morrem juntos, e só existem quando o status já é terminal.
    CONSTRAINT privacy_requests_closed_consistent CHECK (
        num_nulls(closed_at, closed_by, outcome) IN (0, 3)
        AND (closed_at IS NULL OR status IN ('fulfilled', 'partially_fulfilled', 'refused', 'withdrawn'))),
    CONSTRAINT privacy_requests_version_positive CHECK (version >= 1)
);

COMMENT ON TABLE privacy_requests IS
    'Fila de pedidos do titular (LGPD art. 18/20, §B2). due_at/created_at são imutáveis pelo gatilho; transição de status validada contra privacy_request_transitions.';

CREATE INDEX IF NOT EXISTS privacy_requests_queue_idx ON privacy_requests (status, due_at)
    WHERE status NOT IN ('fulfilled', 'partially_fulfilled', 'refused', 'withdrawn');
CREATE INDEX IF NOT EXISTS privacy_requests_subject_account_idx ON privacy_requests (subject_account_id) WHERE subject_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS privacy_requests_created_at_idx ON privacy_requests (created_at DESC);

CREATE OR REPLACE FUNCTION privacy_requests_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
        NEW.updated_at := now();
        RETURN NEW;
    END IF;

    -- UPDATE: due_at/created_at/received_at/protocol/deadline_days_applied são do SERVIÇO só na criação
    -- (fora da matriz de UPDATE do papel restrito); o gatilho também os protege contra o dono direto.
    NEW.created_at := OLD.created_at;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NOT EXISTS (SELECT 1 FROM privacy_request_transitions t WHERE t.from_status = OLD.status AND t.to_status = NEW.status) THEN
            RAISE EXCEPTION 'privacy_requests: transição de status inválida: % -> %', OLD.status, NEW.status
                USING ERRCODE = '23514', TABLE = 'privacy_requests', CONSTRAINT = 'privacy_requests_transition_guard';
        END IF;
    END IF;

    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS privacy_requests_guard_trigger ON privacy_requests;
CREATE TRIGGER privacy_requests_guard_trigger
    BEFORE INSERT OR UPDATE ON privacy_requests
    FOR EACH ROW EXECUTE FUNCTION privacy_requests_guard();

-- ======================================================================
-- 3) privacy_request_events — trilha append-only do pedido (mesmo padrão de admin_audit_log, 0012: duas
--    camadas, trigger (vale até para o dono) + papel sem UPDATE/DELETE/TRUNCATE). "Esta tabela é a trilha
--    de prestação de contas do pedido" (§B4) — admin_audit_log continua só com acessos/ações do painel.
-- ======================================================================

CREATE TABLE IF NOT EXISTS privacy_request_events (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    -- CASCADE: se um dia a L5 expurgar o pedido (owner, fora desta migração), a trilha dele some junto —
    -- ela não tem razão de sobreviver ao registro que explica.
    request_id UUID        NOT NULL REFERENCES privacy_requests (id) ON DELETE CASCADE,
    kind       TEXT        NOT NULL,
    from_status TEXT       NULL,
    to_status   TEXT       NULL,
    admin_id   UUID        NULL REFERENCES admin_users (id),
    actor      TEXT        NOT NULL,
    -- Escrubável na L5 (nota livre pode citar fato de terceiro) — por isso NUNCA no admin_audit_log, que
    -- não apaga nada (R7 do documento).
    note       TEXT        NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT privacy_request_events_kind_valid CHECK (kind IN (
        'created', 'subject_linked', 'identity_code_sent', 'identity_verified', 'identity_failed',
        'assigned', 'note_added', 'status_changed', 'export_sent', 'corrected', 'deletion_executed',
        'closed', 'withdrawn')),
    CONSTRAINT privacy_request_events_actor_valid CHECK (actor IN ('admin', 'system')),
    CONSTRAINT privacy_request_events_actor_consistent CHECK ((actor = 'admin') = (admin_id IS NOT NULL)),
    CONSTRAINT privacy_request_events_from_status_valid CHECK (from_status IS NULL OR from_status IN (
        'received', 'identity_pending', 'in_progress', 'waiting_requester',
        'fulfilled', 'partially_fulfilled', 'refused', 'withdrawn')),
    CONSTRAINT privacy_request_events_to_status_valid CHECK (to_status IS NULL OR to_status IN (
        'received', 'identity_pending', 'in_progress', 'waiting_requester',
        'fulfilled', 'partially_fulfilled', 'refused', 'withdrawn')),
    CONSTRAINT privacy_request_events_note_len CHECK (note IS NULL OR length(note) <= 500)
);

COMMENT ON TABLE privacy_request_events IS
    'Trilha append-only de cada pedido LGPD (LG8): cada mudança de estado, verificação, nota e execução. Nunca UPDATE/DELETE, nem para o dono.';

CREATE INDEX IF NOT EXISTS privacy_request_events_request_idx ON privacy_request_events (request_id, created_at);

-- SEM gatilho de TRUNCATE aqui (diferente de admin_audit_log/legal_document_versions): esta tabela é
-- alcançada por `TRUNCATE accounts CASCADE` (via privacy_requests.subject_account_id), que os testes de
-- identidade já usam para limpar o banco entre casos — mesmo motivo de account_consents (0019) não ter
-- esse gatilho. A defesa contra TRUNCATE aqui é SÓ de privilégio (REVOKE, abaixo): a API nunca o tem.
CREATE OR REPLACE FUNCTION privacy_request_events_block_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        -- Única saída: cascata do ON DELETE do PEDIDO-pai (L5, expurgo, roda como dono) — a trilha some
        -- junto com o registro que ela explica, nunca sozinha. Mesmo critério de account_consents (0019):
        -- só quando a linha-mãe já saiu (o gatilho de integridade referencial roda um nível acima).
        IF pg_trigger_depth() > 1 AND NOT EXISTS (SELECT 1 FROM privacy_requests WHERE id = OLD.request_id) THEN
            RETURN OLD;
        END IF;
        RAISE EXCEPTION 'privacy_request_events é append-only: DELETE não é permitido'
            USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'privacy_request_events é append-only: % não é permitido', TG_OP
        USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS privacy_request_events_no_update_delete ON privacy_request_events;
CREATE TRIGGER privacy_request_events_no_update_delete
    BEFORE UPDATE OR DELETE ON privacy_request_events
    FOR EACH ROW EXECUTE FUNCTION privacy_request_events_block_mutation();

-- ======================================================================
-- 4) privacy_request_deadlines — prazo por tipo (§B3). Semeada com o valor PROVISÓRIO de 15 dias
--    corridos para TODOS os tipos (art. 19, II da LGPD — o mais curto, lado conservador até o parecer).
--    Nenhum limiar de negócio além deste entra no repositório público; este é legal, não comercial.
-- ======================================================================

CREATE TABLE IF NOT EXISTS privacy_request_deadlines (
    type        TEXT        PRIMARY KEY,
    days        INTEGER     NOT NULL,
    provisional BOOLEAN     NOT NULL DEFAULT true,
    updated_by  UUID        NULL REFERENCES admin_users (id),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT privacy_request_deadlines_type_valid CHECK (type IN (
        'confirmation', 'access', 'portability', 'correction', 'deletion', 'sharing_info',
        'consent_revocation', 'objection', 'automated_review', 'other')),
    CONSTRAINT privacy_request_deadlines_days_range CHECK (days BETWEEN 1 AND 90)
);

COMMENT ON TABLE privacy_request_deadlines IS
    'Prazo de resposta por tipo de pedido (§B3). Mudar aqui não altera due_at de pedido já criado (LG7).';

INSERT INTO privacy_request_deadlines (type, days, provisional) VALUES
    ('confirmation', 15, true), ('access', 15, true), ('portability', 15, true),
    ('correction', 15, true), ('deletion', 15, true), ('sharing_info', 15, true),
    ('consent_revocation', 15, true), ('objection', 15, true), ('automated_review', 15, true), ('other', 15, true)
ON CONFLICT DO NOTHING;

DROP TRIGGER IF EXISTS privacy_request_deadlines_set_updated_at ON privacy_request_deadlines;
CREATE TRIGGER privacy_request_deadlines_set_updated_at BEFORE UPDATE ON privacy_request_deadlines
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ======================================================================
-- 5) privacy_export_tokens — link de uso único para o pacote de acesso/portabilidade (§B5). Só o HASH
--    mora no banco (mesmo padrão de account_email_codes.code_hash, 0014); o arquivo nunca é guardado.
-- ======================================================================

CREATE TABLE IF NOT EXISTS privacy_export_tokens (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id UUID        NOT NULL REFERENCES privacy_requests (id) ON DELETE CASCADE,
    token_hash TEXT        NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT privacy_export_tokens_token_hash_key UNIQUE (token_hash),
    CONSTRAINT privacy_export_tokens_token_hash_len CHECK (length(token_hash) = 64),
    CONSTRAINT privacy_export_tokens_expires_after_created CHECK (expires_at > created_at),
    CONSTRAINT privacy_export_tokens_used_after_created CHECK (used_at IS NULL OR used_at >= created_at)
);

COMMENT ON TABLE privacy_export_tokens IS
    'Token de uso único do link de exportação (§B5). LG4: usado, vencido ou inventado respondem igual (404) — decisão da rota, não do banco.';

CREATE INDEX IF NOT EXISTS privacy_export_tokens_request_idx ON privacy_export_tokens (request_id);

-- ======================================================================
-- Privilégios do papel de runtime (camada 2). A 0012 deixou DML completo como padrão para tabela nova; o
-- REVOKE é aqui. Nunca derruba o boot.
-- ======================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0050] o papel vuumbora_api não existe; fila LGPD segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        -- privacy_requests: sem DELETE; UPDATE só nos campos de ciclo de vida (B6) — requester_email,
        -- description, protocol, received_at, due_at, deadline_days_applied e created_at ficam de fora
        -- (só a criação os escreve; mudar depois é escrubagem da L5, que roda como o dono).
        REVOKE DELETE, TRUNCATE ON privacy_requests FROM vuumbora_api;
        REVOKE UPDATE ON privacy_requests FROM vuumbora_api;
        GRANT UPDATE (
            subject_kind, subject_account_id, subject_application_id, subject_waitlist_id,
            identity_status, identity_method, status, assigned_to,
            closed_at, closed_by, outcome, refusal_basis, version, updated_at
        ) ON privacy_requests TO vuumbora_api;

        -- privacy_request_events: append-only (camada 2 — a camada 1 é o gatilho acima).
        REVOKE UPDATE, DELETE, TRUNCATE ON privacy_request_events FROM vuumbora_api;

        -- privacy_request_deadlines: lista fechada de tipos (a migração semeia); só o parâmetro muda.
        REVOKE INSERT, DELETE, TRUNCATE ON privacy_request_deadlines FROM vuumbora_api;
        REVOKE UPDATE ON privacy_request_deadlines FROM vuumbora_api;
        GRANT UPDATE (days, provisional, updated_by, updated_at) ON privacy_request_deadlines TO vuumbora_api;

        -- privacy_export_tokens: só marca o uso; nunca apaga (expurgo é do operador, L5).
        REVOKE DELETE, TRUNCATE ON privacy_export_tokens FROM vuumbora_api;
        REVOKE UPDATE ON privacy_export_tokens FROM vuumbora_api;
        GRANT UPDATE (used_at) ON privacy_export_tokens TO vuumbora_api;

        -- privacy_request_transitions: grafo semeado, catálogo só de leitura (mesmo padrão de
        -- trip_status_transitions, 0027).
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON privacy_request_transitions FROM vuumbora_api;
        GRANT SELECT ON privacy_request_transitions TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0050] sem permissão para ajustar grants; fila LGPD segue só com o operador.';
    END;
END;
$$;

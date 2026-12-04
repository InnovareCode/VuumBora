-- Fase A1 do antifraude básico (docs/arquitetura-antifraude-e-fila-lgpd.md §A1-§A4): as quatro tabelas
-- `risk_*`. Serviço (risk-sweep-service), rotas e tela são de A2/A3 — esta migração só cria o chão: catálogo
-- de regras, observação, caso humano e contenção temporária.
--
-- ======================================================================
-- Duas travas que o dono pediu para ver no banco, não só no serviço:
--
-- 1) NENHUM VALOR DE LIMIAR NO REPOSITÓRIO (ele é público, R2 do documento). A seed abaixo semeia as 14
--    regras do §A1 com `threshold`/`window_hours`/`hold_hours` em branco (NULL) e `enabled = false` em
--    TODAS, sem exceção — mesmo as que o §A2 recomenda como `action='case'`. Ninguém liga nada na abertura
--    (§0 item 3); o dono é quem preenche os três pelo painel, depois de ver dados reais (§A8, AF-D3). O
--    `action` de cada regra (signal/case) É seguro de versionar: é categoria documentada no próprio §A2,
--    não um limiar; nenhuma regra nasce com `action='hold'` (§A2: "hold: nenhuma").
-- 2) TODA AÇÃO AUTOMÁTICA É CONTENÇÃO TEMPORÁRIA, NUNCA BLOQUEIO SEM AUTOR. `accounts_block_complete`
--    (0049) já garante que o banco nunca grava `status='blocked'` sem `blocked_by` humano — essa trava não
--    muda aqui. O que esta migração acrescenta: `risk_holds.case_id` é `NOT NULL REFERENCES risk_cases`,
--    então é estruturalmente impossível existir uma contenção sem caso aberto (o "sempre abre caso humano"
--    do §A3.4 vira regra de schema, não de disciplina do serviço); e `risk_holds_expires_at_max_7_days`
--    trava o teto de 7 dias (AF-D3) — expirar não exige ninguém (§A3.4), e por isso `released_by` só é
--    obrigatório quando `release_reason <> 'expired'`.
--
-- ======================================================================
-- Fora desta migração, de propósito (fases seguintes do mesmo documento):
--   - `accounts.block_case_id` / `drivers.suspension_case_id` (vínculo opcional caso→bloqueio, §A3 item 3):
--     entram quando a A3 ligar a contenção de verdade — não há consumidor desta FK na A1.
--   - Verificação na cotação/despacho (`fare_quotes_guard`, despacho) e rotas com step-up: A3.
--   - `risk-sweep-service`, o tique no trabalhador e `scripts/risk-sweep.mjs`: Vega, A1 (serviço).
--   - Validação de forma de `evidence` (sem texto livre, sem IP, AF9): unitário do montador, no serviço —
--     o banco não pode saber se um número dentro do JSONB é um IP disfarçado.
--
-- Reversão: docs/sql/rollback/0051_down.sql

-- ======================================================================
-- 1) risk_rules — parâmetro de cada regra (código fixo, catálogo fechado). `vuumbora_api` só teria UPDATE
--    por coluna (nunca INSERT/DELETE: regra nova é migração, como document_types).
-- ======================================================================

CREATE TABLE IF NOT EXISTS risk_rules (
    code           TEXT        PRIMARY KEY,
    action         TEXT        NOT NULL DEFAULT 'signal',
    enabled        BOOLEAN     NOT NULL DEFAULT false,
    threshold      INTEGER     NULL,
    window_hours   INTEGER     NULL,
    hold_hours     INTEGER     NULL,
    config_version BIGINT      NOT NULL DEFAULT 1,
    updated_by     UUID        NULL REFERENCES admin_users (id),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT risk_rules_action_valid CHECK (action IN ('signal', 'case', 'hold')),
    CONSTRAINT risk_rules_code_valid CHECK (code IN (
        'ACC_LOGIN_FAILURE_SPREAD', 'ACC_MULTI_REGISTER_IP', 'ACC_SHARED_INSTALLATION', 'ACC_TOKEN_REUSE',
        'APP_SHARED_PHONE', 'DRV_CANCEL_AFTER_ACCEPT', 'DRV_DISTANCE_MISMATCH', 'DRV_PICKUP_CODE_EXHAUSTED',
        'DRV_SAFETY_ALERTS', 'PAIR_REPEATED_SHORT_TRIPS', 'PAX_CANCEL_AFTER_ACCEPT', 'PAX_QUOTE_FLOOD',
        'PAX_RATING_ABUSE', 'VEH_PLATE_REUSED')),
    -- Teto de 7 dias (AF-D3) começa AQUI: uma regra não pode nem ser configurada para gerar contenção
    -- mais longa do que o teto de `risk_holds` permitiria gravar.
    CONSTRAINT risk_rules_enabled_requires_config CHECK (NOT enabled OR (threshold IS NOT NULL AND window_hours IS NOT NULL)),
    CONSTRAINT risk_rules_hold_hours_range CHECK (hold_hours IS NULL OR hold_hours BETWEEN 1 AND 168),
    CONSTRAINT risk_rules_hold_requires_duration CHECK (action <> 'hold' OR hold_hours IS NOT NULL),
    CONSTRAINT risk_rules_threshold_range CHECK (threshold IS NULL OR threshold > 0),
    CONSTRAINT risk_rules_window_hours_range CHECK (window_hours IS NULL OR window_hours > 0)
);

COMMENT ON TABLE risk_rules IS
    'Parâmetro de cada regra de antifraude (§A2). Semeada com enabled=false em TODAS e threshold/window_hours/hold_hours em branco — nenhum limiar de negócio no repositório público (R2). O dono preenche pelo painel (A3/A4).';
COMMENT ON COLUMN risk_rules.action IS 'signal: só registra. case: abre/alimenta caso. hold: idem + contenção (§A2). Nenhuma regra nasce hold.';
COMMENT ON COLUMN risk_rules.threshold IS 'Limiar de negócio — NUNCA semeado pela migração (R2). Só o dono grava, pelo painel.';
COMMENT ON COLUMN risk_rules.config_version IS 'Incrementada pelo gatilho a cada UPDATE (bump_config_version, 0039) — suporta expectedConfigVersion (409 config_conflict) na A3.';

INSERT INTO risk_rules (code, action) VALUES
    ('ACC_MULTI_REGISTER_IP', 'signal'),
    ('ACC_SHARED_INSTALLATION', 'case'),
    ('ACC_TOKEN_REUSE', 'case'),
    ('ACC_LOGIN_FAILURE_SPREAD', 'signal'),
    ('PAX_CANCEL_AFTER_ACCEPT', 'case'),
    ('PAX_QUOTE_FLOOD', 'signal'),
    ('PAX_RATING_ABUSE', 'signal'),
    ('DRV_CANCEL_AFTER_ACCEPT', 'case'),
    ('DRV_PICKUP_CODE_EXHAUSTED', 'case'),
    ('DRV_DISTANCE_MISMATCH', 'signal'),
    ('PAIR_REPEATED_SHORT_TRIPS', 'signal'),
    ('DRV_SAFETY_ALERTS', 'case'),
    ('APP_SHARED_PHONE', 'signal'),
    ('VEH_PLATE_REUSED', 'case')
ON CONFLICT DO NOTHING;

DROP TRIGGER IF EXISTS risk_rules_set_updated_at ON risk_rules;
CREATE TRIGGER risk_rules_set_updated_at BEFORE UPDATE ON risk_rules
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS risk_rules_bump_config_version ON risk_rules;
CREATE TRIGGER risk_rules_bump_config_version BEFORE UPDATE ON risk_rules
    FOR EACH ROW EXECUTE FUNCTION bump_config_version();

CREATE OR REPLACE FUNCTION risk_rules_notify_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('settings_changed', 'risk_rules:' || NEW.code);
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS risk_rules_notify_changed ON risk_rules;
CREATE TRIGGER risk_rules_notify_changed AFTER UPDATE ON risk_rules
    FOR EACH ROW EXECUTE FUNCTION risk_rules_notify_changed();

-- ======================================================================
-- 2) risk_cases — o que o humano decide (§A4). Antes de risk_signals/risk_holds porque as duas referenciam
--    o caso.
-- ======================================================================

CREATE TABLE IF NOT EXISTS risk_cases (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_account_id UUID     NOT NULL REFERENCES accounts (id),
    subject_kind    TEXT        NOT NULL,
    status          TEXT        NOT NULL DEFAULT 'open',
    priority        TEXT        NOT NULL DEFAULT 'normal',
    opened_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- NULL = aberto pela varredura (regra action='case'/'hold'); preenchido = aberto à mão (§A6 POST /risk/cases).
    opened_by       UUID        NULL REFERENCES admin_users (id),
    assigned_to     UUID        NULL REFERENCES admin_users (id),
    last_signal_at  TIMESTAMPTZ NULL,
    signal_count    INTEGER     NOT NULL DEFAULT 0,
    resolved_at     TIMESTAMPTZ NULL,
    resolved_by     UUID        NULL REFERENCES admin_users (id),
    resolution      TEXT        NULL,
    -- Texto do admin sobre a CONDUTA (mesmo papel de accounts.block_reason, 0048): escrubável numa exclusão
    -- futura — NÃO tocado aqui (a divisão com a L4 é da própria delete_account(), fora desta migração).
    resolution_note TEXT        NULL,
    version         INTEGER     NOT NULL DEFAULT 1,
    CONSTRAINT risk_cases_subject_kind_valid CHECK (subject_kind IN ('passenger', 'driver')),
    CONSTRAINT risk_cases_status_valid CHECK (status IN ('open', 'in_review', 'resolved')),
    CONSTRAINT risk_cases_priority_valid CHECK (priority IN ('normal', 'high')),
    CONSTRAINT risk_cases_resolution_valid CHECK (resolution IS NULL OR resolution IN (
        'dismissed', 'warned', 'blocked', 'suspended', 'hold_released')),
    CONSTRAINT risk_cases_resolution_note_len CHECK (resolution_note IS NULL OR length(btrim(resolution_note)) BETWEEN 10 AND 500),
    -- resolved_at/resolved_by/resolution/resolution_note nascem e morrem juntos, e só quando status='resolved'.
    CONSTRAINT risk_cases_resolution_consistent CHECK (
        (status = 'resolved') = (num_nulls(resolved_at, resolved_by, resolution, resolution_note) = 0)),
    CONSTRAINT risk_cases_signal_count_nonneg CHECK (signal_count >= 0),
    CONSTRAINT risk_cases_version_positive CHECK (version >= 1)
);

COMMENT ON TABLE risk_cases IS
    'Caso humano do antifraude (§A4). opened_by NULL = aberto pela varredura; preenchido = aberto à mão. Um caso resolvido é terminal (nenhuma transição de volta na A1).';
COMMENT ON COLUMN risk_cases.resolution_note IS 'Texto do admin sobre a conduta — escrubável numa exclusão futura (mesmo papel de accounts.block_reason). A escrubagem fica para quando delete_account() for tocada (fora desta migração).';

-- Um caso não resolvido por sujeito (§A4): a varredura alimenta o caso existente em vez de abrir outro.
CREATE UNIQUE INDEX IF NOT EXISTS risk_cases_one_open_per_subject ON risk_cases (subject_account_id) WHERE status <> 'resolved';
-- Fila do §A6 (GET /risk/cases?status=&priority=): só os casos não resolvidos importam para a fila.
CREATE INDEX IF NOT EXISTS risk_cases_open_queue_idx ON risk_cases (status, priority, opened_at) WHERE status <> 'resolved';

-- ======================================================================
-- 3) risk_signals — uma observação de uma regra sobre um sujeito numa janela (§A4). UNIQUE
--    (rule_code, subject_account_id, window_start): a varredura repetida não duplica (AF1).
-- ======================================================================

CREATE TABLE IF NOT EXISTS risk_signals (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_code           TEXT        NOT NULL REFERENCES risk_rules (code),
    -- ON DELETE SET NULL (§A4, igual a privacy_requests.subject_*): o sinal é o próprio registro de
    -- segurança; não existe razão para ele sumir se a conta um dia deixar de existir.
    subject_account_id  UUID        NULL REFERENCES accounts (id) ON DELETE SET NULL,
    window_start        TIMESTAMPTZ NOT NULL,
    window_end          TIMESTAMPTZ NOT NULL,
    observed_value      INTEGER     NOT NULL,
    threshold_applied   INTEGER     NOT NULL,
    evidence            JSONB       NOT NULL DEFAULT '{}'::jsonb,
    case_id             UUID        NULL REFERENCES risk_cases (id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT risk_signals_window_order CHECK (window_end > window_start),
    CONSTRAINT risk_signals_observed_value_nonneg CHECK (observed_value >= 0),
    CONSTRAINT risk_signals_threshold_applied_nonneg CHECK (threshold_applied >= 0),
    CONSTRAINT risk_signals_window_unique UNIQUE (rule_code, subject_account_id, window_start)
);

COMMENT ON TABLE risk_signals IS
    'Observação de uma regra sobre um sujeito numa janela (§A4). threshold_applied é o valor REAL usado na hora (histórico de dado, nunca literal de repositório). UNIQUE(rule_code, subject_account_id, window_start): a varredura repetida não duplica (AF1).';
COMMENT ON COLUMN risk_signals.evidence IS 'Só referências e contagens (IDs, números) — nunca texto livre, IP ou coordenada (§A4). Forma validada no serviço (AF9), não no banco.';

CREATE INDEX IF NOT EXISTS risk_signals_subject_idx ON risk_signals (subject_account_id) WHERE subject_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS risk_signals_case_idx ON risk_signals (case_id) WHERE case_id IS NOT NULL;

-- Defesa em profundidade (§A4: "UPDATE só de case_id; gatilho recusa qualquer outro UPDATE") — a CAMADA 2
-- (GRANT por coluna, abaixo) já impede isso primeiro; o gatilho vale até para o operador/dono.
CREATE OR REPLACE FUNCTION risk_signals_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.created_at := now();
        RETURN NEW;
    END IF;

    NEW.rule_code          := OLD.rule_code;
    NEW.subject_account_id := OLD.subject_account_id;
    NEW.window_start       := OLD.window_start;
    NEW.window_end         := OLD.window_end;
    NEW.observed_value     := OLD.observed_value;
    NEW.threshold_applied  := OLD.threshold_applied;
    NEW.evidence           := OLD.evidence;
    NEW.created_at         := OLD.created_at;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS risk_signals_guard_trigger ON risk_signals;
CREATE TRIGGER risk_signals_guard_trigger
    BEFORE INSERT OR UPDATE ON risk_signals
    FOR EACH ROW EXECUTE FUNCTION risk_signals_guard();

-- ======================================================================
-- 4) risk_holds — a contenção automática (§A3/§A4). case_id NOT NULL: estruturalmente impossível existir
--    sem caso aberto (o "sempre abre caso humano" vira regra de schema). expires_at tem teto de 7 dias
--    (AF-D3) — e expirar não exige ninguém (§A3.4): só released_by é opcional quando release_reason='expired'.
-- ======================================================================

CREATE TABLE IF NOT EXISTS risk_holds (
    id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id             UUID        NOT NULL REFERENCES risk_cases (id),
    subject_account_id  UUID        NOT NULL REFERENCES accounts (id),
    kind                TEXT        NOT NULL,
    rule_code           TEXT        NOT NULL REFERENCES risk_rules (code),
    starts_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at          TIMESTAMPTZ NOT NULL,
    released_at         TIMESTAMPTZ NULL,
    released_by         UUID        NULL REFERENCES admin_users (id),
    release_reason      TEXT        NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT risk_holds_kind_valid CHECK (kind IN ('no_new_trips', 'no_new_offers')),
    CONSTRAINT risk_holds_release_reason_valid CHECK (release_reason IS NULL OR release_reason IN (
        'expired', 'cleared', 'converted')),
    CONSTRAINT risk_holds_expires_after_starts CHECK (expires_at > starts_at),
    -- O teto que o dono pediu para ver no banco (AF-D3, §A3 item 4): "expires_at <= starts_at + interval '7 days'".
    CONSTRAINT risk_holds_expires_at_max_7_days CHECK (expires_at <= starts_at + interval '7 days'),
    CONSTRAINT risk_holds_released_after_starts CHECK (released_at IS NULL OR released_at >= starts_at),
    -- released_at e release_reason nascem e morrem juntos.
    CONSTRAINT risk_holds_release_shape CHECK ((released_at IS NULL) = (release_reason IS NULL)),
    -- "Liberação humana tem autor; expirar não exige ninguém" (§A3.4): released_by só é opcional quando
    -- release_reason='expired'.
    CONSTRAINT risk_holds_release_author_required CHECK (release_reason IS NULL OR release_reason = 'expired' OR released_by IS NOT NULL)
);

COMMENT ON TABLE risk_holds IS
    'Contenção temporária (§A3, opção 3 do PG-52): nunca é bloqueio de conta — restringe uma ação, tem prazo máximo de 7 dias e sempre nasce de um caso (case_id NOT NULL). Liberação humana (cleared/converted) exige released_by; expiração não (released_by pode ficar NULL).';
COMMENT ON COLUMN risk_holds.kind IS 'no_new_trips: cotação recusa (403 account_under_review). no_new_offers: despacho não oferece (driver_online_state.offline_reason=under_review). Efeito ligado só na A3.';

CREATE INDEX IF NOT EXISTS risk_holds_case_idx ON risk_holds (case_id);
-- Contenção vigente por sujeito (§A6 "contenções vigentes"; A3 vai consultar isto na cotação/despacho).
CREATE INDEX IF NOT EXISTS risk_holds_active_idx ON risk_holds (subject_account_id) WHERE released_at IS NULL;

-- ======================================================================
-- Privilégios do papel de runtime (camada 2). A 0012 deixou DML completo como padrão para tabela nova; o
-- REVOKE é aqui. Nunca derruba o boot.
-- ======================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0051] o papel vuumbora_api não existe; antifraude segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        -- risk_rules: catálogo semeado pela migração; nunca INSERT/DELETE. UPDATE só nos parâmetros (nunca
        -- threshold/window_hours/hold_hours ficam de fora do GRANT? NÃO — ficam DENTRO: é exatamente o que
        -- o painel escreve na A3/A4. config_version/updated_at ficam fora, como dispatch_settings (0039):
        -- só o gatilho os muda.
        REVOKE INSERT, DELETE, TRUNCATE ON risk_rules FROM vuumbora_api;
        REVOKE UPDATE ON risk_rules FROM vuumbora_api;
        GRANT UPDATE (enabled, action, threshold, window_hours, hold_hours, updated_by) ON risk_rules TO vuumbora_api;

        -- risk_signals: só entra; só case_id muda (camada 2, redundante com o gatilho acima).
        REVOKE DELETE, TRUNCATE ON risk_signals FROM vuumbora_api;
        REVOKE UPDATE ON risk_signals FROM vuumbora_api;
        GRANT UPDATE (case_id) ON risk_signals TO vuumbora_api;

        -- risk_cases: nasce e muda de estado; nunca apaga. subject_account_id/subject_kind/opened_at/
        -- opened_by são identidade do caso (de quem/quando ele nasceu) — fixos depois de criado, só a
        -- criação os escreve.
        REVOKE DELETE, TRUNCATE ON risk_cases FROM vuumbora_api;
        REVOKE UPDATE ON risk_cases FROM vuumbora_api;
        GRANT UPDATE (
            status, priority, assigned_to, last_signal_at, signal_count,
            resolved_at, resolved_by, resolution, resolution_note, version
        ) ON risk_cases TO vuumbora_api;

        -- risk_holds: nasce por INSERT; só os três campos de liberação mudam depois.
        REVOKE DELETE, TRUNCATE ON risk_holds FROM vuumbora_api;
        REVOKE UPDATE ON risk_holds FROM vuumbora_api;
        GRANT UPDATE (released_at, released_by, release_reason) ON risk_holds TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0051] sem permissão para ajustar grants; antifraude segue só com o operador.';
    END;
END;
$$;

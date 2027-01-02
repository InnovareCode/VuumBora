-- Configurações > Backup (docs/contrato-admin-backup.md, seção "Tabelas"). Painel é SÓ `dono`; o papel
-- restrito `vuumbora_api` (esta API) configura, pede e lê — nunca fala com o Google, nunca abre segredo,
-- nunca lê o banco inteiro. Quem executa (agendamento, cópia, Drive, pedidos) é `apps/backup`, com a conta
-- DONA do banco (fora do escopo de grant desta migração: ele não conecta como `vuumbora_api`).
--
-- Segredo SEMPRE em coluna `*_sealed` (caixa lacrada X25519+HKDF+AES-256-GCM, `lib/sealed-box.ts`,
-- §"Segredos" do contrato) — a API lacra para a chave pública do serviço; só o serviço abre. Mesmo padrão
-- de propósito das colunas `*_enc` (secret-box simétrico, 0041/0043): aqui o segredo simétrico não existe
-- nesta linha do banco, porque quem lacrou nunca poderia abrir de volta.
--
-- Reversão: docs/sql/rollback/0069_down.sql.

-- ======================================================================
-- 1) backup_service — singleton que o SERVIÇO escreve a cada heartbeat. Nasce SEM public_key/key_id: o
--    serviço gera o par na primeira subida dele e preenche depois (ele nunca nasce aqui com uma chave).
-- ======================================================================

CREATE TABLE IF NOT EXISTS backup_service (
    id                  SMALLINT    PRIMARY KEY DEFAULT 1,
    public_key          TEXT        NULL,
    -- 16 hex do SHA-256 da chave pública (§"Segredos").
    key_id              TEXT        NULL,
    heartbeat_at        TIMESTAMPTZ NULL,
    version             TEXT        NULL,
    documents_available BOOLEAN     NOT NULL DEFAULT FALSE,
    legacy_active       BOOLEAN     NOT NULL DEFAULT TRUE,
    CONSTRAINT backup_service_singleton CHECK (id = 1),
    CONSTRAINT backup_service_key_id_format CHECK (key_id IS NULL OR key_id ~ '^[0-9a-f]{16}$'),
    -- public_key e key_id nascem e morrem juntos (o par vem do mesmo boot do serviço).
    CONSTRAINT backup_service_key_pair_consistent CHECK ((public_key IS NULL) = (key_id IS NULL))
);

COMMENT ON TABLE backup_service IS
    'Singleton do serviço de backup (heartbeat, par de chaves, versão). Nasce SEM chave — o serviço preenche no primeiro boot. Só o serviço (conta dona) escreve; a API só lê.';

INSERT INTO backup_service (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ======================================================================
-- 2) backup_settings — singleton que a API escreve (painel), nasce DESLIGADA.
-- ======================================================================

CREATE TABLE IF NOT EXISTS backup_settings (
    id                        SMALLINT    PRIMARY KEY DEFAULT 1,
    enabled                   BOOLEAN     NOT NULL DEFAULT FALSE,
    hour_local                SMALLINT    NOT NULL DEFAULT 3,
    retention_days            SMALLINT    NOT NULL DEFAULT 14,
    alert_after_hours         SMALLINT    NOT NULL DEFAULT 36,
    include_documents         BOOLEAN     NOT NULL DEFAULT TRUE,
    google_client_id          TEXT        NULL,
    google_client_secret_sealed TEXT      NULL,
    backup_key_sealed         TEXT        NULL,
    -- 8 hex do SHA-256 da chave de backup (§"Cópia").
    backup_key_fingerprint    TEXT        NULL,
    backup_key_created_at     TIMESTAMPTZ NULL,
    server_master_key_sealed  TEXT        NULL,
    -- Assinatura sobre google_client_id/google_client_secret_sealed/backup_key_sealed/
    -- backup_key_fingerprint/server_master_key_sealed (HMAC-SHA256, hex de 64 — §"Assinatura" do
    -- contrato). A API recalcula ao salvar credenciais e ao gerar/trocar a chave; o serviço recusa
    -- qualquer segredo desta linha se o MAC não bater com a chave cuja impressão está na
    -- configuração do contêiner dele (`BACKUP_SIGNER_FINGERPRINT`, `apps/backup/src/trust-store.ts`).
    settings_mac              TEXT        NULL,
    -- Coberta pelo MAC e só cresce: o serviço recusa linha mais antiga que a última que aceitou.
    settings_version          BIGINT      NOT NULL DEFAULT 0,
    -- Primeira vez que `enabled` virou true (marca o fim da transição/legado, §"Cópia").
    activated_at              TIMESTAMPTZ NULL,
    updated_by                UUID        NULL REFERENCES admin_users (id),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT backup_settings_singleton CHECK (id = 1),
    CONSTRAINT backup_settings_hour_local_range CHECK (hour_local BETWEEN 0 AND 23),
    CONSTRAINT backup_settings_retention_days_range CHECK (retention_days BETWEEN 1 AND 365),
    CONSTRAINT backup_settings_alert_after_hours_range CHECK (alert_after_hours BETWEEN 25 AND 720),
    CONSTRAINT backup_settings_key_fingerprint_format CHECK (backup_key_fingerprint IS NULL OR backup_key_fingerprint ~ '^[0-9a-f]{8}$'),
    CONSTRAINT backup_settings_mac_format CHECK (settings_mac IS NULL OR settings_mac ~ '^[0-9a-f]{64}$'),
    -- A chave (lacrada) e a impressão/data nascem e morrem juntas.
    CONSTRAINT backup_settings_key_consistent CHECK (
        (backup_key_sealed IS NULL) = (backup_key_fingerprint IS NULL)
        AND (backup_key_sealed IS NULL) = (backup_key_created_at IS NULL))
);

COMMENT ON TABLE backup_settings IS
    'Configuração do backup editável pelo painel (dono), singleton, nasce desligada (enabled=false). Segredo sempre em coluna *_sealed.';

INSERT INTO backup_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS backup_settings_set_updated_at ON backup_settings;
CREATE TRIGGER backup_settings_set_updated_at BEFORE UPDATE ON backup_settings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ======================================================================
-- 3) backup_google_connection — singleton que o SERVIÇO escreve (resultado do OAuth).
-- ======================================================================

CREATE TABLE IF NOT EXISTS backup_google_connection (
    id                  SMALLINT    PRIMARY KEY DEFAULT 1,
    email               TEXT        NULL,
    refresh_token_sealed TEXT       NULL,
    folder_id           TEXT        NULL,
    connected_at        TIMESTAMPTZ NULL,
    status              TEXT        NOT NULL DEFAULT 'disconnected',
    CONSTRAINT backup_google_connection_singleton CHECK (id = 1),
    CONSTRAINT backup_google_connection_status_valid CHECK (status IN ('disconnected', 'connected', 'revoked')),
    -- "connected" sempre tem e-mail, token lacrado e data; os outros dois estados nunca têm os três.
    CONSTRAINT backup_google_connection_connected_shape CHECK (
        (status = 'connected' AND email IS NOT NULL AND refresh_token_sealed IS NOT NULL AND connected_at IS NOT NULL)
        OR (status <> 'connected' AND refresh_token_sealed IS NULL))
);

COMMENT ON TABLE backup_google_connection IS
    'Singleton da conta Google conectada ao backup. Só o serviço (conta dona) escreve; a API só lê (nunca abre o refresh_token).';

INSERT INTO backup_google_connection (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ======================================================================
-- 4) backup_oauth_states — nonce de uso único do fluxo OAuth (API escreve: cria ao iniciar, marca usado ao terminar).
-- ======================================================================

CREATE TABLE IF NOT EXISTS backup_oauth_states (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    nonce_hash  TEXT        NOT NULL,
    admin_id    UUID        NOT NULL REFERENCES admin_users (id),
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT backup_oauth_states_nonce_hash_key UNIQUE (nonce_hash),
    CONSTRAINT backup_oauth_states_nonce_hash_len CHECK (length(nonce_hash) = 64),
    CONSTRAINT backup_oauth_states_expires_after_created CHECK (expires_at > created_at),
    CONSTRAINT backup_oauth_states_used_after_created CHECK (used_at IS NULL OR used_at >= created_at)
);

COMMENT ON TABLE backup_oauth_states IS
    'Nonce de 10 min, uso único, preso ao admin que iniciou (§"Google"). A API cria e marca used_at; nunca apaga (expurgo é do operador).';

CREATE INDEX IF NOT EXISTS backup_oauth_states_expires_idx ON backup_oauth_states (expires_at) WHERE used_at IS NULL;

-- ======================================================================
-- 5) backup_runs — histórico de execução (serviço escreve). Lista paginada por data (`GET /runs`).
-- ======================================================================

CREATE TABLE IF NOT EXISTS backup_runs (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    kind            TEXT        NOT NULL,
    trigger         TEXT        NOT NULL,
    status          TEXT        NOT NULL,
    started_at      TIMESTAMPTZ NOT NULL,
    finished_at     TIMESTAMPTZ NULL,
    size_bytes      BIGINT      NULL,
    tables_count    INTEGER     NULL,
    documents_count INTEGER     NULL,
    file_name       TEXT        NULL,
    key_fingerprint TEXT        NULL,
    error_code      TEXT        NULL,
    -- Sem segredo, até 300 caracteres (§"Tabelas").
    error_detail    TEXT        NULL,
    CONSTRAINT backup_runs_kind_valid CHECK (kind IN ('copy', 'verify')),
    CONSTRAINT backup_runs_trigger_valid CHECK (trigger IN ('scheduled', 'manual', 'legacy')),
    CONSTRAINT backup_runs_status_valid CHECK (status IN ('running', 'success', 'failed')),
    CONSTRAINT backup_runs_error_code_valid CHECK (error_code IS NULL OR error_code IN (
        'google_denied', 'google_client_invalid', 'google_no_refresh_token', 'google_revoked', 'google_quota',
        'network', 'dump_failed', 'documents_failed', 'key_missing', 'key_mismatch', 'file_corrupt',
        'no_backup', 'service_key_changed', 'settings_untrusted', 'busy', 'unknown')),
    CONSTRAINT backup_runs_error_detail_len CHECK (error_detail IS NULL OR length(error_detail) <= 300),
    CONSTRAINT backup_runs_key_fingerprint_format CHECK (key_fingerprint IS NULL OR key_fingerprint ~ '^[0-9a-f]{8}$'),
    CONSTRAINT backup_runs_size_bytes_nonneg CHECK (size_bytes IS NULL OR size_bytes >= 0),
    CONSTRAINT backup_runs_tables_count_nonneg CHECK (tables_count IS NULL OR tables_count >= 0),
    CONSTRAINT backup_runs_documents_count_nonneg CHECK (documents_count IS NULL OR documents_count >= 0),
    CONSTRAINT backup_runs_finished_after_started CHECK (finished_at IS NULL OR finished_at >= started_at),
    -- running nunca tem finished_at/erro; success e failed sempre têm finished_at; erro só em failed.
    CONSTRAINT backup_runs_timeline_shape CHECK (
        (status = 'running' AND finished_at IS NULL AND error_code IS NULL AND error_detail IS NULL)
        OR (status = 'success' AND finished_at IS NOT NULL AND error_code IS NULL AND error_detail IS NULL)
        OR (status = 'failed' AND finished_at IS NOT NULL))
);

COMMENT ON TABLE backup_runs IS
    'Histórico de cópia/conferência (§"Cópia"). Só o serviço (conta dona) escreve; a API só lê, paginado por data.';

CREATE INDEX IF NOT EXISTS backup_runs_started_at_idx ON backup_runs (started_at DESC);

-- ======================================================================
-- 6) backup_files — catálogo dos arquivos no Drive (serviço escreve). Lista paginada por data (`GET /files`).
--    Nasce ANTES de backup_requests: o pedido de verificação avulsa referencia um arquivo do catálogo.
-- ======================================================================

CREATE TABLE IF NOT EXISTS backup_files (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    drive_id        TEXT        NOT NULL,
    name            TEXT        NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL,
    size_bytes      BIGINT      NULL,
    -- NULL = formato antigo (§"Cópia").
    key_fingerprint TEXT        NULL,
    CONSTRAINT backup_files_drive_id_key UNIQUE (drive_id),
    CONSTRAINT backup_files_size_bytes_nonneg CHECK (size_bytes IS NULL OR size_bytes >= 0),
    CONSTRAINT backup_files_key_fingerprint_format CHECK (key_fingerprint IS NULL OR key_fingerprint ~ '^[0-9a-f]{8}$')
);

COMMENT ON TABLE backup_files IS
    'Catálogo dos arquivos .vbk no Drive (§"Cópia"). Só o serviço (conta dona) escreve; a API só lê, paginado por data. key_fingerprint NULL = formato antigo.';

CREATE INDEX IF NOT EXISTS backup_files_created_at_idx ON backup_files (created_at DESC);

-- ======================================================================
-- 7) backup_requests — fila de pedidos. API insere (sem poder nascer "done"/com resultado); SERVIÇO
--    atualiza (roda como dono, fora desta matriz de grant). No máximo um aberto por kind.
-- ======================================================================

CREATE TABLE IF NOT EXISTS backup_requests (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    kind           TEXT        NOT NULL,
    payload_sealed TEXT        NULL,
    -- Drive file id alvo de uma verificação avulsa (`POST /verify {fileId}`); nunca segredo.
    file_id        TEXT        NULL REFERENCES backup_files (drive_id) ON DELETE SET NULL,
    status         TEXT        NOT NULL DEFAULT 'queued',
    error_code     TEXT        NULL,
    result         JSONB       NULL,
    requested_by   UUID        NOT NULL REFERENCES admin_users (id),
    requested_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at     TIMESTAMPTZ NULL,
    finished_at    TIMESTAMPTZ NULL,
    CONSTRAINT backup_requests_kind_valid CHECK (kind IN ('run', 'verify', 'test_connection', 'connect', 'disconnect', 'refresh_files')),
    CONSTRAINT backup_requests_status_valid CHECK (status IN ('queued', 'running', 'done', 'failed')),
    CONSTRAINT backup_requests_error_code_valid CHECK (error_code IS NULL OR error_code IN (
        'google_denied', 'google_client_invalid', 'google_no_refresh_token', 'google_revoked', 'google_quota',
        'network', 'dump_failed', 'documents_failed', 'key_missing', 'key_mismatch', 'file_corrupt',
        'no_backup', 'service_key_changed', 'settings_untrusted', 'busy', 'unknown')),
    -- O formato de cada status: parado (nada rodou ainda), em voo (começou, não terminou) ou terminal
    -- (começou e terminou, com erro só no terminal falho).
    CONSTRAINT backup_requests_timeline_shape CHECK (
        (status = 'queued' AND started_at IS NULL AND finished_at IS NULL AND error_code IS NULL AND result IS NULL)
        OR (status = 'running' AND started_at IS NOT NULL AND finished_at IS NULL AND error_code IS NULL)
        OR (status = 'done' AND started_at IS NOT NULL AND finished_at IS NOT NULL AND error_code IS NULL)
        OR (status = 'failed' AND started_at IS NOT NULL AND finished_at IS NOT NULL AND error_code IS NOT NULL))
);

COMMENT ON TABLE backup_requests IS
    'Fila de pedidos do painel (run/verify/test_connection/connect/disconnect/refresh_files). A API só insere (queued, sem resultado); quem anda o ciclo de vida é o serviço, como dono.';

-- No máximo um pedido ABERTO (queued/running) por tipo.
CREATE UNIQUE INDEX IF NOT EXISTS backup_requests_one_open_per_kind ON backup_requests (kind) WHERE status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS backup_requests_created_idx ON backup_requests (requested_at DESC);

-- ======================================================================
-- 8) backup_alerts — dedupe de e-mail (API e trabalhador escrevem; nunca mudam, nunca apagam).
-- ======================================================================

CREATE TABLE IF NOT EXISTS backup_alerts (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    kind       TEXT        NOT NULL,
    reference  TEXT        NOT NULL,
    sent_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT backup_alerts_kind_valid CHECK (kind IN (
        'copy_failed', 'verify_failed', 'late', 'service_down', 'google_changed', 'google_disconnected', 'key_changed')),
    CONSTRAINT backup_alerts_reference_len CHECK (char_length(reference) BETWEEN 1 AND 120),
    CONSTRAINT backup_alerts_kind_reference_key UNIQUE (kind, reference)
);

COMMENT ON TABLE backup_alerts IS
    'Dedupe de e-mail por (kind, reference) — um por ocorrência (§"E-mails"). Append-only: API e trabalhador só inserem.';

-- ======================================================================
-- Privilégios do papel de runtime (camada 2). A 0012 deixou DML completo como padrão para tabela nova; o
-- REVOKE é aqui, tabela por tabela, conforme a coluna "Escreve" do contrato.
-- ======================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0069] o papel vuumbora_api não existe; backup segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        -- backup_service: só o serviço escreve (trocar public_key pela API abriria o segredo — tem de dar 42501).
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON backup_service FROM vuumbora_api;

        -- backup_settings: a API é quem escreve (painel). Singleton já semeado por esta migração: sem INSERT.
        REVOKE INSERT, DELETE, TRUNCATE ON backup_settings FROM vuumbora_api;
        GRANT SELECT, UPDATE ON backup_settings TO vuumbora_api;

        -- backup_google_connection: só o serviço escreve (resultado do OAuth e o refresh_token lacrado).
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON backup_google_connection FROM vuumbora_api;

        -- backup_oauth_states: a API cria o nonce e marca o uso; nunca apaga (expurgo é do operador).
        REVOKE UPDATE, DELETE, TRUNCATE ON backup_oauth_states FROM vuumbora_api;
        GRANT SELECT, INSERT ON backup_oauth_states TO vuumbora_api;
        GRANT UPDATE (used_at) ON backup_oauth_states TO vuumbora_api;

        -- backup_requests: a API insere (sem DELETE/TRUNCATE; SEM UPDATE — quem anda o ciclo de vida é o
        -- serviço, como dono). O INSERT é só por COLUNA: status (sempre 'queued', pelo DEFAULT) e o
        -- resultado do serviço (error_code, result, started_at, finished_at) ficam de fora da lista —
        -- nascer com status/result diferente dá 42501, não confiança no código da rota.
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON backup_requests FROM vuumbora_api;
        GRANT SELECT ON backup_requests TO vuumbora_api;
        GRANT INSERT (id, kind, payload_sealed, file_id, requested_by, requested_at) ON backup_requests TO vuumbora_api;

        -- backup_runs: só o serviço escreve; a API só lê (lista paginada por data).
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON backup_runs FROM vuumbora_api;

        -- backup_files: só o serviço escreve; a API só lê (lista paginada por data).
        REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON backup_files FROM vuumbora_api;

        -- backup_alerts: API e trabalhador inserem; nunca mudam, nunca apagam (append-only por privilégio).
        REVOKE UPDATE, DELETE, TRUNCATE ON backup_alerts FROM vuumbora_api;
        GRANT SELECT, INSERT ON backup_alerts TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0069] sem permissão para ajustar grants; backup segue só com o operador.';
    END;
END;
$$;

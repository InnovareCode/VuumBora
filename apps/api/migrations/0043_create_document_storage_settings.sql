-- Configuração de armazenamento de documentos (S3/Magalu), editável pelo painel (arquitetura de
-- configuração editável, `docs/arquitetura-configuracao-painel.md` §2.4, F2). Singleton semeado VAZIO
-- por esta migração; o boot da API semeia uma vez a partir de DOCUMENT_STORAGE_S3_* (mesma semântica da
-- 0042). O driver `local` (desenvolvimento) continua só no ambiente — não entra aqui.
--
-- Segredo SEMPRE em coluna `*_enc`. NUNCA texto claro. `access_key_id` não é segredo por si só (é o
-- identificador público do par de chaves), mas só tem sentido junto da secreta; mora ao lado por
-- conveniência de leitura, igual ao Moda Shop.
--
-- Privilégio: SELECT, UPDATE — sem INSERT (linha única desta migração). Nunca DELETE/TRUNCATE.
--
-- Reversão: docs/sql/rollback/0043_down.sql.

CREATE TABLE IF NOT EXISTS document_storage_settings (
    id                     SMALLINT    PRIMARY KEY DEFAULT 1,
    endpoint               TEXT        NULL,
    region                 TEXT        NULL,
    bucket                 TEXT        NULL,
    access_key_id          TEXT        NULL,
    secret_access_key_enc  TEXT        NULL,
    force_path_style       BOOLEAN     NOT NULL DEFAULT FALSE,
    -- NULL = o boot ainda não semeou a partir do ambiente (primeiro boot).
    seeded_from_env_at     TIMESTAMPTZ NULL,
    updated_by             UUID        NULL REFERENCES admin_users (id),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    config_version         BIGINT      NOT NULL DEFAULT 1,
    CONSTRAINT document_storage_settings_singleton CHECK (id = 1)
);

COMMENT ON TABLE document_storage_settings IS
    'Armazenamento de documentos (S3/Magalu), singleton. seeded_from_env_at NULL = boot ainda não leu o ambiente. O driver local (desenvolvimento) continua fora: só no ambiente.';

INSERT INTO document_storage_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS document_storage_settings_set_updated_at ON document_storage_settings;
CREATE TRIGGER document_storage_settings_set_updated_at BEFORE UPDATE ON document_storage_settings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS document_storage_settings_bump_config_version ON document_storage_settings;
CREATE TRIGGER document_storage_settings_bump_config_version BEFORE UPDATE ON document_storage_settings
    FOR EACH ROW EXECUTE FUNCTION bump_config_version();

CREATE OR REPLACE FUNCTION document_storage_settings_notify_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('settings_changed', 'document_storage');
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS document_storage_settings_notify_changed ON document_storage_settings;
CREATE TRIGGER document_storage_settings_notify_changed AFTER UPDATE ON document_storage_settings
    FOR EACH ROW EXECUTE FUNCTION document_storage_settings_notify_changed();

-- Privilégios do papel de runtime (camada 2). A 0012 deixou DML completo como padrão para tabela nova; o
-- REVOKE é aqui. O boot semeia com UPDATE (seeded_from_env_at IS NULL), não com INSERT.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vuumbora_api') THEN
        RAISE NOTICE '[0043] o papel vuumbora_api não existe; document_storage_settings segue só com o operador.';
        RETURN;
    END IF;

    BEGIN
        REVOKE INSERT, DELETE, TRUNCATE ON document_storage_settings FROM vuumbora_api;
        GRANT SELECT, UPDATE ON document_storage_settings TO vuumbora_api;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE '[0043] sem permissão para ajustar grants; document_storage_settings segue só com o operador.';
    END;
END;
$$;

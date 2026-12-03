-- Reverte 0043. Rodar com a credencial DONA do banco.
--
-- APAGA a configuração de armazenamento de documentos (inclusive a chave secreta cifrada, se já tiver
-- sido semeada ou salva pelo painel). Depois disto, sem a tabela, o código volta a precisar das
-- variáveis DOCUMENT_STORAGE_S3_* diretamente (reverter também o código que lê daqui, Vega).
BEGIN;

DROP TRIGGER IF EXISTS document_storage_settings_notify_changed ON document_storage_settings;
DROP FUNCTION IF EXISTS document_storage_settings_notify_changed();
DROP TRIGGER IF EXISTS document_storage_settings_bump_config_version ON document_storage_settings;
DROP TRIGGER IF EXISTS document_storage_settings_set_updated_at ON document_storage_settings;

DROP TABLE IF EXISTS document_storage_settings;

DELETE FROM schema_migrations WHERE id = '0043_create_document_storage_settings.sql';

COMMIT;

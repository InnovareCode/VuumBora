-- Reverte 0069. Rodar com a credencial DONA do banco. Apaga toda a configuração e o histórico de backup
-- (nenhum segredo fica para trás porque as colunas *_sealed saem com a tabela; `settings_mac`, que não é
-- segredo mas só tem sentido junto delas, sai pelo mesmo DROP TABLE — não precisa de passo à parte).
BEGIN;
DROP TABLE IF EXISTS backup_requests;
DROP TABLE IF EXISTS backup_files;
DROP TABLE IF EXISTS backup_runs;
DROP TABLE IF EXISTS backup_oauth_states;
DROP TABLE IF EXISTS backup_google_connection;
DROP TRIGGER IF EXISTS backup_settings_set_updated_at ON backup_settings;
DROP TABLE IF EXISTS backup_settings;
DROP TABLE IF EXISTS backup_alerts;
DROP TABLE IF EXISTS backup_service;
DELETE FROM schema_migrations WHERE id = '0069_create_backup_panel.sql';
COMMIT;

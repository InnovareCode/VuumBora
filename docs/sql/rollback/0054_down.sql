-- Reverte 0054. Rodar com a credencial DONA do banco.
--
-- LIMITACAO: o ALTER TABLE abaixo falha se existir alguma linha de access_log com
-- event = 'privacy_export_downloaded' -- a mesma situacao de qualquer rollback que estreita um CHECK
-- depois de dado ja gravado. Rodar so antes do primeiro download real de um pacote de exportacao, ou
-- apagar essas linhas primeiro (nunca como parte automatica deste script).
BEGIN;

ALTER TABLE access_log DROP CONSTRAINT IF EXISTS access_log_event_valid;
ALTER TABLE access_log ADD CONSTRAINT access_log_event_valid CHECK (event IN (
    'login_success', 'login_failure', 'login_blocked', 'token_refresh',
    'token_reuse_detected', 'logout', 'logout_all', 'password_changed',
    'register', 'email_code_sent', 'email_verified', 'password_reset_requested', 'password_reset_completed',
    'account_deleted', 'driver_application_linked'
));

DELETE FROM schema_migrations WHERE id = '0054_privacy_export_access_log.sql';
COMMIT;
